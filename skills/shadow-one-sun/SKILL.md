---
name: shadow-one-sun
description: "Shadow one sun elevation: follow the shadows three suns card lit right menu left dialog below nothing belongs together, switch two off one sun up top every shadow falls same way, higher it floats further shadow drops and softer both numbers grow together, keep blur twice the drop drop 16 blur 32 box-shadow 0 16px 32px, one number per height card 4 menu 12 dialog 24. Make sure to use this skill whenever setting box-shadow, elevation, card/menu/dialog depth — even if user only says 'shadow-nya acak'."
---

# Shadow One Sun Rules

Distilled 2026-12-26 from `~/Downloads/Video/design-ui-ux/Facebook (134).mp4`
(44.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-26: web resmi designmotionhq.com/patterns/shadow-elevation: stack tiga shadow contact ~0 1px 3px + mid + wide soft, colored glow aksen, 3D lift perspective rotateX translateZ, elevation sinyal hierarki; posting IG/FB resmi versi ini tidak terindeks saat cek. Frame: drop 16 blur 32 box-shadow 0 16px 32px, card 0 4px 8px menu 0 12px 24px dialog 0 24px 48px. Konflik: video satu angka per tinggi blur=2x drop vs web tiga lapis + glow + 3D lift; tumpang tindih berat shadow-system (107) dua lapis tint 8% — merge vs pisah keputusan kurasi owner.

## Rules

1. **follow-the-shadows.** follow the shadows to diagnose: card lit from the right, menu from the left, dialog from below is three suns, so nothing looks like it belongs together
2. **one-sun-up-top.** switch two of them off: one sun, up top, now every shadow falls the same way
3. **higher-drops-softer.** the higher it floats, the further the shadow drops and the softer it gets; both numbers grow together
4. **blur-twice-drop.** keep the blur at twice the drop (frame drop 16, blur 32, box-shadow: 0 16px 32px)
5. **one-number-per-height.** one sun, one number per height: card 4 (0 4px 8px), menu 12 (0 12px 24px), dialog 24 (0 24px 48px)


## Gabungan kurasi 2026-12-26: shadow-system

Owner menyetujui paket kurasi Lyra 2026-12-26: `shadow-system` merge ke `shadow-one-sun` (kanonis). Bila angka bertabrakan, aturan `shadow-one-sun` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

# Shadow System Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (107).mp4`
(58.7s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web resmi designmotionhq.com/patterns/shadow-elevation (crawled 2026-12-25) cocok sebagian: stack multiple shadows, tight contact ~0 1px 3px, elevation hierarchy. Konflik versi: web tiga lapis contact+mid+wide + colored glow accent hue per konteks produk + 3D lift perspective/rotateX/translateZ; video dua lapis 0 1px 2px + 0 8px 24px rgba(24,24,27,.08) tint background hue 8% bukan black 25% rgba(0,0,0,.25), light from above x:0 y:+ (frame y:+10px contoh), scale shadow-1/2/3 card/dropdown/modal tanpa custom, dark mode lighter surface + 1px top border (transkrip 'top order' dibaca top border dari konteks, frame tak terbaca — tandai belum terverifikasi visual). Posting IG/FB resmi versi ini tidak terindeks saat cek. Tumpang tindih design-system-five-tokens (103) dua shadow vs scale tiga token + card-system (73) + dark-mode-system (61) — keputusan kurasi owner.

## Rules

1. **stack-two-shadows.** stop using one shadow, stack two: tight contact 0 1px 2px, wide lift 0 8px 24px.
2. **tint-not-blacken.** stop black at 25% rgba(0,0,0,.25); tint shadow with background hue around 8% rgba(24,24,27,.08) zinc-900 not black, mud disappears.
3. **light-from-above.** light comes from above: positive Y offset, 0 X offset, on every shadow in the app (frame y:+10px), nothing lit by two suns.
4. **elevation-scale.** elevation is a scale not a guess: card, dropdown, modal each gets one shadow token (frame shadow-1/2/3), no component gets a custom value.
5. **dark-mode-lighter-surface.** in dark mode shadows vanish: raise elevation with a lighter surface and a 1px top border instead.
