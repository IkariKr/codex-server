package appserver

import (
	"context"
	"log"
	"strings"
	"time"
)

// Only a process launched by this Supervisor is eligible for rotation.
// An external service manager must apply its own ownership policy.
type maintenance struct {
	pid       int
	version   string
	samples   int
	attempted string
	last      time.Time
}

func (m *maintenance) observe(h RuntimeHealth, ownedPID int, idle bool, now time.Time) bool {
	if ownedPID <= 0 || h.PID != ownedPID || !h.ReplacementReady || (h.State != "broken" && h.State != "outdated") || !idle || h.InstalledVersion == m.attempted {
		m.samples = 0
		return false
	}
	if m.pid != h.PID || m.version != h.InstalledVersion || now.Sub(m.last) > 2*time.Minute {
		m.pid, m.version, m.samples = h.PID, h.InstalledVersion, 0
	}
	m.last = now
	m.samples++
	return m.samples >= 3
}

func (s *Supervisor) maintain(ctx context.Context, m *maintenance) {
	s.mu.Lock()
	cmd, done := s.cmd, s.doneCh
	managed := s.managed
	s.mu.Unlock()
	if !managed || cmd == nil || cmd.Process == nil {
		m.samples = 0
		return
	}
	select {
	case <-done:
		m.samples = 0
		return
	default:
	}
	h := InspectRuntime(ctx, s.wsURL)
	pid := cmd.Process.Pid
	if h.PID != pid || !h.ReplacementReady || !strings.EqualFold(h.Path, cmd.Path) {
		m.samples = 0
		return
	}
	idle, err := CheckIdle(ctx, s.wsURL)
	if !m.observe(h, pid, err == nil && idle, time.Now()) {
		return
	}
	// Re-resolve immediately before switching. Never kill by port or by PID.
	bin, err := FindCodexBinary()
	version, _ := desktopVersion(bin.Path)
	if err != nil || bin.Source != "desktop-bundled" || version != h.InstalledVersion {
		m.samples = 0
		return
	}
	if idle, err := CheckIdle(ctx, s.wsURL); err != nil || !idle {
		m.samples = 0
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if ctx.Err() != nil || !s.managed || s.cmd != cmd {
		return
	}
	select {
	case <-done:
		return
	default:
	}
	m.attempted = version
	m.samples = 0
	if err := cmd.Process.Kill(); err != nil {
		log.Printf("app-server: could not stop managed runtime for update: %v", err)
		return
	}
	log.Printf("app-server: stopped idle managed runtime %s for Desktop %s", h.RunningVersion, version)
	// The regular watchdog starts the replacement after Wait has completed.
}
