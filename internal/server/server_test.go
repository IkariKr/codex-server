package server

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/IkariKr/codex-server/internal/appserver"
	"github.com/IkariKr/codex-server/internal/auth"
	"github.com/IkariKr/codex-server/internal/web"
)

func newTestServer(t *testing.T, noAuth bool, maxUploadMiB int64) (*Server, *auth.Manager, string) {
	t.Helper()
	tmp := t.TempDir()
	if !noAuth {
		if err := auth.SetPassword(tmp, "CorrectHorse!2026"); err != nil {
			t.Fatalf("SetPassword failed: %v", err)
		}
	}
	authMgr, err := auth.NewManager(auth.Options{
		DataDir:        tmp,
		NoAuth:         noAuth,
		TrustedProxies: []string{"127.0.0.1/32"},
	})
	if err != nil {
		t.Fatalf("NewManager failed: %v", err)
	}
	hub := appserver.NewHub("ws://127.0.0.1:1/never", "test")
	t.Cleanup(hub.Close)

	srv := New(Config{
		DataDir:      tmp,
		Auth:         authMgr,
		Hub:          hub,
		StaticFS:     web.FileSystem(),
		MaxUploadMiB: maxUploadMiB,
	})
	t.Cleanup(srv.Close)
	return srv, authMgr, tmp
}

func TestDevicePing(t *testing.T) {
	for _, noAuth := range []bool{false, true} {
		srv, _, _ := newTestServer(t, noAuth, 1)
		req := httptest.NewRequest(http.MethodGet, "/api/ping", nil)
		req.Header.Set("Origin", "https://other.example")
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, req)
		var data map[string]bool
		if rec.Code != 200 || rec.Header().Get("Access-Control-Allow-Origin") != "*" || json.Unmarshal(rec.Body.Bytes(), &data) != nil || len(data) != 1 || !data["codexServer"] {
			t.Fatalf("unexpected device ping: %v %s", rec.Header(), rec.Body.String())
		}
	}
}

func TestAuthGuardAndCSRF(t *testing.T) {
	srv, _, _ := newTestServer(t, false, 1)
	h := srv.Handler()

	// Unauthenticated /api/health hides upstream details.
	req := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/health status = %d, want 200", rec.Code)
	}
	var health map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &health); err != nil {
		t.Fatalf("decode /api/health: %v", err)
	}
	if _, hasUpstream := health["upstreamUrl"]; hasUpstream {
		t.Fatalf("unauthenticated /api/health leaked upstreamUrl: %v", health)
	}

	// Unauthenticated /api/status and /api/rpc are rejected.
	for _, tc := range []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodGet, "/api/status", ""},
		{http.MethodPost, "/api/rpc", `{"method":"thread/list"}`},
	} {
		req := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
		if tc.method == http.MethodPost {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("%s %s without auth = %d, want 401", tc.method, tc.path, rec.Code)
		}
	}

	// Cross-origin & cross-site POST rejected even on login.
	crossOrigin := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{"password":"x"}`))
	crossOrigin.Host = "127.0.0.1:8790"
	crossOrigin.Header.Set("Origin", "https://evil.example")
	crossOrigin.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, crossOrigin)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("cross-origin login = %d, want 403", rec.Code)
	}

	crossSite := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{"password":"x"}`))
	crossSite.Host = "127.0.0.1:8790"
	crossSite.Header.Set("Sec-Fetch-Site", "cross-site")
	crossSite.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, crossSite)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("cross-site login = %d, want 403", rec.Code)
	}

	// Valid same-origin login succeeds and grants /api/status access.
	loginReq := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{"password":"CorrectHorse!2026"}`))
	loginReq.Host = "127.0.0.1:8790"
	loginReq.Header.Set("Origin", "http://127.0.0.1:8790")
	loginReq.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, loginReq)
	if rec.Code != http.StatusOK {
		t.Fatalf("valid login = %d (%s), want 200", rec.Code, rec.Body.String())
	}
	cookies := rec.Result().Cookies()
	if len(cookies) == 0 {
		t.Fatalf("expected session cookie on login")
	}

	statusReq := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	statusReq.AddCookie(cookies[0])
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, statusReq)
	if rec.Code != http.StatusOK {
		t.Fatalf("authenticated /api/status = %d, want 200", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), `"upstreamUrl"`) {
		t.Fatalf("authenticated /api/status missing upstreamUrl: %s", rec.Body.String())
	}

	// Loopback --no-auth mode blocks cross-origin, cross-scheme, and DNS-rebinding Host headers.
	noAuthSrv, _, _ := newTestServer(t, true, 1)
	csrfReq := httptest.NewRequest(http.MethodPost, "/api/rpc", strings.NewReader(`{"method":"thread/list"}`))
	csrfReq.Host = "127.0.0.1:8790"
	csrfReq.Header.Set("Origin", "http://evil.localhost:9999")
	csrfReq.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	noAuthSrv.Handler().ServeHTTP(rec, csrfReq)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("no-auth cross-origin /api/rpc = %d, want 403", rec.Code)
	}

	rebindReq := httptest.NewRequest(http.MethodPost, "/api/rpc", strings.NewReader(`{"method":"thread/list"}`))
	rebindReq.RemoteAddr = "198.51.100.55:4444"
	rebindReq.Host = "evil.attacker:8790"
	rebindReq.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	noAuthSrv.Handler().ServeHTTP(rec, rebindReq)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("no-auth DNS rebinding Host = %d, want 403", rec.Code)
	}

	schemeReq := httptest.NewRequest(http.MethodPost, "/api/rpc", strings.NewReader(`{"method":"thread/list"}`))
	schemeReq.Host = "127.0.0.1:8790"
	schemeReq.Header.Set("Origin", "https://127.0.0.1:8790")
	schemeReq.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	noAuthSrv.Handler().ServeHTTP(rec, schemeReq)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("no-auth origin scheme mismatch = %d, want 403", rec.Code)
	}

	wsOriginReq := httptest.NewRequest(http.MethodGet, "/api/ws", nil)
	wsOriginReq.Host = "127.0.0.1:8790"
	wsOriginReq.Header.Set("Origin", "null")
	rec = httptest.NewRecorder()
	noAuthSrv.Handler().ServeHTTP(rec, wsOriginReq)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("WS null origin = %d, want 403", rec.Code)
	}

	// Trusted proxy with matching HTTPS Origin passes CSRF/Host boundary and reaches RPC dispatch (502 since hub unstarted).
	proxyReq := httptest.NewRequest(http.MethodPost, "/api/rpc", strings.NewReader(`{"method":"thread/list"}`))
	proxyReq.RemoteAddr = "127.0.0.1:40000"
	proxyReq.Host = "codex.example.test"
	proxyReq.Header.Set("X-Forwarded-Proto", "https")
	proxyReq.Header.Set("Origin", "https://codex.example.test")
	proxyReq.Header.Set("Sec-Fetch-Site", "same-origin")
	proxyReq.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	noAuthSrv.Handler().ServeHTTP(rec, proxyReq)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("trusted proxy HTTPS /api/rpc = %d (%s), want 502 (passed origin check)", rec.Code, rec.Body.String())
	}
}

func TestFileUploadSecurityAndLimits(t *testing.T) {
	srv, _, tmp := newTestServer(t, true, 1) // 1 MiB limit
	h := srv.Handler()

	// 1. Plain text upload gets forced attachment disposition & nosniff.
	var textBuf bytes.Buffer
	mw := multipart.NewWriter(&textBuf)
	fw, err := mw.CreateFormFile("file", "payload.html")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = fw.Write([]byte("<html><script>alert(1)</script></html>"))
	_ = mw.Close()

	upReq := httptest.NewRequest(http.MethodPost, "/api/upload", &textBuf)
	upReq.Host = "127.0.0.1:8790"
	upReq.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, upReq)
	if rec.Code != http.StatusOK {
		t.Fatalf("text upload = %d (%s), want 200", rec.Code, rec.Body.String())
	}
	var uploaded uploadResult
	if err := json.Unmarshal(rec.Body.Bytes(), &uploaded); err != nil {
		t.Fatalf("decode upload result: %v", err)
	}
	if uploaded.IsImage {
		t.Fatalf("html disguised file should not be marked IsImage")
	}

	dlReq := httptest.NewRequest(http.MethodGet, uploaded.URL, nil)
	dlRec := httptest.NewRecorder()
	h.ServeHTTP(dlRec, dlReq)
	if dlRec.Code != http.StatusOK {
		t.Fatalf("download = %d, want 200", dlRec.Code)
	}
	if got := dlRec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("X-Content-Type-Options = %q, want nosniff", got)
	}
	if got := dlRec.Header().Get("Content-Disposition"); !strings.HasPrefix(got, "attachment;") {
		t.Fatalf("Content-Disposition for non-image = %q, want attachment", got)
	}
	if got := dlRec.Header().Get("Content-Type"); got != "application/octet-stream" {
		t.Fatalf("Content-Type for non-image = %q, want application/octet-stream", got)
	}

	// 2. Real PNG header bytes serve inline as image/png.
	var imgBuf bytes.Buffer
	mwImg := multipart.NewWriter(&imgBuf)
	fwImg, err := mwImg.CreateFormFile("file", "dot.png")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = fwImg.Write([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 0, 0, 0, 13, 'I', 'H', 'D', 'R'})
	_ = mwImg.Close()

	imgReq := httptest.NewRequest(http.MethodPost, "/api/upload", &imgBuf)
	imgReq.Host = "127.0.0.1:8790"
	imgReq.Header.Set("Content-Type", mwImg.FormDataContentType())
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, imgReq)
	if rec.Code != http.StatusOK {
		t.Fatalf("png upload = %d, want 200", rec.Code)
	}
	var imgRes uploadResult
	if err := json.Unmarshal(rec.Body.Bytes(), &imgRes); err != nil {
		t.Fatal(err)
	}
	if !imgRes.IsImage {
		t.Fatalf("valid PNG bytes should set IsImage=true")
	}
	imgDL := httptest.NewRequest(http.MethodGet, imgRes.URL, nil)
	imgDLRec := httptest.NewRecorder()
	h.ServeHTTP(imgDLRec, imgDL)
	if got := imgDLRec.Header().Get("Content-Disposition"); !strings.HasPrefix(got, "inline;") {
		t.Fatalf("Content-Disposition for image = %q, want inline", got)
	}

	// 3. Oversized upload (> 1 MiB) returns 413 and leaves no orphan upload directory.
	entriesBefore, err := os.ReadDir(filepath.Join(tmp, "uploads"))
	if err != nil {
		t.Fatal(err)
	}
	var bigBuf bytes.Buffer
	mwBig := multipart.NewWriter(&bigBuf)
	fwBig, err := mwBig.CreateFormFile("file", "large.bin")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = fwBig.Write(bytes.Repeat([]byte("A"), (1<<20)+4096))
	_ = mwBig.Close()

	bigReq := httptest.NewRequest(http.MethodPost, "/api/upload", &bigBuf)
	bigReq.Host = "127.0.0.1:8790"
	bigReq.Header.Set("Content-Type", mwBig.FormDataContentType())
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, bigReq)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized upload = %d (%s), want 413", rec.Code, rec.Body.String())
	}
	entriesAfter, err := os.ReadDir(filepath.Join(tmp, "uploads"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entriesAfter) != len(entriesBefore) {
		t.Fatalf("oversized upload leaked %d directory(s) in uploads/", len(entriesAfter)-len(entriesBefore))
	}
}
