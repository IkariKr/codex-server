package server

import (
	"encoding/json"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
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
