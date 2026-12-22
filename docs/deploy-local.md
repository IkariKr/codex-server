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
