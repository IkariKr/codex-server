package server

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestNativeFeed(t *testing.T) {
	var f nativeFeed
	read := func(after string) []nativeEvent {
		w := httptest.NewRecorder()
		f.read(w, httptest.NewRequest("GET", "/api/native/events?after="+after, nil))
		var v struct{ Events []nativeEvent }
		if json.Unmarshal(w.Body.Bytes(), &v) != nil || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal(w.Body.String())
		}
		return v.Events
	}
	f.add("done", "one")
	if len(read("")) != 0 {
		t.Fatal("replayed old events")
	}
	cursor := strconv.FormatInt(f.last, 10)
	f.add("approval", "two")
	if events := read(cursor); len(events) != 1 || events[0].Thread != "two" {
		t.Fatal(events)
	}
	if len(read(strconv.FormatInt(f.last, 10))) != 0 {
		t.Fatal("duplicate")
	}
	f.addDot(" 你好\n 世界 " + strings.Repeat("🚀", 200))
	if read("0")[2].Preview != "" {
		t.Fatal("legacy client got preview")
	}
	got := read("0&preview=1")[2]
	if got.Kind != "dot" || got.Preview != "你好 世界 "+strings.Repeat("🚀", 154)+"…" {
		t.Fatal(got)
	}
	for range 140 {
		f.add("dot", "")
	}
	if len(read("0")) != 128 {
		t.Fatal("unbounded")
	}
}

func TestNativeLongPoll(t *testing.T) {
	for _, cancelOnly := range []bool{true, false} {
		var f nativeFeed
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		w := httptest.NewRecorder()
		done := make(chan struct{})
		go func() {
			defer close(done)
			f.read(w, httptest.NewRequest("GET", "/api/native/events?after=0&wait=1", nil).WithContext(ctx))
		}()
		for {
			f.mu.Lock()
			ready := f.changed != nil
			f.mu.Unlock()
			if ready {
				break
			}
			if ctx.Err() != nil {
				t.Fatal("no listener")
			}
			time.Sleep(time.Millisecond)
		}
		if cancelOnly {
			cancel()
		} else {
			f.add("done", "a")
		}
		select {
		case <-done:
		case <-time.After(time.Second):
			t.Fatal("listener stalled")
		}
		if cancelOnly != (w.Body.Len() == 0) {
			t.Fatal(w.Body.String())
		}
	}
}
