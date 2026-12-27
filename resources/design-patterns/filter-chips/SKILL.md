---
name: filter-chips
description: "Interactive filter chips & active facets: clear selected state, one-click remove (x), horizontal wrap/scroll, explicit \"Clear all\" when >=2 active. Not for: read-only status badges."
scope: component
---

# Filter Chips

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (27).mp4`
(50.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/filter-chips — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all six rules; frame adds idle/active/disabled specs, example counts 31 chairs/19 results/3 results illustrative, clear-all frame shows '0 filters' label oddity. Overlaps search-experience-system + empty-states (zero results) — owner curation.

## Rules

1. **chip states.** idle surface+border, active filled+check, disabled dimmed; states clearly distinct.
2. **combine logic.** OR within group widens, AND across groups narrows.
3. **count feedback.** update result count same frame as tap.
4. **clear-all.** single clear-all reset paired with live count.
5. **overflow.** one horizontal scrolling row with edge fade, never wrap into wall.
6. **active summary.** pin active filters sticky on top so users see why list shrank.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Interactive filter chips & active facets: clear selected state, one-click remove (x), horizontal wrap/scroll, explicit "Clear all" when >=2 active. Not for: read-only status badges.
- **Not for:** read-only status badges or navigation tabs
