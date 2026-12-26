package server

import (
	"encoding/json"
	"testing"
)

func TestQueueScopeIsolation(t *testing.T) {
	user := json.RawMessage(`{"account":{"type":"chatgpt","email":"demo@example.org","workspaceName":"A","planType":"free"}}`)
	a, err := queueScope("ws://localhost", user)
	if err != nil || len(a) != 64 {
		t.Fatal("missing account scope")
	}
	for _, tc := range []struct {
		endpoint string
		identity json.RawMessage
		same     bool
	}{
		{"ws://localhost", json.RawMessage(`{"account":{"type":"chatgpt","email":"demo@example.org","workspaceName":"A","planType":"plus"}}`), true},
		{"ws://elsewhere", user, false},
		{"ws://localhost", json.RawMessage(`{"account":{"type":"chatgpt","email":"demo@example.org","workspaceName":"B"}}`), false},
		{"ws://localhost", json.RawMessage(`{"account":{"type":"chatgpt","email":"other@example.org","workspaceName":"A"}}`), false},
	} {
		b, err := queueScope(tc.endpoint, tc.identity)
		if err != nil || (b == a) != tc.same {
			t.Fatal("unexpected identity match")
		}
	}
	if _, err := queueScope("ws://localhost", json.RawMessage(`{"account":null}`)); err == nil {
		t.Fatal("signed out account accepted")
	}
}
