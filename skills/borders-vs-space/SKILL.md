---
name: borders-vs-space
description: "Borders vs space: replace divider lines with 24px gap, group with background shift zinc-900 on zinc-950, one divider per level never card border plus row lines, surviving lines at 6-8% opacity rgba(255,255,255,0.08) inset to text not icon, tables horizontal lines only drop vertical, save borders for focus/selection state, inputs keep border at 3:1 contrast not 8%. Make sure to use this skill whenever building panels, settings lists, cards, tables or dividers — even if user only says 'panelnya kebanyakan garis'."
---

# Borders vs Space Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (124).mp4`
(84.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola border-vs-space belum ada di indeks web 76 pattern; web Proximity Rule sepakat spacing groups tanpa border (~12px related/~40px sections), posting IG/FB resmi tidak terindeks saat cek. Frame: gap 8px + 1px line ditandai salah, opacity 8% rgba(255,255,255,0.08), outline contrast 1.2:1 vs min 3:1, UX Engine $79. Aturan inset divider hanya narasi (frame 5/7 tak tertangkap contact sheet). Tumpang tindih spacing-scale-8 + data-table-system + text-input-anatomy — keputusan kurasi owner.

## Rules

1. **space-not-lines.** replace the line between groups with space: 24px of gap separates better than a 1px border, the eye groups what sits close
2. **background-not-border.** swap a border for a background shift: group on zinc-900 over zinc-950, groups rows without drawing a single line
3. **one-divider-per-level.** keep one divider per level: card border plus a line under every row draws the bottom edge twice, pick one
4. **lines-6-to-8-inset.** when a line has to stay drop it to 6-8% opacity (frame rgba(255,255,255,0.08)); inset row dividers so they start at the text, not the icon, icons line up as one column
5. **tables-horizontal-only.** in a data table keep horizontal lines and drop the vertical ones: aligned columns already separate themselves
6. **borders-mean-state.** save borders for state: a border on focus or selection means something because nothing else on screen has one
7. **inputs-keep-border.** edge case inputs keep their border (frame looks like text, 1.2:1 wrong): field without an edge looks like plain text, give that outline 3:1 contrast, not 8%
