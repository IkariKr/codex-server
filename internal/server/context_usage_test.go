package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSavedContextUsage(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CODEX_HOME", home)
	const line = `{"type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"total_tokens":195000},"model_context_window":260000}}}`
	for _, dir := range []string{"sessions", "archived_sessions", "other"} {
		root := filepath.Join(home, dir)
		if err := os.Mkdir(root, 0700); err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(root, "rollout-test.jsonl")
		raw, _ := json.Marshal(map[string]any{"thread": map[string]string{"id": "test", "path": path}})
		if string(withContextUsage(raw)) != string(raw) {
			t.Fatal("missing file")
		}
		body := strings.Replace(line, "195000", "100", 1) + "\n" + line + "\n" + strings.Repeat("x", 3*65536-60) + "\n" + line[:90]
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
		if dir == "archived_sessions" && os.PathSeparator == '\\' {
			raw, _ = json.Marshal(map[string]any{"thread": map[string]string{"id": "test", "path": `\\?\` + path}})
		}
		got := withContextUsage(raw)
		if !json.Valid(got) || strings.Contains(string(got), `"totalTokens":195000`) != (dir != "other") {
			t.Fatal(string(got))
		}
	}
}
