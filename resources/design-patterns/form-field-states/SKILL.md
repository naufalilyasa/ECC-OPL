---
name: form-field-states
description: "Form fields, validation timing & idempotent submit: visible labels, validate on blur (:user-invalid), clear on edit, focus first error, lock submit in-flight. Not for: OTP or search inputs."
scope: component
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

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Form fields, validation timing & idempotent submit: visible labels, validate on blur (:user-invalid), clear on edit, focus first error, lock submit in-flight. Not for: OTP or search inputs.
- **Not for:** OTP verification inputs, AI chat composers, or search bars

## Owner Decisions (2026-12-26)

- **Decision 2A (Owner-approved 2026-12-26):** Validate on blur/submit (`:user-invalid`), clear errors immediately while typing, and keep submit buttons informative (lock in-flight for idempotency with clear busy indicator).

## Merged Pattern: form-validation-timing

### Form Validation Timing

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (34).mp4`
(49.9s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/form-validation-timing — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all five rules. Frame-only: on-submit example 5 fields all red (narration ten fields), keystroke '4 checks fired - 1 per key', 'Looks good' copy. Overlaps form-field-states (success state) + error-states + password-field-ux live checklist exception — owner curation.

### Rules

1. **submit.** not only on submit; ten fields blind then all red at once is too late.
2. **keystroke.** not every keystroke; punishes mid-word before finished.
3. **blur.** validate on blur when user leaves field.
4. **after-error.** once field wrong switch that one to live; clear error instant fixed, no resubmit.
5. **success.** green check confirms right, not only flag wrong.


### Gabungan kurasi 2026-12-26: form-mistakes

Owner menyetujui paket kurasi Lyra 2026-12-26: `form-mistakes` merge ke `form-validation-timing` (kanonis). Bila angka bertabrakan, aturan `form-validation-timing` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

### Form Mistakes

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (85).mp4`
(82.7s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola form-mistakes belum ada di indeks web designmotionhq.com/patterns (76 pattern, crawled 2026-12-25); web Form Validation Timing sepakat blur + live sesudah error pertama, menambah green check sukses. Posting IG/FB resmi versi ini tidak terindeks saat cek; video sumber primer. Frame: fixes 1/5..5/5, label still there floating label, blur->error keystroke->clear, y:1480 fixed button error summary space reserved, autofill browser default #9088D4 / color #16202E bright block, type=number spinners vs inputmode=numeric pattern [0-9]* autocomplete one-time-code value '042107' string leading zero kept, form mistakes 07. Tumpang tindih berat form-validation-timing + form-field-states + otp-input/input-masking — merge vs pisah keputusan kurasi owner.

### Rules

1. **placeholder-not-label.** placeholder vanishes moment you type, halfway nobody remembers what field asked; keep real label above field or float it up on focus — either way label never leaves (frame: label still there).
2. **scold-late-praise-early.** validate on blur when user leaves field; red on first keystroke punishes someone still typing; after first error check every keystroke so error clears moment it is fixed (frame: blur->error, keystroke->clear).
3. **submit-never-moves.** submit button never moves; errors pushing it down make user chase it — reserve space under each field; on submit summary at top links to every broken field (frame: fixed button, error summary, space reserved).
4. **autofill-is-a-state.** Chrome paints autofilled fields pale blue, on dark form a bright block mid-design; style :autofill on purpose, match your surface, keep text readable (frame: browser default bright block).
5. **code-not-number.** codes and postal codes are not quantities: type=number adds spinners, accepts letter E, changes on scroll; use inputmode=numeric (frame pattern [0-9]*, autocomplete one-time-code) — keypad opens, value stays text, leading zero kept ('042107').

## Merged Pattern: submit-idempotency

### Submit Idempotency

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (57).mp4`
(45.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pattern NOT in designmotionhq.com/patterns index (76 patterns) at check (Behind the Button is adjacent, not this); IG/FB official posts not indexed. Video is primary source. Frame examples: Nordic Chair $49.00, network 3.4s, 2nd/3rd tap ignored, if(inFlight) return, Idempotency-Key a3f81c…, setTimeout(enable,2000) timer 2.0s vs request 1.3s, onSettled(()=>enable()) — example values. Overlaps behind-the-button + loading-states-system + disabled-buttons + optimistic-ui — owner curation.

### Rules

1. **disable-first-tap.** disable button instantly on first tap; slow network must not let user buy second time — one intent, one request, extra taps ignored.
2. **spinner-width-locked.** swap label for spinner inside same button with width locked so nothing jumps; layout shift reads as broken (frame 0px, nothing moved).
3. **guard-plus-key.** disabling UI is not enough: guard handler in code (frame if(inFlight) return) and hand server a real Idempotency-Key so duplicate returns same charge.
4. **resolve-check-or-error.** on success morph spinner into check for a full beat before moving user along; on error snap back and say why right there on the button.
5. **reenable-on-response.** re-enable only after real request resolves (frame onSettled), not on a timer (frame setTimeout 2000) and not on a guess.
