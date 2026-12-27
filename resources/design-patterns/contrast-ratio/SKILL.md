---
name: contrast-ratio
description: "Color contrast & palette: WCAG AA 4.5:1 body / 3:1 large & UI, neutral grayscale ramp, 60-30-10 balance, perceptually smooth OKLCH gradients. Not for: dark surface elevation."
scope: global-foundation
---

# Contrast Ratio Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (106).mp4`
(72.2s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web resmi designmotionhq.com/patterns/color-accessibility (crawled 2026-12-25) cocok inti: contrast ratio, WCAG 4.5:1 body + 3:1 large, muted gray 1.5-2:1 gagal. Web menambah jangan encode meaning color alone + second signal icon/label untuk ~8% color vision deficiency; video menambah large=24px/19px bold, icons+input borders 3:1, placeholder 4.5:1, solid gray bukan black 50% (frame 3.9/3.8/1.2:1), scrim + cek brightest spot (frame placeholder 1.7:1), exempt disabled+logo. Posting IG/FB resmi versi ini tidak terindeks saat cek. Tumpang tindih disabled-buttons (51) soal exempt vs jelaskan alasan + form-field-states (8) — keputusan kurasi owner.

## Rules

1. **contrast-is-ratio.** contrast is a ratio, text brightness against its background, 1:1 up to 21:1; light gray on white sits near 2:1, fine on monitor gone on phone in sun — checker, not eye test.
2. **body-45.** body text needs 4.5:1; darken the gray until the checker passes, not until it looks fine.
3. **large-3.** large text, 24px or 19px bold, can drop to 3:1.
4. **icons-borders-3.** icons and input borders need 3:1 too, or the search field disappears.
5. **placeholder-is-text.** placeholder text is still text: 4.5:1 (frame 1.7:1 fails).
6. **solid-grays.** use solid grays, not black at 50%: transparency changes with every background (frame 3.9:1/3.8:1/1.2:1).
7. **scrim-brightest-spot.** text on artwork needs a dark scrim; check the ratio on the brightest spot.
8. **exempt-disabled-logos.** one exception: disabled buttons and logos are exempt.

## Trigger Scope & Boundaries

- **Scope:** `global-foundation`
- **Use for:** Color contrast & palette: WCAG AA 4.5:1 body / 3:1 large & UI, neutral grayscale ramp, 60-30-10 balance, perceptually smooth OKLCH gradients. Not for: dark surface elevation.
- **Not for:** dark-mode surface elevation rules or color picker widgets

## Merged Pattern: gray-scale-system

### Gray Scale System Rules

Distilled 2026-12-26 from `~/Downloads/Video/design-ui-ux/Facebook (135).mp4`
(89.2s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-26: pola skala abu belum ada entri sendiri di indeks web 76 pattern designmotionhq.com/patterns (Design Tokens + Dark Mode berdekatan), posting IG/FB resmi tidak terindeks saat cek. Frame: 9 to 11 steps 50 to 900, hex steps 0x20 delta L 9.8/10.1/10.8 contoh buruk, gray-100 L 96.7 were 1.8 and 2.4 away, delta L under 3 merge, raw greys no roles buruk, gray-500 on gray-50 4.5:1, dark buruk page 800 card 900 text #fff lighter surface = higher, border gray-200 solid buruk di foto/warna, /restyle $79. Catatan: narasi cek secondary 4.5:1 (surface tersulit tidak terbaca pasti dari transkrip) vs frame gray-500 on gray-50; step tint 4/7 tidak tertangkap contact sheet, aturan dari narasi. Tumpang tindih dark-mode-system + contrast-ratio + design-system-five-tokens — keputusan kurasi owner.

### Rules

1. **one-scale-no-one-offs.** 9 to 11 steps is enough, from 50 to 900; every gray in your code comes from that scale, never a one-off hex value (fourteen grays, now nine)
2. **space-by-lightness.** space the steps by perceived lightness, not equal jumps in hex; mid-scale keeps 6 to 10 points of OKLCH lightness between neighbors
3. **too-close-merge.** found a gray less than 3 points away from a step, merge it (frame gray-100 L 96.7, were 1.8 and 2.4 away); nobody sees the difference, it just looks like a mistake
4. **tint-brand-hue.** tint the grays with 2 to 4 percent of your brand hue; pure gray next to a teal accent looks dead
5. **one-job-per-step.** give each step a job: 50 and 100 for surfaces, 200 and 300 for borders, 500 for secondary text, 800 and 900 for primary text
6. **secondary-45-to-1.** check secondary text still passes 4.5 to 1 (frame gray-500 on gray-50, 4.5:1); if 500 fails there, use 600
7. **dark-dont-flip.** in dark mode do not just flip the scale: page on 900, cards on 800, text on 100, not pure white; lighter surface = higher (frame bad page 800 card 900 text #fff)
8. **borders-on-color-alpha.** border on top of a photo or colored banner: use transparent black or white instead of a solid gray (frame border gray-200 solid bad) so it blends with the background

## Merged Pattern: color-split-60-30-10

### Color Split 60 30 10 Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (109).mp4`
(56.4s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola ini belum ada di indeks web designmotionhq.com/patterns saat cek, posting IG/FB resmi tidak terindeks. Frame: contoh salah 40/30/30, contoh aksen 7 elemen, tint #16201F 4% teal. Tumpang tindih de-ai-dashboard (65) + design-system-five-tokens (103) + gradient-oklch (104) — keputusan kurasi owner.

### Rules

1. **sixty-thirty-ten.** 60% neutral for background, 30% secondary for cards and sidebar, 10% accent; that 10 is for the one action on the screen.
2. **shrink-third.** two colors that match turn cheap when a third gets same weight (frame 40/30/30); shrink third to 10% or drop it.
3. **accent-three-max.** count your accent: primary color on more than three elements per screen, nothing stands out (frame 7 accent elements).
4. **tint-grays.** tint your grays: mix about 4% of accent hue into neutral (frame #16201F 4% teal) so screen feels warm or cool on purpose.
5. **blur-test.** blur test: blur the screen and you should see three flat zones 60/30/10, not confetti.

## Merged Pattern: gradient-oklch

### Gradient OKLCH Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (104).mp4`
(55.9s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web resmi designmotionhq.com/patterns/gradient-design (crawled 2026-12-25) cocok sebagian: hue travel jauh = muddy gray dead zone, tetangga blend bersih, grain sembunyikan banding, jangan body text di mid-transition. Konflik versi: web batasi hue travel 60 derajat + noise 2-3% + lightness satu arah + radial glow ambiance, tanpa oklch/middle stop; video rute hue jauh 168 derajat via oklch + middle stop + grain tanpa persen + calm behind text (frame #3b5bdb ke #f5d98a, tengah RGB #989a72 gray vs oklch #00c3ad vivid, white text 8.2:1). Posting IG/FB resmi versi ini tidak terindeks saat cek. Tumpang tindih color-picker-ux (33) + contrast-ratio (106) + de-ai-landing-hero (68) — keputusan kurasi owner.

### Rules

1. **interpolate-in-oklch.** browser mixes in RGB by default so blue-to-yellow middle drops to muddy gray; interpolate in oklch, one clause linear-gradient(in oklch 98deg, #3b5bdb, #f5d98a), same two colors middle stays bright (frame gray #989a72 vs vivid #00c3ad).
2. **add-middle-stop.** add a middle stop: you pick the color in between instead of letting the math pick it.
3. **route-far-hues.** far apart needs a route: opposite hues (frame 168 degrees far apart) go gray on a straight path, use oklch and a middle stop to route it; neighbors blend fine.
4. **add-grain.** add grain: on big dark gradients a faint noise layer hides the banding (frame + grain, no bands).
5. **calm-behind-text.** behind text keep the stops close in lightness so every word stays readable (frame white text 8.2:1).


### Gabungan kurasi 2026-12-26: gradient-oklch-mixing

Owner menyetujui paket kurasi Lyra 2026-12-26: `gradient-oklch-mixing` merge ke `gradient-oklch` (kanonis). Bila angka bertabrakan, aturan `gradient-oklch` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

### Gradient OKLCH Mixing Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (117).mp4`
(38.3s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web Gradient Design designmotionhq.com/patterns/gradient-design sepakat opposites bikin muddy gray dead zone, tapi web menyuruh hue travel maks 60 derajat + noise 2-3% tanpa oklch — video ini justru rute jauh blue #2563EB ke yellow #FACC15 diselamatkan in oklch; posting IG/FB resmi tidak terindeks saat cek. Frame: middle #808080-ish, 18%, background linear-gradient(in oklch, #2563EB, #FACC15), sRGB vs oklch bar. Tumpang tindih berat gradient-oklch (104) — merge vs pisah keputusan kurasi owner.

### Rules

1. **rgb-line-through-gray.** browser mixes hex colors in RGB: every color is a point in the cube, gradient is a straight line between two points; blue to yellow that line runs through the gray center
2. **halfway-loses-color.** halfway there it keeps less than a fifth of its color (frame 18%) — muddy midpoint is interpolation, not the endpoints
3. **mix-in-oklch.** mix in OKLCH instead: path keeps its color and curves around the gray through teal
4. **in-oklch-syntax.** add in oklch to your linear gradient: background: linear-gradient(in oklch, #2563EB, #FACC15); Chrome, Safari, and Firefox all support it
