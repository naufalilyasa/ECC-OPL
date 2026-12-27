---
name: inline-editing
description: "Click-to-edit inline text & cells: subtle hover affordance, zero layout jump between view/edit modes, Enter saves, Escape reverts, blur commits cleanly. Not for: full multi-field forms."
scope: component
---

# Inline Editing

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (43).mp4`
(52.0s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/inline-editing (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all five rules. Frame-only measured example: font-size 46=46, padding 10=10, border 2px transparent->teal, bad swap +3px jump. Blur save-vs-discard is explicitly a pick-one decision — owner curation per product. Overlaps optimistic-ui (optimistic save/rollback) + form-field-states — owner curation.

## Rules

1. **affordance.** editable whispers: pencil on hover + soft background tint; no signal = support tickets.
2. **zero-shift.** swap keeps every pixel: same font size padding, border transparent to accent.
3. **keyboard-blur.** Enter commits, Escape cancels; blur save-or-discard pick one rule never break.
4. **optimistic-save.** update screen while request flying; failure roll back keep draft say why.
5. **mode-cost.** match mode to typo cost: every cell editable cheap, explicit Edit expensive.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Click-to-edit inline text & cells: subtle hover affordance, zero layout jump between view/edit modes, Enter saves, Escape reverts, blur commits cleanly. Not for: full multi-field forms.
- **Not for:** standard multi-field forms or modal editors
