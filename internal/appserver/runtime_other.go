//go:build !windows

package appserver

import "context"

func inspectListener(context.Context, string, int) RuntimeHealth {
	return RuntimeHealth{State: "unknown", Reason: "Desktop runtime inspection is Windows-only"}
}

func registeredDesktop() string { return "" }
