<div align="center">

# Codex Server

面向官方 **`codex app-server`** 的自托管、移动端优先 PWA Web 控制台与伴侣网关——Go 单二进制分发，内嵌 React + TypeScript 前端。

[![release](https://img.shields.io/github/v/release/IkariKr/codex-server?style=flat-square&color=4f7cff)](https://github.com/IkariKr/codex-server/releases/latest)
[![ci](https://img.shields.io/github/actions/workflow/status/IkariKr/codex-server/ci.yml?branch=main&style=flat-square)](https://github.com/IkariKr/codex-server/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)

[English](README.md) · [中文](README.zh-CN.md)

</div>

---

## 核心特性

与基于 `codex exec` 的封装工具不同，`codex-server` 直接使用原生 `codex app-server` WebSocket JSON-RPC 协议：

- **完整读取全量本地会话**：直接由官方 `app-server` 列出与读取历史（含 `.jsonl.zst` 压缩历史与归档会话）。
- **完整交互能力**：支持流式 Markdown / 命令 / Diff / 推理卡片、**命令/文件变更/提问交互式审批弹窗**、运行中插话（`turn/steer`）、中断（`turn/interrupt`）、分支（`thread/fork`）、模型与思考强度切换及 Plan 模式。
- **与 Codex Desktop 同源流转**：通过 `codex-server desktop`（注入 `CODEX_APP_SERVER_WS_URL`）拉起桌面端，即可让 **Codex Desktop、官方远程控制、终端 `codex --remote` 与本 Web UI** 共用**同一个 `app-server` 进程**。
- **移动端优先 PWA**：支持添加主屏幕全屏运行、`100dvh` 安全区布局、中文输入法防回车误发送与附件上传。

```text
手机 / 桌面浏览器 (PWA)
          │  HTTP + WebSocket (/api/ws)
          ▼
    codex-server (Go 单二进制，内置密码认证或回环 --no-auth)
          │  JSON-RPC over WebSocket (ws://127.0.0.1:3845)
          ▼
  codex app-server ◄──── Codex Desktop (CODEX_APP_SERVER_WS_URL)
                     ◄──── codex --remote ws://127.0.0.1:3845
```

---

## 快速开始

### 1. 从源码构建（或直接下载 [GitHub Release](https://github.com/IkariKr/codex-server/releases/latest)）

前置依赖：Go 1.26+、Node.js 20+、本机已安装 Codex CLI 或 Codex Desktop。

```bash
cd frontend && npm ci && npm run build && cd ..
go build -trimpath -o codex-server ./cmd/codex-server
```

### 2. 配置登录密码（局域网 / VPN 直连场景）

```bash
./codex-server passwd
```

### 3. 启动服务

```bash
# 内置密码鉴权 + 自动检测/拉起 codex app-server
./codex-server serve --listen 0.0.0.0:8790

# 仅监听回环口，把鉴权交给前置反向代理（如 Caddy / Nginx）
./codex-server serve --listen 127.0.0.1:8790 --no-auth
```

### 4. （可选）联动 Codex Desktop 共用同一个 `app-server`

```bash
./codex-server desktop --upstream-ws ws://127.0.0.1:3845
```

该命令会先确保共享 `codex app-server` 在 `ws://127.0.0.1:3845` 就绪，再以 `CODEX_APP_SERVER_WS_URL=ws://127.0.0.1:3845` 拉起 Codex Desktop。

---

## 子命令参考

| 命令 | 说明 |
| :--- | :--- |
| `codex-server serve` | 启动 Web UI 与 RPC 复用网关（支持 `--listen`、`--upstream-ws`、`--spawn-app-server`、`--no-auth`、`--trusted-proxies`、`--data-dir`、`--max-upload-mb`） |
| `codex-server desktop` | 确保共享 `app-server` 就绪并启动接入它的 Codex Desktop |
| `codex-server doctor` | 诊断 Codex 可执行文件、桌面端启动器、`app-server /readyz` 与认证状态 |
| `codex-server passwd` | 设置或更新登录密码（PBKDF2-HMAC-SHA256） |
| `codex-server sessions revoke` | 吊销全部已有 Web 会话（支持 `--data-dir`） |
| `codex-server version` | 查看版本号 |

---

## 文档与合规声明

- [架构说明](docs/ARCHITECTURE.md)
- [安全模型与反代指南](SECURITY.md)
- [免责声明](DISCLAIMER.md)
- [Apache License 2.0](LICENSE)
