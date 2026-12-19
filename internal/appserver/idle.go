package appserver

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

var errIdleUnknown = errors.New("cannot confirm loaded thread activity")

// CheckIdle samples the local server's loaded threads, including other clients.
// It cannot prevent new turns starting after the sample. Never infer idle from
// a failed RPC or an unrecognized status.
func CheckIdle(ctx context.Context, wsURL string) (bool, error) {
	u, err := url.Parse(wsURL)
	if err != nil || (u.Scheme != "ws" && u.Scheme != "wss") || u.User != nil ||
		(!net.ParseIP(u.Hostname()).IsLoopback() && u.Hostname() != "localhost") {
		return false, errors.New("idle check requires a loopback WebSocket")
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	// Never forward local probes through a proxy or follow a redirect.
	client := &http.Client{Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	defer client.CloseIdleConnections()
	conn, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{HTTPClient: client})
	if err != nil {
		return false, errIdleUnknown
	}
	defer conn.CloseNow()
	conn.SetReadLimit(16 << 20)
	id := 0
	call := func(method string, params, result any) error {
		id++
		if wsjson.Write(ctx, conn, map[string]any{"id": id, "method": method, "params": params}) != nil {
			return errIdleUnknown
		}
		for {
			var msg Envelope
			if wsjson.Read(ctx, conn, &msg) != nil {
				return errIdleUnknown
			}
			if msg.Method != "" {
				if len(msg.ID) > 0 || msg.Method == "turn/started" {
					return errIdleUnknown
				}
				continue
			}
			if string(msg.ID) != strconv.Itoa(id) || msg.Error != nil || string(msg.Result) == "null" || json.Unmarshal(msg.Result, result) != nil {
				return errIdleUnknown
			}
			return nil
		}
	}
	init := map[string]any{"clientInfo": map[string]string{"name": "codex_server_doctor", "version": "1"}}
	if call("initialize", init, &struct{}{}) != nil || wsjson.Write(ctx, conn, map[string]string{"method": "initialized"}) != nil {
		return false, errIdleUnknown
	}

	params := map[string]any{"limit": 100}
	seen := map[string]bool{}
	for {
		var page struct {
			Data       []string
			NextCursor *string
		}
		if call("thread/loaded/list", params, &page) != nil || page.Data == nil {
			return false, errIdleUnknown
		}
		for _, threadID := range page.Data {
			var reply struct {
				Thread struct {
					ID     string
					Status struct{ Type string }
				}
			}
			if threadID == "" || call("thread/read", map[string]any{"threadId": threadID, "includeTurns": false}, &reply) != nil || reply.Thread.ID != threadID {
				return false, errIdleUnknown
			}
			switch reply.Thread.Status.Type {
			case "idle":
			case "active":
				return false, nil
			default:
				return false, errIdleUnknown
			}
		}
		if page.NextCursor == nil {
			return true, nil
		}
		cursor := *page.NextCursor
		if cursor == "" || seen[cursor] {
			return false, errIdleUnknown
		}
		seen[cursor] = true
		params["cursor"] = cursor
	}
}
