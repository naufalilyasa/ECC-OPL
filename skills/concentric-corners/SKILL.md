---
name: concentric-corners
description: "Concentric corners border radius: inner radius equals outer radius minus padding, 24 card with 8 padding holds 16 button, 24 inside 24 outside does not fit, radius grows with size about 6 chip 8 field 16 card 24 sheet, pills only buttons tags toggles round card looks giant button, pick one corner family sharp soft or round, anything touching screen edge zero radius that side full-width sheet rounds top corners only. Make sure to use this skill whenever setting border-radius, nested card/button corners, sheet corners — even if user only says 'sudut card-nya nggak nyambung'."
---

# Concentric Corners Rules

Distilled 2026-12-26 from `~/Downloads/Video/design-ui-ux/Facebook (132).mp4`
(53.2s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-26: web resmi designmotionhq.com/patterns/border-radius sepakat inner=outer-padding, satu skala 4/8/12/16/24, radius ikut ukuran tooltip ~4 input ~8 card ~12 modal ~16 panel ~24, personality sharp corporate round friendly; posting IG/FB resmi versi ini tidak terindeks saat cek. Frame: 24-8=16, label radius 6/12/12, pill, campuran 0|10|28, bottom 48 contoh buruk, /ux-audit. Konflik: narasi card 16 sheet 24 vs web card 12 modal 16 panel 24 dan chip 6 di luar skala web; tumpang tindih berat border-radius-system (62) — merge vs pisah keputusan kurasi owner.

## Rules

1. **inner-outer-minus-padding.** inner radius equals outer radius minus padding: a 24 card with 8 of padding holds a 16 button (frame 24 - 8 = 16); 24 inside, 24 outside does not fit
2. **radius-grows-with-size.** radius grows with size: about 6 for a chip, 8 for a field, 16 for a card, 24 for a sheet
3. **pills-for-controls.** keep pills for buttons, tags and toggles; a round card looks like a giant button
4. **one-corner-family.** pick one family of corners, sharp, soft, or round; mixed corners (frame 0 | 10 | 28) look like three templates glued together
5. **zero-at-edge.** anything touching the screen edge gets zero radius on that side; a full-width sheet only rounds its top corners (frame bottom 48 bad)


## Gabungan kurasi 2026-12-26: border-radius-system

Owner menyetujui paket kurasi Lyra 2026-12-26: `border-radius-system` merge ke `concentric-corners` (kanonis). Bila angka bertabrakan, aturan `concentric-corners` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

# Border Radius System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (62).mp4`
(73.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: designmotionhq.com/patterns/border-radius agrees inner = outer - padding, one radius scale, scale with element size; IG/FB official posts not indexed. CONFLICTS: web scale 4/8/12/16/24 (tooltip ~4, input ~8, card ~12, modal ~16, panel ~24) vs video frame scale sm 4 chip/badge, md 8 button/input, lg 12 card, xl 16 modal/sheet, full 9999 avatar/toggle (no 24 panel step; narration says small 4 medium 8 large 16, skipping lg 12); web adds radius personality (sharp corporate vs round friendly) not in video; video adds pill-one-line, edge-zero, ring outer=inner+gap, image clip — not on web page. Owner curation, do not silently pick.

## Rules

1. **concentric-nested.** nested corners concentric share one center: inner = outer - padding (12 outside, 8 padding, 4 inside); same radius inside and out makes inner corner bulge.
2. **radius-scale.** radius follows size, one scale every element on it (frame sm 4px chip/badge, md 8px button/input, lg 12px card, xl 16px modal/sheet, full 9999 avatar/toggle); 8px on everything wrong — a chip and a modal don't share a corner.
3. **pill-one-line.** full radius is a shape not a number: pill (9999) fits exactly one line — chips, avatars, toggles; on a multiline card corners swallow content, multiline gets a real number.
4. **edge-zero.** a corner means space beyond it; touching an edge, no corner: bottom-docked sheet top corners round bottom 0, frame sidebar left edge 0, toast bottom edge 0.
5. **ring-formula.** selection ring drawn as its own box 2px out flips the formula: outer = inner + gap (8 in, 10 out); inheriting the radius pinches the corner.
6. **image-clip.** edge-to-edge image in rounded card: square corners poke through, let the card clip it (overflow hidden, image-radius 0); inset image subtract the padding, same rule (inset 8, radius 12 - 8 = 4).
