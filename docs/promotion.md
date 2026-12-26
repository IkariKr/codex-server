# Codex Server 推广素材

## 发布前核对

下载统一指向 [GitHub Releases](https://github.com/IkariKr/codex-server/releases)，由用户选择版本和平台。单独分享社交图时请附上对应图注。

- 示例界面 · Windows 桌面联动 · EVA 是演示用的 dot 名称，模型和额度以账号实际显示为准。
- Demo UI · Desktop sharing on Windows · EVA is the demo name for dot. Models and usage vary by account.

## GitHub

**About**

Self-hosted web UI for Codex. Start tasks, review diffs, and handle approvals from a browser on your phone or computer.

**Topics**

`codex` · `self-hosted` · `mobile-first` · `pwa` · `developer-tools` · `websocket` · `golang` · `react`

**Social Preview**　[English](media/social-en.png) · [中文](media/social-zh.png)

## Linux.do / V2EX

**我做了一个自托管的 Codex 网页，手机上也能直接开工**

比如，想给阅读器加个夜间模式，直接打开手机浏览器，选中项目，新建会话，把需求发给 Codex。

Codex Server 跑在自己的电脑上，手机和电脑都能从浏览器发起任务、查看改动、处理审批。任务跑到一半，还可以补一句「切换主题时也测一下阅读进度」。

如果你也用 Windows 上的 Codex Desktop，可以让它和网页共用同一个 app-server。无论在哪边开始，另一边都能接着做。

为了少在小屏幕上来回点，我把项目和置顶会话放进侧栏，把模型、推理强度、Fast 和剩余额度放进同一个面板。下面这段演示用的是虚构的阅读器项目，额度也是示例值。

![手机操作演示](https://raw.githubusercontent.com/IkariKr/codex-server/main/docs/media/tour-zh.gif)

还有一个 Windows 预览功能。用 dot 时可以从活动列表追踪任务，遇到需要手动处理的网页步骤，可以接管云端浏览器，操作完再交还。

主程序支持 Windows、macOS 和 Linux。电脑需要保持在线，手机需要能访问这台电脑。我建议先在本机试用，再通过私有网络或带认证的 HTTPS 反向代理接入。

下载地址 https://github.com/IkariKr/codex-server/releases

如果你也在手机上用 Codex，最想省掉哪一步操作？欢迎在评论里说说，尤其想听听小屏幕上看代码改动的体验。

## Reddit / Show HN

**Show HN: Codex Server – A self-hosted web UI for Codex on phones and computers**

I wanted to start coding tasks from my phone as soon as an idea came to mind, then review the changes on a bigger screen.

Codex Server runs on your own machine. Open a project in your browser, start a new chat or resume an existing one, and review diffs and approval requests as Codex works.

On Windows, Codex Desktop and the mobile UI can share one running app-server. Use the command line or guided startup if available.

The clip shows a sample reader project. I open the project drawer, adjust reasoning effort, and turn on Fast for the next request. The messages and usage figures are demo data.

The host needs to stay online. For remote access, use a private network or an authenticated HTTPS reverse proxy. The core server runs on Windows, macOS, and Linux. Check the release notes for dot helper availability.

https://github.com/IkariKr/codex-server/releases

How do you decide whether a diff is safe to approve on a small screen? I'd love feedback on what you need to see before you tap approve.

## X

Open a project on your phone, start a Codex task, and review the diff from any connected browser.

I built Codex Server, a self-hosted web UI for Codex. Short demo with sample data below.

https://github.com/IkariKr/codex-server/releases

## 即刻 / 微博

在外面想到一个小功能，能直接在手机上让 Codex 开工吗？

我做了 Codex Server，一个自托管的 Codex 网页。手机或电脑浏览器都能新建任务、查看改动、处理审批。Windows 上还能和 Codex Desktop 共享会话。

服务端支持 Windows、macOS 和 Linux。附 10 秒操作演示，项目和额度均为示例。https://github.com/IkariKr/codex-server/releases

## Windows x64 发布摘要（适用于含双击引导和 dot 助手的安装包）

**用手机或电脑浏览器发起和跟进 Codex 任务。** 双击启动时，选择桌面联动模式即可共享 Codex 后端。已连接会直接复用。若桌面端正在独立运行，程序会提示你等任务完成后再退出重连。可用 `codex-server desktop --status` 检查连接。Windows x64 包内置 dot 助手。默认只允许本机访问，手机接入仍需配置网络。

**Start and follow Codex tasks in your browser.** Windows setup recommends sharing the backend with Codex Desktop. It reuses an existing connection and leaves separate Desktop sessions running until you can safely restart them. Check the link with `codex-server desktop --status`. The Windows x64 archive includes the dot helper. Phone access requires network setup.

## 发布配图

| 场景 | 中文 | English |
| --- | --- | --- |
| 首页横幅 | [封面](media/cover-zh.png) | [Cover](media/cover-en.png) |
| 操作演示 | [动图](media/tour-zh.gif) | [GIF](media/tour-en.gif) |
| 视频（素材包根目录） | tour-zh.mp4 | tour-en.mp4 |
| 会话管理 | [项目](media/projects.png) | [Projects](media/en-projects.png) |
| 编程对话 | [对话](media/chat.png) | [Chat](media/en-chat.png) |
| 模型与额度 | [模型](media/models.png) | [Models](media/en-models.png) |
| dot | [聊天](media/dot.png) | [Chat](media/en-dot.png) |
| 活动 | [活动](media/activity.png) | [Activity](media/en-activity.png) |

发帖前确认 main 上的动图链接已可访问。支持视频的平台可直接上传素材包内对应语言的 MP4。Show HN 使用标题和项目链接，正文放在首条评论。Reddit 发帖时去掉标题中的 Show HN。
