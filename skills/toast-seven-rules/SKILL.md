---
name: toast-seven-rules
description: "Readable toast seven rules: at least 4 seconds plus 1 second per 10 words pause on hover and while page hidden, one position whole app bottom-center mobile bottom-right desktop never over primary button, stack max 3 newest on top, undo inside toast 5-8 seconds for undoable delete, blocking errors never toast stay inline by field, role=status so screen readers read without stealing focus, same message twice update existing toast add a count. Make sure to use this skill whenever building toasts/snackbars/notifications — even if user only says 'toast-nya nggak kebaca'."
---

# Toast Seven Rules Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (126).mp4`
(82.7s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web Toast Notifications masih lima aturan (timer 4s/7s) vs video tujuh aturan ini; cocok dengan versi IG 2026-12-13 yang dicatat di toast-notifications (3) — timer 4s+1s/10 kata, undo 5-8s, blocking error tanpa toast. Posting IG/FB resmi versi ini tidak terindeks saat cek ulang. Frame: 4s + 1s / 10 words, mobile bottom center, max 3, no way back, inline not toast, 1 toast + count, visibilityState hidden -> pause, UX Engine $79. Tumpang tindih berat toast-notifications (3) + undo-ux + notification-system — merge/ganti versi keputusan kurasi owner.

## Rules

1. **4s-plus-1s-per-10-words.** keep a toast at least 4 seconds plus 1 second for every 10 words (frame 4s + 1s / 10 words); pause the timer while the pointer hovers it
2. **one-position.** pick one position for the whole app: bottom center on mobile, bottom right on desktop, never on top of the primary button
3. **max-3-stack.** stack three at most (frame max 3), newest on top older tucked behind: a column of ten toasts is a log, not feedback
4. **undo-5-to-8s.** a delete that can be undone gets an Undo button right inside the toast with 5-8 seconds to use it (frame no way back wrong)
5. **blocking-errors-inline.** errors that block the user never go in a toast: they stay inline right next to the field that failed (frame inline, not toast)
6. **role-status-dedupe.** give the toast container role=status so screen readers read without stealing focus; same message twice update the toast on screen and add a count (frame 1 toast + count) instead of stacking a copy
7. **pause-while-hidden.** edge case tab switch: pause the timer while the page is hidden (frame visibilityState: hidden -> pause) or the toast expires before anyone returns


## Gabungan kurasi 2026-12-26: toast-notifications

Owner menyetujui paket kurasi Lyra 2026-12-26: `toast-notifications` merge ke `toast-seven-rules` (kanonis). Bila angka bertabrakan, aturan `toast-seven-rules` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

# Toast Notifications

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (3).mp4`
(48.9s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day: official @designmotionhq Instagram post of
the same video (2026-04-18, instagram.com/reel/DXRpZTTMr9a) and
designmotionhq.com/patterns/toast-notifications — five rules and numbers
match the video frames (4s / 7s / until acknowledged, damping 20,
stiffness 180, max 3, ~6% color-vision figure). Note: the IG search
summary paraphrased these as 4–5s / 7–8s / 8%; that summary is unverified
against the frames and web page, so this candidate follows frame + web.
The official Facebook post was not found indexed via social/browser
search on 2026-12-25; the owner's Facebook download is the primary source.

Version conflicts (owner curation decisions, not merged):
- Later @designmotionhq toast video (IG 2026-12-13, seven rules): timer
  4s + 1s per 10 words, undo window 5–8s for deletions, blocking errors
  get no toast (inline instead), role="status" announcement, dedupe with
  counts. "Blocking errors get no toast" conflicts with rule 2 below
  (error toast persists until acknowledged).
- Notification-system video (IG 2026-05-28): severity picks the surface —
  card declined is a modal, not a toast; toast auto-dismiss 4s with undo.

This candidate follows the April 2026 version above.

## Five rules

1. **Position.** Desktop toasts live bottom-right; mobile goes top.
   Never centered — center blocks what users are actually doing.
2. **Timing by severity.** Info auto-dismisses at 4 seconds, warnings
   hold 7 seconds, errors stay until the user acknowledges. A fixed
   timer for every type is a bug.
3. **Stacking.** Maximum 3 visible; new ones push old ones up (newest
   enters at the bottom, older float up and out, rest queue) with spring
   physics damping 20, stiffness 180.
4. **Always dismissible.** Close button, swipe on mobile, pause on
   hover. If users can't escape it, it's not a toast, it's a modal.
5. **Color coding, never color alone.** Each type needs an icon plus a
   left border color; background tint alone isn't enough — about 6% of
   users can't distinguish the colors.
