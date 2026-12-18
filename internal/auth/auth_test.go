package auth

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestPasswordLoginAndSessionRevoke(t *testing.T) {
	dir := t.TempDir()
	if err := SetPassword(dir, "correct-horse-battery-staple"); err != nil {
		t.Fatalf("SetPassword failed: %v", err)
	}

	mgr, err := NewManager(Options{DataDir: dir, TrustedProxies: []string{"127.0.0.1/32"}})
	if err != nil {
		t.Fatalf("NewManager failed: %v", err)
	}

	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	req.RemoteAddr = "127.0.0.1:50000"
	req.Header.Set("X-Real-IP", "203.0.113.10")
	req.Header.Set("X-Forwarded-Proto", "https")

	rec := httptest.NewRecorder()
	status, err := mgr.Login(rec, req, "wrong-password")
	if err == nil || status != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong password, got %d (%v)", status, err)
	}

	rec = httptest.NewRecorder()
	status, err = mgr.Login(rec, req, "correct-horse-battery-staple")
	if err != nil || status != http.StatusOK {
		t.Fatalf("expected 200 on valid password, got %d (%v)", status, err)
	}

	cookies := rec.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Name != SessionCookieName || !cookies[0].Secure || !cookies[0].HttpOnly {
		t.Fatalf("unexpected cookie attributes: %+v", cookies)
	}

	authReq := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	authReq.AddCookie(cookies[0])
	if !mgr.CheckRequest(authReq) {
		t.Fatalf("expected valid session cookie to pass CheckRequest")
	}

	// Simulate external `codex-server sessions revoke` on disk while server is running.
	if err := RevokeAllSessions(dir); err != nil {
		t.Fatalf("RevokeAllSessions failed: %v", err)
	}
	// Ensure even a subsequent Manager session write does not erase or downgrade revoked.json.
	rec2 := httptest.NewRecorder()
	if st, err := mgr.Login(rec2, req, "correct-horse-battery-staple"); err != nil || st != http.StatusOK {
		t.Fatalf("new login after revoke failed: %d %v", st, err)
	}
	mgr.SyncFromDisk()
	if mgr.CheckRequest(authReq) {
		t.Fatalf("expected revoked session to stay invalid even after new login persisted sessions")
	}

	// Re-login and verify Logout also revokes.
	rec = httptest.NewRecorder()
	status, err = mgr.Login(rec, req, "correct-horse-battery-staple")
	if err != nil || status != http.StatusOK {
		t.Fatalf("re-login failed: %d %v", status, err)
	}
	cookies2 := rec.Result().Cookies()
	authReq2 := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	authReq2.AddCookie(cookies2[0])

	logoutRec := httptest.NewRecorder()
	mgr.Logout(logoutRec, authReq2)
	if mgr.CheckRequest(authReq2) {
		t.Fatalf("expected logged out session to fail CheckRequest")
	}
}

func TestRateLimitingPerTrustedClientIP(t *testing.T) {
	dir := t.TempDir()
	if err := SetPassword(dir, "super-secret-pass"); err != nil {
		t.Fatalf("SetPassword failed: %v", err)
	}
	mgr, err := NewManager(Options{DataDir: dir, TrustedProxies: []string{"127.0.0.1/32"}})
	if err != nil {
		t.Fatalf("NewManager failed: %v", err)
	}

	for i := 0; i < 5; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
		req.RemoteAddr = "127.0.0.1:1234"
		req.Header.Set("X-Real-IP", "198.51.100.2")
		rec := httptest.NewRecorder()
		status, _ := mgr.Login(rec, req, "bad")
		if status != http.StatusUnauthorized {
			t.Fatalf("attempt %d expected 401, got %d", i+1, status)
		}
	}

	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	req.RemoteAddr = "127.0.0.1:1234"
	req.Header.Set("X-Real-IP", "198.51.100.2")
	rec := httptest.NewRecorder()
	status, _ := mgr.Login(rec, req, "super-secret-pass")
	if status != http.StatusTooManyRequests {
		t.Fatalf("expected 429 lockout, got %d", status)
	}

	// Different real client IP behind same trusted proxy should not be locked out.
	otherReq := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	otherReq.RemoteAddr = "127.0.0.1:1234"
	otherReq.Header.Set("X-Real-IP", "198.51.100.3")
	otherRec := httptest.NewRecorder()
	status, err = mgr.Login(otherRec, otherReq, "super-secret-pass")
	if status != http.StatusOK || err != nil {
		t.Fatalf("expected 200 for separate IP, got %d (%v)", status, err)
	}
}

func TestLoopbackDetection(t *testing.T) {
	cases := map[string]bool{
		"127.0.0.1:8790":    true,
		"[::1]:8790":        true,
		"localhost:8790":    true,
		"0.0.0.0:8790":      false,
		"198.51.100.1:8790": false,
	}
	for addr, want := range cases {
		if got := IsLoopbackAddr(addr); got != want {
			t.Fatalf("IsLoopbackAddr(%q) = %v, want %v", addr, got, want)
		}
	}
}

func TestExpiredSessionIsRejected(t *testing.T) {
	dir := t.TempDir()
	if err := SetPassword(dir, "super-secret-pass"); err != nil {
		t.Fatalf("SetPassword failed: %v", err)
	}
	now := time.Now()
	mgr, err := NewManager(Options{DataDir: dir, SessionTTL: time.Minute})
	if err != nil {
		t.Fatalf("NewManager failed: %v", err)
	}
	mgr.nowFn = func() time.Time { return now }

	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	req.RemoteAddr = "127.0.0.1:1000"
	rec := httptest.NewRecorder()
	if status, err := mgr.Login(rec, req, "super-secret-pass"); status != http.StatusOK || err != nil {
		t.Fatalf("login failed: %d %v", status, err)
	}
	c := rec.Result().Cookies()[0]
	checkReq := httptest.NewRequest(http.MethodGet, "/", nil)
	checkReq.AddCookie(c)
	if !mgr.CheckRequest(checkReq) {
		t.Fatalf("expected session valid before expiry")
	}
	now = now.Add(2 * time.Minute)
	if mgr.CheckRequest(checkReq) {
		t.Fatalf("expected expired session rejected")
	}
}
