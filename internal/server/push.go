package server

import (
	"context"
	"crypto/ecdh"
	"encoding/base64"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/IkariKr/codex-server/internal/appserver"
	webpush "github.com/SherClockHolmes/webpush-go"
)

type pushPrefs struct {
	Done     bool   `json:"done"`
	Failed   bool   `json:"failed"`
	Approval bool   `json:"approval"`
	Dot      bool   `json:"dot"`
	Locale   string `json:"locale"`
}
type pushDevice struct {
	Owner        string
	Subscription webpush.Subscription
	Prefs        pushPrefs
}
type pushState struct {
	Private, Public string
	Devices         map[string]pushDevice
}
type pushService struct {
	native nativeFeed
	mu     sync.Mutex
	file   string
	state  pushState
	events chan string
	client webpush.HTTPClient
}

func (s *Server) registerPush() {
	p := &s.push
	s.mux.HandleFunc("GET /api/native/events", s.requireSameOrigin(s.requireAuth(p.native.read)))
	p.events = make(chan string, 64)
	p.client = pushClient
	p.file = filepath.Join(s.cfg.DataDir, "webpush.json")
	if b, err := os.ReadFile(p.file); err == nil {
		if json.Unmarshal(b, &p.state) != nil || p.state.Public == "" || p.state.Private == "" || p.state.Devices == nil {
			p.file = ""
			p.state = pushState{}
		}
	} else if !errors.Is(err, os.ErrNotExist) || s.cfg.DataDir == "" {
		p.file = ""
	}
	s.mux.HandleFunc("POST /api/push", s.requireSameOrigin(s.requireAuth(s.requireJSONContentType(s.pushSettings))))
	if s.cfg.Hub != nil {
		sub := s.cfg.Hub.SubscribeScheduler()
		go func() {
			defer s.cfg.Hub.Unsubscribe(sub)
			for {
				select {
				case <-s.stopCh:
					return
				case env, ok := <-sub.C:
					if !ok {
						return
					}
					if kind := pushKind(env); kind != "" {
						var target struct{ ThreadID string }
						_ = json.Unmarshal(env.Params, &target)
						p.native.add(kind, target.ThreadID)
						p.notify(kind)
					}
				}
			}
		}()
	}
	go func() {
		for {
			select {
			case <-s.stopCh:
				return
			case kind := <-p.events:
				s.deliverPush(kind)
			}
		}
	}()
}

func pushKind(env appserver.Envelope) string {
	if env.Kind == "server_request" {
		if strings.HasSuffix(env.Method, "/requestApproval") || strings.HasSuffix(env.Method, "/requestUserInput") || env.Method == "applyPatchApproval" || env.Method == "execCommandApproval" {
			return "approval"
		}
	}
	if env.Kind == "notification" && env.Method == "turn/completed" {
		var result struct{ Turn struct{ Status string } }
		if json.Unmarshal(env.Params, &result) == nil {
			switch result.Turn.Status {
			case "completed":
				return "done"
			case "failed":
				return "failed"
			}
		}
	}
	return ""
}

func (p *pushService) notify(kind string) {
	select {
	case p.events <- kind:
	default:
	}
}

// Browser subscriptions are supplied by the client. Only send to known HTTPS
// push providers and never follow redirects to arbitrary internal endpoints.
func validPush(sub webpush.Subscription) bool {
	u, err := url.Parse(sub.Endpoint)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" || u.Path == "" || len(sub.Endpoint) > 4096 {
		return false
	}
	switch u.Host {
	case "fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com":
	default:
		if !strings.HasSuffix(u.Host, ".notify.windows.com") {
			return false
		}
	}
	key, err := base64.RawURLEncoding.DecodeString(sub.Keys.P256dh)
	if err != nil {
		return false
	}
	if _, err = ecdh.P256().NewPublicKey(key); err != nil {
		return false
	}
	auth, err := base64.RawURLEncoding.DecodeString(sub.Keys.Auth)
	return err == nil && len(auth) == 16
}

// Caller holds mu. Publish only after the durable write succeeds.
func (p *pushService) save(state pushState) error {
	b, err := json.Marshal(state)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(p.file), ".webpush-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(b)
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil {
		err = os.Rename(f.Name(), p.file)
	}
	if err == nil {
		p.state = state
	}
	return err
}

func (s *Server) activePushSession(owner string) bool {
	if !s.cfg.Auth.AuthEnabled() {
		return owner == "no-auth"
	}
	return s.cfg.Auth.IsSessionActive(owner)
}

func (s *Server) pushSettings(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	owner, ok := s.cfg.Auth.SessionTokenHash(r)
	if !ok || r.Header.Get("Origin") == "" {
		w.WriteHeader(403)
		return
	}
	var req struct {
		Op           string
		Subscription webpush.Subscription
		Prefs        pushPrefs
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req) != nil {
		w.WriteHeader(400)
		return
	}
	p := &s.push
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.file == "" {
		w.WriteHeader(503)
		return
	}
	if p.state.Public == "" {
		private, public, err := webpush.GenerateVAPIDKeys()
		if err != nil || p.save(pushState{private, public, map[string]pushDevice{}}) != nil {
			w.WriteHeader(503)
			return
		}
	}
	ep := req.Subscription.Endpoint
	device, found := p.state.Devices[ep]
	matched := found && device.Owner == owner && device.Subscription == req.Subscription
	switch req.Op {
	case "read":
	case "save", "remove":
		if !validPush(req.Subscription) || (req.Op == "save" && req.Prefs.Locale != "zh-CN" && req.Prefs.Locale != "zh-TW" && req.Prefs.Locale != "en") {
			w.WriteHeader(400)
			return
		}
		if found && !matched && s.activePushSession(device.Owner) {
			w.WriteHeader(409)
			return
		}
		next := p.state
		next.Devices = maps.Clone(next.Devices)
		for url, d := range next.Devices {
			if !s.activePushSession(d.Owner) {
				delete(next.Devices, url)
			}
		}
		if req.Op == "remove" {
			delete(next.Devices, ep)
			matched = false
		} else {
			if len(next.Devices) >= 32 && !matched {
				w.WriteHeader(429)
				return
			}
			device = pushDevice{owner, req.Subscription, req.Prefs}
			next.Devices[ep] = device
			matched = true
		}
		if p.save(next) != nil {
			w.WriteHeader(503)
			return
		}
	default:
		w.WriteHeader(400)
		return
	}
	out := map[string]any{"publicKey": p.state.Public}
	if matched {
		out["prefs"] = device.Prefs
	}
	writeJSON(w, 200, out)
}

var pushClient = &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}

func (s *Server) deliverPush(kind string) {
	p := &s.push
	p.mu.Lock()
	state := p.state // copy-on-write
	p.mu.Unlock()
	for ep, d := range state.Devices {
		select {
		case <-s.stopCh:
			return
		default:
		}
		prefs := d.Prefs
		if !((kind == "done" && prefs.Done) || (kind == "failed" && prefs.Failed) || (kind == "approval" && prefs.Approval) || (kind == "dot" && prefs.Dot)) {
			continue
		}
		p.mu.Lock()
		current := p.state.Devices[ep] == d
		p.mu.Unlock()
		if !current || !validPush(d.Subscription) {
			continue
		}
		expired := !s.activePushSession(d.Owner)
		if !expired {
			// Deliberately exclude task IDs, project names and message contents.
			body, _ := json.Marshal(map[string]string{"kind": kind, "locale": prefs.Locale})
			resp, err := webpush.SendNotificationWithContext(context.Background(), body, &d.Subscription, &webpush.Options{
				HTTPClient: p.client, Subscriber: "https://github.com/IkariKr/codex-server", TTL: 120, VAPIDPrivateKey: state.Private, VAPIDPublicKey: state.Public,
			})
			if err != nil {
				continue
			}
			resp.Body.Close()
			expired = resp.StatusCode == 404 || resp.StatusCode == 410
		}
		if expired {
			p.mu.Lock()
			if p.state.Devices[ep] == d {
				next := p.state
				next.Devices = maps.Clone(next.Devices)
				delete(next.Devices, ep)
				_ = p.save(next)
			}
			p.mu.Unlock()
		}
	}
}
