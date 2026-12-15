# Dashboard dialogs

Updated 2026-12-15.

The status, model breakdown, Insights, pricing and import windows share native dialog behavior in `internal/web/static/app.js` and the `.modal` rules in `style.css`. The backdrop routes Escape and outside clicks through the feature's close button so timers and import state still follow their existing lifecycle.

- Server status displays the gRPC and HTTP receiver checks already returned by the status API. Address buttons stay disabled without a usable port.
- The five KPI buttons share a model breakdown. Additive metrics have a ring chart, interactive legend and list. Cache hit and zero totals open directly in the list. A late response cannot replace a newer selection.
- Insights keeps the overall metric separate from daily model selection. The ranking table adapts to the resizable dialog's width.
- Pricing keeps filters and actions reachable while the data scrolls. Narrow rows show the rate labels from the table headers. Delete confirmation defaults to Cancel.

## Verification

- Ran `node internal/web/static/tests/run-all.mjs` with 152 passing tests, `go test ./...` and `git diff --check`.
- Tested the embedded build on the development instance at port 18899. Checked dark and light themes, 320 and 375 px widths, compact laptop and desktop layouts, keyboard navigation and focus restoration. Verified Yesterday and 7 Days against the same daily record and tooltip.
- Tested pricing search, paging, edits and cancellation. Intercepted writes in the browser for the save, delete and recompute checks. Used simulated provider quotes for the picker.
- Kept local screenshots in `bin/dialog-check/` outside version control.
