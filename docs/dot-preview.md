# Windows dot 预览版

## 启用前须知

- 支持自动检测的 Windows x64 安装包在双击启动时会查找已信任的项目。要提前停用，请在数据目录（默认 ~/.codex-server）创建空的 dot-folder.txt。
- 服务启动后会常驻个人 dot，即使手机未连接，也可能改变官方已读状态。进入 dot 对话会预载在线浏览器视频，消耗流量。
- 助手通过 codex-login 使用本机登录身份。活动和自动化依赖内部协议，升级后可能失效。请只向可信用户开放服务。

主对话通过官方 Codex 终端桥接。消息取自终端显示内容，可能换行或截断，不能用作完整历史导出。头像页独立读取活动，头像颜色只在当前浏览器保存。

## 自动启用

双击启动时优先保留显式环境配置和旧版 `dot-folder.txt`。该文件为空表示曾选择跳过，删除后重启可恢复自动检测。若要停用，在服务数据目录创建空的 `dot-folder.txt` 并重启。

自动检测只读 `CODEX_HOME`（默认 `~/.codex`）下的 `config.toml`，优先选择已信任的当前目录，否则按路径顺序选择可用的可信本地目录。程序不会自动授予信任。没有可用目录时请先在 Codex 中打开并信任一个项目，再重启。个人会话可用后才显示入口，未登录、账号不支持或仍在连接时，普通会话仍可使用。

## 云端浏览器

在 [GitHub Releases](https://github.com/IkariKr/codex-server/releases) 选择版本。若 Windows x64 安装包内含 codex-dot-tasks.exe，请完整解压并双击 codex-server.exe，程序会从 Codex 配置中自动选择已信任的本地项目目录。未附带助手的安装包和自行编译的服务需要单独构建同版本助手。助手使用 Codex 登录组件完成验证。

进入 dot 对话后会通过 WebRTC 预载在线浏览器的只读视频，产生网络流量。环境休眠时，点击右上角「查看浏览器」才会唤醒。点击「获取控制权」并等待确认后可操作网页。双指缩放，放大后单指平移，原始比例下单指滚动。操作完成后点击「交还控制权」。离开 dot 或切到后台会释放视频连接。

## 启动配置

手动使用 serve 时，为服务进程配置两个环境变量。CODEX_DOT_EXE 必须指向支持 tui_dots 的官方 codex.exe，CODEX_DOT_DIR 必须是已信任的工作目录。Windows 应用更新后重新解析路径。保留现有身份认证和反向代理保护，确保代理转发 /ws/dot 和 /api/dot/，不要将无认证实例暴露到网络。

先启动并登录 ChatGPT 桌面端，在解压目录打开 PowerShell。按提示输入 Codex 已信任的项目绝对路径。以下命令用于首次测试，使用独立的测试端口和数据目录，保留内置密码认证。首次启动需按程序提示完成密码配置。

~~~powershell
$env:CODEX_DOT_EXE = Join-Path (Split-Path (Get-Process ChatGPT | Select-Object -First 1).Path) 'resources/codex.exe'
$env:CODEX_DOT_DIR = Read-Host 'Trusted project path'
$preview = (Resolve-Path .\codex-server.exe).Path
$data = "$env:LOCALAPPDATA\codex-server-dot-test"
& $preview passwd --data-dir $data
& $preview serve --listen 127.0.0.1:8791 --data-dir $data --upstream-ws ws://127.0.0.1:3845
~~~

通过本机浏览器打开 http://127.0.0.1:8791 。配置好 dot 后，服务启动时会打开官方终端中的主 dot 并常驻，即使没有手机连接也会持续接收消息。这可能改变官方已读状态。最近一屏仅保存在进程内存中，服务重启后重新预载。已登录页面自动订阅，关闭面板仍可在入口看到新消息提示。多个设备可同时查看实时消息，翻历史时仅操作设备收到历史画面，其他设备等待返回实时对话。断线自动退避重连，未确认发送的消息不会自动重发。手机浏览器暂停或关闭时不提供系统推送。CLI 处于开发阶段，提示文字变更可能导致连接失败。

## 开发与验证

### 回归

在仓库根目录设置上述两个变量后，设置 DOT_TEST=1 并运行 go test ./internal/server -run TestDotLive -count=1 -timeout 90s。此操作打开真实对话，可能改变已读状态。默认不发送消息。仅在需要主动发送中文测试消息时额外设置 DOT_SEND_TEST=1。

### 原生自动化列表

头像页按需请求 GET /api/dot/automations。Go 仅运行同目录的 codex-dot-tasks.exe，使用官方 codex-login 默认本机登录存储及 HTTP 客户端。只支持个人主 dot。重新核对房间与归属后分页读取自动化，仅传回名称和计划摘要。401/403 不重试，不读取备用凭据。无 helper 时聊天仍可用，列表显示加载失败。此接口依赖 Codex 内部协议，升级后需重新验证。

在短路径准备可信的 openai/codex 干净检出，固定到 6d5485746bb95778e985fd7045971805cf0fa73e，使用 Rust 1.99.1、MSVC 和 PowerShell 7。运行以下命令，构建目录 dot-helper 位于外部检出内，请使用专用检出。将生成的 dot-helper/target/debug/codex-dot-tasks.exe 与服务程序一同安装。

    ./native/dot/build.ps1 -Source C:/src/codex

与官方 TUI 一致，已结束的云端计划不显示。自动化列表、消息任务标签和完整活动记录是不同数据源，空列表不代表没有活动。


### 桌面活动列表

头像页打开后独立请求 GET /api/dot/activity，使用与自动化查询相同的本机身份、主 dot 及房间归属校验。查询程序通过 activity 参数读取 activity/topics，每页 25 条，按 next_cursor 翻页并按 ID 去重。仅投影标题、状态、图标、日期、摘要及标识，另提取附件文件名用于文件页，附件内容和报告正文不会转发。前端按设备时区分组，点击进入独立详情页。该列表只读，不会改变任务状态。

当前每次最多读取 25 页，整体超时 35 秒。超限或读取失败会提示错误，避免将部分数据误报为完整列表。活动与自动化使用不同的并发锁，可独立刷新。

### 活动详情与追问

详情通过 GET /api/dot/activity/detail 校验个人 dot 和活动归属，读取摘要及进度，最多 25 页，每页 25 条。长时间线可展开中间步骤。

详情页追问调用 POST /api/dot/activity/reply。发送前校验房间、成员和活动，提交原文和活动 ID，核对请求、发送者和活动 ID 后返回主对话。若结果不确定，先检查主对话再决定是否重发。追问可能触发真实任务。

GET /api/dot/activity/references 默认查询最近 25 条房间消息中的活动引用和附件，历史模式最多回溯 5 页。双方消息均可跳回详情。更早的记录或终端截断的消息可能没有链接。已读标记依赖终端回执。

头像页默认打开活动，可切换自动化任务、文件和自定义。文件页列出已读取活动中的附件文件名，点击进入来源活动。自定义仅提供当前浏览器的角色名称、头像和重置选项。

### dot 聊天附件

输入框的回形针可多选，桌面端也支持粘贴文件。单次最多 4 个非空文件，合计 10 MiB，受服务端上传配置及上游格式限制。附件经同源 POST /api/dot/attachments 转发至当前个人房间，上传后一次发送。若无法确认送达，先核对对话再重试。

消息按角色、时间、正文及有序附件名匹配。无法唯一匹配时保留终端原文。GET /api/dot/attachments 复核文件属于当前房间近期消息，单文件最多 10 MiB。图片进入可视区域才加载，可放大和下载。文本预览最多 2 MiB，PDF 显示取决于设备浏览器，其他类型可下载。
