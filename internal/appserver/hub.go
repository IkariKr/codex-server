package appserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

// Envelope is the JSON structure exchanged between codex-server and browser clients.
type Envelope struct {
	Kind    string            `json:"kind"`
	ID      json.RawMessage   `json:"id,omitempty"`
	Epoch   uint64            `json:"epoch,omitempty"`
	Method  string            `json:"method,omitempty"`
	Params  json.RawMessage   `json:"params,omitempty"`
	Result  json.RawMessage   `json:"result,omitempty"`
	Error   *RPCError         `json:"error,omitempty"`
	Status  *StatusSnapshot   `json:"status,omitempty"`
	Pending *[]PendingRequest `json:"items,omitempty"`
}

// RPCError represents a JSON-RPC 2.0 error object.
type RPCError struct {
	Code    int             `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data,omitempty"`
}

// StatusSnapshot describes the upstream app-server connection health.
type StatusSnapshot struct {
	DeviceName       string `json:"deviceName,omitempty"`
	Connected        bool   `json:"connected"`
	Epoch            uint64 `json:"epoch"`
	UpstreamURL      string `json:"upstreamUrl"`
	LastError        string `json:"lastError,omitempty"`
	ClientCount      int    `json:"clientCount"`
	PendingApprovals int    `json:"pendingApprovals"`
}

// PendingRequest represents an unanswered ServerRequest (approval/input prompt).
type PendingRequest struct {
	Key       string          `json:"key"`
	Epoch     uint64          `json:"epoch"`
	ID        json.RawMessage `json:"id"`
	Method    string          `json:"method"`
	Params    json.RawMessage `json:"params,omitempty"`
	Answering bool            `json:"-"`
}

type rpcEnvelope struct {
	JSONRPC string          `json:"jsonrpc,omitempty"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *RPCError       `json:"error,omitempty"`
}

type rpcResult struct {
	result json.RawMessage
	err    *RPCError
}

// Subscriber receives real-time status, notifications, and approval requests from the Hub.
type Subscriber struct {
	internal bool
	C        chan Envelope
}

// Hub maintains a single persistent JSON-RPC WebSocket session with codex app-server
// and multiplexes requests and events across connected browser clients.
type Hub struct {
	deviceName  string
	upstreamURL string
	clientName  string
	version     string
	dialHTTP    *http.Client

	ctx    context.Context
	cancel context.CancelFunc

	mu                sync.Mutex
	conn              *websocket.Conn
	connected         bool
	epoch             uint64
	accountGeneration uint64
	lastError         string
	nextID            atomic.Int64
	inFlight          map[string]chan rpcResult
	pending           map[string]*PendingRequest
	subscribers       map[*Subscriber]struct{}
	writeMu           sync.Mutex
}

// NewHub constructs an app-server Hub.
func NewHub(upstreamURL, version string) *Hub {
	ctx, cancel := context.WithCancel(context.Background())
	name, _ := os.Hostname()
	return &Hub{
		deviceName:  name,
		upstreamURL: upstreamURL,
		clientName:  "codex-server",
		version:     version,
		dialHTTP: &http.Client{
			Transport: &http.Transport{Proxy: nil},
		},
		ctx:         ctx,
		cancel:      cancel,
		inFlight:    make(map[string]chan rpcResult),
		pending:     make(map[string]*PendingRequest),
		subscribers: make(map[*Subscriber]struct{}),
	}
}

// Start begins the background upstream connection loop.
func (h *Hub) Start() {
	go h.connectLoop()
}

// Close shuts down the hub and closes any active upstream connection.
func (h *Hub) Close() {
	h.cancel()
	h.mu.Lock()
	conn := h.conn
	h.conn = nil
	h.connected = false
	h.mu.Unlock()
	if conn != nil {
		_ = conn.Close(websocket.StatusNormalClosure, "shutdown")
	}
}

// Subscribe registers a browser event listener and returns its initial status and pending approvals.
func (h *Hub) Subscribe() (*Subscriber, StatusSnapshot, []PendingRequest) {
	return h.subscribe(false)
}

// SubscribeScheduler observes lifecycle changes even when no browser is open.
func (h *Hub) SubscribeScheduler() *Subscriber {
	sub, _, _ := h.subscribe(true)
	return sub
}

func (h *Hub) subscribe(internal bool) (*Subscriber, StatusSnapshot, []PendingRequest) {
	sub := &Subscriber{C: make(chan Envelope, 256), internal: internal}
	h.mu.Lock()
	h.subscribers[sub] = struct{}{}
	status := h.statusLocked()
	pending := h.pendingListLocked()
	h.mu.Unlock()
	return sub, status, pending
}

// Unsubscribe removes a browser event listener.
func (h *Hub) Unsubscribe(sub *Subscriber) {
	h.mu.Lock()
	delete(h.subscribers, sub)
	h.mu.Unlock()
}

// Status returns a snapshot of upstream health and active client counts.
func (h *Hub) Status() StatusSnapshot {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.statusLocked()
}

func (h *Hub) statusLocked() StatusSnapshot {
	clients := 0
	for sub := range h.subscribers {
		if !sub.internal {
			clients++
		}
	}
	return StatusSnapshot{
		DeviceName:       h.deviceName,
		Connected:        h.connected,
		Epoch:            h.epoch,
		UpstreamURL:      h.upstreamURL,
		LastError:        h.lastError,
		ClientCount:      clients,
		PendingApprovals: len(h.pending),
	}
}

func (h *Hub) pendingListLocked() []PendingRequest {
	out := make([]PendingRequest, 0, len(h.pending))
	for _, item := range h.pending {
		out = append(out, *item)
	}
	return out
}

// Call invokes a JSON-RPC request on the upstream app-server and waits for its response.
func (h *Hub) Call(ctx context.Context, method string, params json.RawMessage) (json.RawMessage, *RPCError, error) {
	h.mu.Lock()
	if !h.connected || h.conn == nil {
		h.mu.Unlock()
		return nil, nil, errors.New("upstream app-server is not ready")
	}
	conn := h.conn
	h.mu.Unlock()
	return h.callOnConn(ctx, conn, method, params)
}

// CallInSession binds a queued action to the connection that identified its owner.
func (h *Hub) CallInSession(ctx context.Context, epoch, generation uint64, method string, params json.RawMessage) (json.RawMessage, *RPCError, error) {
	h.mu.Lock()
	conn := h.conn
	ok := conn != nil && h.connected && h.epoch == epoch && h.accountGeneration == generation
	h.mu.Unlock()
	if !ok {
		return nil, nil, errors.New("queue session changed")
	}
	return h.callOnConn(ctx, conn, method, params)
}

func (h *Hub) callOnConn(ctx context.Context, conn *websocket.Conn, method string, params json.RawMessage) (json.RawMessage, *RPCError, error) {
	idNum := h.nextID.Add(1)
	idRaw := json.RawMessage(fmt.Sprintf("%d", idNum))
	idKey := string(idRaw)

	ch := make(chan rpcResult, 1)
	h.mu.Lock()
	if h.conn != conn {
		h.mu.Unlock()
		return nil, nil, errors.New("upstream connection replaced")
	}
	h.inFlight[idKey] = ch
	h.mu.Unlock()

	defer func() {
		h.mu.Lock()
		delete(h.inFlight, idKey)
		h.mu.Unlock()
	}()

	req := rpcEnvelope{
		ID:     idRaw,
		Method: method,
		Params: params,
	}
	if err := h.writeJSON(ctx, conn, req); err != nil {
		return nil, nil, err
	}

	select {
	case res := <-ch:
		return res.result, res.err, nil
	case <-ctx.Done():
		return nil, nil, ctx.Err()
	case <-h.ctx.Done():
		return nil, nil, errors.New("hub closed")
	}
}

// RespondServerRequest sends a browser user's approval/question response back to the upstream app-server,
// enforcing single-consumer semantics and strict non-zero connection epoch matching.
func (h *Hub) RespondServerRequest(ctx context.Context, idRaw json.RawMessage, epoch uint64, result json.RawMessage, rpcErr *RPCError) error {
	idKey := normalizeIDKey(idRaw)
	if idKey == "" {
		return errors.New("missing server request id")
	}
	if epoch == 0 {
		return errors.New("missing connection epoch")
	}

	h.mu.Lock()
	if !h.connected || h.conn == nil {
		h.mu.Unlock()
		return errors.New("upstream app-server is disconnected")
	}
	req, exists := h.pending[idKey]
	if !exists {
		h.mu.Unlock()
		return errors.New("approval request already resolved or expired")
	}
	if req.Epoch != epoch {
		h.mu.Unlock()
		return errors.New("approval belongs to an older upstream session")
	}
	if req.Answering {
		h.mu.Unlock()
		return errors.New("approval is already being submitted")
	}
	req.Answering = true
	conn := h.conn
	currentEpoch := h.epoch
	h.mu.Unlock()

	resp := rpcEnvelope{
		ID:     idRaw,
		Result: result,
		Error:  rpcErr,
	}
	if err := h.writeJSON(ctx, conn, resp); err != nil {
		h.mu.Lock()
		if cur, ok := h.pending[idKey]; ok && cur == req && h.epoch == currentEpoch {
			cur.Answering = false
		}
		h.mu.Unlock()
		return err
	}

	h.mu.Lock()
	if cur, ok := h.pending[idKey]; ok && cur == req {
		delete(h.pending, idKey)
	}
	pending := h.pendingListLocked()
	status := h.statusLocked()
	h.mu.Unlock()

	h.broadcast(NewPendingEnvelope(pending))
	h.broadcast(Envelope{Kind: "status", Status: &status})
	return nil
}

func (h *Hub) connectLoop() {
	backoff := 500 * time.Millisecond
	for {
		if h.ctx.Err() != nil {
			return
		}
		err := h.runSingleSession()
		if h.ctx.Err() != nil {
			return
		}
		if err != nil {
			log.Printf("[appserver-hub] disconnected from %s: %v", h.upstreamURL, err)
			h.setDisconnected(err.Error())
		} else {
			h.setDisconnected("")
		}

		select {
		case <-h.ctx.Done():
			return
		case <-time.After(backoff):
		}
		if backoff < 5*time.Second {
			backoff *= 2
			if backoff > 5*time.Second {
				backoff = 5 * time.Second
			}
		}
	}
}

func (h *Hub) runSingleSession() error {
	dialCtx, cancel := context.WithTimeout(h.ctx, 8*time.Second)
	defer cancel()

	conn, _, err := websocket.Dial(dialCtx, h.upstreamURL, &websocket.DialOptions{
		HTTPClient: h.dialHTTP,
	})
	if err != nil {
		return err
	}
	conn.SetReadLimit(16 * 1024 * 1024)

	// Attach transport first without marking protocol ready until initialize succeeds.
	h.mu.Lock()
	h.conn = conn
	h.connected = false
	h.lastError = ""
	h.mu.Unlock()

	readErrCh := make(chan error, 1)
	go func() {
		readErrCh <- h.readLoop(conn)
	}()

	initParams, _ := json.Marshal(map[string]any{
		"clientInfo": map[string]any{
			"name":    h.clientName,
			"title":   "Codex Server",
			"version": h.version,
		},
		"capabilities": map[string]any{
			"experimentalApi": true,
		},
	})
	initCtx, initCancel := context.WithTimeout(h.ctx, 8*time.Second)
	_, rpcErr, callErr := h.callOnConn(initCtx, conn, "initialize", initParams)
	initCancel()
	if callErr != nil || rpcErr != nil {
		_ = conn.Close(websocket.StatusInternalError, "initialize failed")
		<-readErrCh
		if callErr != nil {
			return fmt.Errorf("initialize failed: %w", callErr)
		}
		return fmt.Errorf("initialize rpc error: %s", rpcErr.Message)
	}

	if err := h.writeJSON(h.ctx, conn, rpcEnvelope{Method: "initialized"}); err != nil {
		_ = conn.Close(websocket.StatusInternalError, "initialized notify failed")
		<-readErrCh
		return err
	}

	h.mu.Lock()
	h.epoch++
	h.connected = true
	h.lastError = ""
	pending := h.pendingListLocked()
	h.mu.Unlock()

	h.broadcast(NewPendingEnvelope(pending))
	h.broadcastStatus()
	return <-readErrCh
}

func (h *Hub) readLoop(conn *websocket.Conn) error {
	for {
		_, data, err := conn.Read(h.ctx)
		if err != nil {
			return err
		}
		var msg rpcEnvelope
		if err := json.Unmarshal(data, &msg); err != nil {
			continue
		}

		hasID := len(msg.ID) > 0 && string(msg.ID) != "null"
		if msg.Method != "" && hasID {
			key := normalizeIDKey(msg.ID)
			h.mu.Lock()
			req := &PendingRequest{
				Key:    key,
				Epoch:  h.epoch,
				ID:     append(json.RawMessage(nil), msg.ID...),
				Method: msg.Method,
				Params: append(json.RawMessage(nil), msg.Params...),
			}
			h.pending[key] = req
			h.mu.Unlock()
			h.broadcast(Envelope{
				Kind:   "server_request",
				ID:     req.ID,
				Epoch:  req.Epoch,
				Method: req.Method,
				Params: req.Params,
			})
			h.broadcastStatus()
			continue
		}

		if msg.Method != "" {
			if msg.Method == "account/updated" {
				h.mu.Lock()
				h.accountGeneration++
				h.mu.Unlock()
			}
			if msg.Method == "serverRequest/resolved" {
				h.resolvePendingByNotification(msg.Params)
			}
			h.broadcast(Envelope{
				Kind:   "notification",
				Method: msg.Method,
				Params: msg.Params,
			})
			continue
		}

		if hasID {
			key := normalizeIDKey(msg.ID)
			h.mu.Lock()
			ch := h.inFlight[key]
			delete(h.inFlight, key)
			h.mu.Unlock()
			if ch != nil {
				ch <- rpcResult{result: msg.Result, err: msg.Error}
			}
		}
	}
}

func (h *Hub) resolvePendingByNotification(params json.RawMessage) {
	var body struct {
		RequestID json.RawMessage `json:"requestId"`
	}
	if err := json.Unmarshal(params, &body); err != nil {
		return
	}
	key := normalizeIDKey(body.RequestID)
	if key == "" {
		return
	}
	h.mu.Lock()
	_, existed := h.pending[key]
	delete(h.pending, key)
	pending := h.pendingListLocked()
	h.mu.Unlock()
	if existed {
		h.broadcast(NewPendingEnvelope(pending))
		h.broadcastStatus()
	}
}

// NewPendingEnvelope wraps pending server requests so empty snapshots still emit `"items": []`.
func NewPendingEnvelope(list []PendingRequest) Envelope {
	if list == nil {
		list = []PendingRequest{}
	}
	return Envelope{Kind: "pending_requests", Pending: &list}
}

func (h *Hub) setDisconnected(errMsg string) {
	h.mu.Lock()
	h.conn = nil
	h.connected = false
	h.lastError = errMsg
	for key, ch := range h.inFlight {
		ch <- rpcResult{err: &RPCError{Code: -32000, Message: "upstream app-server disconnected"}}
		delete(h.inFlight, key)
	}
	h.pending = make(map[string]*PendingRequest)
	h.mu.Unlock()
	h.broadcast(NewPendingEnvelope([]PendingRequest{}))
	h.broadcastStatus()
}

func (h *Hub) broadcastStatus() {
	status := h.Status()
	h.broadcast(Envelope{
		Kind:   "status",
		Status: &status,
	})
}

func (h *Hub) broadcast(env Envelope) {
	h.mu.Lock()
	subs := make([]*Subscriber, 0, len(h.subscribers))
	for s := range h.subscribers {
		if s.internal && env.Kind == "notification" && !(strings.HasPrefix(env.Method, "turn/") || strings.HasPrefix(env.Method, "thread/") || env.Method == "account/updated" || env.Method == "serverRequest/resolved") {
			continue
		}
		subs = append(subs, s)
	}
	h.mu.Unlock()

	critical := isCriticalEnvelope(env)
	for _, s := range subs {
		select {
		case s.C <- env:
		default:
			if !critical {
				// Drop low-priority delta when buffer is full.
				continue
			}
			// Buffer full for a critical event: drain channel, drop low-priority deltas first, preserve critical frames.
			var kept []Envelope
		drain:
			for {
				select {
				case existing := <-s.C:
					if isCriticalEnvelope(existing) {
						kept = append(kept, existing)
					}
				default:
					break drain
				}
			}
			// If buffer was saturated with critical frames, drop the oldest kept critical item to avoid stalling Hub.
			if len(kept) >= cap(s.C) {
				kept = kept[1:]
			}
			for _, k := range kept {
				select {
				case s.C <- k:
				default:
				}
			}
			select {
			case s.C <- env:
			case <-time.After(150 * time.Millisecond):
			}
		}
	}
}

func isCriticalEnvelope(env Envelope) bool {
	if env.Kind == "status" || env.Kind == "pending_requests" || env.Kind == "server_request" {
		return true
	}
	if env.Kind == "notification" {
		return !strings.Contains(strings.ToLower(env.Method), "delta")
	}
	return true
}

func (h *Hub) writeJSON(ctx context.Context, conn *websocket.Conn, payload any) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	h.writeMu.Lock()
	defer h.writeMu.Unlock()
	wCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	return conn.Write(wCtx, websocket.MessageText, raw)
}

func normalizeIDKey(raw json.RawMessage) string {
	trimmed := string(raw)
	if trimmed == "" || trimmed == "null" {
		return ""
	}
	return trimmed
}

// SessionKey changes when the upstream reconnects or reports an account change.
func (h *Hub) SessionKey() (uint64, uint64, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.epoch, h.accountGeneration, h.connected
}

func (h *Hub) Pending() []PendingRequest {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.pendingListLocked()
}

func (h *Hub) PublishQueue(snapshot json.RawMessage) {
	h.broadcast(Envelope{Kind: "notification", Method: "queue/updated", Params: snapshot})
}
