---
name: focus-states
description: "Keyboard focus visibility & navigation: distinct :focus-visible ring >=3:1 contrast, never outline:none without replacement, logical Tab order & focus trap. Not for: hover-only styles."
scope: global-foundation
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

## Trigger Scope & Boundaries

- **Scope:** `global-foundation`
- **Use for:** Keyboard focus visibility & navigation: distinct :focus-visible ring >=3:1 contrast, never outline:none without replacement, logical Tab order & focus trap. Not for: hover-only styles.
- **Not for:** pointer hover states or form validation copy
