package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
)

type desktopProject struct {
	Name  string   `json:"name"`
	Roots []string `json:"rootPaths"`
}
type projectCatalog struct {
	Projects    []desktopProject  `json:"projects"`
	Assignments map[string]string `json:"assignments"`
}

// Return only local project labels, roots and membership, never the desktop state itself.
func desktopProjects(data []byte) *projectCatalog {
	var state struct {
		Projects    map[string]desktopProject             `json:"local-projects"`
		Order       []string                              `json:"project-order"`
		Assignments map[string]struct{ ProjectID string } `json:"thread-project-assignments"`
		Other       []string                              `json:"projectless-thread-ids"`
	}
	if json.Unmarshal(data, &state) != nil || state.Order == nil || state.Projects == nil {
		return nil
	}
	result := &projectCatalog{Projects: []desktopProject{}, Assignments: map[string]string{}}
	roots := map[string]string{}
	for _, id := range state.Order {
		p := state.Projects[id]
		if len(p.Roots) == 0 || p.Roots[0] == "" || roots[id] != "" {
			continue
		}
		roots[id] = p.Roots[0]
		result.Projects = append(result.Projects, p)
	}
	for id, a := range state.Assignments {
		if a.ProjectID != "" {
			result.Assignments[id] = roots[a.ProjectID]
		}
	}
	for _, id := range state.Other {
		result.Assignments[id] = ""
	}
	return result
}

func (s *Server) handleProjects(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	home := os.Getenv("CODEX_HOME")
	if home == "" {
		dir, err := os.UserHomeDir()
		if err != nil {
			writeJSON(w, 200, nil)
			return
		}
		home = filepath.Join(dir, ".codex")
	}
	data, _ := os.ReadFile(filepath.Join(home, ".codex-global-state.json"))
	writeJSON(w, 200, desktopProjects(data))
}
