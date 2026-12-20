package server

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWorkspaceFileRoutes(t *testing.T) {
	s, _, _ := newTestServer(t, false, 1)
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("POST", "/api/files/list", nil))
	if w.Code != 404 && w.Code != 405 {
		t.Fatalf("unexpected list status %d", w.Code)
	}
	for _, op := range []string{"read", "download"} {
		for origin, expected := range map[string]int{"": 401, "https://invalid.example": 403} {
			r := httptest.NewRequest("POST", "/api/files/"+op, strings.NewReader("{}"))
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("Origin", origin)
			w := httptest.NewRecorder()
			s.Handler().ServeHTTP(w, r)
			if w.Code != expected {
				t.Errorf("%s: got %d want %d", op, w.Code, expected)
			}
		}
	}
}

func TestWorkspaceFiles(t *testing.T) {
	temp := t.TempDir()
	cwd := filepath.Join(temp, "project")
	for _, dir := range []string{"docs/review", "docs/plan", "Credentials"} {
		if err := os.MkdirAll(filepath.Join(cwd, dir), 0700); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"docs/review/review.md", "docs/plan/中文 文档.md", "../outside.txt", "Credentials/test.md", ".env", "key.pem", "sessions.json", "image.png", "large.txt"} {
		data := []byte("## title")
		if name == "image.png" {
			data = []byte("\x89PNG\r\n\x1a\n")
		}
		if name == "large.txt" {
			data = []byte(strings.Repeat("a", previewLimit+1))
		}
		if err := os.WriteFile(filepath.Join(cwd, name), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	check := func(op, path, base string, status int) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		serveWorkspaceFile(w, cwd, workspaceRequest{Path: path, Base: base}, op)
		if w.Code != status {
			t.Fatalf("%s %s status %d want %d", op, path, w.Code, status)
		}
		return w
	}
	base := filepath.Join(cwd, "docs/review/review.md")
	for name, kind := range map[string]string{"image.png": "image", "large.txt": "download", base: "text"} {
		var data struct{ Kind string }
		if err := json.Unmarshal(check("read", name, "", 200).Body.Bytes(), &data); err != nil || data.Kind != kind {
			t.Fatalf("kind for %s: %q, %v", name, data.Kind, err)
		}
	}
	if got := check("download", "../plan/中文 文档.md", base, 200).Body.String(); got != "## title" {
		t.Fatal(got)
	}
	for _, op := range []string{"read", "download"} {
		for _, p := range []string{"", "docs", "../outside.txt", filepath.Join(temp, "outside.txt"), "Credentials/test.md", "Credentials", ".env", "key.pem", "sessions.json", "image.png:ads"} {
			check(op, p, "", 404)
		}
		check(op, "../../../outside.txt", base, 404)
		check(op, "outside.txt", filepath.Join(temp, "doc.md"), 404)
	}
	if err := os.Symlink(filepath.Join(cwd, "Credentials"), filepath.Join(cwd, "shortcut")); err != nil {
		t.Log(err)
	} else {
		check("read", "shortcut/test.md", "", 404)
	}
}
