# antigravity-usage-hook — Implementation Record

- Date: 2026-12-18
- Spec: `docs/internal/design/antigravity-usage-hook.md`
- Status: implemented & verified (uncommitted)

## Tasks Completed

1. **Task 1 — `scripts/antigravity-usage-hook.py`**:
   - Implemented single-file zero-dependency Python 3 bridge (`PostInvocation` + `Stop` hook entry, detached `--send` worker, `--install` / `--uninstall` / `--replay-failed` / `--backfill`).
   - Enforced 3-layer Antigravity-only guard (`is_antigravity_payload`, `_match_brain_conversation`, `is_antigravity_step`) rejecting snake_case payloads, vanilla Gemini CLI paths, and `..` path traversal.
   - Stripped prompt/tool text immediately (`_sanitize_spool_payload`), decoded stdin as UTF-8 bytes regardless of Windows codepage, added per-conversation file locks under `~/.gemini/state/cc-otel-hook/`, extracted per-step `model`, and committed cursors only after HTTP `2xx` with `partialSuccess.rejectedLogRecords == 0`.
2. **Task 2 — `scripts/antigravity-usage-hook_test.py`**:
   - Added 8 unit and concurrency tests covering App/IDE/CLI acceptance, rejection of Claude/CodeBuddy/Gemini-CLI/traversal payloads, `codex` service-name guard, UTF-8 decoding under GBK locale + subprocess without `PYTHONUTF8`, per-step model extraction + partial-line boundary, cursor retention on 4xx, concurrent `PostInvocation` + `Stop` locking, and `install_hooks` / `uninstall_hooks`.
3. **Task 3 — Setup documentation (`skills/otel-setup/`)**:
   - Added `skills/otel-setup/antigravity-setup.md` and registered it in `skills/otel-setup/SKILL.md`.
4. **Task 4 — Bilingual docs & project memory**:
   - Synced `README.md` <-> `README_en-US.md` (Supported Clients table + Antigravity setup section), `CHANGELOG.md` <-> `CHANGELOG_EN.md` (`[Unreleased]` entry), and backfilled `.claude/CLAUDE.md`.
5. **Task 5 — Cross-cutting verification & privacy scrub**:
   - Verified zero `ResourceWarning`s in Python tests, scrubbed a literal path pattern quoted in the spec prose so Gate 2 privacy scans pass cleanly, and verified E2E ingestion against a dev instance (`14318`/`18899`).

## Deviations

- None on architecture or wire behavior. Two quoted rule examples in `docs/internal/design/antigravity-usage-hook.md` were rephrased to avoid triggering the literal regex in `pre-commit` Gate 2.

## Verification Evidence

- `python -B scripts/antigravity-usage-hook_test.py -v`: `Ran 8 tests in 0.92s — OK` (zero warnings).
- `go build ./...`: exited `0`.
- `go test ./...`: all packages passed (`cmd/cc-otel`, `internal/api`, `internal/config`, `internal/cursorimport`, `internal/db`, `internal/dbmerge`, `internal/pricing`, `internal/receiver`, `internal/recompute`, `tools/dsh_ingest`, `tools/merge_bin_global/import_global`, `tools/merge_bin_global/verify_merge`; cached unchanged: `internal/logrotate`, `tools/merge_bin_global/export_bin`, `tools/merge_bin_global/run_merge`).
- Dev E2E (`14318`/`18899`, temp DB): synthetic Claude snake_case payload exited `0` with `{}` and inserted 0 rows; synthetic Antigravity `Stop` payload (`modelName: "auto"`, Chinese `lastUserInput`, step `model: "gemini-4-hydrogen-xhigh"`) landed 1 `api_requests` row (`service_name="antigravity"`, `request_id="agyb-e2e-agy-conv-001-s2"`, `input_tokens=1234`, `cache_read_tokens=789`, `output_tokens=56`).
- Privacy scan (`git diff` + untracked new files) & `gofmt -l cmd internal tools`: zero hits, zero drift.

## Follow-up (2026-12-24): thinking-level suffixes stripped from the reported model

- Spec: the addendum in `docs/internal/design/antigravity-usage-hook.md`.
- `scripts/antigravity-usage-hook.py`: added `MODEL_MODE_SEGMENTS` and `normalize_model`; applied in `map_transcript_steps` to the per-step `model` and to the `modelName` fallback. Wire shape and `request_id` are otherwise unchanged.
- `scripts/antigravity-usage-hook_test.py`: new `test_normalize_model_strips_thinking_levels_only` (the thinking ladder, surrounding whitespace, and names that must survive: `flash`, `lite-preview-06-17`, `-latest`, `auto`, `unknown`, a bare `high`, empty / `None`); the per-step test now expects `gemini-4-neon` / `gemini-4-hydrogen`; the spool test pins that the local spool keeps the raw id while the wire record carries the base model.
- Docs: Antigravity bullets in `README.md` / `README_en-US.md`, the `[Unreleased]` entries in `CHANGELOG.md` / `CHANGELOG_EN.md`, `skills/otel-setup/antigravity-setup.md`, and `.claude/CLAUDE.md`.
- Evidence: `python -B -W error scripts/antigravity-usage-hook_test.py -v` -> `Ran 9 tests ... OK` with zero warnings.
