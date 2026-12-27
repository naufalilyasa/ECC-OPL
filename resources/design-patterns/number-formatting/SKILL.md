---
name: number-formatting
description: "UI number, currency & KPI formatting: tabular-nums alignment, locale-aware currency/decimals, compact K/M/B with exact tooltip, explicit units & signs. Not for: text inputs or masking."
scope: component
---

# Number Formatting

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (58).mp4`
(50.2s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pattern NOT in designmotionhq.com/patterns index (76 patterns) at check; adjacent web Data Table pattern agrees tabular figures + right-align numeric columns; IG/FB official posts not indexed. Video is primary source for abbreviation/relative-time/currency rules. Frame examples: 1,111/8,888 ragged edge, decimals 1,204.50/8,840.00 aligned, 1K=1,000 1M=1,000,000 1B=1,000,000,000, 24h boundary 2h ago vs Mar 3, $ pinned left decimals aligned. Overlaps data-table-ux + real-content-overflow (tabular-nums) — owner curation.

## Rules

1. **tabular-figures.** tabular figures lock every digit to same width (frame font-variant-numeric: tabular-nums); proportional 1 thin 0 wide makes columns wobble, decimals snap into straight column.
2. **right-align-numbers.** right-align numbers, left-align text; eye compares magnitude by last digit, not first.
3. **abbreviate-big.** abbreviate big values compact by default (1K thousand, 1M million, frame 1B billion), full precision exact value on hover.
4. **relative-recent.** relative time for recent, absolute for old (frame relative under a day, 24h boundary: 2h ago beats 14:32, older shows Mar 3).
5. **pin-currency.** pin currency symbol out of number column, align decimals not dollar signs (frame $ pinned left, decimals aligned).

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** UI number, currency & KPI formatting: tabular-nums alignment, locale-aware currency/decimals, compact K/M/B with exact tooltip, explicit units & signs. Not for: text inputs or masking.
- **Not for:** credit-card/phone input masking or form validation
