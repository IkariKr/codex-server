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
		Files       []string `json:"files,omitempty"`
		Description string   `json:"description,omitempty"`
		Emoji       string   `json:"emoji,omitempty"`
		Time        string   `json:"time,omitempty"`
		ID          string   `json:"id"`
		Title       string   `json:"title"`
		Status      string   `json:"status"`
		Schedule    string   `json:"schedule"`
		Enabled     bool     `json:"enabled"`
	} `json:"items"`
}

type dotOutput struct {
	buf   bytes.Buffer
	limit int
}

func (b *dotOutput) Write(p []byte) (int, error) {
	if b.buf.Len()+len(p) > b.limit {
		return 0, io.ErrShortBuffer
	}
	return b.buf.Write(p)
}

func readAutomations(ctx context.Context, path string, activity bool) (dotAutomationList, int) {
	var result dotAutomationList
	var args []string
	if activity {
		args = []string{"activity"}
	}
	data, code := callDot(ctx, path, nil, args...)
	if code != 200 {
		return result, code
	}
	return decodeAutomations(data)
}
func callDot(ctx context.Context, path string, input []byte, args ...string) ([]byte, int) {
	return callDotLimited(ctx, path, input, 4<<20, args...)
}
func callDotLimited(ctx context.Context, path string, input []byte, limit int, args ...string) ([]byte, int) {
	out := dotOutput{limit: limit}
	cmd := exec.CommandContext(ctx, path)
	cmd.Args = append(cmd.Args, args...)
	cmd.Stdin = bytes.NewReader(input)
	cmd.Stdout = &out
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return nil, 504
		}
		if cmd.ProcessState == nil {
			return nil, 503
		}
		switch cmd.ProcessState.ExitCode() {
		case 10, 16, 17:
			return nil, 403
		case 11, 12:
			return nil, 409
		case 20, 21:
			return nil, 425
		case 22, 23:
			return nil, 503
		case 15:
			return nil, 429
		}
		return nil, 502
	}
	return out.buf.Bytes(), 200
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
