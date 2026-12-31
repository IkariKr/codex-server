# Codex Server Android

安装 APK 后输入手机能访问的服务器根地址，例如 `https://codex.example.com`。登录使用服务器自己的页面。不要在地址中填写账号、密钥、路径或查询参数。手机上的 localhost 指向手机自身。

局域网可填写 `http://192.168.1.10:8790`。HTTP 仅接受私有 IPv4 和 100.64.0.0/10 地址，流量未加密，只适合可信网络。建议使用具有有效证书的 HTTPS 地址。仅监听电脑回环地址的服务无法从手机直连。

再次启动会尝试打开上次的地址。按系统返回键先返回网页历史，回到根页面后再次返回可更换服务器。切换地址会保留各站点的浏览器数据，需要退出账号时请在该站点注销。

## 结构

- Capacitor 8 加载本地 www 连接页。ServerPlugin 校验地址并启动非导出的 SessionActivity。
- SessionActivity 使用独立 WebView 加载服务器现有 React 前端，复用同源 Cookie、WebSocket、上传和 API。远程页面无 Capacitor 桥。服务器须保持在线，更新网页无需重装客户端。
- 附件选择通过系统文档选择器完成。尚未接入系统分享目标、原生通知和生物识别。浏览器跳转式第三方登录可能受限。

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
