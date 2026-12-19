package appserver

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
)

// CodexBinary describes a discovered Codex CLI executable.
type CodexBinary struct {
	Path   string
	Source string // "env", "desktop-bundled", or "path"
}

// FindCodexBinary locates the Codex CLI executable, preferring Codex Desktop's bundled binary on Windows.
func FindCodexBinary() (CodexBinary, error) {
	if override := strings.TrimSpace(os.Getenv("CODEX_BIN")); override != "" {
		if _, err := os.Stat(override); err == nil {
			return CodexBinary{Path: override, Source: "env"}, nil
		}
	}

	if runtime.GOOS == "windows" {
		if bundled := findWindowsDesktopCodexExe(); bundled != "" {
			if missing, err := runtimeFiles(bundled, true); err != nil {
				return CodexBinary{}, fmt.Errorf("inspect Desktop runtime: %w", err)
			} else if missing != "" {
				return CodexBinary{}, fmt.Errorf("Desktop runtime incomplete or inaccessible: %s", missing)
			}
			return CodexBinary{Path: bundled, Source: "desktop-bundled"}, nil
		}
	}

	if p, err := exec.LookPath("codex"); err == nil {
		return CodexBinary{Path: p, Source: "path"}, nil
	}
	return CodexBinary{}, exec.ErrNotFound
}

func findWindowsDesktopCodexExe() string {
	if p := registeredDesktop(); p != "" {
		return p
	}
	progFiles := os.Getenv("ProgramFiles")
	if progFiles == "" {
		progFiles = `C:\Program Files`
	}

	// WindowsApps denies directory listing to standard users, so query HKCU AppModel package names as a fallback.
	if out, err := exec.Command("reg", "query", `HKCU\Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages`).Output(); err == nil {
		var pkgDirs []string
		for _, line := range strings.Split(string(out), "\n") {
			trimmed := strings.TrimSpace(line)
			idx := strings.LastIndex(trimmed, `\`)
			if idx < 0 {
				continue
			}
			pkg := trimmed[idx+1:]
			if v, _ := packageVersion(pkg); v != "" {
				pkgDirs = append(pkgDirs, pkg)
			}
		}
		sort.Slice(pkgDirs, func(i, j int) bool {
			_, a := packageVersion(pkgDirs[i])
			_, b := packageVersion(pkgDirs[j])
			return a > b
		})
		for _, pkg := range pkgDirs {
			candidate := filepath.Join(progFiles, "WindowsApps", pkg, "app", "resources", "codex.exe")
			if _, err := os.Stat(candidate); err == nil {
				return candidate
			}
		}
	}

	pattern := filepath.Join(progFiles, "WindowsApps", "OpenAI.Codex_*", "app", "resources", "codex.exe")
	matches, err := filepath.Glob(pattern)
	if err != nil || len(matches) == 0 {
		return ""
	}
	var best string
	var highest uint64
	for _, p := range matches {
		if _, v := desktopVersion(p); v > highest {
			best, highest = p, v
		}
	}
	return best
}

// FindDesktopLauncher locates the Codex Desktop launcher executable on the host.
func FindDesktopLauncher() string {
	if runtime.GOOS == "windows" {
		localApp := os.Getenv("LOCALAPPDATA")
		if localApp != "" {
			pattern := filepath.Join(localApp, "Microsoft", "WindowsApps", "OpenAI.Codex_*", "chatgpt-desktop.exe")
			matches, err := filepath.Glob(pattern)
			if err == nil && len(matches) > 0 {
				sort.Strings(matches)
				return matches[len(matches)-1]
			}
		}
	}
	return ""
}
