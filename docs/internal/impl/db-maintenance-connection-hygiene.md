# db-maintenance-connection-hygiene — implementation record

Spec: docs/internal/design/db-maintenance-connection-hygiene.md (approved 2026-12-16, rev 2)
Base: 6383ee8 (== v0.1.9)

## Tasks

1. ✅ Ops — production restarted 2026-12-16 09:23:30 (PID 46100, v0.1.9, ready after 2 s). Not a stop for a copy; the iron rule is untouched. Boot: `retention cleanup: deleted 23957 records older than 90 days`.
2. ✅ internal/db/db.go — file DBs: `SetConnMaxLifetime(30m)` + `SetConnMaxIdleTime(5m)` (package vars); `:memory:` untouched. internal/db/dsn.go — `auto_vacuum(INCREMENTAL)` rides the DSN (fresh files start converted; CONVENTIONS: pragmas live in dsn.go only).
3. ✅ internal/config — `LedgerRetentionDays` (`ledger_retention_days`, default 30, 0 = keep everything, negative rejected).
4. ✅ internal/db/repository.go — ledger pruning split out of `Cleanup` into `CleanupLedger` (5000-row batches through `execWithBusyRetry`); `Compact(ctx, maxSteps)` = stepped `incremental_vacuum(1000)` + `wal_checkpoint(TRUNCATE)`, reporting `Enabled / FreedPages / Checkpointed`; the no-op `incremental_vacuum` calls at the end of `Cleanup` / `CleanupRaw` removed.
5. ✅ cmd/cc-otel/main.go — `runMaintenance` at boot and every 24 h (`maintenanceInterval`, `maintenanceCompactSteps = 50` ≈ 200 MB/pass); `cleanup` also prunes the ledger.
6. ✅ Docs (document skill): bilingual CHANGELOG (fix + added + upgrade notes), README pair (command list, config block, maintenance bullet), .claude/CLAUDE.md backfill (Commands + a new housekeeping section).
7. ✅ Dev instance :18899 on the new binary over a production snapshot — see Evidence.
8. ✅ Rehearsal on fresh production snapshots (25xxx) — see Evidence.
9. ✅ Production rollout (release skill, Track B) — numbers below. The production binary was built from this exact source with `-X main.version=v0.2.0` before the commit (the only later edits are these doc lines).
10. ✅ Commit through the pre-commit skill, then local tag `v0.2.0` (not pushed — Track A is the owner's call).
11. ✅ Finish the merge: on the restarted v0.1.9 the same file imported in 81 s (scanned=903424 inserted=23961 dup=879463 verified=893891) and the Codex migration in 19 s (scanned=143919 inserted=108595 duplicates=35324 verified=131173).

## Deviations from the spec

- **New subcommand `cc-otel vacuum`** (not in the spec's task list; the decision section only said "one-time conversion during the rollout stop window"). The conversion needs code somewhere, and an operator who upgrades later needs it too: `VACUUM INTO <path>.vacuuming` → verify (`quick_check` = ok, `auto_vacuum` = 2, identical `api_requests` count) → rename original to `.bak-pre-vacuum-<ts>` (with its -wal) → rename the new file into place.
- **The vacuum guard probes the config's web port, not the PID file.** The PID file follows the executable's data dir (`bin/` for a dev build, `~/.cc-otel/` for an installed one), not `-config`, so it cannot tell two instances launched from the same binary apart; and since connections are now recycled, a quiet daemon can hold the file unopened, so a rename probe alone is no proof. `daemonServing(cfg)` does `GET /api/health` on `BindHost:WebPort` (loopback for 0.0.0.0) and refuses on ANY answer. The final renames stay as the last line of defence on Windows.
- **The ledger prune is 5000-row batches of `uuid IN (SELECT … WHERE imported_at < ? LIMIT 5000)`.** `imported_at` has no index, so each batch scans the ledger once: 756k rows took 42 s (0.28 s/batch). Not worth an index on an audit table for a once-per-upgrade cost; the daily pass deletes one small batch.
- **The raw-TTL sweep at boot runs after maintenance**, so the pages its first pass frees (885 raw rows = 167 pages in the rehearsal) are reclaimed by the next daily pass, not at boot. Left as is.
- **Cleanup no longer vacuums**, and the compaction log line is printed only when something was freed or the checkpoint was blocked — a quiet day is a quiet log; an unconverted file logs the `cc-otel vacuum` hint once a day.

## Evidence

### Tests (all new, named after the incident or the behaviour they pin)

- internal/db/db_test.go — `TestFilePoolRecyclesConnections` (TEMP table vanishes once the connection expired; fresh file reads `auto_vacuum = 2`), `TestMemoryPoolNeverRecycles` (TEMP table survives on `:memory:`).
- internal/db/dsn_test.go — the two exact-DSN assertions extended with `auto_vacuum(INCREMENTAL)`.
- internal/db/repository_test.go — `TestCleanupLedgerPrunesByImportedAt` (7000 old / 5000 new rows, more than one batch; `Cleanup` leaves the ledger alone), `TestCompactFreesPagesOnConvertedFile` (page_count shrinks), `TestCompactReportsUnconvertedFile` (schema created without the pragma → `Enabled=false`).
- internal/config/config_test.go — `TestLedgerRetentionDaysDefault` (30 / 0 accepted / negative rejected).
- cmd/cc-otel/vacuum_test.go — `TestVacuumDatabaseConvertsFileAndKeepsRollbackCopy` (auto_vacuum=2, row count intact, file smaller, rollback copy present), `TestDaemonServingIsConfigAware` (own port → true, also via 0.0.0.0; another instance's port → false).
- `gofmt -l` clean on every touched file; `go build ./...` exit 0; `go vet` clean; `go test ./... -count=1` green in every package (CC_OTEL_TEST_NOSYNC=1).

### Dev instance :18899 (new binary, snapshot of production taken online at 09:48)

- Snapshot: 890,347,520 B, 804,244 api_requests, 1,234,503 ledger rows (756,362 older than 30 days), auto_vacuum=0.
- `cleanup`: 71,825 event rows + 756,362 ledger rows in 44 s. `vacuum`: 849.1 MB → 644.2 MB in 8.5 s, auto_vacuum=2, every count identical (804,244 / 478,141).
- `serve` ready in 2 s; `/api/status` version v0.1.9-dirty, db_ok; `/api/dashboard?range=all` request_count 804,244; the Clients panel lists all 12 sources of the merged pool. Screenshots (local, not committed — they carry personal usage numbers): bin/screenshots-18899/merged-all-tall.png, merged-week.png, merged-clients.png.
- Guard check: with the dev daemon up, `cc-otel vacuum -config bin/cc-otel.yaml` refuses with `cc-otel is already answering on 127.0.0.1:18899 — run `cc-otel stop` first` while production's PID file exists.

### Rehearsal on fresh production snapshots (ports 25317/25318/25899, `serve`, budgets: boot < 60 s, peak < 300 MB)

| | A: swap binary, just start | B: stop → cleanup → vacuum → start (runbook) |
|---|---|---|
| file before | 890 MB, auto_vacuum 0, ledger 1,234,503 | same |
| boot to ready | **42.6 s** (prune runs in boot maintenance) | **0.7 s** |
| peak working set | 86–90 MB | 87–90 MB |
| boot log | `retention cleanup: deleted 71825 records older than 90 days` / `import_ledger cleanup: pruned 756362 rows older than 30 days` / `compaction skipped: database file predates auto_vacuum (run `cc-otel vacuum` once, daemon stopped, to enable online compaction)` | nothing to do — silent |
| file after | 890 MB, freelist 43,512 pages (freed, not returned) | 644 MB, auto_vacuum 2, rollback copy kept |
| smoke | 20/20 endpoints 200 | 20/20 endpoints 200, `?from=2026-99-99` → 400 `invalid_date`, static ETag → 304 |
| reconciliation | api_requests 804,275 = snapshot (boot auto-import added nothing); event tables −71,825; ledger −756,362 | api_requests 804,279 = snapshot; same deltas |

Both paths pass both budgets; A shows why the runbook prunes before starting: the receiver ports only listen once the boot maintenance finished.

### Production rollout (Track B), 2026-12-16

Candidate `bin/cc-otel-new.exe` (`-X main.version=v0.2.0`): SHA256 `BB49D08E…B8CC490`, 26,295,808 B — built from this exact source before the commit. A rebuild of the tagged commit hashes differently (`CDE627EF…`) only because of the embedded VCS stamp (`go version -m`: `vcs.revision=6383ee8 vcs.modified=true` vs `38cdfdf false`; same ldflags, toolchain, GOOS/GOARCH). Production was not restarted a second time for a stamp.

| step | result |
|---|---|
| rollback copy | `cc-otel.exe.bak-prev` ← the v0.1.9 binary (`2675FB97…372D8`, 25,695,232 B) |
| stop | 10:15:32, PID 46100 gone; 4.1 MB -wal left by the kill (the vacuum reads it, the rollback copy keeps it) |
| swap + hash | installed SHA256 == candidate; `cc-otel -v` → v0.2.0 |
| cleanup (new binary) | 71,825 event rows + 756,362 ledger rows in 74.3 s |
| vacuum | 890.6 MB → 644.3 MB in 9.0 s; rollback copy `cc-otel.db.bak-pre-vacuum-20261216-101647` (933,892,096 B) |
| start → ready | PID 43944, ready 1.1 s after start; **stop → ready 85 s** total; peak working set 83.5 MB |
| smoke | `/api/status` version v0.2.0, db_ok; 20/20 endpoints 200; `?from=2026-99-99` → 400 `invalid_date`; static ETag → 304 |
| live traffic | new `dshp-` rows at 10:17:04 and 10:18:15 with ttft > 0 and ttft ≤ duration |

Number reconciliation (before = 10:15:31 read-only on the live file, after = 10:16:59):

- api_requests 804,292 → 804,293 (+1 organic row between the two reads); the All-time dashboard request_count and cost sum identical before vs at ready.
- events 46,518 → 46,482; user_prompt_events 9,545 → 8,416; tool_decision_events 205,702 → 175,835; tool_result_events 256,721 → 215,928 (−71,825 = the retention pass, rows older than 90 days that arrived with yesterday's import and the Codex migration).
- raw_otlp_events 7,031 → 6,146 (−885 = the hourly raw-TTL sweep's boot pass, older than 5 days).
- import_ledger 1,234,503 → 478,141 (−756,362 = rows older than 30 days; `ledger_older30` is 0 now, oldest row 2026-12-09).
- file 933,879,808 → 675,577,856 B (−27.6 %), page_count 228,001 → 164,936, auto_vacuum 0 → 2. freelist 167 pages right after boot (the raw-TTL pass runs after the boot maintenance) — the first daily pass reclaims them.
- Boot log is silent for maintenance (nothing left to do): no cleanup / compaction line, receivers listening 0.3 s after start.

Rollback if needed: `cc-otel stop`, restore `cc-otel.exe.bak-prev` (and, for a data-level problem, `cc-otel.db.bak-pre-vacuum-20261216-101647` — self-contained, the cleanup run had already checkpointed the WAL), `cc-otel start`. The schema is unchanged (no migration in this release); v0.1.9 simply ignores `ledger_retention_days`.

## Open follow-ups

- The driver-level root cause is not fixed: the ncruces WASM VFS corrupts `import_ledger` pages under mixed pooled read/write (spec option A3). Recycling bounds the lifetime of a drifted connection; switching drivers is the real cure.
- Until `cc-otel vacuum` has run on an instance, the daily log carries one `compaction skipped` hint.
- `start` / `stop` / `status` key everything off one PID file in the executable's data dir (`bin/` for dev builds, `~/.cc-otel/` for the installed binary), not `-config`; a second instance launched from the same binary can only run through `serve`. Pre-existing; documented by the vacuum guard's comment.
