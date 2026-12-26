---
name: pull-to-refresh
description: "Mobile pull-to-refresh feeds: rubber-band resistance, clear release threshold indicator, settle smoothly without content jump, desktop alternative refresh trigger. Not for: pagination."
scope: component
---

# Pull to Refresh

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (53).mp4`
(51.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pattern NOT in designmotionhq.com/patterns index (76 patterns) at check; IG/FB official posts not indexed. Video is primary source. Frame-only numbers: finger 216 moved ~105 elastic vs 216 1:1 (illustrative creator values, threshold distance in px not stated — unverified). Overlaps loading-states-system + swipe-actions — owner curation.

## Rules

1. **threshold.** refresh fires only past the threshold line, never before; release below it snaps back, no reload.
2. **resistance.** pull resists elastically like content carries weight; 1:1 drag feels cheap (frame: finger 216, content moved ~105).
3. **handoff.** at threshold the stretch indicator hands off to a spinner; the gesture becomes the loader.
4. **haptic-tick.** one short haptic tick at the threshold, before release; hand knows it armed.
5. **overshoot-settle.** past threshold rubber-band overshoots then settles; hard stop feels broken.
6. **scroll-alive.** never freeze/lock the list while reload runs; keep it alive, updates in place.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Mobile pull-to-refresh feeds: rubber-band resistance, clear release threshold indicator, settle smoothly without content jump, desktop alternative refresh trigger. Not for: pagination.
- **Not for:** desktop reload buttons or infinite scroll pagination
