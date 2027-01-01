# dsh-fleet-switch - Fleet Switch

Connect multiple DeepSeek Harness (DSH) instances and switch between them from one embedded Web UI.

## Features

- Register remote DSH instances (http://host:port), probe online status and latency.
- Right-side Fleet Switch dock with live busy/idle/offline indicators, a **collapse button** (`»`/`«`, 36px rail), and a **hide button** (`隐藏`) that removes the dock completely and leaves only a thin vertical `Fleet Switch` restore tab.
- **Collapsed device buttons**: when collapsed, the 36px rail lists `本机` and each remote device with the first one or two characters of its name (for example `vps` -> `vp`, `小浣熊` -> `小浣`), with the current device highlighted in blue. Click/tap a button to switch directly without expanding. Hovering shows the full name and status. On narrow screens (< 720px, e.g. phones) the dock starts collapsed by default and both the collapsed and expanded dock are rendered as compact floating panels below the top bar (auto height, capped, scrollable), so they never cover the composer or the send button; the expanded panel auto-collapses after selecting a device.
- When a DSH Web UI is running embedded in an iframe (for example inside another Fleet Switch instance), its own Fleet Switch dock is hidden automatically so two docks never stack side by side.
- **Appearance**: dock width (default 176px, slider 150–280px), background color and opacity are configurable in Settings -> Fleet Switch (follows the DSH light/dark theme by default with a translucent blur; optional custom color via color picker and opacity slider).
- **Plugin update**: Settings -> Fleet Switch -> 插件更新 can check GitHub releases (`wbingfu/dsh-fleet-switch`), show whether a newer version exists, and apply it with one click (git pull in a checkout, otherwise release tarball). Optional startup auto-update is available. After applying an update the plugin hot-reloads itself in-process (clears the loader ESM cache, disposes and recreates its loader fiber) and refreshes the client module rev, so no DSH restart is normally required; refresh the page if the UI does not update automatically. A manual `热重载` button is also provided, and if hot reload is unavailable the message falls back to asking for a restart.
- **Upgrading from < v0.4.0**: hot reload needs the running host to be v0.4.0 or newer. If the files were updated on disk while the running host is still v0.3.x, that old host has no `/api/hot-reload` endpoint. Restart `dsh web` once, or disable and re-enable the Fleet Switch bundle in the DSH plugin manager (this loads the new host module from disk). The settings page shows a warning and disables `热重载` in that situation. Update checks now try Node `fetch` first (honoring `NODE_USE_ENV_PROXY` / proxy env) and fall back to direct HTTPS, and display the concrete error reason.
- One-click switch to any remote instance's original DSH Web UI in an iframe, or back to the local UI.
- **Same-origin remote proxy**: the local plugin serves the remote DSH UI under `/dsh-fleet-switch/proxy/<remoteId>/` and forwards HTTP + the `/api/remote.mux` WebSocket to the remote.
  - No plugin install or extra configuration is needed on the remote side for the embedded UI — only the remote origin and its session token.
  - Removes `X-Frame-Options` / CSP `frame-ancestors` barriers and keeps the remote session cookie on the local host, so the iframe is not blocked by cross-site cookie rules.
  - The remote token is exchanged for a session cookie on the host; the browser never receives the remote token or remote cookie.
- **Current-device indicator**: when a remote is active, a slim blue banner at the top of the remote view shows `当前设备：<device name>` and its origin with a `返回本机` button; the selected device in the dock is highlighted in blue and tagged `当前`, and the dock header shows `当前：<name>`.
- Performance: remote login cookies are warmed at plugin start / when a remote is added; opened remote iframes stay mounted (hidden) when switching back to Local, and preload on hover, so switches are instant after the first open; remote status probes are cached for 15s.
- Optional token-gated read-only session browsing across devices (requires the Fleet Switch plugin on the remote).
- Optional token-gated remote restart (requires the Fleet Switch plugin on the remote).
- Optional read-only session gateway (disabled by default; loopback-only bind; requires the shared token).

## Install

From GitHub:

    dsh plugin --profile web add github:wbingfu/dsh-fleet-switch

Then restart dsh web. The plugin appears under Settings -> Fleet Switch and adds the right-side dock.

Local development install from a checkout: run `dsh plugin --profile web add link:/absolute/path/to/dsh-fleet-switch`

## Usage

1. Open Settings -> Fleet Switch.
2. Enter a remote DSH origin (e.g. http://192.168.2.67:3080), remote session token (optional but usually required by DSH) and optional name, then Add & probe.
3. Click a device card in the right dock to open its embedded Web UI; click Local / 本机 to return.
4. Use `»` / `«` to collapse or expand the sidebar, `隐藏` to hide it completely (restore from the vertical `Fleet Switch` tab on the right edge), and `⟳` to refresh the remote iframe. While collapsed, click the short device labels (`本机`, `vp`, ...) to switch devices; hover for the full name and status.
5. The embedded UI defaults to the local same-origin proxy. It can be turned off per browser under Settings -> Fleet Switch if direct iframe embedding is preferred.
6. On the serving side, set a shared token under Local serving so remote Fleet Switch clients can read sessions or trigger restart.
7. Customize the dock under Settings -> Fleet Switch -> 侧栏外观 (background color picker + opacity slider; 跟随主题 resets to the DSH theme color).
8. Check or apply plugin updates under Settings -> Fleet Switch -> 插件更新; enable 自动更新 to auto-check/apply on plugin startup. Updates hot-reload in process (no DSH restart needed); use 热重载 to reload after manual file changes.

## Android app

A lightweight Android WebView client is included in [`android/`](android/README.md): open it and it shows the same DSH web UI as `http://192.168.2.67:3080`, with cookie-persisted login, optional token prefill, file upload, refresh/settings toolbar and narrow-screen default collapsed dock. A signed debug APK is attached to the [v0.4.3 release](https://github.com/wbingfu/dsh-fleet-switch/releases/tag/v0.4.3) (`dsh-fleet-android-0.4.3.apk`); build it yourself with `cd android && ./build-apk.sh`.

## How the proxy works

- `GET /dsh-fleet-switch/proxy/<id>/...` is forwarded to the remote origin with the same path.
- The host logs into the remote with `?token=<remote token>` once, keeps the returned `Set-Cookie` in memory, and attaches it upstream.
- Response headers that block iframing (`X-Frame-Options`, `Content-Security-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Embedder-Policy`) are stripped; `Location` headers are rewritten to stay inside the proxy prefix.
- `GET /dsh-fleet-switch/proxy/<id>/api/remote.mux` (WebSocket upgrade) is proxied with the same remote cookie, so the embedded DSH UI has full RPC functionality.
- Paths inside the remote UI are relative to `<base href="./">`, so assets, plugin bundles and API/WebSocket URLs resolve under the proxy prefix without modifying the remote app.
- Proxy sessions require the local DSH login (the normal local web auth); the proxy prefix is not an anonymous endpoint.

## Security model

- All plugin routes require DSH web login authentication (the same session cookie as the web UI) and are served behind DSH's own webserver authentication.
- Management POST APIs additionally require a same-origin `Origin`/`Host` match. There is no loopback-only restriction, so management works when `dsh web` is bound to a LAN address (e.g. `--host 192.168.1.44`).
- Local read APIs require the DSH login session as well.
- Remote session tokens stay on the host (DSH_HOME/dsh-fleet-switch.json, mode 0600) and are sent as Authorization Bearer or used server-side for the token login; they are never exposed to the browser or placed in query strings except the one-time server-side login to the remote.
- External read endpoints require the configured serveToken; serving is disabled when no token is set.
- Only http/https origins are accepted; TLS verification is on by default (opt-out per remote).
- Session IDs are validated with a strict UUID pattern to prevent path traversal.
- No shell interpolation for restarts; a generated Node relaunch script is used.
- The proxy strips remote cookies from responses and keeps them in host memory; only the local DSH auth cookie is used between the browser and the proxy.

## 中文说明

- 本地装本插件即可：把远程 DSH 的地址和会话令牌填进来，插件通过本地同源代理直接内嵌远程原版界面，**远程不用装插件、不用额外配置**。
- 同源代理会去掉禁止 iframe 的响应头并代为携带远程登录 Cookie，解决 `X-Frame-Options` 与跨站 Cookie 导致的白屏/无法登录问题。
- 侧边栏右上角 `»` 折叠为 36px 窄条，`«` 展开；`隐藏` 可完全隐藏侧栏，只留右侧边缘的 `Fleet Switch` 小标签可点击恢复；`⟳` 刷新远程界面。
- 折叠后窄条会显示 `本机` 和各远程设备名称的前一个字/前两个字（如 `vps` → `vp`、`小浣熊` → `小浣`），当前设备蓝色高亮，点击即可直接切换，鼠标悬停显示完整名称和状态；窄屏（<720px，如手机）默认自动折叠，且折叠/展开面板都改为顶部栏下方的自适应高度悬浮面板（限高可滚动），不会遮住输入框和发送按钮；展开面板选择设备后自动折叠。
- 当 DSH 页面本身被嵌在 iframe 里（如作为远程界面被另一个 Fleet Switch 打开）时，该页面的 Fleet Switch 侧栏会自动隐藏，避免出现两份并排的侧栏。
- 当前设备提示：打开远程界面后顶部会显示一条蓝色提示条（`当前设备：名称 · 地址` + `返回本机`按钮），侧栏中当前设备按钮蓝色高亮并标注「当前」，侧栏标题下也显示「当前：名称」。
- 性能：插件启动/添加远程时预登录远程会话 Cookie；打开过的远程 iframe 在切回本机后保持挂载（隐藏），重新切换秒开；鼠标移到远程按钮时提前加载；远程状态探测结果缓存 15 秒。
- 远程会话读取/重启等增强能力仍需要远程也安装本插件并配置共享令牌。
- 管理接口不再限制只能本机回环访问：DSH 绑定局域网地址（如 --host 192.168.1.44）时，只要浏览器通过 DSH 登录，检查更新/立即更新/添加远程等管理操作都能正常使用；POST 仍要求同源（Origin 与 Host 一致）。
- 侧栏外观可在“设置 → Fleet Switch → 侧栏外观”里调整：展开宽度默认 176px（可在 150–280px 间拖动调节），背景默认跟随 DSH 主题半透明显示（带背景模糊），也可自定义背景颜色和透明度。
- 插件更新：设置页“插件更新”支持检查 GitHub 最新版本、一键更新（git checkout 自动 pull，否则下载 release 包覆盖），并可勾选“自动更新”（启动后自动检查并更新）。更新完成后插件会自动热重载（清 ESM 缓存 + 销毁并重建自身 fiber + 刷新前端 bundle rev），无需重启 DSH；若热重载不可用会提示重启。设置页还有“热重载”按钮可手动触发。
- 从 v0.4.0 之前的宿主升级：热重载接口从 v0.4.0 才有。如果只是磁盘文件升级了而运行中的宿主仍是 v0.3.x，需要先重启一次 dsh web，或在 DSH 插件管理里把 Fleet Switch 关闭再开启一次，让宿主加载新版本；之后更新都能自动热重载。设置页在宿主版本低于 v0.4.0 时会显示黄色提示并禁用“热重载”按钮。
- 检查更新现在优先用 Node 内置 fetch（支持 NODE_USE_ENV_PROXY/代理环境变量），失败再回退直连 HTTPS，并在界面显示具体失败原因（不再只显示 HTTP error）。

## 安卓客户端

仓库内附带轻量 Android WebView 客户端（源码见 [`android/`](android/README.md)）：打开即显示与 `http://192.168.2.67:3080` 相同的 DSH 界面，自动保存登录 Cookie、可预填登录令牌、支持文件上传、顶部有后退/刷新/设置，手机窄屏默认折叠 Fleet Switch 侧栏（v0.4.4 起为右上角悬浮小面板，不遮挡发送按钮）。v0.4.3 的 [GitHub Release](https://github.com/wbingfu/dsh-fleet-switch/releases/tag/v0.4.3) 附有已签名调试 APK（`dsh-fleet-android-0.4.3.apk`），也可在 `android/` 目录执行 `./build-apk.sh` 自行构建。侧栏布局修复随 DSH 插件 v0.4.4 下发，已有 APK 无需重装，刷新页面或重开 App 即可。

## Compatibility

- DSH >=0.4.0-rc.2 <0.5.0-0
- Client: Web platform slots (settings.section, shell.overlay)

## License

MIT