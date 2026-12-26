# Windows 本机部署与回滚

此流程面向已有的单机部署。使用 PowerShell 7.3 以上，在仓库根目录运行。默认 Check 只读。Build 和 Deploy 分离，切换前确认发布目录，避免误装临时包。脚本不请求提权，不修改系统启动项。

## 适用环境

- 安装目录为 %LOCALAPPDATA%/Programs/codex-server。仓库父目录是工作目录，同级的 codex-server-data 是现有数据目录。
- 仅管理 127.0.0.1:8790 上运行的 codex-server.exe。沿用 --no-auth 回环部署，外部认证由已有反代负责。禁止将这套配置直接暴露在公网。不同参数、其他进程占用回环端口、通配监听均拒绝切换。
- 上游固定 ws://127.0.0.1:3845。不会重启上游、Caddy 或 ChatGPT。先打开 ChatGPT 桌面版。启动服务时从当前进程定位 resources/codex.exe，设置 CODEX_DOT_EXE 和 CODEX_DOT_DIR，继承调用者登录环境。请用原 Windows 账号和原 CODEX_HOME 执行。
- 构建需要 Go、Node/npm、Edge、Rust 1.99.1、MSVC。使用可信的 OpenAI Codex 专用检出，固定版本见 [dot 构建说明](dot-preview.md)。传入 -Source 或设置 CODEX_SOURCE。构建会重新安装前端依赖，并在该检出下写入 dot-helper。不要与开发服务器共用正在改动的依赖目录。

## 常规发布

1. 检查现有服务并运行隔离回滚演练。

       ./scripts/deploy-local.ps1 Check
       pwsh -NoProfile -File ./scripts/test-deploy-local.ps1

2. 构建。先执行前端单测、移动端 Playwright 和生产构建，再执行 Rust 测试与构建、Go 测试及嵌入前端的 Go 构建。关闭真实账号测试变量。任一步失败都不会切换运行版本。

       ./scripts/deploy-local.ps1 Build -Source C:/src/codex

3. 将下方目录替换成 Build 输出的 Release 目录。仅使用本机可信构建。SHA-256 用于发现损坏，不能验证发布者身份。

       $pkg = './dist/release-YYYYMMDD-HHMMSS-fff'
       ./scripts/deploy-local.ps1 Check -Package $pkg
       ./scripts/deploy-local.ps1 Deploy -Package $pkg
       ./scripts/deploy-local.ps1 Check

本机是开发机，普通客户端在线时可直接部署，无需先关闭网页。服务重启时客户端会短暂断线。存在待审批事项或 dot 正在使用时仍需等待空闲。若执行环境拒绝部署，保留发布目录，在允许管理本机服务的终端执行同一条 Deploy 命令。无需重新构建。启动检查核对进程、HTTP 健康、上游连接和 dot 配置，不主动访问账号或发送消息。手机刷新后另行验收会话和 dot。

## 恢复

部署输出 Backup 目录。自动回滚覆盖文件替换异常、进程启动失败及健康检查失败。旧版缺少查询程序时会移走新增程序。回滚不会改写聊天数据或凭据。若检测到其他程序抢占端口，脚本会停止并保留备份。

服务运行时，可指定已有备份执行手动回滚。回滚前也会备份当前文件。

    ./scripts/deploy-local.ps1 Rollback -Package "$env:LOCALAPPDATA/Programs/codex-server/deployments/backup-YYYYMMDD-HHMMSS-fff"

如果进程已停止且安装目录文件完整，可执行 ./scripts/deploy-local.ps1 Start。断电或脚本被强制终止时，先核对备份清单与文件哈希，确认没有其他进程占用再恢复成对文件。外部看门狗及原开机脚本不在此流程的修改范围内。

<a id="windows-runtime"></a>

## Codex Desktop 更新后如何检查后端

保留 Codex Desktop 的自动更新。更新后，正在运行的后端可能仍是旧版本。先用 `codex-server doctor --json` 对比监听进程和本机注册的 Desktop 安装包。检查本机进程时，请使用 `ws://127.0.0.1:3845` 这样的回环 IP 地址直连。报告包含本地路径，对外分享前请脱敏。

### 判断是否需要重启

`runtime.state` 会返回 `healthy`、`outdated`、`broken`、`unreachable` 或 `unknown`。版本号按数字分段比较。即使后端能响应就绪探测，旧安装目录里的文件也可能已被清理。启动内置程序前会检查配套的宿主文件。对于已运行的进程，只有命令行明确启用 `features.code_mode_host=true` 时才会检查这个依赖。

运行 `codex-server doctor --json --check-idle` 可查看本机已加载会话的状态。`idle: true` 只表示采样时空闲，`null` 表示未检查或无法判断。找不到程序、后端不可达、运行环境损坏或空闲检测失败时，命令返回退出码 1，诊断信息仍可从标准输出读取。

### 切换后端版本

运行 `codex-server serve --rotate-desktop-runtime` 可让服务在空闲时切换到新版。此选项默认关闭，只管理服务自己启动的 Windows Desktop 内置子进程。服务约每分钟检查一次，确认新版两个程序文件可用且连续三次采样空闲后，在停止旧进程前再检查一次。每个管理进程对同一目标版本只尝试一次。

切换时客户端可能短暂断线，最后一次采样后仍可能有新任务进入。需要保持连接时，请在维护窗口手动重启。

使用 `--spawn-app-server=false`、复用现有后端或单独运行桌面启动器时，由启动后端的一方负责重启。先核对进程归属、新版文件和多次空闲采样，无法确认任务状态时请人工检查。不要仅凭端口号结束进程。远程服务和自定义 CLI 不会自动切换。

<a id="windows-runtime-en"></a>

## Windows runtime updates

Leave official automatic updates enabled. Run `codex-server doctor --json` to compare a direct local Windows listener with the registered Desktop package. Use a numeric loopback address such as `ws://127.0.0.1:3845`. Desktop launches require a nonempty companion host file. For existing processes the host check applies when the command line explicitly enables `features.code_mode_host=true`. CLI overrides and remote servers are never rotated.

- `runtime.state` is `healthy`, `outdated`, `broken`, `unreachable` or `unknown`. A successful readiness probe alone cannot confirm file health. Version comparisons use numeric components.
- Optional `--check-idle` reads loaded thread status from the local server. Only `idle: true` indicates an idle sample. Null means unchecked or unknown. Parse stdout even on exit 1 (binary unavailable, unreachable, broken or requested idle check failed). Reports contain local paths.
- Opt in with `codex-server serve --rotate-desktop-runtime`. For its own bundled Windows child, the supervisor checks about once a minute, requires a newer package with both files and three idle samples, then checks again before stopping the child. One rotation attempt per target version per supervisor lifetime. Clients may briefly disconnect. Samples cannot lock out a new turn. Leave rotation off if uninterrupted operation is essential.
- With `--spawn-app-server=false`, an already running server or a separate desktop launcher, the external owner handles restarts. Verify process identity, replacement readiness and repeated idle samples before switching. Never terminate by port alone. Unknown activity requires manual review.
