<div align="center">

# Codex Server

**Start in Codex Desktop and continue on your phone.** Follow progress, review diffs, and steer a running task from a self-hosted web app.

[![release](https://img.shields.io/badge/GitHub-Releases-4f7cff?style=flat-square)](https://github.com/IkariKr/codex-server/releases)
[![ci](https://img.shields.io/github/actions/workflow/status/IkariKr/codex-server/ci.yml?branch=main&style=flat-square)](https://github.com/IkariKr/codex-server/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)

[English](README.md) · [中文](README.zh-CN.md)

![Codex Server](docs/media/cover-en.png)

[Quick start](#quick-start) · [Download](https://github.com/IkariKr/codex-server/releases) · [Windows dot preview (Chinese)](docs/dot-preview.md)

</div>

## One live session across desktop and phone

Ask Codex to add dark mode to a reader on your computer. On your phone, review the changed files and add a follow-up while the task runs. “Check that switching themes keeps my reading position.”

**On Windows, we recommend sharing the backend with Codex Desktop.** Both clients use the same `app-server`. Use guided startup if available, or link from the command line. Your phone needs network access to the host.

Sessions and model controls | Chat with dot | Activity updates
:---: | :---: | :---:
<img src="docs/media/tour-en.gif" width="260" alt="Sessions and model controls"> | <img src="docs/media/en-dot.png" width="260" alt="Chat with dot"> | <img src="docs/media/en-activity.png" width="260" alt="Activity updates">

Find a thread by project, check usage, and adjust reasoning effort for the next turn. The Windows dot preview also supports activity updates, attachments, and cloud browser handoff.

[Projects](docs/media/en-projects.png) · [Coding session](docs/media/en-chat.png) · [Models and usage](docs/media/en-models.png)

_Screens use sample projects, messages, and usage figures. Available models and features depend on your account._

---

## Quick Start

### Download and start from a terminal

Install and sign in to Codex CLI or Codex Desktop. Choose a version on [GitHub Releases](https://github.com/IkariKr/codex-server/releases) and extract the archive for your platform. Most Windows PCs use `windows_amd64.zip`. Apple silicon Macs use `darwin_arm64.tar.gz`. Prebuilt packages require no Go, Node.js, or Rust toolchain.

Open a terminal in the extracted folder. Set a separate web password on first use. Skip the first command if you already have a password. Resetting it signs out existing sessions.

```sh
./codex-server passwd
./codex-server serve --listen 127.0.0.1:8790
```

Keep the terminal open and [sign in on your computer](http://127.0.0.1:8790/). In Windows PowerShell, you can use `.\codex-server.exe` in place of `./codex-server`.

### Connect your phone

On a phone, `127.0.0.1` points to the phone itself. Keep your computer online and choose one option.

- **HTTPS reverse proxy.** Keep the loopback listener above. Forward requests and WebSocket connections through an authenticated HTTPS proxy to `127.0.0.1:8790`. Open the proxy’s HTTPS address on your phone.
- **Encrypted private network.** Connect both devices to the same VPN. Stop the server above and run `./codex-server serve --listen <computer-VPN-IP>:8790`, replacing the entire placeholder. Open `http://<computer-VPN-IP>:8790/` on your phone and sign in with your web password.

Anyone with access can operate Codex on your computer. Keep the server and backend port `3845` off the public internet. See the [security guide](SECURITY.md).

### Share sessions with Codex Desktop on Windows (recommended)

Keep the web server running. If Codex Desktop is running separately, wait for tasks to finish and quit Desktop fully. Open a second PowerShell window in the extracted folder and run this command.

~~~powershell
.\codex-server.exe desktop
~~~

If supported, check the connection with `.\codex-server.exe desktop --status`. `linked` means Desktop is connected to the selected local backend, `separate` means it is running without that connection, and `closed` means no Desktop process was detected. The default endpoint is `ws://127.0.0.1:3845`. Guided sharing keeps the shared backend alive when the web UI exits. Web-only mode can still reuse a backend already listening there.

### Windows x64 guided startup

> Check the release notes for guided startup support. When enabled, dot attempts to connect to your personal dot room and may mark messages as read. To opt out before launch, create an empty `dot-folder.txt` in the server data directory (default `~/.codex-server`).

1. Install and sign in to Codex Desktop. Extract the entire Windows x64 archive to its own folder. No build tools are required.
2. Double-click `codex-server.exe`. Set a separate web password (8+ characters) on first launch. Existing passwords are preserved.
3. **Desktop sharing (recommended)**. Press Enter to select sharing. At the next prompt, press Enter to remember your choice. Choose `2` to run the web UI without launching Desktop. To choose again next time, answer `n` at the second prompt. Stop the web UI and run `.\codex-server.exe setup` to change modes.
4. Windows x64 automatically uses a local project already trusted by Codex. The dot entry appears once the personal room is ready. If no trusted project exists, open and trust one in Codex, then restart the server.
5. The browser opens at http://127.0.0.1:8790/ . Keep the console open. Press Ctrl+C to stop before upgrading to a fresh folder. Keep your data directory.

Startup binds to localhost only. For phone access, configure an authenticated HTTPS reverse proxy or trusted private network. Never expose an unauthenticated server publicly. See the release notes for availability of the [dot helper (Chinese)](docs/dot-preview.md).

### Build from source

Run these commands from the repository root with Go 1.26+ and Node.js 20+.

```sh
cd frontend && npm ci && npm run build && cd ..
go build -trimpath ./cmd/codex-server
```

---

## Why Codex Server?

Unlike CLI wrappers built on `codex exec`, `codex-server` speaks the native `codex app-server` WebSocket JSON-RPC protocol:

- **Thread history**: Browse threads managed by `codex app-server`, including `.jsonl.zst` compressed and archived sessions.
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

## CLI Reference

| Command | Purpose |
| :--- | :--- |
| `codex-server serve` | Start the HTTP/WebSocket server (`--listen`, `--upstream-ws`, `--spawn-app-server`, `--no-auth`, `--trusted-proxies`, `--data-dir`, `--max-upload-mb`) |
| `codex-server desktop` | Share the backend with Codex Desktop on Windows |
| `codex-server desktop --status` | Check the connection without launching Desktop (Windows, if supported) |
| `codex-server setup` | Choose the startup mode again after stopping the web UI (Windows, if supported) |
| `codex-server doctor` | Inspect Codex binary, Desktop launcher, `app-server /readyz`, and auth state |
| `codex-server passwd` | Set or rotate the PBKDF2-HMAC-SHA256 login password |
| `codex-server sessions revoke` | Revoke all active web sessions (`--data-dir`) |
| `codex-server version` | Print version |

---

## Windows desktop updates

Leave official automatic updates enabled. Run `codex-server doctor --json` to compare a direct local Windows listener with the registered Desktop package. Use a numeric loopback address such as `ws://127.0.0.1:3845`. Desktop launches require a nonempty companion host file. For existing processes the host check applies when the command line explicitly enables `features.code_mode_host=true`. CLI overrides and remote servers are never rotated.

- `runtime.state` is `healthy`, `outdated`, `broken`, `unreachable` or `unknown`. A successful readiness probe alone cannot confirm file health. Version comparisons use numeric components.
- Optional `--check-idle` reads loaded thread status from the local server. Only `idle: true` indicates an idle sample. Null means unchecked or unknown. Parse stdout even on exit 1 (binary unavailable, unreachable, broken or requested idle check failed). Reports contain local paths.
- Opt in with `codex-server serve --rotate-desktop-runtime`. For its own bundled Windows child, the supervisor checks about once a minute, requires a newer package with both files and three idle samples, then checks again before stopping the child. One rotation attempt per target version per supervisor lifetime. Clients may briefly disconnect. Samples cannot lock out a new turn. Leave rotation off if uninterrupted operation is essential.
- With `--spawn-app-server=false`, an already running server or a separate desktop launcher, the external owner handles restarts. Verify process identity, replacement readiness and repeated idle samples before switching. Never terminate by port alone. Unknown activity requires manual review.

## Documentation & Legal

- [Windows deployment and rollback (Chinese)](docs/deploy-local.md)
- [Architecture Overview](docs/ARCHITECTURE.md)
- [Security Policy & Reverse Proxy Guide](SECURITY.md)
- [Disclaimer](DISCLAIMER.md)
- [Apache License 2.0](LICENSE)
