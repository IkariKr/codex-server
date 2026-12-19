package appserver

import (
	"context"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

type RuntimeHealth struct {
	State            string `json:"state"`
	Reason           string `json:"reason,omitempty"`
	PID              int    `json:"pid,omitempty"`
	Path             string `json:"path,omitempty"`
	RunningVersion   string `json:"runningVersion,omitempty"`
	InstalledVersion string `json:"installedVersion,omitempty"`
	ReplacementReady bool   `json:"replacementReady"`
}

var packageRE = regexp.MustCompile(`(?i)^OpenAI\.Codex_([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)_[^_]+__2p2nqsd0c76g0$`)

func packageVersion(name string) (string, uint64) {
	m := packageRE.FindStringSubmatch(name)
	if m == nil {
		return "", 0
	}
	var v uint64
	for _, part := range strings.Split(m[1], ".") {
		n, err := strconv.ParseUint(part, 10, 16)
		if err != nil {
			return "", 0
		}
		v = v<<16 | n
	}
	return m[1], v
}

func desktopVersion(path string) (string, uint64) {
	dir := filepath.Dir(path)
	if !strings.EqualFold(filepath.Base(path), "codex.exe") || !strings.EqualFold(filepath.Base(dir), "resources") || !strings.EqualFold(filepath.Base(filepath.Dir(dir)), "app") {
		return "", 0
	}
	return packageVersion(filepath.Base(filepath.Dir(filepath.Dir(dir))))
}

func runtimeFiles(path string, needsHost bool) (string, error) {
	files := []string{path}
	if needsHost {
		files = append(files, filepath.Join(filepath.Dir(path), "codex-code-mode-host.exe"))
	}
	for _, file := range files {
		info, err := os.Stat(file)
		if err != nil && !os.IsNotExist(err) {
			return "", err
		}
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
			return filepath.Base(file), nil
		}
	}
	return "", nil
}

func classifyRuntime(pid int, path, installed string, needsHost bool) RuntimeHealth {
	current, v := desktopVersion(path)
	next, n := desktopVersion(installed)
	h := RuntimeHealth{State: "unknown", PID: pid, Path: path, RunningVersion: current, InstalledVersion: next}
	if pid <= 0 || current == "" {
		h.Reason = "not a recognized Desktop app-server"
		return h
	}
	if next != "" && n > v {
		missing, err := runtimeFiles(installed, true)
		h.ReplacementReady = err == nil && missing == ""
	}
	missing, err := runtimeFiles(path, needsHost)
	switch {
	case err != nil:
		h.Reason = "cannot inspect runtime files"
	case missing != "":
		h.State = "broken"
		h.Reason = "missing or invalid " + missing
	case next == "":
		h.Reason = "installed Desktop version unknown"
	case n > v:
		h.State = "outdated"
		h.Reason = "newer Desktop package installed"
	case n < v:
		h.Reason = "running version newer than discovered package"
	default:
		h.State = "healthy"
	}
	return h
}

// InspectRuntime only inspects an unambiguous local listener. Never infer its
// identity from the executable selected for a future launch.
func InspectRuntime(ctx context.Context, ws string) RuntimeHealth {
	u, err := url.Parse(ws)
	if err != nil || u.Scheme != "ws" || u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || !net.ParseIP(u.Hostname()).IsLoopback() {
		return RuntimeHealth{State: "unknown", Reason: "requires a direct loopback IP endpoint"}
	}
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	if err != nil || port == 0 {
		return RuntimeHealth{State: "unknown", Reason: "invalid port"}
	}
	return inspectListener(ctx, u.Hostname(), int(port))
}
