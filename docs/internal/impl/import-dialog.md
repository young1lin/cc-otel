# Import dialog

Updated 2026-12-14.

1. Database and Cursor share a compact picker. Database opens first, with a separate Codex history action. Archive details appear only after inspection. The source tabs support arrow keys, Home and End.
2. Selecting CSV files reveals the preview and actions. History shows the filename, row count and local time. The export path and pricing explanation are available on demand.
3. Browser testing exposed two discrepancies in the CSV preview. Both requests now send `keep_zero` before the files so the streaming parser sees it. The read-only preview tracks request IDs across files in the same upload. The database writer and identity rules are unchanged.

## Verification

- Ran `node --test internal/web/static/tests/*.test.mjs` with 149 passing tests, `go test ./internal/api -run TestCursorImport` and `go test ./...`.
- Built with `make build SHELL=cmd.exe EXT=.exe` and ran the embedded UI via `serve` on port 18899 with an isolated sample database under `bin/import-ui`. The Windows shell and extension overrides avoid the Makefile's POSIX defaults.
- Checked light and dark themes, keyboard navigation, drag and drop, 320 px and 375 px layouts and the Clients shortcut. Axe reported zero violations in the tested Cursor views.
- Reimporting a database snapshot verified all 168 existing rows. Two overlapping CSVs previewed and imported as one new row and one duplicate. Opting into zero-token rows added one row while skipping 168 duplicates.
- Compared Yesterday and 7 Days for the same model and date. Tooltip and Daily Detail agreed on the three input components and output. Local screenshots are under `bin/import-ui/`.
