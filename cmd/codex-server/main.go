package main

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
)

// Version is overridden at build time via -ldflags "-X main.Version=...".
var Version = "0.1.5"

func defaultDataDir() string {
	if env := os.Getenv("CODEX_SERVER_DATA_DIR"); env != "" {
		return env
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ".codex-server"
	}
	return filepath.Join(home, ".codex-server")
}

func main() {
	if runtime.GOOS == "windows" && (len(os.Args) == 1 || (len(os.Args) == 2 && os.Args[1] == "setup")) {
		if err := quickStart(len(os.Args) == 2); err != nil {
			fmt.Fprintln(os.Stderr, err)
			fmt.Println("Press Enter to exit / 按回车退出")
			fmt.Scanln()
			os.Exit(1)
		}
		return
	}
	if len(os.Args) < 2 {
		printUsage()
		os.Exit(2)
	}

	var err error
	switch os.Args[1] {
	case "serve":
		err = runServe(os.Args[2:])
	case "desktop":
		err = runDesktop(os.Args[2:])
	case "doctor":
		err = runDoctor(os.Args[2:])
	case "passwd":
		err = runPasswd(os.Args[2:])
	case "sessions":
		err = runSessions(os.Args[2:])
	case "version", "-v", "--version":
		fmt.Printf("codex-server %s\n", Version)
		return
	case "help", "-h", "--help":
		printUsage()
		return
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n\n", os.Args[1])
		printUsage()
		os.Exit(2)
	}

	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
}

func printUsage() {
	fmt.Print(`codex-server - Self-hosted mobile web UI & companion gateway for Codex app-server

Usage:
  codex-server <command> [flags]

Commands:
  setup       Choose Windows startup mode again and start the web UI
  serve       Start the web UI server (and connect to or supervise codex app-server)
  desktop     Ensure shared app-server is running and launch Codex Desktop connected to it
  doctor      Diagnose codex binary, app-server readiness, and auth state
  passwd      Set or update the web login password
  sessions    Manage active web sessions (e.g. 'sessions revoke')
  version     Print codex-server version
`)
}
