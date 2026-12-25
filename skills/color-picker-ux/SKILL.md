---
name: color-picker-ux
description: "Color picker UX — pick a color whole UI answers, five parts: OKLCH beside hex (hex for machines, lightness/chroma/hue change one number predictable shade), picker memory recent swatches + saved palettes last five picks one tap away, live contrast ratio badge at pick time flips red to green bad pairs die before ship, alpha preview on checkerboard light and dark (transparency lies on white), one pick generates tints/shades 10 tokens one decision. Make sure to use this skill whenever building or reviewing color picker, palette, design-token color tooling — even if user only says 'picker warna kami cuma hex dan slider'."
---

# Color Picker UX

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (33).mp4`
(48.0s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/color-picker-ux — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all five parts. Frame-only examples: oklch(0.62 0.19 259), L steps 0.35/0.45/0.55/0.65/0.75; contrast 2.1:1 FAIL to 4.8:1 AA with scale 3:1, 4.5:1 AA, 7:1 AAA; alpha 32% rgba(59,130,246,0.32); tokens blue-50..900 from hue 217. Saved Brand palette shows 4 colors (example). Overlaps future color-accessibility + design-tokens patterns — owner curation.

## Rules

1. **format.** offer OKLCH lightness chroma hue beside hex; one number predictable shade.
2. **memory.** recent swatches and saved palettes; last five picks one tap away.
3. **contrast.** live contrast ratio badge at pick time flips red to green.
4. **alpha.** preview alpha on checkerboard light and dark before commit.
5. **palette.** generate tints and shades from single hue; 10 tokens one decision.
