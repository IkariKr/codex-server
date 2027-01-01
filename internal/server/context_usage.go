package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

type usageSnapshot struct {
	Used  int64
	Limit int64
}

// Only trust the path returned by the upstream thread, confined to Codex history.
func withContextUsage(raw json.RawMessage) json.RawMessage {
	var result struct{ Thread struct{ ID, Path string } }
	if json.Unmarshal(raw, &result) != nil || result.Thread.ID == "" {
		return raw
	}
	home := os.Getenv("CODEX_HOME")
	if home == "" {
		dir, err := os.UserHomeDir()
		if err != nil {
			return raw
		}
		home = filepath.Join(dir, ".codex")
	}
	// Windows may return the same rollout with or without the extended path prefix.
	path := strings.TrimPrefix(result.Thread.Path, `\\?\`)
	home = strings.TrimPrefix(home, `\\?\`)
	name := filepath.Base(path)
	if !strings.HasPrefix(name, "rollout-") || !strings.HasSuffix(name, result.Thread.ID+".jsonl") {
		return raw
	}
	for _, folder := range []string{"sessions", "archived_sessions"} {
		root := filepath.Join(home, folder)
		rel, err := filepath.Rel(root, path)
		if err != nil || !filepath.IsLocal(rel) {
			continue
		}
		file, err := os.OpenInRoot(root, rel)
		if err != nil {
			return raw
		}
		defer file.Close()
		usage, ok := lastUsage(file)
		if !ok {
			return raw
		}
		// Preserve the original response, including large turn arrays and numeric precision.
		prefix := fmt.Sprintf(`{"savedUsage":{"last":{"totalTokens":%d},"modelContextWindow":%d},`, usage.Used, usage.Limit)
		return append([]byte(prefix), bytes.TrimSpace(raw)[1:]...)
	}
	return raw
}

func lastUsage(file *os.File) (usageSnapshot, bool) {
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return usageSnapshot{}, false
	}
	const chunk = 64 << 10
	const maxScan = 8 << 20
	buf := make([]byte, chunk)
	var suffix []byte
	// Walk complete lines backwards, skipping large image/tool payloads.
	for end := info.Size(); end > 0 && info.Size()-end < maxScan; {
		start := max(0, end-chunk)
		n, err := file.ReadAt(buf[:end-start], start)
		if err != nil {
			return usageSnapshot{}, false
		}
		block := append(buf[:n:n], suffix...)
		for {
			i := bytes.LastIndexByte(block, '\n')
			if i < 0 && start > 0 {
				break
			}
			line := block[i+1:]
			if bytes.Contains(line, []byte(`"token_count"`)) {
				var record struct {
					Type    string
					Payload struct {
						Type string
						Info struct {
							Limit int64 `json:"model_context_window"`
							Last  struct {
								Total *int64 `json:"total_tokens"`
							} `json:"last_token_usage"`
						}
					}
				}
				if json.Unmarshal(line, &record) == nil && record.Type == "event_msg" && record.Payload.Type == "token_count" {
					data := record.Payload.Info
					if data.Limit > 0 && data.Last.Total != nil && *data.Last.Total >= 0 {
						return usageSnapshot{*data.Last.Total, data.Limit}, true
					}
				}
			}
			if i < 0 {
				break
			}
			block = block[:i]
		}
		suffix = block[:min(len(block), chunk)]
		end = start
	}
	return usageSnapshot{}, false
}
