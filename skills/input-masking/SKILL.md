---
name: input-masking
description: "Input masking — type 16 digits, watch them become a card: group four-by-four as they type (raw digits are a blur), first digit names the brand (4 Visa, 5 Mastercard, 3 Amex in frame) show logo the instant it's known, keep caret where finger left it when separator inserts (caret jumping back forces retyping), validate on blur not first keystroke (red means done-and-wrong, not unfinished), strip pasted dashes/junk and reformat (never reject a value you could clean), format what they see store raw digits underneath (mask for humans, value for code). Make sure to use this skill whenever building or reviewing card/phone/masked inputs, checkout forms — even if user only says 'input kartu kami kursornya lompat' or 'paste nomor kartu ditolak'."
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
