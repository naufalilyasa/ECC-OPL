---
name: design-system-five-tokens
description: "Minimal five-token design system foundation: color, typography, spacing, radius, and shadow tokens bound cleanly to DESIGN.md. Not for: component interaction states."
scope: global-foundation
---

# Design System Five Tokens Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (103).mp4`
(55.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web resmi designmotionhq.com/patterns/design-system-kit + /design-tokens (crawled 2026-12-25) cocok sebagian: semantic token by job/meaning not hue, spacing 4px scale, type scale tetap, dark/light mode swap token set, jangan hardcode. Konflik versi: web Design System Kit color scale 100-900 + spacing space-1=4 s.d. space-16=64 + motion token + component variants, Design Tokens tiga layer primitives/semantic/component — video hanya lima token (color roles background/surface/text/muted/primary, spacing 4/8/16/24, empat ukuran type, radius outer=inner+padding, dua shadow) tanpa motion/component/numbered scale; frame contoh spacing 11/25 diganti 8/24, Surface r 24 shadow-sm, Toast shadow-lg, Components primary space 8. Posting IG/FB resmi versi ini tidak terindeks saat cek. Tumpang tindih border-radius-system (62) + typography-system (71) + dark-mode-system (61) + ux-engine-design-md (99) — merge vs pisah keputusan kurasi owner.

## Rules

1. **every-value-a-token.** start from a gray wireframe; every value on it comes from a token, never typed by hand — five tokens, one screen.
2. **color-roles-by-job.** token one, color roles named by job not hue: background, surface, text, muted, primary.
3. **spacing-multiple-of-four.** token two, spacing: every gap is a multiple of four — 4, 8, 16, 24 (frame fixes 11/25 to 8/24).
4. **type-four-sizes.** token three, type: pick four sizes and never use one in between.
5. **radius-outer-inner-padding.** token four, radius: nested corners follow one rule, outer equals inner plus padding (frame: Surface r 24).
6. **shadows-two-levels.** token five, shadows: two levels, small for cards, large for anything that floats (frame: shadow-sm surface, shadow-lg toast).
7. **swap-roles-light-mode.** pull the screen apart, every layer is just tokens; swap the color roles and you get light mode for free.

## Trigger Scope & Boundaries

- **Scope:** `global-foundation`
- **Use for:** Minimal five-token design system foundation: color, typography, spacing, radius, and shadow tokens bound cleanly to DESIGN.md. Not for: component interaction states.
- **Not for:** individual component behaviors or E2E flows
