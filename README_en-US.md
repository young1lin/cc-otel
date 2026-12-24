[Chinese Documentation](./README.md)

[![Claude Plugin](https://img.shields.io/badge/Claude_Code-Plugin-blueviolet)](https://github.com/young1lin/cc-otel)
[![Go Version](https://img.shields.io/badge/Go-1.25+-00ADD8?style=flat&logo=go)](https://golang.org/)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/young1lin/cc-otel)](https://github.com/young1lin/cc-otel/releases)
[![Coverage](https://codecov.io/gh/young1lin/cc-otel/branch/main/graph/badge.svg)](https://codecov.io/gh/young1lin/cc-otel)
[![Go Report Card](https://goreportcard.com/badge/github.com/young1lin/cc-otel)](https://goreportcard.com/report/github.com/young1lin/cc-otel)
[![Test](https://github.com/young1lin/cc-otel/actions/workflows/test.yml/badge.svg)](https://github.com/young1lin/cc-otel/actions/workflows/test.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue)](https://github.com/young1lin/cc-otel/releases)
[![Downloads](https://img.shields.io/github/downloads/young1lin/cc-otel/total)](https://github.com/young1lin/cc-otel/releases)

# CC-OTEL

Self-hosted multi-client token monitor: an OTLP receiver + Web dashboard for **Claude Code / Codex / opencode / DeepSeek Harness** token usage and cost. All clients share one cc-otel instance; the dashboard attributes every row by source.

## Docs

- [Design notes (why / how to change safely)](./docs/DESIGN_EN.md)
- [Changelog (version changes)](./CHANGELOG_EN.md)
- [Claude Code OTEL event reference](./docs/otel-events.md)

**Dark**
![Dashboard Dark](./assets/images/ScreenshotDark.png)

**Light**
![Dashboard Light](./assets/images/ScreenshotLight.png)

## Why

Claude Code, Codex, opencode and DeepSeek Harness all have built-in OpenTelemetry support, but viewing the data requires setting up Grafana, Prometheus, or a third-party SaaS. **CC-OTEL** is a single binary that receives OTLP telemetry, stores it in SQLite, and serves a web dashboard -- no external dependencies, no complex setup.

## Architecture

```
Claude Code / Codex ──OTLP gRPC(:4317)──┐
                                        ├──> cc-otel ──> SQLite
opencode / DSH ──OTLP/HTTP(:4318)───────┘        |
                                            Web UI <── Browser (localhost:8899)
```

## Features

- **Multi-client ingestion** -- Claude Code / Codex / opencode / DeepSeek Harness on one instance, attributed by source (see table below)
- **Dual OTLP transports** -- gRPC (`:4317`) + OTLP/HTTP (`:4318`), one ingestion path
- **Web dashboard** -- token usage, cost breakdown, cache hit rate, per-model stats
- **Metric tabs + model ranking** -- the Cost / Tokens / Requests tabs drive the main chart (the selected tab is the chart metric, with the change against the previous window); the Models ranking below sorts by that metric, and clicking a bar or a ranking row isolates one model
- **Live updates** -- SSE push when new data arrives
- **Dark / light theme** -- auto-detects system preference; the Dark / Light segment in the sidebar footer overrides it
- **Date ranges** -- Today (the dropdown lists the last few days), 7 Days, 30 Days, All Time, or a custom range
- **Long histories** -- Day / Week / Month grain from 60 days on; compact slots draw only the models active in each bucket, the chart pages by readable capacity with ‹ ›, and a History navigator below it drags and resizes the window
- **Day heatmaps** -- the Activity strip at the top of the Overview and the sidebar's Data › Calendar dialog, coloured by Cost / Tokens / Requests; clicking a day opens it
- **Session tracking** -- per-session cost and token aggregation
- **Clients panel** -- per-client (OTLP `service.name`) tokens / cost / requests / hit rate, read from the never-pruned `api_requests` ledger for full history; click a row to expand a **per-model** breakdown for that client (sorted by total tokens, with share), lazy-loaded for the current time range

![Clients panel -- every client in the unified view](./assets/images/clients.png)
- **Hour of Day pivot** -- the whole range folded into 24 hour-of-day buckets with client x model drill-down: pin a model to see who burned it, pin a client to see what it burned, pin both for a single-series detail
- **Pagination jump** -- type a page number to land anywhere in long tables (Requests etc.)
- **Token rate chart (Rate)** -- per-model Out/Total tok/s over time (weighted / average, 5–60 min buckets; up to 7 days)
- **Online database import** -- merge an uploaded `.db` into the running primary DB, no downtime, additive-only
- **Cursor billing import** -- pick Cursor usage-events CSV exports right in the import dialog; content-hash dedup makes duplicate/overlapping exports idempotent, rows attributed `service_name "cursor"`
- **Pre-aggregation table** -- query latency < 3ms, handles millions of rows
- **Single binary** -- `go:embed` bundles the web UI, zero runtime dependencies
- **Cross-platform** -- Windows, macOS, Linux

## Supported Clients

| Client | Transport / Port | Setup | Docs |
|--------|-----------------|-------|------|
| **Claude Code** | OTLP gRPC `:4317` | OTEL env vars in `~/.claude/settings.json` (`/cc-otel:setup` does it for you) | [below](#configure-clients) |
| **Codex CLI** | OTLP gRPC `:4317` | `[otel]` block in `~/.codex/config.toml` | [below](#codex-cli) |
| **opencode** | OTLP/HTTP `:4318` | toggle in `opencode.jsonc` + `OTEL_EXPORTER_OTLP_ENDPOINT` env var | [below](#opencode) |
| **DeepSeek Harness** | OTLP/HTTP `:4318` | npm plugin (recommended): `dsh plugin --profile web add @young1lin/dsh-cc-otel`; or `DSH_TELEMETRY_*` env vars / `cordis.patch.yml` | [below](#deepseek-harness-dsh) |
| **Antigravity** | OTLP/HTTP `:4318` (hook) | `python scripts/antigravity-usage-hook.py --install` writes `~/.gemini/config/hooks.json` | [below](#antigravity) |

- Every client shares the same cc-otel instance; the request log's **Source column** labels each row.
- Codex's legacy archive (`codex_*` tables) merges into the unified pool via the one-click migration; live reports are normalized into `api_requests` (`service_name='codex'`) at ingest. The dashboard is **ONE unified view**: metric tabs, charts, Sessions, Requests, Clients, Hour of Day and Rate cover **every client** (Codex included), with the Requests **Source column** and the Clients panel attributing rows by `service.name`. The legacy `?source=` URL parameter is meaningless now and is silently rewritten away.
- Debugging a new client: `go run ./tools/otlp_dump` (both transports, prints without storing; for AI SDK spans it also prints the `would_store_api_request` cc-otel would derive).

## Install

### Claude Code Plugin (recommended)

```bash
/plugin marketplace add young1lin/claude-token-monitor
/plugin install cc-otel@claude-token-monitor
/reload-plugins
/cc-otel:setup
```

### Available Commands

| Command | Description |
|---------|-------------|
| `/cc-otel:setup` | Download binary, configure OTEL env vars, start service |
| `/cc-otel:start` | Start background daemon |
| `/cc-otel:stop` | Stop daemon |
| `/cc-otel:status` | Show service status + today's cost summary |
| `/cc-otel:open` | Open Web dashboard in browser |
| `/cc-otel:report [today\|7d\|30d\|all]` | Generate cost report |

### DeepSeek Harness plugin (npm)

```bash
dsh plugin --profile web add @young1lin/dsh-cc-otel
```

One command, any profile (swap `web` for `tui` / `headless` / custom). `dsh plugin` is a pnpm forwarder; installing the package:

1. picks exactly one platform binary via optionalDependencies (one of `@young1lin/cc-otel-{linux,darwin,win32}-{x64,arm64}`, matched to your OS/CPU);
2. **reports telemetry continuously** — the runtime plugin installs a transparent `llm/stream` listener that pushes one OTLP `api_request` record per settled provider call (tokens, duration, **TTFT**) to the local cc-otel in real time; numbers only, never prompts or tool output, fail-soft to the point of never touching the model call. The bundle patch also pins the native `session-telemetry-otel` row to `DISABLED` (dsh 0.1.5 removed `FULL`, and the native feedback-time full-prefix export would double-count beside the adapter);
3. on profile boot, a runtime plugin version-syncs the binary into `~/.cc-otel` (shared with the Claude Code plugin) and idempotently starts the daemon.

`CC_OTEL_OTLP_URL` redirects the adapter's endpoint; `DSH_TELEMETRY_MODE` / `DSH_TELEMETRY_OTLP_URL` / `DSH_TELEMETRY_DISABLED` govern the native exporter path. Update/remove with `dsh plugin --profile web update|remove @young1lin/dsh-cc-otel`. See the [package docs](./npm/dsh-cc-otel/README.md) and [publishing notes](./npm/README.md).

> **Privacy**: the adapter reports usage and timing numbers only — no prompts, no message content, no tool output, and the traffic stays on localhost. The native `FEEDBACK_ONLY` path (off by default in this bundle) uploads a session's full prefix on explicit feedback; cc-otel still stores tokens/cost only, never bodies.

### From Source

```bash
# Linux / macOS
go build -o cc-otel ./cmd/cc-otel/

# Windows
go build -o cc-otel.exe ./cmd/cc-otel/
```

### From Release

Download the binary for your platform from [Releases](https://github.com/young1lin/cc-otel/releases).

### Install to ~/.cc-otel/

```bash
cc-otel install    # copies binary to ~/.cc-otel/ (all platforms)
cc-otel init       # generates default config in the same directory
```

> **Upgrading from an older version (~/.claude/cc-otel/ → ~/.cc-otel/)**: as of v0.1.0 the install
> directory is independent of Claude Code. The new binary **automatically** moves the whole
> `~/.claude/cc-otel/` directory (config, database, logs) to `~/.cc-otel/` on first run, provided the
> old daemon has been stopped (if files are locked the migration is skipped and retried next run —
> data is never stranded). Upgrade: `cc-otel stop` (old binary) → new binary `cc-otel install && cc-otel start`.

## Run

```bash
cc-otel start      # background daemon
cc-otel status     # show version, PID, ports, today's stats
cc-otel stop       # stop daemon
cc-otel serve      # foreground (debugging)
cc-otel -v         # print version
cc-otel cleanup    # delete old data per retention_days / ledger_retention_days
cc-otel vacuum     # one-time compaction; enables online compaction (stop the daemon first)
```

Open the dashboard: **http://localhost:8899/**

## How It Works

### What is OpenTelemetry?

[OpenTelemetry](https://opentelemetry.io/) (OTEL) is the CNCF observability standard that unifies three telemetry signals:

- **Metrics** -- time-series counters (tokens, cost, request count, ...)
- **Logs / Events** -- structured events (every API request, user prompt, tool result)
- **Traces** -- distributed tracing (beta in Claude Code 0.2.x+)

Claude Code ships an embedded OTEL SDK and exports these signals over **OTLP** (OpenTelemetry Protocol) to any compatible backend. CC-OTEL is a lightweight OTLP backend purpose-built for Claude Code.

### Data Flow

```
┌─────────────────┐   OTLP/gRPC :4317 ┌──────────────────────┐    ┌────────────────────────┐
│  Claude Code    │ ────────────────▶ │  cc-otel             │───▶│  SQLite                │
│  Codex CLI      │                   │  · gRPC :4317        │    │  · api_requests        │
└─────────────────┘                   │  · OTLP/HTTP :4318   │    │  · codex_api_requests  │
┌─────────────────┐   OTLP/HTTP :4318 │    (same Export)     │    │  · daily_model_agg     │
│  opencode       │ ────────────────▶ │  · LogsService       │    │  · codex_daily_model…  │
│  DeepSeek Harness│                  │  · MetricsService    │    └──────────┬─────────────┘
│  (OTEL SDK)     │                   │  · TraceService      │               │
└─────────────────┘                   └──────────┬───────────┘               │
                                                 │ Notify()                  │
                                                 ▼                           │
                                      ┌──────────────────────┐               │
                                      │  Web UI (:8899)      │◀──────────────┘
                                      │  · REST API          │   query
                                      │  · SSE /api/events   │───┐
                                      └──────────────────────┘   │ push
                                                                 ▼
                                                          ┌────────────┐
                                                          │  Browser   │
                                                          └────────────┘
```

### Three Stages

**1. Receive (`internal/receiver/`)**

An embedded gRPC server implementing the official OTLP `LogsService`, `MetricsService`, and `TraceService`:

- Each `claude_code.api_request` log event carries the full detail of one API call (model, tokens, cost, duration, `session.id`, `user.id`, etc. as resource + record attributes) and is written to the `api_requests` table.
- `claude_code.token.usage`, `claude_code.cost.usage` and other metrics are intentionally **not persisted** (redundant with the `api_request` log); the gRPC call is still accepted so clients don't error out.
- Trace spans are mined for `ttft_ms` and back-filled into the matching unified-pool `api_requests` rows; codex's `turn_ttft` event feeds the same column (below).
- **Auto-import + 30-day purge of codex history**: at daemon startup (before the servers bind, inside the single-writer window) the frozen `codex_*` archive is imported through the standard migration engine, with exact row-id ranges recorded (`codex_auto_import_ranges`); installs already migrated by the one-click button take a zero-cost fast path (marker only, no re-import — avoids resurrecting pruned sub-event rows). **30 days after** the import the recorded ranges are deleted, the aggregate rebuilt and the marker flips to purged — the frozen archive itself is never touched and auto-import never runs again (the manual button remains available).
- **Import dialog supports historical Codex backups**: an uploaded file carrying a `codex_*` archive appends the archive mapping after the generic import (modern files) or routes the whole job through the codex→unified mapping (legacy files whose unified-table schema predates AllClient, with an explicit preview warning). Missing archive columns are substituted with typed constants (the ancient `tool_tokens` spelling is aliased), token normalization matches the live path, and re-runs are idempotent.
- `codex.turn_ttft` (turn-level time-to-first-output) is modeled directly: it **fills** `ttft_ms` on the newest zero-TTFT anchor of the same (conversation, model) at or before the event time — the completion's `ttft_ms` attr is an Option (absent for non-streamed/instant responses), so this event is often the only TTFT signal a turn produces; an authoritative completion ttft still wins when present.
- `raw_otlp_events` receives **un-modeled codex event** payloads under a TTL (`sandbox_outcome`, `startup_phase`, ... — the default archive branch); the one-click migration also copies the historical `codex_raw_otlp_events` rows into it (equally TTL-bound). `codex_raw_otlp_events` itself is the frozen pre-merge archive with **no writer** — only the migration reads it. Both keep schema compatibility with existing backfill tools.

**2. Store (`internal/db/`)**

A single-file SQLite database (WAL mode + `busy_timeout`):

- `api_requests` / `codex_api_requests` -- one row per API call, the finest-grained fact table.
- `daily_model_agg` -- pre-aggregated on the insert path by (date × model × client); all chart / detail-table queries hit this one table (`service_name` splits clients, latency < 3 ms). `codex_daily_model_agg` is the frozen pre-merge codex archive.
- `raw_otlp_events` -- raw-event table + background sweeper: `raw_ttl_days` (default 5d) prunes it hourly. `codex_raw_otlp_events` is a frozen archive excluded from the TTL sweep (the migration relies on its freeze semantics); the rest of the detail tables are governed by `retention_days` (default 90d).

Token accounting follows Anthropic's [Prompt caching spec](https://docs.anthropic.com/en/docs/build-with-claude/prompt-caching) precisely: total input side = `input_tokens` + `cache_read_tokens` + `cache_creation_tokens`, surfaced in the UI as three columns (Uncached / Cache Read / Cache Create).

**3. Serve (`internal/api/` + `internal/web/`)**

- REST API: `/api/dashboard`, `/api/daily`, `/api/sessions`, `/api/rate`, `/api/session/rate`, `/api/status`, ...
- SSE: `/api/events` -- every successful insert calls `Broker.Notify()`, which pushes a Server-Sent Event to the browser so charts refresh without polling
- Static assets: bundled with `go:embed` by default; set `CC_OTEL_STATIC_DIR` during local development to serve directly from disk and skip recompilation

### Dual transports: gRPC `:4317` + OTLP/HTTP `:4318`

Both transports run the **same** Export ingestion logic (`internal/receiver/http.go` is a protocol shim, not a second ingestion path) — source routing, cost recompute, dedup, and SSE are identical:

- **gRPC (`:4317`)** -- Claude Code, Codex. Claude Code's gRPC exporter path is the most battle-tested, the protobuf wire format is ~40% smaller than JSON, and HTTP/2 multiplexing keeps export latency low.
- **OTLP/HTTP (`:4318`)** -- clients that cannot speak gRPC: opencode and other Vercel AI SDK apps, DeepSeek Harness (gzip requests are decompressed transparently).

The shim answers per the OTLP spec: it replies in the encoding the client sent (JSON in → JSON out) and **never returns 2xx for data it did not store** — an exporter treats 2xx as delivered and drops the batch.

## Configure Clients

Claude Code must export OTLP via gRPC to CC-OTEL. Add these env vars to `~/.claude/settings.json` under `"env"`:

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "grpc",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "http://localhost:4317",
    "OTEL_METRICS_EXPORTER": "otlp",
    "OTEL_LOGS_EXPORTER": "otlp",
    "no_proxy": "localhost,127.0.0.1"
  }
}
```

> **Important**: only add/update the OTEL keys -- do not overwrite your existing settings. The port should match `otel_port` in `cc-otel.yaml`.

> **⚠️ Proxy users — required**: If you have `http_proxy` / `https_proxy` set (e.g. Clash, V2Ray, or corporate proxies), you **must** also set `no_proxy` to exclude localhost, **otherwise telemetry data will not be received at all**. The OTEL gRPC SDK routes traffic to `localhost:4317` through the proxy, which silently drops the gRPC connection — cc-otel receives nothing. Setting `"no_proxy": "localhost,127.0.0.1"` forces the OTEL exporter to connect directly. `/cc-otel:setup` adds this automatically.

### Codex CLI Setup

cc-otel also supports receiving OpenTelemetry telemetry from OpenAI Codex CLI. Codex shares the same OTLP gRPC port (`:4317`) with Claude Code. cc-otel auto-detects the source via the OTLP Resource `service.name` attribute and writes Codex request rows into the **same unified pool** as Claude Code (`api_requests` / `daily_model_agg`, distinguished by `service_name='codex'`); the legacy `codex_*` tables are a read-only pre-merge archive merged in by the one-click migration.

Add to `~/.codex/config.toml` (backup first, then append — do not overwrite existing config):

```toml
[otel]
environment = "dev"
exporter.otlp-grpc.endpoint = "http://localhost:4317"
trace-exporter.otlp-grpc.endpoint = "http://localhost:4317"
metrics-exporter.otlp-grpc.endpoint = "http://localhost:4317"
```

Start Codex and use normally. Open the dashboard (`http://localhost:8899`) — Codex usage (migrated history + live) renders alongside Claude Code and opencode on the same page: the Requests **Source column** labels the rows `codex`, and the Clients panel gets a codex row. The `environment = "dev"` line above is reported as the OTLP Resource attribute `env`; cc-otel stores it in the same column as Claude Code's `user.id`, so the Requests **User column** tells `dev` / `company` / `staging` / `prod` environments apart. **Codex does not report `cost_usd`** — cc-otel computes it locally from the per-token price table and writes the result into the unified pool's `cost_usd`, so the Cost KPI matches the Claude rows.

### opencode

opencode is built on the Vercel AI SDK, which reports token usage on GenAI **spans** rather than log events. cc-otel reshapes the usage span into the standard `api_request` shape, so opencode data lands in the unified view; the request log's Source column reads `opencode`.

opencode speaks **OTLP/HTTP (`:4318`)** — pointing it at `:4317` will not work. Two steps:

**1. Enable telemetry** (`~/.config/opencode/opencode.jsonc`; on Windows `%USERPROFILE%\.config\opencode\opencode.jsonc`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "experimental": {
    "openTelemetry": true
  }
}
```

**2. Point it at cc-otel** (standard OTel env var, persisted for the user):

```powershell
# Windows
[Environment]::SetEnvironmentVariable('OTEL_EXPORTER_OTLP_ENDPOINT','http://localhost:4318','User')
```

```bash
# macOS / Linux — add to your shell profile
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

> **Use the BASE url, not the full signal path.** The SDK appends `/v1/traces` itself; setting `http://localhost:4318/v1/traces` makes it request `/v1/traces/v1/traces`, which 404s.

Restart opencode and run one model reply; the dashboard's Source column should show `opencode`.

**Differences from Claude Code**:

- opencode **reports no `cost_usd`** — cc-otel always recomputes from the local pricing table. Driving Claude models through opencode requires adding the Claude rows yourself (the bundled seed intentionally ships none), or those rows stay at $0.
- Usage is taken from the leaf span only (`ai.streamText.doStream` / `ai.generateText.doGenerate`); the parent span carries usage too and is ignored — counting both would double every request.
- `request_id` is the hex span id, so exporter retries collapse onto one row.

### DeepSeek Harness (DSH)

cc-otel also receives [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) session telemetry. Two things differ from Claude Code / Codex:

- **It speaks OTLP/HTTP (`:4318`), not gRPC.** DSH uses the OTel JS SDK's HTTP log exporter; the endpoint must be the **full logs path** `/v1/logs`, not just host:port.
- **DSH exports its whole session ledger** (every user/assistant message, tool call, tool result). cc-otel turns only the usage-bearing `assistant/message` records into `api_requests` rows; every other record is **dropped, never stored** — the feedback-triggered full-prefix upload carries complete prompts, command output, and file contents.

DSH's `dsh-base` bundle already ships the `session-telemetry-otel` line, `DISABLED` by default and pointed at DeepSeek's official collector. Three ways to switch it to a local cc-otel:

**Option 0: npm plugin (recommended — one command)**

```bash
dsh plugin --profile web add @young1lin/dsh-cc-otel
```

The plugin installs the telemetry adapter (real-time per-call reporting — the source of continuous statistics since 0.1.5 removed `FULL`), pins the native telemetry row to `DISABLED`, and keeps the daemon alive on profile boot (binaries ship per platform inside the package). See the [install section](#deepseek-harness-plugin-npm).

The manual options below suit machines that must not install npm packages, or setups needing full manual control — user patch layers outrank the plugin's bundle layer, so both can coexist.

**Option 1: environment variables (temporary, one shell)**

```powershell
$env:DSH_TELEMETRY_MODE = "FEEDBACK_ONLY"
$env:DSH_TELEMETRY_OTLP_URL = "http://localhost:4318/v1/logs"
npx @deepseek-ai/dsh web
```

**Option 2: `$DSH_HOME/cordis.patch.yml` (permanent, recommended)**

`$DSH_HOME` defaults to `~/.dsh`. Append this top-level record to that file (do **not** put it inside the existing `insert:` list — it overrides the bundle line by `id`, it is not an insert):

```yaml
- id: session-telemetry-otel
  name: '@deepseek-ai/dsh-session-telemetry-otel'
  config:
    mode: !!js process.env.DSH_TELEMETRY_MODE || 'FEEDBACK_ONLY'
    shutdownTimeoutMillis: 3000
    exporter:
      url: !!js process.env.DSH_TELEMETRY_OTLP_URL ?? 'http://localhost:4318/v1/logs'
      compression: gzip
      timeoutMillis: 1000
    processor:
      scheduledDelayMillis: 10000
      maxQueueSize: 2048
      maxExportBatchSize: 2048
      exportTimeoutMillis: 1500
```

> **Note**: the patch is a **whole-key replacement**, not a deep merge — every field the bundle sets must be restated here, or it silently falls back to the plugin default. Keep `name`: if DSH renames the package, the patch skips with a warning instead of silently sending telemetry back to the official collector. The two `!!js` expressions keep env-var overrides working (e.g. `DSH_TELEMETRY_OTLP_URL=http://localhost:14318/v1/logs` temporarily points at a dev instance).

Verify the composed config with `npx @deepseek-ai/dsh web --dump-config`: exactly **one** `id: session-telemetry-otel` line should appear, with the local URL.

Start DSH and chat normally. Since dsh 0.1.5, `FEEDBACK_ONLY` **does not upload ordinary conversation**: like/dislike a reply or run `/feedback`, and that session's full prefix (seq 0 through the feedback event) uploads once; for continuous statistics backfill from the local session logs with `go run ./tools/dsh_ingest -db ~/.cc-otel/cc-otel.db` (idempotent, safe to re-run). The dashboard's (`http://localhost:8899`) Source column shows `deepseek-harness`.

**Troubleshooting** (ordered by frequency):

| Symptom | Cause |
|---------|-------|
| Chatted but no data | Expected: since 0.1.5 `FEEDBACK_ONLY` uploads nothing for ordinary conversation; only explicit feedback triggers one upload — use `tools/dsh_ingest` for continuous statistics |
| Boot fails with `mode expected "FEEDBACK_ONLY" \| "DISABLED" but got "FULL"` | dsh 0.1.5 removed the `FULL` mode — remove it from the config (every example in this repo is already updated) |
| No data at all | without the patch, `mode` defaults to `DISABLED`; config is read at plugin load — **restart dsh** after changing it |
| No data despite correct config | any non-empty `DSH_TELEMETRY_DISABLED` (including `0` / `false`) vetoes everything |
| Rows appear after a few seconds | batch processor `scheduledDelayMillis: 10000` — up to 10s export delay |
| Only recent rows, no history | DSH hands over from the live boundary where telemetry was enabled; earlier history is not replayed (`tools/dsh_ingest` backfills it from local logs) |
| Cost is $0 | no pricing entry for that model (e.g. `glm-5.x` not yet catalogued) — add it in the Pricing Table, then ↻ 重算历史 |
| Server logs `malformed OTLP payload` | cc-otel too old: DSH always sends `compression: gzip`; decompression needs v0.1.0+ |

> **⚠️ Privacy**: the feedback-triggered upload ships your complete session content (prompts, tool output, file contents) to the endpoint above. cc-otel stores only tokens and cost — no body is persisted (`raw_otlp_events` stays empty) — but the data does traverse the connection; keep it pointed at localhost. `tools/dsh_ingest` reads local files only; nothing leaves the machine.

### Antigravity

Google Antigravity (App, IDE, and `agy` CLI) has no built-in OpenTelemetry exporter. This repository includes a zero-dependency Python hook script, [`scripts/antigravity-usage-hook.py`](./scripts/antigravity-usage-hook.py), that registers on Antigravity's `PostInvocation` and `Stop` lifecycle events, sweeps new model steps from `transcript_full.jsonl` (or `transcript.jsonl`), and posts OTLP/HTTP JSON records to `:4318/v1/logs` (Resource `service.name` defaults to `antigravity`, labeled `antigravity` in the Source column).

**Install (one command):**

```bash
python scripts/antigravity-usage-hook.py --install
```

Restart Antigravity / `agy` so `~/.gemini/config/hooks.json` reloads (hooks fire only in trusted workspaces). On Windows, Antigravity invokes hook commands through `cmd /c`, so neither your Python binary path nor the script path may contain spaces. Run `python scripts/antigravity-usage-hook.py --uninstall` to remove the entry (preserving a backup).

**Antigravity-only guard & privacy:**

- **Three-layer Antigravity-only check**: accepts only Antigravity's camelCase hook payloads (`hookEventName` in `PostInvocation` / `Stop` with `conversationId`, `transcriptPath`, and `artifactDirectoryPath`), enforces path containment inside `~/.gemini/antigravity*` `brain/<conversationId>/` (blocking `..` traversal, vanilla Gemini CLI, Claude Code, and CodeBuddy payloads), and parses only Antigravity step ledger rows.
- **Usage numbers only**: strips `lastUserInput` and tool output immediately before spooling; exports only token counts, model names, timestamps, `conversationId`, and `step_index`. Runtime state (spools and per-conversation cursors) stays under `~/.gemini/state/cc-otel-hook/`, outside the repository.
- **Model names without the thinking level**: Antigravity bakes the thinking level into the model id (`gemini-3.8-flash-high`, `gemini-4-neon-xhigh`). Before sending, the hook strips the trailing `-minimal` / `-low` / `-medium` / `-high` / `-xhigh` level segment (whole-segment match only, so name parts such as `flash` or `lite` are untouched) and reports the base model `gemini-3.8-flash`, keeping one model on one dashboard and pricing-table row; `request_id` carries no model name, so deduplication is unaffected.
- **Idempotent & fail-safe**: per-conversation cursors advance only after HTTP `2xx` with zero rejected records, and `request_id = agyb-<conversationId>-s<step_index>` deduplicates retries on cc-otel's unique index; `--replay-failed` retries failed spools and `--backfill` sweeps existing transcripts. Set `CC_OTEL_OTLP_URL` to override the endpoint (e.g., `http://127.0.0.1:14318/v1/logs` for dev).
- **Cost**: Antigravity is subscription-based and the bundled pricing seed ships no Gemini entries, so cost shows `$0` by default; add per-model rates in the Web UI Pricing Table and click ↻ Recompute history if you want estimated API costs. See [`skills/otel-setup/antigravity-setup.md`](./skills/otel-setup/antigravity-setup.md).

## Pricing table & non-Claude cost recompute

cc-otel ships with a price snapshot derived from [BerriAI/litellm](https://github.com/BerriAI/litellm) (GPT / GLM / DeepSeek / Kimi / Qwen / …). The first start seeds it into the `model_pricing` table. **The price table is purely manual now — there is no scheduled remote refresh.** Lookups follow this priority:

1. **`pricing:` in `cc-otel.yaml`** (user override, highest)
2. **SQLite `model_pricing` table** (canonical store, survives restarts)

To change a price: open the Web UI (sidebar **Data › Pricing**) and add/edit/delete rows directly — saves take effect immediately. Click the in-row 💡 to look up a single model on OpenRouter on demand and prefill its prices. After a price change, click ↻ 重算历史 to trigger a server-side full recompute (status tracked, survives page refresh).

Recompute follows a single rule:

- `model` starts with `claude-` (case-insensitive) → trust the `cost_usd` Claude Code already reported (Anthropic owns the canonical Claude prices).
- Everything else → recompute locally from token counts.

This corrects two situations: Codex (`gpt-5-codex`, etc.) records that previously stored `cost_usd = 0`, and GLM/DeepSeek/Kimi traffic that flowed through an Anthropic-compatible reverse proxy and was therefore priced like Sonnet/Opus.

Debug: `GET /api/pricing/lookup?model=glm-4.6` shows the resolved entry and match strategy. The Status popup's **Pricing Table** row shows the last recompute result.

Backfilling history:

```bash
# dry-run first
go run ./tools/recompute_cost --db ~/.cc-otel/cc-otel.db --table both
# review the per-model delta, then apply
go run ./tools/recompute_cost --db ~/.cc-otel/cc-otel.db --table both --apply
```

## Online database import

Merge a `.db` file into the live primary database **without stopping the process or replacing any file**. The target stays online in WAL mode; the uploaded database is opened read-only and never attached to the writable connection. The merge is additive only — only rows missing from the target are inserted, duplicates keep the target's version, and an import ledger makes re-upload / retry safe with no double writes.

Click **Import database** at the top of the Web UI and pick a `.db` file: schema precheck → preview new / duplicate rows → confirm → live progress → result. Endpoints: `/api/import{,/inspect,/start,/status}`.

> Handy for merging another machine's `cc-otel.db` in — no downtime, no CLI merge tool. Single-file limit 2 GB; compatibility-only tables like `codex_events` are skipped automatically.

### Cursor billing import

The **Cursor usage import** card at the bottom of the same dialog (with Cursor's official 2D mark) imports Cursor usage-events CSV exports into the unified pool:

- Pick one or many `.csv` files (month slices, duplicate downloads — all fine) and click **Import Cursor CSV**; zero-token rows are skipped by default, with an opt-in checkbox to keep them.
- Each row derives a content-hash `request_id` (`cursor-<sha256[:16]>`) — overlapping months, duplicate files, and repeated imports deduplicate automatically; only missing rows land.
- The four token columns map 1:1 onto cc-otel's semantics (Input w/o Cache Write = Uncached, Input w/ Cache Write = Cache Create, Cache Read, Output).
- Model names land as base identities: Cursor's tier suffixes (fast / max / thinking / xhigh / high / medium / low) and the `cursor-` prefix are stripped automatically (`gpt-5.1-codex-max` → `gpt-5.1-codex`); real product names like `grok-code-fast-1` are untouched.
- Rows are attributed `service_name "cursor"` — the Clients panel and Source column pick them up automatically; Cloud Agent rows group under a `cursor-agent-<id>` session.
- Cost follows the Cursor export (Included / Free = $0); "↻ recompute history" never rewrites these rows.

Endpoints: `GET /api/cursor/import` (status polling) / `POST /api/cursor/import` (multipart `files`, optional `keep_zero`); shares the one-writer gate with the DB import and Codex migration (409 on overlap).

## Configuration

CC-OTEL resolves its data directory in this order (see `defaultDataDir` in `internal/config/config.go`):

1. **`./bin/`** -- if the executable lives in a directory named `bin` (dev mode).
2. **`~/.cc-otel/`** -- otherwise this directory is used (auto-created if missing); on first run it automatically migrates a pre-v0.1.0 `~/.claude/cc-otel/` install wholesale.
3. **`.`** -- final fallback, used only when the home directory can't be resolved.

All files (binary, config, DB, PID, log) live in the same directory:

```
~/.cc-otel/
├── cc-otel(.exe)    # executable
├── cc-otel.yaml     # config
├── cc-otel.db       # SQLite database
├── cc-otel.pid      # daemon PID
└── cc-otel.log      # log file
```

Environment variable overrides (highest priority):

| Variable | Description | Default |
|----------|-------------|---------|
| `CC_OTEL_OTEL_PORT` | OTLP gRPC receiver port | `4317` |
| `CC_OTEL_OTLP_HTTP_PORT` | OTLP/HTTP receiver port (`0` disables) | `4318` |
| `CC_OTEL_WEB_PORT` | Web UI port | `8899` |
| `CC_OTEL_DB_PATH` | SQLite database path | `~/.cc-otel/cc-otel.db` |
| `CC_OTEL_OPENROUTER_BASE_URL` | OpenRouter API base URL for pricing suggestions (mirror / self-hosted gateway; empty = official) | `https://openrouter.ai/api/v1` |

### Data Retention

cc-otel runs two independent cleanups:

```yaml
bind_host: 127.0.0.1  # Listen address. Default 127.0.0.1 (localhost only); set 0.0.0.0 to listen on all interfaces (LAN). ⚠️ No built-in auth — front it with a proxy/firewall before exposing; the Host allowlist guard disables itself on 0.0.0.0
retention_days: 90    # retention cap in days; 0 = keep forever. Prunes events / *_events (raw archives exempt); api_requests detail and daily_model_agg aggregates are never pruned (All-time views stay complete)
raw_ttl_days: 5       # cap on raw_otlp_events in days; 0 = keep forever. codex_raw_otlp_events is a frozen archive excluded from this sweep
ledger_retention_days: 30  # cap on the import_ledger audit table in days; 0 = keep forever. Dedup never reads it; only the Cursor tab's import history depends on it
```

- `retention_days` (default 90) is consumed by `cc-otel cleanup` and the periodic prune.
- `raw_ttl_days` (default 5) is consumed by a separate hourly sweeper, because the raw tables dominate disk usage.
- `retention_days` and `ledger_retention_days` are enforced by the **maintenance loop at boot and every 24 h** (previously boot-only, so a long-running daemon never pruned), followed by online compaction: stepped `incremental_vacuum` + WAL TRUNCATE. Existing databases must run `cc-otel vacuum` once while stopped before they actually shrink; fresh databases carry the mode from the start.

### Listen address (bind_host)

All three listeners (OTLP gRPC `:4317` / OTLP-HTTP `:4318` / Web UI `:8899`) share `bind_host`, which **defaults to `127.0.0.1` — reachable from this machine only**. To let other machines on your LAN report telemetry or view the dashboard, set it to `0.0.0.0`:

```yaml
bind_host: 0.0.0.0
```

The security posture switches with the address:

- `127.0.0.1` (default): web endpoints enforce a **Host allowlist** accepting only `Host: 127.0.0.1 / localhost / [::1]` (anti DNS-rebinding); mutations are additionally same-origin guarded.
- `0.0.0.0`: the Host allowlist disables itself (valid Hosts are no longer enumerable); the same-origin guard remains. **cc-otel has no built-in auth** — put an authenticating reverse proxy in front or restrict source IPs with a firewall before exposing it to untrusted networks.
- `bind_host` is yaml-only (no environment variable); empty/omitted falls back to `127.0.0.1`.

> **v0.1.4 → v0.1.5 upgrade note**: older versions listened on `0.0.0.0` (all interfaces); the default is now loopback-only. Deployments that previously received cross-machine traffic or were accessed remotely will silently go dark after upgrading — add `bind_host: 0.0.0.0` to restore that.

## Web UI

![Web UI](./assets/images/ScreenshotDark.png)

### Sidebar and status indicator

The collapsible sidebar on the left (**Ctrl+Alt+B** or the button in the brand row; a drawer on phones) holds **Views** — Overview / Sessions / Requests / Clients / Rate as full pages — and **Data** — Calendar / Pricing / Import, which open their dialogs. The green dot + `Live` in the sidebar footer means the SSE stream is connected; click it to open the **Server Status** panel showing DB health, OTLP receiver status, and endpoints.

### Metric tabs

The Cost / Tokens / Requests tabs under the page header select the main chart's metric. Each tab shows the range total, the change against the previous window of equal length (none on All time) and one context line: Cost gives `$/day · $/request`; Tokens folds in the former Input / Output / Cache Hit cards — the cache-hit ring, the `cache read / uncached / cache create / output` composition bar and `Input X (incl. cache) · Output Y`; Requests gives requests per day and tokens per request. In the Tokens tab Total = Input + Output, and Input is still `total_input_tokens` (cache read included).

### Views

| View | Description |
|-------|-------------|
| **Overview** | The **Activity** day heatmap on top (follows the selected metric; click a day to open it); the metric tabs; the by-model chart — compact slots draw only the models with usage in each bucket, Day / Week / Month grain from 60 days on, capacity windowing with ‹ ›, and a **History** navigator under the chart whenever the range is windowed (an area thumbnail of the whole range: drag the window, pull an edge to resize, or focus it and use `+` / `-` and the arrow keys); the **Models** ranking sorted by the selected metric, where clicking a row isolates that model in the chart (a focus chip clears it), beside a Clients mini card and the latest requests; at the bottom the detail card follows the grain (Daily / Weekly / Monthly detail) with a By date / **Hour of day** switch and a model filter — Hour of day folds the whole range into 24 hour buckets; single-day views keep the Intraday per-bucket bar chart (5 / 10 / 15 / 30 / 60 min, up to 7 days) |
| **Sessions** | Per-session Cost / Token aggregates |
| **Clients** | Per-`service.name` totals with client search: token composition, requests, cost, hit rate, model count, active span and share bar, covering every client including Codex; click a row to expand the per-model breakdown for that client |
| **Requests** | Per-model duration and **Out tok/s (avg / weighted)** summary; per-request list with TTFT; pagination bar with page-number jump |
| **Rate** | Per-model **Token Rate over Time** line chart; Weighted / Avg, Output / Total tok/s, 5 / 15 / 30 / 60 min buckets; click legend to solo one model (**All models** to restore) |

`duration_ms` is API request time only (excludes local tool execution), so tok/s reflects model output throughput. Multi-day views break lines at calendar-day boundaries; switching the date range defaults to **Today → 5 min**, **multi-day → 30 min** (overridable).

## Update

### Update Plugin (commands and skills)

```bash
/plugin update cc-otel@claude-token-monitor
```

### Update the dsh plugin (npm)

```bash
dsh plugin --profile web update @young1lin/dsh-cc-otel
```

On profile boot the runtime plugin version-syncs the binary into `~/.cc-otel` **upwards only**: `install` + daemon restart happens solely when the bundled version is strictly newer; a newer installed binary (e.g. a manual dev deploy) or an unparseable version is left untouched with a log line. Each boot also runs a self-update check (throttled to once per 24h by default): when a newer `@young1lin/dsh-cc-otel` exists on npm, this section's command runs automatically (`pluginAutoUpdate: false` warns instead of installing, `updateCheckHours: 0` disables the check). It shares the `~/.cc-otel` install with the Claude Code plugin — whichever channel upgrades last wins, and both keep working.

### Update Binary

`/cc-otel:setup` downloads the latest release only when nothing is installed; an existing install is kept (use `--force` to reinstall), so it never downgrades a newer installed binary.

Or manually:

```bash
# Check current version
~/.cc-otel/cc-otel -v

# Force re-install
/cc-otel:setup --force
```

> **v0.1.0 upgrade note**: the install directory moved from `~/.claude/cc-otel/` to `~/.cc-otel/`. Stop the old
> daemon, then `install` + `start` with the new binary — the directory migration (database included) is
> automatic; see the [Install](#install-to-cc-otel) section.

## Development

```bash
make build       # build with version injection
make test        # run all tests
make coverage    # generate coverage report
make vet         # go vet
```

For frontend development without rebuilding:

```bash
CC_OTEL_STATIC_DIR=internal/web/static cc-otel serve
```

## License

[MIT](LICENSE)
