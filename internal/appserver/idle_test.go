package appserver

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

func TestCheckIdle(t *testing.T) {
	for _, tc := range []struct {
		status        string
		idle, unknown bool
	}{
		{"idle", true, false}, {"active", false, false}, {"notLoaded", false, true}, {"", false, true}, {"rpcError", false, true}, {"badCursor", false, true}, {"missingData", false, true},
	} {
		t.Run(tc.status, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				c, err := websocket.Accept(w, r, nil)
				if err != nil {
					return
				}
				defer c.CloseNow()
				ctx := r.Context()
				for {
					var req struct {
						Method string
						ID     int
						Params map[string]any
					}
					if wsjson.Read(ctx, c, &req) != nil {
						return
					}
					msg := map[string]any{"id": req.ID}
					switch req.Method {
					case "initialize":
						msg["result"] = map[string]string{}
					case "initialized":
						continue
					case "thread/loaded/list":
						page := map[string]any{"data": []string{"a"}, "nextCursor": "second"}
						if req.Params["cursor"] == "second" {
							page = map[string]any{"data": []string{"b"}}
							if tc.status == "badCursor" {
								page["nextCursor"] = "second"
							}
							if tc.status == "missingData" {
								delete(page, "data")
							}
						}
						msg["result"] = page
					case "thread/read":
						status := "idle"
						if req.Params["threadId"] == "b" && tc.status != "badCursor" {
							status = tc.status
						}
						if status == "rpcError" {
							msg["error"] = map[string]any{"code": -1, "message": "failed"}
						} else {
							msg["result"] = map[string]any{"thread": map[string]any{"id": req.Params["threadId"], "status": map[string]string{"type": status}}}
						}
					default:
						return
					}
					if wsjson.Write(ctx, c, msg) != nil {
						return
					}
				}
			}))
			defer srv.Close()
			idle, err := CheckIdle(t.Context(), "ws"+strings.TrimPrefix(srv.URL, "http"))
			if idle != tc.idle || (err != nil) != tc.unknown {
				t.Fatalf("idle=%v err=%v", idle, err)
			}
		})
	}
}

func TestCheckIdleRejectsRemote(t *testing.T) {
	if idle, err := CheckIdle(context.Background(), "ws://example.org"); idle || err == nil || err == errIdleUnknown {
		t.Fatal("expected rejection before dial")
	}
}
