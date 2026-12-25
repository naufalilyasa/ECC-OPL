---
name: gray-scale-system
description: "Gray scale system fourteen grays now nine: 9 to 11 steps 50 to 900 every gray from that scale never one-off hex, space steps by perceived lightness mid-scale 6 to 10 points OKLCH lightness between neighbors, gray less than 3 points from a step merge it, tint grays 2 to 4 percent brand hue pure gray next to teal accent looks dead, one job per step 50/100 surfaces 200/300 borders 500 secondary text 800/900 primary text, secondary text passes 4.5 to 1 if 500 fails use 600, dark mode do not flip page 900 cards 800 text 100 not pure white, border on photo or colored banner transparent black or white not solid gray. Make sure to use this skill whenever defining gray/neutral tokens, dark mode surfaces, border colors — even if user only says 'abu-abunya kebanyakan'."
---

# Gray Scale System Rules

Distilled 2026-12-26 from `~/Downloads/Video/design-ui-ux/Facebook (135).mp4`
(89.2s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-26: pola skala abu belum ada entri sendiri di indeks web 76 pattern designmotionhq.com/patterns (Design Tokens + Dark Mode berdekatan), posting IG/FB resmi tidak terindeks saat cek. Frame: 9 to 11 steps 50 to 900, hex steps 0x20 delta L 9.8/10.1/10.8 contoh buruk, gray-100 L 96.7 were 1.8 and 2.4 away, delta L under 3 merge, raw greys no roles buruk, gray-500 on gray-50 4.5:1, dark buruk page 800 card 900 text #fff lighter surface = higher, border gray-200 solid buruk di foto/warna, /restyle $79. Catatan: narasi cek secondary 4.5:1 (surface tersulit tidak terbaca pasti dari transkrip) vs frame gray-500 on gray-50; step tint 4/7 tidak tertangkap contact sheet, aturan dari narasi. Tumpang tindih dark-mode-system + contrast-ratio + design-system-five-tokens — keputusan kurasi owner.

## Rules

1. **one-scale-no-one-offs.** 9 to 11 steps is enough, from 50 to 900; every gray in your code comes from that scale, never a one-off hex value (fourteen grays, now nine)
2. **space-by-lightness.** space the steps by perceived lightness, not equal jumps in hex; mid-scale keeps 6 to 10 points of OKLCH lightness between neighbors
3. **too-close-merge.** found a gray less than 3 points away from a step, merge it (frame gray-100 L 96.7, were 1.8 and 2.4 away); nobody sees the difference, it just looks like a mistake
4. **tint-brand-hue.** tint the grays with 2 to 4 percent of your brand hue; pure gray next to a teal accent looks dead
5. **one-job-per-step.** give each step a job: 50 and 100 for surfaces, 200 and 300 for borders, 500 for secondary text, 800 and 900 for primary text
6. **secondary-45-to-1.** check secondary text still passes 4.5 to 1 (frame gray-500 on gray-50, 4.5:1); if 500 fails there, use 600
7. **dark-dont-flip.** in dark mode do not just flip the scale: page on 900, cards on 800, text on 100, not pure white; lighter surface = higher (frame bad page 800 card 900 text #fff)
8. **borders-on-color-alpha.** border on top of a photo or colored banner: use transparent black or white instead of a solid gray (frame border gray-200 solid bad) so it blends with the background
