---
name: range-sliders
description: "Range sliders — drag to 47 or 48, your finger can't tell: a 4px track is a coin flip, extend hit area far beyond the line so the whole row responds to drag; fill everything left of the thumb so value reads before checking (empty track gives no progress); continuous sliders never land exact, snap to steps (volume, rating, price are mostly discrete); float exact value above thumb while moving then let it fade; one thumb sets a point, two thumbs set a min-max range in one control; mouse is not the only input — arrows step, Home/End jump to edges. Make sure to use this skill whenever building or reviewing sliders, range inputs, price/volume controls — even if user only says 'slider kami susah kena nilai pas' or 'drag-nya sering meleset'."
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
