package server

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"github.com/IkariKr/codex-server/internal/appserver"
)

type queueTurn struct{ ID, Status string }

type queueThread struct {
	ID     string
	Status struct{ Type string }
	Turns  []queueTurn
}

func (q *messageQueue) observe(env appserver.Envelope) {
	switch env.Kind {
	case "status", "pending_requests":
		q.mu.Lock()
		defer q.mu.Unlock()
		for _, l := range q.lanes {
			q.kick(l)
		}
		return
	case "notification":
	default:
		return
	}
	switch env.Method {
	case "turn/started", "turn/completed", "thread/archived", "thread/deleted", "thread/status/changed", "serverRequest/resolved":
	default:
		return
	}
	var p struct {
		ThreadID string
		Turn     queueTurn
	}
	if json.Unmarshal(env.Params, &p) != nil {
		return
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	l := q.lanes[p.ThreadID]
	if l == nil || len(l.Items) == 0 || q.ctx.Err() != nil {
		return
	}
	switch env.Method {
	case "thread/deleted", "thread/archived":
		q.pause(l, "archived")
		return
	case "turn/started":
		l.expected = p.Turn.ID
		l.manual = false
	case "turn/completed":
		if l.expected != "" && p.Turn.ID != l.expected {
			return
		}
		if !l.Paused && p.Turn.Status != "completed" {
			q.pause(l, queueFailure(p.Turn.Status))
			return
		}
	}
	q.kick(l)
}

func queueFailure(status string) string {
	if status == "interrupted" {
		return "stopped"
	}
	return "failed"
}

// Notifications drive normal progress. Recheck only nonempty queues as
// a fallback for missed notifications after reconnects or tab closures.
func (q *messageQueue) recoverMissedEvents() {
	defer q.wg.Done()
	ticker := time.NewTicker(45 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-q.ctx.Done():
			return
		case <-ticker.C:
			q.mu.Lock()
			for _, l := range q.lanes {
				q.kick(l)
			}
			q.mu.Unlock()
		}
	}
}

func (q *messageQueue) pending(id string) bool {
	for _, request := range q.hub.Pending() {
		var p struct{ ThreadID string }
		if json.Unmarshal(request.Params, &p) != nil || p.ThreadID == "" || p.ThreadID == id {
			return true
		}
	}
	return false
}

// Caller holds q.mu. Reads run concurrently across threads; each lane
// has one reconciliation worker and at most one in-flight delivery.
func (q *messageQueue) kick(l *queueLane) {
	if q.loadErr != nil || l.Paused || len(l.Items) == 0 || l.posting || q.ctx.Err() != nil || !q.hub.Status().Connected {
		return
	}
	if l.checking {
		l.dirty = true
		return
	}
	if q.pending(l.ThreadID) {
		return
	}
	l.checking = true
	l.dirty = false
	id := l.ThreadID
	epoch := q.hub.Status().Epoch
	item := l.Items[0]
	q.wg.Add(1)
	go func() {
		defer q.wg.Done()
		thread, err := q.readThread(id)
		if err == nil && thread.Status.Type == "idle" && !q.modelAvailable(item) {
			err = errors.New("queued model unavailable")
		}
		q.mu.Lock()
		defer q.mu.Unlock()
		l.checking = false
		status := q.hub.Status()
		if q.ctx.Err() != nil || l.Paused || len(l.Items) == 0 || l.posting || !status.Connected {
			return
		}
		if status.Epoch != epoch || l.dirty {
			q.kick(l)
			return
		}
		if err != nil || (thread.Status.Type != "active" && thread.Status.Type != "idle") {
			q.pause(l, "unavailable")
			return
		}
		if thread.Status.Type == "active" || q.pending(id) {
			return
		}
		if len(thread.Turns) > 0 {
			t := thread.Turns[len(thread.Turns)-1]
			if t.Status == "inProgress" {
				l.expected = t.ID
				l.manual = false
				return
			}
			// History can trail a turn/start acknowledgement. Never start another
			// turn based on the preceding turn's successful completion.
			if l.expected != "" && l.expected != t.ID {
				if !slices.ContainsFunc(thread.Turns, func(turn queueTurn) bool { return turn.ID == l.expected }) {
					return
				}
			}
			if !l.manual && t.Status != "completed" {
				q.pause(l, queueFailure(t.Status))
				return
			}
		} else if l.expected != "" {
			return
		}
		_, _, _ = q.post(l, 0, "")
	}()
}

// Avoid reading an entire rollout on every queue operation. Older
// app-server versions lack thread/turns/list, so retain a read fallback.
func (q *messageQueue) readThread(id string) (queueThread, error) {
	ctx, cancel := context.WithTimeout(q.ctx, 30*time.Second)
	defer cancel()
	read := func(method string, full bool) (queueThread, error) {
		params := map[string]any{"threadId": id}
		if method == "thread/read" {
			params["includeTurns"] = full
		}
		raw, rpcErr, err := q.hub.Call(ctx, method, queueJSON(params))
		var res struct{ Thread queueThread }
		if err != nil || rpcErr != nil || json.Unmarshal(raw, &res) != nil || res.Thread.ID != id {
			return queueThread{}, errors.New("queue thread unavailable")
		}
		return res.Thread, nil
	}
	t, err := read("thread/read", false)
	if err != nil {
		return t, err
	}
	if t.Status.Type == "notLoaded" {
		t, err = read("thread/resume", false)
		if err != nil {
			return t, err
		}
	}
	switch t.Status.Type {
	case "active":
		return t, nil
	case "idle":
	default:
		return t, errors.New("queue thread is not ready")
	}
	if len(t.Turns) > 0 {
		return t, nil
	}
	raw, rpcErr, err := q.hub.Call(ctx, "thread/turns/list", queueJSON(map[string]any{"threadId": id, "itemsView": "notLoaded", "sortDirection": "desc", "limit": 8}))
	if err != nil {
		return t, err
	}
	var list struct{ Data []queueTurn }
	if rpcErr != nil || json.Unmarshal(raw, &list) != nil || list.Data == nil {
		return read("thread/read", true)
	}
	slices.Reverse(list.Data)
	t.Turns = list.Data
	return t, nil
}

// A queued model may disappear between enqueue and delivery. Never
// silently downgrade a stored selection to whichever model is default.
func (q *messageQueue) modelAvailable(item queueItem) bool {
	var input struct{ Model string }
	if json.Unmarshal(item.Params, &input) != nil {
		return false
	}
	if input.Model == "" {
		return true
	}
	ctx, cancel := context.WithTimeout(q.ctx, 15*time.Second)
	defer cancel()
	raw, re, err := q.hub.Call(ctx, "model/list", json.RawMessage(`{"limit":50}`))
	var models struct {
		Data       []struct{ Model string }
		NextCursor string
	}
	if err != nil || re != nil || json.Unmarshal(raw, &models) != nil {
		return false
	}
	for _, m := range models.Data {
		if m.Model == input.Model {
			return true
		}
	}
	// Only reject if the catalog is exhaustive. Otherwise turn/start
	// performs validation and reports any rejection to the queue.
	return models.NextCursor != ""
}

// post enters and returns with q.mu locked. Persist sending before the
// upstream call: even a crash in the acknowledgement window must never
// silently replay a possibly delivered message.
func (q *messageQueue) post(l *queueLane, i int, turnID string) (json.RawMessage, *appserver.RPCError, error) {
	item := l.Items[i]
	if !q.attachmentsReady(item) {
		q.pause(l, "attachment")
		return nil, nil, errors.New("attachment unavailable")
	}
	method, params := "turn/start", item.Params
	if turnID != "" {
		var p struct{ Input json.RawMessage }
		if json.Unmarshal(params, &p) != nil {
			return nil, nil, errors.New("invalid input")
		}
		method = "turn/steer"
		params = queueJSON(map[string]any{"threadId": l.ThreadID, "expectedTurnId": turnID, "input": p.Input})
	}
	r := l.copyRecord()
	r.Items[i].State = "sending"
	if err := q.commit(l, r); err != nil {
		q.pause(l, "unavailable")
		return nil, nil, err
	}
	l.posting = true
	if turnID == "" {
		l.expected = ""
		l.manual = false
	}
	q.wg.Add(1)
	defer q.wg.Done()
	q.mu.Unlock()
	ctx, cancel := context.WithTimeout(q.ctx, 45*time.Second)
	result, rpcErr, err := q.hub.Call(ctx, method, params)
	cancel()
	q.mu.Lock()
	l.posting = false
	r = l.copyRecord()
	// Other items can be added or removed while this message is sending.
	i = slices.IndexFunc(r.Items, func(x queueItem) bool { return x.ID == item.ID })
	r.Items[i].State = "waiting"
	var reply struct{ Turn queueTurn }
	if turnID == "" && rpcErr == nil && err == nil && (json.Unmarshal(result, &reply) != nil || reply.Turn.ID == "") {
		err = errors.New("turn delivery unknown")
	}
	switch {
	case err != nil || (rpcErr != nil && rpcErr.Code == -32000):
		r.Paused = true
		r.Reason = "uncertain"
	case rpcErr != nil:
		// Steering a just-completed turn can be rejected. Keep the message
		// queued and let it run normally after checking the current thread.
		if turnID == "" {
			r.Paused = true
			r.Reason = "failed"
		}
	default:
		r.remove(i)
		if turnID == "" {
			var draft struct{ Mode string }
			_ = json.Unmarshal(item.Draft, &draft)
			r.LastStarted = &queueStarted{ID: reply.Turn.ID, Mode: draft.Mode}
			if l.expected == "" {
				l.expected = reply.Turn.ID
			}
			if len(r.Items) > 0 && (reply.Turn.Status == "failed" || reply.Turn.Status == "interrupted") {
				r.Paused = true
				r.Reason = queueFailure(reply.Turn.Status)
			}
		}
	}
	if saveErr := q.commit(l, r); saveErr != nil {
		l.queueRecord = r
		l.Revision++
		q.pause(l, "uncertain")
		if len(l.Items) == 0 {
			q.emit(l)
		}
		return nil, nil, saveErr
	}
	q.kick(l)
	return queueJSON(l.queueSnapshot), rpcErr, err
}
