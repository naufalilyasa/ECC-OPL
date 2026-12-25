---
name: optimistic-ui
description: "Optimistic UI — click like one waits one feels instant: update screen first then sync background, brain reads under 400ms as instant spinner past that reads broken, bet on success 99% render happy path now reconcile when server replies, on failure roll back cleanly count returns, never fake payment transfer or anything you cannot undo show truth even if spinner. Make sure to use this skill whenever designing likes follows saves toggles reorders async actions perceived speed rollback — even if user only says 'tombol like kami nunggu server dulu baru berubah'."
---

# Optimistic Ui

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (36).mp4`
(55.3s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/optimistic-ui (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all rules, adds: don't show charge/booking/confirmation before server clears. Frame-only: optimistic OK like/follow/save/bookmark vs show-truth pay/transfer/delete, rollback 248->247 + Network error toast. Conflict: frame puts Delete in show-the-truth vs undo-ux/swipe-actions delete-instantly+undo — owner curation. 99% success illustrative creator claim, unverified. Overlaps loading-states-system + toggle-anatomy + animation-timing/Doherty 400ms.

## Rules

1. **update-first.** UI updates instant user acts, sync server background, do not block response.
2. **400ms.** under 400ms reads instant; spinner past 400ms reads broken.
3. **rollback.** on request failure roll back cleanly, undo like restore count.
4. **bet-success.** assume happy path render now reconcile on server reply.
5. **boundaries.** only reversible low-stakes like/follow/save/bookmark; never payment/transfer/irreversible, show truth.


## Gabungan kurasi 2026-12-26: optimistic-update-on-tap

Owner menyetujui paket kurasi Lyra 2026-12-26: `optimistic-update-on-tap` merge ke `optimistic-ui` (kanonis). Bila angka bertabrakan, aturan `optimistic-ui` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

# Optimistic Update On Tap Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (110).mp4`
(58.7s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web resmi designmotionhq.com/patterns indeks memuat Optimistic UI (crawled 2026-12-24) + Doherty Threshold sepakat update optimistis untuk aksi yang hampir selalu sukses; posting IG/FB resmi versi ini tidak terindeks. Frame: optimistic = rarelyFails && canUndo, opacity 0.6->1, retry 2/3, shake 300ms, toast Couldn't save your like + Retry. Tumpang tindih berat optimistic-ui (36) — versi baru ini menambah angka 1 frame/16ms, opacity 0.6, shake 300ms; merge vs pisah keputusan kurasi owner. Konflik: toggle-anatomy web spinner di knob saat pending vs video tap never spinner — keputusan kurasi owner.

## Rules

1. **update-on-tap.** change screen on tap, then send request; like appears in one frame (frame 1 frame, 16ms) not after 800ms round trip.
2. **only-safe-actions.** only actions that almost never fail: likes, checks, reorders (frame optimistic = rarelyFails && canUndo); never payments or deletes you cannot undo, those need real pending state.
3. **mark-pending-60.** mark new items pending at 60% opacity until server confirms (frame opacity 0.6 -> 1); subtle enough to ignore, clear enough if it sticks.
4. **retry-quietly.** retry quietly in background and queue taps made offline (frame retry 2/3); a tap should never show a spinner.
5. **rollback-out-loud.** when retries run out roll back out loud: undo change with short shake (frame shake 300ms) and toast that says what failed, never silently.
