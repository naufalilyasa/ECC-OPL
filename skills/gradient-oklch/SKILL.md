---
name: gradient-oklch
description: "Fix gradients that go gray in the middle, interpolate in oklch one clause linear-gradient(in oklch) same two colors middle stays bright, add a middle stop pick the color in between instead of letting math pick it, far apart hues need a route opposite hues 168 degrees go gray straight path neighbors blend fine, add grain faint noise layer on big dark gradients hides banding, behind text keep stops close in lightness calm behind text white 8.2 to 1 readable. Make sure to use this skill whenever building gradients, hero backgrounds, gradient text/buttons — even if user only says 'gradasi biru ke kuning kok tengahnya abu'."
---

# Gradient OKLCH Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (104).mp4`
(55.9s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web resmi designmotionhq.com/patterns/gradient-design (crawled 2026-12-25) cocok sebagian: hue travel jauh = muddy gray dead zone, tetangga blend bersih, grain sembunyikan banding, jangan body text di mid-transition. Konflik versi: web batasi hue travel 60 derajat + noise 2-3% + lightness satu arah + radial glow ambiance, tanpa oklch/middle stop; video rute hue jauh 168 derajat via oklch + middle stop + grain tanpa persen + calm behind text (frame #3b5bdb ke #f5d98a, tengah RGB #989a72 gray vs oklch #00c3ad vivid, white text 8.2:1). Posting IG/FB resmi versi ini tidak terindeks saat cek. Tumpang tindih color-picker-ux (33) + contrast-ratio (106) + de-ai-landing-hero (68) — keputusan kurasi owner.

## Rules

1. **interpolate-in-oklch.** browser mixes in RGB by default so blue-to-yellow middle drops to muddy gray; interpolate in oklch, one clause linear-gradient(in oklch 98deg, #3b5bdb, #f5d98a), same two colors middle stays bright (frame gray #989a72 vs vivid #00c3ad).
2. **add-middle-stop.** add a middle stop: you pick the color in between instead of letting the math pick it.
3. **route-far-hues.** far apart needs a route: opposite hues (frame 168 degrees far apart) go gray on a straight path, use oklch and a middle stop to route it; neighbors blend fine.
4. **add-grain.** add grain: on big dark gradients a faint noise layer hides the banding (frame + grain, no bands).
5. **calm-behind-text.** behind text keep the stops close in lightness so every word stays readable (frame white text 8.2:1).


## Gabungan kurasi 2026-12-26: gradient-oklch-mixing

Owner menyetujui paket kurasi Lyra 2026-12-26: `gradient-oklch-mixing` merge ke `gradient-oklch` (kanonis). Bila angka bertabrakan, aturan `gradient-oklch` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

# Gradient OKLCH Mixing Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (117).mp4`
(38.3s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web Gradient Design designmotionhq.com/patterns/gradient-design sepakat opposites bikin muddy gray dead zone, tapi web menyuruh hue travel maks 60 derajat + noise 2-3% tanpa oklch — video ini justru rute jauh blue #2563EB ke yellow #FACC15 diselamatkan in oklch; posting IG/FB resmi tidak terindeks saat cek. Frame: middle #808080-ish, 18%, background linear-gradient(in oklch, #2563EB, #FACC15), sRGB vs oklch bar. Tumpang tindih berat gradient-oklch (104) — merge vs pisah keputusan kurasi owner.

## Rules

1. **rgb-line-through-gray.** browser mixes hex colors in RGB: every color is a point in the cube, gradient is a straight line between two points; blue to yellow that line runs through the gray center
2. **halfway-loses-color.** halfway there it keeps less than a fifth of its color (frame 18%) — muddy midpoint is interpolation, not the endpoints
3. **mix-in-oklch.** mix in OKLCH instead: path keeps its color and curves around the gray through teal
4. **in-oklch-syntax.** add in oklch to your linear gradient: background: linear-gradient(in oklch, #2563EB, #FACC15); Chrome, Safari, and Firefox all support it
