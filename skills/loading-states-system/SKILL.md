---
name: loading-states-system
description: "Loading skeletons, progress & optimistic UI: skeletons >300ms, instant reversible updates (300ms shake + rollback toast), show-truth for money/hard-delete. Not for: empty states."
scope: component
---

# Loading States System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (4).mp4`
(50.9s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day: official @designmotionhq Instagram post of
the same video (2026-04-20, instagram.com/reel/DXW0KiCslIW) — five patterns
and numbers match (300ms / 3s / 99% / 200ms flash example) — and
designmotionhq.com/patterns/loading-states-system, which matches and adds
real meta (time remaining, speed) on progress bars. A later IG version
(2026-11-19, instagram.com/reel/Df7kSCnnO8V) repeats the same five rules
unchanged. The official Facebook post was not found indexed via
social/browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Version/overlap notes (owner curation decisions, not merged):
- The web library also carries separate Skeleton Loading and Optimistic UI
  patterns; when those videos are distilled, decide whether this system
  skill stays the router and they hold the detail, to avoid duplication.
- Doherty Threshold pattern (web): feedback within 400ms, under 200ms
  feels instant. This video says show nothing under 300ms. Thresholds
  differ (200/300/400ms) — pick one scale at curation.

This candidate follows the April 2026 version above.

## Five rules

1. **Skeleton when shape is known.** Cards, lists, articles whose layout
   is predictable, and the wait is over 300ms. It previews the layout so
   the brain reads the page as already loaded. Not a default for
   everything.
2. **Spinner for short unknown waits.** Under 3 seconds, duration
   unknown, scoped to the action (e.g. a saving button). Never for
   full-page loads — no context, no progress, reads as frozen.
3. **Progress bar when percentage is known.** Uploads, installs, anything
   over 3 seconds. Show percent plus real meta (speed, time remaining);
   seeing the end coming builds trust.
4. **Optimistic UI for near-certain mutations.** Likes, saves, bookmarks
   — mutations that succeed 99% of the time. Show the result instantly,
   sync behind, roll back only if it fails.
5. **Under 300ms, show nothing.** A flash of loading state (the video's
   example: 200ms of skeleton) feels broken, worse than a slight delay.


## Gabungan kurasi 2026-12-26: skeleton-loading

Owner menyetujui paket kurasi Lyra 2026-12-26: `skeleton-loading` merge ke `loading-states-system` (kanonis). Bila angka bertabrakan, aturan `loading-states-system` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

# Skeleton Loading Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (100).mp4`
(55.9s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web resmi designmotionhq.com/patterns/skeleton-loading (crawled 2026-12-25) cocok aturan inti (preview shape avatar circle/text bars/image block, shimmer animated vs static broken, match real dimensions, optimistic untuk aksi user); web menambah batas yang tidak disebut video: skeleton di bawah ~2 detik sebelum partial content, jangan skeleton untuk load sub-300ms, jangan campur spinner+skeleton satu view — konflik/batas keputusan kurasi owner. Frame contoh spinner vs skeleton sama-sama 1.8s, Loading 3.9s, layout shift 0px, like 128 Server: failed rollback. Posting IG/FB resmi versi ini tidak terindeks saat cek. Tumpang tindih loading-states-system (4) + optimistic-ui (36) — merge vs pisah keputusan kurasi owner.

## Rules

1. **show-shape-not-spinner.** stop using spinners, show the shape instead: same loading time, different feeling — a spinner only says wait with nothing to hold onto, a skeleton says here's what's coming and turns anxiety into anticipation.
2. **match-real-content.** match the real content: circle for the avatar, short bar for the name, long lines for the text (frame also photo/text/image blocks).
3. **shimmer-left-to-right.** the shimmer moves left to right, the way people read; reverse it and it feels broken (frame: Reversed feels broken).
4. **same-slot-zero-jump.** never let the layout jump: when data lands every block fills its exact slot (frame: Same slot, zero jump, Layout shift 0 px).
5. **optimistic-for-actions.** for actions go further with Optimistic UI: show the like instantly and quietly roll it back if the server fails (frame: 128, Server: failed).

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Loading skeletons, progress & optimistic UI: skeletons >300ms, instant reversible updates (300ms shake + rollback toast), show-truth for money/hard-delete. Not for: empty states.
- **Not for:** empty states or static placeholder copy

## Owner Decisions (2026-12-26)

- **Decision 9A (Owner-approved 2026-12-26, optimistic-ui):** Split by reversibility: reversible/soft-delete actions use optimistic UI (`<=16ms` feedback, rollback shake `300ms` + retry toast on failure); irreversible actions (money, hard-delete, bookings) use show-the-truth (wait for server). Toggles stay instant without spinners; show subtle `opacity: 0.6` pending cue only if latency exceeds `300ms`.

## Merged Pattern: optimistic-ui

### Optimistic Ui

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (36).mp4`
(55.3s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/optimistic-ui (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all rules, adds: don't show charge/booking/confirmation before server clears. Frame-only: optimistic OK like/follow/save/bookmark vs show-truth pay/transfer/delete, rollback 248->247 + Network error toast. Conflict: frame puts Delete in show-the-truth vs undo-ux/swipe-actions delete-instantly+undo — owner curation. 99% success illustrative creator claim, unverified. Overlaps loading-states-system + toggle-anatomy + animation-timing/Doherty 400ms.

### Rules

1. **update-first.** UI updates instant user acts, sync server background, do not block response.
2. **400ms.** under 400ms reads instant; spinner past 400ms reads broken.
3. **rollback.** on request failure roll back cleanly, undo like restore count.
4. **bet-success.** assume happy path render now reconcile on server reply.
5. **boundaries.** only reversible low-stakes like/follow/save/bookmark; never payment/transfer/irreversible, show truth.


### Gabungan kurasi 2026-12-26: optimistic-update-on-tap

Owner menyetujui paket kurasi Lyra 2026-12-26: `optimistic-update-on-tap` merge ke `optimistic-ui` (kanonis). Bila angka bertabrakan, aturan `optimistic-ui` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

### Optimistic Update On Tap Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (110).mp4`
(58.7s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web resmi designmotionhq.com/patterns indeks memuat Optimistic UI (crawled 2026-12-24) + Doherty Threshold sepakat update optimistis untuk aksi yang hampir selalu sukses; posting IG/FB resmi versi ini tidak terindeks. Frame: optimistic = rarelyFails && canUndo, opacity 0.6->1, retry 2/3, shake 300ms, toast Couldn't save your like + Retry. Tumpang tindih berat optimistic-ui (36) — versi baru ini menambah angka 1 frame/16ms, opacity 0.6, shake 300ms; merge vs pisah keputusan kurasi owner. Konflik: toggle-anatomy web spinner di knob saat pending vs video tap never spinner — keputusan kurasi owner.

### Rules

1. **update-on-tap.** change screen on tap, then send request; like appears in one frame (frame 1 frame, 16ms) not after 800ms round trip.
2. **only-safe-actions.** only actions that almost never fail: likes, checks, reorders (frame optimistic = rarelyFails && canUndo); never payments or deletes you cannot undo, those need real pending state.
3. **mark-pending-60.** mark new items pending at 60% opacity until server confirms (frame opacity 0.6 -> 1); subtle enough to ignore, clear enough if it sticks.
4. **retry-quietly.** retry quietly in background and queue taps made offline (frame retry 2/3); a tap should never show a spinner.
5. **rollback-out-loud.** when retries run out roll back out loud: undo change with short shake (frame shake 300ms) and toast that says what failed, never silently.
