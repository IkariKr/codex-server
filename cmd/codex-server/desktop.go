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
	status := fs.Bool("status", false, "Check Desktop connection without launching anything")
	upstreamWS := fs.String("upstream-ws", "ws://127.0.0.1:3845", "Shared codex app-server WebSocket URL")
	dataDir := fs.String("data-dir", defaultDataDir(), "Data directory for app-server logs")
	if err := fs.Parse(args); err != nil {
		return err
	}

	if fs.NArg() != 0 {
		return fmt.Errorf("unexpected desktop arguments")
	}
	if *status {
		state, err := appserver.DesktopConnection(context.Background(), *upstreamWS)
		if err != nil {
			return err
		}
		fmt.Println(state)
		return nil
	}
	return connectDesktop(*upstreamWS, func(ctx context.Context) error {
		sup := appserver.NewSupervisor(*upstreamWS, *dataDir)
		sup.Shared = true
		return sup.EnsureRunning(ctx, true)
	})
}

func connectDesktop(ws string, ensure func(context.Context) error) error {
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()
	check := func() (appserver.DesktopState, error) { return appserver.DesktopConnection(ctx, ws) }
	return linkDesktop(check, func() error {
		launcher := appserver.FindDesktopLauncher()
		if launcher == "" {
			return fmt.Errorf("未找到桌面启动器 / Codex Desktop launcher unavailable")
		}
		if err := ensure(ctx); err != nil {
			return err
		}
		cmd := exec.Command(launcher)
		cmd.Env = append(os.Environ(), "CODEX_APP_SERVER_WS_URL="+ws)
		if err := cmd.Start(); err != nil {
			return err
		}
		go cmd.Wait()
		return nil
	}, func() bool {
		select {
		case <-ctx.Done():
			return false
		case <-time.After(time.Second):
			return true
		}
	})
}

func linkDesktop(check func() (appserver.DesktopState, error), launch func() error, again func() bool) error {
	state, err := check()
	if err != nil {
		return fmt.Errorf("无法确认桌面连接 / Cannot verify Desktop: %w", err)
	}
	switch state {
	case appserver.DesktopLinked:
		fmt.Println("桌面已联动，复用现有连接 / Desktop already connected.")
		return nil
	case appserver.DesktopSeparate:
		return fmt.Errorf("桌面端正在运行，尚未联动。请等待任务完成，完全退出桌面端后，在另一个终端运行 codex-server.exe desktop。 / Finish active tasks, quit Desktop and run codex-server.exe desktop in another terminal")
	case appserver.DesktopClosed:
		fmt.Println("正在启动桌面联动 / Connecting Codex Desktop…")
		if err := launch(); err != nil {
			return err
		}
	default:
		return fmt.Errorf("unknown Desktop state")
	}
	for again() {
		state, err = check()
		if err != nil {
			return fmt.Errorf("无法确认桌面连接 / Cannot verify Desktop: %w", err)
		}
		if state == appserver.DesktopLinked {
			fmt.Println("桌面联动成功 / Desktop connected.")
			return nil
		}
	}
	return fmt.Errorf("尚未确认联动，请稍后运行 codex-server.exe desktop --status 复查 / Desktop connection unconfirmed")
}
