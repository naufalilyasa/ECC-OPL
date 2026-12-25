---
name: form-field-states
description: "Form field state rules — every text field needs six designed states (default, focus, error, success, disabled, loading): label outside with helper below (never placeholder-as-label), focus ring at least 3:1 contrast, error as color + icon + message (never border-only red), success confirmed inside the field (not a toast), disabled as grayscale fill + cursor not-allowed (never opacity 0.5), loading as in-field spinner + disabled input to prevent double submit. Make sure to use this skill whenever building, fixing, or reviewing a form, input, or text field — missing focus/error/loading states, placeholder labels, faint focus glows, red-border-only errors, toast confirmations for field validation, or double-submit bugs — even if the user only says \"the form feels broken\"."
---

# Form Field States

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (8).mp4`
(60.1s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/form-field-states — all six states and their
rules match the web page (label outside/helper below, ring ≥3:1,
color+icon+message, confirm in-field, grayscale disabled vs in-field
spinner loading, no opacity 0.5). The official Instagram/Facebook posts
of this version were not found indexed via browser search on
2026-12-25; the owner's Facebook download is the primary source. No
later @designmotionhq form-states version was found in this run's
search.

Overlap notes for owner curation: rule 4 (success inside the field, not
a toast) borders the toast-notifications candidate; rule 6 (loading)
borders loading-states-system. Frame detail: the focus example shows
4.6:1 contrast against the 3:1 minimum.

## Six states, one system

Most apps ship two; one forgotten state equals one perceived bug.

1. **Default — label outside, helper below.** Never hide the label in
   the placeholder; it vanishes the moment the user types.
2. **Focus — ring contrast at least 3:1** against the background. A
   soft blue glow fails accessibility; make the typing target obvious.
3. **Error — color + icon + message below.** A red border alone is
   invisible to ~12% of users with color-vision deficiency. Name what
   is wrong and how to fix it.
4. **Success — confirm inside the field** (green check in-field), not
   a toast. Feedback lands where attention already is; toasts steal
   focus and disappear too fast.
5. **Disabled — grayscale background + cursor not-allowed,** never
   opacity 0.5 (that reads as a loading state). Visible to readers,
   untouchable to clicks.
6. **Loading — spinner inside + input disabled** during async checks.
   Prevents the double-submit bug; async forms need this state.


## Gabungan kurasi 2026-12-26: text-input-anatomy

Owner menyetujui paket kurasi Lyra 2026-12-26: `text-input-anatomy` merge ke `form-field-states` (kanonis). Bila angka bertabrakan, aturan `form-field-states` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

# Text Input Anatomy Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (108).mp4`
(61.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web resmi designmotionhq.com/patterns/form-field-states (crawled ~2026-12-23) sepakat label outside + placeholder vanishes + focus ring at least 3:1 + error color+icon; video menambah angka 44px/16px, outline 2px solid teal offset 2px (frame), border istirahat 3:1, onBlur validate + aria-describedby (frame), type=email autocomplete=email (frame). Posting IG/FB resmi versi ini tidak terindeks saat cek. Tumpang tindih berat form-field-states (8) + form-validation-timing (34) + form-mistakes (85) + focus-states (37) + contrast-ratio (106) — merge vs pisah keputusan kurasi owner.

## Rules

1. **label-outside.** keep the label outside the field; a placeholder disappears the moment you type, so it is not a label.
2. **44px-16px.** 44px tall, 16px text; below 16 Safari on iPhone zooms the whole page on focus.
3. **real-focus-ring.** on focus draw a 2px ring in accent color with 2px offset (frame outline: 2px solid teal; outline-offset: 2px); a border that only changes shade is easy to miss.
4. **border-3-to-1.** at rest the border needs 3:1 against the background; a field you cannot see will not get clicked.
5. **errors-after-blur.** put errors under the field with an icon; border turns red only after user leaves the field, never while typing (frame onBlur={validate} aria-describedby="email-error").
6. **right-type-autocomplete.** set right type and autocomplete like email or one-time-code (frame type="email" autocomplete="email"); keyboard and autofill do half the work.
