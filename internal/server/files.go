package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const previewLimit = 5 << 20

type workspaceRequest struct {
	ThreadID string `json:"threadId"`
	Path     string `json:"path"`
	Base     string `json:"base"`
}

func (s *Server) handleWorkspaceFile(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	var req workspaceRequest
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&req) != nil || strings.TrimSpace(req.ThreadID) == "" {
		writeJSON(w, 400, map[string]string{"error": "Invalid file request"})
		return
	}
	// Only thread/read supplies the filesystem authority. Never accept a client root.
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	cwd, ok := s.threadWorkspace(ctx, req.ThreadID)
	if !ok {
		writeJSON(w, 502, map[string]string{"error": "Unable to resolve thread workspace"})
		return
	}
	serveWorkspaceFile(w, cwd, req, filepath.Base(r.URL.Path))
}

func (s *Server) threadWorkspace(ctx context.Context, id string) (string, bool) {
	params, _ := json.Marshal(map[string]any{"threadId": id, "includeTurns": false})
	raw, rpcErr, err := s.cfg.Hub.Call(ctx, "thread/read", params)
	var result struct{ Thread struct{ ID, Cwd string } }
	if err != nil || rpcErr != nil || json.Unmarshal(raw, &result) != nil || result.Thread.ID != id {
		return "", false
	}
	return result.Thread.Cwd, true
}

var privateName = regexp.MustCompile(`(?i)(^\.|~[0-9]|credentials?|secrets?|password|passwd|(^|[._-])(token|tokens|auth|session|sessions|apikey|api_key|id_rsa|id_ed25519|id_ecdsa|id_dsa|private_key|env)([._-]|$)|\.(key|pem|p12|pfx|jks|kdbx|keystore|sqlite3?|db)$|凭据|密钥)`)

func publicPath(path string) bool {
	for _, part := range strings.Split(filepath.ToSlash(path), "/") {
		if part == "" {
			continue
		}
		if privateName.MatchString(part) || strings.ContainsAny(part, ":\\\x00") || strings.TrimRight(part, " .") != part {
			return false
		}
	}
	return true
}

// Reject all links/junctions, including links targeting private paths inside the root.
func allowedFile(root *os.Root, rel string) bool {
	if rel == "." {
		return true
	}
	if !filepath.IsLocal(rel) || !publicPath(rel) {
		return false
	}
	prefix := "."
	for _, part := range strings.Split(filepath.ToSlash(rel), "/") {
		prefix = filepath.Join(prefix, part)
		st, err := root.Lstat(prefix)
		if err != nil || (!st.Mode().IsRegular() && !st.IsDir()) {
			return false
		}
	}
	return true
}

func workspaceRel(cwd, path string) (string, bool) {
	path = localPath(path)
	if !filepath.IsAbs(path) {
		if filepath.VolumeName(path) != "" || strings.HasPrefix(filepath.ToSlash(path), "/") {
			return "", false
		}
		path = filepath.Join(cwd, path)
	}
	rel, err := filepath.Rel(cwd, path)
	return rel, err == nil && filepath.IsLocal(rel)
}

// Codex on Windows may return a verbatim drive prefix. Leave UNC and device
// paths untouched so workspace validation rejects them.
func localPath(path string) string {
	path = filepath.FromSlash(path)
	if strings.HasPrefix(path, `\\?\`) && len(path) >= 7 && path[5:7] == `:\` {
		return path[4:]
	}
	return path
}

func serveWorkspaceFile(w http.ResponseWriter, cwd string, req workspaceRequest, op string) {
	deny := func() {
		writeJSON(w, 404, map[string]string{"error": "File unavailable or outside the permitted workspace"})
	}
	cwd = filepath.Clean(localPath(cwd))
	if !filepath.IsAbs(cwd) || filepath.Dir(cwd) == cwd || strings.HasPrefix(filepath.ToSlash(cwd), "//") {
		deny()
		return
	}
	canonical, err := filepath.EvalSymlinks(cwd)
	if err != nil || filepath.Dir(canonical) == canonical || !publicPath(strings.TrimPrefix(canonical, filepath.VolumeName(canonical))) {
		deny()
		return
	}
	root, err := os.OpenRoot(canonical)
	if err != nil {
		deny()
		return
	}
	defer root.Close()
	path := localPath(req.Path)
	if req.Base != "" && !filepath.IsAbs(path) {
		base, ok := workspaceRel(cwd, req.Base)
		if !ok || !allowedFile(root, base) || filepath.VolumeName(path) != "" || strings.HasPrefix(filepath.ToSlash(path), "/") {
			deny()
			return
		}
		path = filepath.Join(filepath.Dir(base), path)
	}
	rel, ok := workspaceRel(cwd, path)
	if !ok || !allowedFile(root, rel) {
		deny()
		return
	}
	f, err := root.Open(rel)
	if err != nil {
		deny()
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		deny()
		return
	}
	full := filepath.Join(cwd, rel)
	if !st.Mode().IsRegular() {
		deny()
		return
	}
	head := make([]byte, 512)
	n, err := f.ReadAt(head, 0)
	if err != nil && err != io.EOF {
		deny()
		return
	}
	typ := http.DetectContentType(head[:n])
	image := typ == "image/png" || typ == "image/jpeg" || typ == "image/webp" || typ == "image/gif" || typ == "image/bmp"
	name := filepath.Base(full)
	if op == "download" {
		if !image {
			typ = "application/octet-stream"
		}
		w.Header().Set("Content-Type", typ)
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
		w.Header().Set("Content-Length", strconv.FormatInt(st.Size(), 10))
		io.CopyN(w, f, st.Size())
		return
	}
	result := map[string]any{"name": name, "path": full, "size": st.Size(), "kind": "download"}
	if image {
		result["kind"] = "image"
	} else if st.Size() <= previewLimit {
		data, err := io.ReadAll(io.LimitReader(f, previewLimit+1))
		if err != nil {
			deny()
			return
		}
		if len(data) <= previewLimit && utf8.Valid(data) && bytes.IndexByte(data, 0) < 0 {
			result["kind"] = "text"
			result["content"] = string(bytes.TrimPrefix(data, []byte{0xef, 0xbb, 0xbf}))
		}
	}
	writeJSON(w, 200, result)
}
