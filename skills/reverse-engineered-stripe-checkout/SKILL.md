---
name: reverse-engineered-stripe-checkout
description: "Stripe checkout feels safe from five decisions, order summary stays sticky beside the form and total on the pay button matches it exactly, card brand recognized on digit one inside the field before any judgment, errors wait on blur never red on keystroke, Apple Pay and Google Pay sit above every card field fastest way is default one tap no typing six fields skipped, one column form labels above fields eyes go straight down one line not seven jumps. Make sure to use this skill whenever designing or reviewing a checkout, payment form, card field, wallet pay — even if user only says 'checkoutnya gimana biar aman'."
---

# Reverse-Engineered Stripe Checkout

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (80).mp4`
(52.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola Stripe Checkout belum ditemukan di indeks web designmotionhq.com/patterns (search site: 2026-12-25 no results), posting IG/FB resmi versi ini tidak terindeks saat cek; video sumber primer. Frame: contoh Fernwood Supply $148.00, position sticky, button amount = order total, starts 4 Visa / 5 Mastercard / 3 Amex, brand 1st digit validation later, on input vs on blur, wallets 1 tap vs 6 fields, eye jumps 7 vs eye path 1 line. Tumpang tindih input-masking (brand) + form-validation-timing (blur) + form-field-states — keputusan kurasi owner.

## Rules

1. **summary-sticky-total-matches-button.** order summary stays beside/sticky next to form, total stays in view; total on pay button matches summary exactly (frame $148.00 = $148.00, position: sticky) so nothing changes at the end.
2. **brand-on-digit-one.** card brand recognized on digit one, logo appears inside field (starts 4 Visa, 5 Mastercard, 3 Amex); recognized first, judged later — form recognizes card before it says something is wrong.
3. **errors-on-blur-not-keystroke.** no red while typing: validate on blur when she leaves field, never on input/keystroke; only then flag missing digits (frame: event input, no error shown).
4. **wallets-first.** Apple Pay and Google Pay sit above every card field; fastest way to pay is default, 1 tap no typing vs 6 fields before she can pay; or pay with card below.
5. **one-column-labels-above.** form runs in one column, every label above its field stays visible while typing; eyes go straight down, eye path 1 line vs 7 jumps zigzag.
