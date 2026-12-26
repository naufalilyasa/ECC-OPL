---
name: data-table-ux
description: "Data tables & grids: right-aligned tabular numbers, hairline rows, 40/48/56px density tokens, tri-state sort, select-all indeterminate, container-responsive stack. Not for: chart grids or card grids."
metadata:
  origin: ECC-OPL
  category: pattern
  rules: rules.json
scope: component
---

# Data Table UX

Use this skill when designing, building, reviewing, or fixing a data table, grid, invoice list, dashboard table, admin list, or any dense tabular UI. Treat the table as a system of six decisions, not a spreadsheet pasted into a page: alignment, rows, density, sticky context, cells, and actions.

## 1. Align by data type

- Right-align numbers (money, quantities, percentages) and use tabular figures (`font-variant-numeric: tabular-nums`) so digits line up vertically like a receipt and amounts can be compared at a glance.
- Left-align text (names, descriptions, IDs that read as labels). Center only short, fixed-format values such as status dots or icons, and keep the header aligned with its column's data.
- Never center or left-align a numeric column; proportional, left-aligned digits jitter and force the reader to parse every value individually.
- Keep one alignment rule per column across header, body, and footer totals.

## 2. Calm rows, no zebra by default

- Skip zebra striping as the default. Stripes fight the content and add visual noise; use a single thin hairline divider between rows instead.
- Use a hover state (and a visible focus state) to show which row is active. Hover is feedback, not decoration.
- Reserve zebra stripes for the rare case that earns them: very wide rows where the eye must travel far horizontally, or comfortable-density read-only reports. If stripes are used, keep contrast extremely low.
- Make the whole row the selection target when rows are selectable: full-row tint plus an accent edge bar, not just a small checkbox hit area. Show partial (indeterminate) selection state distinctly from full selection.

## 3. Density is a token, not a guess

- Offer density as an explicit choice with named presets, for example Compact 40px (operations, scanning many rows), Default 48px (everyday use), Comfortable 56px (review, reading carefully).
- Drive row height from one design token/control so switching density changes rhythm predictably everywhere, including cell padding and line clamp behavior.
- Match the default preset to the task: ops/monitoring screens default compact; customer-facing or review screens default comfortable. Persist the user's density choice when the product allows preferences.
- Do not shrink font size to fake density; density is row height and padding, not smaller text.

## 4. Sticky context while scrolling

- Pin the header on vertical scroll so column meaning never scrolls away.
- Pin identity columns (the name/ID the row is about) on horizontal scroll so context stays visible when many columns overflow.
- Add a subtle shadow or divider on the sticky edge so users can tell pinned content from scrolling content.
- Keep sticky behavior working with sorting, filtering, and virtualization; a sticky header that breaks under virtual scroll is a bug, not a trade-off.

## 5. Cells answer questions

- An empty cell is a question. Show a dash (—) for missing data instead of a blank, so "no value" is distinguishable from "failed to load" or "zero". Use a real zero when the value is zero.
- Truncate long text with ellipsis and reveal the full value on hover/focus via tooltip. Do not wrap cell text into multi-line rows unless the column is explicitly a description column; wrapping destroys row rhythm.
- Never truncate numbers. If a number does not fit, widen the column, abbreviate with a clear format (e.g. 1.2M with exact value in tooltip), or drop a less important column.
- Format values consistently per column: same decimal places, same currency placement, same date format. Inconsistent formatting reads as different data.

## 6. Actions without noise

- Do not show edit/delete icons in every row by default; an always-visible action column is noise that competes with the data.
- Reveal row actions on hover and on keyboard focus (`:focus-within`), so keyboard users get the same access as mouse users.
- Keep a kebab (⋮) menu reachable on touch devices, where hover does not exist. Never make an action hover-only with no touch/keyboard path; that is an accessibility failure, not minimalism.
- Keep the primary action discoverable: if one action is the main reason the table exists, it may stay visible while secondary actions move into the kebab menu.
- Show sort arrows only on the actively sorted column. Sort is tri-state: ascending -> descending -> back to original order. A binary toggle that loses the natural order forever is a defect.
- Expose sort state accessibly (`aria-sort` on the header) and make headers real buttons.

## Automated gate rules

Machine-checkable rules for this skill live in `rules.json`, paired with PASS/FAIL HTML fixtures under `fixtures/`.
- **Deterministic checks (`evaluation: "deterministic"`)**: evaluated against rendered DOM computed styles and accessibility semantics (`block` only for high-precision rules verified at zero false positives on fixtures; `warn` for context-sensitive checks).
- **Judgment checks (`evaluation: "judgment"`)**: explicitly deferred to canvas/human review (never promoted to `block`), covering task-fit density selection, zebra justification, tooltip clarity, tri-state sort interaction, virtualization, and mobile card ranking.

## Audit checklist

When reviewing an existing table, check in this order and report findings per decision:

1. Alignment: numbers right + tabular figures? Text left? Headers match columns?
2. Rows: zebra stripes present without justification? Hairline dividers? Hover/focus row state?
3. Density: named presets or one guessed height? Token-driven? Default matches task?
4. Sticky: header pinned vertically? Identity column pinned horizontally? Edge shadow?
5. Cells: blanks instead of dashes? Wrapped text breaking rhythm? Truncated numbers? Inconsistent formats?
6. Actions: icon noise in every row? Hover-only actions with no touch/keyboard path? Sort arrows on inactive columns? Binary sort losing original order?

Also verify: empty state (no rows), loading state (skeleton rows at final density), error state, pagination or virtualization behavior, and narrow-screen behavior. On small screens, do not just shrink the table: rank columns by importance (identity, value, state first), stack secondary fields under the primary line, and expand row details inline on tap instead of navigating away.

## Implementation notes

- Prefer semantic table markup (`table`, `th`, `td`) for tabular data; use CSS grid only when the layout truly is not a table, and keep ARIA grid semantics correct if you do.
- Sticky header: `thead th { position: sticky; top: 0; }` with an opaque background. Sticky first column: `position: sticky; left: 0;` on both header and body cells of that column, with z-index above scrolling cells and below the header corner.
- Truncation needs `max-width`, `overflow: hidden`, `text-overflow: ellipsis`, and `white-space: nowrap` together; test with the longest realistic value, not lorem ipsum.
- Test with real data shapes: very long names, missing values, negative amounts, large totals, and enough rows to scroll both directions.

## Source

Distilled on 2026-12-12 from the Design Motion reel "Data table is a system, here are 6 tips for better UX" (https://www.facebook.com/reel/1268917731967815/), cross-checked against the same video on Instagram and the creator's data-table pattern page (https://designmotionhq.com/patterns/data-table). Accessibility guardrails on hover-only actions were added from practitioner pushback in the reel's comments.

## Gabungan kurasi katalog

Owner menyetujui paket kurasi Lyra 2026-12-26: `data-table-system` merge ke `data-table-ux` (kanonis). Bila angka bertabrakan, aturan `data-table-ux` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

### Data Table System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (63).mp4`
(76.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: designmotionhq.com/patterns/data-table agrees tabular right-align, sticky header + freeze first column, density as token; IG/FB official posts not indexed. CONFLICTS: web density example 36/48/60px vs video 40/48/56; web zebra stripes help at comfortable spacing vs video stripes only earn very wide rows; web adds tri-state sort (asc -> desc -> original), whole-row selection target, select-all indeterminate — video only sort arrow on active column, no selection rules; video empty-dash/truncate/hover-actions not on web page. OVERLAP: same six decisions as existing data_table_ux skill (distilled 2026-12-12, in repo design-gate) — merge vs keep separate is owner curation, do not silently pick.

#### Rules

1. **align-by-type.** numbers right with tabular figures, text left; centered amounts never line up and eye can't compare — a column of amounts reads like a receipt.
2. **calm-rows.** no zebra by default (stripes fight content); one hairline between rows, hover lights the row you're on; stripes earn their place on very wide rows only (frame 12 columns wide).
3. **density-presets.** row height is a decision not padding: compact 40 ops, default 48 everyday, comfortable 56 review; three modes, one toggle.
4. **sticky-context.** pin identity/first column on horizontal scroll and pin header on vertical scroll (frame 12 columns, 6 on screen; position sticky left 0 top 0); context never leaves the screen.
5. **empty-and-truncate.** empty cell is a question (missing, zero, or loading?) — missing gets a dash not a blank; truncate long text with tooltip on hover instead of wrapping/exploding the row; numbers never truncate.
6. **quiet-actions.** action column on every row is noise (50 rows, 50 pencils); reveal on hover or focus, touch keeps a kebab; sort arrow only on the active column — one row, one set of actions.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Data tables & grids: right-aligned tabular numbers, hairline rows, 40/48/56px density tokens, tri-state sort, select-all indeterminate, container-responsive stack. Not for: chart grids or card grids.
- **Not for:** Recharts CartesianGrid, bento/card layout grids, or kanban boards

## Owner Decisions (2026-12-26)

- **Decision 4A (Owner-approved 2026-12-26):** Default row density tokens are `40 / 48 / 56px` (overridable via `DESIGN.md` `$spacing.density`). Zebra stripes remain **off by default** (opt-in via `DESIGN.md`). Web upgrades adopted: tri-state sort (`asc -> desc -> original`) and indeterminate select-all / whole-row selection.
- **Decision 10A (Owner-approved 2026-12-26, responsive-table):** Use CSS container queries (`@container`) scaled by column density: default `<640px` for `<=4` columns, `<700px` for `>=6` columns (overridable via `DESIGN.md`).

## Merged Pattern: responsive-table

### Responsive Table

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (64).mp4`
(83.9s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pattern not in designmotionhq.com/patterns index (76 patterns, checked 2026-12-25); IG/FB official posts not indexed. CONFLICT: UX Engine web page (designmotionhq.com, checked 2026-12-25) describes Responsive skill as what tables become under 640px vs video container breakpoint 700px for six columns — owner curation. OVERLAP: data-table-system/data_table_ux (tabular right-align), bottom-sheet reveal; merge vs separate is owner curation, do not silently pick.

### Rules

1. **rank-by-use.** don't shrink the table, restructure it: of six columns three fit one line — pick not the leftmost but ranked by use, identity / value / state; the ID leaves first, nobody reads it on a phone.
2. **stack-two-lines.** horizontal scroll hides half the row, stack instead: two lines per row, name left, amount right, status and due date underneath; the row reads as one thumb-sized unit.
3. **amount-slot.** cards kill comparison when amounts drift under names: one slot for the amount, top right on every card, tabular figures — a list of cards is still a column of numbers.
4. **label-ambiguous.** no header row on a card, so label the ambiguous: 'Due Mar 04' means something, 'Mar 04' alone doesn't, a dollar amount needs no label; sorting moves to a control (frame: Sort - Due date).
5. **hidden-not-deleted.** hidden isn't deleted: tap the row and invoice ID, notes and actions expand in place; a full record opens as a bottom sheet, never a new page for a glance.
6. **table-owns-breakpoint.** the breakpoint belongs to the table, not the screen: six columns needs 700px, below that cards via one container query @container (max-width: 700px) — same table in a desktop side panel becomes cards too (frame example 592px container).

## Merged Pattern: density-presets

### Density Presets Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (121).mp4`
(63.3s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web Data Table designmotionhq.com/patterns/data-table sepakat density sebagai token satu kontrol, tapi nilai web 36/48/60px vs frame video comfortable 52/16/15 dan dense 32/8/13; posting IG/FB resmi tidak terindeks saat cek. Frame: slider 38px buruk, Comfortable/Compact/Dense, form input 28px buruk rows 5 list row 32px, density global buruk, dense 32px vs 40px, UX Engine /ux-design $79. Konflik nilai density vs data-table-system (63) 40/48/56 + web 36/48/60; klaim Gmail tepat tiga dari kreator — keputusan kurasi owner.

### Rules

1. **three-tokens-together.** density changes three things at once: row height, padding, and font size (frame comfortable height 52px padding 16px font 15px; dense 32px/8px/13px); shrink only the font and rows stay tall with empty air around tiny text
2. **three-presets-no-slider.** offer three presets, comfortable, compact, and dense, no slider (frame slider 38px bad); Gmail ships exactly three because nobody wants to drag a slider to find a readable table
3. **tables-yes-forms-no.** density belongs to tables and lists; forms never get it because a cramped input is harder to tap and harder to read (frame input 28px bad)
4. **per-user-per-view.** save the choice per user and per view (frame density: global bad): same person wants a dense invoice table and a comfortable inbox inside one app
5. **default-from-pointer.** pick the default from the pointer: touchscreen starts comfortable and mouse starts compact since a finger needs a taller row (frame dense 32px vs 40px)
