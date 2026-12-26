package main

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"github.com/IkariKr/codex-server/internal/appserver"
)

func TestStartupPreferences(t *testing.T) {
	file := filepath.Join(t.TempDir(), "startup-mode.txt")
	for _, c := range []struct {
		reset       bool
		input, want string
	}{
		{false, "\r\n\r\n", "desktop"},
		{false, "", "desktop"},
		{true, "2\ny\n", "web"},
		{false, "", "web"},
		{true, "1\nn\n", "desktop"},
		{false, "invalid\n2\nn\n", "web"},
		{false, "1\ny\n", "desktop"},
	} {
		got, err := chooseMode(file, c.reset, strings.NewReader(c.input))
		if err != nil || got != c.want {
			t.Fatalf("%+v: %q %v", c, got, err)
		}
	}
}

func TestLinkDesktop(t *testing.T) {
	for _, c := range []struct {
		name     string
		states   []appserver.DesktopState
		launches int
		ok       bool
	}{
		{"reuse", []appserver.DesktopState{"linked"}, 0, true},
		{"busy desktop", []appserver.DesktopState{"separate"}, 0, false},
		{"failed probe", []appserver.DesktopState{""}, 0, false},
		{"startup", []appserver.DesktopState{"closed", "separate", "linked"}, 1, true},
		{"timeout", []appserver.DesktopState{"closed", "separate"}, 1, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			i, starts := 0, 0
			err := linkDesktop(func() (appserver.DesktopState, error) {
				state := c.states[i]
				i++
				if state == "" {
					return "", errors.New("unavailable")
				}
				return state, nil
			}, func() error { starts++; return nil }, func() bool { return i < len(c.states) })
			if (err == nil) != c.ok || starts != c.launches {
				t.Fatalf("launches=%d err=%v", starts, err)
			}
		})
	}
}
