package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSystemFiles(t *testing.T) {
	s, _, dir := newTestServer(t, true, 1)
	id := "1234567890abcdef12345678"
	base := filepath.Join(dir, "uploads", id)
	file := filepath.Join(base, "hello.txt")
	if err := os.MkdirAll(base, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("sensitive content"), 0600); err != nil {
		t.Fatal(err)
	}
	call := func(method, path string, expected int) string {
		t.Helper()
		req := httptest.NewRequest(method, "http://127.0.0.1/api/system/"+path, nil)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, req)
		if rec.Code != expected {
			t.Fatalf("%s got %d want %d", path, rec.Code, expected)
		}
		return rec.Body.String()
	}
	for _, path := range []string{"diagnostics", "files", "devices"} {
		response := call("GET", path, 200)
		if strings.Contains(response, "sensitive content") || strings.Contains(response, "never") || strings.Contains(response, "uploads") {
			t.Fatalf("leaked private data %s", response)
		}
		if path == "files" && !strings.Contains(response, "hello.txt") {
			t.Fatal(response)
		}
	}
	call("POST", "revoke/"+id, 403)
	call("POST", "delete/"+id, 409)
	call("POST", "delete/invalid", 404)
	old := time.Now().Add(-time.Hour)
	if err := os.Chtimes(file, old, old); err != nil {
		t.Fatal(err)
	}
	qdir := filepath.Join(dir, "queues", "other-account")
	if err := os.MkdirAll(qdir, 0700); err != nil {
		t.Fatal(err)
	}
	q := filepath.Join(qdir, "lane.json")
	if err := os.WriteFile(q, []byte("{\"id\":\""+id+"\"}"), 0600); err != nil {
		t.Fatal(err)
	}
	call("POST", "delete/"+id, 409)
	if err := os.Remove(q); err != nil {
		t.Fatal(err)
	}
	call("POST", "delete/"+id, 200)
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatal("file remains")
	}
}
func TestSystemRevocation(t *testing.T) {
	s, mgr, _ := newTestServer(t, false, 1)
	login := func() (*http.Cookie, string) {
		req := httptest.NewRequest("POST", "http://127.0.0.1", nil)
		rec := httptest.NewRecorder()
		if _, err := mgr.Login(rec, req, "CorrectHorse!2026"); err != nil {
			t.Fatal(err)
		}
		cookie := rec.Result().Cookies()[0]
		req.AddCookie(cookie)
		hash, ok := mgr.SessionTokenHash(req)
		if !ok {
			t.Fatal("invalid login")
		}
		return cookie, hash
	}
	cookie, own := login()
	_, other := login()
	disconnected := false
	s.wsConns[&activeWS{tokenHash: other, cancel: func() { disconnected = true }}] = struct{}{}
	verify := func(id, origin string, auth bool, status int) {
		req := httptest.NewRequest("POST", "http://127.0.0.1/api/system/revoke/"+id, nil)
		req.Header.Set("Origin", origin)
		req.Header.Set("Content-Type", "application/json")
		if auth {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("got %d want %d", rec.Code, status)
		}
	}
	verify(sessionID(other), "", false, 401)
	verify(sessionID(other), "https://bad.example", true, 403)
	verify(sessionID(own), "", true, 409)
	verify(sessionID(other), "", true, 200)
	if !disconnected || mgr.IsSessionActive(other) || !mgr.IsSessionActive(own) {
		t.Fatal("unexpected revocation result")
	}
}
