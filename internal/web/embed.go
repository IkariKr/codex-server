package web

import (
	"embed"
	"io/fs"
	"net/http"
)

//go:embed all:dist
var embeddedFS embed.FS

// FileSystem returns an http.FileSystem rooted at the built frontend bundle.
func FileSystem() http.FileSystem {
	sub, err := fs.Sub(embeddedFS, "dist")
	if err != nil {
		return http.FS(embeddedFS)
	}
	return http.FS(sub)
}
