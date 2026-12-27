---
name: reverse-engineered-stripe-checkout
description: "Opt-in Stripe Checkout preset: two-column summary+payment layout, inline brand-detected card input, express pay separation, reassuring error & submit lock. Opt-in for payment flows."
scope: style-preset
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

## Trigger Scope & Boundaries

- **Scope:** `style-preset`
- **Use for:** Opt-in Stripe Checkout preset: two-column summary+payment layout, inline brand-detected card input, express pay separation, reassuring error & submit lock. Opt-in for payment flows.
- **Not for:** non-payment forms or general dashboards
