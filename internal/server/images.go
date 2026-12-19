package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// Only index structured attachments received from Codex. Never use a path
// supplied by the preview request or extracted from message text.
type imageIndex struct {
	mu    sync.RWMutex
	paths map[string]string
	keys  []string
	next  int
}

func (idx *imageIndex) observe(raw json.RawMessage) {
	if !bytes.Contains(raw, []byte("localImage")) {
		return
	}
	type item struct {
		ID      string
		Type    string
		Content json.RawMessage
	}
	type turn struct{ Items []item }
	var data struct {
		Thread struct{ Turns []turn }
		Data   []turn
		Item   item
		Turn   turn
	}
	if json.Unmarshal(raw, &data) != nil {
		return
	}
	idx.mu.Lock()
	defer idx.mu.Unlock()
	if idx.paths == nil {
		idx.paths = make(map[string]string)
	}
	add := func(it item) {
		if it.Type != "userMessage" || it.ID == "" {
			return
		}
		var parts []struct{ Type, Path string }
		if json.Unmarshal(it.Content, &parts) != nil {
			return
		}
		for i, p := range parts {
			if p.Type != "localImage" || !filepath.IsAbs(p.Path) || strings.HasPrefix(filepath.ToSlash(p.Path), "//") {
				continue
			}
			key := fmt.Sprintf("%s/%d", it.ID, i)
			if _, exists := idx.paths[key]; !exists {
				if len(idx.keys) < 4096 {
					idx.keys = append(idx.keys, key)
				} else {
					delete(idx.paths, idx.keys[idx.next])
					idx.keys[idx.next] = key
					idx.next = (idx.next + 1) % len(idx.keys)
				}
			}
			idx.paths[key] = p.Path
		}
	}
	add(data.Item)
	for _, t := range append(append(data.Thread.Turns, data.Data...), data.Turn) {
		for _, it := range t.Items {
			add(it)
		}
	}
}

func (idx *imageIndex) serve(w http.ResponseWriter, r *http.Request) {
	idx.mu.RLock()
	path := idx.paths[r.PathValue("item")+"/"+r.PathValue("part")]
	idx.mu.RUnlock()
	if path == "" {
		http.NotFound(w, r)
		return
	}
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	var head [512]byte
	n, _ := f.Read(head[:])
	mime := http.DetectContentType(head[:n])
	switch mime {
	case "image/png", "image/jpeg", "image/gif", "image/webp":
	default:
		http.NotFound(w, r)
		return
	}
	if _, err = f.Seek(0, io.SeekStart); err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	http.ServeContent(w, r, "image", st.ModTime(), f)
}
