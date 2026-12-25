---
name: submit-idempotency
description: "One tap one charge submit idempotency — moment tapped button disables itself instantly slow network shouldn't let you buy second time one intent one request, swap label spinner inside same button width locked nothing around jumps layout shift reads broken 0px, disabling UI not enough guard handler directly inFlight return hand server real idempotency key Idempotency-Key dedup same charge, success morph spinner check full beat before move user along error snap back say why right there button, re-enable only after real request resolves onSettled not timer not guess setTimeout 2000. Make sure to use this skill whenever pay checkout submit order booking double click double submit — even if user only says 'klik bayar dua kali ketagih dua kali'."
---

# Submit Idempotency

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (57).mp4`
(45.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pattern NOT in designmotionhq.com/patterns index (76 patterns) at check (Behind the Button is adjacent, not this); IG/FB official posts not indexed. Video is primary source. Frame examples: Nordic Chair $49.00, network 3.4s, 2nd/3rd tap ignored, if(inFlight) return, Idempotency-Key a3f81c…, setTimeout(enable,2000) timer 2.0s vs request 1.3s, onSettled(()=>enable()) — example values. Overlaps behind-the-button + loading-states-system + disabled-buttons + optimistic-ui — owner curation.

## Rules

1. **disable-first-tap.** disable button instantly on first tap; slow network must not let user buy second time — one intent, one request, extra taps ignored.
2. **spinner-width-locked.** swap label for spinner inside same button with width locked so nothing jumps; layout shift reads as broken (frame 0px, nothing moved).
3. **guard-plus-key.** disabling UI is not enough: guard handler in code (frame if(inFlight) return) and hand server a real Idempotency-Key so duplicate returns same charge.
4. **resolve-check-or-error.** on success morph spinner into check for a full beat before moving user along; on error snap back and say why right there on the button.
5. **reenable-on-response.** re-enable only after real request resolves (frame onSettled), not on a timer (frame setTimeout 2000) and not on a guess.
