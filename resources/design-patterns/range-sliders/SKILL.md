---
name: range-sliders
description: "Range sliders & dual thumbs (audio-only provenance): visible live value, keyboard arrow steps, min/max ticks, optional numeric input pair for precision. Not for: progress bars."
scope: component
---

# Range Sliders

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (25).m4a`
(48.2s, audio-only .m4a, Spanish narration, NO frames, designmotionhq) via faster-whisper transcript. Cross-verified same day against
designmotionhq.com/patterns/range-sliders — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): AUDIO-ONLY anomaly: no frames, Spanish narration (transcript translated); visual-only rules unverified. Web matches all rules, adds visible ticks with steps + filled band between two thumbs; web says tooltip while dragging (narration: show while moving then fade). Overlaps filter-chips price range + date-pickers presets context — owner curation.

## Rules

1. **hit area.** whole row draggable, hit area far beyond 4px track line.
2. **filled track.** fill track left of thumb; filled length is the value.
3. **steps.** snap to defined steps for discrete values (volume/rating/price), visible ticks per web.
4. **value readout.** float exact value above thumb while dragging, fade after.
5. **two-thumb range.** two thumbs = min-max range in one control, filled band between (web).
6. **keyboard.** arrows step by step, Home/End jump to extremes.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Range sliders & dual thumbs (audio-only provenance): visible live value, keyboard arrow steps, min/max ticks, optional numeric input pair for precision. Not for: progress bars.
- **Not for:** read-only progress bars or pagination controls

## Provenance Notice (Audio-Only)

> Primary source is audio-only without frame verification. Visual-only rules are tagged `unverifiedVisual: true` and must not be promoted to hard `block` gates without frame/fixture verification.
