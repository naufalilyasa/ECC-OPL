---
name: spacing-scale-8
description: "Spatial rhythm & layout grid: 4/8px scale (4,8,16,24,32,48), inner-vs-outer proximity, edge alignment, whitespace, borders-vs-space hierarchy. Not for: typography or motion."
scope: global-foundation
---

# Spacing Scale 8 Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (118).mp4`
(61.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola spacing scale belum ada di indeks web 76 pattern; web Proximity Rule sepakat gap dalam grup lebih kecil dari antar grup (contoh web ~12px field/~40px section vs video 8/32, dan frame group 8px/section 16px) tapi tanpa skala 4/8/16/24/32/48; posting IG/FB resmi tidak terindeks. Frame: 13px/15px buruk, 16px, 22px ditandai, skala 4 8 16 24 32 48, 7 values buruk jadi 3 values tight 8/default 16/section 32, .save padding 10px .title margin-bottom 8px (10px di luar skala — contoh frame), edge 221 % 8 = 5 buruk, UX Engine /restyle $79->$59 until Monday 30/11 23:59 Paris. Konflik: narasi section 32 vs frame section 16px; padding 10px frame vs skala; tumpang tindih golden-ratio spacing + design-system-five-tokens — keputusan kurasi owner.

## Rules

1. **one-scale.** snap spacing to 8: pick every gap from one scale 4, 8, 16, 24, 32, 48; no 13, no 15
2. **group-with-space.** space inside a group is smaller than space between groups: 8px between label and field, 32 between sections, eye sees groups without a single divider (frame gap 8px / section 16px)
3. **three-values.** three spacing values per screen are enough: tight, default, section — 8, 16, 32; every new gap you invent looks like a mistake (frame 7 values bad)
4. **padding-follows-type.** padding follows the type: 16px label gets 8 to 12px padding, 48px title gets 32px of air
5. **check-on-grid.** check with an 8px grid overlay: every edge should land on a line (frame edge 221 % 8 = 5 bad)

## Trigger Scope & Boundaries

- **Scope:** `global-foundation`
- **Use for:** Spatial rhythm & layout grid: 4/8px scale (4,8,16,24,32,48), inner-vs-outer proximity, edge alignment, whitespace, borders-vs-space hierarchy. Not for: typography or motion.
- **Not for:** typography scale, color contrast, or animation timing

## Merged Pattern: whitespace-system

### Whitespace System Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (125).mp4`
(56.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola whitespace belum ada di indeks web 76 pattern; web Visual Hierarchy sepakat whitespace signal + most important more padding, Proximity Rule sepakat gap dalam<antar grup, posting IG/FB resmi tidak terindeks saat cek. Frame: empty 0% salah, 16|16 sama rata salah vs inside 8 around 24, others 12 button 32, 112 chars per line vs target 45-75, gap 4 salah, UX Engine. Tumpang tindih spacing-scale-8 + line-length-readability (45-75) + visual-weight-balance — keputusan kurasi owner.

### Rules

1. **30-to-50-empty.** leave 30-50% of a screen empty (frame empty 0% wrong): empty space is where the eye starts
2. **around-twice-inside.** space around a group at least twice the space inside it (Wertheimer 1923; frame inside 8 around 24, equal 16|16 wrong): things close together read as one group
3. **most-room-most-important.** give the most important element the most room: at least twice the gap used anywhere else (frame others 12, button 32)
4. **45-to-75-chars.** keep lines of text 45-75 characters (frame 112 chars per line wrong): narrow the column instead of filling the width
5. **remove-before-squeeze.** running out of room remove one element before you shrink the gaps (frame gap 4 wrong): fewer items with space look richer than everything squeezed in

## Merged Pattern: proximity-grouping

### Proximity Grouping Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (129).mp4`
(49.0s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web Proximity Rule sepakat inti (within < between, spacing grouping tanpa border) tapi angka web form ~12px/~40px vs video label 8/24 + heading 32/12; posting IG/FB resmi tidak terindeks saat cek. Frame: above 16/field 16 salah, above 24/field 8 benar, above 32/below 12, pair 1180px salah, button 24px under, photo 8/text 24 (frame lain 24/24 salah). Tumpang tindih whitespace-system + spacing-scale-8 + borders-vs-space — keputusan kurasi owner.

### Rules

1. **label-8-field-24-above.** put a label 8 pixels from its field and 24 from the one above: equal gaps (frame above 16 / field 16) make it belong to both
2. **heading-twice-above.** a section heading needs at least twice as much space above as below (frame above 32 / below 12): otherwise it floats between two sections
3. **pair-within-600.** on a wide row a value far from its label gets lost (frame pair 1180 px wrong): keep the pair within about 600 pixels
4. **button-under-form.** place the button 16 to 24 pixels under the last field (frame button 24 px under): pinned in a far corner, it belongs to nothing
5. **caption-hugs-photo.** a caption sits closer to its photo than to the next paragraph, half the gap or less (frame photo 8 / text 24)

## Merged Pattern: alignment-edges

### Alignment Edges Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (127).mp4`
(53.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola alignment edges belum ada di indeks web 76 pattern; web Grid System/Visual Hierarchy berdekatan, posting IG/FB resmi tidak terindeks saat cek. Frame: 5 left edges salah, 2 edges benar, gap 3px salah, edges 13/19/27px salah, numbers centered salah, 2 orphans salah, UX Engine. Tumpang tindih spacing-scale-8 (grid 8) + data-table-system (numbers right) + same-or-very-different (beda kecil = error) — keputusan kurasi owner.

### Rules

1. **one-main-edge.** count the vertical lines your left edges draw: one screen needs one main edge and two or three in total at most (frame 5 left edges wrong, 2 edges right)
2. **exact-or-16-apart.** a gap of 1-4px between two edges reads as a mistake (frame gap 3px): align exactly, or offset by 16 or more so it looks intended
3. **edges-on-8-grid.** put every edge on an 8px grid, 16/24/32 (frame 13, 19, 27px wrong): edges then line up on their own
4. **numbers-right-text-left.** numbers align right, text aligns left (frame numbers centered wrong): those two rules cover every column of a table
5. **share-an-edge.** every element should share an edge with at least one other (frame 2 orphans wrong): anything that aligns with nothing looks dropped there

## Merged Pattern: borders-vs-space

### Borders vs Space Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (124).mp4`
(84.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola border-vs-space belum ada di indeks web 76 pattern; web Proximity Rule sepakat spacing groups tanpa border (~12px related/~40px sections), posting IG/FB resmi tidak terindeks saat cek. Frame: gap 8px + 1px line ditandai salah, opacity 8% rgba(255,255,255,0.08), outline contrast 1.2:1 vs min 3:1, UX Engine $79. Aturan inset divider hanya narasi (frame 5/7 tak tertangkap contact sheet). Tumpang tindih spacing-scale-8 + data-table-system + text-input-anatomy — keputusan kurasi owner.

### Rules

1. **space-not-lines.** replace the line between groups with space: 24px of gap separates better than a 1px border, the eye groups what sits close
2. **background-not-border.** swap a border for a background shift: group on zinc-900 over zinc-950, groups rows without drawing a single line
3. **one-divider-per-level.** keep one divider per level: card border plus a line under every row draws the bottom edge twice, pick one
4. **lines-6-to-8-inset.** when a line has to stay drop it to 6-8% opacity (frame rgba(255,255,255,0.08)); inset row dividers so they start at the text, not the icon, icons line up as one column
5. **tables-horizontal-only.** in a data table keep horizontal lines and drop the vertical ones: aligned columns already separate themselves
6. **borders-mean-state.** save borders for state: a border on focus or selection means something because nothing else on screen has one
7. **inputs-keep-border.** edge case inputs keep their border (frame looks like text, 1.2:1 wrong): field without an edge looks like plain text, give that outline 3:1 contrast, not 8%
