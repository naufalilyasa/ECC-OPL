---
name: button-anatomy
description: "Buttons & CTAs: visual hierarchy (1 primary), padding/icon alignment, explain disabled state (never silent grey-out), loading & in-flight feedback. Not for: toggle switches or tabs."
scope: component
---

# Button Anatomy Six Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (101).mp4`
(55.4s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola button anatomy belum ada di indeks web designmotionhq.com/patterns (76 pattern, crawled 2026-12-25; terdekat Behind the Button + Disabled Buttons), posting IG/FB resmi versi ini tidak terindeks saat cek. Frame: lapisan Focus ring keyboard / Label the action / Border the edge / Fill the color / Shadow depth; contoh salah dua tombol sama-sama primary Create workspace + Cancel sebelum ghost; loading same width Requests sent: 1; disabled frame buram Create workspace. Konflik target 44px vs dropdown-design (6) 48px; tumpang tindih disabled-buttons (51) + focus-states (37) + behind-the-button (47) + submit-idempotency (57) + microcopy (35) — keputusan kurasi owner.

## Rules

1. **parts-five-layers.** a button has five parts: shadow (depth), fill (the color), border (the edge), label (the action), and focus ring (keyboard).
2. **tap-target-44.** the tap target is at least 44px tall, even if the button looks smaller.
3. **label-says-action.** the label says the action: Create workspace, not Submit.
4. **one-primary-per-screen.** one primary button per screen; Cancel goes ghost so the eye knows where to land.
5. **loading-keeps-width.** while it loads keep the width, swap the label for a spinner, and ignore the second click (frame: same width, Requests sent: 1).
6. **focus-ring-visible.** the focus ring stays visible for keyboard users; never ship outline: none (frame: Focus always visible).
7. **disabled-says-why.** a disabled button says why, e.g. Name your workspace first.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Buttons & CTAs: visual hierarchy (1 primary), padding/icon alignment, explain disabled state (never silent grey-out), loading & in-flight feedback. Not for: toggle switches or tabs.
- **Not for:** toggle switches, radio buttons, tabs, or dropdown triggers

## Owner Decisions (2026-12-26)

- **Decision 2A (Owner-approved 2026-12-26):** Never silently grey-out disabled primary buttons without explanation; either show why disabled nearby or keep enabled to reveal inline validation errors on click.

## Merged Pattern: disabled-buttons

### Disabled Buttons

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (51).mp4`
(49.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-verified designmotionhq.com/patterns/disabled-buttons 2026-12-25: all rules match web (tab order, pointer-events dead tooltip, ~1.9:1 vs 4.5:1, validate on click focus first blocker, busy aria-busy holds focus). Frame-only: 3 clicks 0 events, two blockers region+terms, validation list 1 to fix/fixed/focus, state audit disabled vs busy vs done. IG/FB official posts not indexed. Overlaps form-validation-timing + form-field-states + loading-states-system + tooltip-design — owner curation.

### Rules

1. **tab-order.** disabled button drops out tab order; keyboard skips, screen reader silent, block unannounced.
2. **contrast.** grey-on-grey disabled label fails contrast (~1.9:1 vs 4.5:1 required).
3. **tooltip-dead.** tooltip on disabled never fires: pointer events dead, reason unreachable by design.
4. **keep-live.** keep button live, validate on click, light blocking fields, focus first blocker.
5. **busy-not-disabled.** loading is busy not disabled: hold focus, spinner, aria-busy true; greying loses user place.

## Merged Pattern: behind-the-button

### Behind the Button

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (47).mp4`
(62.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-verified designmotionhq.com/patterns/behind-the-button 2026-12-25: rules match; web compresses six steps into five insights (request/token step folded in). Frame-only: 0 network calls, POST /api/orders total $89.00, forged total 0.01, schema+types/token verified/total re-computed, order #4127, inventory 4->3. IG/FB official posts not indexed 2026-12-25. Overlaps optimistic-ui (money waits vs delete truth) + form-validation-timing — owner curation.

### Rules

1. **client-validate.** browser validates first, 0 network; instant feedback frontend job, speed not safety.
2. **request.** one JSON payload + headers + auth token leaves.
3. **server-trust.** backend revalidates stricter, never trust client; recompute total from catalog.
4. **business-logic.** stock check, price check, payment charge server-side.
5. **transaction.** one transaction wraps order items inventory payment; all commit or none.
6. **server-truth-optimistic.** repaint server truth order ID; optimistic cheap like/rename only, money earns spinner.
