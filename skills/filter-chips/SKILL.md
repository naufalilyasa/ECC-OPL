---
name: filter-chips
description: "Filter chips — 200 results, three taps, 12 left: one chip three states (idle surface+border, active filled+check, disabled dimmed no results behind it; active looking like idle feels broken), OR within a group widens, AND across groups narrows, every tap needs an answer (update result count same frame, silence makes users tap twice), one clear-all always paired with count (stacked filters trap people, always leave an exit), ten chips never fit a phone (one horizontal scrolling row, fade edge hints more, wrapping wall buries results), pin active filters on top (filters out of sight get forgotten, users must see why list shrank). Make sure to use this skill whenever building or reviewing filter chips, faceted search, product listing filters — even if user only says 'filter kami user tap dua kali' or 'chip filter numpuk nutupin hasil'."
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
