package appserver

import (
	"context"
	"fmt"
	"net"
	"net/url"
	"strconv"
)

type DesktopState string

const (
	DesktopClosed   DesktopState = "closed"
	DesktopSeparate DesktopState = "separate"
	DesktopLinked   DesktopState = "linked"
)

// DesktopConnection only accepts direct loopback endpoints. Never interpolate
// untrusted URL text into the Windows process probe.
func DesktopConnection(ctx context.Context, ws string) (DesktopState, error) {
	u, err := url.Parse(ws)
	if err != nil || u.Scheme != "ws" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") {
		return "", fmt.Errorf("expected a direct local WebSocket URL")
	}
	ip := net.ParseIP(u.Hostname())
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	if !ip.IsLoopback() || err != nil || port == 0 {
		return "", fmt.Errorf("expected a loopback IP and port")
	}
	return desktopConnection(ctx, ip.String(), int(port))
}
