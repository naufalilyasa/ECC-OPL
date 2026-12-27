---
name: otp-input
description: "OTP verification inputs: 6 single-digit numeric boxes, auto-advance/backspace, clipboard paste across boxes, autocomplete=\"one-time-code\". Not for: password or generic inputs."
scope: component
---

# OTP Input

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (28).mp4`
(54.3s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/otp-input — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all six rules; web specifies backspace-on-empty also clears previous digit (narration/frame only say jump back) and names autocomplete='one-time-code' explicitly. Overlaps input-masking + form-field-states — owner curation.

## Rules

1. **paste path.** strip non-digits from pasted code, distribute one digit per box across all six.
2. **focus flow.** typing a digit jumps to next box; backspace on empty jumps back.
3. **state model.** one string source of truth, boxes are a view; not six independent states.
4. **mobile.** inputmode=numeric + autocomplete=one-time-code for SMS autofill.
5. **resend.** resend locked behind visible 30s countdown timer.
6. **feedback.** wrong code shakes+clears+refocuses box one; right code locks all boxes green Verified.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** OTP verification inputs: 6 single-digit numeric boxes, auto-advance/backspace, clipboard paste across boxes, autocomplete="one-time-code". Not for: password or generic inputs.
- **Not for:** generic text inputs, passwords, or credit card numbers
