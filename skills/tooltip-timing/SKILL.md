---
name: tooltip-timing
description: "Tooltips & shortcuts: 300-500ms open (400ms default, skip adjacent), 100ms close, max 240-300px, dismiss leave/Escape/blur/tap, no touch-only critical info. Not for: popovers."
scope: component
---

# Tooltip Timing Rules

Distilled 2026-12-26 from `~/Downloads/Video/design-ui-ux/Facebook (133).mp4`
(60.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-26: web resmi designmotionhq.com/patterns/tooltip-design lima aturan: delay 300ms, arrow, flip dekat edge, dismissible mouse leave/Escape/blur/tap outside, cap width ~300px satu kalimat; posting IG/FB resmi versi ini tidak terindeks saat cek. Frame: Wait 400ms, open 500ms close 100ms, touch no hover, 3 lines no shortcut buruk, offset 8px, contoh buruk 360px 2.1:1, Duplicate shortcut, /ux-audit $79. Konflik versi: video open 400-600ms cap 240px label+shortcut vs web 300ms cap 300px satu kalimat + dismissible everywhere; tumpang tindih berat tooltip-design (7) — merge/ganti versi keputusan kurasi owner.

## Rules

1. **delay-in-delay-out.** stop opening tooltips instantly: wait 400ms, open after 400 to 600ms (frame open 500ms) and close 100ms after the pointer leaves; moving to the next icon, skip the delay
2. **touch-no-hover.** touch screens have no hover, so never hide essential information in a tooltip; the button has to make sense without it
3. **label-and-shortcut.** a tooltip holds a label and a shortcut, nothing else (frame Duplicate with shortcut); if it needs a full sentence (frame 3 lines, no shortcut), it is a popover
4. **offset-arrow-flip.** place it 6 to 8px from the button (frame offset 8px) with a small arrow and let it flip so it never covers its own trigger
5. **label-not-card.** cap the width around 240px with 13px text in strong contrast; it is a label, not a card (frame bad 360px, 2.1:1)


## Gabungan kurasi 2026-12-26: tooltip-design

Owner menyetujui paket kurasi Lyra 2026-12-26: `tooltip-design` merge ke `tooltip-timing` (kanonis). Bila angka bertabrakan, aturan `tooltip-timing` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

# Tooltip Design

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (7).mp4`
(43.1s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day: official Instagram post 2026-04-27
(instagram.com/reel/DXoUdH2t8Id, "Tooltips, done right") and
designmotionhq.com/patterns/tooltip-design — all five rules match the
web page (300ms delay, arrow, flip, dismiss everywhere, ~300px/one
sentence). The official Facebook post of this version was not found
indexed via social/browser search on 2026-12-25; the owner's Facebook
download is the primary source. No later @designmotionhq tooltip
version was found in this run's search.

Minor wording difference, not a rule conflict: video says "maximum
300 pixels wide", web says cap "around 300px". Frame before/after:
600px documentation paragraph vs 300px one sentence.

This candidate follows the April 2026 version above.

## Five rules

1. **Wait 300ms before showing.** Instant tooltips fire every time a
   cursor passes by; that is noise, not help. The delay confirms intent.
2. **Point with an arrow.** The tail connects the tooltip to its
   trigger; without it users cannot tell what is being explained.
3. **Flip near viewport edges.** A tooltip cut off by the screen is
   worse than none. Detect the edge, flip the position, adjust the anchor.
4. **Dismiss everywhere.** Mouse leave, Escape key, focus out, and tap
   outside all close it. A sticky tooltip traps the user.
5. **Keep it tight: max 300px, one sentence.** A tooltip is a hint, not
   documentation.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Tooltips & shortcuts: 300-500ms open (400ms default, skip adjacent), 100ms close, max 240-300px, dismiss leave/Escape/blur/tap, no touch-only critical info. Not for: popovers.
- **Not for:** interactive popovers with buttons/forms or toast notifications

## Owner Decisions (2026-12-26)

- **Decision 12A (Owner-approved 2026-12-26):** Open delay `300–500ms` (default `400ms`, skip delay when gliding between adjacent triggers, close `100ms`). Max width `240–300px` (one short sentence or label+shortcut). Must dismiss via mouse leave, `Escape`, `blur`, and tap outside.
