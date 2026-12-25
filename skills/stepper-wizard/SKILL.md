---
name: stepper-wizard
description: "Stepper wizard / multi-step form system — twelve fields one wall becomes four steps one path; chunk long forms (three fields read effortlessly, twelve in a row trigger scroll fatigue), group by context not count (Personal, Shipping, Payment, Review; each step earns its own screen, random splits feel arbitrary), always show progress with exactly one indicator (linear bar, numbered dots, or step labels — pick one), validate inside the step not at the end (block Next while invalid, inline red beats final-screen rejection), persist state on every step change so Back and Refresh never lose data. Make sure to use this skill whenever building or reviewing multi-step forms, checkout, signup/onboarding wizard, stepper, or long form — even if the user only says \"formnya kepanjangan\" or \"checkout bertahap\"."
---

# Stepper Wizard

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (18).mp4`
(52.2s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/stepper-wizard — all five rules match the web
page (chunking 3 vs 12 fields, group by context, one progress indicator,
validate inside step + block Next + inline errors, persist state for
Back/Refresh). The official Instagram/Facebook posts of this version were
not found indexed via browser search on 2026-12-25; the owner's Facebook
download is the primary source.

Frame-only details: chunked example 4 steps × 3 fields, cognitive-load
bars (illustrative creator numbers, unverified), progress example
Step 3/4, state example `localStorage wizardState {step, fields}`.
Notes for owner curation: overlaps form-field-states (inline error
state), error-states (inline vs final), zeigarnik-effect (progress /
end-is-close motivation), and a future Form Validation Timing pattern;
precedence is an owner curation decision. No field-count threshold for
when to split is specified beyond the 3-effortless / 12-fatigue example.

## Rules

1. **Chunk, don't wall.** Three fields read effortlessly; twelve in a
   row trigger scroll fatigue. Split long forms into small groups —
   chunking lowers cognitive load before it kills completion.
2. **Progress, one indicator.** Always show where the user is: linear
   bar, numbered dots, or step labels — pick one. Users need to feel
   the end is close.
3. **Boundaries by context, not count.** Group by meaning (Personal,
   Shipping, Payment, Review); each step earns its own screen. Random
   splits by arbitrary count feel arbitrary and slow.
4. **Validate inside the step.** A wrong email on step one must not
   surface on step four. Block Next while invalid; inline red beats
   final-screen rejection.
5. **Persist state every step change.** Back preserves data; Refresh
   too (frame: `localStorage wizardState {step, fields}`). Lose the
   form once, lose the user forever.
