# Production rollout: v0.3.0 (2026-12-18)

Track B of the release skill for tag `v0.3.0` (commit `c43346e`). No design spec:
a binary upgrade of `~/.cc-otel/`. The record exists because the swap hit one
incident worth remembering.

## Candidate

- `go build -ldflags '-s -w -X main.version=v0.3.0' -o bin/cc-otel-new.exe ./cmd/cc-otel/`
  on a clean tree at the tag: 26,462,208 B, SHA256 `106860b6...fdee12d`, `-v` prints
  `cc-otel v0.3.0`.
- Previous binary: v0.2.0, 26,295,808 B, SHA256 `bb49d08e...b8cc490` (now
  `cc-otel.exe.bak-prev`).

## Rehearsal (skill 3.1)

Online snapshot of production with `tools/snapshot_db` (532,819,968 B; production
untouched), then `serve -config bin/prod-rehearsal.yaml` on 25317 / 25318 / 25899.

| Measure | Result | Budget |
|---|---|---|
| Boot to ready (`/api/status` reports db_ok) | 0.68 s | < 60 s |
| Peak working set during boot and 8 s after | 37.1 MB | < 300 MB |
| Reconciliation, October and November 2026 | rows, requests, the five token fields and cost equal to the production baseline | every delta explainable |

## Swap (skill 3.2) and the incident

Order followed: rollback copy -> stop -> copy -> hash -> start. `stop` succeeded
(PID gone, PID file removed), then `Copy-Item` over `cc-otel.exe` failed with a
sharing violation. Cause: the same pwsh session had taken its before-facts with
`Get-Process -Id <pid>`; that live `Process` handle kept the dead process object and
its image file alive. The script then polled a dead port for 61 s. A fresh pwsh
process copied on the first try, the hashes matched, and `start` was ready 0.11 s
later (PID 46112). Downtime about two minutes (09:40 to 09:41:55 local). No export
was lost in the window: the rows of the session driving the rollout continue without
a gap, because no model call was due while the daemon was down.

Recorded as a DP-02 variant in the code-review skill and as the handle trap in the
release skill (3.2).

## Smoke matrix (skill 3.3)

- `/api/status`: `v0.3.0`, db_ok true, OTLP gRPC and HTTP receivers listening.
- Base endpoints 200: dashboard, daily, calendar, sessions, requests, durations,
  models, hours, rate, clients. Mirrors 200: the eight `/api/codex/*` endpoints.
- Envelope: `from=2026-99-99` / `to=2026-99-99` -> 400 `invalid_date` on daily,
  dashboard, requests and sessions.
- Static: `/` 200 with an ETag and the shell markup (`id="sidebar"`, `app.js?v=98`);
  `If-None-Match` -> 304.
- Reconciliation after the swap: October and November identical to the baseline.
- Live traffic: rows written after the restart, each with `0 < ttft <= duration`.
- Boot log: compaction freed 245 pages (1.0 MB) with a checkpoint, then both
  receivers and the Web UI listening.

## Cleanup

`bin/prod-rehearsal.*` and `bin/cc-otel-new.exe` removed. The dev daemon on 18899
was stopped on request; its `bin/cc-otel.db` snapshot stays until the user drops it.
