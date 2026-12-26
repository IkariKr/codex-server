<div align="center">

# Codex Server

**在 Codex Desktop 开始，在手机上继续。** 通过自托管的网页查看实时进度、检查代码改动，随时给正在执行的任务补充指令。

[![release](https://img.shields.io/badge/GitHub-Releases-4f7cff?style=flat-square)](https://github.com/IkariKr/codex-server/releases)
[![ci](https://img.shields.io/github/actions/workflow/status/IkariKr/codex-server/ci.yml?branch=main&style=flat-square)](https://github.com/IkariKr/codex-server/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)

[English](README.md) · [中文](README.zh-CN.md)

![Codex Server](docs/media/cover-zh.png)

[快速开始](#快速开始) · [下载发布版](https://github.com/IkariKr/codex-server/releases) · [dot 配置](docs/dot-preview.md)

</div>

## 桌面和手机，共用同一个会话

在电脑上让 Codex 给阅读器加夜间模式。出门后，打开手机上的原会话，看看改了哪些文件，再补一句「切换主题时也测一下阅读进度」。

**Windows 推荐桌面联动**。Codex Desktop 和手机端通过同一个 `app-server` 跟进正在执行的任务。支持双击引导的安装包可在启动时选择联动，也可手动联动。手机访问还需配置网络。

会话与模型设置 | dot 对话 | 活动进度
:---: | :---: | :---:
<img src="docs/media/tour-zh.gif" width="260" alt="会话与模型设置"> | <img src="docs/media/dot.png" width="260" alt="dot 对话"> | <img src="docs/media/activity.png" width="260" alt="活动进度">

在项目列表里找到原会话，打开模型面板查看额度，再调整下一轮的推理强度。Windows 的 dot 预览还支持查看活动、发送附件和接管云端浏览器。

[项目列表](docs/media/projects.png) · [编程对话](docs/media/chat.png) · [模型与额度](docs/media/models.png)

_画面使用虚构的项目、对话和额度。模型与功能以实际账号支持为准。_

---

## 快速开始

### 下载与命令行启动

安装并登录 Codex CLI 或 Codex Desktop。从 [GitHub Releases](https://github.com/IkariKr/codex-server/releases) 选择所需版本，下载与系统和处理器对应的压缩包，完整解压。常见 Windows 电脑选 `windows_amd64.zip`，Apple 芯片 Mac 选 `darwin_arm64.tar.gz`。使用预编译包无需安装 Go、Node.js 或 Rust。

在解压目录打开终端。首次启动时先用第一条命令设置独立的网页密码。已有密码请跳过该命令，重设会注销已有会话。

```sh
./codex-server passwd
./codex-server serve --listen 127.0.0.1:8790
```

保持终端开启，在电脑浏览器打开 [本机工作台](http://127.0.0.1:8790/) 并登录。Windows PowerShell 可以将命令中的 `./codex-server` 换成 `.\codex-server.exe`。

### 手机接入

手机上的 `127.0.0.1` 指向手机本身。电脑需保持在线。可以选择以下一种方式。

- **HTTPS 反向代理**。保留上面的本机监听，配置带认证、支持 WebSocket 的反向代理，转发到 `127.0.0.1:8790`。手机打开代理的 HTTPS 网址。
- **加密私有网络**。两台设备都加入同一 VPN，停止上面的服务，再用 `./codex-server serve --listen <电脑的VPN地址>:8790` 启动，替换整个占位符。手机访问 `http://<电脑的VPN地址>:8790/`，使用网页密码登录。

访问者能操作电脑上的 Codex。请勿将服务或后端端口 `3845` 直接暴露到公网。详见[安全指南](SECURITY.md)。

### Windows 推荐联动 Codex Desktop

保持 Web 服务运行。若 Codex Desktop 正在独立运行，等任务完成后完全退出桌面端。在解压目录另开一个 PowerShell 窗口，运行以下命令。

~~~powershell
.\codex-server.exe desktop
~~~

若支持状态查询，可用 `.\codex-server.exe desktop --status` 检查联动状态。 `linked` 表示桌面端已连接指定的本机后端，`separate` 表示已运行但未连接该端口，`closed` 表示未检测到桌面进程。默认地址为 `ws://127.0.0.1:3845`。联动模式会保留共享后端，停止 Web 不会主动结束桌面任务。独立模式仍可复用已在该地址运行的后端。

### Windows x64 双击引导

> 请先查看发布说明，确认安装包支持双击引导。启用 dot 后，程序会尝试连接个人 dot，可能改变消息已读状态。若希望关闭，请先查看 [dot 设置](docs/dot-preview.md)。

1. 安装并登录 Codex Desktop。将 Windows x64 压缩包完整解压到独立文件夹。无需 Go、Node.js 或 Rust。
2. 双击 `codex-server.exe`，首次设置独立的网页密码（至少 8 位）。已有密码会保留。
3. **桌面联动（推荐）**。回车选联动，再回车记住选择。输入 `2` 可独立启动 Web，不拉起桌面端。选择不记住（`n`）时下次会再询问。停止 Web 后运行 `.\codex-server.exe setup` 可重新选择。
4. Windows x64 会自动复用 Codex 已信任的本地项目目录。个人会话就绪后才显示 dot，无需拖入文件夹。没有可信目录时，先在 Codex 中打开并信任一个项目，再重启服务。
5. 浏览器自动打开 http://127.0.0.1:8790/ 。保持窗口开启，按 Ctrl+C 停止。升级时先停止旧版，再解压新版到新目录，保留原数据目录。

默认仅本机可访问。手机访问需额外配置带认证的 HTTPS 反向代理或受信任的私有网络。不要将无认证服务暴露到公网。是否内置 dot 助手请查看发布说明。详情见 [dot 说明](docs/dot-preview.md)。

### 从源码构建

需要 Go 1.26+ 和 Node.js 20+。在仓库根目录运行以下命令。

```sh
cd frontend && npm ci && npm run build && cd ..
go build -trimpath ./cmd/codex-server
```

---

## 核心特性

与基于 `codex exec` 的封装工具不同，`codex-server` 直接使用原生 `codex app-server` WebSocket JSON-RPC 协议：

- **浏览本地会话**：直接由官方 `app-server` 列出与读取历史（含 `.jsonl.zst` 压缩历史与归档会话）。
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

## 子命令参考

| 命令 | 说明 |
| :--- | :--- |
| `codex-server serve` | 启动 Web UI 与 RPC 复用网关（支持 `--listen`、`--upstream-ws`、`--spawn-app-server`、`--no-auth`、`--trusted-proxies`、`--data-dir`、`--max-upload-mb`） |
| `codex-server desktop` | Windows 联动桌面端，复用已有连接或启动桌面端 |
| `codex-server desktop --status` | 只读检查联动状态（Windows，视安装包而定） |
| `codex-server setup` | 停止 Web 服务后重新选择启动模式（Windows，视安装包而定） |
| `codex-server doctor` | 诊断 Codex 可执行文件、桌面端启动器、`app-server /readyz` 与认证状态 |
| `codex-server passwd` | 设置或更新登录密码（PBKDF2-HMAC-SHA256） |
| `codex-server sessions revoke` | 吊销全部已有 Web 会话（支持 `--data-dir`） |
| `codex-server version` | 查看版本号 |

---

## Windows 桌面端自动更新

保留官方自动更新。使用 `codex-server doctor --json` 对比本机监听进程和已注册的桌面安装包。请使用 `ws://127.0.0.1:3845` 这样的回环 IP 直连地址。启动内置程序前会检查宿主文件。已运行的进程仅在命令行明确启用 `features.code_mode_host=true` 时检查该依赖。

- `runtime.state` 可为 `healthy`、`outdated`、`broken`、`unreachable` 或 `unknown`。版本按数字分段比较。就绪探测成功仍可能缺少文件。
- 可加 `--check-idle` 读取本机已加载线程状态。仅 `idle: true` 表示本次采样空闲。未检查或无法确认时为 null。找不到程序、上游不可达、运行环境损坏或请求的空闲检测失败时退出码为 1，仍可解析标准输出。报告包含本地路径。
- `codex-server serve --rotate-desktop-runtime` 可选开启托管更新。仅管理自己启动的 Windows 桌面内置子进程。约每分钟检查一次，确认新版两个程序文件均可用，连续三次空闲并在切换前复测。每个管理进程对同一目标版本仅尝试切换一次。客户端可能短暂断线。采样不能锁定新任务入口，要求完全不中断时请保持默认关闭。
- 如果设置 `--spawn-app-server=false`、复用已有服务或单独运行 desktop 启动器，请由外部管理者负责重启。需核验进程归属、替代版本和多次空闲采样。避免仅凭端口终止进程，任务状态未知时保留人工检查。远程服务和自定义 CLI 不自动切换。

## 文档与合规声明

- [架构说明](docs/ARCHITECTURE.md)
- [Windows 本机部署与回滚（含 dot）](docs/deploy-local.md)
- [安全模型与反代指南](SECURITY.md)
- [免责声明](DISCLAIMER.md)
- [Apache License 2.0](LICENSE)
