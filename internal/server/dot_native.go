package server

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"
)

type dotRequest struct {
	Wake    bool   `json:"wake,omitempty"`
	SDP     string `json:"sdp,omitempty"`
	Op      string `json:"op"`
	ID      string `json:"id"`
	Name    string `json:"name"`
	Text    string `json:"text"`
	History bool   `json:"history,omitempty"`
}
type dotTopic struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Time        string `json:"time"`
	Emoji       string `json:"emoji"`
	Status      string `json:"status"`
}
type dotReference struct {
	MessageID string       `json:"messageId,omitempty"`
	Files     []dotFileRef `json:"files,omitempty"`
	ID        string       `json:"id"`
	Title     string       `json:"title"`
	Text      string       `json:"text"`
	Time      string       `json:"time"`
	Role      string       `json:"role"`
}
type dotNativeResponse struct {
	SDP        string         `json:"sdp,omitempty"`
	Name       string         `json:"name"`
	ID         string         `json:"id,omitempty"`
	Sent       bool           `json:"sent,omitempty"`
	Topic      *dotTopic      `json:"topic,omitempty"`
	Items      []dotTopic     `json:"items"`
	References []dotReference `json:"references"`
}

func validDotID(id string) bool {
	return len(id) > 0 && len(id) <= 512 && id != "." && id != ".." && !strings.ContainsAny(id, "/\\?#") && strings.IndexFunc(id, unicode.IsControl) < 0
}
func (s *Server) dotNative(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	owner, ok := s.cfg.Auth.SessionTokenHash(r)
	if !ok {
		w.WriteHeader(403)
		return
	}
	exe, err := os.Executable()
	if err != nil || os.Getenv("CODEX_DOT_EXE") == "" || os.Getenv("CODEX_DOT_DIR") == "" {
		w.WriteHeader(503)
		return
	}
	req := dotRequest{Name: r.URL.Query().Get("name"), ID: r.URL.Query().Get("id")}
	lock := &s.dot.detail
	var files []dotUpload
	switch r.URL.Path {
	case "/api/dot/browser":
		if r.Header.Get("Origin") == "" {
			w.WriteHeader(403)
			return
		}
		var offer struct {
			Wake bool
			Name string
			SDP  string
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 80000)).Decode(&offer) != nil || !strings.HasPrefix(offer.SDP, "v=0\r\n") || len(offer.SDP) > 65536 {
			w.WriteHeader(400)
			return
		}
		req = dotRequest{Op: "browser", Name: offer.Name, SDP: offer.SDP, Wake: offer.Wake}
		lock = &s.dot.browser
	case "/api/dot/attachments":
		if r.Method == http.MethodPost {
			if r.Header.Get("Origin") == "" {
				w.WriteHeader(403)
				return
			}
			req = dotRequest{Op: "sendFiles"}
			lock = &s.dot.reply
		} else {
			req.Op = "download"
			lock = nil
		}
	case "/api/dot/activity/detail":
		req.Op = "detail"
	case "/api/dot/activity/references":
		req.Op = "references"
		req.History = r.URL.Query().Get("history") == "1"
		lock = &s.dot.references
	case "/api/dot/activity/reply":
		if r.Header.Get("Origin") == "" {
			w.WriteHeader(403)
			return
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768)).Decode(&req) != nil || !validDotText(req.Text) {
			w.WriteHeader(400)
			return
		}
		req.Op = "reply"
		lock = &s.dot.reply
	default:
		w.WriteHeader(404)
		return
	}
	if lock != nil {
		if !lock.TryLock() {
			w.WriteHeader(429)
			return
		}
		defer lock.Unlock()
	} else {
		select {
		case s.dot.downloads <- struct{}{}:
			defer func() { <-s.dot.downloads }()
		case <-r.Context().Done():
			return
		}
	}
	if req.Op == "sendFiles" {
		var code int
		files, code = readDotFiles(w, r, &req, s.cfg.MaxUploadMiB)
		if code != 200 {
			w.WriteHeader(code)
			return
		}
	}
	// Multipart uploads and queued downloads may outlive their session.
	if !s.cfg.Auth.IsSessionActive(owner) {
		w.WriteHeader(403)
		return
	}
	if req.Name == "" || len(req.Name) > 512 || (req.Op != "browser" && req.Op != "references" && req.Op != "sendFiles" && !validDotID(req.ID)) {
		w.WriteHeader(400)
		return
	}
	if req.Op == "reply" || req.Op == "sendFiles" {
		s.dot.Lock()
		if s.dot.busy {
			s.dot.Unlock()
			w.WriteHeader(409)
			return
		}
		s.dot.sending = true
		s.dot.Unlock()
		defer func() { s.dot.Lock(); s.dot.sending = false; s.dot.Unlock() }()
	}
	timeout := 45 * time.Second
	if req.Op == "browser" && req.Wake {
		timeout = 90 * time.Second
	}
	limit := 4 << 20
	if req.Op == "sendFiles" {
		timeout = 180 * time.Second
	}
	if req.Op == "download" {
		timeout = 90 * time.Second
		limit = 16 << 20
	}
	ctx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()
	input, _ := json.Marshal(struct {
		dotRequest
		Files []dotUpload `json:"files,omitempty"`
	}{req, files})
	raw, status := callDotLimited(ctx, filepath.Join(filepath.Dir(exe), "codex-dot-tasks.exe"), input, limit, "native")
	if !s.cfg.Auth.IsSessionActive(owner) {
		w.WriteHeader(403)
		return
	}
	if status != 200 {
		w.WriteHeader(status)
		return
	}
	if req.Op == "download" {
		writeDotDownload(w, req.Name, raw)
		return
	}
	var response dotNativeResponse
	if json.Unmarshal(raw, &response) != nil || response.Name != req.Name ||
		(req.Op == "detail" && (response.Topic == nil || response.Topic.ID != req.ID || response.Items == nil)) ||
		(req.Op == "sendFiles" && !response.Sent) ||
		(req.Op == "reply" && (!response.Sent || response.ID != req.ID)) ||
		(req.Op == "references" && response.References == nil) {
		w.WriteHeader(502)
		return
	}
	if req.Op == "browser" {
		if !strings.HasPrefix(response.SDP, "v=0") {
			w.WriteHeader(502)
			return
		}
		writeJSON(w, 200, map[string]string{"sdp": response.SDP})
		return
	}
	writeJSON(w, 200, response)
}
