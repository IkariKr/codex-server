package server

import (
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Only EVA includes a bounded preview, held in memory for native clients.
type nativeEvent struct {
	Preview string `json:"preview,omitempty"`
	ID      int64  `json:"id"`
	Kind    string `json:"kind"`
	Thread  string `json:"thread,omitempty"`
}
type nativeFeed struct {
	mu      sync.Mutex
	events  []nativeEvent
	last    int64
	changed chan struct{}
}

func (f *nativeFeed) add(kind, thread string) {
	f.appendEvent(nativeEvent{Kind: kind, Thread: thread})
}

func (f *nativeFeed) addDot(text string) {
	preview := strings.Join(strings.Fields(text), " ")
	n := 0
	for i := range preview {
		if n == 160 {
			preview = preview[:i] + "…"
			break
		}
		n++
	}
	f.appendEvent(nativeEvent{Kind: "dot", Preview: preview})
}

func (f *nativeFeed) appendEvent(event nativeEvent) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.last = max(time.Now().UnixMilli(), f.last+1)
	if len(f.events) >= 128 {
		f.events = f.events[1:]
	}
	event.ID = f.last
	f.events = append(f.events, event)
	if f.changed != nil {
		close(f.changed)
		f.changed = nil
	}
}
func (f *nativeFeed) read(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	includePreview := r.URL.Query().Get("preview") == "1"
	after, err := strconv.ParseInt(r.URL.Query().Get("after"), 10, 64)
	f.mu.Lock()
	// Register under the append lock to avoid losing a racing event.
	if r.URL.Query().Get("wait") == "1" && err == nil && after == f.last {
		if f.changed == nil {
			f.changed = make(chan struct{})
		}
		changed := f.changed
		f.mu.Unlock()
		timer := time.NewTimer(25 * time.Second)
		defer timer.Stop()
		select {
		case <-r.Context().Done():
			return
		case <-changed:
		case <-timer.C:
		}
		f.mu.Lock()
	}
	last := f.last
	events := []nativeEvent{}
	if err == nil && after >= 0 {
		for _, e := range f.events {
			if e.ID > after {
				if !includePreview {
					e.Preview = ""
				}
				events = append(events, e)
			}
		}
	}
	f.mu.Unlock()
	writeJSON(w, 200, map[string]any{"longPoll": true, "cursor": last, "events": events})
}
