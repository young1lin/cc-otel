# CC-OTEL interface specification

## Start with the decision

Write a short state map before arranging controls. For example, in an import flow a person first picks a source, then checks the file and the effect of merging it, then confirms. Only the current step needs a prominent action. Leave important consequences visible next to that action. Put lookup instructions and pricing explanations under a named disclosure.

| Situation | Pattern | What to keep visible |
|---|---|---|
| Change a parameter such as Day / Month | Compact, labeled segment group | The selected value, with `aria-pressed` on each button |
| Filter by model or client | [Searchable select or multi-select](#select-menus) | One visible field, selected names or count, checkmarks in the list |
| Switch between independent panes | Equal-width tabs inside the content gutters | Active tab, associated panel and focus indicator |
| Review or confirm a bounded task | Centered dialog with an accessible title | What will change, main action, way out |
| Run a separate, less frequent action | Hairline divider and a short row | Name, consequence and a neutral button |
| Compare values across records | Dense table with stable columns | Units, time scope and exact identity where needed |
| Inspect an optional explanation or breakdown | `details` with a descriptive `summary` | Enough context to decide whether to expand |
| Choose what the main chart measures | [Hero metric tabs](#hero-metric-tabs) fused with the chart | The value, delta and context line of every metric, and which one is plotted |
| Show months or years of history | [Windowed chart plus history navigator](#long-histories) | The visible window, its position in the whole span, and the grain |
| Change a persistent layout preference | A quiet icon button with a keyboard shortcut, as for the [sidebar](#sidebar) | The current state, through `aria-expanded` and the tooltip |

Apply that reasoning to new tasks. A pricing editor might need a wider table, while a confirmation can fit in 420 px. Match existing controls in the same location first.

## Select menus

The reference is the Request Log model filter. Open the [offline example](../assets/select.html) to compare single and multiple selection with synthetic data. The example uses the [shared palette](../assets/example.css), [picker styles](../assets/select.css) and [interaction code](../assets/select.js).

Compare the [open list with two selections](select-dark.png), [inline search on a narrow screen](select-search.png) and [closed selection count](select-summary.png). In the search example, only one of the two selected models matches the query. Both remain in the filtered table.

### One field from closed to open

| State | Required behavior |
|---|---|
| Closed | Show one line with a value and chevron. Truncate long names in the field and expose the full label in the list. Keep the field width stable. |
| Open | For model and client lists with eight or more entries, replace the label with a magnifier and query input in the same slot. Keep the chevron at the far edge. Short lists, time buckets and month choices go straight to options. |
| Searching | Keep focus and the caret in the field. Filter case-insensitively across all typed words. Show “No matches” in the list when empty. Typing leaves the applied filter unchanged. |
| Navigating | Use a neutral `--surface2` highlight for the active row. Mark selected rows independently with semibold text and a trailing checkmark. Use `getModelColor` for model dots. |
| Refreshing | Preserve the query, stable option identities, highlighted row and scroll position when the same data returns. Preserve selections hidden by search. |
| Closing | Clear the transient query. Restore the committed value or summary in the same field, with no shift in nearby controls. |

**Avoid the double-field layout.** A selected-value box followed by a separately bordered search input makes one control appear to be two. The options panel contains only the list and its empty state.

| Geometry | CSS pixels and behavior |
|---|---|
| Field | 30 high in a toolbar, 32 in a dialog. Use 12 px text, an 8 px corner radius, a 14 px chevron and a 1 px neutral border. |
| Joined list | Align left and right edges. Use a 0 px gap, one hairline at the shared edge, square inner corners, rounded outer corners and one shadow. Invert the join when opening upward. |
| Options | 5 px list padding, 32 px minimum row height, 6 px row radius, 8 px model dot. Show up to eight rows, with internal scrolling for the rest. Let long names wrap. |
| Tight space | Keep 10 px viewport clearance. Open toward more room when the full list cannot fit below. A narrow model or client field may open a 220 px list, clamped to the viewport, with a 4 px gap. Preserve the field position while filtering. |

### Single and multiple selection

| Interaction | Single | Multiple with immediate updates |
|---|---|---|
| Pick a row | Commit the value and close. | Toggle that value, keep the list open and keep the query. One change per toggle. |
| Closed summary | Show the current label. | Show `All Models` with zero filters, the full name for one, or `3 models` for several. Expose the names to assistive technology. Never grow the toolbar with wrapping chips. |
| Reset | Choose the unfiltered entry. | “All Models” removes every restriction, including choices hidden by search. It is checked only when the filter is empty. Keep it separate from any bulk “Select all results” command. |
| Escape or outside click | Discard an uncommitted query. | Retain committed toggles and discard the query. |

Use a named combobox with `aria-expanded`, `aria-controls` and `aria-activedescendant`. Give the list a name and role `listbox`. Use `role="option"` and `aria-selected` for every row. Set `aria-multiselectable="true"` on a multiple list. Keep the checkmark decorative. Arrow keys move the highlight. Enter chooses or toggles. Space types a space in an editable query and can toggle in a non-editable list. Escape restores focus to the field before any enclosing dialog closes. Tab dismisses the list and continues in document order.

### Dashboard integration

The current dashboard picker and Request Log query accept **one** value. Use a native select with a unique ID and an accessible name. The dashboard enhances `select[data-picker]` at startup. Keep existing `change` handlers on the select and update its options as data arrives.

```html
<select id="usage-model" data-picker="models" aria-label="Filter usage by model">
    <option value="">All Models</option>
</select>
```

Use `data-picker="clients"` for clients. Both kinds offer search above seven choices. For a time interval use `makeBucketDropdown` in `js/bucket-dropdown.js`. For a control created after startup, call `enhanceSelect(select)` once and use the returned handle's `sync()` after setting `select.value` directly. Native controls remain usable when popovers are unavailable.

For multiple selection, follow the example's set of stable values and use a collection-aware filter. Adding `multiple` alone to a dashboard picker would still read only `select.value`. Verify that filtering, pagination, URL persistence and the endpoint can carry the collection before changing an existing filter.

Verify in light and dark themes at desktop width and 320–390 px. Compare field bounds before opening, after typing and after clearing. Check both opening directions, a long option, no matches, keyboard selection, Escape inside a dialog and a refresh during search. In Multiple mode, select two models using different queries, close and confirm the count. Reopen, verify both checkmarks, then reset to all.

## Dashboard shell

> **Status: live since 2026-12-17.** The running dashboard follows `docs/internal/design/ui-shell-redesign.md` (v2, approved 2026-12-17, decisions D1–D11). The record of the work, with deviations, is `docs/internal/impl/ui-shell-redesign.md`. The interactive mockup `docs/internal/design/ui-shell-redesign.mockup.html` remains the visual reference (synthetic data; it opens from `file://`). Every selector named here exists in `internal/web/static/`.

The images below are screenshots of the real page: the [desktop dark theme at All time by month](shell-dark.png), the [light theme with a collapsed rail and the Cost metric](shell-light-rail.png), and the [390 px layout](shell-mobile.png), and the [Usage calendar dialog](usage-calendar.png). The [Activity card at All time in the dark theme](activity-card.png) shows the GitHub-style day heatmap; the [history navigator at All time by day](history-nav-resize.png) shows its window shrunk to the right end by pulling an edge.

| Region | Contents | Rule |
|---|---|---|
| Sidebar | The brand and collapse toggle. **Views:** Overview, Sessions, Requests, Clients and Rate, with counts. **Data:** Calendar, Pricing and Import, which open dialogs. **Footer:** Live status and theme. | The only global navigation. It never holds range, metric or filter controls. |
| Page header | Title; scope line; scope segment `Today ▾ / 7 days / 30 days / All time`; **Custom** (Flatpickr) | The segment sits on the title row, right-aligned (`#day-dropdown-btn`, `.range-btn`, `#custom-range-wrap`), and wraps under the title on phones. The scope line names the dates, day count, models, clients and the comparison window. |
| Hero metric tabs | Cost, Tokens, Requests | The selected tab is the chart metric. There is no second metric switch. |
| Activity card | **Activity**; range subtitle; the day heat map (7 rows, one cell per day); Active days / Avg per active day / Busiest day; legend; `Calendar ›` | `#activity-card`, the first card of the Overview, 140 px tall at 1440 × 900 so the chart and the History navigator stay in the first screen. `renderActivity` in `js/usage-calendar.js` draws it from `state.calendar` for the current range; it follows the hero metric tab. Ten days or fewer: one row of 22 px cells. Longer histories scroll sideways with the latest weeks in view. Clicking a day opens it. On phones the grid stacks above one title row and the totals. |
| Chart zone | "<Metric> by model"; ‹ ›; Day / Week / Month; history navigator (line-and-area plot with a resizable window); legend key | It shares one card with the tabs. `#grain-switch` is hidden (`hidden` attribute) under 60 days, when the chart stays daily. |
| Overview grid | Models ranking (`minmax(0,1fr)`) beside a 340 px column of Clients and Latest requests | The ranking follows the selected metric. The top 8 show, and `#more-models` is a full-width footer button. The grid becomes one column at 1240 px and below. |
| Detail card | Daily / Weekly / Monthly detail, By date / Timeline / Hour of day, model filter, pager `1–12 of N rows ‹ 1 / 12 ›` | It follows the chart grain and keeps the pinned two-row header. The date cell reads `Thu, Dec 17` in ranges of seven days or less, `Dec 17` in longer day ranges, `Nov 9 – Nov 15` for weeks and `Dec 2026 (to date)` for the current month. |

The page content is at most 1480 px wide with 28 px gutters (20 px for the rail, 16 px on phones). The header is sticky, with a translucent `--hdr` fill and a blur. The title is 20/650, and the scope line is 12 px muted. Cards have a 12 px radius and a 1 px `--border`, with 16 px between them.

### Sidebar

| Mode | When | Geometry |
|---|---|---|
| Full | No preference and wider than 1100 px, or the preference `full` above 720 px | 232 px. Nav rows 32 px high with a 7 px radius, a 16 px icon, the label, and a muted 11.5 px count. |
| Rail | No preference at 721–1100 px, or the preference `rail` above 720 px | 64 px. Icons only, in 40 px targets. Section labels become 28 px hairlines. Theme becomes one icon button. |
| Drawer | 720 px and below | 272 px off-canvas, over a scrim, opened from a menu button in a 48 px top bar. |

- The current view uses a graphite `--nav-on` fill and semibold text, never the accent colour. It is marked with `aria-current="page"`.
- **Toggle button.** It sits in the brand row, or under the logo in the rail.
  - Attributes: `aria-label="Toggle sidebar"`, `aria-expanded`, `aria-controls="sidebar"`, `aria-keyshortcuts="Control+Alt+B"`.
  - The tooltip names the action and the shortcut: "Collapse sidebar (Ctrl+Alt+B)".
  - Every rail icon keeps its accessible name and a tooltip.
- **Ctrl+Alt+B.** One `keydown` listener on `window`.
  - Matching: `event.code === 'KeyB'` with Ctrl and Alt, and no Shift or Meta. Using the key code means Control+Option+B also works on macOS.
  - Ignored when:
    - The key is repeating or an IME is composing.
    - Focus is in a text input, `textarea`, `select` or `contenteditable`. Windows reports AltGr as Ctrl+Alt, and AltGr+B types `{` on Czech and Hungarian layouts.
    - A dialog is open.
  - Focus stays where it was. A click on the toggle keeps focus on the toggle.
  - On phones the same toggle and shortcut open and close the drawer.
- **Preference.** It is stored as `localStorage['cc-otel.sidebar']` (`rail` | `full`). Without it, the mode follows the width.
- **Transitions.**
  - The width animates over 160 ms, with no animation under `prefers-reduced-motion`.
  - The main chart resizes and recomputes its window capacity after every change.
  - Opening the drawer moves focus to the current view. Escape or closing returns focus to the menu button.

### Hero metric tabs

- **Layout.** Three tabs in a `1fr 1.4fr 1fr` grid. Tokens is wider because it carries the composition.
  - Each tab has a 12 px label, a 26/650 value, and a 12 px muted delta (`↑ 3.4%`, against the previous equal window; none for All time).
  - Under the value is one context line: `$/day · $/request`, the token composition, or `per day · tokens per request`.
- **Selected state.**
  - The selected tab uses `--surface`, a 2 px `inset` top rule in `--text`, and no bottom border, so it opens into the chart beneath.
  - Unselected tabs sit on `--tab-off`.
  - Hierarchy comes from graphite and weight. Neither the accent colour nor green and red on the deltas is used.
- **Tokens tab.**
  - The total = input side + output.
  - A cache-hit ring: cache read ÷ input side.
  - A 6 px composition bar: cache read / uncached / cache create / output. Each segment is at least 1.5% wide so it stays visible. Cache read is green (`--ok`); the other three keep their token colours.
- **Money.** Every amount is gold through `--cost` (`#ffd60a` on dark, `#9a6700` on light): the Cost tab value and its context line, the Cost columns, per-request amounts, chart tooltips. Yellow elsewhere is still a warning colour. Rates in the Pricing table and chart bar colours (colour = model) do not change.
  - The line `Input X (incl. cache) · Output Y`. Input is `total_input_tokens`.
  - The bar is a KPI meter. The two-segment rule for chart bars still applies to the chart.
- **Keyboard.** Use `role="tablist"` and `role="tab"` with `aria-selected` and a roving `tabIndex`. Arrow keys move from the focused tab, and Home and End reach the ends.
- **Phones.** Show the label and value only, followed by one summary line under the tabs.

### Usage calendar dialog

Sidebar **Data › Calendar** opens the day heatmap of the current range (`#calendar-modal`, `js/usage-calendar.js`). The same grid is on the Overview page as the **Activity card** (see Dashboard shell), drawn from the same `state.calendar` rows through the same cell builder and level function, and both read the theme tokens `--heat-rgb` / `--heat-max`, so a day keeps its colour wherever it appears.

- **Shell.** The same dialog specification as Pricing: `width: min(760px, 100%)`, 14 px radius, `--pop` fill, `--border-strong` edge, a header row with the title, a subtitle, the `Cost / Tokens / Requests` segment right-aligned, and the close button. The footer holds `Done`.
- **Headline.** `Usage Calendar · avg/day <value> <metric> · active days N · <from> → <to>`, 12 px semibold muted, with the six-step legend (Less … More) on its right.
- **Grid.** One cell per day of the range, Sunday to Saturday in rows, columns in date order, with the weekday column on the left and a month label over the first column of each month. Days without usage stay at level 0 and are disabled; padding days are 35% opacity.
- **Layout mode by span.** 10 days or less: one row of 30 px cells without weekday labels (strip). 8 weeks or less: 30 px cells, centred. 18 weeks or less: 22 px cells, centred. Longer: 13–26 px cells, sized to fill the dialog, scrolling horizontally beyond that.
- **Colour follows the metric.** Five levels by rank, like GitHub's contribution graph: each band holds about a fifth of the days with usage (`calendarIntensityLevel`), so one heavy day does not wash the rest out. The Activity card uses the same function. Tokens and Requests use the accent blue; Cost uses gold (the theme tokens `--heat-rgb` / `--heat-max`, overridden for Cost on `.usage-calendar-body`). Levels 1–4 are the colour at 22 / 40 / 58 / 76% alpha over `--surface2`; level 5 is the solid colour.
- **Interaction.** Hovering a cell shows the native tooltip (date, tokens, cost, requests, top model). Clicking a day with data closes the dialog and opens that day; `Done`, Escape and the close button leave the range unchanged. Cells are `<button>`s with the date in `data-date`.
- **Phones (720 px and below).** The title shrinks beside the close button, the segment takes its own full-width row, and the headline wraps above the legend.

### Long histories

The data may span three or more years. Nothing on the page may grow with the span.

- **Compact slots.** A bucket draws bars only for the models active in it, in a fixed model order. Never reserve a slot for an idle model; grouped series that do so produce needles.
- **Grain.** Offer Day / Week / Month for any range of 60 days or more, and keep shorter ranges daily.
  - The backend groups only by day and month, so weeks are summed in the browser from day rows.
  - Weeks start on Monday and are labelled by their start date. The week that contains Jan 1 is labelled with the year.
- **Capacity window.**
  - Show as many buckets as fit at a minimum bar width of 4 px for days or 5 px for weeks and months, sized for the 90th-percentile number of models per bucket.
  - Gaps: 3 px up to 12 buckets; 2 px up to 31 buckets when fewer than 6 models share one; otherwise 1 px.
  - At most 60 buckets; on phones, at least 4.
  - ‹ › step the window, and the subtitle says how much is shown ("25 of 37 months").
  - Do not use the ECharts dataZoom slider for the main chart.
- **History navigator.** It is 46 px high whatever the span, and appears whenever the chart is windowed. On long ranges it also appears when the whole range fits, as one full-width window that can be shrunk again.
  - It draws the same neutral line-and-area plot as before the redesign: one point per bucket at the bucket's centre, up to 38 px above the baseline and sized by the chart metric, a `--nv-fill` area closed under a 1 px `--nv-line`, with year marks under it. On a daily chart the points are weekly sums (`state.chartWeekBuckets`, `silhouettePaths`), so the line stays readable over years; the window still maps onto the chart's buckets. It carries no colour of its own and never becomes a heat map (operator call 2026-12-17: the timeline stays as it was); the day heat lives in the Activity card and Data › Calendar.
  - A 1 px window outlines the visible part with two edge handles; the rest is dimmed with `--nv-dim` (58% dark, 64% light), light enough to read the heat.
  - It works as `role="slider"`: drag the window to move it, pull an edge (12 px hit area) to resize it (two buckets minimum), Arrow ±1, PageUp/PageDown ± one window, Home/End, and `+` / `-` to resize by about a tenth (at least one bucket), with an `aria-valuetext` that names the dates. Pointer interactions use pointer capture on the element.
  - A window sized by hand (`state.chartCap`) wins over the computed capacity until a new range or grain loads; live refreshes keep it.
  - It reuses the chart rows and makes no extra request.
- **Calendar.**
  - For day-level detail, the Custom range picker marks each day by its cost quartile, through the Flatpickr `onDayCreate` hook.
  - Its month title opens a months overview with years in rows, each month tinted by cost. Picking a month selects it as the range.
  - Never add a third day heatmap: the Activity card is the one inline grid and Data › Calendar the dialog. Do not turn the history navigator into a heat map.

### Avoid

- A top bar that mixes scope, layout preferences, status and administration.
- Separate KPI tiles for parts of one quantity, such as Input, Output and Cache hit.
- Detail tabs that hide whole views below the chart. Give them sidebar pages instead.
- Any page element whose size depends on the history length.

### Check the shell

- Load 1440, 960, 390 and 320 px in both themes, with no horizontal overflow.
- Toggle the sidebar with the button and with Ctrl+Alt+B at 1440 and 960, reload, and confirm the preference holds.
  - Press the shortcut while typing in a filter and with a dialog open, and confirm nothing happens.
  - At 390 the shortcut opens and closes the drawer.
- Switch the metric tabs with the keyboard, and confirm the chart title, the bars and the ranking follow.
- On All time, step the window with ‹ ›, by dragging, and with the keyboard. No bar is narrower than 4 px.
- Hover a Day, a Week and a Month bar: Total = Input + Output, and Input = Uncached + Cache Read + Cache Create.

## Measurements and hierarchy

Use CSS pixels. The following values describe working CC-OTEL components and are starting points for similar surfaces. Measure at the target width, including a real scrollbar.

| Part | Starting values | Check |
|---|---|---|
| Text | 16/600 dialog title, 14/600 prominent task, 13/600 section, 12/400 supporting, 11–12 numeric metadata | The system UI stack with `font-variant-numeric: tabular-nums` for prose and aligned values. `--font-mono` for IDs, request IDs, URLs and code (D2). |
| Group spacing | 4 between label and hint, 6–8 icon to label, 10 between actions, 12–16 between groups, 16–20 outer inset | Title, tabs, content and footer share a left or right edge |
| Standard dialog | 550 max width, 20 inside, 16 inside narrow layouts, 16 minimum viewport clearance | Vertically scroll the body when necessary, keeping title and close reachable |
| Controls | 22 high compact toolbar segment, 30 dialog segment, 32 minimum action, 34–36 for narrow screens | Match the height and baseline of siblings. Increase touch area when needed |
| Segments | 2–3 inset, 2–4 gap, 6 inner radius, 8 outer radius | No label movement on selection, visible keyboard ring |
| Surfaces | 1 px border, 6/8/12 radii for small controls/buttons/panels | One visual boundary per group. Use space before adding a new border |
| File zone | 24 vertical padding, 16 horizontal, 28 stroke icon, 12 gap before action | Collapse to a file summary after selection |
| Feedback | 120–180 ms color, border or opacity, 2 px focus outline | Stable size while pressing and hovering. Respect reduced motion |

### Theme recipe

Use the tokens in `internal/web/static/style.css`. The offline [example CSS](../assets/example.css) carries a local palette so it runs outside the repository. Reuse the application's tokens when adapting a component.

- Page → `--bg`. Panel → `--surface`. Recessed group or neutral action → `--surface2`. Selected segment → `--surface3` with full text, a thin border and slight shadow.
- Main action → `--text` fill with `--bg` label. Keep the remaining actions neutral. Use `--accent` sparingly for links or meaningful selection. Pair semantic colors with text or a recognizable shape.
- Money is drawn in `--text` like any other value, not in yellow. Yellow is for warnings only (D3). Aggregated cost shows 2 decimals, and a single request's cost shows 4 (D4).
- For small secondary text, try `color-mix(in srgb, var(--text-muted) 70%, var(--text))`. Measure the result against the actual surface in both themes. Aim for 4.5:1 for normal text and 3:1 for meaningful control boundaries.
- Use aligned `currentColor` SVGs. Let a visible label carry the name. Provide an accessible name on icon-only buttons. Skip decorative gradients, oversized headers and repeating cards around every row.

## A worked example from the import dialog

| State | Visible UI | Avoid |
|---|---|---|
| [Database entry](database-dark.png) | One click or drop target with accepted format and size, a quiet Codex action below | Empty archive headers, repeated choose actions, backend table names in introductory copy |
| [Cursor history](cursor-light.png) | Same picker geometry, optional help, aligned history when present | Large gaps reserved for hidden status or progress |
| [File selected](cursor-preview.png) | Filename and size, impact counts, option, change and confirm buttons | Displaying the previous job's result with a fresh selection |
| Working | One status, progress and exact counts, disabled conflicting actions | Repeated labels and contradictory enabled states |
| Failure or success | Actionable error or result counts and a useful next action | Raw exception dumps or color-only signals |
| [Narrow confirmation](cursor-mobile.png) | Option on its own line, intact action group, history date below filename | Action buttons touching or an outer horizontal scrollbar |

### Reusable file input pattern

Use a single focusable button. A styled span can draw the call to action inside it. File selection and drop should reach the same validation and preview function. Keep server-side validation and any existing limits.

```html
<section class="picker">
  <input type="file" accept=".csv" multiple hidden>
  <button type="button" class="zone">
    <strong>Drop usage CSVs here</strong>
    <span class="action">Choose files</span>
  </button>
  <p role="status"></p>
</section>
```

```css
.picker [hidden], .picker [role="status"]:empty { display: none; }
.picker [role="status"] { overflow-wrap: anywhere; }
.picker .zone {
  display: grid;
  justify-items: center;
  gap: 12px;
  width: 100%;
  padding: 24px 16px;
  color: var(--text);
  background: var(--surface2);
  border: 1px dashed var(--text-muted);
  border-radius: var(--radius);
  font: inherit;
  cursor: pointer;
}
.picker .zone > * { pointer-events: none; }
.picker .zone:focus-visible { outline: 2px solid var(--text-muted); outline-offset: 2px; }
.picker .zone:enabled:hover, .picker .zone.dragging { background: var(--surface3); }
.picker .zone.dragging { border-style: solid; }
.picker .zone:disabled { opacity: .6; cursor: default; }
.picker .action {
  padding: 7px 14px;
  font-size: 12px;
  font-weight: 600;
  border-radius: var(--radius-sm);
  background: var(--text);
  color: var(--bg);
}
```

```js
function initPicker(root, onFiles) {
    const input = root.querySelector('input');
    const zone = root.querySelector('.zone');
    const select = files => {
        if (!zone.disabled && files?.length) onFiles(Array.from(files));
    };
    zone.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
        select(input.files);
        input.value = '';
    });
    zone.addEventListener('dragover', event => {
        event.preventDefault();
        if (!zone.disabled) zone.classList.add('dragging');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('dragging'));
    zone.addEventListener('drop', event => {
        event.preventDefault();
        zone.classList.remove('dragging');
        select(event.dataTransfer?.files);
    });
}

const picker = document.querySelector('.picker');
initPicker(picker, files => {
    // Replace this local feedback with the application's validate-and-preview step.
    picker.querySelector('[role="status"]').textContent =
        files.map(file => file.name).join(', ');
});
```

For asynchronous previews, invalidate old responses when the file or an option changes. Use `textContent` for filenames and errors. Keep preview and submit options in sync. See `js/cursor-import.js` for the shared form and preview sequence.

## Layout and interaction checks

- Use `minmax(0, 1fr)` or `min-width: 0` on the flexible column. Wrap long identifiers at separators. Keep short numeric headers intact. Allow paragraphs to wrap even when the surrounding table defaults to `white-space: nowrap`. Place missing-data messages outside wide tables.
- Make hidden states win over scoped `display: flex` or `display: grid`. Check the computed style. Remove padding and margins on containers with no active content. Hide an empty footer as a unit.
- For tabs, synchronize `aria-selected`, `tabIndex`, `aria-controls`, `aria-labelledby` and the panel's `hidden` state. Arrow keys move within the group. Home and End reach the boundaries. Use `aria-pressed` for independent mode buttons. Keep focus visible in both cases.
- For dialogs, support Escape and a named close button. Keep Tab inside and restore focus to the opener. In CC-OTEL use the existing modal integration. The [standalone example](../assets/example.html) uses native `showModal()` to provide focus containment without app dependencies.
- Test 320 and 375 px, a short laptop viewport, desktop, and 125% zoom. Try long names, no records, busy, failure and success. Check resizing with a disclosure open. A genuinely wide data grid may scroll inside its own boundary.

A quick browser console diagnostic for the open dialog follows. Inspect each result to distinguish accidental overflow from deliberate clipping or a scrollable grid.

```js
const root = [...document.querySelectorAll('dialog[open], [role="dialog"]')]
    .find(el => el.getClientRects().length && !el.closest('[aria-hidden="true"]'));
if (root) {
    console.table([root, ...root.querySelectorAll('*')]
        .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
        .map(el => ({ node: el.id || el.className, width: el.clientWidth,
            needed: el.scrollWidth, overflow: getComputedStyle(el).overflowX })));
}
```

## CC-OTEL integration

- Start at `internal/web/static/`. Use `index.html` for semantic markup, `style.css` for scoped styles, and `js/` modules wired by `app.js`. Network calls live in `js/api.js`. Keep pure view-state logic independently testable.
- Look up `#granularity-switch` for toolbar density, `.rate-seg` for panel controls, and `#database-import-modal` with `js/import-db.js` for dialog wiring. Preserve shared button selectors and the pinned chart, tooltip and Daily Detail semantics.
- For changes to embedded assets, follow the repository cache-version convention and its assertion in `tests/intraday-markup.test.mjs`. Check edited JS with `node --check`. Run focused Node tests, `node internal/web/static/tests/run-all.mjs` and the relevant Go tests from the repository root.
- Follow the project's verification checklist. Use a development build with the development configuration on 14317, 14318 and 18899. Verify the database path via `/api/status` before testing writes. Use synthetic fixtures for write tests and portable screenshots. Keep the user's review instance available if requested.
- Inspect a cache-busted page. Compare Yesterday and 7 Days, confirm the same model and date agree in the chart and table, and capture the relevant states in context. Record what was actually verified.
