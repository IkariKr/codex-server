package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/IkariKr/codex-server/internal/appserver"
	webpush "github.com/SherClockHolmes/webpush-go"
)

func TestPushKinds(t *testing.T) {
	for status, want := range map[string]string{"failed": "failed", "completed": "done", "interrupted": "", "inProgress": ""} {
		data, _ := json.Marshal(map[string]any{"turn": map[string]string{"status": status}})
		if got := pushKind(appserver.Envelope{Kind: "notification", Method: "turn/completed", Params: data}); got != want {
			t.Errorf("%s: got %q", status, got)
		}
	}
	if pushKind(appserver.Envelope{Kind: "server_request", Method: "item/commandExecution/requestApproval"}) != "approval" {
		t.Error("approval dropped")
	}
}

type pushCapture struct {
	t    *testing.T
	sent int
}

func (c *pushCapture) Do(req *http.Request) (*http.Response, error) {
	c.sent++
	if req.Header.Get("Authorization") == "" || req.Header.Get("Content-Encoding") != "aes128gcm" {
		c.t.Fatal("missing push headers")
	}
	b, err := io.ReadAll(req.Body)
	if err != nil || len(b) == 0 || bytes.Contains(b, []byte("zh-CN")) {
		c.t.Fatal("expected encrypted request")
	}
	return &http.Response{Body: http.NoBody, StatusCode: 410}, nil
}

func TestPushSubscriptionLifecycle(t *testing.T) {
	srv, _, _ := newTestServer(t, true, 1)
	_, key, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	sub := webpush.Subscription{Endpoint: "https://fcm.googleapis.com/fcm/send/EXAMPLE", Keys: webpush.Keys{Auth: "AAAAAAAAAAAAAAAAAAAAAA", P256dh: key}}
	post := func(op, origin string, want int) map[string]any {
		body, _ := json.Marshal(map[string]any{"op": op, "subscription": sub, "prefs": pushPrefs{Done: true, Locale: "zh-CN"}})
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("POST", "http://127.0.0.1/api/push", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", origin)
		srv.Handler().ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s status %d want %d", op, rec.Code, want)
		}
		var result map[string]any
		if want == 200 && json.Unmarshal(rec.Body.Bytes(), &result) != nil {
			t.Fatal("invalid response")
		}
		if bytes.Contains(rec.Body.Bytes(), []byte("EXAMPLE")) || bytes.Contains(rec.Body.Bytes(), []byte("Private")) {
			t.Fatal("private data leak")
		}
		return result
	}
	const local = "http://127.0.0.1"
	post("save", "https://other.example", 403)
	pub := post("read", local, 200)["publicKey"]
	if pub == nil || post("save", local, 200)["prefs"] == nil {
		t.Fatal("cannot subscribe")
	}
	srv2 := New(srv.cfg)
	defer srv2.Close()
	if srv2.push.state.Public != pub || len(srv2.push.state.Devices) != 1 {
		t.Fatal("subscription lost after restart")
	}
	capture := &pushCapture{t: t}
	srv.push.client = capture
	srv.deliverPush("failed")
	if capture.sent != 0 {
		t.Fatal("disabled notification delivered")
	}
	srv.deliverPush("done")
	if capture.sent != 1 || post("read", local, 200)["prefs"] != nil {
		t.Fatal("expired subscription not removed")
	}
	post("save", local, 200)
	post("remove", local, 200)
	if post("read", local, 200)["prefs"] != nil {
		t.Fatal("subscription not removed")
	}
	for _, endpoint := range []string{"http://fcm.googleapis.com/foo", "https://127.0.0.1/private", "https://fcm.googleapis.com@evil.test/abc", "https://fcm.googleapis.com:8443/path"} {
		sub.Endpoint = endpoint
		post("save", local, 400)
	}
}
