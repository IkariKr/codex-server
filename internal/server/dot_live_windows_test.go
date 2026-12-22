package server

import (
	"context"
	"encoding/json"
	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestDotLive(t *testing.T) {
	if os.Getenv("DOT_TEST") != "1" {
		t.Skip()
	}
	s, _, _ := newTestServer(t, true, 1)
	h := httptest.NewServer(s.handler)
	defer h.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	preload := time.Now()
	s.StartDot()
	for {
		s.dot.Lock()
		ready := s.dot.ready
		s.dot.Unlock()
		if ready {
			break
		}
		if ctx.Err() != nil {
			t.Fatal("preload timeout")
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Log("preload", time.Since(preload))
	started := time.Now()
	req, _ := http.NewRequest("POST", h.URL+"/api/dot/session", strings.NewReader("{}"))
	req.Header.Set("Origin", h.URL)
	req.Header.Set("Content-Type", "application/json")
	resp, e := http.DefaultClient.Do(req)
	if e != nil {
		t.Fatal(e)
	}
	defer resp.Body.Close()
	var ticket struct{ Ticket string }
	if json.NewDecoder(resp.Body).Decode(&ticket) != nil || ticket.Ticket == "" {
		t.Fatal(resp.Status)
	}
	c, _, e := websocket.Dial(ctx, "ws"+strings.TrimPrefix(h.URL, "http")+"/ws/dot", &websocket.DialOptions{HTTPHeader: http.Header{"Origin": {h.URL}}})
	if e != nil {
		t.Fatal(e)
	}
	defer c.CloseNow()
	wsjson.Write(ctx, c, ticket.Ticket)
	for _, op := range []string{"", "history", "older", "newer", "live"} {
		if op != "" {
			wsjson.Write(ctx, c, map[string]string{"op": op})
		}
		for {
			var v dotView
			if e := wsjson.Read(ctx, c, &v); e != nil {
				t.Fatal(op, e)
			}
			t.Log(time.Since(started), op, v.History, len(v.Messages))
			if v.Name != "" && v.History == (op == "history" || op == "older" || op == "newer") && len(v.Messages) > 0 {
				break
			}
		}
	}
	if os.Getenv("DOT_SEND_TEST") == "1" {
		if err := wsjson.Write(ctx, c, map[string]string{"op": "send", "text": "手机桥接验证，请只回复 DOT_OK，不执行其他任务。"}); err != nil {
			t.Fatal(err)
		}
		for {
			var v dotView
			if e := wsjson.Read(ctx, c, &v); e != nil {
				t.Fatal(e)
			}
			t.Log("changed", len(v.Messages))
			if n := len(v.Messages); n > 0 && v.Messages[n-1].Role == "dot" && strings.Contains(v.Messages[n-1].Text, "DOT_OK") {
				break
			}
		}
	}
}
