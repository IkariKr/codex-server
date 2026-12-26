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

func TestAutoDotTrust(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CODEX_HOME", home)
	file := filepath.Join(home, "dot-folder.txt")
	config := filepath.Join(home, "config.toml")
	trusted := filepath.Join(home, "trusted project")
	if err := os.Mkdir(trusted, 0700); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct{ data, want string }{
		{"", ""},
		{"[projects.'" + home + "']\ntrust_level='untrusted'", ""},
		{"[projects.'" + trusted + "']\ntrust_level='trusted'\n[projects.'" + home + "']\ntrust_level='untrusted'", trusted},
		{"[projects.'" + trusted + "']\ntrust_level='untrusted'", ""},
		{"invalid = [", ""},
	} {
		if err := os.WriteFile(config, []byte(c.data), 0600); err != nil {
			t.Fatal(err)
		}
		got, err := dotFolder(file)
		if got != c.want || (err == nil) != (c.want != "") {
			t.Fatal(got, err)
		}
		if _, err := os.Stat(file); !os.IsNotExist(err) {
			t.Fatal("auto-selection persisted")
		}
	}
}
