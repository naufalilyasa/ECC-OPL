---
name: loading-states-system
description: "Loading state selection rules — skeleton only for known-shape content (cards, lists, articles) when the wait exceeds 300ms, spinner for short unknown-duration waits under 3s and never full-page, progress bar with percentage/meta for known progress over 3s, optimistic UI for mutations that succeed ~99% of the time with rollback on failure, and show nothing under 300ms. Make sure to use this skill whenever building or reviewing loading states, skeletons, spinners, progress indicators, optimistic updates, perceived performance, or any async fetch/save/upload feedback, even if the user only says \"add a loading indicator\" without naming a pattern."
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
