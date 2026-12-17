# events-table-retire — stop storing Claude Code lifecycle events in `events`

Date: 2026-12-16  
Author: lead (dsh agent)  
Status: draft

## Problem (user-visible)

Claude Code emits lifecycle events that the dashboard never shows (assistant_response, plugin_loaded, mcp_server_connection, compaction, hook_execution_*, internal_error, ...). The receiver stores every one of them in the `events` table. Nothing reads that table: there is not a single query against it in the repository, so the rows are pure write-only weight that every retention sweep and every DB import has to carry.

Production measured 2026-12-16 (read-only, `dbstat`): 46,482 rows over the 90-day retention window = 17.2 MiB (11.7 MiB table + 5.5 MiB indexes), about 100-560 rows per day, so the steady state is always ~17 MiB. On the user's decision the table was emptied during the 2026-12-16 purge (0 rows now). Without a code change it grows back within 90 days.

Goal: stop writing, remove the dead schema, keep every other ingestion and import path byte-for-byte unchanged.

Class: **data-layer** (schema + ingestion + import) — rehearsal is mandatory.

## Facts found (file:line, each verified 2026-12-16)

1. Writer. `internal/receiver/receiver.go:141-177` routes each parsed event by `event_name`: five names go to dedicated tables (api_request, user_prompt, tool_decision, tool_result, api_error); the `default:` branch (`:172-176`) calls `Repository.InsertEvent`. `InsertEvent` is `internal/db/repository.go:720-745`, the only `INSERT INTO events` in the repo (`:726`).
2. Readers. None. `FROM events` / `JOIN events` has zero matches repo-wide in Go, JS, TS and SQL (tests excluded). The only other access is the retention DELETE.
3. Retention. `internal/db/repository.go:1715-1722` lists `events` in `tsTable` (Cleanup). A Cleanup error is logged and swallowed by the maintenance loop (`cmd/cc-otel/main.go:815-818`) but is fatal for the `cc-otel cleanup` subcommand (`:867`).
4. Schema. `internal/db/db.go:212` ff. `CREATE TABLE IF NOT EXISTS events (...)`; indexes `idx_events_time`, `idx_events_session`, `idx_events_name`, `idx_events_prompt` at `db.go:319-322`.
5. Import pipeline. Registry entry `internal/dbmerge/schema.go:39` (`KindAllColumns`, group claude-core); a source DB without `events` is rejected as "missing Claude core table" (`internal/dbmerge/sqlite_source.go:230-238`); identity lookup index `internal/dbmerge/stage.go:253`. Known-but-ignored tables are classified by `ignoredColumns(name)` (`sqlite_source.go:209-212`) and surface as `ignored_tables` (`types.go:59`, `inspect.go:170`).
6. Tests touching `events`: 16 references across the dbmerge tests (import 6, identity 3, verify 3, batch 2, stage 2, inspect 1, schema 1), 4 in `internal/db/repository_test.go`, 1 in `internal/receiver/dsh_test.go`.
7. Ingest accounting. `ingestStats` only has `record()` and `fail()` (`receiver.go:64-70`); `failed` becomes `RejectedLogRecords` in the OTLP PartialSuccess (`receiver.go:184-187`).
8. Content (profiled read-only from the rollback snapshot `~/.cc-otel/cc-otel.db.bak-before-purge-20261216`): all 46,482 rows have service_name=claude-code, 2026-09-17 .. 2026-12-15. assistant_response 33,737; plugin_loaded 6,097; mcp_server_connection 1,916; compaction 1,086; skill_activated 638; retention_sweep 600; managed_settings_resolved 576; hook_execution_start / hook_execution_complete 461 each; internal_error 281; at_mention 167; subagent_completed 164; permission_mode_changed 123; feedback_survey 85.
9. Docs. Neither README nor `.claude/CLAUDE.md` names the `events` table (grep: 0), so only the CHANGELOG pair needs a user-facing note.
10. `codex_events` (cleaned by `internal/db/codex_cleanup.go`) is a different, Codex-side table and is out of scope.
11. Release budgets (`.claude/skills/release/SKILL.md:152-155`): boot-to-ready < 60 s, peak working set < 300 MB for a ~500 MB DB, number reconciliation requests/cost before vs after.

## Options considered

| | A. Stop writing + drop table + importer treats it as legacy (recommended) | B. Stop writing only, keep empty table and import spec | C. Keep storing, build a reader (or a whitelist) |
|---|---|---|---|
| Mechanism | Remove the `default:` insert; migration `DROP TABLE IF EXISTS events`; remove from Cleanup; importer: drop registry entry + core requirement, add to ignored tables | Remove the `default:` insert only | New `/api/events` + panel, or store only internal_error / hook_execution_* / compaction |
| Space | all of it, permanently, also for future imports of old DBs | ~17 MiB at steady state; an import of an older DB refills the table | none (A whitelist variant: ~1 MiB) |
| Blast radius | receiver (1 branch), db (DDL + Cleanup), dbmerge (registry, source validation, identity index) + 21 test refs | receiver only | receiver + API + web UI (feature scope) |
| Import compat | old sources with `events` validate and report it under `ignored_tables`; nothing imported from it | unchanged | unchanged |
| Rollback | v0.2.0 binary serves but logs one retention error per day and rejects unknown-name events until the table is re-created (DDL kept in this spec) | trivially clean | n/a |
| Hotspots nearby | dbmerge identity/staging (HOTSPOTS) — touched only by removal of one table from the lists | none | db + API + UI |

Recommendation: **A**. B leaves a table whose only remaining effect is to refill itself from the next imported DB, and C is a feature nobody asked for. The data has had no reader for its entire life; `internal_error` (281 rows) is the only event type with conceivable value and it can come back as its own small table later if wanted.

## Decision

Option A, pending approval.

## Task list

1. **Receiver** (`internal/receiver/receiver.go`): make the `default:` branch an explicit no-op with a comment naming the dropped table. Keep `stats.record()` (the record was received), do not call `stats.fail()`, no notification. Test: an export containing an unknown `event_name` returns 200 without PartialSuccess and stores nothing.
2. **Schema** (`internal/db/db.go`): delete the `events` DDL and its four indexes; add one migration step `DROP TABLE IF EXISTS events`. Test: an older DB file that still has the table comes up without it; a fresh DB never gets it.
3. **Repository** (`internal/db/repository.go`): remove `InsertEvent` and `events` from the Cleanup `tsTable` (`:1717`). Keep the `Event` type (the receiver still parses into it for routing). Update the 4 `repository_test.go` references.
4. **Importer** (`internal/dbmerge`): remove the registry entry (`schema.go:39`), remove `events` from `claudeCore` (`sqlite_source.go:232`) and from `identityLookupIndexes` (`stage.go:253`); add `events` to `ignoredColumns` with its full column list so a legacy source validates and is reported in `ignored_tables` with a warning ("events is recognized but will not be imported"). Update the 16 dbmerge test references; `inspect_test` covers a legacy source.
5. **Docs** (document skill): CHANGELOG.md / CHANGELOG_EN.md — the `events` table is gone, lifecycle events are no longer stored, imports of older DB files ignore their `events` rows; `.claude/CLAUDE.md` backfill of the table list if it has one.
6. **Rehearsal and rollout** per the verification plan, then release skill Track B.

## Verification plan

- `go build ./... && go test ./...` green; gofmt clean.
- Rehearsal on the 25xxx ports against a page-faithful snapshot of production (516.8 MiB after today's purge):
  1. Boot the new binary: the migration runs, `sqlite_master` has no `events`, `/api/status` reports db_ok.
  2. `cc-otel cleanup -config <rehearsal yaml>`: exit 0, no "no such table".
  3. Numbers reconcile: requests and cost for range=all are identical before and after the boot.
  4. Import `~/.cc-otel/cc-otel.db.bak-before-purge-20261216` (holds 46,482 `events` rows): inspect lists `events` under `ignored_tables`; the import completes; inserted/duplicate counts equal those of a control import of the same source into a v0.2.0 copy (ignoring its `events` rows); no `import_ledger` row with table_name `events` is written.
  5. OTLP smoke: one export with `event_name=assistant_response` and one `api_request`: 200, no PartialSuccess, only the request lands.
  6. Budgets: boot-to-ready < 60 s, peak working set < 300 MB.
- Production rollout through the release skill (rehearsal, hash-verified swap, smoke matrix, `cc-otel.exe.bak-prev` rollback copy).

## Rollback

- Binary: v0.2.0 against the migrated file keeps serving. Two degradations until the table is restored: the daily maintenance logs `retention cleanup error: cleanup events: no such table` (`main.go:815-818`) and unknown-name events are counted as rejected records (`receiver.go:172-176`); `cc-otel cleanup` exits non-zero (`main.go:867`). A clean rollback re-creates the table first with the v0.2.0 DDL (`internal/db/db.go:212` ff. and the four indexes at `:319-322`).
- Data: the pre-purge rows are gone by the user's decision; `~/.cc-otel/cc-otel.db.bak-before-purge-20261216` keeps them until the user deletes that snapshot.

## Change history

- 2026-12-16: draft.
