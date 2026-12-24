# Antigravity Telemetry Setup

Google Antigravity (App, IDE, and `agy` CLI) does not ship a built-in OpenTelemetry exporter. Instead, cc-otel ships a self-contained, zero-dependency Python hook script ([`scripts/antigravity-usage-hook.py`](../../scripts/antigravity-usage-hook.py)) that attaches to Antigravity's `PostInvocation` and `Stop` lifecycle events and forwards usage-only `api_request` OTLP/HTTP JSON records to `:4318/v1/logs`.

## Prerequisites

- cc-otel is running (`cc-otel status`) with `otlp_http_port: 4318` (the default)
- Python 3.8+ (standard library only; no `pip install` needed)

## Configuration

Register the hook in `~/.gemini/config/hooks.json` (Windows: `%USERPROFILE%\.gemini\config\hooks.json`):

```bash
python scripts/antigravity-usage-hook.py --install
```

On Windows, Antigravity executes hook commands through `cmd /c`, so both your Python executable path and the script path must not contain spaces (`--install` rejects paths with spaces upfront rather than writing a broken hook).

Restart Antigravity / `agy` after installing — `hooks.json` is read once at startup, and hooks only fire in trusted workspaces.

To uninstall (keeping a timestamped backup and preserving other hook entries):

```bash
python scripts/antigravity-usage-hook.py --uninstall
```

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `CC_OTEL_OTLP_URL` | `http://127.0.0.1:4318/v1/logs` | Target OTLP/HTTP logs endpoint (use `http://127.0.0.1:14318/v1/logs` for dev) |
| `CC_OTEL_ANTIGRAVITY_SERVICE` | `antigravity` | OTLP Resource `service.name` (values containing `codex` are ignored) |
| `CC_OTEL_HOOK_DEBUG` | unset | Set to `1` to log diagnostics to stderr during manual runs |

## Antigravity-Only & Privacy Guarantees

- **Antigravity-only guard**: the hook rejects payloads unless they carry Antigravity's camelCase fields (`hookEventName`, `conversationId`, `transcriptPath`, `artifactDirectoryPath`) and resolve strictly inside `~/.gemini/antigravity/`, `~/.gemini/antigravity-cli/`, or `~/.gemini/antigravity-ide/`. Snake-case Claude Code / CodeBuddy payloads, vanilla Gemini CLI paths (`.gemini/tmp/`), and `..` traversals exit `0` neutrally (`{}`).
- **Usage numbers only**: prompts (`lastUserInput`) and tool output are stripped immediately; only token counts, model names, timestamps, `conversationId`, and `step_index` are sent. Runtime state (spools and per-conversation cursors) lives under `~/.gemini/state/cc-otel-hook/`.
- **At-least-once safe**: per-conversation cursors commit only after cc-otel answers HTTP `2xx` with zero rejected records, and `request_id = agyb-<conversationId>-s<step_index>` deduplicates retries on cc-otel's partial unique index.

## Maintenance Commands

```bash
# Retry failed spools after temporary receiver downtime
python scripts/antigravity-usage-hook.py --replay-failed

# Backfill unsent steps from existing Antigravity transcripts
python scripts/antigravity-usage-hook.py --backfill
```

## Differences from Claude Code

- **Cost shows `$0` by default**: Antigravity is subscription-based and reports no `cost_usd`, and the bundled pricing seed ships no Gemini entries. To display estimated API cost, add per-model rates in the Web UI Pricing Table modal (or `pricing:` in `cc-otel.yaml`) and click ↻ 重算历史.
- **Model names carry no thinking level**: Antigravity appends the thinking level to the model id (`gemini-3.8-flash-high`, `gemini-4-neon-xhigh`). The hook strips the trailing `-minimal` / `-low` / `-high` / `-medium` / `-xhigh` segment (whole-segment match only) and reports the base model (`gemini-3.8-flash`), so one Pricing Table entry covers every level and the dashboard shows one row per model.
- **Duration is turn-to-turn**: transcript timestamps have 1-second resolution, so `duration_ms` measures elapsed time from the previous model step (`0` for the first step of a conversation); `ttft_ms` stays `0`.
