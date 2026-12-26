package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/UserExistsError/conpty"
)

func TestWindowsOnboarding(t *testing.T) {
	if os.Getenv("CODEX_SERVER_TEST_SETUP") == "1" {
		if err := setupWindows(); err != nil {
			t.Fatal(err)
		}
		fmt.Println("setup-complete")
		return
	}
	dir := t.TempDir()
	t.Setenv("CODEX_SERVER_DATA_DIR", dir)
	t.Setenv("CODEX_SERVER_TEST_SETUP", "1")
	t.Setenv("CODEX_BIN", os.Args[0])
	t.Setenv("CODEX_DOT_EXE", "")
	t.Setenv("CODEX_DOT_DIR", "")
	exe := filepath.Join(dir, "codex-server.exe")
	data, err := os.ReadFile(os.Args[0])
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(exe, data, 0700); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, "codex-dot-tasks.exe"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	var original string
	for attempt := 0; attempt < 2; attempt++ {
		p, err := conpty.Start("\""+exe+"\" -test.run=^TestWindowsOnboarding$", conpty.ConPtyEnv(os.Environ()))
		if err != nil {
			t.Fatal(err)
		}
		defer p.Close()
		done := make(chan string, 1)
		go func() {
			var log string
			sent, selected := false, false
			buf := make([]byte, 4096)
			for {
				n, err := p.Read(buf)
				log += string(buf[:n])
				if !sent && strings.Contains(log, "Enter new password") {
					sent = true
					p.Write([]byte("example-test-only\r"))
				}
				if !selected && strings.Contains(log, "Delete to reset") {
					selected = true
					p.Write([]byte("\"" + dir + "\"\r"))
				}
				if err != nil || strings.Contains(log, "setup-complete") {
					done <- log
					return
				}
			}
		}()
		select {
		case log := <-done:
			if !strings.Contains(log, "setup-complete") || (attempt == 1 && strings.Contains(log, "Enter new password")) {
				t.Fatal(log)
			}
		case <-time.After(10 * time.Second):
			t.Fatal("setup prompt timeout")
		}
		creds, err := os.ReadFile(filepath.Join(dir, "auth.json"))
		if err != nil {
			t.Fatal(err)
		}
		if attempt == 1 && string(creds) != original {
			t.Fatal("password changed")
		}
		original = string(creds)
		if saved, err := dotFolder(filepath.Join(dir, "dot-folder.txt")); err != nil || saved != dir {
			t.Fatal(saved, err)
		}
	}
}
