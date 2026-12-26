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
		mode, err := chooseMode(filepath.Join(defaultDataDir(), "startup-mode.txt"), false, os.Stdin)
		if err != nil || mode != "desktop" {
			t.Fatal(mode, err)
		}
		if os.Getenv("CODEX_DOT_DIR") != defaultDataDir() {
			t.Fatal("dot not automatically configured")
		}
		fmt.Println("setup-complete")
		return
	}
	dir := t.TempDir()
	t.Setenv("CODEX_SERVER_DATA_DIR", dir)
	t.Setenv("CODEX_HOME", dir)
	if err := os.WriteFile(filepath.Join(dir, "config.toml"), []byte("[projects.'"+dir+"']\ntrust_level='trusted'"), 0600); err != nil {
		t.Fatal(err)
	}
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
			sent, chosen, remembered := false, false, false
			buf := make([]byte, 4096)
			for {
				n, err := p.Read(buf)
				log += string(buf[:n])
				if !sent && strings.Contains(log, "Enter new password") {
					sent = true
					p.Write([]byte("example-test-only\r"))
				}
				if !chosen && strings.Contains(log, "Enter for 1") {
					chosen = true
					p.Write([]byte("\r"))
				}
				if !remembered && strings.Contains(log, "Remember choice?") {
					remembered = true
					p.Write([]byte("\r"))
				}
				if err != nil || strings.Contains(log, "setup-complete") {
					done <- log
					return
				}
			}
		}()
		select {
		case log := <-done:
			if !strings.Contains(log, "setup-complete") || (attempt == 1 && (strings.Contains(log, "Enter new password") || strings.Contains(log, "Enter for 1"))) {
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
