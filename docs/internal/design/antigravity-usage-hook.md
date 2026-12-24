# antigravity-usage-hook — Antigravity-Only Usage Hook for cc-otel

- Date: 2026-12-18
- Author: Antigravity + Operator
- Status: approved
- Triage: feature (new client integration script + bilingual docs; no Go server/schema/pricing changes)

## Problem (user-visible)

Antigravity (App, IDE, and `agy` CLI) has no native OTLP exporter. Currently, the operator's working bridge lives outside this repository in a standalone local folder with accumulated local state/logs and personal paths. We want to bring a clean, **sanitized** (no personal paths, usernames, or private logs) Antigravity usage hook into `cc-otel` (mirroring `scripts/codebuddy-usage-hook.js`), **restricted so only Antigravity can invoke/use it**.

## Facts found (each verified)

- `internal/receiver/http.go:69-85`, `internal/receiver/http.go:142-154`: OTLP/HTTP `:4318` exposes `/v1/logs`, `/v1/traces`, `/v1/metrics`, decodes OTLP JSON (`protojson`), supports gzip (`ReadOTLPBody` at `:39-59`), and executes storage under `context.WithoutCancel` so short-lived hook/CLI processes do not cancel writes on disconnect.
- `internal/receiver/receiver.go:114-151`, `:346-351`: Any OTLP log record with `service.name` not containing `"codex"` and not from DSH enters the Claude Code path; `event.name = "api_request"` inserts into `api_requests` and deduplicates via the partial unique index on `request_id`.
- `internal/receiver/receiver.go:132-138`: For non-`claude-code` services (e.g., `antigravity`), `IsUpstreamAuthoritative` is false, so `cc-otel` looks up the model in `model_pricing` and leaves `cost_usd` at `0` when absent (verified in `internal/pricing/embed/seed.json`: zero `gemini` entries).
- `scripts/codebuddy-usage-hook.js:1-244`: Existing precedent in `cc-otel` — a single zero-dependency script under `scripts/` that reads hook `stdin`, stores per-session cursors outside the repo (`~/.codebuddy/state/cc-otel-hook/`), extracts only numeric usage counts (no prompts or tool I/O), posts OTLP/HTTP JSON to `http://127.0.0.1:4318/v1/logs`, advances the cursor only on HTTP 2xx (`:235-237`), and always exits `0` on failure so it never breaks an agent turn.
- `skills/otel-setup/SKILL.md:123-138`: Existing multi-client setup index (Codex, opencode, DeepSeek Harness) alongside per-tool setup guides.
- `.agents/skills/pre-commit/SKILL.md:36-47`: Gate 2 strictly forbids real usernames, hardcoded home-directory paths, keys, or machine-local secrets in git diffs.
- Antigravity hook contract (verified in `~/.gemini/antigravity/builtin/skills/agy-customizations/docs/hooks.md:146-188` and live `hooks.json` payloads):
  - Hooks are configured in `~/.gemini/config/hooks.json` (or workspace `.agents/hooks.json`) and invoked via `sh -c` / `cmd /c` with camelCase JSON on `stdin`.
  - Payloads include `conversationId`, `hookEventName` (`PostInvocation`, `Stop`, `PostToolUse`, etc.), `modelName`, `artifactDirectoryPath`, and `transcriptPath` pointing under `.gemini/antigravity/`, `.gemini/antigravity-cli/`, or `.gemini/antigravity-ide/`.
  - Token counts (`input_tokens`, `output_tokens`, `cache_read_tokens`) and per-step `model` are persisted only in `transcript_full.jsonl` / `transcript.jsonl` on `PLANNER_RESPONSE` lines (`step_index`, `source: "MODEL"`, `type: "PLANNER_RESPONSE"`, `status: "DONE"`).
  - Windows `cmd /c` spawns Python without `PYTHONUTF8=1`, so `sys.stdin.read()` defaults to `gbk` and corrupts/drops UTF-8 payloads unless raw bytes are decoded as UTF-8.

## Options considered

| Option | Mechanism | Antigravity-only guard | Blast radius / Pros & Cons |
|---|---|---|---|
| **Option A (Recommended): Single-file `scripts/antigravity-usage-hook.py` + tests + setup doc** | Self-contained zero-dependency Python 3 script under `scripts/` (self-detaches `--send <spool>` on hook events; also supports `--install`, `--uninstall`, `--replay-failed`, `--backfill`). Runtime state stays under `~/.gemini/state/cc-otel-hook/`. | 3-layer guard: (1) requires Antigravity camelCase hook schema (`hookEventName`, `conversationId`, `transcriptPath`, `artifactDirectoryPath`), rejecting snake_case Claude/CodeBuddy payloads; (2) requires resolved `transcriptPath` & `artifactDirectoryPath` to reside inside `.gemini/antigravity/`, `.gemini/antigravity-cli/`, or `.gemini/antigravity-ide/` with no `..` traversal; (3) transcript parser accepts only Antigravity step rows (`step_index` + `PLANNER_RESPONSE`/`MODEL`). | Zero Go/UI blast radius. Matches `scripts/codebuddy-usage-hook.js` single-file pattern. Cleanly decoupled from the operator's standalone local bridge and its state. |
| **Option B: Multi-file package under `scripts/antigravity-otel-bridge/`** | Port `bridge.py`, `sender.py`, `events.py`, `otlp.py`, `config.py`, `install.py` into a subfolder of `scripts/`. | Same 3-layer guard. | Harder to copy/install as a standalone hook script; duplicates structure relative to `scripts/codebuddy-usage-hook.js`. |
| **Option C: Docs-only pointer without shipping script** | Document `~/.gemini/config/hooks.json` format in `skills/otel-setup/`. | N/A | Does not satisfy adding the hook script to `cc-otel`. |

## Decision

Choose **Option A**: add a single, zero-dependency, sanitized `scripts/antigravity-usage-hook.py` with unit tests (`scripts/antigravity-usage-hook_test.py`), plus `skills/otel-setup/antigravity-setup.md` and bilingual documentation updates (`README.md`, `README_en-US.md`, `CHANGELOG.md`, `CHANGELOG_EN.md`, `skills/otel-setup/SKILL.md`, `.claude/CLAUDE.md`).

Key design choices inside Option A:

1. **Antigravity-only enforcement (runtime + path isolation)**:
   - Reject any stdin payload lacking Antigravity's camelCase fields (`hookEventName` in `{"PostInvocation", "Stop"}`, non-empty `conversationId`, `transcriptPath`, `artifactDirectoryPath`). Any Claude Code / CodeBuddy / Cursor / generic payload (or snake_case `session_id` / `transcript_path`) exits `0` neutrally (`{}`) without sending or reading anything.
   - Require both `transcriptPath` and `artifactDirectoryPath` to resolve strictly inside `<home>/.gemini/antigravity*/brain/<conversationId>/...` (only `antigravity`, `antigravity-cli`, `antigravity-ide` directory names allowed, checked via `os.path.realpath` / prefix check to block traversal and exclude vanilla Gemini CLI `.gemini/tmp/`).
   - Parse only Antigravity transcript step objects (`"input_tokens" in obj` AND (`obj.get("type") == "PLANNER_RESPONSE"` or `obj.get("source") == "MODEL"` or `"step_index" in obj`)).
   - Guard `CC_OTEL_ANTIGRAVITY_SERVICE` (default `"antigravity"`) against empty values or `"codex"` substrings.
2. **Privacy & sanitization (`脱敏`)**:
   - Extract **only** token counts, timestamps, model name, `conversationId`, and `step_index` — never log `lastUserInput`, prompts, tool calls, tool results, or quota snapshots to disk.
   - Store operational state (spool/cursors/failed) exclusively under `~/.gemini/state/cc-otel-hook/` (never inside the `cc-otel` repo).
   - Zero hardcoded user paths, usernames, personal UUIDs, or project names anywhere in code, tests, or docs (use `~` / `%USERPROFILE%` / `os.path.expanduser("~")`).
3. **Hook scope & reliability**:
   - Register `PostInvocation` and `Stop` (skipping noisy per-tool `PostToolUse`, which carries no token usage and spawns extra Python processes on every tool call).
   - Retain all fixes verified on the local bridge: UTF-8 `sys.stdin.buffer` reading, per-conversation file locks (`msvcrt.locking` / `fcntl.flock`), newline-safe transcript reading, per-step `model` attribution, and committing the cursor **only after** HTTP `2xx` with `partialSuccess.rejectedLogRecords == 0`.

## Task list

1. Create `scripts/antigravity-usage-hook.py` (hook entry, detached `--send` worker, `--install` / `--uninstall` / `--replay-failed` / `--backfill`, Antigravity-only guards, per-session locked cursors, UTF-8 stdin handling).
2. Create `scripts/antigravity-usage-hook_test.py` (`unittest` covering Antigravity-only rejection of Claude/CodeBuddy/Gemini-CLI/traversal payloads, UTF-8 stdin under GBK locale, per-step model extraction, newline boundary handling, cursor commit only on 2xx, and concurrent `PostInvocation` + `Stop` locking).
3. Add `skills/otel-setup/antigravity-setup.md` and link it from `skills/otel-setup/SKILL.md`.
4. Sync bilingual docs per `document` skill: `README.md` <-> `README_en-US.md`, `CHANGELOG.md` <-> `CHANGELOG_EN.md`, and `.claude/CLAUDE.md`.
5. Run verification gates (`python scripts/antigravity-usage-hook_test.py -v`, `go build ./...`, `go test ./...`, dev `:14318` end-to-end synthetic check, privacy grep scan, bilingual doc parity grep).

## Verification plan

- Unit tests: `python scripts/antigravity-usage-hook_test.py -v` passes all cases.
- Dev receiver E2E: start dev daemon on `14317`/`14318`/`18899` (`bin/cc-otel-dev.yaml`), feed a synthetic Antigravity payload + temp transcript under a mocked `.gemini/antigravity/brain/...` path with `CC_OTEL_OTLP_URL=http://127.0.0.1:14318/v1/logs`, verify `api_requests` row via `http://127.0.0.1:18899/api/requests`, verify non-Antigravity payload is ignored, then stop dev daemon and remove test artifacts.
- Privacy & repo checks: `git diff` passes `pre-commit` Gate 1 & Gate 2 scans (zero real usernames, zero hardcoded home paths, zero secrets); `go build ./...` and `go test ./...` stay green.

## Rollback

Revert/remove the new files (`scripts/antigravity-usage-hook.py`, `scripts/antigravity-usage-hook_test.py`, `skills/otel-setup/antigravity-setup.md`, `docs/internal/design/antigravity-usage-hook.md`) and doc edits; local `~/.gemini/config/hooks.json` can always be switched back or uninstalled via `--uninstall`.

## Addendum (2026-12-24): strip thinking-level suffixes from the model

Operator request before the first release: Antigravity bakes the thinking level into the model id (`gemini-3.8-flash-high`, `gemini-3.8-flash-low`, `gemini-4-neon-xhigh`), so one model reached the dashboard as several rows and missed any Pricing Table entry added for the base model. The wire must carry `gemini-4-neon`, not `gemini-4-neon-xhigh`.

- `normalize_model(raw)` strips trailing whole segments listed in `MODEL_MODE_SEGMENTS = ("minimal", "low", "medium", "high", "xhigh")` in a loop: the thinking ladder seen in transcripts (`low` / `medium` / `high`) plus `xhigh` and `minimal`. Name parts such as `flash`, `lite` or `preview` are never touched. Same approach as `internal/cursorimport.NormalizeCursorModel`, kept inside the hook (no Go change) because the receiver stores `attrs["model"]` verbatim.
- Applied at the single point where the wire record is composed (`map_transcript_steps`), to both the per-step `model` and the payload `modelName` fallback. The local spool keeps the raw id; `request_id = agyb-<conversationId>-s<step_index>` carries no model name, so dedup is unaffected.
- Cursor-only segments (`thinking`, `fast`, `max`) are deliberately not stripped: none was observed in Antigravity transcripts, and whether `-thinking` belongs to a real Claude id there is unverified.
- Out of scope: persisting the level as its own attribute or column (the receiver persists a fixed attribute set and the dashboard has no such dimension), and renaming rows ingested before this change — they keep their suffixed names.

