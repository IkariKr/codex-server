package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDotFolderChoice(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "dot-folder.txt")
	for _, c := range []struct {
		input, want string
		valid       bool
	}{
		{"", "", true}, {" \"" + dir + "\"\r\n", dir, true}, {"relative", "", false}, {file, "", false}, {filepath.Join(dir, "missing"), "", false},
	} {
		if err := os.WriteFile(file, []byte(c.input), 0600); err != nil {
			t.Fatal(err)
		}
		got, err := dotFolder(file)
		if got != c.want || (err == nil) != c.valid {
			t.Errorf("%q: %q, %v", c.input, got, err)
		}
	}
}
