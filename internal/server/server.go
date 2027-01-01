package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/IkariKr/codex-server/internal/appserver"
	"github.com/IkariKr/codex-server/internal/auth"
)

const (
	maxUploadBytes        = 64 << 20 // 64 MiB
	maxConcurrentWSRPCs   = 32
	wsSessionSyncInterval = 2 * time.Second
)

// Config defines HTTP server settings for codex-server.
type Config struct {
	Version             string
	DataDir             string
	Auth                *auth.Manager
	Hub                 *appserver.Hub
	StaticFS            http.FileSystem
	MaxUploadMiB        int64
	AllowInsecureNoAuth bool
}

type activeWS struct {
	platform  string
	since     time.Time
	tokenHash string
	cancel    context.CancelFunc
}

// Server serves the codex-server REST, WebSocket, upload, and SPA endpoints.
type Server struct {
	taskMu      sync.Mutex
	branchReads sync.Map
	push        pushService
	queues      *queueService
	dot         dotGate
	images      imageIndex
	cfg         Config
	mux         *http.ServeMux
	handler     http.Handler

	wsMu    sync.Mutex
	wsConns map[*activeWS]struct{}

	stopCh chan struct{}
}

// New constructs a configured HTTP/WebSocket Server.
func New(cfg Config) *Server {
	s := &Server{
		cfg:     cfg,
		mux:     http.NewServeMux(),
		wsConns: make(map[*activeWS]struct{}),
		stopCh:  make(chan struct{}),
	}
	if cfg.Hub != nil {
		s.queues = newQueueService(cfg.Hub, cfg.DataDir)
	}
	s.registerRoutes()
	s.handler = s.mux
	go s.sessionWatchLoop()
	return s
}

// Close stops background session checks and closes all active browser WebSockets.
func (s *Server) Close() {
	select {
	case <-s.stopCh:
	default:
		close(s.stopCh)
		if s.queues != nil {
			s.queues.close()
		}
	}
	s.DisconnectAllWS()
}

// DisconnectSessionWS terminates all active WebSockets tied to a given session token hash.
func (s *Server) DisconnectSessionWS(tokenHash string) {
	s.wsMu.Lock()
	var targets []*activeWS
	for c := range s.wsConns {
		if c.tokenHash == tokenHash {
			targets = append(targets, c)
		}
	}
	s.wsMu.Unlock()
	for _, c := range targets {
		c.cancel()
	}
}

// DisconnectAllWS terminates all active browser WebSocket connections.
func (s *Server) DisconnectAllWS() {
	s.wsMu.Lock()
	targets := make([]*activeWS, 0, len(s.wsConns))
	for c := range s.wsConns {
		targets = append(targets, c)
	}
	s.wsMu.Unlock()
	for _, c := range targets {
		c.cancel()
	}
}

// Handler returns the root http.Handler.
func (s *Server) Handler() http.Handler {
	return s.handler
}

func (s *Server) registerRoutes() {
	s.registerDot()
	s.registerPush()
	s.mux.HandleFunc("GET /api/desktop-link", s.requireAuth(s.handleDesktopLink))
	s.systemRoutes()
	s.mux.HandleFunc("GET /api/questions", s.requireAuth(s.handleQuestions))
	s.mux.HandleFunc("GET /api/git/branch", s.requireAuth(s.handleBranch))
	s.mux.HandleFunc("GET /api/tasks", s.requireAuth(s.handleTasks))
	s.mux.HandleFunc("POST /api/tasks", s.requireSameOrigin(s.requireAuth(s.requireJSONContentType(s.handleTasks))))
	s.mux.HandleFunc("GET /api/projects", s.requireAuth(s.handleProjects))
	for _, op := range []string{"read", "download"} {
		s.mux.HandleFunc("POST /api/files/"+op, s.requireSameOrigin(s.requireAuth(s.requireJSONContentType(s.handleWorkspaceFile))))
	}
	// Only the constant reachability response is readable across origins.
	s.mux.HandleFunc("GET /api/ping", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, map[string]bool{"codexServer": true})
	})
	s.mux.HandleFunc("GET /api/health", s.handleHealth)
	s.mux.HandleFunc("GET /api/status", s.requireAuth(s.handleStatus))
	s.mux.HandleFunc("GET /api/auth/status", s.handleAuthStatus)
	s.mux.HandleFunc("POST /api/auth/login", s.requireSameOrigin(s.requireJSONContentType(s.handleLogin)))
	s.mux.HandleFunc("POST /api/auth/logout", s.requireSameOrigin(s.handleLogout))
	s.mux.HandleFunc("POST /api/rpc", s.requireSameOrigin(s.requireAuth(s.requireJSONContentType(s.handleRPC))))
	s.mux.HandleFunc("POST /api/upload", s.requireSameOrigin(s.requireAuth(s.handleUpload)))
	s.mux.HandleFunc("GET /api/ws", s.requireAuth(s.handleWS))
	s.mux.HandleFunc("GET /api/message-images/{item}/{part}", s.requireAuth(s.images.serve))
	s.mux.HandleFunc("GET /api/uploads/{id}/{name}", s.requireAuth(s.handleUploadedFile))
	s.mux.Handle("/", s.handleSPA())
}

func (s *Server) sessionWatchLoop() {
	ticker := time.NewTicker(wsSessionSyncInterval)
	defer ticker.Stop()
	for {
		select {
		case <-s.stopCh:
			return
		case <-ticker.C:
			if !s.cfg.Auth.AuthEnabled() {
				continue
			}
			s.cfg.Auth.SyncFromDisk()
			s.wsMu.Lock()
			conns := make([]*activeWS, 0, len(s.wsConns))
			for c := range s.wsConns {
				conns = append(conns, c)
			}
			s.wsMu.Unlock()
			for _, c := range conns {
				if !s.cfg.Auth.IsSessionActive(c.tokenHash) {
					c.cancel()
				}
			}
		}
	}
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.cfg.Auth.CheckRequest(r) {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
			return
		}
		next(w, r)
	}
}

func (s *Server) validateBrowserOrigin(r *http.Request) (int, string) {
	if fetchSite := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site"))); fetchSite == "cross-site" {
		return http.StatusForbidden, "cross-site request rejected"
	}
	if !s.cfg.Auth.AuthEnabled() && !s.cfg.AllowInsecureNoAuth && !auth.IsTrustedPeer(r.RemoteAddr, s.cfg.Auth.TrustedProxies()) {
		if !auth.IsLoopbackAddr(r.Host) {
			return http.StatusForbidden, "non-loopback Host rejected in --no-auth mode"
		}
	}
	if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
		if strings.EqualFold(origin, "null") {
			return http.StatusForbidden, "null origin rejected"
		}
		u, err := url.Parse(origin)
		if err != nil || !strings.EqualFold(u.Host, r.Host) {
			return http.StatusForbidden, "origin mismatch"
		}
		expectedScheme := "http"
		if auth.IsHTTPS(r, s.cfg.Auth.TrustedProxies()) {
			expectedScheme = "https"
		}
		if !strings.EqualFold(u.Scheme, expectedScheme) {
			return http.StatusForbidden, "origin scheme mismatch"
		}
	}
	return 0, ""
}

// requireSameOrigin enforces browser origin boundaries for state-changing HTTP routes
// (including --no-auth loopback mode) to block cross-site CSRF requests.
func (s *Server) requireSameOrigin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if code, msg := s.validateBrowserOrigin(r); code != 0 {
			writeJSON(w, code, map[string]any{"error": msg})
			return
		}
		next(w, r)
	}
}

func (s *Server) requireJSONContentType(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ct := strings.ToLower(strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]))
		if ct != "application/json" {
			writeJSON(w, http.StatusUnsupportedMediaType, map[string]any{"error": "Content-Type must be application/json"})
			return
		}
		next(w, r)
	}
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	authenticated := s.cfg.Auth.CheckRequest(r)
	if !authenticated {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":            true,
			"authEnabled":   s.cfg.Auth.AuthEnabled(),
			"authenticated": false,
		})
		return
	}
	status := s.cfg.Hub.Status()
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":               true,
		"authEnabled":      s.cfg.Auth.AuthEnabled(),
		"authenticated":    true,
		"connected":        status.Connected,
		"epoch":            status.Epoch,
		"upstreamUrl":      status.UpstreamURL,
		"lastError":        status.LastError,
		"clientCount":      status.ClientCount,
		"pendingApprovals": status.PendingApprovals,
	})
}

func (s *Server) handleStatus(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.cfg.Hub.Status())
}

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"authEnabled":   s.cfg.Auth.AuthEnabled(),
		"hasPassword":   s.cfg.Auth.HasPassword(),
		"authenticated": s.cfg.Auth.CheckRequest(r),
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8192)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid json"})
		return
	}
	status, err := s.cfg.Auth.Login(w, r, body.Password)
	if err != nil {
		writeJSON(w, status, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	tokenHash, ok := s.cfg.Auth.SessionTokenHash(r)
	s.cfg.Auth.Logout(w, r)
	if ok && tokenHash != "" && tokenHash != "no-auth" {
		s.DisconnectSessionWS(tokenHash)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleRPC(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Method string          `json:"method"`
		Params json.RawMessage `json:"params"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 2<<20)).Decode(&body); err != nil || strings.TrimSpace(body.Method) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "method is required"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	res, rpcErr, err := s.cfg.Hub.Call(ctx, body.Method, body.Params)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error()})
		return
	}
	if rpcErr != nil {
		writeJSON(w, http.StatusOK, map[string]any{"error": rpcErr})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"result": res})
}

func (s *Server) handleUpload(w http.ResponseWriter, r *http.Request) {
	fileLimit := int64(maxUploadBytes)
	if s.cfg.MaxUploadMiB > 0 {
		fileLimit = s.cfg.MaxUploadMiB << 20
	}
	// Add 1 MiB headroom for multipart boundaries/headers around a single max-size file.
	r.Body = http.MaxBytesReader(w, r.Body, fileLimit+(1<<20))
	if err := r.ParseMultipartForm(16 << 20); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]any{"error": "upload exceeds maximum allowed size"})
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "failed to parse upload: " + err.Error()})
		return
	}
	defer func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}()

	file, header, err := r.FormFile("file")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "missing 'file' form field"})
		return
	}
	defer file.Close()

	saved, err := s.saveUploadedFile(file, header, fileLimit)
	if err != nil {
		if errors.Is(err, errUploadTooLarge) {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, saved)
}

var errUploadTooLarge = errors.New("file exceeds maximum upload limit")

type uploadResult struct {
	ID       string `json:"id"`
	Filename string `json:"filename"`
	Path     string `json:"path"`
	URL      string `json:"url"`
	Size     int64  `json:"size"`
	IsImage  bool   `json:"isImage"`
}

func (s *Server) saveUploadedFile(file multipart.File, header *multipart.FileHeader, maxBytes int64) (uploadResult, error) {
	idBytes := make([]byte, 12)
	if _, err := rand.Read(idBytes); err != nil {
		return uploadResult{}, err
	}
	id := hex.EncodeToString(idBytes)
	cleanName := sanitizeFilename(header.Filename)
	dir := filepath.Join(s.cfg.DataDir, "uploads", id)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return uploadResult{}, err
	}
	cleanupDir := func() {
		_ = os.RemoveAll(dir)
	}

	target := filepath.Join(dir, cleanName)
	dst, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		cleanupDir()
		return uploadResult{}, err
	}

	// Sniff first 512 bytes for real MIME validation.
	headBuf := make([]byte, 512)
	headN, headErr := io.ReadFull(file, headBuf)
	if headErr != nil && !errors.Is(headErr, io.EOF) && !errors.Is(headErr, io.ErrUnexpectedEOF) {
		_ = dst.Close()
		cleanupDir()
		return uploadResult{}, headErr
	}
	headSlice := headBuf[:headN]
	var total int64
	if headN > 0 {
		wn, wErr := dst.Write(headSlice)
		if wErr != nil {
			_ = dst.Close()
			cleanupDir()
			return uploadResult{}, wErr
		}
		total += int64(wn)
	}
	if !errors.Is(headErr, io.EOF) && !errors.Is(headErr, io.ErrUnexpectedEOF) {
		restN, copyErr := io.Copy(dst, io.LimitReader(file, maxBytes-total+1))
		if copyErr != nil {
			_ = dst.Close()
			cleanupDir()
			return uploadResult{}, copyErr
		}
		total += restN
	}
	if err := dst.Close(); err != nil {
		cleanupDir()
		return uploadResult{}, err
	}
	if total > maxBytes {
		cleanupDir()
		return uploadResult{}, errUploadTooLarge
	}

	mimeType := http.DetectContentType(headSlice)
	isImg := mimeType == "image/png" || mimeType == "image/jpeg" || mimeType == "image/webp" || mimeType == "image/gif"
	return uploadResult{
		ID:       id,
		Filename: cleanName,
		Path:     target,
		URL:      fmt.Sprintf("/api/uploads/%s/%s", id, cleanName),
		Size:     total,
		IsImage:  isImg,
	}, nil
}

func (s *Server) handleUploadedFile(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	name := sanitizeFilename(r.PathValue("name"))
	if id == "" || strings.Contains(id, "..") || strings.ContainsAny(id, `/\`) {
		http.NotFound(w, r)
		return
	}
	p := filepath.Join(s.cfg.DataDir, "uploads", id, name)
	f, err := os.Open(p)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		http.NotFound(w, r)
		return
	}

	head := make([]byte, 512)
	n, _ := io.ReadFull(f, head)
	mimeType := http.DetectContentType(head[:n])
	_, _ = f.Seek(0, io.SeekStart)

	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; sandbox")
	isSafeImage := mimeType == "image/png" || mimeType == "image/jpeg" || mimeType == "image/webp" || mimeType == "image/gif"
	if isSafeImage {
		w.Header().Set("Content-Type", mimeType)
		w.Header().Set("Content-Disposition", fmt.Sprintf("inline; filename=%q", name))
	} else {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", name))
	}
	http.ServeContent(w, r, name, st.ModTime(), f)
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	if code, msg := s.validateBrowserOrigin(r); code != 0 {
		writeJSON(w, code, map[string]any{"error": msg})
		return
	}
	tokenHash, ok := s.cfg.Auth.SessionTokenHash(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
		return
	}

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		CompressionMode: websocket.CompressionDisabled,
	})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(16 * 1024 * 1024)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	entry := &activeWS{platform: devicePlatform(r.UserAgent()), since: time.Now(), tokenHash: tokenHash, cancel: cancel}
	s.wsMu.Lock()
	s.wsConns[entry] = struct{}{}
	s.wsMu.Unlock()
	defer func() {
		s.wsMu.Lock()
		delete(s.wsConns, entry)
		s.wsMu.Unlock()
	}()

	sub, status, pending := s.cfg.Hub.Subscribe()
	defer s.cfg.Hub.Unsubscribe(sub)

	if err := writeWS(ctx, conn, appserver.Envelope{Kind: "status", Status: &status}); err != nil {
		return
	}
	// Always send full pending snapshot (even empty) so clients reconcile after reconnect.
	if err := writeWS(ctx, conn, appserver.NewPendingEnvelope(pending)); err != nil {
		return
	}

	outCh := make(chan appserver.Envelope, 256)
	errCh := make(chan error, 2)
	rpcSem := make(chan struct{}, maxConcurrentWSRPCs)

	go func() {
		for {
			select {
			case env := <-sub.C:
				switch env.Method {
				case "item/started", "item/completed", "turn/started", "turn/completed":
					s.images.observe(env.Params)
				}
				if err := writeWS(ctx, conn, env); err != nil {
					errCh <- err
					return
				}
			case env := <-outCh:
				if err := writeWS(ctx, conn, env); err != nil {
					errCh <- err
					return
				}
			case <-ctx.Done():
				return
			}
		}
	}()

	go func() {
		for {
			_, data, err := conn.Read(ctx)
			if err != nil {
				errCh <- err
				return
			}
			var req appserver.Envelope
			if err := json.Unmarshal(data, &req); err != nil {
				continue
			}
			switch req.Kind {
			case "ping":
				if err := sendReliable(ctx, outCh, appserver.Envelope{Kind: "pong"}); err != nil {
					errCh <- err
					return
				}
			case "rpc":
				select {
				case rpcSem <- struct{}{}:
					go func(rEnv appserver.Envelope) {
						defer func() { <-rpcSem }()
						if err := s.dispatchWSRPC(ctx, rEnv, outCh); err != nil {
							select {
							case errCh <- err:
							default:
							}
							cancel()
						}
					}(req)
				default:
					if err := sendReliable(ctx, outCh, appserver.Envelope{
						Kind:  "rpc_result",
						ID:    req.ID,
						Error: &appserver.RPCError{Code: -32001, Message: "too many concurrent RPC requests"},
					}); err != nil {
						select {
						case errCh <- err:
						default:
						}
						cancel()
						return
					}
				}
			case "server_response":
				err := s.cfg.Hub.RespondServerRequest(ctx, req.ID, req.Epoch, req.Result, req.Error)
				ack := appserver.Envelope{Kind: "server_response_result", ID: req.ID, Epoch: req.Epoch}
				if err != nil {
					ack.Error = &appserver.RPCError{Code: -32000, Message: err.Error()}
				}
				if sErr := sendReliable(ctx, outCh, ack); sErr != nil {
					select {
					case errCh <- sErr:
					default:
					}
					cancel()
					return
				}
			}
		}
	}()

	<-errCh
}

func (s *Server) dispatchWSRPC(ctx context.Context, req appserver.Envelope, outCh chan<- appserver.Envelope) error {
	callCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	if req.Method == "turn/start" && s.queues.hasWaiting(req.Params) {
		return sendReliable(ctx, outCh, appserver.Envelope{Kind: "rpc_result", ID: req.ID, Error: &appserver.RPCError{Code: -32000, Message: "This thread has queued messages. Refresh the queue before sending."}})
	}
	call := s.cfg.Hub.Call
	if strings.HasPrefix(req.Method, "queue/") {
		call = s.queues.rpc
	}
	res, rpcErr, err := call(callCtx, req.Method, req.Params)
	if rpcErr == nil && err == nil && (req.Method == "thread/read" || req.Method == "thread/resume") {
		res = withContextUsage(res)
	}
	switch req.Method {
	case "thread/read", "thread/resume", "thread/turns/list", "thread/fork", "turn/start":
		s.images.observe(res)
	}
	if err != nil {
		return sendReliable(ctx, outCh, appserver.Envelope{
			Kind:  "rpc_result",
			ID:    req.ID,
			Error: &appserver.RPCError{Code: -32000, Message: err.Error()},
		})
	}
	return sendReliable(ctx, outCh, appserver.Envelope{
		Kind:   "rpc_result",
		ID:     req.ID,
		Result: res,
		Error:  rpcErr,
	})
}

func (s *Server) handleSPA() http.Handler {
	fileServer := http.FileServer(s.cfg.StaticFS)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			http.NotFound(w, r)
			return
		}
		cleanPath := filepath.ToSlash(filepath.Clean("/" + r.URL.Path))
		f, err := s.cfg.StaticFS.Open(strings.TrimPrefix(cleanPath, "/"))
		if err == nil {
			stat, statErr := f.Stat()
			_ = f.Close()
			if statErr == nil && !stat.IsDir() {
				fileServer.ServeHTTP(w, r)
				return
			}
		}
		idx, err := s.cfg.StaticFS.Open("index.html")
		if err != nil {
			http.Error(w, "frontend bundle missing", http.StatusInternalServerError)
			return
		}
		defer idx.Close()
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = io.Copy(w, idx)
	})
}

func writeWS(ctx context.Context, conn *websocket.Conn, env appserver.Envelope) error {
	raw, err := json.Marshal(env)
	if err != nil {
		return err
	}
	wCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	return conn.Write(wCtx, websocket.MessageText, raw)
}

func sendReliable(ctx context.Context, ch chan<- appserver.Envelope, env appserver.Envelope) error {
	timer := time.NewTimer(5 * time.Second)
	defer timer.Stop()
	select {
	case ch <- env:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return errors.New("outbound buffer timeout")
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func sanitizeFilename(name string) string {
	base := filepath.Base(strings.TrimSpace(name))
	if base == "" || base == "." || base == ".." {
		return "upload.bin"
	}
	clean := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '.' || r == '-' || r == '_' {
			return r
		}
		return '_'
	}, base)
	if clean == "" {
		return "upload.bin"
	}
	return clean
}
