## Claude Code OpenTelemetry (OTEL) Configuration

Claude Code has built-in OpenTelemetry support for metrics, logs/events, and traces.
Users can self-host an OTEL Collector and receive all telemetry data including token usage and cost.

### Quick Start (Console Debug)

```bash
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export OTEL_METRICS_EXPORTER=console
export OTEL_LOGS_EXPORTER=console
claude
```

### Self-Hosted OTEL Collector

```bash
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export OTEL_METRICS_EXPORTER=otlp
export OTEL_LOGS_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=grpc
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317
claude
```

### Key Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `CLAUDE_CODE_ENABLE_TELEMETRY` | Enable OTEL data collection | Disabled |
| `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA` | Enable distributed tracing (beta) | Disabled |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | OTEL Collector endpoint | - |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | Protocol: `grpc`, `http/json`, `http/protobuf` | - |
| `OTEL_EXPORTER_OTLP_HEADERS` | Auth headers: `Authorization=Bearer token` | - |
| `OTEL_METRICS_EXPORTER` | Metrics exporter: `otlp`, `prometheus`, `console`, `none` | - |
| `OTEL_LOGS_EXPORTER` | Logs exporter: `otlp`, `console`, `none` | - |
| `OTEL_TRACES_EXPORTER` | Traces exporter: `otlp`, `console`, `none` | - |
| `OTEL_LOG_USER_PROMPTS` | Log user prompt content | Disabled (redacted) |
| `OTEL_LOG_TOOL_DETAILS` | Log tool parameters | Disabled |
| `OTEL_LOG_TOOL_CONTENT` | Log tool input/output (truncated at 60KB) | Disabled |

### Available Metrics

- `claude_code.token.usage` - Token usage with `type` attribute: `input`, `output`, `cacheRead`, `cacheCreation`
- `claude_code.cost.usage` - Cost in USD, with `model` attribute
- `claude_code.session.count` - Session count
- `claude_code.lines_of_code.count` - Lines of code modified
- `claude_code.commit.count` - Git commits created
- `claude_code.pull_request.count` - Pull requests created
- `claude_code.active_time.total` - Active time in seconds

### Key Events (Logs)

- `claude_code.api_request` - Contains `cost_usd`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_creation_tokens`, `duration_ms`
- `claude_code.user_prompt` - User submitted prompt
- `claude_code.api_error` - API request failure
- `claude_code.tool_result` - Tool execution result

### Telemetry Failed Events

When Claude Code cannot send telemetry to Anthropic's endpoint, events are stored locally at:
`~/.claude/telemetry/1p_failed_events.*.json`

These files contain detailed data including:
- `messageTokens`, `inputTokens`, `outputTokens`
- `cachedInputTokens`, `uncachedInputTokens`
- `costUSD`, `durationMs`, `ttftMs` (time to first token)
- `model`, `requestId`, `stop_reason`

### Community Resources

- SigNoz: https://signoz.io/docs/claude-code-monitoring/
- Grafana + VictoriaMetrics: https://tcude.net/how-i-monitor-my-claude-code-usage-with-grafana-opentelemetry-and-victoriametrics/
- SigNoz GitHub: https://github.com/SigNoz/Claude-Code-OpenTelemetry


# cc-otel

Claude Code token usage monitoring service. Receives OTEL telemetry data, provides a web dashboard to view token consumption and cost.

## Frontend Taste (Mandatory)

Before any frontend design, implementation, modification, or visual review,
read `.claude/harness/FRONTEND_TASTE.md` completely. This file is the
authoritative taste guide for this project's frontend and its instructions are
mandatory for every UI change.

Functional and data-semantic rules pinned in this `CLAUDE.md` remain
authoritative. `FRONTEND_TASTE.md` governs visual hierarchy, color, spacing,
controls, interaction, motion, accessibility, and the standard of finish.

## Deployment

Production directory: `~/.cc-otel/` (binary, config, database, and logs all in one directory). Since v0.1.0 this is decoupled from Claude Code; a pre-v0.1.0 `~/.claude/cc-otel/` install is migrated automatically on first run of the new binary (`internal/config/config.go` `migrateLegacyDataDir`).
Development directory: `./bin/` (make build output, for local debugging)

Production binary upgrades go through the release skill's Track B (rehearsal on a `VACUUM INTO` snapshot, then stop -> copy -> SHA256-verify -> start). Never hold a `System.Diagnostics.Process` object for the old daemon across `stop` and `Copy-Item`: a live handle keeps the dead process's image file locked, the copy fails with a sharing violation and production stays down (2026-12-18, DP-02 variant).

Environment variables are configured in `~/.claude/settings.json` under `env`, automatically effective for all Claude Code sessions.

## Commands

```bash
cc-otel start                # Start as background daemon
cc-otel restart              # Stop then start (hot-swap binary after local go build)
cc-otel stop                 # Stop the daemon
cc-otel status               # Show status (PID, ports, today's stats)
cc-otel vacuum [-config path] # One-time VACUUM INTO conversion to auto_vacuum=INCREMENTAL (daemon stopped)
cc-otel serve                # Run in foreground (for debugging)
cc-otel start -config path   # Start with a custom config file
```

## Configuration

`~/.cc-otel/cc-otel.yaml` (production) or `./bin/cc-otel.yaml` (development):

```yaml
otel_port: 4317
otlp_http_port: 4318
web_port: 8899
db_path: ~/.cc-otel/cc-otel.db
model_mapping: {}
```

## Development

```bash
make build
go test ./...
```

### How frontend changes take effect (important)

By default, `internal/web/static/*` is embedded into the binary via `go:embed` (compile-time snapshot).

- **After editing frontend static files** (HTML/CSS/JS/SVG under `internal/web/static/`): you must **rebuild and restart** for changes to appear in the browser.

```bash
make build
cc-otel restart
```

- **Skip rebuilding during local development (optional)**: set `CC_OTEL_STATIC_DIR=internal/web/static` and the web UI will read static files directly from disk. After editing, usually just refresh the page.

### Frontend module layout (ESM, no build tools)

`internal/web/static/app.js` is a thin entry module (~230 lines) that imports
focused ES modules under `internal/web/static/js/`. The page loads them via
`<script type="module" src="app.js?v=NN">`; vendor scripts (ECharts, Flatpickr)
load before it as classic globals.

| Module | Responsibility |
|---|---|
| `state.js` | Central mutable state object + paging counters. Cross-module reads/writes go through `state.*`. |
| `utils.js` | Pure formatters: fmtNum / fmtUSD / fmtTime / fmtHourRange / escapeHtml / toYMD / rangeToFromTo, etc. |
| `theme.js` | Theme toggle, palette, per-model branded colors (Claude / GLM / GPT / etc.). |
| `api.js` | Thin wrappers around every `/api/*` endpoint; the only place `fetch()` is called. |
| `filters.js` | Date range tabs, day-dropdown, Flatpickr, range/metric/granularity/panel button listeners, URL ↔ state sync. |
| `sse.js` | SSE live-stream + status modal. |
| `sidebar.js` | Sidebar mode (full / rail / drawer), the Ctrl+Alt+B toggle, the phone drawer. Pure `sidebarMode(width, pref)`. |
| `kpi-tabs.js` | Hero metric tabs: `kpiModel`, `delta` against the previous equal window, `compositionShares`, the context and phone summary lines. |
| `buckets.js` | Pure chart buckets: day / week (summed in the browser) / month, capacity and window layout, slot layout, `detailDateLabel`. |
| `history-nav.js` | The 46 px history navigator: a neutral line-and-area plot (weekly sums on a daily chart) with a draggable, edge-resizable `role="slider"` window. It is not a heat map. |
| `chart-main.js` | Main chart: one `type: 'custom'` series per model (compact slots) + `buildBarTooltip` (shared with hourly chart). |
| `panel-daily.js` | Detail table (follows the chart grain) + by-hour hourly chart and timeline. |
| `panel-sessions.js` | Sessions table. |
| `panel-requests.js` | Request log + duration stats sort. |
| `panel-clients.js` | Clients panel: per-`service.name` totals from `/api/clients`. |
| `pagination.js` | Pagination renderer shared by panels (`1–12 of N rows ‹ 1 / 12 ›`, jump box on desktop). |
| `usage-calendar.js` | The day heatmap in two places: the Overview page's Activity card (`initActivity` / `renderActivity`) and the Data › Calendar dialog. Grid / strip layout, month labels, rank-banded intensity levels, tooltip, click-to-open. |

Tests live under `internal/web/static/tests/*.test.mjs` and import directly from
the modules (`import { fmtNum } from '../js/utils.js';`). Run with
`node --test internal/web/static/tests/*.test.mjs` (Node ≥ 18 built-in).

When extracting more code or adding a new view, follow the same pattern:
- Pure helpers go in `utils.js` / `theme.js` and get a `*.test.mjs` companion.
- DOM-bound modules expose an `initX({ openPopover, closePopover, ...callbacks })`
  factory; cross-module dependencies are injected by `app.js` at boot.
- Never `import` ECharts or Flatpickr — read them from `window.echarts` / `window.flatpickr`.

### Change verification checklist (mandatory for Agent)

When modifying code that **affects the web UI** (especially `internal/web/static/`, chart/table field semantics), the Agent must complete the following steps before reporting back to the user. Do NOT tell the user to "refresh and check yourself".

1. **Rebuild and restart** (use `./bin/` for development, `~/.cc-otel/` for production):

```bash
make build
./bin/cc-otel.exe stop
./bin/cc-otel.exe start
```

2. **Agent self-verification of UI/data (must do it yourself)**: Open `http://localhost:8899/?v=...` (with cache-busting param) via browser automation. Switch between **Yesterday / 7 Days** and other ranges with data. Confirm that the chart and **Daily Detail** table use **consistent definitions** for the same model and date (e.g., **Input** = input-side total, **Cache Read** as a separate column; tooltip matches table headers). If no browser tool is available, at least use `curl` to request `/api/dashboard` and `/api/daily` and verify the returned JSON against the display logic.

3. **Screenshot evidence**: Take at least one screenshot of the current page (including the date range). **No screenshot = verification not complete.**

## Web UI Status and Debugging

### Sidebar `Live` indicator (clickable status panel)

The green dot + `Live` in the sidebar footer indicates the **Web UI SSE push stream** (`/api/events`) is connected.

Clicking `Live` opens the **Server Status** panel showing:

- **UI Stream (SSE)**: connection status and current SSE client count
- **DB / API**: database connectivity (backend pings the DB)
- **OTLP gRPC Receiver**: whether the OTLP gRPC port is listening (default `:4317`, checked via TCP dial)
- **OTLP HTTP Receiver**: same check for the OTLP/HTTP port (default `:4318`)
- **Last Update**: the most recent time new OTEL data was written and triggered a UI refresh
- **Endpoints**: `OTLP gRPC` / `Web UI` addresses (with copy buttons)

Backend endpoint: `GET /api/status`

### Serving static files from disk (development option)

By default, `internal/web/static/*` is embedded into the binary via `go:embed` (compile-time snapshot).
If you frequently edit HTML/CSS/JS locally and don't want to `go build` each time, set:

`CC_OTEL_STATIC_DIR=internal/web/static`

The web UI will then read static files directly from the disk directory (only for local development).

## Ports

| Port | Service |
|------|---------|
| 4317 | OTLP gRPC Receiver (production) |
| 4318 | OTLP/HTTP Receiver (production) |
| 8899 | Web UI + REST API (production) |

### Development / Testing Ports (bin/ directory)

**NEVER use production ports (4317 / 8899) for testing.** The production instance at `~/.cc-otel/` must stay running. Always use separate ports for the bin development instance:

| Port | Service |
|------|---------|
| 14317 | OTLP gRPC Receiver (development) |
| 14318 | OTLP/HTTP Receiver (development) |
| 18899 | Web UI + REST API (development) |

To start the dev instance with separate ports, create a temp config:
```bash
cat > bin/cc-otel-dev.yaml << 'EOF'
otel_port: 14317
otlp_http_port: 14318
web_port: 18899
db_path: ./bin/cc-otel-dev.db
model_mapping: {}
EOF

./bin/cc-otel.exe start -config bin/cc-otel-dev.yaml
```

When sending Codex test telemetry to the dev instance, use `http://localhost:14317` as the OTLP endpoint.

All build artifacts (`make build`) go to `./bin/` — binary, config, database, logs. Never write test data to the production directory `~/.cc-otel/`.

## Frontend Development Rules

- **Chart data granularity: time + model is the minimum**. Each (date, model) pair gets an independent bar.
  - **`stack: 'total'` is forbidden** - no stacked bar charts
  - **`trigger: 'axis'` is forbidden** - tooltip must use `trigger: 'item'`; hovering a bar shows only its own info (date + model + value), not all models for that day
  - **`emphasis: { focus: 'series' }` is forbidden** - no highlighting the entire series on hover
- These three rules come from past mistakes and must never be violated. Always confirm all three before touching chart code.

## Web UI Data and Display Rules (pinned)

The following are the conventions for the **current correct version**. Changing semantics without user confirmation is **forbidden** (e.g., making bar height exclude `cache_creation`, flattening the tooltip, splitting the gradient into three segments for uncached/cache/output, or changing Daily table header grouping).

### Definitions: Input Tokens / Input Side (pinned)

- **Input Tokens (aggregate definition)** = **Uncached** + **Cache-related**. Specifically: `input_tokens` (uncached) + `cache_read_tokens` (cache read) + `cache_creation_tokens` (cache write/creation). **All three are required**; do not interpret "Input" as "only the `input_tokens` column".
- The table splits into **Uncached | Cache Read | Cache Create** columns for **breakdown display**; the sum of all three columns is the "input-side total". The top-bar KPI **Input**, `/api/dashboard`'s `total_input_tokens`, and the **Input** parent row in chart tooltips **all use this sum**.
- **Output** (`output_tokens`) is NOT part of "Input Tokens"; the common total token breakdown is **input-side total + Output**.
- **External reference (Anthropic)**: The official [Prompt caching](https://docs.anthropic.com/en/docs/build-with-claude/prompt-caching) docs state under *Tracking cache performance*: `input_tokens` only represents the non-cached portion after breakpoints; **total input tokens** should be `total_input_tokens = cache_read_input_tokens + cache_creation_input_tokens + input_tokens` (fields map 1:1 to the above). Therefore **Cache Create (cache creation) belongs to input-side statistics**, not "an extra unrelated item".

### Terms and Backend Fields

| Concept | Meaning |
|---------|---------|
| **Uncached** (`input_tokens`) | Only uncached input. The Daily table **Uncached** column shows only this. |
| **Cache Read / Cache Create** | `cache_read_tokens` / `cache_creation_tokens`. |
| **Input-side total `inputSide`** | `input_tokens + cache_read_tokens + cache_creation_tokens`. |
| **Top-bar KPI "Input"** | `GET /api/dashboard`'s `total_input_tokens` = **`SUM(input_tokens + cache_read_tokens + cache_creation_tokens)`**, same definition as the chart tooltip **Input** parent row and the **dark segment (entire input side)** of Token bars. |
| **Output** | `output_tokens`. |

Note: the **Uncached** column in the table is only a component of `inputSide`; **do NOT change the top-bar Input to only sum `input_tokens`**.

### Token Bar Chart (`chartMetric === 'tokens'`)

- **Granularity**: one bar per **(date x model)**; ECharts `stack: 'total'` multi-series stacking is **forbidden**.
- **Bar height**: `inputSide + output_tokens` (consistent with **Total** below).
- **Gradient (single series, two vertical segments)**: the bar body is **one** series; **bottom dark segment** = entire input side (sum of uncached + cache read + cache create); **top light segment** = Output proportion. When Output is tiny relative to total, the light segment uses **at least ~6%** of bar height (`minVis`) so it remains visible; tooltip still shows exact values.
- **Forbidden**: splitting the input side into multiple gradient segments (e.g., a third segment for uncached only), or using axis-triggered merged tooltip (must still use `trigger: 'item'`).

### Chart Tooltip (`trigger: 'item'`)

Display order and hierarchy (**must be preserved**):

1. **Total** = `inputSide + output_tokens`
2. **Input** (parent row, bold) = `inputSide`
3. Child rows (indented, smaller font): **Uncached**, **Cache Read**, **Cache Create**
4. **Output**
5. **Requests**, **Cost**

### Daily Detail Table

- Table header is **two rows**: first row has **Input** with `colspan=3` spanning three columns; second row has **Uncached | Cache Read | Cache Create**; **Output**, **Cost**, etc. use `rowspan=2`.
- Column order in rows matches the header; empty data rows use `colspan="8"`.

### Date Range Picker

- Custom range uses **Flatpickr** (CDN CSS/JS included in `internal/web/static/index.html`, initialized via `initCustomRangePicker` in `app.js`): **range** mode, `disableMobile: true`, dual-month on wide screens; do not replace with native dual `<input type="date">` unless the user requests it.
- Since the shell redesign (2026-12-17) the picker marks each day by its cost quartile through Flatpickr's `onDayCreate` hook, and its month title opens a months overview (years by rows, months tinted by cost; picking a month selects it as the range). Both read `loadCalendarData`; the day heatmap is back since 2026-12-17 in two places that share `js/usage-calendar.js` (pure helpers under test) and its five rank-banded levels: the **Activity card** above the hero tabs (`#activity-card`: GitHub-style 7-row grid at 10 px cells, one row for ten days or fewer, following the hero metric tab, blue for Tokens / Requests and gold for Cost, with active days, average per active day and busiest day; a click opens the day, `Calendar ›` opens the dialog) and **Data › Calendar** (the larger dialog with its own metric switch). Do not add a third one and do not turn the history navigator into a heat map: that block keeps its line-and-area plot, only its window is resizable (pull an edge, or `+` / `-`; operator call 2026-12-17).
- Money is gold (`--cost`: `#ffd60a` dark, `#9a6700` light) in every amount, and the cache-read segment of the composition bar is green (`--ok`); other token colours are unchanged (operator call 2026-12-17, amends D3).
- The shell rules (sidebar, header, hero tabs, compact-slot chart, capacity windowing, history navigator, ranking) are specified in `.agents/skills/cc-otel-ui/references/ui-spec.md#dashboard-shell`; the design is `docs/internal/design/ui-shell-redesign.md` and the record of the implementation is `docs/internal/impl/ui-shell-redesign.md`.

### Agent UI verification on changes

When changes touch any of the above rules, in addition to the standard "build -> restart -> API -> browser `?v=` -> screenshot" flow, verify in the browser: **hover a bar in Token mode**, confirm **Total = Input (parent row) + Output**, and **Input (parent row) = sum of three child rows**.

### Source routing (Claude Code vs Codex)

cc-otel reads OTLP Resource attribute `service.name` for attribution. Since the AllClient merge, **all** clients — Codex included — are normalized into the unified `api_requests` pool at ingest; names containing `codex` (case-insensitive) get `service_name='codex'` and flow through the codex parser (`internal/receiver/codex_parser.go`), while the legacy `codex_*` archive is merged into the pool by the one-click migration (the "Merge Codex history" button in the DB-import dialog, `dbmerge.MigrateCodexToAll`). A missing `service.name` is normalized to `claude-code` (`db.NormalizeServiceName`, applied identically by the receiver, the startup backfill, `RebuildDailyAggregates`, and `dbmerge`) — never store a bare `''`.

`service_name` is an **attribution label, not a partition**: it is stored on `api_requests`, keyed into `daily_model_agg`, shown as the Source column in the request log, and used by the pricing rule below. The UI is **ONE unified view** — every client, Codex included, renders in the same dashboard (KPIs, charts, Sessions, Request Log, Clients, Hour of Day, Rate); rows are attributed by the Source column and the Clients panel. The generic endpoints read the `claude_pool_*` views, which (since the user-directed unification) mirror the **full** unified pool with no service filter. The legacy `?source=` URL parameter is rewritten away on load. `/api/codex/*` remain per-source mirror endpoints (`service_name='codex'`) kept for external scripts — the dashboard itself never routes to them; keep them shape-identical to the base endpoints.

**Cursor usage-events CSV import** (import dialog → **Cursor tab** — the modal has Database / Cursor tabs, resetting to Database on every open; `internal/cursorimport` + `internal/api/cursor_import_handler.go`, `GET/POST /api/cursor/import`). The tab leads with the same `.dbi-drop` drop zone pattern the Database tab uses. Cursor's export has **no request id**, so every row derives `request_id = "cursor-" + sha256(date|model|kind|input-wo|input-w|cache-read|output)[:16]`; the partial unique index folds overlapping month exports, duplicate downloads, and re-clicked imports into no-ops. Column mapping (verified on 20683 real rows): `Input (w/o Cache Write)`→`input_tokens`, `Input (w/ Cache Write)`→`cache_creation_tokens`, `Cache Read`→`cache_read_tokens`, `Output Tokens`→`output_tokens` — the identity `Total = sum of those four` holds on every row. **Model names store the BASE identity** (`NormalizeCursorModel`): Cursor's picker-mode suffixes (`fast` speed tier; `max`/`thinking`/`xhigh`/`high`/`medium`/`low` thinking levels; `-extra-high` as one two-segment mode) and the `cursor-` namespace prefix are stripped, so `gpt-5.1-codex-max`→`gpt-5.1-codex`, `cursor-grok-4.6-high-fast`→`grok-4.6`. Whole-segment whitelist only — real names that merely contain those words survive (`grok-code-fast-1`, `gemini-3-flash-preview`, `mimo-v2-flash`, `auto`, `composer-*`, `grok-bot-*`). The RAW slug still feeds the dedup hash, so mapping tweaks never break idempotency. Rows land with `service_name='cursor'`, `event_name='api_request'`; zero-token rows are skipped by default (opt-in `keep_zero`); rows with a Cloud Agent ID get `session_id='cursor-agent-<id>'`; rows with only an Automation ID (column added in the 2026-11-08 export format, alongside `Max Mode` — name-based mapping tolerates both) get `session_id='cursor-automation-<id>'`; neither ID feeds the dedup hash. Writes go through `Repository.InsertRequest` — the same hot path as live ingestion, so the daily agg upsert and BUSY ret... (line truncated to 2000 chars)

**`:memory:` databases are pinned to ONE pooled connection** (`db.Init`: `SetMaxOpenConns(1)`; file DBs keep 4). SQLite in-memory state exists per connection, so a pooled second connection sees zero tables — 2026-11-08 incident: a status-poll query racing an import fanned the pool out, the import then drew the blank connection and failed `no such table: api_requests`. Any test or handler that queries the DB from a GET must be able to run under this pin.

### OTLP ingress (gRPC 4317 + HTTP 4318)

Both ports serve the **same three OTLP services backed by the same `receiver.Receiver`**; `internal/receiver/http.go` is a protocol shim that decodes and calls the identical `Export` methods the gRPC path uses. Never duplicate ingestion logic per transport.

- `otel_port` (4317, dev 14317) — OTLP gRPC. Claude Code, Codex.
- `otlp_http_port` (4318, dev 14318) — OTLP/HTTP. Clients that can't speak gRPC (opencode and other Vercel AI SDK apps).

The shim must answer in the encoding the client sent (JSON in → JSON out) and must **never return 2xx for data it did not store** — an OTLP exporter treats 2xx as delivered and drops the batch.

**Debugging a new client**: `tools/otlp_dump` serves both transports and stores nothing; it prints every span/log plus, for AI SDK usage spans, the `would_store_api_request` cc-otel would derive (rendered by `receiver.DebugMapAISDKSpan`, so it cannot drift from real ingestion). It decompresses `Content-Encoding: gzip` via the same `receiver.ReadOTLPBody` the daemon uses, so DSH's gzipped exports dump correctly. `CC_OTEL_DEBUG_AISDK=1` turns on a per-request usage line in the daemon itself — off by default. Independent of that flag, the daemon notes **once per model** when a provider reports input EXCLUSIVE of cache — the clamp then stores `inputTokens` as uncached, which is the correct value for exclusive reporting; the note exists so onboarding can confirm the input-inclusive assumption, not because data is wrong.

AI-SDK clients report token usage on GenAI **spans** rather than log records. `internal/receiver/opencode.go` reshapes the *leaf* span (`ai.streamText.doStream` / `ai.generateText.doGenerate` — the parent also carries usage, so mapping both double-counts) into an `api_request` log record, which is then replayed through `logsServiceServer.Export`. That keeps one ingestion path for cost, attribution, dedup and SSE. `request_id` is set to the hex span id so the partial unique index on `api_requests(request_id)` makes exporter retries idempotent.

**DeepSeek Harness (DSH)** exports its whole *session ledger* rather than Claude Code's event vocabulary, so `internal/receiver/dsh.go` maps it before the Claude loop runs. Read that file's header for the wire contract; the parts that bite:

- The scope is `@deepseek-ai/dsh-session-telemetry-otel` (`/ops` for the ops channel). The package README documents a different name — the code is authoritative.
- `event.type` and `event.seq` are **record attributes**, not body fields; the body is only the session event's `data`, as a structured `KvlistValue` (not a JSON string), so `anyValueToString` cannot read it.
- Only `assistant/message` carries `usage` and becomes an `api_request`. `step/start` / `assistant/chunk` / `step/end` are consumed for `duration_ms` / `ttft_ms` only, and every other ledger record is **dropped on purpose** — the feedback-triggered full-prefix upload carries those bodies with prompts, tool output, and whole file contents.
- `request_id` is `dsh-v<session.format_version>-<session.id>-<event.seq>` (a missing `session.format_version` falls back to the legacy versionless `dsh-<session.id>-<event.seq>`), so exporter retries collapse on the partial unique index and the renumbered v3 generation cannot collide with v0 rows already stored for the same session.

**The preferred DSH onboarding is the npm bundle's own adapter** (`npm/dsh-cc-otel/lib/telemetry.js`), not the native telemetry: dsh 0.1.5 removed the FULL mode, so the native exporter is silent for ordinary conversation. The adapter is a transparent `llm/stream` listener that maps each settled provider attempt onto one OTLP log record in **Claude Code's `api_request` vocabulary** — the generic ingestion path above, no receiver changes — carrying tokens, `duration_ms`, `ttft_ms`, `session.id`, `model`, and `request_id = dshp-<uuid>`. Two routing rules it depends on: its Resource `service.name` is **`deepseek-harness-plugin`** — never the exact string `deepseek-harness` (that value makes `resourceLogsIsDSH` route the record into the session-ledger parser, which drops it) and never anything containing `codex` — and OTLP/JSON int64s are emitted as JSON strings (`{"intValue": "5660"}`). The bundle patch pins the native row to `DISABLED` so the feedback-time full-prefix export cannot double-count beside adapter rows; restoring the native path is `DSH_TELEMETRY_MODE=FEEDBACK_ONLY` plus `telemetry.enabled: false` on the plugin row. Adapter rows use the `dshp-` key namespace, disjoint from both `tools/dsh_ingest` shapes (`dsh-`/`dsh-v3-`) — do **not** run the session-log backfill for sessions already covered by adapter rows (double count); the tool is for pre-adapter history only. `never set FULL` still applies: dsh 0.1.5+ fails config validation at startup on it. The bundle's boot align is **upgrade-only** (`alignDecision` in `npm/dsh-cc-otel/lib/versions.js`, since v0.1.9) and it self-updates the npm bundle once a day (`pluginAutoUpdate` / `updateCheckHours` row config) — never reintroduce a strict-inequality align; that once downgraded production to the bundled 0.1.3 (2026-11-06).

Note the OTLP/HTTP shim decompresses `Content-Encoding: gzip`, which DSH's shipped exporter config requires. Do not drop that: a gzipped export decodes as garbage without it, and the client still sees a rejection rather than silent loss only because decode failure returns 400.

**Antigravity** (App / IDE / `agy` CLI) ships no native OTLP exporter; `scripts/antigravity-usage-hook.py` attaches to `PostInvocation` / `Stop` hooks (`~/.gemini/config/hooks.json`), enforces Antigravity-only validation (camelCase hook fields + `~/.gemini/antigravity{,-cli,-ide}/brain/<conversationId>/` containment + Antigravity step schema), strips prompt/tool text, and posts usage-only `api_request` logs (`request_id = agyb-<conversationId>-s<step_index>`, `service.name = "antigravity"`) to `:4318/v1/logs` with per-conversation locked cursors under `~/.gemini/state/cc-otel-hook/` committed only after HTTP `2xx`. Note Windows `cmd /c` spawns hooks without `PYTHONUTF8=1`, so stdin must be read as raw UTF-8 bytes. Model ids carry the thinking level as a trailing segment (`gemini-3.8-flash-high`, `gemini-4-neon-xhigh`): `normalize_model` strips `-minimal` / `-low` / `-medium` / `-high` / `-xhigh` (whole trailing segments only, same approach as `NormalizeCursorModel`) at the one place the wire record is composed (`map_transcript_steps`), because the receiver stores `attrs["model"]` verbatim. `request_id` holds no model name, so dedup is unaffected; the Cursor-only segments (`thinking` / `fast` / `max`) are deliberately not stripped here.

### Pricing (cost recompute)

The `internal/pricing` package owns per-model `cost_usd` recompute. The rule is a **pair** — `pricing.IsUpstreamAuthoritative(service_name, model)`:

```
if service_name == "cursor"             → cost > 0 keeps upstream (User API Key bill); $0 rows are
                                           estimated at import time and by recompute (2026-11-08)
if service_name == "claude-code" AND model starts with "claude-"
                                        → keep upstream cost_usd untouched
else                                    → cost_usd = pricing.Calc(...)
```

Every arm is load-bearing:

- **Claude Code + Claude** — Anthropic computes the cost and Claude Code forwards it. Authoritative.
- **Claude Code + non-Claude** — GLM/DeepSeek/Kimi behind an Anthropic-compatible reverse proxy get billed at Anthropic's rates, which are wrong for them. Recompute.
- **Other client + Claude** — opencode and friends report no `cost_usd` at all; trusting upstream pins the row at $0 forever. Recompute.
- **Cursor (any model)** — since 2026-11-08 (user directive) plan-included $0 rows are ESTIMATED at list price (the pool absorbed them, the usage was not free); the estimate is computed by `cursorimport.Import` at import time and by `internal/recompute` on backfill. The ONE thing still upstream-authoritative is a POSITIVE CSV cost (User API Key billing = real money Cursor charged): `Import` stores it verbatim and `recompute` skips cursor rows with `cost_usd > 0` — the bill beats the estimate.

Applied identically by `internal/receiver/receiver.go` `Export`, the Codex sse_event path in `internal/receiver/codex_parser.go`, and the historical backfill in `internal/recompute`. **If you change the predicate, change all three** — a backfill that disagrees with live ingestion silently rewrites rows the receiver would have left alone.

Consequence: the registry no longer special-cases Claude. `Lookup` and `Upsert` accept Claude entries, because pricing a Claude model driven by opencode requires a stored Claude row. Claude Code's own rows never reach the registry — the predicate short-circuits first.

**Two-layer lookup priority** (highest first):

1. `cfg.Pricing` (user `pricing:` block in `cc-otel.yaml`) — in-memory, never persisted to SQLite.
2. `model_pricing` table — canonical store, seeded from `internal/pricing/embed/seed.json` on first boot. Edited via the Web UI (Server Status → Pricing Table): writes go straight to the table and reload immediately.
3. Empty result → registry returns `Found=false`. The receiver leaves the upstream-reported cost in place rather than zeroing it.

There is **no automatic network refresh**. To price a model: open the Pricing
Table modal → add/edit the row, or click 💡 to prefill from OpenRouter on
demand, then 保存. To backfill historical rows after a price change: click
↻ 重算历史 (server-side full recompute; status-tracked, survives page refresh).

The seed JSON is generated by `tools/dump_pricing_snapshot` from BerriAI/litellm — re-run it on release to refresh the offline fallback. **Claude entries are intentionally absent from the seed**, because the only client that needs no Claude price (Claude Code) is also the one that reports its own cost. If you drive Claude models through a client that reports no cost — opencode — you must add the Claude rows yourself (Pricing Table modal, or `pricing:` YAML), or those rows stay at $0.

**Operations:**

- Inspect a model: `GET /api/pricing/lookup?model=glm-4.6` (debug) or the Pricing Table modal.
- Suggest a price from OpenRouter: `GET /api/pricing/suggest?model=glm-4.6`.
- Backfill historical rows: ↻ 重算历史 in the modal, or `go run ./tools/recompute_cost --db <path> --table both [--apply]`. Defaults to dry-run.
- Edit/add/delete: the Pricing Table modal, or `pricing:` YAML (restart-required).

When touching pricing code, the standard build → restart → API → browser flow still applies; additionally hit `/api/pricing?q=<test>`, `/api/pricing/suggest?model=<test>`, and `GET /api/pricing/recompute` to exercise the CRUD/suggest/recompute paths, and `/api/status` to confirm the popup data is populated.

### Merging another DB into bin + recomputing cost

When the user asks to "合并 A 和 B 数据库 + 清洗" (merge two databases and clean costs) — typically pulling `~/.cc-otel/cc-otel.db` into `bin/cc-otel.db` then recomputing — **follow `docs/MERGE_AND_RECOMPUTE.md`**, do not improvise.

The standard sequence is:

```bash
go run ./tools/merge_bin_global/run_merge -yes                                            # merge
go run ./tools/recompute_cost --db bin/cc-otel.db --config bin/cc-otel.yaml --table both --apply  # clean
```

**Load-bearing details, easy to get wrong:**

- `--config bin/cc-otel.yaml` is **mandatory** for `recompute_cost`. Without it, user `pricing:` overrides (the only source of truth for models LiteLLM hasn't catalogued — glm-5.x, deepseek-v4-*, mimo-v2.5-pro, step-3.5-flash, etc.) are skipped and those rows keep their wrong upstream cost.
- `run_merge` does **not** recompute. Merge and recompute are two separate steps.
- `run_merge` direction is fixed: `~/.cc-otel` → `bin/`. Result lands in `bin/cc-otel.db`.
- Both tools auto-create timestamped backups in `bin/`. The merge tool also auto-stops the bin daemon (PID-checked against `bin/cc-otel.exe` to avoid killing unrelated processes).
- For interactive verification after a clean: `go run bin/tmp/verify.go` prints the per-model cost rollup.

### Iron rule: copying the DB must not stop a running process

Copying / snapshotting `cc-otel.db` **must never stop the running daemon — the global instance at `~/.cc-otel/` in particular is never stopped just to copy its DB.** The DB is WAL-mode, so a plain `cp` of the `.db` alone is inconsistent. Use the online snapshot `VACUUM INTO` (`go run ./tools/snapshot_db <src> <dst>`), which only read-locks the source. Only the **dev/bin daemon** (ports 14317/18899) may be stopped — and only because Windows can't replace a file it holds open. Full procedure: **`.claude/rules/db-copy-no-stop.md`**.

### Database housekeeping (retention / ledger / compaction / connection recycling)

- **Maintenance loop**: `runMaintenance` (`cmd/cc-otel/main.go`) runs at boot and every 24 h: `Repository.Cleanup` (event tables older than `retention_days`; `api_requests` and `daily_model_agg` are never pruned) → `Repository.CleanupLedger` (window `ledger_retention_days`, default 30, 5000-row batches) → `Repository.Compact` (stepped `incremental_vacuum(1000)` × ≤50, each its own write transaction, then `wal_checkpoint(TRUNCATE)`). Until 2026-12 the retention pass ran ONLY at boot, so a long-running daemon never pruned (production: 8 days up, 1.21M `import_ledger` rows), and every `incremental_vacuum` was a no-op because `auto_vacuum` was never set.
- **`import_ledger`** is audit only — one row per imported source row, duplicates included; dedup keys on target-table identity and never reads it. Its sole reader is the Cursor tab's import-history rollup, which is the only thing a shorter ledger window makes disappear.
- **Compaction needs pointer-map pages**: `PRAGMA auto_vacuum=INCREMENTAL` rides the DSN (`dsn.go`), so fresh databases carry it; an existing file only picks it up through a VACUUM — `cc-otel vacuum` (daemon stopped) does `VACUUM INTO` + verify + rename, keeping `.bak-pre-vacuum-<ts>`. Until then `Compact` reports `Enabled=false` and the daily log says `compaction skipped`. Never run a full online `VACUUM`: it holds the writer for minutes and receiver inserts exhaust busy_timeout (probe-verified 2026-12-16: the pending pragma reads back as 0 on a non-empty file, and `VACUUM INTO` from that connection propagates mode 2 to the output).
- **Pooled connections are recycled** on file databases (`db.Init`: `SetConnMaxLifetime(30m)` + `SetConnMaxIdleTime(5m)`), never on `:memory:` (the connection IS the database — see the pin above). Incident 2026-12-15: a daemon up for 8 days failed a database import and the Codex migration four times with `import_failed: sqlite3: database disk image is malformed` (the UI shows Retry merge for any merge-phase error) while the same file, driver and target merged cleanly from a fresh process; after a plain restart both succeeded. The repo already knew the driver corrupts `import_ledger` pages under mixed pooled read/write (`dbmerge/codex_to_all.go`, `api/import_handler.go`); recycling bounds the lifetime of a drifted connection, it does not fix the driver.
