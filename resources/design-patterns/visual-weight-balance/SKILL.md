---
name: visual-weight-balance
description: "Visual composition heuristics: optical weight balance, golden ratio proportions, rule of thirds focal points, and intentional contrast (\"same or very different\"). Opt-in design review only."
scope: style-preset
---

# Visual Weight Balance Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (120).mp4`
(54.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola visual weight/balance belum ada di indeks web designmotionhq.com/patterns; web Visual Hierarchy sepakat satu aksen untuk aksi terpenting dan primary kira-kira 2x body, tapi soal entry point hierarchy bukan keseimbangan massa; posting IG/FB resmi tidak terindeks saat cek. Frame: size/dark/saturation/distance, Arnheim 1954, weight not count, 1 accent = 3 to 4x gray, weight x distance 2x1 != 1x1, fold 78%|22% buruk, 75% top|25% bottom top heavy, UX Engine /ux-audit. Angka 60%/3-4x klaim kreator belum terverifikasi independen; tumpang tindih color-split-60-30-10 + de-ai-* — keputusan kurasi owner.

## Rules

1. **weight-factors.** visual weight grows with size, darkness, saturation, and distance from the center (frame size/dark/saturation/distance, Arnheim 1954)
2. **balance-weights-not-count.** balance the weights, not the number of elements (frame weight, not count)
3. **accent-counterweight.** a small bright shape balances a gray block three to four times its size (frame 1 accent = 3 to 4x gray): use your accent as the counterweight
4. **lever-distance.** it works like a lever: an element twice as far from the center needs half the weight to balance (frame weight x distance)
5. **fold-in-two-60.** fold the screen in two in your head: neither half should carry more than about 60% of the dark mass (frame 78%|22% bad)
6. **weight-goes-low.** the eye expects weight at the bottom: put more mass in the lower half so layout looks grounded, not top heavy (frame 75% top|25% bottom bad)

## Trigger Scope & Boundaries

- **Scope:** `style-preset`
- **Use for:** Visual composition heuristics: optical weight balance, golden ratio proportions, rule of thirds focal points, and intentional contrast ("same or very different"). Opt-in design review only.
- **Not for:** automated DOM/CSS gate checks

## Merged Pattern: golden-ratio-proportions

### Golden Ratio Proportions

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (1).mp4`
(48.4s, designmotionhq, rilis pertama menurut owner; IG resmi versi sama
terposting 2026-04-10, repost 2026-11-20). Cross-verified same day against
official @designmotionhq Instagram posts and designmotionhq.com/patterns/golden-ratio:
all numbers match. Conflict note: spacing steps 13/21/34/55 are not on a 4px
grid — if the project DESIGN.md freezes a 4px spacing grid, that contract
wins; this skill is a proportion system to choose at contract time, not to
sprinkle over an existing grid.

### Three rules

1. **Spacing scale.** Start at 8px, multiply by 1.618: 8, 13, 21, 34, 55.
   Every gap comes from this scale; random padding becomes rhythm.
2. **Layout proportions.** Split the screen 61.8% / 38.2% — content on the
   large side, actions/secondary on the small side.
3. **Type scale.** Body 16, subheading 26, heading 42, display 68 — each
   step ×1.618. One rhythm ties spacing and hierarchy together.

### Notes

- The scale grows fast: display 68px is a desktop/landing size. On small
  screens clamp the top steps instead of shrinking the whole scale.
- Choose one proportion system per project at contract freeze. Mixing golden
  spacing with a 4px grid produces neither rhythm.

## Merged Pattern: rule-of-thirds

### Rule of Thirds Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (128).mp4`
(54.3s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola rule of thirds belum ada di indeks web 76 pattern (Golden Ratio berdekatan, focal ~38% vs thirds 33%); posting IG/FB resmi tidak terindeks saat cek. Frame: horizon 50% salah, x50% y50% center salah, 33|67, edge at 50% salah, subject x87% no room salah, 1 object center benar. Tumpang tindih golden-ratio-proportions + visual-weight-balance — keputusan kurasi owner.

### Rules

1. **four-intersections.** split the frame three by three and put the subject on one of the four intersections, not in the middle (John Thomas Smith named it in 1797; frame x 50% y 50% center wrong)
2. **one-third-two-thirds.** split a layout one third, two thirds (frame 33 | 67) rather than half and half: the unequal split tells the eye which side matters
3. **lines-on-a-third.** put a horizon, an image edge, or a dividing line at a third of the height, never at one half (frame edge at 50% wrong, horizon dead center cut in half)
4. **leave-room-to-look.** a face or a product sits on a vertical third with the open two thirds in the direction it faces (frame subject x 87% no room wrong)
5. **convention-not-law.** one single symmetric object, center it (frame 1 object: center): thirds are a convention, not a law, they help when two or more elements share the frame

## Merged Pattern: same-or-very-different

### Same Or Very Different Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (122).mp4`
(55.7s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola same-or-very-different belum ada di indeks web designmotionhq.com/patterns; web Visual Hierarchy sepakat beda tegas tapi primary kira-kira 2x body + weight 800/400/300 vs video heading minimal 1.5x; posting IG/FB resmi tidak terindeks saat cek (transkrip pihak ketiga bertanggal 25 Des 2026 bukan sumber resmi). Frame: size gap +6% buruk vs +80%, under 10% = error, 24/16=1.5x, L 14%/L 17% buruk, gaps 12/14, ukuran 13 14 15 16 17 18 20 buruk, UX Engine /ux-audit. Tumpang tindih typography-system + type-scale-ratio + spacing-scale-8 — keputusan kurasi owner.

### Rules

1. **under-10-is-error.** if two things are not the same, make them very different (Robin Williams 1994): under about 10% a difference looks like an error (frame size gap +6% bad, +80% good)
2. **heading-1-5x-body.** make a heading at least one and a half times its body text: 24 over 16 (frame 24/16=1.5x), never 18 over 16
3. **grays-15-apart.** two grays should be the same, or at least 15 points of lightness apart (frame L 14%/L 17% bad); near twins look like a printing fault
4. **gaps-equal-or-double.** two gaps on one screen are equal, or one is twice the other; 12 next to 14 reads as sloppy
5. **three-or-four-levels.** give each property three or four clearly distinct levels, small medium large and nothing in between (frame sizes 13 14 15 16 17 18 20 bad)
