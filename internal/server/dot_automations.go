package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

type dotAutomationList struct {
	Name  string `json:"name"`
	Items []struct {
		Description string `json:"description,omitempty"`
		Emoji       string `json:"emoji,omitempty"`
		Time        string `json:"time,omitempty"`
		ID          string `json:"id"`
		Title       string `json:"title"`
		Status      string `json:"status"`
		Schedule    string `json:"schedule"`
		Enabled     bool   `json:"enabled"`
	} `json:"items"`
}

type dotOutput struct{ buf bytes.Buffer }

func (b *dotOutput) Write(p []byte) (int, error) {
	if b.buf.Len()+len(p) > 4<<20 {
		return 0, io.ErrShortBuffer
	}
	return b.buf.Write(p)
}

func readAutomations(ctx context.Context, path string, activity bool) (dotAutomationList, int) {
	var result dotAutomationList
	var out dotOutput
	cmd := exec.CommandContext(ctx, path)
	if activity {
		cmd.Args = append(cmd.Args, "activity")
	}
	cmd.Stdout = &out
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return result, 504
		}
		if cmd.ProcessState == nil {
			return result, 503
		}
		switch cmd.ProcessState.ExitCode() {
		case 10, 16, 17:
			return result, 403
		case 11, 12:
			return result, 409
		case 15:
			return result, 429
		}
		return result, 502
	}
	return decodeAutomations(out.buf.Bytes())
}
func decodeAutomations(data []byte) (dotAutomationList, int) {
	var result dotAutomationList
	if json.Unmarshal(data, &result) != nil || result.Name == "" || result.Items == nil {
		return dotAutomationList{}, 502
	}
	return result, 200
}

func (s *Server) dotAutomations(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	owner, ok := s.cfg.Auth.SessionTokenHash(r)
	if !ok {
		w.WriteHeader(403)
		return
	}
	exe, err := os.Executable()
	if err != nil || os.Getenv("CODEX_DOT_EXE") == "" || os.Getenv("CODEX_DOT_DIR") == "" {
		w.WriteHeader(503)
		return
	}
	activity := r.URL.Path == "/api/dot/activity"
	lock := &s.dot.tasks
	if activity {
		lock = &s.dot.activity
	}
	if !lock.TryLock() {
		w.WriteHeader(429)
		return
	}
	defer lock.Unlock()
	ctx, cancel := context.WithTimeout(r.Context(), 35*time.Second)
	defer cancel()
	result, status := readAutomations(ctx, filepath.Join(filepath.Dir(exe), "codex-dot-tasks.exe"), activity)
	if !s.cfg.Auth.IsSessionActive(owner) {
		w.WriteHeader(403)
		return
	}
	if status != 200 {
		w.WriteHeader(status)
		return
	}
	writeJSON(w, 200, result)
}
