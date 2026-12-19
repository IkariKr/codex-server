package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestPreviewOnlyKnownMessageImages(t *testing.T) {
	var idx imageIndex
	path := filepath.Join(t.TempDir(), "pic.png")
	if err := os.WriteFile(path, []byte("\x89PNG\r\n\x1a\n"), 0600); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/message-images/{item}/{part}", idx.serve)
	check := func(code int) {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/message-images/u/1", nil))
		if w.Code != code {
			t.Fatalf("got %d want %d", w.Code, code)
		}
	}
	check(404)
	for _, kind := range []string{"agentMessage", "userMessage"} {
		item := map[string]any{"type": kind, "id": "u", "content": []any{map[string]string{"type": "text", "text": path}, map[string]string{"type": "localImage", "path": path}}}
		raw, _ := json.Marshal(map[string]any{"thread": map[string]any{"turns": []any{map[string]any{"items": []any{item}}}}})
		idx.observe(raw)
		if kind == "agentMessage" {
			check(404)
		} else {
			check(200)
		}
	}
	if err := os.WriteFile(path, []byte("<html>"), 0600); err != nil {
		t.Fatal(err)
	}
	check(404)
}
