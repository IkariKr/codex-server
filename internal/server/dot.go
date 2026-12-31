package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/charmbracelet/x/vt"
	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

type dotTicket struct {
	owner   string
	expires time.Time
}
type dotPeer struct {
	frames chan []byte
	done   <-chan struct{}
	cancel context.CancelFunc
}
type dotCommand struct {
	Op, Text string
	peer     *dotPeer
}
type dotGate struct {
	downloads chan struct{}
	sync.Mutex
	tasks, activity, detail, browser, references, reply sync.Mutex
	tickets                                             map[string]dotTicket
	once                                                sync.Once
	cmds                                                chan dotCommand
	busy, sending                                       bool
	ready                                               bool
}

func (g *dotGate) status(ready, busy bool) {
	g.Lock()
	defer g.Unlock()
	g.ready, g.busy = ready, busy
}

func (s *Server) registerDot() {
	handle := func(pattern string, fn http.HandlerFunc) {
		s.mux.HandleFunc(pattern, s.requireSameOrigin(s.requireAuth(fn)))
	}
	handle("GET /api/dot/automations", s.dotAutomations)
	handle("GET /api/dot/activity", s.dotAutomations)
	s.dot.downloads = make(chan struct{}, 4)
	handle("GET /api/dot/attachments", s.dotNative)
	handle("POST /api/dot/attachments", s.dotNative)
	handle("POST /api/dot/browser", s.requireJSONContentType(s.dotNative))
	handle("GET /api/dot/activity/detail", s.dotNative)
	handle("GET /api/dot/activity/references", s.dotNative)
	handle("POST /api/dot/activity/reply", s.requireJSONContentType(s.dotNative))
	handle("GET /api/dot/status", func(w http.ResponseWriter, r *http.Request) {
		s.dot.Lock()
		defer s.dot.Unlock()
		writeJSON(w, 200, map[string]bool{"configured": os.Getenv("CODEX_DOT_EXE") != "" && os.Getenv("CODEX_DOT_DIR") != "", "busy": s.dot.busy || s.dot.sending, "ready": s.dot.ready})
	})
	handle("POST /api/dot/session", s.requireJSONContentType(func(w http.ResponseWriter, r *http.Request) {
		owner, ok := s.cfg.Auth.SessionTokenHash(r)
		if !ok || r.Header.Get("Origin") == "" {
			w.WriteHeader(403)
			return
		}
		g := &s.dot
		g.Lock()
		defer g.Unlock()
		if g.tickets == nil {
			g.tickets = make(map[string]dotTicket)
		}
		for key, v := range g.tickets {
			if time.Now().After(v.expires) {
				delete(g.tickets, key)
			}
		}
		if len(g.tickets) >= 128 {
			w.WriteHeader(429)
			return
		}
		b := make([]byte, 32)
		rand.Read(b)
		ticket := hex.EncodeToString(b)
		g.tickets[ticket] = dotTicket{owner, time.Now().Add(20 * time.Second)}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, 200, map[string]string{"ticket": ticket})
	}))
	handle("GET /ws/dot", s.dotWS)
}

func (g *dotGate) claim(ticket, owner string) bool {
	g.Lock()
	defer g.Unlock()
	grant, ok := g.tickets[ticket]
	if !ok || grant.owner != owner || !time.Now().Before(grant.expires) {
		return false
	}
	delete(g.tickets, ticket)
	return true
}

type dotMessage struct{ Role, Time, Text string }
type dotView struct {
	Name, Status string
	History      bool
	Messages     []dotMessage
}

var dotLine = regexp.MustCompile(`^\s*(\d\d:\d\d)\s+(you|dot)\s*│ ?(.*)$`)

func parseDot(screen, name string, history bool) (dotView, bool) {
	lines := strings.Split(strings.TrimSpace(screen), "\n")
	out := dotView{History: history, Name: name}
	n := len(lines)
	if n < 4 {
		return out, false
	}
	if history {
		if name == "" || !strings.Contains(lines[n-1], "q close") || !strings.Contains(lines[n-1], "f3 find") {
			return out, false
		}
	} else {
		footer := lines[n-1]
		if !strings.Contains(footer, "ctrl+/ to switch") || !strings.Contains(footer, "ctrl+c to close") {
			return out, false
		}
		out.Name = strings.TrimSpace(lines[n-2])
		if out.Name == "" || name != "" && out.Name != name {
			return out, false
		}
		if _, tail, ok := strings.Cut(footer, "Dot · "); ok {
			out.Status = strings.TrimSpace(strings.Split(tail, " · ")[0])
		}
		n -= 2
		for n > 0 && !strings.HasPrefix(strings.TrimSpace(lines[n-1]), "›") {
			n--
		}
		if n == 0 {
			return out, false
		}
		n--
	}
	for _, line := range lines[:n] {
		if match := dotLine.FindStringSubmatch(line); match != nil {
			out.Messages = append(out.Messages, dotMessage{match[2], match[1], match[3]})
		} else if before, more, ok := strings.Cut(line, "│"); ok && strings.TrimSpace(before) == "" && len(out.Messages) > 0 {
			out.Messages[len(out.Messages)-1].Text += "\n" + strings.TrimPrefix(more, " ")
		}
	}
	return out, true
}

// Wait for the coding thread footer. The initial loading screen also shows
// a composer and shortcuts, but may discard the first slash command.
func dotStartupReady(screen string) bool {
	return strings.Contains(screen, "› Ask Codex to do anything") &&
		strings.Contains(screen, "for shortcuts") && strings.Contains(screen, "ctrl+x b cycle") &&
		!strings.Contains(screen, "Hooks need review")
}
func validDotText(t string) bool {
	t = strings.TrimSpace(t)
	return t != "" && len(t) <= 8000 && !strings.HasPrefix(t, "/") && strings.IndexFunc(t, func(r rune) bool { return unicode.IsControl(r) && r != '\n' }) < 0
}

func (s *Server) dotWS(w http.ResponseWriter, r *http.Request) {
	owner, ok := s.cfg.Auth.SessionTokenHash(r)
	if !ok || r.Header.Get("Origin") == "" {
		w.WriteHeader(403)
		return
	}
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(16384)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	first, stop := context.WithTimeout(ctx, 5*time.Second)
	defer stop()
	var ticket string
	if wsjson.Read(first, c, &ticket) != nil || !s.dot.claim(ticket, owner) {
		return
	}
	s.StartDot()
	peer := &dotPeer{frames: make(chan []byte, 8), done: ctx.Done(), cancel: cancel}
	send := func(cmd dotCommand) bool {
		cmd.peer = peer
		select {
		case s.dot.cmds <- cmd:
			return true
		case <-ctx.Done():
		case <-s.stopCh:
		}
		return false
	}
	if !send(dotCommand{Op: "subscribe"}) {
		return
	}
	go func() {
		defer cancel()
		for {
			var a dotCommand
			if wsjson.Read(ctx, c, &a) != nil || a.Op == "subscribe" || !s.cfg.Auth.IsSessionActive(owner) || !send(a) {
				return
			}
		}
	}()
	ping := time.NewTicker(20 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-s.stopCh:
			return
		case <-ctx.Done():
			return
		case <-ping.C:
			if !s.cfg.Auth.IsSessionActive(owner) {
				return
			}
			deadline, done := context.WithTimeout(ctx, 8*time.Second)
			err := c.Ping(deadline)
			done()
			if err != nil {
				return
			}
		case data := <-peer.frames:
			if !s.cfg.Auth.IsSessionActive(owner) {
				return
			}
			deadline, done := context.WithTimeout(ctx, 8*time.Second)
			err := c.Write(deadline, websocket.MessageText, data)
			done()
			if err != nil {
				return
			}
		}
	}
}

// One desktop TUI per server. WebSocket lifetimes never own the process.
func (s *Server) StartDot() {
	s.dot.once.Do(func() {
		s.dot.cmds = make(chan dotCommand)
		go func() {
			delay := time.Second
			for {
				select {
				case <-s.stopCh:
					return
				default:
				}
				started := time.Now()
				s.runDot()
				s.dot.status(false, false)
				if time.Since(started) > time.Minute {
					delay = time.Second
				}
				select {
				case <-s.stopCh:
					return
				case <-time.After(delay):
				}
				delay = min(2*delay, time.Minute)
			}
		}()
	})
}
func (p *dotPeer) push(data []byte) {
	select {
	case p.frames <- data:
	default:
		p.cancel()
	}
}
func (s *Server) runDot() {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	p, err := startDot()
	if err != nil {
		return
	}
	defer p.Close()
	peers := map[*dotPeer]bool{}
	defer func() {
		for peer := range peers {
			peer.cancel()
		}
	}()
	var reader *dotPeer
	var live []byte
	term := vt.NewEmulator(100, 140)
	var mu sync.Mutex
	dirty := true
	go io.Copy(io.Discard, term)
	go func() {
		defer cancel()
		defer term.Close()
		buf := make([]byte, 32768)
		for {
			n, e := p.Read(buf)
			if e != nil {
				return
			}
			mu.Lock()
			term.Write(buf[:n])
			dirty = true
			mu.Unlock()
		}
	}()
	snapshot := func() string { mu.Lock(); defer mu.Unlock(); dirty = false; return term.String() }
	tick := time.NewTicker(250 * time.Millisecond)
	defer tick.Stop()
	started := time.Now()
	var name, last string
	var priorDot dotMessage
	var seenLive bool
	var history, requested, entered bool
	var submit, lost, pageDeadline time.Time
	var historyUntil time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.stopCh:
			return
		case <-tick.C:
			for peer := range peers {
				select {
				case <-peer.done:
					delete(peers, peer)
				default:
				}
			}
			if history && (!peers[reader] || time.Now().After(historyUntil)) {
				io.WriteString(p, "q")
				history = false
				reader = nil
				last = ""
			}
			mu.Lock()
			changed := dirty
			mu.Unlock()
			if !changed && name != "" && last != "" && lost.IsZero() && submit.IsZero() && pageDeadline.IsZero() {
				continue
			}
			screen := snapshot()
			if name == "" && time.Since(started) > 45*time.Second {
				return
			}
			if !entered {
				if !requested && dotStartupReady(screen) {
					io.WriteString(p, "/dot")
					requested = true
				} else if requested && strings.Contains(screen, "open your Dot conversation") {
					io.WriteString(p, "\r")
					entered = true
				}
				continue
			}
			view, ready := parseDot(screen, name, history)
			if !ready {
				if name != "" {
					if lost.IsZero() {
						lost = time.Now()
					} else if time.Since(lost) > 8*time.Second {
						return
					}
				}
				continue
			}
			lost = time.Time{}
			name = view.Name
			if !submit.IsZero() && time.Now().After(submit) {
				if strings.Contains(screen, "› Ask Codex to do anything") {
					if time.Since(submit) > 4*time.Second {
						return
					}
					continue
				}
				io.WriteString(p, "\r")
				submit = time.Time{}
			}
			b, _ := json.Marshal(view)
			// At a transcript boundary the TUI may not repaint at all.
			if string(b) != last || (!pageDeadline.IsZero() && time.Now().After(pageDeadline)) {
				pageDeadline = time.Time{}
				if history {
					reader.push(b)
				} else {
					if n := len(view.Messages); n > 0 {
						latest := view.Messages[n-1]
						if seenLive && latest.Role == "dot" && (priorDot.Role != "dot" || latest.Time != priorDot.Time || (!strings.HasPrefix(latest.Text, priorDot.Text) && !strings.HasPrefix(priorDot.Text, latest.Text))) {
							s.push.native.addDot(latest.Text)
							s.push.notify("dot")
						}
						priorDot = latest
					}
					seenLive = true
					live = b
					for peer := range peers {
						peer.push(b)
					}
				}
				last = string(b)
			}
			s.dot.status(true, history || !submit.IsZero())
		case a := <-s.dot.cmds:
			peer := a.peer
			select {
			case <-peer.done:
				continue
			default:
			}
			if a.Op == "subscribe" {
				peers[peer] = true
				if live != nil {
					peer.push(live)
				}
				continue
			}
			if name == "" || !submit.IsZero() || (history && reader != peer) {
				peer.cancel()
				continue
			}
			screen := snapshot()
			mu.Lock()
			dirty = true
			mu.Unlock()
			if _, ok := parseDot(screen, name, history); !ok {
				peer.cancel()
				continue
			}
			historyUntil = time.Now().Add(2 * time.Minute)
			switch {
			case a.Op == "send" && !history && validDotText(a.Text) && strings.Contains(screen, "› Ask Codex to do anything"):
				io.WriteString(p, "\x1b[200~"+strings.TrimSpace(a.Text)+"\x1b[201~")
				submit = time.Now().Add(300 * time.Millisecond)
			case a.Op == "history" && !history:
				io.WriteString(p, "\x14")
				history = true
				reader = peer
			case a.Op == "older" && history:
				io.WriteString(p, "\x1b[5~")
				pageDeadline = time.Now().Add(1500 * time.Millisecond)

			case a.Op == "newer" && history:
				io.WriteString(p, "\x1b[6~")
				pageDeadline = time.Now().Add(1500 * time.Millisecond)

			case a.Op == "live" && history:
				io.WriteString(p, "q")
				history = false
				reader = nil
				last = ""
			default:
				peer.cancel()
			}
			s.dot.status(true, history || !submit.IsZero())
		}
	}
}
