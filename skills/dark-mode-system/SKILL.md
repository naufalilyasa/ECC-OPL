---
name: dark-mode-system
description: "Dark mode surfaces & tokens: avoid pure #000 (L>=4%), raise lightness +3-5% per elevation, desaturate accents 15-40% with WCAG AA, DESIGN.md hex override. Not for: light-only themes."
scope: global-foundation
---

# Dark Mode System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (61).mp4`
(79.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: designmotionhq.com/patterns/dark-mode agrees near-black not pure black, elevation by lighter surfaces, desaturate accent, never pure white, opacity text tiers; IG/FB official posts not indexed. CONFLICTS: web base example #121212 vs video page #0B0D10 (L 5%, card #13161B L 9%, chip/menu #1A1E25 L 12%, modal #222730); web desaturate accent roughly 20% vs video frame #2563EB S 85% -> #7FA6EB S 45% with hue 218 locked and lightness 48% -> 70% (lighten + desaturate); web gives no 87/60/38 numbers, no alpha hairline, no photo dimming — video-only rules. Owner curation, do not silently pick.

## Rules

1. **near-black-base.** start near black, not pure black: frame page #0B0D10 (L 5%), card #13161B (L 9%), chip #1A1E25 (L 12%); pure black saves OLED battery but kills depth, every surface fights for one plane (#000 + #FFF = zero depth).
2. **elevation-lightness.** shadows die on dark (black on black invisible, card floats nowhere); raise with lightness — higher surface lighter: frame 0 page #0B0D10, 1 card #13161B, 2 menu #1A1E25, 3 modal #222730.
3. **text-tiers.** never pure white text (vibrates, burns after one paragraph); three tiers one variable: primary 87%, secondary 60%, disabled 38%.
4. **calm-accent.** saturated brand color bleeds/glows past its edges and outshines content; lighten + desaturate, same hue less weight (frame #2563EB S 85% L 48% -> #7FA6EB S 45% L 70%, H 218 locked).
5. **alpha-hairline.** edges need a hairline: 1px white at 8% alpha rgb(255 255 255 / .08) reads on any surface and adapts as surface lightens; use alpha, not fixed gray (frame fixed #2A2A2A drifts, alpha 8% constant).
6. **dim-photos.** photos glare on dark and pull every eye; dim to 90% brightness filter: brightness(.9).
7. **illustration-variant.** illustrations get a redrawn dark variant, not a filter (frame light variant brightness(.9) still glares).

## Trigger Scope & Boundaries

- **Scope:** `global-foundation`
- **Use for:** Dark mode surfaces & tokens: avoid pure #000 (L>=4%), raise lightness +3-5% per elevation, desaturate accents 15-40% with WCAG AA, DESIGN.md hex override. Not for: light-only themes.
- **Not for:** light-mode color palettes or standalone color pickers

## Owner Decisions (2026-12-26)

- **Decision 3A (Owner-approved 2026-12-26):** Enforce measurable principles rather than hardcoded hexes: avoid pure `#000000` (`L >= 4%`, e.g., `#0B0D10`–`#121212`), raise surface lightness by `+3–5%` per elevation tier, and desaturate accents `15–40%` while maintaining WCAG AA contrast. Exact hex tokens come from `DESIGN.md`.
