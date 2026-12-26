# Codex Server 推广素材

## GitHub

**About**

Self-hosted mobile web UI for Codex. Share live sessions with Codex Desktop on Windows, review diffs, and respond to approvals from your phone.

**Topics**

`codex` · `self-hosted` · `mobile-first` · `pwa` · `developer-tools` · `websocket` · `golang` · `react`

**Social Preview**　[English](media/social-en.png) · [中文](media/social-zh.png)

## Linux.do / V2EX

**我把 Codex Desktop 的会话接到了手机上，出门也能给正在跑的任务补一句**

出门前让 Codex 改一段代码，走到半路才想起来要补一句「先跑测试，别提交」。

我做了 Codex Server。它跑在装有 Codex 的电脑上，手机用浏览器打开就能回到原会话。比如让 Codex 给阅读器加上夜间模式之后，我可以在手机上看它改了哪些文件，再让它补测一下切换主题时阅读进度会不会丢。

关键是桌面联动。在 Windows 上，Codex Desktop 和手机网页可以共用同一个 app-server。电脑正在执行的任务，手机可以直接跟进。v0.1.4 可以手动联动，新版预览包双击启动后，连续两次回车就能选择并记住联动模式。

为了少在小屏幕上来回点，我把项目和置顶会话放进侧栏，把模型、推理强度、Fast 和剩余额度放进同一个面板。下面这段演示用的是虚构的阅读器项目，额度也是示例值。

![手机操作演示](https://raw.githubusercontent.com/IkariKr/codex-server/main/docs/media/tour-zh.gif)

还有一个 Windows 预览功能。用 dot 时可以从活动列表追踪任务，遇到需要手动处理的网页步骤，可以接管云端浏览器，操作完再交还。

主程序支持 Windows、macOS 和 Linux。电脑需要保持在线，手机需要能访问这台电脑。我建议先在本机试用，再通过私有网络或带认证的 HTTPS 反向代理接入。使用 v0.1.4 时需要手动启动，dot 助手也要另外构建。

项目地址 https://github.com/IkariKr/codex-server

如果你也在手机上用 Codex，最想省掉哪一步操作？欢迎在评论里说说，尤其想听听小屏幕上看代码改动的体验。

## Reddit / Show HN

**Show HN: Codex Server – Continue a desktop Codex session from your phone**

What happens when you leave your desk and Codex pauses for approval? I built Codex Server so you can review the request from your phone.

It runs on the computer where you use Codex and talks to the Codex app-server over WebSocket. From a phone browser, you can reopen a thread, inspect a diff, approve a command, or add a follow-up while the task is running.

On Windows, Codex Desktop and the mobile UI can share one running app-server. The v0.1.4 release requires a manual launch command. The new Windows preview offers sharing as the default during setup.

The clip shows a sample reader project. I open the project drawer, adjust reasoning effort, and turn on Fast for the next request. The messages and usage figures are demo data.

The host needs to stay online. For remote access, use a private network or an authenticated HTTPS reverse proxy. The core server runs on Windows, macOS, and Linux. The optional Windows dot preview needs a separate helper on v0.1.4.

https://github.com/IkariKr/codex-server

How do you decide whether a diff is safe to approve on a small screen? I'd love feedback on what you need to see before you tap approve.

## X

Start a task in Codex Desktop on Windows. Check the diff and steer the same running task from your phone.

I built Codex Server, a self-hosted mobile web UI for Codex. Short demo with sample data below.

https://github.com/IkariKr/codex-server

## 即刻 / 微博

出门才想起来忘了跟 Codex 说「先跑测试，别提交」？

我做了个开源工具 Codex Server。在 Windows 上联动 Codex Desktop 后，用手机浏览器打开原会话，就能补一句、看改动、处理审批。电脑保持在线，手机通过私有网络或带认证的 HTTPS 入口访问。

附 10 秒操作演示，项目和额度均为示例。https://github.com/IkariKr/codex-server

## Windows 预览版发布摘要

**在电脑上开始，在手机上继续。** 双击启动时，选择推荐的桌面联动模式即可共享 Codex 后端。已连接会直接复用。若桌面端正在独立运行，程序会提示你等任务完成后再退出重连。可用 `codex-server desktop --status` 检查连接。Windows x64 包内置 dot 助手。默认只允许本机访问，手机接入仍需配置网络。

**Start on desktop, continue on your phone.** Windows setup recommends sharing the backend with Codex Desktop. It reuses an existing connection and leaves separate Desktop sessions running until you can safely restart them. Check the link with `codex-server desktop --status`. The Windows x64 archive includes the dot helper. Phone access requires network setup.

## 发布配图

| 场景 | 中文 | English |
| --- | --- | --- |
| 首页横幅 | [封面](media/cover-zh.png) | [Cover](media/cover-en.png) |
| 操作演示 | [动图](media/tour-zh.gif) | [GIF](media/tour-en.gif) |
| 会话管理 | [项目](media/projects.png) | [Projects](media/en-projects.png) |
| 编程对话 | [对话](media/chat.png) | [Chat](media/en-chat.png) |
| 模型与额度 | [模型](media/models.png) | [Models](media/en-models.png) |
| dot | [聊天](media/dot.png) | [Chat](media/en-dot.png) |
| 活动 | [活动](media/activity.png) | [Activity](media/en-activity.png) |

发帖前确认 main 上的动图链接已可访问。支持视频的平台可直接上传素材包内对应语言的 MP4。Show HN 使用标题和项目链接，正文放在首条评论。Reddit 发帖时去掉标题中的 Show HN。
