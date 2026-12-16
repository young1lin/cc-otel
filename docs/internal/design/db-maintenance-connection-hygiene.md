# db-maintenance-connection-hygiene — connection recycling, periodic ledger prune, online compaction

Date: 2026-12-15
Author: lead (dsh agent)
Status: approved 2026-12-16 (rev 2: bin/cc-otel.db is the other computer's DB, not the old dev DB; task 11 changed from 'delete' to 'finish the merge'). Implemented — record: docs/internal/impl/db-maintenance-connection-hygiene.md

## Problem (user-visible)

- Database imports on the production instance (:8899) fail with the UI's "Retry merge"
  and the log line `import job … failed: import_failed: sqlite3: database disk image is
  malformed` (SQLITE_CORRUPT). Four retries and a Codex migration failed the same way
  between 16:36 and 16:55, at non-identical points (2.5 s / 76 s / 10 s in).
- The error is NOT in the uploaded file: it is byte-identical to `bin/cc-otel.db`,
  passes `PRAGMA integrity_check`, inspection read all 868,103 + 35,321 rows, and
  source-side errors are wrapped as `inspection_failed` (dbmerge/import.go), never
  `import_failed`. The production file itself also passes `integrity_check` from a
  fresh process, and the same merge into a page-faithful copy of the same target —
  same DSN pragmas, same driver build as the production binary — succeeded three
  times (baseline; 64 MB WAL with checkpoints blocked; 132 MB WAL + concurrent
  writer/reader). The corruption lives in the in-process state of the daemon that has
  been up since 2026-12-07 (PID 26420).
- The repository already documents this driver behaviour: a SELECT streaming on one
  pooled connection while staged INSERTs run on another "reproducibly corrupts
  import_ledger pages with the ncruces driver" (internal/dbmerge/codex_to_all.go:66-74;
  internal/api/import_handler.go:52-56). The existing mitigations (dedicated read-only
  source connection, `writerBusMu` one-writer gate among import paths) do not cover
  the live receiver + API readers sharing the pool with an import, and nothing bounds
  the lifetime of a pooled connection.
- Housekeeping never runs on a long-lived daemon: retention `Cleanup` (which also
  prunes `import_ledger`) runs only at boot (cmd/cc-otel/main.go:428-437); production
  has 1,210,651 ledger rows (one per imported source row, audit only). `PRAGMA
  incremental_vacuum` is executed after every cleanup (internal/db/repository.go:1757,
  :1794) but `auto_vacuum` is never enabled, so it is a no-op and the 900 MB file never
  shrinks.

## Facts found (file:line, each verified)

- internal/db/db.go:13-53 — `Init`: DSN open, migrations, WAL, `PRAGMA optimize`;
  file DBs get `SetMaxOpenConns(4)` (line 50), `:memory:` pinned to 1 (line 48); no
  connection lifetime/idle settings.
- internal/db/dsn.go:31-55 — per-connection pragmas ride the DSN: busy_timeout(5000),
  cache_size(-65536), mmap_size(256 MB, a no-op: the ncruces VFS has no xFetch),
  temp_store(FILE), journal_size_limit(64 MB).
- internal/db/repository.go:1711-1759 — `Cleanup(beforeUnix)`: deletes six
  timestamped event tables + `import_ledger WHERE imported_at < beforeUnix`
  (lines 1732-1746, comment: "Nothing reads it — dedup keys on target-table
  identity"); ends with `PRAGMA incremental_vacuum` (1757).
- internal/db/repository.go:1775-1796 — `CleanupRaw`: raw_otlp_events + pending_ttft_spans;
  also ends with `incremental_vacuum`.
- cmd/cc-otel/main.go:428-437 — retention cleanup once at startup only;
  :455-467 — raw TTL cleanup hourly ticker; :805-823 — `cleanup` CLI subcommand.
- internal/api/cursor_import_handler.go:258-283 — the ONLY reader of import_ledger:
  Cursor-tab history rollup (`source_db LIKE 'cursor-csv:%'`, top 20 files).
- internal/dbmerge/stage.go:423 — `INSERT OR IGNORE INTO main.import_ledger` is the only
  target-table write an all-duplicate import performs; cursorimport/cursorimport.go:404
  writes the same table.
- internal/config/config.go:21-22 — `retention_days` (default 90), `raw_ttl_days`
  (default 5); negative values rejected (:330).
- `auto_vacuum` / `incremental_vacuum` semantics (SQLite): incremental_vacuum only
  frees pages when auto_vacuum=FULL|INCREMENTAL; converting an existing file requires
  one full VACUUM (or VACUUM INTO). UNVERIFIED until rehearsal: whether `PRAGMA
  auto_vacuum=INCREMENTAL` followed by `VACUUM INTO` propagates the mode to the
  output file (rehearsal task 8.4 checks it).
- Production state 2026-12-15 17:21: api_requests 773,446 rows (oldest 2025-06-18),
  import_ledger 1,210,651 rows, file 900,370,432 bytes, freelist 0, -wal 64 MB,
  integrity_check ok. Daemon PID 26420 since 12-07 18:33, binary v0.1.9+dirty
  (ncruces go-sqlite3 v0.33.3 = go.mod).
- `bin/cc-otel.db` (349 MB, copied here 15:39:36, source mtime 15:38:58 preserved) is
  the cc-otel DB from the user's OTHER computer (467,712 api_requests since 2026-08-28,
  34,822 ledger rows), written by an older cc-otel: no `gemini_*` tables, codex tables
  without `tool_tokens`, different column order (schema diff verified 17:50). The import
  engine maps by column name and accepted the schema (inspection → ready); the
  older schema is NOT the cause of the failure. The failed imports on :8899 durably
  inserted part of that machine's data into production (api_requests 52,339,
  tool_decision_events 13,252, user_prompt_events 832 — wanted, keep). Still missing
  from production: tool_result_events 16,511, raw_otlp_events 5,811, events 1,405,
  api_error_events 144 (every later attempt died in api_requests). Import jobs are
  in-memory, so after the restart in task 1 the file must be uploaded again on :8899;
  duplicates are skipped by identity, only the remainder is inserted.
- docs/MERGE_AND_RECOMPUTE.md — standard "global → bin" merge is
  `go run ./tools/merge_bin_global/run_merge -yes` (VACUUM INTO snapshot of global,
  PID-checked bin daemon stop, backups under bin/). Dev ports 14317/14318/18899.
- HOTSPOTS: HS-01 (db.go pool/pragmas), HS-05 (dbmerge engine), HS-07 (production is
  never written by dev tools; rehearsal on 25xxx; binary swap per DP-02).

## Options considered

### A. Connection hygiene

| Option | Mechanism | Blast radius | Compat | Test |
|---|---|---|---|---|
| A1 **recycle pooled connections** (recommended) | `SetConnMaxLifetime(30m)` + `SetConnMaxIdleTime(5m)` for file DBs; never for `:memory:` (its state IS the connection) | HS-01; none for callers (database/sql only closes returned/idle conns) | no schema/DSN change; new conn cost ≈ open+schema parse (ms) | temp-table-per-connection test: recycled on file DB, kept on :memory: |
| A2 single-connection pool | `SetMaxOpenConns(1)` kills the multi-connection pattern | readers queue behind each import `BEGIN IMMEDIATE` batch; receiver hits busy_timeout 5 s → ingestion BUSY | — | rejected |
| A3 switch driver (modernc / mattn) | removes the WASM VFS root cause | every DSN `_pragma`, error typing, build matrix, release artifacts | large | follow-up, not this change |
| A4 restart only | clears today's state | drift recurs over days | — | rejected as the only fix |

A1 is a mitigation, not a cure for A3's root cause; it bounds the lifetime of any
connection whose private wal-index copy / page cache has drifted from disk.

### B. Ledger prune + compaction

| Option | Mechanism | Blast radius | Compat | Test |
|---|---|---|---|---|
| B1 **daily maintenance loop** (recommended) | ticker (24 h) + boot: retention `Cleanup` → `CleanupLedger(ledger_retention_days)` → stepped `incremental_vacuum(1000)` × ≤50 → `wal_checkpoint(TRUNCATE)`; `PRAGMA auto_vacuum=INCREMENTAL` in Init; one-time conversion of the production file in the rollout stop window | HS-01, HS-05 untouched (dbmerge not changed); receiver sees only short write txns | new config `ledger_retention_days` (default 30, 0 = keep all); Cursor-tab history loses entries older than the window (documented trade) | unit tests per step; rehearsal numbers below |
| B2 periodic online full `VACUUM` | rewrite 900 MB in one write txn | blocks writers for minutes → receiver BUSY → telemetry loss | — | rejected |
| B3 `VACUUM INTO` + swap periodically | needs the daemon stopped every time | — | — | rejected (used ONCE at rollout) |
| B4 stop writing per-row ledger for DB imports | summary table instead | breaks Cursor history row counts; schema change | — | not now |

## Decision

A1 + B1. Ledger policy: `ledger_retention_days` default 30 (audit only; dedup never
reads the ledger). Compaction: auto_vacuum=INCREMENTAL, stepped incremental_vacuum in
the maintenance loop, TRUNCATE checkpoint; the one-time file conversion happens
during the production rollout stop window (rehearsed first on the snapshot).
Production relief (task 1) is a plain restart of the current binary — it is NOT a
stop for a copy; the iron rule is untouched.

## Task list

1. **Ops — restart production now**: `~/.cc-otel/cc-otel.exe stop` then `start`;
   verify `/api/status` (db_ok, version) and that a pooled-connection view is clean.
   Clears today's poisoned state; the rollout (task 9) restarts again later.
2. **internal/db/db.go**: for file DBs set `SetConnMaxLifetime(connMaxLifetime)`,
   `SetConnMaxIdleTime(connMaxIdleTime)` (package vars: 30 m / 5 m); leave `:memory:`
   untouched; add `PRAGMA auto_vacuum=INCREMENTAL` after WAL (idempotent; converts at
   the next VACUUM). Test: `TestFilePoolRecyclesConnections` (TEMP table vanishes
   after the lifetime elapses) and `TestMemoryPoolNeverRecycles` (TEMP table survives).
3. **internal/config**: `LedgerRetentionDays int `yaml:"ledger_retention_days"`   default 30; 0 = keep everything; negative rejected like retention_days. Tests in
   config_test.go.
4. **internal/db/repository.go**: split ledger pruning out of `Cleanup` into
   `CleanupLedger(ctx, beforeUnix)`; add `Compact(ctx, steps int)` = up to `steps`
   × `PRAGMA incremental_vacuum(1000)` (each its own statement) then
   `PRAGMA wal_checkpoint(TRUNCATE)`; BUSY on the checkpoint is logged, not an error.
   Keep `Cleanup`/`CleanupRaw` signatures; drop their now-duplicated vacuum calls.
5. **cmd/cc-otel/main.go**: `runMaintenance()` = retention Cleanup (if >0) →
   CleanupLedger (if >0) → Compact; run once at boot (replacing the boot-only block)
   and on a 24 h ticker next to the hourly raw-TTL loop; one log line per phase with
   counts. `cleanup` subcommand also prunes the ledger.
6. **Docs** (document skill): CHANGELOG.md / CHANGELOG_EN.md fix entries; README pair
   config table row for `ledger_retention_days`; `.claude/CLAUDE.md` backfill
   (maintenance loop, connection lifetime, the 2026-12-15 incident in one paragraph).
7. **Dev verification on :18899** (the user's item 4): `make build` →
   `go run ./tools/merge_bin_global/run_merge -yes` (global → bin, standard doc) →
   `./bin/cc-otel.exe start -config bin/cc-otel.yaml` → `/api/dashboard?range=all`,
   `/api/status`, request log shows rows from both DBs → trigger the maintenance once
   (boot already runs it) → screenshot.
8. **Rehearsal (mandatory, data-layer)**: `tools/snapshot_db` → `bin/prod-rehearsal.db`
   (900 MB copy); `serve` on 25317/25318/25899 with the new binary; record boot-to-ready
   and peak working set (budget per release 3.1: < 60 s / < 300 MB for ~500 MB; record
   actuals for 900 MB); reconcile api_requests count and Σcost_usd before/after;
   ledger rows before/after prune = rows with imported_at ≥ now−30 d; file size
   before/after the one-time conversion (8.4: `PRAGMA auto_vacuum=INCREMENTAL` +
   `VACUUM INTO` → check `PRAGMA auto_vacuum` on the output; fall back to VACUUM on
   the output if it reads 0) and after the stepped incremental_vacuum; clean up.
9. **Production rollout via the release skill (3.2–3.4)**: stop → keep the old file as
   `cc-otel.db.bak-pre-vacuum-<ts>` → one-time conversion (VACUUM INTO + rename, as
   rehearsed) → hash-verified binary swap → start → smoke matrix → number
   reconciliation vs baseline → post-rollout ledger prune logged.
10. **Commit** via the pre-commit skill (after 7 and 8 pass, before 9).
11. **Finish the merge on :8899** (user's data from the other computer): after task 1,
    re-upload `bin/cc-otel.db` and start the merge; expected inserted rows ≈ the four
    remaining counts above (organic growth may add a few duplicates); verify with the
    job result and `/api/requests`.

## Verification plan

- `go test ./internal/db/ ./internal/config/ ./cmd/... -count=1` green; full
  `go test ./...` green; `gofmt`; build.
- Rehearsal numbers recorded in docs/internal/impl/db-maintenance-connection-hygiene.md.
- :18899 screenshot of the merged dashboard + `/api/status` JSON with the new version.
- Production smoke matrix per release 3.3; log shows
  `maintenance: retention … ledger … compact …` at boot.

## Rollback

- Binary: `cc-otel.exe.bak-prev` per release 3.4. Code paths are additive; the
  config key is optional.
- File conversion: restore `cc-otel.db.bak-pre-vacuum-<ts>` (+ its -wal/-shm if any)
  while stopped.
- Ledger prune is irreversible by design (audit only); set `ledger_retention_days: 0`
  to disable. The rehearsal snapshot (`bin/prod-rehearsal.db`) is kept until the
  rollout is confirmed, then deleted (release 3.5).