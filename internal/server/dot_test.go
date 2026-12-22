package server

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestDotOnlyRoom(t *testing.T) {
	const room = "unrelated startup notice\n12:30 you │ 你好\n12:31 dot │ 回答\n          │ 第二行\n› Ask Codex to do anything\n\nEVA\nDot · idle · ctrl+/ to switch · ctrl+c to close"
	v, ok := parseDot(room, "", false)
	if !ok || v.Name != "EVA" || len(v.Messages) != 2 || v.Messages[1].Text != "回答\n第二行" {
		t.Fatal("room parsing")
	}
	if _, ok := parseDot(room, "Other", false); ok {
		t.Fatal("room changed")
	}
	if _, ok := parseDot(room+"\nLocal", "", false); ok {
		t.Fatal("non-dot footer")
	}
	if _, ok := parseDot(room, "EVA", true); ok {
		t.Fatal("wrong mode")
	}
	for _, bad := range []string{"", " /exit", "message\x1b[201~", "\x03", "a\rb", strings.Repeat("a", 8001)} {
		if validDotText(bad) {
			t.Fatal("unsafe input")
		}
	}
	if !validDotText("你好\n测试") {
		t.Fatal("multiline")
	}
}
func TestDotGate(t *testing.T) {
	g := dotGate{tickets: map[string]dotTicket{"id": {"A", time.Now().Add(time.Minute)}, "other": {"B", time.Now().Add(time.Minute)}}}
	if g.claim("id", "B") || g.claim("bad", "A") || !g.claim("id", "A") || g.claim("id", "A") {
		t.Fatal("ticket validation")
	}
	if !g.claim("other", "B") {
		t.Fatal("parallel ticket lost")
	}
	if g.claim("id", "A") {
		t.Fatal("replay")
	}
	g.tickets["expired"] = dotTicket{"A", time.Now().Add(-time.Second)}
	if g.claim("expired", "A") {
		t.Fatal("expiry")
	}
}
func TestDotOrigin(t *testing.T) {
	s, _, _ := newTestServer(t, true, 1)
	for _, origin := range []string{"", "https://unrelated.invalid"} {
		r := httptest.NewRequest("POST", "http://127.0.0.1/api/dot/session", strings.NewReader("{}"))
		r.Header.Set("Origin", origin)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		s.handler.ServeHTTP(w, r)
		if w.Code != 403 {
			t.Fatal(w.Code)
		}
	}
}

func TestDotStartupReady(t *testing.T) {
	const composer = "› Ask Codex to do anything\n? for shortcuts"
	if dotStartupReady("loading\n" + composer) {
		t.Fatal("loading accepted")
	}
	if !dotStartupReady("Local  ctrl+x b cycle\n" + composer) {
		t.Fatal("ready rejected")
	}
	if dotStartupReady("Hooks need review\nLocal  ctrl+x b cycle\n" + composer) {
		t.Fatal("hook dialog accepted")
	}
}
