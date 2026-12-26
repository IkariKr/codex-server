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

func TestHubRequestUserInputFlow(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()

	answerCh := make(chan string, 1)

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
			case "trigger/ask":
				resp, _ := json.Marshal(map[string]any{"id": id, "result": map[string]any{}})
				_ = conn.Write(r.Context(), websocket.MessageText, resp)
				req1, _ := json.Marshal(map[string]any{
					"id":     "ui-req-1",
					"method": "item/tool/requestUserInput",
					"params": map[string]any{
						"threadId": "t-ask",
						"turnId":   "turn-1",
						"itemId":   "item-1",
						"questions": []map[string]any{
							{
								"id":       "q1",
								"header":   "Framework",
								"question": "Which library?",
								"isOther":  true,
								"options": []map[string]any{
									{"label": "Option A", "description": "Fast default"},
									{"label": "Option B", "description": "Minimal setup"},
								},
							},
							{
								"id":       "q2",
								"header":   "Token",
								"question": "Optional token",
								"isSecret": true,
							},
						},
					},
				})
				_ = conn.Write(r.Context(), websocket.MessageText, req1)
				req2, _ := json.Marshal(map[string]any{
					"id":     "ui-req-2",
					"method": "item/tool/requestUserInput",
					"params": map[string]any{
						"threadId": "t-ask",
						"turnId":   "turn-1",
						"itemId":   "item-2",
						"questions": []map[string]any{
							{"id": "q3", "header": "Confirm", "question": "Proceed?"},
						},
					},
				})
				_ = conn.Write(r.Context(), websocket.MessageText, req2)
			case "trigger/resolve":
				resp, _ := json.Marshal(map[string]any{"id": id, "result": map[string]any{}})
				_ = conn.Write(r.Context(), websocket.MessageText, resp)
				note, _ := json.Marshal(map[string]any{
					"method": "serverRequest/resolved",
					"params": map[string]any{
						"threadId":  "t-ask",
						"requestId": "ui-req-2",
					},
				})
				_ = conn.Write(r.Context(), websocket.MessageText, note)
			case "":
				if hasID {
					rawRes, _ := json.Marshal(msg["result"])
					answerCh <- string(rawRes)
				}
			}
		}
	}))
	defer srv.Close()

	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http")
	hub := NewHub(wsURL, "0.1.1-test")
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

	if _, rpcErr, err := hub.Call(ctx, "trigger/ask", json.RawMessage(`{}`)); err != nil || rpcErr != nil {
		t.Fatalf("trigger/ask failed: err=%v rpcErr=%+v", err, rpcErr)
	}

	var req1ID json.RawMessage
	var req1Epoch uint64
	seen := 0
	waitReqs := time.After(3 * time.Second)
	for seen < 2 {
		select {
		case env := <-sub.C:
			if env.Kind == "server_request" && env.Method == "item/tool/requestUserInput" {
				seen++
				if string(env.ID) == `"ui-req-1"` {
					req1ID = env.ID
					req1Epoch = env.Epoch
					if !strings.Contains(string(env.Params), `"isSecret":true`) || !strings.Contains(string(env.Params), `"isOther":true`) {
						t.Fatalf("expected isOther/isSecret preserved in params, got %s", string(env.Params))
					}
				}
			}
		case <-waitReqs:
			t.Fatalf("timed out waiting for both requestUserInput broadcasts (got %d)", seen)
		}
	}

	if got := hub.Status().PendingApprovals; got != 2 {
		t.Fatalf("expected PendingApprovals=2, got %d", got)
	}

	// Respond to ui-req-1 with standard ToolRequestUserInputResponse payload.
	payload := json.RawMessage(`{"answers":{"q1":{"answers":["Option A"]},"q2":{"answers":[]}}}`)
	if err := hub.RespondServerRequest(ctx, req1ID, req1Epoch, payload, nil); err != nil {
		t.Fatalf("RespondServerRequest(ui-req-1) failed: %v", err)
	}

	select {
	case ans := <-answerCh:
		if !strings.Contains(ans, `"Option A"`) || !strings.Contains(ans, `"q2":{"answers":[]}`) {
			t.Fatalf("unexpected requestUserInput answer forwarded upstream: %s", ans)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for requestUserInput answer on mock upstream")
	}

	// Resolve ui-req-2 via upstream notification and verify pending count drops to 0.
	if _, rpcErr, err := hub.Call(ctx, "trigger/resolve", json.RawMessage(`{}`)); err != nil || rpcErr != nil {
		t.Fatalf("trigger/resolve failed: err=%v rpcErr=%+v", err, rpcErr)
	}

	clearDeadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(clearDeadline) {
		if hub.Status().PendingApprovals == 0 {
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("expected PendingApprovals=0 after serverRequest/resolved, got %d", hub.Status().PendingApprovals)
}

func TestSchedulerDoesNotCountAsBrowser(t *testing.T) {
	h := NewHub("ws://127.0.0.1:1", "test")
	defer h.Close()
	sub := h.SubscribeScheduler()
	defer h.Unsubscribe(sub)
	if h.Status().ClientCount != 0 {
		t.Fatal("scheduler changed active browser count")
	}
	browser, status, _ := h.Subscribe()
	defer h.Unsubscribe(browser)
	if status.ClientCount != 1 {
		t.Fatal("browser count")
	}
	h.PublishQueue(json.RawMessage(`{"threadId":"a"}`))
	if len(browser.C) != 1 || len(sub.C) != 0 {
		t.Fatal("queue broadcast should reach browsers only")
	}
	h.broadcast(Envelope{Kind: "notification", Method: "turn/completed"})
	if len(sub.C) != 1 {
		t.Fatal("missed lifecycle event")
	}
}
