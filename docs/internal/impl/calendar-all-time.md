# Usage calendar all-time layout

- Scope: use the compact, left-aligned calendar for All Time regardless of history length; avoid overlapping month labels in compact mode.
- Verification: go test ./...; node --test internal/web/static/tests/*.test.mjs (130 passing); dev instance on 18899 with 68 days of isolated test aggregates; browser checked All Time in both themes and 7 Days, including no horizontal overflow at desktop width.
- Deviation: screenshot test data combines daily model totals into a test model; it is not the production database.
