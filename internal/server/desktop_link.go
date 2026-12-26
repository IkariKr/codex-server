package server

import (
	"context"
	"github.com/IkariKr/codex-server/internal/appserver"
	"net/http"
	"time"
)

// Only probe on demand. A connected upstream alone does not establish Desktop sharing.
func (s *Server) handleDesktopLink(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	status := s.cfg.Hub.Status()
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	state, err := appserver.DesktopConnection(ctx, status.UpstreamURL)
	if err != nil {
		state = "unknown"
	}
	writeJSON(w, http.StatusOK, map[string]any{"state": state, "connected": s.cfg.Hub.Status().Connected})
}
