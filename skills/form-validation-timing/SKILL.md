---
name: form-validation-timing
description: "Form validation timing — error fires while still typing is wrong timing: validate only on submit fills ten fields blind then everything red at once scrolling hunting, validate every keystroke punishes mid-word technically correct completely cruel, validate on blur when they leave field feedback lands helpful, once field wrong switch that one to live clear error instant they fix it no resubmit to be forgiven, green check confirms right not only flag wrong silence feels judged. Make sure to use this skill whenever building or reviewing form validation timing — even if user only says 'error form kami muncul saat user baru ketik satu huruf'."
---

# Form Validation Timing

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (34).mp4`
(49.9s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/form-validation-timing — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all five rules. Frame-only: on-submit example 5 fields all red (narration ten fields), keystroke '4 checks fired - 1 per key', 'Looks good' copy. Overlaps form-field-states (success state) + error-states + password-field-ux live checklist exception — owner curation.

## Rules

1. **submit.** not only on submit; ten fields blind then all red at once is too late.
2. **keystroke.** not every keystroke; punishes mid-word before finished.
3. **blur.** validate on blur when user leaves field.
4. **after-error.** once field wrong switch that one to live; clear error instant fixed, no resubmit.
5. **success.** green check confirms right, not only flag wrong.


## Gabungan kurasi 2026-12-26: form-mistakes

Owner menyetujui paket kurasi Lyra 2026-12-26: `form-mistakes` merge ke `form-validation-timing` (kanonis). Bila angka bertabrakan, aturan `form-validation-timing` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

# Form Mistakes

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (85).mp4`
(82.7s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola form-mistakes belum ada di indeks web designmotionhq.com/patterns (76 pattern, crawled 2026-12-25); web Form Validation Timing sepakat blur + live sesudah error pertama, menambah green check sukses. Posting IG/FB resmi versi ini tidak terindeks saat cek; video sumber primer. Frame: fixes 1/5..5/5, label still there floating label, blur->error keystroke->clear, y:1480 fixed button error summary space reserved, autofill browser default #9088D4 / color #16202E bright block, type=number spinners vs inputmode=numeric pattern [0-9]* autocomplete one-time-code value '042107' string leading zero kept, form mistakes 07. Tumpang tindih berat form-validation-timing + form-field-states + otp-input/input-masking — merge vs pisah keputusan kurasi owner.

## Rules

1. **placeholder-not-label.** placeholder vanishes moment you type, halfway nobody remembers what field asked; keep real label above field or float it up on focus — either way label never leaves (frame: label still there).
2. **scold-late-praise-early.** validate on blur when user leaves field; red on first keystroke punishes someone still typing; after first error check every keystroke so error clears moment it is fixed (frame: blur->error, keystroke->clear).
3. **submit-never-moves.** submit button never moves; errors pushing it down make user chase it — reserve space under each field; on submit summary at top links to every broken field (frame: fixed button, error summary, space reserved).
4. **autofill-is-a-state.** Chrome paints autofilled fields pale blue, on dark form a bright block mid-design; style :autofill on purpose, match your surface, keep text readable (frame: browser default bright block).
5. **code-not-number.** codes and postal codes are not quantities: type=number adds spinners, accepts letter E, changes on scroll; use inputmode=numeric (frame pattern [0-9]*, autocomplete one-time-code) — keypad opens, value stays text, leading zero kept ('042107').
