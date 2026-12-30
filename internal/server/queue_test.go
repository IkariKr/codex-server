package server

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/IkariKr/codex-server/internal/appserver"
)

type queueTestHub struct {
	mu               sync.Mutex
	current          queueTurn
	pending          bool
	offline          bool
	unavailableModel bool
	disconnected     bool
	fullReads        int
	legacy           bool
	calls            []string
	fail             bool
	hold             chan struct{}
}

func (h *queueTestHub) Status() appserver.StatusSnapshot {
	h.mu.Lock()
	defer h.mu.Unlock()
	return appserver.StatusSnapshot{Connected: !h.offline}
}

func (h *queueTestHub) Pending() []appserver.PendingRequest {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.pending {
		return []appserver.PendingRequest{{Params: json.RawMessage(`{"threadId":"t"}`)}}
	}
	return nil
}

func (h *queueTestHub) Call(ctx context.Context, m string, p json.RawMessage) (json.RawMessage, *appserver.RPCError, error) {
	h.mu.Lock()
	if m == "model/list" {
		if h.unavailableModel {
			h.mu.Unlock()
			return json.RawMessage(`{"data":[]}`), nil, nil
		}
		h.mu.Unlock()
		return json.RawMessage(`{"data":[{"model":"sample"}]}`), nil, nil
	}
	if m == "thread/turns/list" {
		if h.legacy {
			h.mu.Unlock()
			return nil, &appserver.RPCError{Code: -32601}, nil
		}
		raw := queueJSON(map[string]any{"data": []queueTurn{h.current}})
		h.mu.Unlock()
		return raw, nil, nil
	}
	if m == "thread/read" {
		thread := queueThread{ID: "t"}
		var req struct{ IncludeTurns bool }
		_ = json.Unmarshal(p, &req)
		if req.IncludeTurns {
			h.fullReads++
			thread.Turns = []queueTurn{h.current}
		}
		thread.Status.Type = "idle"
		if h.current.Status == "inProgress" {
			thread.Status.Type = "active"
		}
		h.mu.Unlock()
		return queueJSON(map[string]any{"thread": thread}), nil, nil
	}
	h.calls = append(h.calls, m+" "+string(p))
	fail, hold, disconnected := h.fail, h.hold, h.disconnected
	if m == "turn/start" {
		h.current = queueTurn{ID: string(rune('A' + len(h.calls) - 1)), Status: "inProgress"}
	}
	reply := queueJSON(map[string]any{"turn": h.current})
	h.mu.Unlock()
	if hold != nil {
		select {
		case <-ctx.Done():
			return nil, nil, ctx.Err()
		case <-hold:
		}
	}
	if disconnected {
		return nil, &appserver.RPCError{Code: -32000}, nil
	}
	if fail {
		return nil, nil, errors.New("lost acknowledgement")
	}
	return reply, nil, nil
}

func (h *queueTestHub) count() int { h.mu.Lock(); defer h.mu.Unlock(); return len(h.calls) }

func (h *queueTestHub) finish(q *messageQueue, status string) {
	h.mu.Lock()
	h.current.Status = status
	p := queueJSON(map[string]any{"threadId": "t", "turn": h.current})
	h.mu.Unlock()
	q.observe(appserver.Envelope{Kind: "notification", Method: "turn/completed", Params: p})
}

func queueTestRPC(t *testing.T, q *messageQueue, method, id string) queueSnapshot {
	t.Helper()
	req := queueRequest{ThreadID: "t", ID: id, TurnID: "origin", Params: queueJSON(map[string]any{
		"threadId": "t", "input": []any{map[string]string{"type": "text", "text": id}}, "model": "sample", "effort": "high", "serviceTier": "fast", "collaborationMode": map[string]string{"mode": "plan"},
	}), Draft: json.RawMessage(`{"mode":"plan","text":"sample"}`)}
	data, re, err := q.rpc(context.Background(), "queue/"+method, queueJSON(req))
	var s queueSnapshot
	if re != nil || err != nil || json.Unmarshal(data, &s) != nil {
		t.Fatalf("%s: %v %v (%s)", method, re, err, data)
	}
	return s
}

func queueWait(t *testing.T, q *messageQueue, check func(queueSnapshot) bool) queueSnapshot {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		s := queueTestRPC(t, q, "list", "")
		if check(s) {
			return s
		}
		if time.Now().After(deadline) {
			t.Fatalf("timed out: %+v", s)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestQueueFIFO(t *testing.T) {
	h := &queueTestHub{current: queueTurn{"origin", "inProgress"}}
	q := newMessageQueue(t.TempDir(), h, nil)
	defer q.close()
	for _, id := range []string{"first", "second", "third", "first"} {
		queueTestRPC(t, q, "add", id)
	}
	if s := queueTestRPC(t, q, "list", ""); len(s.Items) != 3 || h.count() != 0 {
		t.Fatal(s)
	}
	h.finish(q, "completed")
	s := queueWait(t, q, func(s queueSnapshot) bool { return len(s.Items) == 2 })
	if s.LastStarted == nil || s.LastStarted.ID != "A" || s.LastStarted.Mode != "plan" {
		t.Fatal(s)
	}
	h.finish(q, "completed")
	queueWait(t, q, func(s queueSnapshot) bool { return len(s.Items) == 1 })
	h.finish(q, "completed")
	queueWait(t, q, func(s queueSnapshot) bool { return len(s.Items) == 0 })
	if s := queueTestRPC(t, q, "add", "first"); len(s.Items) != 0 {
		t.Fatal("duplicate id accepted")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.calls) != 3 {
		t.Fatal(h.calls)
	}
	for i, msg := range []string{"first", "second", "third"} {
		want := `turn/start {"collaborationMode":{"mode":"plan"},"effort":"high","input":[{"text":"` + msg + `","type":"text"}],"model":"sample","serviceTier":"fast","threadId":"t"}`
		if h.calls[i] != want {
			t.Fatal(h.calls[i])
		}
	}
}

func TestQueueManualStopResume(t *testing.T) {
	for _, status := range []string{"interrupted", "failed"} {
		t.Run(status, func(t *testing.T) {
			h := &queueTestHub{current: queueTurn{"origin", "inProgress"}}
			q := newMessageQueue(t.TempDir(), h, nil)
			defer q.close()
			queueTestRPC(t, q, "add", "1")
			h.finish(q, status)
			s := queueTestRPC(t, q, "add", "2")
			if !s.Paused || s.Reason != queueFailure(status) || len(s.Items) != 2 || h.count() != 0 {
				t.Fatal(s)
			}
			queueTestRPC(t, q, "resume", "")
			queueWait(t, q, func(s queueSnapshot) bool { return len(s.Items) == 1 })
		})
	}
}

func TestQueueSteerAndEdit(t *testing.T) {
	h := &queueTestHub{current: queueTurn{"origin", "inProgress"}}
	q := newMessageQueue(t.TempDir(), h, nil)
	defer q.close()
	for _, id := range []string{"1", "2", "3"} {
		queueTestRPC(t, q, "add", id)
	}
	queueTestRPC(t, q, "steer", "2")
	queueTestRPC(t, q, "remove", "1")
	s := queueTestRPC(t, q, "add", "4")
	if len(s.Items) != 2 || s.Items[0].ID != "3" || s.Items[1].ID != "4" {
		t.Fatal(s)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.calls) != 1 || h.calls[0] != `turn/steer {"expectedTurnId":"origin","input":[{"text":"2","type":"text"}],"threadId":"t"}` {
		t.Fatal(h.calls)
	}
}

func TestQueueRestart(t *testing.T) {
	h := &queueTestHub{current: queueTurn{"origin", "inProgress"}}
	dir := t.TempDir()
	q := newMessageQueue(dir, h, nil)
	queueTestRPC(t, q, "add", "1")
	q.close()
	h.current.Status = "completed"
	q = newMessageQueue(dir, h, nil)
	defer q.close()
	s := queueWait(t, q, func(s queueSnapshot) bool { return len(s.Items) == 0 })
	if s.Paused || s.Reason != "" || h.count() != 1 {
		t.Fatal(s)
	}
}

func TestQueueRestartWhileActive(t *testing.T) {
	h := &queueTestHub{current: queueTurn{"origin", "inProgress"}}
	dir := t.TempDir()
	q := newMessageQueue(dir, h, nil)
	queueTestRPC(t, q, "add", "1")
	queueTestRPC(t, q, "add", "2")
	q.close()
	q = newMessageQueue(dir, h, nil)
	defer q.close()
	if s := queueTestRPC(t, q, "list", ""); s.Paused || len(s.Items) != 2 || h.count() != 0 {
		t.Fatal(s)
	}
	h.finish(q, "completed")
	queueWait(t, q, func(s queueSnapshot) bool { return len(s.Items) == 1 && s.Items[0].ID == "2" })
	h.finish(q, "completed")
	queueWait(t, q, func(s queueSnapshot) bool { return len(s.Items) == 0 })
	if h.count() != 2 {
		t.Fatal(h.count())
	}
}

func TestQueueRestartReasons(t *testing.T) {
	for _, tc := range []struct {
		reason   string
		verified bool
		want     string
	}{
		{"restart", true, ""}, {"stopped", true, "stopped"}, {"failed", true, "failed"},
		{"uncertain", true, "uncertain"}, {"", false, "identity"},
	} {
		t.Run(tc.want, func(t *testing.T) {
			dir := t.TempDir()
			h := &queueTestHub{current: queueTurn{"origin", "inProgress"}}
			q := newMessageQueue(dir, h, nil)
			queueTestRPC(t, q, "add", "1")
			q.close()
			r := q.lanes["t"].queueRecord
			r.Paused, r.Reason = tc.reason != "", tc.reason
			if err := q.save(r); err != nil {
				t.Fatal(err)
			}
			h.current.Status = "completed"
			q = openMessageQueue(dir, h, nil, tc.verified)
			defer q.close()
			if tc.want == "" {
				queueWait(t, q, func(s queueSnapshot) bool { return len(s.Items) == 0 })
			} else if s := queueTestRPC(t, q, "list", ""); !s.Paused || s.Reason != tc.want || h.count() != 0 {
				t.Fatal(s)
			}
		})
	}
}

func TestQueueLostAcknowledgement(t *testing.T) {
	h := &queueTestHub{current: queueTurn{"origin", "completed"}, fail: true}
	q := newMessageQueue(t.TempDir(), h, nil)
	defer q.close()
	queueTestRPC(t, q, "add", "1")
	s := queueWait(t, q, func(s queueSnapshot) bool { return s.Paused })
	if s.Reason != "uncertain" || s.Items[0].State != "waiting" {
		t.Fatal(s)
	}
	h.finish(q, "completed")
	queueTestRPC(t, q, "add", "2")
	if h.count() != 1 {
		t.Fatal("replayed unconfirmed delivery")
	}
}

func TestQueuePendingAndConcurrentEdits(t *testing.T) {
	h := &queueTestHub{current: queueTurn{"origin", "completed"}, pending: true, hold: make(chan struct{})}
	q := newMessageQueue(t.TempDir(), h, nil)
	defer q.close()
	queueTestRPC(t, q, "add", "1")
	queueTestRPC(t, q, "add", "2")
	if h.count() != 0 {
		t.Fatal("sent during pending approval")
	}
	h.mu.Lock()
	h.pending = false
	h.mu.Unlock()
	q.observe(appserver.Envelope{Kind: "pending_requests"})
	queueWait(t, q, func(s queueSnapshot) bool { return s.Items[0].State == "sending" })
	queueTestRPC(t, q, "remove", "2")
	_, _, err := q.rpc(context.Background(), "queue/remove", json.RawMessage(`{"threadId":"t","id":"1"}`))
	if err == nil {
		t.Fatal("removed item in flight")
	}
	queueTestRPC(t, q, "add", "3")
	close(h.hold)
	s := queueWait(t, q, func(s queueSnapshot) bool { return len(s.Items) == 1 })
	if s.Items[0].ID != "3" || h.count() != 1 {
		t.Fatal(s)
	}
}

func TestQueueAttachment(t *testing.T) {
	root := t.TempDir()
	q := newMessageQueue(filepath.Join(root, "queues", "account"), &queueTestHub{}, nil)
	defer q.close()
	file := filepath.Join(root, "uploads", "a", "note.txt")
	item := queueItem{Draft: queueJSON(map[string]any{"attachments": []any{map[string]string{"path": file, "id": "a", "filename": "note.txt"}}})}
	if q.attachmentsReady(item) {
		t.Fatal("missing file accepted")
	}
	if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("test"), 0600); err != nil {
		t.Fatal(err)
	}
	if !q.attachmentsReady(item) {
		t.Fatal("file unavailable")
	}
}

func TestQueueReconcile(t *testing.T) {
	for _, tc := range []struct {
		name                              string
		legacy, unavailable, disconnected bool
		reason                            string
		fullReads, calls                  int
	}{
		{"header only", false, false, false, "", 0, 1},
		{"legacy server", true, false, false, "", 1, 1},
		{"model unavailable", false, true, false, "unavailable", 0, 0},
		{"lost connection", false, false, true, "uncertain", 0, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := &queueTestHub{current: queueTurn{"origin", "completed"}, offline: true, legacy: tc.legacy, unavailableModel: tc.unavailable, disconnected: tc.disconnected}
			q := newMessageQueue(t.TempDir(), h, nil)
			defer q.close()
			queueTestRPC(t, q, "add", "1")
			if h.count() != 0 {
				t.Fatal("sent while offline")
			}
			h.mu.Lock()
			h.offline = false
			h.mu.Unlock()
			q.observe(appserver.Envelope{Kind: "status"})
			s := queueWait(t, q, func(s queueSnapshot) bool { return len(s.Items) == 0 || s.Paused })
			h.mu.Lock()
			defer h.mu.Unlock()
			if s.Reason != tc.reason || h.fullReads != tc.fullReads || len(h.calls) != tc.calls {
				t.Fatal(s, h.fullReads, h.calls)
			}
		})
	}
}

func TestQueueCrashDuringSend(t *testing.T) {
	dir := t.TempDir()
	h := &queueTestHub{current: queueTurn{"origin", "completed"}, hold: make(chan struct{})}
	q := newMessageQueue(dir, h, nil)
	defer q.close()
	queueTestRPC(t, q, "add", "1")
	queueWait(t, q, func(s queueSnapshot) bool { return len(s.Items) == 1 && s.Items[0].State == "sending" })
	recovered := newMessageQueue(dir, h, nil)
	defer recovered.close()
	s := queueTestRPC(t, recovered, "list", "")
	if !s.Paused || s.Reason != "uncertain" || s.Items[0].State != "waiting" {
		t.Fatal(s)
	}
}

func TestQueueRejectCrossThread(t *testing.T) {
	h := &queueTestHub{}
	q := newMessageQueue(t.TempDir(), h, nil)
	defer q.close()
	_, _, err := q.rpc(context.Background(), "queue/add", json.RawMessage(`{"threadId":"a","params":{"threadId":"b","input":[{"type":"text","text":"wrong thread"}]},"id":"a","draft":{}}`))
	if err == nil {
		t.Fatal("cross-thread payload accepted")
	}
}
