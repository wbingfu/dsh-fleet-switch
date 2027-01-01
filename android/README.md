# DSH 客户端（Android）

一个轻量的 Android WebView 客户端：打开后直接显示 DeepSeek Harness（DSH）的 Web 界面，效果与在手机浏览器打开 `http://192.168.2.67:3080` 相同。

## 功能

- 首次启动填写 DSH 地址（默认 `http://192.168.2.67:3080`）和可选登录令牌；之后直接进入。
- 令牌可在 DSH 启动日志里的 `token=...` 找到，也可以粘贴已登录浏览器地址里的 `?token=xxx`；留空则打开后在 DSH 登录页粘贴令牌。
- 自动保存 Cookie（WebView CookieManager），下次打开免登录；设置里可清除登录状态。
- 顶部工具栏：后退、刷新、设置（更换地址/令牌）。
- 支持文件上传（WebView 文件选择器）、JS 对话框、DOM Storage、WebSocket（DSH 界面本身使用）。
- 手机窄屏下 Fleet Switch 侧栏默认折叠为右上角悬浮小面板，只显示各设备名称的前两个字，点击可切换；展开后选择设备会自动折叠。面板不会遮住输入框和发送按钮（v0.4.4 插件布局）。
- 侧栏布局由 DSH 端插件提供：更新 DSH 的 Fleet Switch 到 v0.4.4 后，在 App 内点刷新或重开 App 即可，无需重装 APK。
- 允许 http 明文访问（局域网 DSH 默认是 http）。

## 安装

从 GitHub Release 下载 `dsh-fleet-android-0.4.3.apk`，在手机上允许安装未知来源应用后打开安装；或使用 `adb install dsh-fleet-android-0.4.3.apk`。

## 使用

1. 确保手机能访问服务器地址（同一局域网，或可访问的公网远程地址；默认 `http://192.168.2.67:3080`）。
2. 首次打开填地址；如需跳过登录页，把 DSH 启动日志中的 token 填到“登录令牌”。
3. 点“打开 DSH”。如果显示 “Connect to this Host” 登录页，粘贴 token 点 Continue；登录成功后 Cookie 会被记住。
4. 右上角“设置”可改地址、改令牌或清除 Cookie。

## 构建

需要 JDK 17 和 Android SDK（platform `android-34`、build-tools `34.0.0`）：

```bash
export ANDROID_HOME=/path/to/android-sdk
cd android
./build-apk.sh
```

输出 `android/dsh-fleet-android-0.4.3.apk`。脚本用 `aapt2`、`javac`、`d8`、`zipalign`、`apksigner` 手动打包，不需要 Gradle。

- 首次构建会在 `android/debug.keystore` 生成调试签名（口令 `android`）；请保留它，后续升级才能覆盖安装。此 APK 为调试签名，仅用于个人安装。
- 源码在 `android/app/src/main`，包名 `com.wbingfu.dshfleet`，minSdk 24 / targetSdk 34。

## 注意

- 使用 `http://` 地址时流量未加密，请只在可信局域网内使用；远程访问建议使用 HTTPS 地址。
- 未实现忽略自签名 HTTPS 证书；证书有效的 HTTPS 地址可直接使用。
- WebView 版本由手机系统和 Chrome 提供，建议保持系统 WebView 较新。
- 登录页与登录逻辑由 DSH 本身提供；App 只是 WebView 壳并保存 Cookie。
