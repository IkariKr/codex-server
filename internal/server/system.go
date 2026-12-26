package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"time"
)

func (s *Server) systemRoutes() {
	for key, handle := range map[string]http.HandlerFunc{
		"devices": s.listDevices, "files": s.listFiles, "diagnostics": s.diagnostics,
	} {
		s.mux.HandleFunc("GET /api/system/"+key, s.requireSameOrigin(s.requireAuth(handle)))
	}
	for key, handle := range map[string]http.HandlerFunc{
		"revoke/{id}": s.revokeDevice, "delete/{id}": s.deleteFile,
	} {
		s.mux.HandleFunc("POST /api/system/"+key, s.requireSameOrigin(s.requireAuth(s.requireJSONContentType(handle))))
	}
}

func devicePlatform(ua string) string {
	for _, name := range []string{"Android", "iPhone", "iPad", "Windows", "Macintosh", "Linux"} {
		if strings.Contains(ua, name) {
			return name
		}
	}
	return "Web"
}

type deviceInfo struct {
	ID       string    `json:"id"`
	Platform string    `json:"platform"`
	Since    time.Time `json:"since"`
	Current  bool      `json:"current"`
}

func sessionID(hash string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte("settings-device:"+hash)))
}
func (s *Server) listDevices(w http.ResponseWriter, r *http.Request) {
	current, _ := s.cfg.Auth.SessionTokenHash(r)
	enabled := s.cfg.Auth.AuthEnabled()
	devices := []deviceInfo{}
	s.wsMu.Lock()
	for c := range s.wsConns {
		id := ""
		if enabled {
			id = sessionID(c.tokenHash)
		}
		devices = append(devices, deviceInfo{id, c.platform, c.since, enabled && c.tokenHash == current})
	}
	s.wsMu.Unlock()
	sort.Slice(devices, func(i, j int) bool { return devices[i].Since.After(devices[j].Since) })
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 200, map[string]any{"devices": devices, "auth": enabled})
}

func (s *Server) revokeDevice(w http.ResponseWriter, r *http.Request) {
	current, ok := s.cfg.Auth.SessionTokenHash(r)
	if !ok || !s.cfg.Auth.AuthEnabled() {
		w.WriteHeader(403)
		return
	}
	var hash string
	s.wsMu.Lock()
	for c := range s.wsConns {
		if current != c.tokenHash && sessionID(c.tokenHash) == r.PathValue("id") {
			hash = c.tokenHash
			break
		}
	}
	s.wsMu.Unlock()
	if hash == "" || !s.cfg.Auth.RevokeSession(hash) {
		w.WriteHeader(409)
		return
	}
	s.DisconnectSessionWS(hash)
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// Export an allowlist, never the raw status, paths, logs, account or request body.
func (s *Server) diagnostics(w http.ResponseWriter, _ *http.Request) {
	snapshot := s.cfg.Hub.Status()
	s.wsMu.Lock()
	online := len(s.wsConns)
	s.wsMu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 200, map[string]any{"version": s.cfg.Version, "platform": runtime.GOOS + "/" + runtime.GOARCH, "time": time.Now().UTC(), "connected": snapshot.Connected, "connections": online, "auth": s.cfg.Auth.AuthEnabled(), "pending": snapshot.PendingApprovals, "maxUploadMiB": s.cfg.MaxUploadMiB})
}

var uploadKey = regexp.MustCompile("^[a-f0-9]{24}$")

type storedFile struct {
	ID      string    `json:"id"`
	Name    string    `json:"name"`
	Size    int64     `json:"size"`
	Updated time.Time `json:"updated"`
}

// Each upload has one generated directory containing a single regular file.
func storedUpload(root *os.Root, id string) (storedFile, bool) {
	if !uploadKey.MatchString(id) {
		return storedFile{}, false
	}
	dir, err := root.Lstat(id)
	if err != nil || !dir.IsDir() {
		return storedFile{}, false
	}
	entries, err := fs.ReadDir(root.FS(), id)
	if err != nil || len(entries) != 1 {
		return storedFile{}, false
	}
	name := entries[0].Name()
	st, err := root.Lstat(filepath.Join(id, name))
	if err != nil || !st.Mode().IsRegular() || sanitizeFilename(name) != name {
		return storedFile{}, false
	}
	return storedFile{id, name, st.Size(), st.ModTime()}, true
}
func (s *Server) openUploadRoot() (*os.Root, error) {
	path := filepath.Join(s.cfg.DataDir, "uploads")
	dir, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !dir.IsDir() {
		return nil, fs.ErrInvalid
	}
	return os.OpenRoot(path)
}

func (s *Server) listFiles(w http.ResponseWriter, _ *http.Request) {
	files := []storedFile{}
	w.Header().Set("Cache-Control", "no-store")
	root, err := s.openUploadRoot()
	if os.IsNotExist(err) {
		writeJSON(w, 200, files)
		return
	}
	if err != nil {
		w.WriteHeader(500)
		return
	}
	defer root.Close()
	dirs, err := fs.ReadDir(root.FS(), ".")
	if err != nil {
		w.WriteHeader(500)
		return
	}
	for _, d := range dirs {
		if file, ok := storedUpload(root, d.Name()); ok {
			files = append(files, file)
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Updated.After(files[j].Updated) })
	writeJSON(w, 200, files)
}

// Include inactive account scopes. If a queue cannot be checked, fail closed.
func (s *Server) uploadReferenced(id string) bool {
	base := filepath.Join(s.cfg.DataDir, "queues")
	if _, err := os.Lstat(base); os.IsNotExist(err) {
		return false
	}
	return filepath.WalkDir(base, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.Type()&os.ModeSymlink != 0 {
			return fs.ErrInvalid
		}
		if d.IsDir() || filepath.Ext(path) != ".json" {
			return nil
		}
		raw, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if !json.Valid(raw) || bytes.Contains(raw, []byte(id)) {
			return fs.ErrInvalid
		}
		return nil
	}) != nil
}
func (s *Server) deleteFile(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	root, err := s.openUploadRoot()
	if err != nil {
		w.WriteHeader(404)
		return
	}
	defer root.Close()
	file, ok := storedUpload(root, id)
	if !ok {
		w.WriteHeader(404)
		return
	}
	// Serialize with account changes and enqueue/dispatch writes.
	if svc := s.queues; svc != nil {
		svc.mu.Lock()
		defer svc.mu.Unlock()
		if q := svc.queue; q != nil {
			q.mu.Lock()
			defer q.mu.Unlock()
		}
	}
	if time.Since(file.Updated) < time.Minute || s.uploadReferenced(id) {
		w.WriteHeader(409)
		return
	}
	if err := root.Remove(filepath.Join(id, file.Name)); err != nil {
		w.WriteHeader(500)
		return
	}
	_ = root.Remove(id)
	writeJSON(w, 200, map[string]bool{"ok": true})
}
