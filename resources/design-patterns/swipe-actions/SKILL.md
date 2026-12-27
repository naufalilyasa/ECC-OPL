---
name: swipe-actions
description: "Touch swipe-to-reveal & full-swipe actions: clear threshold + haptic/color detent, full-swipe delete requires 5-8s undo toast, always expose visible non-swipe desktop fallback. Not for: drag-and-drop."
scope: component
---

# Swipe Actions

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (39).mp4`
(58.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/swipe-actions (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web partially matches: adds color-code by consequence consistent app-wide, never swipe-only path (visible fallback long-press/detail button), max two actions per side; web hint 'peek on first scroll/onboarding' vs video peek first row first launch only. Web destructive friction (partial reveal+tap, or full-swipe+undo) vs video full swipe no dialog + undo 5s — owner curation. Video-only: rubber-band resistance, haptic at commit, right=safe/left=destructive semantics. Overlaps undo-ux + toast-notifications + drag-and-drop.

## Rules

1. **thresholds.** two thresholds: short pull reveals buttons, further crosses commit, fires on release.
2. **rubber-band.** row resists rubber-band; at commit icon pops resistance dies haptic beat.
3. **direction.** right safe archive/mark-read, left destructive delete/unsubscribe, never swap.
4. **discoverability.** peek first row first launch half-revealed then settle, teach once.
5. **safety-net.** full swipe no dialog only with toast undo 5 seconds grace.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Touch swipe-to-reveal & full-swipe actions: clear threshold + haptic/color detent, full-swipe delete requires 5-8s undo toast, always expose visible non-swipe desktop fallback. Not for: drag-and-drop.
- **Not for:** desktop hover actions or kanban drag-and-drop
