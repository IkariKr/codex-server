# Architecture

## Overview

`codex-server` separates process supervision, authentication, JSON-RPC multiplexing, and the browser UI into focused Go and TypeScript packages:

1. **`internal/appserver`**
   - `codexbin.go`: Discovers `codex` executable (`CODEX_BIN` override -> Codex Desktop bundled binary on Windows -> `PATH`).
   - `supervisor.go`: Probes `app-server /readyz` without proxy interference and optionally spawns `codex app-server --listen ws://...`.
   - `hub.go`: Holds one persistent WebSocket connection to `codex app-server`, executes the `initialize` / `initialized` handshake, fans out `ServerNotification`s to all connected browser tabs, tracks pending upstream `ServerRequest`s (approvals & `requestUserInput`), and clears them on client reply or `serverRequest/resolved`.
2. **`internal/auth`**
   - `auth.go` / `ratelimit.go` / `clientip.go`: Standalone PBKDF2-HMAC-SHA256 password authentication, `HttpOnly` cookie sessions, per-IP rate limiting, trusted-proxy IP extraction, and loopback safety checks for `--no-auth`.
3. **`internal/server` & `internal/web`**
   - Serves the Vite-built React PWA from `go:embed`, REST endpoints (`/api/health`, `/api/auth/*`, `/api/rpc`, `/api/upload`), and `/api/ws` WebSocket envelope transport.
4. **`frontend/`**
   - Mobile-first React 19 + TypeScript + Tailwind CSS v4 PWA with IME composition guard, safe-area layout, project grouping by normalized `cwd`, live delta rendering, and interactive approval modals.
