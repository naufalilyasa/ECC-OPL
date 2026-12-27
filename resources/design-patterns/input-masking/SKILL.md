---
name: input-masking
description: "Formatted input masking for cards, phones, dates & IBAN: auto-group visually while keeping raw value clean, preserve cursor position, support paste & card brand detection. Not for: plain text inputs."
scope: component
---

# Input Masking

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (26).mp4`
(48.2s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/input-masking — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all six rules exactly. Frame adds Amex=3 (narration only Visa/Mastercard) and final wrapped card chip. Overlaps form-field-states + error-states validation timing — owner curation.

## Rules

1. **grouping.** group digits 4-4-4-4 as typed.
2. **brand detect.** first digit names brand 4 Visa 5 Mastercard 3 Amex (frame), show mark instantly.
3. **caret.** keep caret after typed char when separator auto-inserts, never jump.
4. **validation timing.** validate on blur, forgive while typing; red = done and wrong.
5. **paste.** strip dashes/spaces on paste and reformat, never reject cleanable value.
6. **storage.** show formatted, store raw digits only.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Formatted input masking for cards, phones, dates & IBAN: auto-group visually while keeping raw value clean, preserve cursor position, support paste & card brand detection. Not for: plain text inputs.
- **Not for:** generic text inputs, search bars, or OTP inputs
