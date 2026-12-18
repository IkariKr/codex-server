# Security Policy

## Threat Model & Recommendations

`codex-server` proxies commands and file operations to your local `codex app-server`, which can read/write files and execute shell commands on the host machine.

### Built-in Controls

| Control | Behavior |
| :--- | :--- |
| **Password storage** | PBKDF2-HMAC-SHA256 (`150,000` iterations, 16-byte random salt) stored in `<data-dir>/auth.json` (`0600`). |
| **Sessions** | `HttpOnly`, `SameSite=Lax` cookie (`__codex_srv_sid`). `Secure` is set automatically over TLS or trusted `X-Forwarded-Proto: https`. |
| **Revocation** | `codex-server sessions revoke [--data-dir DIR]` advances a monotonic barrier (`revoked.json`) and clears `sessions.json`. Running servers sync periodically (within ~2 seconds) and close active WebSockets; in multi-instance setups, treat revocation as near-real-time rather than instantaneous across nodes. |
| **Rate limiting** | 5 failed logins within a 15-minute window lock that client IP for 15 minutes (`429 Too Many Requests`), re-checked after semaphore acquisition with bounded in-memory tracking. |
| **Loopback & CSRF safety** | `--no-auth` refuses non-loopback `--listen` addresses unless `--allow-insecure-no-auth` is explicitly passed; both mutating HTTP `POST` routes and `/api/ws` enforce matching scheme/origin checks, reject `Origin: null` and `Sec-Fetch-Site: cross-site`, and block non-loopback `Host` headers in `--no-auth` loopback mode (DNS rebinding guard). |
| **Proxy header trust** | `X-Real-IP`, `X-Forwarded-For`, and `X-Forwarded-Proto` are honored **only** when the peer IP matches `--trusted-proxies` (defaults to `127.0.0.1/32,::1/128`). |
| **Upload isolation & Markdown** | Uploads are bounded (`--max-upload-mb`, default `64` MiB, HTTP `413` on overflow), MIME-sniffed, written into `<data-dir>/uploads/<random-id>/`, and served with `nosniff`, sandbox CSP, and `attachment` disposition for non-images. Rendered Markdown strips external embedded media tags via DOMPurify. |

### Deployment Guidance

- **Direct LAN / VPN exposure**: Always run `codex-server passwd` first and avoid `--no-auth`. Prefer HTTPS termination (via reverse proxy TLS) in addition to WireGuard/Tailscale — plain HTTP over a VPN does **not** set browser `Secure` cookies or unlock full Service Worker / PWA installation.
- **Behind an external auth proxy (Caddy / Nginx / Authelia / Cloudflare Access)**: Bind `codex-server serve --listen 127.0.0.1:8790 --no-auth` so unauthenticated direct access from the network is impossible.

### Reporting a Vulnerability

Please open a private security advisory on GitHub rather than filing a public issue with exploit details.
