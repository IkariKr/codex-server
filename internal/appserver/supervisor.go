package appserver

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// ReadyzURL converts a ws:// or wss:// app-server URL into its HTTP /readyz probe URL.
func ReadyzURL(wsURL string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(wsURL))
	if err != nil {
		return "", err
	}
	switch u.Scheme {
	case "ws":
		u.Scheme = "http"
	case "wss":
		u.Scheme = "https"
	default:
		return "", fmt.Errorf("unsupported app-server scheme %q", u.Scheme)
	}
	u.Path = "/readyz"
	u.RawQuery = ""
	u.Fragment = ""
	return u.String(), nil
}

// CheckReady probes the app-server /readyz endpoint.
func CheckReady(ctx context.Context, wsURL string) error {
	readyURL, err := ReadyzURL(wsURL)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, readyURL, nil)
	if err != nil {
		return err
	}
	client := &http.Client{
		Timeout: 2 * time.Second,
		Transport: &http.Transport{
			Proxy: nil, // Never route loopback checks through HTTP_PROXY.
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("app-server /readyz returned HTTP %d", resp.StatusCode)
	}
	return nil
}

// Supervisor optionally spawns and monitors a local `codex app-server --listen` process.
type Supervisor struct {
	mu             sync.Mutex
	wsURL          string
	dataDir        string
	cmd            *exec.Cmd
	logFile        *os.File
	doneCh         chan struct{}
	managed        bool
	managedDesktop bool
	// RotateDesktop opts into idle rotation of the managed Desktop child. Set before Watchdog.
	RotateDesktop bool
	// Shared keeps a Desktop backend independent of the launching console.
	Shared bool
}

// NewSupervisor creates a supervisor targeting wsURL.
func NewSupervisor(wsURL, dataDir string) *Supervisor {
	return &Supervisor{
		wsURL:   wsURL,
		dataDir: dataDir,
	}
}

// EnsureRunning verifies app-server readiness and starts one if missing when spawnIfMissing is true.
func (s *Supervisor) EnsureRunning(ctx context.Context, spawnIfMissing bool) error {
	if err := CheckReady(ctx, s.wsURL); err == nil {
		return nil
	}
	if !spawnIfMissing {
		return fmt.Errorf("codex app-server is not reachable at %s", s.wsURL)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if err := CheckReady(ctx, s.wsURL); err == nil {
		return nil
	}

	if s.managed && s.doneCh != nil {
		select {
		case <-s.doneCh:
		default:
			return fmt.Errorf("managed app-server is still running but not ready")
		}
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	bin, err := FindCodexBinary()
	if err != nil {
		return fmt.Errorf("codex executable not found: %w", err)
	}

	if ctx.Err() != nil {
		return ctx.Err()
	}
	args := buildAppServerArgs(bin, s.wsURL)
	cmd := exec.Command(bin.Path, args...)
	if s.Shared {
		detachShared(cmd)
	}
	var openedLog *os.File
	if s.dataDir != "" {
		logDir := filepath.Join(s.dataDir, "logs")
		if mkErr := os.MkdirAll(logDir, 0o700); mkErr == nil {
			if outFile, openErr := os.OpenFile(filepath.Join(logDir, "app-server.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600); openErr == nil {
				openedLog = outFile
				cmd.Stdout = outFile
				cmd.Stderr = outFile
			}
		}
	}
	if err := cmd.Start(); err != nil {
		if openedLog != nil {
			_ = openedLog.Close()
		}
		return fmt.Errorf("failed to start codex app-server (%s): %w", bin.Path, err)
	}
	done := make(chan struct{})
	s.cmd = cmd
	s.logFile = openedLog
	s.doneCh = done
	s.managed = true
	s.managedDesktop = bin.Source == "desktop-bundled"

	go func(c *exec.Cmd, f *os.File, ch chan struct{}) {
		_ = c.Wait()
		if f != nil {
			_ = f.Close()
		}
		close(ch)
	}(cmd, openedLog, done)

	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if err := CheckReady(ctx, s.wsURL); err == nil {
			return nil
		}
		select {
		case <-done:
			return fmt.Errorf("codex app-server exited before becoming ready")
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
	return fmt.Errorf("codex app-server started (pid %d) but /readyz did not become ready in time", cmd.Process.Pid)
}

// Stop terminates a managed app-server process if this supervisor spawned it and waits briefly for exit.
func (s *Supervisor) Stop() {
	s.mu.Lock()
	managed := s.managed
	cmd := s.cmd
	done := s.doneCh
	s.managed = false
	s.cmd = nil
	s.doneCh = nil
	s.logFile = nil
	s.mu.Unlock()

	if managed && cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
		if done != nil {
			select {
			case <-done:
			case <-time.After(3 * time.Second):
			}
		}
	}
}

// Watchdog periodically verifies upstream readiness and restarts codex app-server if it exited unexpectedly.
func (s *Supervisor) Watchdog(ctx context.Context, spawnIfMissing bool) {
	if !spawnIfMissing {
		return
	}
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	var policy maintenance
	var next time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			probeCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
			err := s.EnsureRunning(probeCtx, true)
			cancel()
			if err != nil {
				policy.samples = 0
				continue
			}
			if s.RotateDesktop && runtime.GOOS == "windows" && time.Now().After(next) {
				next = time.Now().Add(time.Minute)
				s.mu.Lock()
				desktop := s.managedDesktop
				s.mu.Unlock()
				if desktop {
					s.maintain(ctx, &policy)
				}
			}
		}
	}
}

func buildAppServerArgs(bin CodexBinary, wsURL string) []string {
	if bin.Source == "desktop-bundled" && runtime.GOOS == "windows" {
		return []string{
			"-c", "features.code_mode_host=true",
			"app-server",
			"-c", "features.prefer_mxc=true",
			"-c", "features.windows_sandbox_service=true",
			"--listen", wsURL,
		}
	}
	return []string{"app-server", "--listen", wsURL}
}
