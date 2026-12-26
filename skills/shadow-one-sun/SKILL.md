---
name: shadow-one-sun
description: "Elevation shadows & z-index stacking: dual-layer contact+ambient shadow from one light source, isolation:isolate on reusable overlays, disciplined z-index scale. Not for: corner radius."
scope: global-foundation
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

## Trigger Scope & Boundaries

- **Scope:** `global-foundation`
- **Use for:** Elevation shadows & z-index stacking: dual-layer contact+ambient shadow from one light source, isolation:isolate on reusable overlays, disciplined z-index scale. Not for: corner radius.
- **Not for:** border radius or animation transitions

## Merged Pattern: z-index-mastery

### Z-Index Mastery

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (5).mp4`
(48.0s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against designmotionhq.com/patterns/z-index-mastery
— all four rules match, and the web page adds the arms-race framing
(9999 → 99999 is a symptom of an unexpected stacking context). The
official Instagram/Facebook post of this April 2026 version was not found
indexed via social/browser search on 2026-12-25; the owner's Facebook
download is the primary source.

Version notes (owner curation decisions, not merged):
- Later @designmotionhq z-index video (IG 2026-12-23,
  instagram.com/reel/DhTHWqAhwc6): modal 9999 stuck behind header 10
  because its parent context is 1; transform/opacity also create the
  trapping context; recommended escape is native `<dialog>` +
  `showModal()` (top layer), not a bigger number. This candidate does
  not include the dialog rule — decide at curation whether to add it.
- The source states rule 1 without the CSS flex/grid-item exception;
  kept faithful to the source.

This candidate follows the April 2026 version above.

### Four rules

1. **z-index needs position.** It only works on positioned elements —
   relative, absolute, fixed, or sticky. On a static element the browser
   ignores it completely.
2. **Parent caps child.** Every stacking context is its own universe: a
   child at z-index 9999 inside a context of 1 still sits below a sibling
   context of 2. Raising the child number never fixes it; fix the parent
   context.
3. **`isolation: isolate` for components.** One line creates a new
   stacking context with no position required, so a reusable component's
   internal layers never leak into the rest of the app.
4. **Debug visually, stop guessing.** Chrome DevTools' Layers panel shows
   every stacking context in three dimensions. Inspect the real stack
   instead of spraying z-index 9000/9999 everywhere.
