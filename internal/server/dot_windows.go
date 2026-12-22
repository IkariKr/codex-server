package server

import (
	"errors"
	"github.com/UserExistsError/conpty"
	"io"
	"os"
	"path/filepath"
	"strings"
)

func startDot() (io.ReadWriteCloser, error) {
	if !filepath.IsAbs(os.Getenv("CODEX_DOT_EXE")) || !filepath.IsAbs(os.Getenv("CODEX_DOT_DIR")) {
		return nil, errors.New("dot not configured")
	}
	env := []string{"TERM=xterm-256color"}
	for _, entry := range os.Environ() {
		if !strings.HasPrefix(strings.ToUpper(entry), "TERM=") {
			env = append(env, entry)
		}
	}
	return conpty.Start("\""+os.Getenv("CODEX_DOT_EXE")+"\" --no-daemon --enable tui_dots --disable hooks --no-alt-screen --sandbox read-only --ask-for-approval never", conpty.ConPtyDimensions(100, 140), conpty.ConPtyWorkDir(os.Getenv("CODEX_DOT_DIR")), conpty.ConPtyEnv(env))
}
