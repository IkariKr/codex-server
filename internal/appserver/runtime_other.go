//go:build !windows

package appserver

import (
	"context"
	"fmt"
	"os/exec"
)

func inspectListener(context.Context, string, int) RuntimeHealth {
	return RuntimeHealth{State: "unknown", Reason: "Desktop runtime inspection is Windows-only"}
}

func registeredDesktop() string { return "" }

func desktopConnection(context.Context, string, int) (DesktopState, error) {
	return "", fmt.Errorf("Desktop detection requires Windows")
}
func detachShared(*exec.Cmd) {}
