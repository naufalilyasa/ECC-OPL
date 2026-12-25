---
name: disabled-buttons
description: "Disabled buttons don't disable explain — click grey button nothing tells why, disabled drops out tab order keyboard skips screen readers silent block unannounced, grey on grey fails contrast label fights, tooltip explain never fires pointer events dead on disabled reason unreachable by design, keep button live on click validate light up fields blocking submit focus jumps first same protection path visible, disabled and loading different states request button holds focus spinner reports aria-busy greying throws user place away. Make sure to use this skill whenever submit button disabled form validation loading busy state — even if user only says 'tombolnya abu-abu nggak bisa diklik'."
---

# Disabled Buttons

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (51).mp4`
(49.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-verified designmotionhq.com/patterns/disabled-buttons 2026-12-25: all rules match web (tab order, pointer-events dead tooltip, ~1.9:1 vs 4.5:1, validate on click focus first blocker, busy aria-busy holds focus). Frame-only: 3 clicks 0 events, two blockers region+terms, validation list 1 to fix/fixed/focus, state audit disabled vs busy vs done. IG/FB official posts not indexed. Overlaps form-validation-timing + form-field-states + loading-states-system + tooltip-design — owner curation.

## Rules

1. **tab-order.** disabled button drops out tab order; keyboard skips, screen reader silent, block unannounced.
2. **contrast.** grey-on-grey disabled label fails contrast (~1.9:1 vs 4.5:1 required).
3. **tooltip-dead.** tooltip on disabled never fires: pointer events dead, reason unreachable by design.
4. **keep-live.** keep button live, validate on click, light blocking fields, focus first blocker.
5. **busy-not-disabled.** loading is busy not disabled: hold focus, spinner, aria-busy true; greying loses user place.
