---
name: toggle-anatomy
description: "Toggle switch anatomy — two toggles, one snaps, one morphs; proportions rail width = 2x knob diameter and padding = knob radius so the knob feels anchored/centered in both states, don't snap morph 4 properties at once (rail color neutral to teal, knob slide translateX, knob shadow soft to glow, label crossfade OFF to ON) all in 250ms ease-out, real switches work without a mouse (Space toggles, visible focus ring, aria-checked announces state — skip these and it's a fake button), async toggles flip first with spinner in the knob and roll back if the server says no so the user never waits for the network. Make sure to use this skill whenever building or reviewing a toggle, switch, on/off setting control — even if the user only says \"toggle-nya kaku\" or \"switch setting\"."
---

# Toggle Anatomy

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (21).mp4`
(41.3s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/toggle-anatomy — all rules match the web
page (rail 2x knob, pad by knob radius, morph ~250ms ease-out, four
properties at once, Space/focus ring/aria-checked, optimistic flip +
spinner in knob + rollback). The official Instagram/Facebook posts of
this version were not found indexed via browser search on 2026-12-25;
the owner's Facebook download is the primary source.

Conflict inside the source (owner curation decision): the anatomy frame
labels rail width 600px, knob 260px, padding 20px — those numbers do
NOT satisfy the stated ratios (2x knob would be 520px; knob radius
would be 130px, not 20px). The web page repeats the ratios without the
numbers. Frame-only details: rail color neutral→teal, knob shadow
soft→glow, label OFF→ON, async example POST /api/settings
{notifications: true} → 500 → rollback + "Couldn't save — try again"
toast; web additionally specifies a shake on rollback, not seen in the
sampled frames. Notes for owner curation: overlaps animation-timing
(250ms inside entrance 200–300ms) and loading-states-system
(optimistic UI); precedence is an owner curation decision.

## Rules

1. **Proportions anchor the knob.** Rail width = 2x knob diameter;
   padding = knob radius. These ratios make the knob feel anchored
   and centered in both states. (Frame numbers 600/260/20px contradict
   the ratios — see conflict note above.)
2. **Morph, don't snap.** Animate the flip over 250ms ease-out instead
   of jumping instantly between on and off.
3. **Four properties at once.** Rail color (neutral→teal), knob slide
   (translateX), knob shadow (soft→glow), and label crossfade
   (OFF→ON) — all together, not in sequence.
4. **Real switches work without a mouse.** Space toggles, visible
   focus ring, aria-checked announces the state change. Skip these
   and it's a fake button.
5. **Flip first, roll back on failure.** Optimistic flip, spinner in
   the knob while pending; server says no, roll back (frame:
   "Couldn't save — try again"; web adds shake + error toast). The
   user never waits for the network.
