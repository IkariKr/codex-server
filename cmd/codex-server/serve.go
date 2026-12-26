package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/IkariKr/codex-server/internal/appserver"
	"github.com/IkariKr/codex-server/internal/auth"
	"github.com/IkariKr/codex-server/internal/server"
	"github.com/IkariKr/codex-server/internal/web"
)

func runServe(args []string) error {
	return serve(args, nil, false, nil)
}

func serve(args []string, listener net.Listener, shared bool, ready func()) error {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	listenAddr := fs.String("listen", "127.0.0.1:8790", "HTTP listen address")
	upstreamWS := fs.String("upstream-ws", "ws://127.0.0.1:3845", "Codex app-server WebSocket URL")
	rotateDesktop := fs.Bool("rotate-desktop-runtime", false, "Rotate an idle, managed Windows Desktop app-server after an update")
	spawnAppServer := fs.Bool("spawn-app-server", true, "Spawn codex app-server automatically if upstream-ws is not running")
	noAuth := fs.Bool("no-auth", false, "Disable built-in password auth (loopback listen only unless --allow-insecure-no-auth is set)")
	allowInsecureNoAuth := fs.Bool("allow-insecure-no-auth", false, "Allow --no-auth on non-loopback listen addresses (use only behind trusted reverse proxy)")
	trustedProxies := fs.String("trusted-proxies", "127.0.0.1/32,::1/128", "Comma-separated trusted proxy IPs or CIDRs")
	dataDir := fs.String("data-dir", defaultDataDir(), "Directory for auth state and uploaded attachments")
	maxUploadMiB := fs.Int64("max-upload-mb", 64, "Maximum single file upload size in MiB")

	if err := fs.Parse(args); err != nil {
		return err
	}

	if *noAuth && !auth.IsLoopbackAddr(*listenAddr) && !*allowInsecureNoAuth {
		return fmt.Errorf("--no-auth is restricted to loopback addresses (got %q); bind 127.0.0.1 or set a password with 'codex-server passwd'", *listenAddr)
	}

	var proxyList []string
	for _, p := range strings.Split(*trustedProxies, ",") {
		if t := strings.TrimSpace(p); t != "" {
			proxyList = append(proxyList, t)
		}
	}

	var srv *server.Server
	authMgr, err := auth.NewManager(auth.Options{
		DataDir:        *dataDir,
		NoAuth:         *noAuth,
		TrustedProxies: proxyList,
		OnRevokeToken: func(tokenHash string) {
			if srv != nil {
				srv.DisconnectSessionWS(tokenHash)
			}
		},
		OnRevokeAll: func() {
			if srv != nil {
				srv.DisconnectAllWS()
			}
		},
	})
	if err != nil {
		return err
	}

	supervisor := appserver.NewSupervisor(*upstreamWS, *dataDir)
	supervisor.Shared = shared
	supervisor.RotateDesktop = *rotateDesktop
	initCtx, initCancel := context.WithTimeout(context.Background(), 15*time.Second)
	if err := supervisor.EnsureRunning(initCtx, *spawnAppServer); err != nil {
		log.Printf("[codex-server] warning: %v (hub will keep retrying)", err)
	}
	initCancel()

	watchCtx, watchCancel := context.WithCancel(context.Background())
	defer watchCancel()
	go supervisor.Watchdog(watchCtx, *spawnAppServer)

	hub := appserver.NewHub(*upstreamWS, Version)
	hub.Start()

	srv = server.New(server.Config{
		Version:             Version,
		DataDir:             *dataDir,
		Auth:                authMgr,
		Hub:                 hub,
		StaticFS:            web.FileSystem(),
		MaxUploadMiB:        *maxUploadMiB,
		AllowInsecureNoAuth: *allowInsecureNoAuth,
	})

	if os.Getenv("CODEX_DOT_EXE") != "" && os.Getenv("CODEX_DOT_DIR") != "" {
		srv.StartDot()
	}
	httpSrv := &http.Server{
		Addr:              *listenAddr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(sigCh)

	shutDone := make(chan struct{})
	go func() {
		<-sigCh
		log.Println("[codex-server] shutting down...")
		watchCancel()
		shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = httpSrv.Shutdown(shutCtx)
		srv.Close()
		hub.Close()
		if !shared {
			supervisor.Stop()
		}
		close(shutDone)
	}()

	log.Printf("[codex-server] listening on http://%s (upstream=%s, auth=%v)", *listenAddr, *upstreamWS, authMgr.AuthEnabled())
	if listener != nil {
		ready()
		err = httpSrv.Serve(listener)
	} else {
		err = httpSrv.ListenAndServe()
	}
	if errors.Is(err, http.ErrServerClosed) {
		<-shutDone
		return nil
	}
	srv.Close()
	hub.Close()
	if !shared {
		supervisor.Stop()
	}
	return err
}
