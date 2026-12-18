package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"time"

	"github.com/IkariKr/codex-server/internal/appserver"
)

func runDesktop(args []string) error {
	fs := flag.NewFlagSet("desktop", flag.ContinueOnError)
	upstreamWS := fs.String("upstream-ws", "ws://127.0.0.1:3845", "Shared codex app-server WebSocket URL")
	dataDir := fs.String("data-dir", defaultDataDir(), "Data directory for app-server logs")
	if err := fs.Parse(args); err != nil {
		return err
	}

	sup := appserver.NewSupervisor(*upstreamWS, *dataDir)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := sup.EnsureRunning(ctx, true); err != nil {
		return err
	}
	fmt.Printf("Shared codex app-server ready at %s\n", *upstreamWS)

	launcher := appserver.FindDesktopLauncher()
	if launcher == "" {
		return fmt.Errorf("could not locate Codex Desktop launcher; start your desktop app manually with CODEX_APP_SERVER_WS_URL=%s", *upstreamWS)
	}

	cmd := exec.Command(launcher)
	cmd.Env = append(os.Environ(), "CODEX_APP_SERVER_WS_URL="+*upstreamWS)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("failed to start Codex Desktop (%s): %w", launcher, err)
	}
	fmt.Printf("Launched Codex Desktop (pid %d) connected to %s\n", cmd.Process.Pid, *upstreamWS)
	return nil
}
