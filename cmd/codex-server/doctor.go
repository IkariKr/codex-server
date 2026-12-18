package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/IkariKr/codex-server/internal/appserver"
)

func runDoctor(args []string) error {
	fs := flag.NewFlagSet("doctor", flag.ContinueOnError)
	upstreamWS := fs.String("upstream-ws", "ws://127.0.0.1:3845", "Codex app-server WebSocket URL")
	dataDir := fs.String("data-dir", defaultDataDir(), "Directory for codex-server state")
	if err := fs.Parse(args); err != nil {
		return err
	}

	issues := 0
	if bin, err := appserver.FindCodexBinary(); err != nil {
		fmt.Printf("[FAIL] codex binary: not found (%v)\n", err)
		issues++
	} else {
		fmt.Printf("[OK]   codex binary: %s (%s)\n", bin.Path, bin.Source)
	}

	if launcher := appserver.FindDesktopLauncher(); launcher != "" {
		fmt.Printf("[OK]   Codex Desktop launcher: %s\n", launcher)
	} else {
		fmt.Printf("[INFO] Codex Desktop launcher: not detected (headless mode OK)\n")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := appserver.CheckReady(ctx, *upstreamWS); err != nil {
		fmt.Printf("[WARN] app-server (%s): %v\n", *upstreamWS, err)
		issues++
	} else {
		fmt.Printf("[OK]   app-server ready at %s\n", *upstreamWS)
	}

	authPath := filepath.Join(*dataDir, "auth.json")
	if _, err := os.Stat(authPath); err != nil {
		fmt.Printf("[INFO] auth.json: not configured at %s (run 'codex-server passwd' or use '--no-auth' on 127.0.0.1)\n", authPath)
	} else {
		fmt.Printf("[OK]   auth.json present at %s\n", authPath)
	}

	if issues > 0 {
		return fmt.Errorf("%d check(s) need attention", issues)
	}
	fmt.Println("Everything looks good.")
	return nil
}
