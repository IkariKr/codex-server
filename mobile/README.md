# Codex Server Android

安装 APK 后输入手机能访问的服务器根地址，例如 `https://codex.example.com`。登录使用服务器自己的页面。不要在地址中填写账号、密钥、路径或查询参数。手机上的 localhost 指向手机自身。

局域网可填写 `http://192.168.1.10:8790`。HTTP 仅接受私有 IPv4 和 100.64.0.0/10 地址，流量未加密，只适合可信网络。建议使用具有有效证书的 HTTPS 地址。仅监听电脑回环地址的服务无法从手机直连。

启动时已配置地址则直接进入会话。系统返回键先返回网页历史，在首页返回会切到后台。通过设置 → 通知 → Android 通知、应用锁与更新 → 服务器地址修改连接，取消或确认原地址会保留原会话输入。切换地址会保留各站点的浏览器数据，需要退出账号时请在该站点注销。

## 结构

- Capacitor 8 加载本地 www 连接页。ServerPlugin 校验地址并启动非导出的 SessionActivity。
- SessionActivity 使用独立 WebView 加载服务器现有 React 前端，复用同源 Cookie、WebSocket、上传和 API。远程页面无 Capacitor 桥。服务器须保持在线，更新网页无需重装客户端。
- 附件选择通过系统文档选择器完成。分享及设备操作通过仅限指定来源和顶层窗口的消息端口交互。浏览器跳转式第三方登录可能受限。

## 本地构建

准备 Node.js 22+、JDK 21、Android SDK Platform 36 和 Build Tools 35.0.0。配置 JAVA_HOME 与 ANDROID_HOME。在 mobile 目录执行以下命令。

```powershell
npm ci
npm run sync
Set-Location android
./gradlew.bat :app:testDebugUnitTest :app:assembleDebug
```

测试包位于 `android/app/build/outputs/apk/debug/app-debug.apk`。正式发布时在 Android Studio 使用自己的发布密钥签名。签名不同的安装包不能直接覆盖安装。

连接页测试在 mobile 目录运行 `node --test launcher.test.js`，默认使用 Edge，可通过 PW_CHANNEL 指定其他已安装的 Chromium 通道。该测试模拟原生桥。真机验收还需检查登录、重启恢复、键盘遮挡、文件多选、断线重试和返回键。

## Android 0.1.8

连接失败时的「设置」或新版服务器的通知设置可以打开原生设置。需要更新服务端才能使用事件接口、通知跳转及系统分享。请使用新版 Android System WebView。

- 首次连接可选择实时通知、普通通知或暂不开启。授权后默认接收完成、失败、审批和 EVA 消息。切换服务器后需重新开启。普通模式前台每 8 秒检查，两种模式均由 WorkManager 按 15 分钟周期补查，系统省电策略可能延迟。服务端只在内存保留最近 128 条事件，重启清空，无云推送。
- Android 设置 → 后台运行可切换实时通知，查看同步时间、授权和省电设置。实时模式使用带常驻通知的 dataSync 前台服务，按游标长轮询，旧服务器回退到 8 秒轮询。离线后退避重试，认证失效需重新登录。Android 15 及以上后台同步有时间限制，超时后转为定期检查，重新进入应用可恢复。不会自动申请电池豁免、定位或自启动。
- 在其他应用选择分享至 Codex Server，确认后加入当前会话草稿。最多 16 个文件、合计 64 MiB，附件会上传至连接的服务器。预览文件的更多菜单可分享，下载使用系统保存对话框。
- 应用锁默认关闭，启用时验证身份，切到后台再返回需要重新解锁。Android 11 及以上允许使用系统锁屏凭据。应用锁不替代服务器登录。
- 启动时默认每 12 小时最多检查一次 GitHub 稳定版，也可手动检查。只接受更高 versionCode、同包名、同签名、大小及 SHA-256 匹配的 APK。安装需要系统授权与用户确认。

发布前递增 android/app/build.gradle 的 versionCode。手动触发 .github/workflows/android.yml 将 codex-server-android-<versionCode>.apk 附加到已有稳定版。android-release 环境需配置 ANDROID_KEYSTORE_BASE64、ANDROID_STORE_PASSWORD、ANDROID_KEY_ALIAS、ANDROID_KEY_PASSWORD。不要将本机调试密钥用于公开发布。正式签名与本机测试签名不同，首次切换需要卸载旧包，会清空本地数据。

### 设备列表

点击侧栏底部主机名，可切换已连接的服务器或打开「新增设备」。连接失败时也可点「切换设备」。Android 在本机按服务器地址保存设备名，升级前未保存的历史地址需要重新连接。删除仅移除列表记录，不会注销或删除会话。切换地址会重建会话窗口，沿用原有通知策略，需要在新服务器确认通知设置。浏览器按站点保存手动添加的地址，在新标签页打开。
