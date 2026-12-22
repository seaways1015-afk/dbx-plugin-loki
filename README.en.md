# Loki

English | [简体中文](README.md)

Loki is a plugin for [DBX](https://github.com/t8y2/dbx), the open-source database workbench. It lets you query, browse and live-tail [Grafana Loki](https://grafana.com/oss/loki/) logs with LogQL inside DBX, without running Grafana. Addresses [t8y2/dbx#13126](https://github.com/t8y2/dbx/issues/13126).

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

## Follow a request from an error log

Select `orders` and expand the inventory reservation timeout. Inspect [nearby entries in the same stream](docs/screenshots/context.png), then select the [trace ID](docs/screenshots/trace.png) to see events from the gateway, orders, inventory and billing services in time order. This example uses synthetic order data.

![Expanded order service error with context and related log actions](docs/screenshots/entry.png)

## Features

**Connection**

- HTTP or HTTPS, with a path prefix for Loki behind a reverse proxy (e.g. `/loki-gateway`).
- Multi-tenant Loki through `X-Scope-OrgID`.
- No auth, basic auth or a bearer token; optional TLS certificate skip for HTTPS.
- DBX SSH and proxy tunnels. When a tunnel is configured but the host gives no endpoint, the connection fails instead of bypassing the tunnel.

**Browse and query**

- In Services, search and click a service to run a fresh query over the current time range. The browser prefers `service_name` and recognizes labels such as `app`, `service` and `job`. Use the dropdown to choose a different label. You get a prompt before a service query replaces an unsent draft.
- Select a label value to include it in LogQL, or hover to exclude it. Toggle Labels to hide the pane or drag its edge to resize. At 980px and below the pane opens as a drawer.
- LogQL editor with highlighting and completion for label names, label values, functions and parsers; run with `Shift+Enter` or `Ctrl/Cmd+Enter`.
- Summary shows the severity and message for JSON and logfmt. Plain text and unrecognized formats retain their original text. Switch to Raw for complete lines with highlighted matches.
- Expand a row to format JSON, find and copy fields, or copy the original log line. Filtering by a field affects loaded rows only. The plus and minus buttons beside a label update LogQL and rerun the query.
- Name and save queries in History. Open Display to toggle wrapping, labels and UTC.

**Investigating a log entry**

- Right-click an entry or expand it and select View context. The dialog fetches up to 50 lines in each direction from the original stream. It places them in chronological order and highlights the original line when uniquely identifiable.
- Expand an entry with a `trace_id`, `traceId`, `request_id` or `requestId` and select Related logs for that ID. The search stays within the same connection and tenant and retains scope labels such as environment, cluster and namespace. It checks up to 150 candidates per direction for an exact match on both ID type and value across services.
- Both views default to five minutes on either side of the entry. You can switch to one or 15 minutes. Going back preserves the original query, filters and scroll position. Live tail keeps collecting while scrolling is paused.
- Services must propagate a common ID. Body searches recognize top-level JSON and logfmt fields and plain-text key-value pairs. IDs found only in labels or structured metadata use label filters. Mixed storage formats, result limits and older servers without label categories can cause missed entries.

**Log volume and live tail**

- The collapsible log volume chart shows counts and peaks. Select a bar to zoom in and use Zoom out to restore the preceding time window.
- Live tail polls every two seconds with a ten-second overlap and deduplication. It retains up to 5,000 lines. Scroll away, expand a line, or pause scrolling to freeze the view while new lines arrive. Jump to latest resumes following. Stop ends polling.

**Metric queries**

- `rate`, `count_over_time`, `sum by` and other metric queries render as a chart with a time axis and a series table.

**AI**

- "Ask AI" sends a sample of the current lines to the DBX built-in AI.
- Four read-only AI tools: `loki_labels`, `loki_label_values`, `loki_query_logs` and `loki_query_metrics`. Turn them on under Plugin Center → Installed → AI tools, then ask in Agent mode, e.g. "why did the api service fail in the last hour".

The UI is available in English and Chinese and follows the DBX light or dark theme.

## Requirements

- DBX 0.6.65 or later.
- Grafana Loki, or a gateway serving the Loki HTTP API. Verified with Loki 3.5.0.
- Release builds cover 5 targets: macOS (Apple Silicon / Intel), Windows x64 and Linux (x64 / arm64).

## Install

Once listed, search for **Loki** in the DBX plugin marketplace and install it. Marketplace installs use builds signed by the DBX Store.

To try it before it is listed, download the `.dbxp` for your platform from [Releases](https://github.com/seaways1015-afk/dbx-plugin-loki/releases), enable unsigned development packages in the DBX Plugin Center and install it from disk.

## Connection settings

| Field | Required | Notes |
| --- | --- | --- |
| Connection name | Yes | Name shown in DBX. |
| Protocol | Yes | `http` or `https`. |
| Host | Yes | Hostname or IP only, without scheme, port or path. |
| Port | Yes | Defaults to `3100`. |
| Path prefix | No | Set when Loki sits behind a reverse proxy, e.g. `/loki-gateway`. Defaults to `/`. |
| Tenant ID (X-Scope-OrgID) | No | Required for multi-tenant Loki; leave empty for single-tenant setups. |
| Authentication | Yes | None, basic auth or bearer token. |
| Username / Password | For basic auth | Shown when basic auth is selected. |
| Bearer token | For bearer auth | Shown when bearer token is selected. |
| Skip TLS certificate verification | No | Shown only for `https`; use for self-signed certificates. |

After saving, double-click the Loki connection in the sidebar to open the Loki Explorer workbench.

## Security

- Only Loki's read-only GET endpoints are called: `labels`, `label/<name>/values`, `query`, `query_range` and `status/buildinfo`. Nothing is written or deleted.
- Redirects are refused. A single response is capped at 16 MiB, results sent to the UI at 4 MiB, and lines longer than 16 KiB are truncated and marked.
- Passwords and tokens are kept in DBX password and secret fields and never appear in logs, workbench context or AI context.
- The plugin requests only `host.storage` (UI settings, query history and favorites) and `host.ai` (Ask AI and the AI tools). It does not listen on local ports, start child processes or write local files.

## Development

Prerequisites: Node.js 22+, Go 1.22+ and `@dbx-app/plugin-cli` 0.1.9.

```bash
npm install --global @dbx-app/plugin-cli@0.1.9
npm ci
npm test                         # frontend unit tests
go -C backend test -race ./...   # backend unit tests (Loki mocked with httptest)
npm run build                    # builds ui/index.html
```

- UI only (mock data, no DBX or Loki): run `npm run dev` and open the printed address plus `/preview.html`.
- Against a real Loki: start one with `docker run -d --name loki -p 3100:3100 grafana/loki:3.5.0`, run `dbx-plugin dev --path . --port 5190`, open `http://127.0.0.1:5190` and create a connection to host `127.0.0.1`, port `3100`. The dev host does not show or hide fields by authentication mode; check that in DBX desktop.
- Unsigned candidate package for the current platform: `npm run build && dbx-plugin package .` (output in `dist/`).

## Releasing (maintainers)

1. Publish a GitHub Release. `.github/workflows/plugin-release.yml` builds unsigned candidates for the 5 targets and `release-candidates.json`.
2. Open a PR to [t8y2/dbx-store](https://github.com/t8y2/dbx-store) adding `publishers/seaways1015-afk.json` (first submission only) and `candidates/io.github.seaways1015-afk.loki.json`, as described in its CONTRIBUTING.md.
3. Once a maintainer reviews, signs and merges it, the plugin appears in the DBX marketplace.

## License

[Apache-2.0](LICENSE); see also [NOTICE](NOTICE). Grafana Loki is a trademark of Grafana Labs. This project is not affiliated with Grafana Labs.
