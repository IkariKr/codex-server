<div align="center">

# Codex Server

A self-hosted web UI for Codex. Start tasks, review diffs, and handle approvals from your phone or computer.

[![release](https://img.shields.io/badge/GitHub-Releases-4f7cff?style=flat-square)](https://github.com/IkariKr/codex-server/releases)
[![ci](https://img.shields.io/github/actions/workflow/status/IkariKr/codex-server/ci.yml?branch=main&style=flat-square)](https://github.com/IkariKr/codex-server/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)

[English](README.md) · [中文](README.zh-CN.md)

![Codex Server](docs/media/cover-en.png)

[Quick start](#quick-start) · [Download](https://github.com/IkariKr/codex-server/releases) · [Windows dot preview (Chinese)](docs/dot-preview.md)

</div>

## Phone and desktop, one live Codex

Codex Server ships as a single Go binary that speaks directly to the native `codex app-server` protocol rather than wrapping `codex exec`. The web UI works on its own, and on Windows it can share an `app-server` with Codex Desktop so you can pick up the same session in either client.

From a phone or desktop browser, you can start tasks, stream output and diffs, inspect commands before approving them, send follow-ups mid-run, or stop a task.

Sessions and model controls | Chat with dot | Activity updates
:---: | :---: | :---:
<img src="docs/media/tour-en.gif" width="260" alt="Sessions and model controls"> | <img src="docs/media/en-dot.png" width="260" alt="Chat with dot"> | <img src="docs/media/en-activity.png" width="260" alt="Activity updates">

Browse conversations by project or fork a thread to try another approach. Before sending a message, you can check usage, switch models, adjust reasoning effort, or use Plan mode to discuss a change.

[Projects](docs/media/en-projects.png) · [Coding session](docs/media/en-chat.png) · [Models and usage](docs/media/en-models.png) (sample data)

The Windows [dot preview](docs/dot-preview.md) supports attachments, an activity feed, and cloud browser handoff. You can also add the web app to your phone’s home screen.

---

## Quick Start

1. Make sure Codex Desktop or Codex CLI is installed and signed in on the host, then download the archive for your platform from [GitHub Releases](https://github.com/IkariKr/codex-server/releases) and extract it to a new folder.
2. On Windows, double-click `codex-server.exe` and follow the prompts to set a password and choose a startup mode. On macOS or Linux, use the terminal instructions below.
3. Sign in at [127.0.0.1:8790](http://127.0.0.1:8790/) on the host computer. For mobile access, see “Connect your phone” below.

> Anyone signed in can operate Codex on the host. Keep the web server and backend port `3845` off the public internet. See the [security guide](SECURITY.md).

<details>
<summary>Start from a terminal (Windows, macOS, Linux)</summary>

Open a terminal in the extracted folder. If you already have a web password, run only the second command. Resetting the password signs out all devices.

```sh
./codex-server passwd
./codex-server serve --listen 127.0.0.1:8790
```

Leave the terminal open and press Ctrl+C to stop the server. In Windows PowerShell, use `.\codex-server.exe` instead of `./codex-server`.

</details>

<details>
<summary>Connect your phone</summary>

On your phone, `127.0.0.1` refers to the phone itself. Keep the host online and use one of these routes to reach it.

- With an HTTPS reverse proxy, keep the default listener and forward HTTP and WebSocket requests to `127.0.0.1:8790`. Require authentication at the proxy and open its HTTPS URL on your phone.
- With a VPN, connect both devices to the same private network. For example, if the host’s VPN address is `100.64.0.2`, stop the server, restart it with `./codex-server serve --listen 100.64.0.2:8790`, then open `http://100.64.0.2:8790/` on your phone.

</details>

<details>
<summary>Link Codex Desktop manually and check status on Windows</summary>

Leave the web server running and open another PowerShell window in the extracted folder. If Desktop is running separately, let its tasks finish and quit Desktop before running this command.

~~~powershell
.\codex-server.exe desktop
~~~

Run `.\codex-server.exe desktop --status` to check the connection. The result tells you whether Desktop is linked (`linked`), running separately (`separate`), or closed (`closed`).

</details>

<details>
<summary>Windows startup options and dot settings</summary>

At the first prompt, press Enter to link Codex Desktop or type `2` to start the web UI alone. At the second prompt, press Enter to save your choice or type `n` to choose again next time.

To change a saved choice, stop the server and run `.\codex-server.exe setup`.

On Windows x64, the launcher selects a project you already trust in Codex to connect to dot. This can mark messages as read. See [dot settings](docs/dot-preview.md) to disable automatic connections.

</details>

<details>
<summary>Windows feature comparison (CLI and Desktop)</summary>

Codex Desktop for Windows includes `codex.exe`, so a separate CLI installation is unnecessary. By default, Codex Server looks for this executable before checking `PATH`.

| Feature | CLI only | Desktop only |
| --- | :---: | :---: |
| Chat and session history | ✅ | ✅ |
| Model selection, reasoning effort and usage | ✅ | ✅ |
| File uploads and code approvals | ✅ | ✅ |
| Live session sharing with Codex Desktop | ❌ | ✅ |
| dot chat | Conditional | ✅ |
| dot activity, automations and cloud browser | Conditional | ✅ |

With CLI alone, dot requires a native `codex.exe` that supports `tui_dots`. In either setup, dot requires an eligible signed-in account and a trusted local project. Automatic setup, activity, automations and cloud browser access also require `codex-dot-tasks.exe` alongside `codex-server.exe`.

</details>

<details>
<summary>Build from source</summary>

Run these commands from the repository root with Go 1.26+ and Node.js 20+.

```sh
cd frontend && npm ci && npm run build && cd ..
go build -trimpath ./cmd/codex-server
```

</details>

---

## CLI Reference

| Command | Purpose |
| :--- | :--- |
| `codex-server serve` | Start the web server |
| `codex-server desktop` | Link Codex Desktop on Windows |
| `codex-server desktop --status` | Check the Desktop connection |
| `codex-server setup` | Change the Windows startup mode |
| `codex-server doctor` | Check Codex, backend connectivity, and authentication |
| `codex-server passwd` | Set or reset the web password |
| `codex-server sessions revoke` | Sign out all web sessions |
| `codex-server version` | Show the installed version |

---

## Windows desktop updates

Codex Desktop continues to update automatically. If you lose the connection after an update, run `codex-server doctor` and follow the [Windows deployment guide](docs/deploy-local.md#windows-runtime-en).

## Documentation and license

- [Windows deployment and rollback (Chinese)](docs/deploy-local.md)
- [Architecture Overview](docs/ARCHITECTURE.md)
- [Security Policy & Reverse Proxy Guide](SECURITY.md)
- [Disclaimer](DISCLAIMER.md)
- [Apache License 2.0](LICENSE)
