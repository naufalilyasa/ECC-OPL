---
name: toast-seven-rules
description: "Toasts & 4-surface notifications (toast/banner/modal/badge): severity-based persistence (4s+1s/10w, pause on hover/tab hide), max 3 stack, 5-8s Undo, role=status. Not for: inline form errors."
scope: component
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

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Toasts & 4-surface notifications (toast/banner/modal/badge): severity-based persistence (4s+1s/10w, pause on hover/tab hide), max 3 stack, 5-8s Undo, role=status. Not for: inline form errors.
- **Not for:** inline form field validation errors or destructive confirmation modals

## Merged Pattern: notification-system

### Notification System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (20).mp4`
(50.1s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/notification-system — all rules match the web
page (four surfaces, trigger picks volume with the same four examples,
persistence contract, stack behavior, over-escalation = zero attention).
The official Instagram/Facebook posts of this version were not found
indexed via browser search on 2026-12-25; the owner's Facebook download
is the primary source.

Frame-only details: lifecycle labels AUTO-DISMISS 4s + UNDO / MANUAL
CLICK X / BLOCKING REQUIRES ACTION / QUIET UNTIL CLEARED, "Persistence
is part of the contract", stack examples (Saved to drafts / Comment
added / Item archived toasts vs stacked Update available modals).
Differences vs web: video fixes toast at 4 seconds, web says "a few
seconds"; video scopes undo to destructive actions, web says toasts
"should offer undo" generally. Notes for owner curation: overlaps
toast-notifications (toast timing/undo detail), error-states (severity
drives surface), and a future Modal Hierarchy pattern; precedence is an
owner curation decision.

### Rules

1. **Four surfaces, four volumes.** Toast slides in the corner, banner
   takes the full top, modal blocks everything, badge just sits there.
   Same content, four different volumes — pick deliberately.
2. **Severity picks the surface, never habit.** New message = toast,
   server degraded = banner, card declined = modal, 3 unread comments
   = badge. The trigger picks the volume.
3. **Persistence is part of the contract.** Toast auto-dismisses in
   4 seconds (add undo for destructive actions); banner stays until
   the user clicks X; modal demands a choice before anything else
   moves; badge waits quietly until cleared.
4. **Stack behavior.** Three toasts breathe in a stack; three modals
   are a trainwreck. Never queue blocking dialogs on top of each other.
5. **Wrong surface = zero attention.** Mixed surfaces by severity,
   never by habit. Over-escalating everything to the loudest surface
   trains users to tune out.

## Merged Pattern: success-system

### Success System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (74).mp4`
(76.9s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: Success-is-a-System pattern NOT in designmotionhq.com/patterns index (76 patterns); IG/FB official posts not indexed — video primary. Frame examples INV-2051, amount 2,400.00, recipient ap@northwind.example, due Oct 12 2026, what/who/when; next View invoice/Send another/Back to invoices (1 primary next 1 way back); toast Notifications saved Undo 0.3s frame vs narration toast leaves in four seconds; payment receipt Team 5 seats $48 Visa Sep 23 2026. Overlap toast-notifications (4s), notification-system, peak-end-rule (celebrate end), zeigarnik-effect (open loop), empty-states/microcopy — owner curation.

### Rules

1. **say-what-happened.** say what happened with specifics what/who/when (frame Invoice sent to Northwind Labs, INV-2051, amount 2,400.00, recipient, due Oct 12 2026); 'Success! Your action was completed' tells nothing, vague success feels like a maybe.
2. **offer-next-action.** every success screen offers the next action (frame 1 primary next 1 way back: View invoice, Send another, Back to invoices); checkmark with no button is a dead end, user closes the tab right there.
3. **dismissal-follows-stakes.** dismissal follows stakes (frame reversible = toast, money = page): saved setting gets a toast that leaves in four seconds, payment gets a page that stays with receipt and email — nobody screenshots a toast.
4. **one-open-loop.** success is not the end: leave one open loop / one thread to pull (track the payment, share the report, invite the team; frame Sent -> Opened -> Paid, Notify me when paid); finished task with a thread brings people back.
5. **celebrate-rare-win.** celebration scales with rarity (frame confetti = milestones only, celebration saved for the first paid invoice); confetti on every save trains people to ignore it — rare joy lands, constant joy is noise.
