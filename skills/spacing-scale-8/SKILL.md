---
name: spacing-scale-8
description: "Spacing scale 8: snap spacing to 8 pick every gap from one scale 4 8 16 24 32 48 no 13 no 15, space inside group smaller than between groups 8px label-field 32 sections eye sees groups without divider, three spacing values per screen tight default section 8 16 32, padding follows type 16px label 8-12px padding 48px title 32px air, check 8px grid overlay every edge lands on a line. Make sure to use this skill whenever setting gap/padding/margin/layout spacing — even if user only says 'spacing-nya berantakan'."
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
