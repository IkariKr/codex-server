package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/IkariKr/codex-server/internal/appserver"
)

type diagnosis struct {
	Version        string                  `json:"version"`
	Binary         string                  `json:"binary,omitempty"`
	Source         string                  `json:"source,omitempty"`
	Launcher       string                  `json:"launcher,omitempty"`
	AuthConfigured bool                    `json:"authConfigured"`
	Ready          bool                    `json:"ready"`
	Runtime        appserver.RuntimeHealth `json:"runtime"`
	Idle           *bool                   `json:"idle"`
}

func runDoctor(args []string) error {
	fs := flag.NewFlagSet("doctor", flag.ContinueOnError)
	upstreamWS := fs.String("upstream-ws", "ws://127.0.0.1:3845", "Codex app-server WebSocket URL")
	dataDir := fs.String("data-dir", defaultDataDir(), "Directory for codex-server state")
	asJSON := fs.Bool("json", false, "Emit a single JSON report on stdout")
	checkIdle := fs.Bool("check-idle", false, "Read local loaded thread status (unknown if unavailable)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	bin, binErr := appserver.FindCodexBinary()
	_, authErr := os.Stat(filepath.Join(*dataDir, "auth.json"))
	d := diagnosis{Version: Version, Binary: bin.Path, Source: bin.Source, Launcher: appserver.FindDesktopLauncher(), AuthConfigured: authErr == nil}
	d.Ready = appserver.CheckReady(ctx, *upstreamWS) == nil
	if !d.Ready {
		d.Runtime = appserver.RuntimeHealth{State: "unreachable", Reason: "readiness probe failed"}
	} else {
		d.Runtime = appserver.InspectRuntime(ctx, *upstreamWS)
		if *checkIdle {
			if idle, err := appserver.CheckIdle(ctx, *upstreamWS); err == nil {
				d.Idle = &idle
			}
		}
	}
	if *asJSON {
		if err := json.NewEncoder(os.Stdout).Encode(d); err != nil {
			return err
		}
	} else {
		if binErr != nil {
			fmt.Printf("[FAIL] codex binary: %v\n", binErr)
		} else {
			fmt.Printf("[OK]   codex binary: %s (%s)\n", d.Binary, d.Source)
		}
		if d.Launcher != "" {
			fmt.Printf("[OK]   Codex Desktop launcher: %s\n", d.Launcher)
		} else {
			fmt.Println("[INFO] Desktop launcher not detected (headless mode OK)")
		}
		fmt.Printf("[INFO] auth.json present: %t\n[INFO] app-server ready: %t\n", d.AuthConfigured, d.Ready)
		h := d.Runtime
		fmt.Printf("[%s] runtime: %s\n", h.State, h.Reason)
		if h.PID > 0 {
			fmt.Printf("PID %d  running %s  installed %s  replacement ready: %t\n", h.PID, h.RunningVersion, h.InstalledVersion, h.ReplacementReady)
		}
		if h.State == "broken" || h.State == "outdated" {
			fmt.Println("Ask the upstream owner to restart with a verified Desktop runtime when idle.")
		}
		if *checkIdle {
			if d.Idle == nil {
				fmt.Println("Idle: unknown")
			} else {
				fmt.Printf("Idle: %t\n", *d.Idle)
			}
		}
	}
	if binErr != nil || !d.Ready || d.Runtime.State == "broken" || (*checkIdle && d.Idle == nil) {
		return fmt.Errorf("doctor found issues requiring attention")
	}
	return nil
}
