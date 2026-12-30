package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

type questionPreview struct {
	ID   string `json:"id"`
	Text string `json:"text"`
	Time int64  `json:"time"`
}

// Summary pages also contain answers and media. Only send bounded user previews to the browser.
func questionPage(raw []byte) ([]questionPreview, string, bool) {
	var page struct {
		NextCursor string
		Data       []struct {
			StartedAt int64
			Items     []struct {
				ID, Type    string
				StartedAtMs int64
				Content     json.RawMessage
			}
		}
	}
	if json.Unmarshal(raw, &page) != nil || page.Data == nil {
		return nil, "", false
	}
	var out []questionPreview
	for _, turn := range page.Data {
		for _, item := range turn.Items {
			if item.Type != "userMessage" || item.ID == "" {
				continue
			}
			var parts []string
			var content []struct{ Type, Text string }
			if json.Unmarshal(item.Content, &content) != nil {
				return nil, "", false
			}
			for _, part := range content {
				if part.Type == "text" {
					parts = append(parts, part.Text)
				}
			}
			text := strings.TrimSpace(strings.Join(parts, "\n"))
			if strings.HasPrefix(text, "# Files mentioned by the user:") {
				if _, body, ok := strings.Cut(text, "\n## My request:"); ok {
					text = strings.TrimSpace(body)
				}
			}
			if runes := []rune(text); len(runes) > 240 {
				text = string(runes[:240]) + "…"
			}
			stamp := item.StartedAtMs
			if stamp == 0 {
				stamp = turn.StartedAt * 1000
			}
			out = append(out, questionPreview{item.ID, text, stamp})
		}
	}
	return out, page.NextCursor, true
}

func (s *Server) handleQuestions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	id := strings.TrimSpace(r.URL.Query().Get("threadId"))
	if id == "" || len(id) > 256 {
		http.Error(w, "Invalid thread", 400)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	params := map[string]any{"threadId": id, "itemsView": "summary", "sortDirection": "asc", "limit": 100}
	questions := []questionPreview{}
	seen := map[string]bool{}
	for {
		request, _ := json.Marshal(params)
		raw, rpcErr, err := s.cfg.Hub.Call(ctx, "thread/turns/list", request)
		rows, next, ok := questionPage(raw)
		if err != nil || rpcErr != nil || !ok || seen[next] {
			http.Error(w, "Question index unavailable", 502)
			return
		}
		questions = append(questions, rows...)
		if next == "" {
			break
		}
		seen[next] = true
		params["cursor"] = next
	}
	writeJSON(w, 200, questions)
}
