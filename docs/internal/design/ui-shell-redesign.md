# ui-shell-redesign — Dashboard shell and layout redesign ("Graphite console")

Date: 2026-12-17 / Author: Claude (with the user) / Status: **approved (v2, 2026-12-17)**

Interactive mockup (local only, synthetic data, opens offline from `file://`):
`docs/internal/design/ui-shell-redesign.mockup.html`.

- A floating control in the bottom-right corner switches between Desktop, Tablet 960 and Mobile 390.
- The Dark/Light segment in the sidebar footer switches the theme, and `?theme=light` opens the page in the light theme.
- The sidebar collapses to an icon rail with its toggle button or **Ctrl+Alt+B**.
- The synthetic history spans Dec 1, 2023 to Dec 17, 2026 (1,113 days, 16 models, 4 clients), so the 3+ year case is visible.

Triage: **refactor + feature** (front end only). No schema, ingestion, pricing or
endpoint change. Every number on screen comes from endpoints that already exist.

## Problem (user-visible)

- **The top bar is crowded.** The range tabs, the Day/Month switch, the date range,
  the Split/Wide/Table layout switch, the live indicator and three icon buttons all
  compete in one row. The layout switch, a rarely used preference, has as much
  visual weight as the date scope.
- **The KPI row shows bare numbers with no context.** There is no per-day or
  per-request rate and no comparison with the previous period. Input, Output and
  Cache hit are three tiles that describe one quantity (tokens).
- **The bars become needles when many models are active.** Each model is its own
  grouped series, so every date reserves a slot for every model, even models with
  no usage that day. With 8 models over 30 days, bars are 2–3 px wide and the
  chart has to page with dataZoom after about 14 dates.
- **Long histories do not fit.** The user expects 3+ years of data. The activity
  strip and a heatmap grow with the span, and a dataZoom slider gives no sense of
  where the busy periods are.
- **The hierarchy is flat.** The chart, the ranking and the Daily Detail table all
  use the same card weight. Five detail tabs (Daily, Sessions, Requests, Rate,
  Clients) hide whole views below the fold.
- **Some labels mislead.** The Requests and Sessions columns labelled "Input" show
  only `input_tokens` (the uncached part), which conflicts with the pinned definition
  of Input (the whole input side).

## Facts found (file:line, each verified 2026-12-17)

| # | Fact | Where |
|---|---|---|
| F1 | One `type:'bar'` series per model. A date with no row emits `0`, so every model keeps its slot on every date (grouped bars cause needles). | `internal/web/static/js/chart-main.js:138-147` |
| F2 | The dataZoom window is limited to 7 dates (narrow screens) or 14 dates (wide), divided by the model count. | `internal/web/static/js/overview.js:33-38`, `chart-main.js:149-154`, `:186` |
| F3 | The token bar is one series with a two-segment gradient, and the output segment is at least 6% tall (`minVis = 0.06`). | `chart-main.js:98-99` |
| F4 | The main chart and the hourly chart use `trigger: 'item'`. | `chart-main.js:162`, `js/panel-daily.js:216`, `:518` |
| F5 | The Rate panel line chart uses `trigger: 'axis', triggerOn: 'none'`. This predates this change, applies to a line chart and is out of scope; it is noted only. | `js/panel-rate.js:263` |
| F6 | The Daily table renders cost with 4 decimals. The empty row uses `colspan="8"`. | `js/panel-daily.js:129`, `:632` |
| F7 | The Daily table has a two-row header: Input spans 3 columns. | `internal/web/static/index.html:210` |
| F8 | The Requests table header says "Input", but the cell renders `r.input_tokens` (uncached only). | `index.html:315`, `js/panel-requests.js:147` |
| F9 | The Sessions table has the same mismatch: the header says "Input", but the query sums only `input_tokens` and the cell renders that sum (uncached only). | `index.html:275`, `internal/db/repository.go:1668`, `js/panel-sessions.js:30` |
| F10 | The header holds the range tabs, the granularity switch, the date picker, the Split/Wide/Table layout switch, status, import, pricing and theme. | `index.html:24-78`, layout switch `:43-50` |
| F11 | The KPI row has five buttons (cost, input, output, cache hit, requests), followed by a separate insights bar and activity strip. | `index.html:89-115` |
| F12 | KPI breakdown modals are opened from the KPI tiles. | `js/breakdown.js:161`, `:255-261` |
| F13 | Cache hit rate = cache_read / input-side total. | `internal/db/repository.go:865` |
| F14 | `--cost` is yellow (`#ffd43b` dark, `#f0b400` light). | `internal/web/static/style.css:22`, `:52` |
| F15 | The taste guide prescribes `--font-mono` for token counts, currency, durations and timestamps. | `.claude/harness/FRONTEND_TASTE.md:70` |
| F16 | The cache-busting versions are `style.css?v=50` and `app.js?v=93`. The markup test pins them. | `index.html:11`, `:771`, `tests/intraday-markup.test.mjs` |
| F17 | `loadDashboardData(from, to)` accepts any window, so a previous-period KPI needs only a second call with the shifted window. | `js/api.js:59-60` |
| F18 | `loadCalendarData({from, to})` returns per-day rows and already feeds the active-days insight and the activity strip. | `js/api.js:79`, `js/insights.js:236-244`, `:529` |
| F19 | The backend groups only by `day` (the default) or `month`. There is no week grouping. | `internal/db/repository.go:357-365`, `:389-397` |
| F20 | The granularity switch is shown only for the All time range. | `js/filters.js:163-164` |
| F21 | The chart metric is already a three-way choice, `tokens` / `cost` / `requests`, held in `state.chartMetric` (default `tokens`). | `index.html:129-131`, `js/state.js:10`, `js/filters.js:290` |
| F22 | The Flatpickr range picker is created in `filters.js` with `mode: 'range'` and already uses the `onReady` / `onOpen` / `onMonthChange` hooks. | `js/filters.js:83-97` |

## Options considered

| | A. Restyle in place | **B. Graphite console (recommended)** | C. Rewrite on a framework |
|---|---|---|---|
| Mechanism | New tokens, spacing and radius. Same DOM, same layout. | A new shell (a collapsible sidebar and view pages) and layout, using the same ESM modules and endpoints. A compact-slot bar chart, windowed by readable capacity, with a history navigator. | Rebuild with a component framework and a build step. |
| Fixes needles | No | **Yes** (compact slots and capacity windowing) | Yes |
| Handles 3+ years | No | **Yes** (Week/Month grain and a fixed 46px navigator) | Yes |
| Fixes hierarchy and clutter | Partly | **Yes** | Yes |
| Blast radius | `style.css` only | `index.html`, `style.css`, `chart-main.js`, `overview.js`, `filters.js`, `breakdown.js`, `insights.js`, `panel-tabs.js`, `panel-*.js` (markup only), `theme.js` | Everything, and it breaks "ESM, no build tools" in CLAUDE.md |
| Pinned-rule risk | None | Medium: chart code changes (see invariants) | High |
| Rollback | Trivial | One revert (front end only) | Hard |

**Do less** (option A) is cheap, but it leaves all three of the user's complaints:
needle bars, a layout that "still looks like the old one", and no room for
multi-year history.

## Decision

**Option B, revision 2.** It is what the mockup shows. Its parts:

1. **Collapsible sidebar shell.**
   - The full sidebar is 232px:
     - The brand and the collapse toggle.
     - **Views:** Overview, Sessions, Requests, Clients and Rate, each with a count.
     - **Data:** Pricing and Import, which open the existing dialogs.
     - A footer with the **Live** status (opens Server status) and a Dark/Light segment.
   - **Collapse (user request).** The sidebar collapses to a 64px icon rail and expands back:
     - A toggle button in the brand row: `aria-label="Toggle sidebar"`, `aria-expanded`, `aria-controls="sidebar"`, `aria-keyshortcuts="Control+Alt+B"`, and a tooltip that names the action and the shortcut.
     - The global shortcut **Ctrl+Alt+B**:
       - Matched on `event.code === 'KeyB'`, so Control+Option+B on macOS works too.
       - Ignored while typing in a text field, because Windows reports AltGr as Ctrl+Alt and AltGr+B types `{` on Czech and Hungarian layouts.
       - Ignored while a dialog is open.
       - Focus stays where it was; a click on the button keeps focus on the button.
     - Rail icons keep their accessible names and tooltips.
     - The section labels become hairline dividers.
     - The theme segment becomes one icon button.
   - **Width rules.**
     - With no saved preference, the sidebar is full above 1100px and a rail at 721–1100px.
     - Once the user toggles it, that preference holds at every width above 720px.
     - The preference is saved in `localStorage` (`cc-otel.sidebar` = `rail` | `full`).
     - The width animates over 160ms, with no animation under `prefers-reduced-motion`.
     - The chart recomputes its window capacity for the new plot width.
   - **Phones (720px and below):** the sidebar is an off-canvas drawer behind a menu button.
     - The toggle and Ctrl+Alt+B open and close the drawer.
     - Opening moves focus to the current view; Escape or closing returns focus to the menu button.
   - Sessions, Requests, Clients and Rate become full-width pages instead of tabs under the chart. The active view is synced to the URL (`?view=`).
2. **Page header.**
   - The title and a scope line, for example `Nov 18 – Dec 17, 2026 · 30 days · 8 models · 4 clients · changes vs the previous 30 days`.
   - On the right, the scope segment `[Today ▾ | 7 days | 30 days | All time]`. The Today menu lists the last 7 days with each day's cost.
   - A **Custom** button that opens the Flatpickr range picker.
3. **Hero metric tabs**, Cost | Tokens | Requests (`role="tablist"`, roving tabindex, Arrow/Home/End).
   - The selected tab *is* the chart metric (F21), so there is no separate metric switch.
   - Each tab shows a value, a delta against the previous equal window, and one context line.
   - **Cost:** `$/day · $/request`.
   - **Tokens** merges the former Input, Output and Cache hit tiles (user feedback):
     - The total = input side + output.
     - A cache-hit ring: cache read ÷ input side (F13).
     - One composition bar: cache read / uncached / cache create / output.
     - The line `Input X (incl. cache) · Output Y`. The Input figure is still `total_input_tokens`, so the pinned definition stays visible.
     - The composition bar is a KPI meter, not a chart bar, so the token-bar gradient rule does not apply to it.
   - **Requests:** per day (per hour on a day view), and tokens per request.
4. **Chart zone: "<Metric> by model".**
   - **Compact slots.** For each bucket, only the models active in it get a bar, in a fixed model order.
   - **Day/Week/Month grain**, offered for every range of 60 days or more, not only All time (F20). Shorter ranges stay daily.
     - Week is aggregated in the browser from the day rows (F19).
     - Weeks start on Monday and are labelled by their start date. The week that contains Jan 1 is labelled with the year.
   - **Windowing by readable capacity**, replacing dataZoom (F2):
     - The window holds as many buckets as fit at a minimum bar width of 4px (day) or 5px (week/month), sized for the 90th-percentile models-per-bucket.
     - The gap is 3, 2 or 1px, depending on the bucket count and how many models share a bucket.
     - Phones show at least 4 buckets.
     - ‹ › buttons step the window, and the subtitle says how much is shown ("25 of 37 months").
   - **History navigator**, 46px high whatever the span, shown whenever the chart is windowed (and on long ranges also when the whole range fits, as a full-width window that can be shrunk again):
      - The neutral line-and-area plot of the whole range, weekly sums on a daily chart, sized by the chart metric, with year marks under it: the look it had before the redesign.
     - A window brush for the visible part with edge handles. Drag it to move, pull an edge to resize (two buckets minimum), or focus it (`role="slider"`) and use `+` / `-` (about a tenth), Arrow ±1, PageUp/PageDown ± one window, and Home/End. `aria-valuetext` names the dates.
      - It replaces the 112-day overview strip. The day heatmap lives in the Activity card above the hero tabs and in Data › Calendar (amendment below).
   - Clicking a bar or a ranking row isolates that model; a focus chip says so. The legend key explains the two-tone bar.
5. **Overview grid** under the chart.
   - **Models ranking**, ranked by the selected metric. It replaces the breakdown modal (F12) as the by-model view of each metric.
     - Each row: rank, colour dot, name, client tag, share bar, tokens, hit rate, requests and cost.
     - All time adds an **Active** column ("since Apr 2026", "May 2025 – May 2026") and hides the client tag to keep the name readable.
     - The top 8 are shown, with "Show all".
   - Beside it: a **Clients** mini card (share by tokens) and the 5 **Latest requests**, with "View all →".
6. **Detail card**, titled "Daily / Weekly / Monthly detail" to follow the chart grain.
   - A By date / Hour of day switch and a model filter.
   - The pinned two-row header.
   - Rows grouped by bucket, with the date shown on the first row of each group.
   - The pager reads "1–12 of 141 rows".
7. **Calendar.** The Flatpickr range picker gains per-day heat marks, scaled by cost quartile, through its `onDayCreate` hook (F22).
   - Clicking the month title opens a **months overview**: years by rows, each month tinted by its cost. Picking a month selects it as the range.
   - The data comes from `loadCalendarData` (F18).

**Changes needing explicit approval** (each can be rejected on its own; the mockup shows the proposal):

| # | Change | Note |
|---|---|---|
| D1 | Compact-slot chart, implemented as one ECharts `type:'custom'` series per model with `renderItem` | Keeps item tooltips, no stack and no series emphasis (see invariants). Replaces F1. |
| D2 | Numbers use the UI font with `font-variant-numeric: tabular-nums`. Mono is kept for IDs, URLs and request IDs. | Amends FRONTEND_TASTE.md:70 (F15). |
| D3 | Cost is drawn in the text colour rather than yellow. Yellow is kept only for warnings. **Amended 2026-12-17 after implementation, at the user's request:** money is gold again (`--cost`: `#ffd60a` dark, `#9a6700` light) everywhere an amount is shown, and cache-read tokens are green in the composition bar; other colours are unchanged. | F14 |
| D4 | Aggregate costs (KPIs, ranking, detail table) are shown with 2 decimals. Per-request costs keep 4. | F6 |
| D5 | KPI deltas cost one extra `/api/dashboard` call for the previous equal window. All time shows no delta. | F17, no backend change |
| D6 | **Sidebar shell.** It collapses with a toggle and Ctrl+Alt+B, and the preference is remembered. Sessions, Requests, Clients and Rate become pages. Pricing and Import move into the sidebar. The Split/Wide/Table layout switch is removed, because the pages replace Table mode. | F10, F11, user request |
| D7 | **Hero metric tabs** replace the five KPI tiles and the metric switch. Input, Output and Cache hit merge into the Tokens tab. The ranking replaces the breakdown modal. | F11, F12, F21, user feedback |
| D8 | The Requests and Sessions headers "Input" become **"Uncached"**, which is what the cells show. | F8, F9. A label fix only; a full input-side column for Sessions would be a separate data change. |
| D9 | The **history navigator**, the calendar heat marks, the months overview and the Today menu replace the insights bar and the activity strip. | F11, F18, user feedback (3+ years) |
| D10 | **Week grain**, aggregated in the browser. The grain switch is offered for ranges of 60 days or more. | F19, F20 |
| D11 | **Capacity windowing** (‹ › and the navigator) replaces the dataZoom slider. | F2 |

## Chart invariants (must hold after the change; proven by tests and hover checks)

- No `stack:` key, no `trigger: 'axis'` and no `emphasis: { focus: 'series' }` in the main or hourly chart options.
- One bar per (bucket, model) pair that has a row. A model with no row in a bucket draws nothing there; this is what compact slots means, and no 0-height placeholder is needed. A week bucket sums that model's day rows for the week.
- Bar height = `input + cache_read + cache_creation + output`. It is still one gradient with two segments: the dark lower segment is the whole input side and the light upper segment is output, with `minVis` 0.06.
- Tooltip order: Total; Input (bold parent) with indented Uncached / Cache Read / Cache Create; Output; Requests; Cost.
- Detail table: the two-row header, Input `colspan=3`, `rowspan=2` on the other columns, column order Date | Model | Requests | Uncached | Cache Read | Cache Create | Output | Cost, and an empty row with `colspan="8"`.
- The Tokens tab: its Input figure = `total_input_tokens`, Total = Input + Output, and Cache hit = cache_read / input side.
- Flatpickr stays in range mode with `disableMobile: true`.
- Windowing never drops data: the window plus the navigator cover every bucket, and the visible bars equal the visible buckets × their active models.

## Task list

1. **Tokens and theme.** Update the `style.css` variables for both themes to the mockup palette (graphite surfaces, one accent, neutral cost). Add the `--key-body`/`--key-cap` legend tokens. Set `tabular-nums` on the body (D2, D3).
2. **Shell** (D6).
   - Restructure `index.html` into the sidebar, the header and the view containers, and move the status, Pricing, Import and theme controls into the sidebar.
   - Add a small `js/sidebar.js`:
     - The rail/full state and its `localStorage` preference.
     - The toggle button and the Ctrl+Alt+B listener, with the text-field and dialog guards.
     - The phone drawer and its focus handling.
     - A pure `sidebarMode(width, pref)` helper, with a `*.test.mjs`.
   - Add `?view=` URL sync. Remove the layout switch. Update `panel-tabs.js` to switch views. The panel modules keep their logic; only their containers move.
3. **Header.** The scope segment, the Today menu, and the Custom button bound to Flatpickr. `filters.js` keeps its state and URL sync; only the selectors change.
4. **Hero tabs** (D7).
   - New markup, and a small `kpi-tabs.js` or an extension of `overview.js`.
   - Compute the rates from the existing dashboard JSON, the deltas from the second call (D5), and the ring and composition bar.
   - Add a pure delta helper to `utils.js`, with tests.
   - Retire the breakdown modal entry points.
5. **Week grain and capacity windowing** (D10, D11).
   - Add pure helpers in a new `js/buckets.js`: `weekBuckets(dayRows)`, `capacity(width, perBucket, grain)`, `gapFor(n, pmax)` and `windowRange(count, cap, end)`.
   - Each gets a `*.test.mjs` that proves: the sums equal the day rows; no bucket is lost or duplicated; the capacity stays in bounds.
   - The plot width comes from the chart element, so the sidebar mode is accounted for.
6. **Compact-slot chart** in `chart-main.js` (D1).
   - Add a pure slot-layout helper, with tests.
   - Use one `type:'custom'` series per model, and keep `buildBarTooltip` and `makeTokenBarColor`.
   - Retire `visibleBuckets` and dataZoom for the main chart. Resize the chart on sidebar toggle.
   - Apply the same slot layout to the hourly chart in `panel-daily.js`.
7. **History navigator** (D9). Add a new `js/history-nav.js`, then remove the activity strip and the insights bar entry.
   - An SVG area of weekly sums, with year marks.
   - A draggable, keyboard-operable window (`role="slider"`).
   - Its data comes from the same chart rows, so it needs no extra request.
8. **Calendar** (D9). Add the Flatpickr `onDayCreate` heat marks and the months overview panel, fed by `loadCalendarData`.
9. **Ranking, clients mini card and latest requests.**
   - Rank by the selected metric. On All time, add the Active column.
   - The detail card follows the grain, groups rows by bucket and uses the new pager text.
   - Relabel the Requests and Sessions "Input" headers as "Uncached" (D8).
10. **Responsive.**
    - At 1240px and below, the overview grid goes to one column.
    - At 720px and below:
      - The drawer replaces the sidebar.
      - The hero tabs show a one-line summary.
      - The scope segment scrolls horizontally.
      - The chart legend hint is hidden.
    - At 380px and below, the paddings tighten.
11. **Cache versions.** Bump `style.css?v=` and `app.js?v=` in `index.html` and in `tests/intraday-markup.test.mjs`.
12. **Docs and skill.**
    - The UI skill and the taste guide were already updated at approval: `references/ui-spec.md` has a "Dashboard shell" section, with mockup screenshots `shell-*.png`, and `FRONTEND_TASTE.md` carries D2 and D3. When the work ships:
      - Remove that section's "approved target, not yet the live UI" note.
      - Replace the three `shell-*.png` images with screenshots of the real page.
      - Correct any selector or measurement that changed during implementation.
    - In CLAUDE.md, update the "Frontend module layout" table for the new modules and the Date Range Picker note for the heat marks.
    - Add a bilingual CHANGELOG entry.

## Verification plan

- **Tests and gates.**
  - `node internal/web/static/tests/run-all.mjs`, `node --check` on every touched module, and `go test ./...`.
  - Grep gate: the forbidden chart patterns are absent from `chart-main.js` and `panel-daily.js`.
- **Dev instance.** `make build`, then restart **only the dev instance** (`bin/cc-otel.yaml`, ports 14317/14318/18899); production at `~/.cc-otel/` is never touched. Open `http://localhost:18899/?v=<n>`.
- **Data consistency.**
  - Yesterday vs 7 days: the chart, the detail table and the hero tabs agree for the same (date, model).
  - Hover a token bar: Total = Input + Output, and Input = Uncached + Cache Read + Cache Create. Repeat on a Week bar and a Month bar.
  - All time on the dev DB: the Week sums equal the day rows, and the Month sums equal `/api/daily?granularity=month`.
  - Reconcile the numbers: the Tokens tab Input against `/api/dashboard.total_input_tokens`, and the delta against a manual call for the previous window.
- **Windowing.** Step the window with ‹ ›, with the navigator drag and with the keyboard. No bar is narrower than 4px at 1440, 960 and 390 widths.
- **Sidebar.**
  - Ctrl+Alt+B and the toggle collapse and expand the sidebar at 1440 and 960.
  - The preference survives a reload.
  - The shortcut does nothing while typing in the model filter or with a dialog open.
  - At 390, the shortcut opens and closes the drawer.
  - The chart re-windows after each toggle.
- **Screenshots and keyboard.** Dark and light themes, at 1440, 960, 390 and 320 widths, with no horizontal overflow. Keyboard pass: the tab order, focus rings, the tab arrows, the navigator slider, the drawer, and Escape closing popovers and dialogs with focus returned.

## Rollback

Front end only. `git revert` the implementation commit(s), then `make build` and
restart the dev instance. There is no data migration. The cache versions and the
`cc-otel.sidebar` key are harmless if left behind; the key is ignored once the
code is reverted.

## Change history

- 2026-12-17 v1: draft. A top bar, six KPI tiles with an activity heatmap, the chart with a 112-day strip, and a tabbed detail card. The mockup was built locally (synthetic data; no upload).
- 2026-12-17 v2: the user reviewed v1. Their feedback, and how v2 answers it:
  1. "Merge token input, output and cache hit": they become one **Tokens** hero tab, which is also the chart metric selector (D7).
  2. "History may span 3+ years, so the days view must not take much space": the heatmap and the strip are replaced by Week/Month grain, capacity windowing and a 46px history navigator whatever the span, with calendar heat marks and a months overview for picking dates (D9–D11).
  3. "The layout still looks like the old one": the shell moves to a left sidebar with full-width view pages, and the KPI row becomes hero metric tabs fused with the chart (D6, D7).
  4. Follow-up: "the left sidebar must collapse and expand, with Ctrl+Alt+B as the shortcut". Added a toggle button, the global shortcut with its guards, and a remembered preference (D6).

  The mockup was rebuilt (v2; local only). Its consistency checker passes: 882 window cases and 2,356 render combinations, including every sidebar state × width.
- 2026-12-17: the user approved v2 as a whole (D1–D11), and implementation was handed to a separate agent.
- 2026-12-17: at the user's request, the cc-otel-ui skill (`ui-spec.md` "Dashboard shell", three reference images, and the skill descriptions) and `FRONTEND_TASTE.md` (D2, D3) were updated ahead of implementation, so the implementing agent reads one consistent rule set.
- 2026-12-17, after the first review: the user asked for the day heatmap back. The strip above the chart stays replaced by the history navigator (D9), but the whole usage calendar returns as **Data › Calendar** (`js/usage-calendar.js`): one cell per day of the current range, Cost / Tokens / Requests, five intensity levels, native tooltip per day, and a click opens that day. Money became gold and cache-read tokens green (D3 amendment).
- 2026-12-17, after the second review: the user asked for the history block to be resizable and for the heatmap to return "like GitHub's, but blue". A first cut turned the navigator into a heat ribbon; the user rejected that ("the timeline stays as it was, only make the sliding window resizable"). Final shape: the navigator keeps its line-and-area plot and gains a resizable window (pull an edge, or `+` / `-`; D11 amendment). The day heatmap returns to the page as the **Activity card** above the hero tabs: one row, GitHub-style 7-row grid at 10 px cells (one row of 22 px cells for ten days or fewer), blue for Tokens and Requests, gold for Cost, five rank bands shared with Data › Calendar, with active days, average per active day and the busiest day beside it; a day opens on click, `Calendar ›` opens the dialog. D9's "no heatmap on the page" rule is withdrawn for this one card.
