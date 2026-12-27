package server

import (
	"context"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

func (s *Server) handleBranch(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	id := strings.TrimSpace(r.URL.Query().Get("threadId"))
	if id == "" || len(id) > 256 {
		writeJSON(w, 400, map[string]string{"error": "Invalid thread"})
		return
	}
	// Concurrent tabs share only the in-flight lookup, never a cached branch.
	lookup := sync.OnceValue(func() string {
		defer s.branchReads.Delete(id)
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 4*time.Second)
		defer cancel()
		cwd, ok := s.threadWorkspace(ctx, id)
		if !ok {
			return ""
		}
		return gitBranch(ctx, cwd)
	})
	read, _ := s.branchReads.LoadOrStore(id, lookup)
	writeJSON(w, 200, map[string]string{"branch": read.(func() string)()})
}

func gitBranch(ctx context.Context, cwd string) string {
	if !filepath.IsAbs(cwd) {
		return ""
	}
	run := func(args ...string) string {
		cmd := exec.CommandContext(ctx, "git", args...)
		cmd.Dir = cwd
		for _, v := range os.Environ() {
			if !strings.HasPrefix(strings.ToUpper(v), "GIT_") {
				cmd.Env = append(cmd.Env, v)
			}
		}
		cmd.WaitDelay = 250 * time.Millisecond
		configureGit(cmd)
		out, err := cmd.Output()
		if err != nil {
			return ""
		}
		return strings.TrimSpace(string(out))
	}
	if name := run("symbolic-ref", "--quiet", "HEAD"); name != "" {
		return strings.TrimPrefix(name, "refs/heads/")
	}
	return run("rev-parse", "--short", "--verify", "HEAD")
}
