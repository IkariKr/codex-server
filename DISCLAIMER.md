# Disclaimer

Codex Server is an independent, community open-source project. It is **not
affiliated with, endorsed by, or supported by OpenAI**. "OpenAI", "Codex", and
"ChatGPT" are trademarks of OpenAI, L.L.C.

## What this project is

Codex Server is a self-hosted Web UI (PWA) and WebSocket JSON-RPC companion
gateway that connects to the official `codex app-server` running on your own
machine.

## What this project does not do

Codex Server deliberately does **not**:

- redistribute any OpenAI binaries — it uses the Codex CLI or Codex Desktop
  installation already present on your host;
- bypass authentication, licensing, quotas, regional availability, or any other
  access control;
- send your prompts, codebase, or credentials to any third-party service operated
  by this project — all traffic stays between your browser and your own local
  `codex app-server` (how `codex app-server` communicates with your configured
  OpenAI/Codex backend remains governed by Codex and your account settings).

## Your responsibility

- You remain bound by OpenAI's applicable terms of service when using Codex or
  Codex Desktop through this gateway.
- Exposing a coding agent to a network is your responsibility. Read
  [SECURITY.md](SECURITY.md) before binding a non-loopback address or placing
  the server behind a public reverse proxy.

## Warranty

None. See [LICENSE](LICENSE) — the software is provided "as is", without
warranty or condition of any kind.
