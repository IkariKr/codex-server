package server

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/IkariKr/codex-server/internal/appserver"
)

type queueHub interface {
	Call(context.Context, string, json.RawMessage) (json.RawMessage, *appserver.RPCError, error)
	Status() appserver.StatusSnapshot
	Pending() []appserver.PendingRequest
}

type queueItem struct {
	ID     string          `json:"id"`
	Params json.RawMessage `json:"params"`
	Draft  json.RawMessage `json:"draft"`
	State  string          `json:"state"`
}

type queueStarted struct {
	ID   string `json:"id"`
	Mode string `json:"mode"`
}

type queueSnapshot struct {
	ThreadID    string        `json:"threadId"`
	Revision    uint64        `json:"revision"`
	Items       []queueItem   `json:"items"`
	Paused      bool          `json:"paused"`
	Reason      string        `json:"reason"`
	LastStarted *queueStarted `json:"lastStarted,omitempty"`
}

type queueRecord struct {
	queueSnapshot
	// Keep a bounded set of consumed client IDs so a lost acknowledgement
	// cannot enqueue the same message again after a reconnect.
	Consumed []string `json:"consumed,omitempty"`
}

type queueLane struct {
	queueRecord
	expected                 string
	checking, dirty, posting bool
	manual                   bool
}

type messageQueue struct {
	dir     string
	hub     queueHub
	notify  func(json.RawMessage)
	ctx     context.Context
	cancel  context.CancelFunc
	mu      sync.Mutex
	wg      sync.WaitGroup
	lanes   map[string]*queueLane
	loadErr error
}

func newMessageQueue(dir string, hub queueHub, notify func(json.RawMessage)) *messageQueue {
	return openMessageQueue(dir, hub, notify, true)
}

func openMessageQueue(dir string, hub queueHub, notify func(json.RawMessage), verified bool) *messageQueue {
	ctx, cancel := context.WithCancel(context.Background())
	q := &messageQueue{dir: dir, hub: hub, notify: notify, ctx: ctx, cancel: cancel, lanes: make(map[string]*queueLane)}
	q.loadErr = q.load(verified)
	if q.loadErr == nil {
		q.mu.Lock()
		for _, l := range q.lanes {
			q.kick(l)
		}
		q.mu.Unlock()
	}
	q.wg.Add(1)
	go q.recoverMissedEvents()
	return q
}

func (q *messageQueue) close() {
	q.mu.Lock()
	q.cancel()
	q.mu.Unlock()
	q.wg.Wait()
}

func (q *messageQueue) file(id string) string {
	return filepath.Join(q.dir, fmt.Sprintf("%x.json", sha256.Sum256([]byte(id))))
}

func (q *messageQueue) load(verified bool) error {
	entries, err := os.ReadDir(q.dir)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, e := range entries {
		if e.IsDir() || filepath.Ext(e.Name()) != ".json" {
			continue
		}
		file := filepath.Join(q.dir, e.Name())
		data, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		var r queueRecord
		if json.Unmarshal(data, &r) != nil || r.ThreadID == "" || file != q.file(r.ThreadID) {
			return errors.New("invalid saved queue")
		}
		if len(r.Items) > 0 {
			// Only undo the automatic pause written by older versions. Keep
			// genuine stops and failures, and never replay an unconfirmed send.
			if r.Reason == "restart" {
				r.Paused, r.Reason = false, ""
			}
			if !verified && !r.Paused {
				r.Paused, r.Reason = true, "identity"
			}
			for i := range r.Items {
				if r.Items[i].State != "waiting" {
					r.Items[i].State = "waiting"
					r.Paused, r.Reason = true, "uncertain"
				}
			}
			r.Revision++
		}
		q.lanes[r.ThreadID] = &queueLane{queueRecord: r}
	}
	return nil
}

func (q *messageQueue) save(r queueRecord) error {
	if err := os.MkdirAll(q.dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(q.dir, ".queue-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(r)
	if err == nil {
		err = f.Sync()
	}
	if ce := f.Close(); err == nil {
		err = ce
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), q.file(r.ThreadID))
}

func queueJSON(v any) json.RawMessage { b, _ := json.Marshal(v); return b }

func (l *queueLane) copyRecord() queueRecord {
	r := l.queueRecord
	r.Items = slices.Clone(r.Items)
	return r
}

func (r *queueRecord) remove(i int) {
	r.Consumed = append(r.Consumed, r.Items[i].ID)
	if len(r.Consumed) > 128 {
		r.Consumed = r.Consumed[len(r.Consumed)-128:]
	}
	r.Items = slices.Delete(r.Items, i, i+1)
	if len(r.Items) == 0 {
		r.Paused = false
		r.Reason = ""
	}
}

func (q *messageQueue) commit(l *queueLane, r queueRecord) error {
	r.Revision++
	if err := q.save(r); err != nil {
		return errors.New("could not persist message queue")
	}
	l.queueRecord = r
	q.emit(l)
	return nil
}

func (q *messageQueue) emit(l *queueLane) {
	if q.notify != nil {
		q.notify(queueJSON(l.queueSnapshot))
	}
}

func (q *messageQueue) pause(l *queueLane, reason string) {
	if len(l.Items) == 0 {
		return
	}
	r := l.queueRecord
	r.Paused = true
	r.Reason = reason
	if q.commit(l, r) != nil {
		// Never continue in memory after a storage failure. An in-flight
		// delivery on disk is recovered as uncertain.
		l.queueRecord = r
		l.Revision++
		q.emit(l)
	}
}

type queueRequest struct {
	ThreadID string          `json:"threadId"`
	TurnID   string          `json:"turnId"`
	ID       string          `json:"id"`
	Params   json.RawMessage `json:"params"`
	Draft    json.RawMessage `json:"draft"`
}

func (q *messageQueue) rpc(ctx context.Context, method string, params json.RawMessage) (json.RawMessage, *appserver.RPCError, error) {
	var req queueRequest
	if json.Unmarshal(params, &req) != nil || req.ThreadID == "" || len(req.ThreadID) > 256 || len(req.ID) > 256 || len(req.TurnID) > 256 {
		return nil, nil, errors.New("invalid queue request")
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.ctx.Err() != nil || q.loadErr != nil {
		return nil, nil, errors.New("queue unavailable")
	}
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	l := q.lanes[req.ThreadID]
	if l == nil {
		l = &queueLane{queueRecord: queueRecord{queueSnapshot: queueSnapshot{ThreadID: req.ThreadID, Items: []queueItem{}}}}
	}
	if method == "queue/list" {
		return queueJSON(l.queueSnapshot), nil, nil
	}
	idx := slices.IndexFunc(l.Items, func(item queueItem) bool { return item.ID == req.ID })
	r := l.copyRecord()
	switch method {
	case "queue/add":
		if idx >= 0 || slices.Contains(l.Consumed, req.ID) {
			return queueJSON(l.queueSnapshot), nil, nil
		}
		var p struct {
			ThreadID string
			Input    []json.RawMessage
		}
		var draft map[string]json.RawMessage
		if req.ID == "" || json.Unmarshal(req.Params, &p) != nil || p.ThreadID != req.ThreadID || len(p.Input) == 0 || json.Unmarshal(req.Draft, &draft) != nil || draft == nil {
			return nil, nil, errors.New("invalid queued message")
		}
		if len(r.Items) >= 100 || len(params)+len(queueJSON(r)) > 8<<20 {
			return nil, nil, errors.New("queue full")
		}
		r.Items = append(r.Items, queueItem{ID: req.ID, Draft: req.Draft, Params: req.Params, State: "waiting"})
	case "queue/remove", "queue/steer":
		if idx < 0 || r.Items[idx].State != "waiting" {
			return nil, nil, errors.New("message is no longer waiting")
		}
		if method == "queue/steer" {
			if l.posting || req.TurnID == "" || !q.hub.Status().Connected || (l.expected != "" && l.expected != req.TurnID) {
				return nil, nil, errors.New("turn changed")
			}
			return q.post(l, idx, req.TurnID)
		}
		r.remove(idx)
	case "queue/resume":
		if !r.Paused || l.posting {
			return nil, nil, errors.New("queue is not paused")
		}
		r.Paused = false
		r.Reason = ""
	default:
		return nil, nil, errors.New("unsupported queue method")
	}
	if err := q.commit(l, r); err != nil {
		return nil, nil, err
	}
	q.lanes[req.ThreadID] = l
	if method == "queue/add" && len(l.Items) == 1 {
		l.expected = req.TurnID
		l.manual = false
	}
	if method == "queue/resume" {
		l.expected = ""
		l.manual = true
	}
	q.kick(l)
	return queueJSON(l.queueSnapshot), nil, nil
}

// Uploads live two levels above the account-specific queue directory.
func (q *messageQueue) attachmentsReady(item queueItem) bool {
	var draft struct {
		Attachments []struct{ Path, ID, Filename string }
	}
	if json.Unmarshal(item.Draft, &draft) != nil {
		return false
	}
	for _, a := range draft.Attachments {
		if a.ID == "" || strings.ContainsAny(a.ID, `/\`) || strings.Contains(a.ID, "..") || a.Filename != sanitizeFilename(a.Filename) {
			return false
		}
		target := filepath.Join(q.dir, "..", "..", "uploads", a.ID, a.Filename)
		actual, err := filepath.Abs(a.Path)
		if err != nil {
			return false
		}
		expected, err := filepath.Abs(target)
		if err != nil || expected != actual {
			return false
		}
		if st, err := os.Stat(target); err != nil || !st.Mode().IsRegular() {
			return false
		}
	}
	return true
}
