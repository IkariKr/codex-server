package server

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestDotAutomationAccess(t *testing.T) {
	for _, tc := range []struct {
		open   bool
		origin string
		want   int
	}{
		{false, "", 401}, {true, "https://elsewhere.invalid", 403}, {true, "", 503},
	} {
		t.Setenv("CODEX_DOT_EXE", "")
		s, _, _ := newTestServer(t, tc.open, 1)
		req := httptest.NewRequest("GET", "http://127.0.0.1/api/dot/automations", nil)
		req.Header.Set("Origin", tc.origin)
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Errorf("got %d want %d", w.Code, tc.want)
		}
	}
}
func TestDotAutomationFields(t *testing.T) {
	for _, v := range []string{"", "{}", `{"name":"EVA","items":null}`} {
		if _, status := decodeAutomations([]byte(v)); status != 502 {
			t.Fatal("bad response accepted")
		}
	}
	for _, v := range []string{`[]`, `[{"id":"1","title":"hi","enabled":true,"status":"Scheduled","prompt":"private"}]`} {
		r, status := decodeAutomations([]byte(`{"name":"EVA","other":"private","items":` + v + "}"))
		data, err := json.Marshal(r)
		if status != 200 || err != nil || strings.Contains(string(data), "private") || r.Items == nil {
			t.Fatal("incorrect projection")
		}
	}
}
