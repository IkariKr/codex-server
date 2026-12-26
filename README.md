<div align="center">

# Codex Server

A self-hosted, mobile-first Web UI (PWA) and companion gateway for the official **`codex app-server`** — built as a single Go binary with an embedded React + TypeScript frontend.

[![release](https://img.shields.io/github/v/release/IkariKr/codex-server?style=flat-square&color=4f7cff)](https://github.com/IkariKr/codex-server/releases/latest)
[![ci](https://img.shields.io/github/actions/workflow/status/IkariKr/codex-server/ci.yml?branch=main&style=flat-square)](https://github.com/IkariKr/codex-server/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)

[English](README.md) · [中文](README.zh-CN.md)

</div>

---

## Why Codex Server?

Unlike CLI wrappers built on `codex exec`, `codex-server` speaks the native `codex app-server` WebSocket JSON-RPC protocol:

- **Full Thread History**: Reads all threads managed by `codex app-server`, including `.jsonl.zst` compressed and archived sessions.
- **Interactive Execution**: Live streaming Markdown/tool/diff cards, **command/file-change/question approval modals**, `turn/steer` follow-ups while running, `turn/interrupt`, `thread/fork`, model & reasoning effort switching, and Plan mode.
- **Desktop Companion Sync**: Launch Codex Desktop via `codex-server desktop` (setting `CODEX_APP_SERVER_WS_URL`) so **Codex Desktop**, **official mobile Remote Control**, CLI (`codex --remote`), and **`codex-server` Web UI** share the **exact same live `app-server` process**.
- **Mobile-First PWA**: Installable Web App with `100dvh` safe-area layout, CJK IME composition Enter guard, and multipart attachment upload.

```text
Phone / Desktop Browser (PWA)
          │  HTTP + WebSocket (/api/ws)
          ▼
    codex-server (Go single binary, built-in auth or --no-auth on loopback)
          │  JSON-RPC over WebSocket (ws://127.0.0.1:3845)
          ▼
  codex app-server ◄──── Codex Desktop (CODEX_APP_SERVER_WS_URL)
                     ◄──── codex --remote ws://127.0.0.1:3845
```

---

## Quick Start

### Windows double-click startup (new bundles)

1. Install and sign in to Codex Desktop. Download the Windows x64 `windows_amd64.zip` from [Releases](https://github.com/IkariKr/codex-server/releases) and extract the entire archive to a separate folder. No build tools are required.
2. Double-click `codex-server.exe`. Set a separate web password (8+ characters) on first launch. Existing passwords are preserved.
3. For optional dot support, drag a project folder already trusted by Codex into the console and press Enter. Press Enter alone to skip. Delete `dot-folder.txt` in the data directory to choose again.
4. The browser opens at http://127.0.0.1:8790/ . Keep the console open. Press Ctrl+C to stop before upgrading to a fresh folder. Keep your data directory.

Startup binds to localhost only. For phone access, configure an authenticated HTTPS reverse proxy or trusted private network. Never expose an unauthenticated server publicly. Windows ARM64 and v0.1.4 or earlier archives omit the [dot helper](docs/dot-preview.md).

### Manual deployment

### 1. Build from source (or download a [GitHub Release](https://github.com/IkariKr/codex-server/releases/latest))

Requirements: Go 1.26+, Node.js 20+, and Codex CLI / Codex Desktop installed.

```bash
cd frontend && npm ci && npm run build && cd ..
go build -trimpath -o codex-server ./cmd/codex-server
```

### 2. Set a login password (for direct LAN/VPN access)

```bash
./codex-server passwd
```

### 3. Start the server

```bash
# Built-in password auth + automatic codex app-server supervision
./codex-server serve --listen 0.0.0.0:8790

# Behind a reverse proxy on loopback only (proxy handles authentication)
./codex-server serve --listen 127.0.0.1:8790 --no-auth
```

### 4. (Optional) Share the same `app-server` with Codex Desktop

```bash
./codex-server desktop --upstream-ws ws://127.0.0.1:3845
```

This ensures `codex app-server` is running on `ws://127.0.0.1:3845` and launches Codex Desktop with `CODEX_APP_SERVER_WS_URL=ws://127.0.0.1:3845`. Conversations created or continued from `codex-server` appear immediately in Codex Desktop.

---

## CLI Reference

| Command | Purpose |
| :--- | :--- |
| `codex-server serve` | Start the HTTP/WebSocket server (`--listen`, `--upstream-ws`, `--spawn-app-server`, `--no-auth`, `--trusted-proxies`, `--data-dir`, `--max-upload-mb`) |
| `codex-server desktop` | Ensure shared `codex app-server` is ready and launch Codex Desktop connected to it |
| `codex-server doctor` | Inspect Codex binary, Desktop launcher, `app-server /readyz`, and auth state |
| `codex-server passwd` | Set or rotate the PBKDF2-HMAC-SHA256 login password |
| `codex-server sessions revoke` | Revoke all active web sessions (`--data-dir`) |
| `codex-server version` | Print version |

---

## Documentation & Legal

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Security Policy & Reverse Proxy Guide](SECURITY.md)
- [Disclaimer](DISCLAIMER.md)
- [Apache License 2.0](LICENSE)

## Windows desktop updates

Leave official automatic updates enabled. Run `codex-server doctor --json` to compare a direct local Windows listener with the registered Desktop package. Use a numeric loopback address such as `ws://127.0.0.1:3845`. Desktop launches require a nonempty companion host file. For existing processes the host check applies when the command line explicitly enables `features.code_mode_host=true`. CLI overrides and remote servers are never rotated.

- `runtime.state` is `healthy`, `outdated`, `broken`, `unreachable` or `unknown`. A successful readiness probe alone cannot confirm file health. Version comparisons use numeric components.
- Optional `--check-idle` reads loaded thread status from the local server. Only `idle: true` indicates an idle sample. Null means unchecked or unknown. Parse stdout even on exit 1 (binary unavailable, unreachable, broken or requested idle check failed). Reports contain local paths.
- Opt in with `codex-server serve --rotate-desktop-runtime`. For its own bundled Windows child, the supervisor checks about once a minute, requires a newer package with both files and three idle samples, then checks again before stopping the child. One rotation attempt per target version per supervisor lifetime. Clients may briefly disconnect. Samples cannot lock out a new turn. Leave rotation off if uninterrupted operation is essential.
- With `--spawn-app-server=false`, an already running server or a separate desktop launcher, the external owner handles restarts. Verify process identity, replacement readiness and repeated idle samples before switching. Never terminate by port alone. Unknown activity requires manual review.
