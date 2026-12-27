package server

import (
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestGitBranch(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git unavailable")
	}
	dir := t.TempDir()
	run := func(args ...string) string {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		b, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("%v: %s", err, b)
		}
		return strings.TrimSpace(string(b))
	}
	check := func(path, want string) {
		t.Helper()
		if got := gitBranch(t.Context(), path); got != want {
			t.Fatalf("branch %q, want %q", got, want)
		}
	}
	run("init", "-b", "main")
	check(dir, "main")
	run("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "--no-gpg-sign", "--allow-empty", "-m", "test")
	wt := filepath.Join(t.TempDir(), "linked")
	run("worktree", "add", "-b", "feat/linked", wt)
	check(wt, "feat/linked")
	check(dir, "main")
	run("switch", "-c", "feat/mobile")
	check(dir, "feat/mobile")
	run("switch", "--detach")
	check(dir, run("rev-parse", "--short", "HEAD"))
	check(filepath.Join(dir, "missing"), "")
	check(t.TempDir(), "")
	t.Setenv("PATH", "")
	check(dir, "")
}
