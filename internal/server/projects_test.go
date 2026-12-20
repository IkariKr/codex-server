package server

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestDesktopProjects(t *testing.T) {
	c := desktopProjects([]byte(`{"local-projects":{"a":{"name":"A","rootPaths":["/a"],"extra":"private"},"b":{"name":"B","rootPaths":["/b"]}},"project-order":["a"],"thread-project-assignments":{"t":{"projectId":"a"},"u":{"projectId":"a"}},"projectless-thread-ids":["u"]}`))
	if c == nil || len(c.Projects) != 1 || c.Assignments["t"] != "/a" || c.Assignments["u"] != "" {
		t.Fatal(c)
	}
	b, _ := json.Marshal(c)
	if strings.Contains(string(b), "private") || desktopProjects([]byte("{}")) != nil {
		t.Fatal(string(b))
	}
}
