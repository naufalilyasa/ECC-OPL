---
name: bulk-actions
description: "Multi-select & floating bulk action bars: indeterminate select-all, clear selected count, sticky contextual bar, explicit scope (\"all 50 on page\" vs \"all 420\"). Not for: single-item buttons."
scope: component
---

# Bulk Actions

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (52).mp4`
(50.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-verified designmotionhq.com/patterns/bulk-actions 2026-12-25: all rules match web exactly (three states partial->select-all, Select all 247 matching, live count 247->96 on filter, shift range + ids survive paging, no confirm echo count 10s undo ring). IG/FB official posts not indexed at check. Overlaps data-table-ux + undo-ux + destructive-actions + pagination — owner curation.

## Rules

1. **tri-state.** header checkbox three states empty/partial/checked; indeterminate dash not optional; clicking partial selects everything, never clears.
2. **name-the-number.** select-all grabs visible rows only (6 on screen, 247 in table): label 'Select all 247 matching', never bare 'all'; count re-reads live as filter changes.
3. **shift-range.** shift-click picks a range; desktop users expect it.
4. **selection-is-state.** selection lives in app state (selectedIds), not visible rows/DOM; survives paging.
5. **undo-not-confirm.** destructive bulk: no confirm modal; echo count in button (Delete 247), run immediately, undo 10 seconds with countdown; reversible beats careful.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Multi-select & floating bulk action bars: indeterminate select-all, clear selected count, sticky contextual bar, explicit scope ("all 50 on page" vs "all 420"). Not for: single-item buttons.
- **Not for:** single-item row actions or filter bars
