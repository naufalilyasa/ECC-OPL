---
name: otp-input
description: "OTP input — a system, not six boxes: paste is the primary path (strip non-digits value.replace(/\\D/g,'') and distribute one digit per box, one paste six boxes done), auto-advance on digit and backspace on empty jumps back, one string source of truth not six states (boxes are a view), mobile inputmode=numeric + autocomplete=one-time-code so SMS autofills with zero taps, resend locked behind visible 30s timer (spam = 429 rate-limit ban), wrong code shakes+clears+refocuses box one and right code locks every box green Verified — instant feedback, never silent fail. Make sure to use this skill whenever building or reviewing OTP/verification code inputs, auth code flows — even if user only says 'kode OTP kami paste nggak jalan' or 'user spam resend kena rate limit'."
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
