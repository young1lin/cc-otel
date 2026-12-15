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

## Measurements and hierarchy

Use CSS pixels. The following values describe working CC-OTEL components and are starting points for similar surfaces. Measure at the target width, including a real scrollbar.

| Part | Starting values | Check |
|---|---|---|
| Text | 16/600 dialog title, 14/600 prominent task, 13/600 section, 12/400 supporting, 11–12 numeric metadata | System UI stack for prose, `--font-mono` and tabular numbers for aligned values |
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
