---
name: icon-set-selection
description: "Icon set consistency & optical sizing: unified stroke width, consistent viewBox/currentColor, optical overshoot alignment with text and badges. Not for: brand logos or illustrations."
scope: global-foundation
---

# Icon Set Selection Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (119).mp4`
(65.2s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola icon set selection belum ada di indeks web 76 pattern; web Icon Design Rules sepakat satu stroke konsisten (web: 2px, grid 24px, optical 5-8%) tapi soal menggambar ikon, bukan memilih library; posting IG/FB resmi tidak terindeks. Frame: Lucide ISC 1,500+ 3 apps same 5 icons, Phosphor MIT 6 weights app regular landing duotone, Heroicons MIT ~300 outline 24/solid 24/mini 20, Tabler MIT 5,000+, Iconoir MIT stroke 1.5, one set Lucide stroke 1.5 font-weight 500, UX Engine /restyle $79. Konflik: frame akhir Lucide stroke 1.5 vs narasi Lucide 2px + web satu stroke 2px; angka jumlah ikon klaim kreator belum diverifikasi independen — keputusan kurasi owner.

## Rules

1. **lucide-default-tell.** Lucide is the shadcn default with a 2px stroke and 1,500+ icons (frame ISC); that is why your app looks like every other one (frame 3 apps, same 5 icons)
2. **phosphor-six-weights.** Phosphor comes in six weights from thin to duotone (frame MIT): use regular in the app and duotone on the landing page from one single set
3. **heroicons-clean-300.** Heroicons from the Tailwind team gives outline, solid, and mini (frame outline 24/solid 24/mini 20, MIT); around 300 icons, all very clean
4. **tabler-widest.** Tabler has over 5,000 icons (frame MIT), the widest of the five; pick it when you need an obscure one, like a forklift
5. **iconoir-editorial.** Iconoir draws a lighter, more editorial line (frame stroke 1.5, MIT); suits calm interfaces like a notes app or a reading tool
6. **one-set-one-stroke.** whichever you pick, use one set per product; match its stroke to your font weight (frame stroke 1.5 font-weight 500) so icons and labels look drawn by the same hand: one set, one stroke

## Trigger Scope & Boundaries

- **Scope:** `global-foundation`
- **Use for:** Icon set consistency & optical sizing: unified stroke width, consistent viewBox/currentColor, optical overshoot alignment with text and badges. Not for: brand logos or illustrations.
- **Not for:** marketing illustrations, brand logos, or avatars

## Merged Pattern: optical-sizing-overshoot

### Optical Sizing Overshoot Rules

Distilled 2026-12-26 from `~/Downloads/Video/design-ui-ux/Facebook (136).mp4`
(47.4s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-26: pola optical sizing/overshoot belum ada entri sendiri di indeks web 76 pattern designmotionhq.com/patterns; web Icon Design Rules sepakat arah tapi angka beda: circular/organic 5-8% larger than squares, 24px grid (16px dense), stroke 2px, bounding box fixed. Posting IG/FB resmi tidak terindeks saat cek. Frame: same height not same size circle +4% triangle +12%, HOH +2% cap 340 O 354, square 18 circle 20 (bad 18/18), triangles need more play/stop 100 same box bad, balance by area equal height bad 5 partners, round needs 10% more icon 48 avatar 53, /ux-audit UX Engine. Catatan konflik angka: circle +4% (frame pembuka) vs 18->20 = +11% (grid ikon) vs web 5-8% vs avatar +10%; O 1-3% narasi vs +2% per side frame (total 354/340=+4.1%); tumpang tindih icon-set-selection + visual-weight-balance + avatar-identity/fallback + typography-system — merge vs pisah keputusan kurasi owner.

### Rules

1. **same-height-not-same-size.** same height, not the same size: a circle at the same height as a square shrinks visually (frame circle +4%, triangle +12% to match)
2. **o-overshoots-h.** type designers draw the O a little taller than the H, about 1 to 3% or it looks small (frame cap height 340px, O height 354px, O over H +2% per side)
3. **icon-grid-square-circle.** icon grids do the same: in 24 pixels, a square fills 18 and a circle fills 20 (frame bad square 18 circle 18)
4. **triangles-need-more.** triangles lose the most area of all, so a play icon is drawn bigger than the stop square right beside it (frame bad play 100 stop 100 same box)
5. **logos-balance-by-area.** balance a row of partner logos by visual area, never by equal height or equal width (frame bad equal height, 5 partners)
6. **round-avatar-10-more.** next to square app icons, round avatars need about 10% more size (frame icon 48 avatar 53)
