---
name: reverse-engineered-linear
description: "Opt-in ultra-dense Linear-style preset: 32px rows, 13px text (-0.01em), <150ms crisp transitions, status icons without pills, 4px grid. Only overrides general defaults when activated in DESIGN.md."
scope: style-preset
---

# Reverse-Engineered Linear

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (67).mp4`
(81.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: designmotionhq.com/patterns/reverse-engineered-linear agrees all five decisions incl. 14 vs 8 issues, 80ms/under 150ms, 4px grid; IG/FB official posts not indexed. Frame surface values canvas #0B0D10 / list #13161B / hover #1A1E25 match dark-mode-system video values (web dark-mode base #121212). CONFLICTS: 32px rows vs data-table-system density 40/48/56 and touch targets; transitions under 150ms vs animation-timing entrances 200-300ms; status icon not pill vs badge-system — owner curation, do not silently pick.

## Rules

1. **density-competence.** 13px text, 32px rows, letter-spacing pulled in 1% (-0.01em): twice the issues on one screen, no scroll (frame 14 rows same height vs 8) — density reads as competence.
2. **borders-not-shadows.** no shadows: box-shadow none, 1px border at 8% white; depth from three background values (frame canvas #0B0D10, list surface #13161B, hover surface #1A1E25), hover changes surface value not elevation — flat looks engineered, shadows look decorated.
3. **one-color.** one color: indigo on the selected row and the primary button, nowhere else; status is an icon, not a colored pill, everything else sits in grey (frame seven colors collapse to one brand color).
4. **keyboard-speed.** every action shows its shortcut (C creates, Cmd K searches); hover feedback in 80ms, transitions under 150ms, no bounce, no overshoot — the UI answers before you finish the gesture.
5. **alignment-grid.** a 4px grid, 16px icons centered on the text line, labels left, numbers right, nothing centered — alignment is invisible when right and loud when wrong.

## Trigger Scope & Boundaries

- **Scope:** `style-preset`
- **Use for:** Opt-in ultra-dense Linear-style preset: 32px rows, 13px text (-0.01em), <150ms crisp transitions, status icons without pills, 4px grid. Only overrides general defaults when activated in DESIGN.md.
- **Not for:** general SaaS defaults unless DESIGN.md explicitly opts into Linear preset

## Owner Decisions (2026-12-26)

- **Decision 11A (Owner-approved 2026-12-26):** Tagged `scope: "style-preset"` (opt-in only). Ultra-dense rules (`32px` rows, `13px` text `-0.01em`, `<150ms` transitions, status icons without pills) override `data-table-ux`, `animation-timing`, `badge-system`, and `typography-system` ONLY when `DESIGN.md` explicitly activates this preset.
