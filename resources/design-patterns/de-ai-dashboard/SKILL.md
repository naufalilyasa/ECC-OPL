---
name: de-ai-dashboard
description: "Opt-in anti-AI-slop polish for dashboards, landing heroes & pricing: remove gratuitous gradients, blobs, fake proof & equal CTAs. Opt-in via DESIGN.md; never auto-trigger."
scope: flow-template
---

# De-AI Dashboard

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (65).mp4`
(81.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web pattern is De-AI Landing Hero (designmotionhq.com/patterns/de-ai-landing-hero) — same five-tells framing, different surface and rules (gradient headline, purple blob, two equal buttons ~90/10, fake social proof, three feature cards); dashboard version not in 76-pattern index. IG official post not indexed (third-party listing points to an @designmotionhq reel, unverified); FB official not indexed. OVERLAP/CONFLICT: sibling vs merge with de-ai-landing-hero, border-radius-system (tighter radius smaller parts), number-formatting (tabular digits) — owner curation, do not silently pick.

## Rules

1. **flat-accent.** tell 1 gradient: purple-to-blue on header, button and chart fill — a generated UI paints gradients where it has nothing to say; one flat accent, now color means something.
2. **number-hero.** tell 2 icon tiles: pastel tiles blue/green/purple/orange, one per card — four colors for four numbers is decoration, not information; drop the tiles, the number is the hero.
3. **one-primary.** tell 3 hierarchy: four identical cards, same size, same weight, same green badge (frame 402x160 each, +12.5% on all) is a spreadsheet with padding; one primary metric big, three secondary small, the eye lands once.
4. **shadow-only-floats.** tell 4 shadows: 16px corners and a drop shadow on everything (cards, inputs, badges, chart) — when everything floats, nothing does; hairline borders, tighter radius on smaller parts (frame 16->12/8/6), shadow only on what opens above the page.
5. **numbers-with-shape.** tell 5 copy: 'Welcome back, Jordan' + wave and '+12.5% from last month' is placeholder copy, numbers with no shape; name the period (frame Revenue Aug 1 to Aug 31, 2026), tabular digits, a sparkline instead of a badge.

## Trigger Scope & Boundaries

- **Scope:** `flow-template`
- **Use for:** Opt-in anti-AI-slop polish for dashboards, landing heroes & pricing: remove gratuitous gradients, blobs, fake proof & equal CTAs. Opt-in via DESIGN.md; never auto-trigger.
- **Not for:** auto-selection on general components, data tables, or forms (opt-in via DESIGN.md)

## Owner Decisions (2026-12-26)

- **Decision 5A (Owner-approved 2026-12-26):** All `de-ai-*` guidance (dashboard, landing hero, pricing) is consolidated here with `scope: "flow-template"` (opt-in only; never auto-triggers on components). Radius and tabular-digit enforcement defer to canonical `concentric-corners` and `number-formatting`.

## Merged Pattern: de-ai-landing-hero

### De-AI Landing Hero

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (68).mp4`
(80.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: designmotionhq.com/patterns/de-ai-landing-hero agrees all five tells/fixes and adds click weight roughly 90/10 (frame 50/50, buttons 200x64 each); IG/FB official posts not indexed. Frame final: 'Start free' + 'See how it works ->', quote Sarah Chen, Head of Finance, Acme, closed August in three hours vs a week. Sibling of de-ai-dashboard (65, five dashboard tells) — merge vs separate is owner curation; overlaps reverse-engineered-linear one-color rule.

### Rules

1. **headline-outcome.** gradient adjective headline ('Supercharge your workflow with AI') sells adjectives because it has no product to name; plain text, outcome first: say what it does and for whom ('Close the month in one afternoon' / 'Bookkeeping for small teams, without the spreadsheet').
2. **one-accent-zero-blobs.** no purple gradient blob behind everything; neutral background, the only color goes on the product screenshot and one primary button — 1 accent, 0 blobs, color goes on the product.
3. **one-primary-button.** two equal buttons same size side by side (frame 200x64 each, click weight 50/50) split the click; one primary, the second becomes a text link with an arrow (web: weight roughly 90/10).
4. **real-proof.** 'Trusted by 10,000+ users' + five grey logos is a number nobody can check and logos nobody recognizes; one quote with a name, a role, and a result with a unit (frame: closed August in three hours, used to take a week).
5. **show-the-product.** three feature cards, icon in a circle, Fast/Secure/Easy one line each is on every generated page; replace the row with one product screenshot and three annotations pointing at real UI — show the product, not the adjectives.

## Merged Pattern: de-ai-pricing

### De-AI Pricing

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (72).mp4`
(75.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: De-AI Pricing ep.03 pattern NOT in designmotionhq.com/patterns index (76 patterns checked 2026-12-25); IG/FB official posts not indexed in search — video primary source. Adjacent web Von Restorff Effect agrees isolate target plan, Most Popular badge, dim alternatives, single CTA, limit emphasis one element, differentiate scale/elevation not color alone; web claims 3x conversions (illustrative, not in video). Frame examples Starter $19 Team $49 Business $129, 12 checks -> 3 diff lines, $49x12=$588, save $98/year vs -17%. Sibling de-ai-dashboard (65) + de-ai-landing-hero (68); badge overlap badge-system — merge vs separate owner curation.

### Rules

1. **one-highlight.** only one tier gets the highlight: middle/pick lifts, other two step back (frame 1 highlight 2 quiet, 1 lifts 2 step back); three equal cards is no recommendation, top tier exists as anchor to make pick feel fair.
2. **one-badge.** Most popular badge on one tier only (frame 1 badge 0 runner-up, badges 3 -> 1); badge on every card is badge on none, rest get nothing not a smaller badge — silence makes label work.
3. **list-the-diff.** list what changes between tiers, not what repeats: 'Everything in Starter, plus' + three lines (frame 12 lines -> 12+3); twelve identical checkmarks are a wall, not a comparison.
4. **one-primary-button.** one primary button on the page (frame 1 filled 2 outlined, 3 gradients -> 3 outlined labels Choose Starter/Start with Team/Talk to sales); gradient buttons on all three is the AI signature, filled on the pick outlined on the rest.
5. **saving-in-money.** annual toggle writes saving in money, not percent: $98 off beats 17% off (frame $49 x 12 = $588, Save $98/year, $ not %); nobody computes percent at checkout, monthly price stays struck through.
