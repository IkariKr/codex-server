package server

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/IkariKr/codex-server/internal/appserver"
)

type queueSession struct{ epoch, account uint64 }

type scopedQueueHub struct {
	*appserver.Hub
	key atomic.Pointer[queueSession]
}

func (h *scopedQueueHub) valid() bool {
	e, a, connected := h.SessionKey()
	k := h.key.Load()
	return connected && k != nil && *k == (queueSession{e, a})
}

func (h *scopedQueueHub) Call(ctx context.Context, method string, params json.RawMessage) (json.RawMessage, *appserver.RPCError, error) {
	k := h.key.Load()
	if k == nil {
		return nil, nil, errors.New("queue connection changed")
	}
	return h.CallInSession(ctx, k.epoch, k.account, method, params)
}

type queueService struct {
	hub    *appserver.Hub
	dir    string
	cancel context.CancelFunc
	done   chan struct{}
	mu     sync.Mutex
	queue  *messageQueue
	scoped *scopedQueueHub
	scope  string
}

func newQueueService(hub *appserver.Hub, dir string) *queueService {
	ctx, cancel := context.WithCancel(context.Background())
	s := &queueService{hub: hub, dir: dir, cancel: cancel, done: make(chan struct{})}
	sub := hub.SubscribeScheduler()
	go func() {
		defer close(s.done)
		defer hub.Unsubscribe(sub)
		// A saved queue must not depend on a browser reconnecting or listing it.
		_, statErr := os.Stat(filepath.Join(dir, "queues"))
		if statErr == nil && hub.Status().Connected {
			s.mu.Lock()
			_, _ = s.activate(ctx)
			s.mu.Unlock()
		}
		for {
			select {
			case <-ctx.Done():
				return
			case env := <-sub.C:
				s.mu.Lock()
				connected := env.Status != nil && env.Status.Connected || env.Method == "account/updated"
				if connected && (s.queue != nil || statErr == nil) && (s.scoped == nil || !s.scoped.valid()) {
					// Recheck identity before the scheduler can act on a new connection.
					if _, err := s.activate(ctx); err != nil {
						s.mu.Unlock()
						continue
					}
				}
				if s.queue != nil {
					s.queue.observe(env)
				}
				s.mu.Unlock()
			}
		}
	}()
	return s
}

func (s *queueService) close() {
	s.cancel()
	<-s.done
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.queue != nil {
		s.scoped.key.Store(nil)
		s.queue.close()
	}
}

func queueScope(upstream string, raw json.RawMessage) (string, error) {
	var res struct {
		Account *struct{ Type, Email, WorkspaceName, AccountID string }
	}
	if json.Unmarshal(raw, &res) != nil || res.Account == nil {
		return "", errors.New("queue requires a signed-in Codex account")
	}
	a := res.Account
	if a.Type != "apiKey" && a.Email == "" && a.AccountID == "" {
		return "", errors.New("queue account unavailable")
	}
	// API key auth exposes no user identifier. Its scope is the configured backend.
	return fmt.Sprintf("%x", sha256.Sum256([]byte(strings.Join([]string{upstream, a.Type, a.AccountID, strings.ToLower(a.Email), a.WorkspaceName}, "\x00")))), nil
}

// activate is called under mu. Do not hold mu across queue RPCs, which
// can wait for upstream turn events.
func (s *queueService) activate(ctx context.Context) (*messageQueue, error) {
	select {
	case <-s.done:
		return nil, errors.New("queue service stopped")
	default:
	}
	if s.scoped != nil && s.scoped.valid() {
		return s.queue, nil
	}
	e, a, ok := s.hub.SessionKey()
	if !ok {
		return nil, errors.New("queue upstream unavailable")
	}
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	raw, rpcErr, err := s.hub.Call(ctx, "account/read", json.RawMessage(`{"refreshToken":false}`))
	if err != nil || rpcErr != nil {
		return nil, errors.New("unable to identify queue account")
	}
	scope, err := queueScope(s.hub.Status().UpstreamURL, raw)
	if err != nil {
		return nil, err
	}
	e2, a2, ok := s.hub.SessionKey()
	if !ok || e != e2 || a != a2 {
		return nil, errors.New("queue account changed")
	}
	key := &queueSession{e, a}
	// Without an account ID a reconnect may represent a different API key.
	// Reload from disk in paused mode instead of silently continuing.
	var identity struct{ Account struct{ Type string } }
	_ = json.Unmarshal(raw, &identity)
	if scope != s.scope || identity.Account.Type == "apiKey" {
		if s.queue != nil {
			s.scoped.key.Store(nil)
			s.queue.close()
		}
		h := &scopedQueueHub{Hub: s.hub}
		h.key.Store(key)
		s.scope, s.scoped = scope, h
		s.queue = openMessageQueue(filepath.Join(s.dir, "queues", scope), h, func(snapshot json.RawMessage) {
			if h.valid() {
				h.PublishQueue(snapshot)
			}
		}, identity.Account.Type != "apiKey")
	} else {
		s.scoped.key.Store(key)
	}
	return s.queue, nil
}

func (s *queueService) rpc(ctx context.Context, method string, params json.RawMessage) (json.RawMessage, *appserver.RPCError, error) {
	s.mu.Lock()
	q, err := s.activate(ctx)
	h := s.scoped
	s.mu.Unlock()
	if err != nil {
		return nil, nil, err
	}
	key := h.key.Load()
	res, re, err := q.rpc(ctx, method, params)
	if !h.valid() || key != h.key.Load() {
		return nil, nil, errors.New("queue account changed")
	}
	return res, re, err
}

// Reject a stale browser's ordinary start while another client has messages
// waiting. The queue's own starts go directly to the Hub.
func (s *queueService) hasWaiting(params json.RawMessage) bool {
	var req struct{ ThreadID string }
	if json.Unmarshal(params, &req) != nil || req.ThreadID == "" {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.queue == nil || !s.scoped.valid() {
		return false
	}
	s.queue.mu.Lock()
	defer s.queue.mu.Unlock()
	l := s.queue.lanes[req.ThreadID]
	return l != nil && len(l.Items) > 0
}
