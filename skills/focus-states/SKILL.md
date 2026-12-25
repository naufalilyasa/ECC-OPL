---
name: focus-states
description: "Focus States — press Tab where did focus go: outline none is not style choice, ring needs 2px width 2px offset 3:1 contrast every background light and dark, kill default ship better one, focus-visible click no ring Tab ring, focus follows DOM not layout visual order equals DOM order, modal traps focus Tab wraps Escape closes hands focus back to opener, skip link first element invisible until focused jumps 40 links one press. Make sure to use this skill whenever reviewing keyboard navigation focus ring modal a11y skip link — even if user only says 'outline kami matikan biar bersih'."
---

# Focus States

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (37).mp4`
(56.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/focus-states (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all rules; web says 'enough contrast' without number, frame specifies 3:1 (examples 3.2:1 light+dark) + outline 2px solid #14B8A6. Frame-only: 40 links before content. Overlaps form-field-states focus ring + navigation-patterns — owner curation.

## Rules

1. **ring.** never outline none without better replacement; ring 2px width 2px offset 3:1 contrast light+dark.
2. **focus-visible.** focus-visible: mouse click no ring, Tab ring.
3. **dom-order.** focus follows DOM; visual order = DOM order, no CSS reorder teleport.
4. **trap.** modal traps focus Tab wraps; Escape closes returns focus to opener.
5. **skip-link.** skip link first element invisible until focused jumps nav one press.
