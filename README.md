# dsh-fleet-switch - Fleet Switch

Connect multiple DeepSeek Harness (DSH) instances and switch between them from one embedded Web UI.

## Features

- Register remote DSH instances (http://host:port), probe online status and latency.
- Right-side Fleet Switch dock with live busy/idle/offline indicators.
- One-click switch to any remote instance's original DSH Web UI in an iframe, or back to the local UI.
- Optional token-gated read-only session browsing across devices.
- Optional token-gated remote restart.
- Optional read-only session gateway (disabled by default; loopback-only bind; requires the shared token).

## Install

From GitHub:

    dsh plugin --profile web add github:wbingfu/dsh-fleet-switch

Then restart dsh web. The plugin appears under Settings -> Fleet Switch and adds the right-side dock.

Local development install from a checkout: run dsh plugin --profile web add link:/absolute/path/to/dsh-fleet-switch

## Usage

1. Open Settings -> Fleet Switch.
2. Enter a remote DSH origin (e.g. http://192.168.2.67:3080), optional name/token, then Add & probe.
3. Click a device card in the right dock to switch to its embedded Web UI; click Local to return.
4. On the serving side, set a shared token under Local serving so other devices can read sessions or trigger restart.

## Security model

- Management POST APIs require loopback + same-origin.
- Local read APIs accept loopback requests only.
- Remote session tokens stay on the host (DSH_HOME/dsh-fleet-switch.json, mode 0600) and are sent as Authorization Bearer, never exposed to the browser or placed in query strings.
- External read endpoints require the configured serveToken; serving is disabled when no token is set.
- Only http/https origins are accepted; TLS verification is on by default (opt-out per remote).
- Session IDs are validated with a strict UUID pattern to prevent path traversal.
- No shell interpolation for restarts; a generated Node relaunch script is used.

## Compatibility

- DSH >=0.4.0-rc.2 <0.5.0-0
- Client: Web platform slots (settings.section, shell.overlay)

## License

MIT
