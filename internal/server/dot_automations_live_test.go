package server

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"testing"
)

func TestDotAutomationsLive(t *testing.T) {
	if os.Getenv("DOT_AUTOMATIONS_TEST") != "1" {
		t.Skip("requires installed helper alongside test binary")
	}
	s, _, _ := newTestServer(t, true, 1)
	req := httptest.NewRequest("GET", "http://127.0.0.1/api/dot/automations", nil)
	req.Header.Set("Origin", "http://127.0.0.1")
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, req)
	if w.Code != 200 {
		t.Fatalf("HTTP %d", w.Code)
	}
	var data dotAutomationList
	if json.Unmarshal(w.Body.Bytes(), &data) != nil || data.Items == nil || data.Name == "" {
		t.Fatal("bad task list")
	}
	t.Logf("HTTP %d, count=%d", w.Code, len(data.Items))
}
