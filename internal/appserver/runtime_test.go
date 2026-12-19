package appserver

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDesktopRuntime(t *testing.T) {
	root := t.TempDir()
	makePackage := func(v string) string {
		dir := filepath.Join(root, "OpenAI.Codex_"+v+"_x64__2p2nqsd0c76g0", "app", "resources")
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		for _, file := range []string{"codex.exe", "codex-code-mode-host.exe"} {
			if err := os.WriteFile(filepath.Join(dir, file), []byte("test"), 0600); err != nil {
				t.Fatal(err)
			}
		}
		return filepath.Join(dir, "codex.exe")
	}
	a, b := makePackage("26.9.9.0"), makePackage("26.10.1.0")
	check := func(installed string, host bool, state string, ready bool) {
		t.Helper()
		h := classifyRuntime(41, a, installed, host)
		if h.State != state || h.ReplacementReady != ready {
			t.Fatalf("%+v", h)
		}
	}
	check(a, true, "healthy", false)
	check("", true, "unknown", false)
	check(b, true, "outdated", true)
	if err := os.Remove(filepath.Join(filepath.Dir(a), "codex-code-mode-host.exe")); err != nil {
		t.Fatal(err)
	}
	check(b, false, "outdated", true)
	check(b, true, "broken", true)
	if err := os.RemoveAll(filepath.Dir(a)); err != nil {
		t.Fatal(err)
	}
	check(b, true, "broken", true)
	if err := os.Truncate(b, 0); err != nil {
		t.Fatal(err)
	}
	check(b, true, "broken", false)
	if h := classifyRuntime(41, "codex.exe", b, true); h.State != "unknown" || h.ReplacementReady {
		t.Fatal(h)
	}
}

func TestRotationRequiresOwnershipAndRepeatedIdle(t *testing.T) {
	h := RuntimeHealth{State: "broken", PID: 42, InstalledVersion: "26.10.1.0", ReplacementReady: true}
	var m maintenance
	now := time.Now()
	observe := func(pid int, idle bool) bool { now = now.Add(time.Minute); return m.observe(h, pid, idle, now) }
	if observe(1, true) || observe(42, true) || observe(42, true) || observe(42, false) || observe(42, true) || observe(42, true) || !observe(42, true) {
		t.Fatal("unsafe or missing rotation")
	}
	m.attempted = h.InstalledVersion
	if observe(42, true) {
		t.Fatal("retried same update")
	}
	m.attempted = ""
	h.ReplacementReady = false
	for range 4 {
		if observe(42, true) {
			t.Fatal("missing replacement")
		}
	}
}

func TestExternalListenerNeverAdopted(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }))
	defer srv.Close()
	s := NewSupervisor("ws"+strings.TrimPrefix(srv.URL, "http"), "")
	if err := s.EnsureRunning(t.Context(), true); err != nil {
		t.Fatal(err)
	}
	s.maintain(t.Context(), &maintenance{})
	if s.managed || s.cmd != nil {
		t.Fatal("adopted external server")
	}
	s.Stop()
	if err := CheckReady(t.Context(), s.wsURL); err != nil {
		t.Fatal(err)
	}
}

func TestInspectRuntimeScope(t *testing.T) {
	for _, url := range []string{"ws://example.org:3845", "ws://127.0.0.1:3845/proxy", "wss://127.0.0.1:3845", "ws://127.0.0.1:0"} {
		if h := InspectRuntime(t.Context(), url); h.State != "unknown" || h.PID != 0 {
			t.Fatal(h)
		}
	}
}
