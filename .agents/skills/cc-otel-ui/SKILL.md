---
name: cc-otel-ui
description: Design, implement, or review CC-OTEL dashboard UI. Use for the dashboard shell (collapsible sidebar, metric tabs, charts over long histories), searchable selects, multi-select filters, dialogs, tables, upload flows, responsive layout, and light and dark themes. Includes runnable examples and visual references.
---

# CC-OTEL UI

Aim for the compact graphite controls and legible data of a desktop monitoring utility. A user should recognize the current scope, the next action, and its consequences at a glance.

## Choose the right reference

- In the CC-OTEL checkout, first read `.claude/harness/FRONTEND_TASTE.md` in full and the relevant sections of `.claude/CLAUDE.md`. They govern visual decisions and data semantics. Inspect the actual markup, shared styles and rendering code before changing them.
- Read [UI specification](references/ui-spec.md) for measurements, component choices, state transitions and acceptance checks. For a standalone handoff, the specification, images and example travel together. Use the host project's integration and testing conventions.
- For the dashboard shell, read [Dashboard shell](references/ui-spec.md#dashboard-shell) first. That covers the sidebar and its Ctrl+Alt+B toggle, the page header, the hero metric tabs, the main chart, long histories, the overview grid and the detail card. It describes the live page. In the CC-OTEL checkout, `docs/internal/design/ui-shell-redesign.mockup.html` remains the visual reference to compare against, and `docs/internal/impl/ui-shell-redesign.md` lists where the implementation deviates from it.
- For selects, comboboxes and multi-select filters, read [Select menus](references/ui-spec.md#select-menus). Open the [offline picker](assets/select.html), compare Single and Multiple, and inspect [its styles](assets/select.css) and [behavior](assets/select.js). Search replaces the label in place. Keep the existing selection mode unless the task explicitly changes it.
- Compare [database entry](references/database-dark.png), [CSV history](references/cursor-light.png), [file preview](references/cursor-preview.png) and [narrow layout](references/cursor-mobile.png) when working on dialogs or file workflows. These use synthetic data.
- For a new panel or workflow, open [the interactive example](assets/example.html) directly in a browser. Read its [styles](assets/example.css) and [behavior](assets/example.js) alongside the markup. Try each data state, switch themes, then open Export. The sample works offline.

## Apply the pattern

1. Identify the user's immediate decision in each state. Keep the relevant fields, consequence and primary action together. Move optional explanations into disclosures. Give an unrelated action its own quiet row.
2. Match a nearby working component. Trace the winning rules for margins, font, display, white-space and disabled states. Check inherited global table rules and hidden flex/grid containers before adding overrides.
3. Use the existing theme tokens, semantic controls and scoped CSS. Render visible state and accessible state from the same value. Preserve working keyboard paths, URLs, data definitions and request behavior. Keep sample fixtures and demonstration controls out of the application.
4. For implementation, run the applicable checks in the specification. Inspect the real rendered result and fix concrete defects. For a review, report reproducible problems and their impact. For design guidance, show how the layout changes with the user's task.

Return the result in the user's language. Include the states and sizes actually checked, a screenshot or local preview when available, and any remaining uncertainty. A request for UI work alone grants no release or production access.
