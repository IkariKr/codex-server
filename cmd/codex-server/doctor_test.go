package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestDoctorJSON(t *testing.T) {
	t.Setenv("CODEX_BIN", os.Args[0])
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/readyz" {
			t.Error("unexpected endpoint")
		}
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer server.Close()
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	stdout := os.Stdout
	os.Stdout = w
	defer func() { os.Stdout = stdout }()
	err = runDoctor([]string{"--json", "--upstream-ws", "ws" + strings.TrimPrefix(server.URL, "http"), "--data-dir", t.TempDir()})
	w.Close()
	raw, readErr := io.ReadAll(r)
	var d diagnosis
	if err == nil || readErr != nil || json.Unmarshal(raw, &d) != nil || d.Ready || d.Runtime.State != "unreachable" || d.Idle != nil || d.Version != Version {
		t.Fatalf("unexpected report: %s, %v", raw, err)
	}
}
