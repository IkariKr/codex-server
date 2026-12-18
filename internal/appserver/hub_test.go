package appserver

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestHubInitializeCallAndApprovalFlow(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()

	approvalAnswerCh := make(chan string, 1)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.CloseNow()

		for {
			_, data, err := conn.Read(r.Context())
			if err != nil {
				return
			}
			var msg map[string]any
			if err := json.Unmarshal(data, &msg); err != nil {
				continue
			}
			method, _ := msg["method"].(string)
			id, hasID := msg["id"]
			switch method {
			case "initialize":
				resp, _ := json.Marshal(map[string]any{
					"id":     id,
					"result": map[string]any{"userAgent": "codex-mock/0.178.0"},
				})
				_ = conn.Write(r.Context(), websocket.MessageText, resp)
			case "thread/list":
				resp, _ := json.Marshal(map[string]any{
					"id": id,
					"result": map[string]any{
						"data": []map[string]any{{"id": "t-1", "preview": "hello"}},
					},
				})
				_ = conn.Write(r.Context(), websocket.MessageText, resp)
				req, _ := json.Marshal(map[string]any{
					"id":     "srv-req-1",
					"method": "item/commandExecution/requestApproval",
					"params": map[string]any{"threadId": "t-1", "turnId": "turn-1", "itemId": "item-1", "command": "echo ok"},
				})
				_ = conn.Write(r.Context(), websocket.MessageText, req)
			case "":
				if hasID {
					rawRes, _ := json.Marshal(msg["result"])
					approvalAnswerCh <- string(rawRes)
				}
			}
		}
	}))
	defer srv.Close()

	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http")
	hub := NewHub(wsURL, "0.1.0-test")
	sub, _, _ := hub.Subscribe()
	defer hub.Unsubscribe(sub)
	hub.Start()
	defer hub.Close()

	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		if hub.Status().Connected {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if !hub.Status().Connected {
		t.Fatalf("hub did not connect in time")
	}

	res, rpcErr, err := hub.Call(ctx, "thread/list", json.RawMessage(`{"limit":10}`))
	if err != nil || rpcErr != nil {
		t.Fatalf("Call(thread/list) failed: err=%v rpcErr=%+v", err, rpcErr)
	}
	if !strings.Contains(string(res), "t-1") {
		t.Fatalf("unexpected thread/list result: %s", string(res))
	}

	var gotApprovalID json.RawMessage
	var gotEpoch uint64
	waitReq := time.After(3 * time.Second)
loop:
	for {
		select {
		case env := <-sub.C:
			if env.Kind == "server_request" && env.Method == "item/commandExecution/requestApproval" {
				gotApprovalID = env.ID
				gotEpoch = env.Epoch
				break loop
			}
		case <-waitReq:
			t.Fatalf("timed out waiting for server_request broadcast")
		}
	}

	// Zero or wrong epoch must be rejected without consuming the pending approval.
	if err := hub.RespondServerRequest(ctx, gotApprovalID, 0, json.RawMessage(`{"decision":"accept"}`), nil); err == nil {
		t.Fatalf("expected zero epoch to fail")
	}
	if err := hub.RespondServerRequest(ctx, gotApprovalID, gotEpoch+99, json.RawMessage(`{"decision":"accept"}`), nil); err == nil {
		t.Fatalf("expected stale epoch to fail")
	}
	emptyRaw, _ := json.Marshal(NewPendingEnvelope(nil))
	if !strings.Contains(string(emptyRaw), `"items":[]`) {
		t.Fatalf("expected empty pending_requests envelope to serialize items:[], got %s", string(emptyRaw))
	}

	if err := hub.RespondServerRequest(ctx, gotApprovalID, gotEpoch, json.RawMessage(`{"decision":"accept"}`), nil); err != nil {
		t.Fatalf("RespondServerRequest failed: %v", err)
	}

	// Second response to the same approval must be rejected (single-consumer).
	if err := hub.RespondServerRequest(ctx, gotApprovalID, gotEpoch, json.RawMessage(`{"decision":"decline"}`), nil); err == nil {
		t.Fatalf("expected duplicate approval response to fail")
	}

	select {
	case ans := <-approvalAnswerCh:
		if !strings.Contains(ans, `"accept"`) {
			t.Fatalf("unexpected approval answer forwarded upstream: %s", ans)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for approval answer on mock upstream")
	}
}
