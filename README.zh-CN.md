<div align="center">

# Codex Server

Codex Server 是一个自托管的 Codex 网页客户端。用手机或电脑打开浏览器，就能新建任务、查看代码改动、处理审批。

[![release](https://img.shields.io/badge/GitHub-Releases-4f7cff?style=flat-square)](https://github.com/IkariKr/codex-server/releases)
[![ci](https://img.shields.io/github/actions/workflow/status/IkariKr/codex-server/ci.yml?branch=main&style=flat-square)](https://github.com/IkariKr/codex-server/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)

[English](README.md) · [中文](README.zh-CN.md)

![Codex Server](docs/media/cover-zh.png)

[快速开始](#快速开始) · [下载发布版](https://github.com/IkariKr/codex-server/releases) · [dot 配置](docs/dot-preview.md)

</div>

## 手机和电脑，盯着同一个 Codex

Codex Server 是单个 Go 二进制程序，直接连接官方 `codex app-server`（不是 `codex exec` 套壳），网页可独立使用。在 Windows 上，还能和 Codex Desktop 共用同一个 `app-server`，从任一端打开会话都能接着做。

在手机或电脑浏览器里可以新建任务、查看实时输出和代码改动；碰到需要确认的命令，先看执行内容再批准，运行中也能随时补充要求或叫停。

会话与模型设置 | dot 对话 | 活动进度
:---: | :---: | :---:
<img src="docs/media/tour-zh.gif" width="260" alt="会话与模型设置"> | <img src="docs/media/dot.png" width="260" alt="dot 对话"> | <img src="docs/media/activity.png" width="260" alt="活动进度">

按项目查找历史会话，或从已有会话创建分支。发送前可以切换模型、调整推理强度、查看剩余额度，也可以先用 Plan 模式讨论方案。

[项目列表](docs/media/projects.png) · [编程对话](docs/media/chat.png) · [模型与额度](docs/media/models.png)（截图使用示例数据）

Windows 上的 [dot](docs/dot-preview.md) 支持收发附件、查看活动和接管云端浏览器。手机浏览器还可以将网页添加到主屏幕。

Android 用户也可以[构建和安装 Capacitor 客户端](mobile/README.md)，连接已有的 Codex Server。

---

## 快速开始

1. 确保本机已安装并登录 Codex Desktop 或 Codex CLI，然后从 [GitHub Releases](https://github.com/IkariKr/codex-server/releases) 下载对应系统的压缩包并解压到独立目录。
2. 在 Windows 上双击 `codex-server.exe`，按提示设置网页密码并选择启动模式。macOS 和 Linux 用户请展开下方的命令行步骤。
3. 在运行服务的电脑上打开 [127.0.0.1:8790](http://127.0.0.1:8790/) 登录。要用手机访问，按下方「手机怎么连接？」配置网络。

> 登录网页就能操作电脑上的 Codex，请勿将网页服务或后端端口 `3845` 直接暴露到公网。详见[安全指南](SECURITY.md)。

<details>
<summary>命令行启动（Windows、macOS、Linux）</summary>

在解压目录打开终端。第一条命令用于设置网页密码，已有密码时请直接运行第二条，以免重置密码后其他设备需要重新登录。

```sh
./codex-server passwd
./codex-server serve --listen 127.0.0.1:8790
```

保持终端窗口开启，按 Ctrl+C 停止服务。在 Windows PowerShell 中请将 `./codex-server` 换成 `.\codex-server.exe`。

</details>

<details>
<summary>手机怎么连接？</summary>

手机上的 `127.0.0.1` 指向手机自己。请保持电脑在线，通过以下任一方式访问电脑上的服务。

- 用 HTTPS 反向代理时，保留默认监听地址，让代理把网页和 WebSocket 请求转发到 `127.0.0.1:8790`。为代理启用身份验证后，在手机上打开代理的 HTTPS 网址。
- 用 VPN 时，让手机和电脑加入同一加密私网。假设电脑的 VPN 地址是 `100.64.0.2`，先停止原服务，再运行 `./codex-server serve --listen 100.64.0.2:8790`，然后在手机上打开 `http://100.64.0.2:8790/`。

</details>

<details>
<summary>Windows 手动联动与状态检查</summary>

保持网页服务运行，在解压目录另开一个 PowerShell 窗口。如果 Codex Desktop 已经单独启动，请等当前任务完成后完全退出桌面端，再运行以下命令。

~~~powershell
.\codex-server.exe desktop
~~~

运行 `.\codex-server.exe desktop --status` 查看结果。`linked` 表示已联动，`separate` 表示桌面端正在独立运行，`closed` 表示桌面端尚未启动。

</details>

<details>
<summary>Windows 启动选项与 dot 设置</summary>

双击启动后，按回车联动 Codex Desktop，或输入 `2` 只启动网页。接下来按回车记住选择，输入 `n` 则下次重新询问。

要更改已保存的选择，先停止服务，再运行 `.\codex-server.exe setup`。

Windows x64 版会从 Codex 已信任的项目中选择一个目录来连接 dot。自动连接可能将消息标为已读，关闭方法见 [dot 设置](docs/dot-preview.md)。

</details>

<details>
<summary>Windows 功能对照（CLI 与 Desktop）</summary>

Windows 版 Codex Desktop 自带 `codex.exe`，无需另装 CLI。Codex Server 默认先查找这个程序，再从 `PATH` 查找 CLI。

| 功能 | 仅安装 CLI | 仅安装 Desktop |
| --- | :---: | :---: |
| 普通聊天、历史会话 | ✅ | ✅ |
| 模型选择、推理强度（Effort）、额度 | ✅ | ✅ |
| 文件上传、代码审批 | ✅ | ✅ |
| 桌面实时联动 | ❌ | ✅ |
| dot 聊天 | 有条件支持 | ✅ |
| dot 活动、自动化、云端浏览器 | 有条件支持 | ✅ |

仅使用 CLI 时，dot 需要支持 `tui_dots` 的原生 `codex.exe`。两种环境都需要已登录且支持 dot 的账号和已信任的本地项目。自动启用 dot、查看活动、使用自动化和云端浏览器还需要将 `codex-dot-tasks.exe` 与 `codex-server.exe` 放在同一目录。

</details>

<details>
<summary>从源码构建</summary>

需要 Go 1.26+ 和 Node.js 20+。在仓库根目录运行以下命令。

```sh
cd frontend && npm ci && npm run build && cd ..
go build -trimpath ./cmd/codex-server
```

</details>

---

## 子命令参考

| 命令 | 说明 |
| :--- | :--- |
| `codex-server serve` | 启动网页服务 |
| `codex-server desktop` | 在 Windows 上联动 Codex Desktop |
| `codex-server desktop --status` | 查看桌面联动状态 |
| `codex-server setup` | 在 Windows 上重新选择启动模式 |
| `codex-server doctor` | 检查 Codex、后端连接和登录状态 |
| `codex-server passwd` | 设置或重置网页密码 |
| `codex-server sessions revoke` | 注销所有网页会话 |
| `codex-server version` | 查看版本号 |

---

## Windows 桌面端自动更新

Codex Desktop 会照常自动更新。如果更新后无法连接，请运行 `codex-server doctor`，再按[部署指南](docs/deploy-local.md#windows-runtime)检查后端。

## 文档与许可

- [架构说明](docs/ARCHITECTURE.md)
- [Windows 本机部署与回滚（含 dot）](docs/deploy-local.md)
- [安全模型与反代指南](SECURITY.md)
- [免责声明](DISCLAIMER.md)
- [Apache License 2.0](LICENSE)
