---
name: selection-controls
description: "Checkboxes, radios & toggle switches (audio-only provenance): right control per cardinality, instant toggle without spinner (opacity 0.6 >300ms), >=44px mobile hit target. Not for: dropdown selects."
scope: component
---

# Selection Controls

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (79).m4a`
(86.5s, audio saja narasi Jerman, TANPA frame, designmotionhq) via faster-whisper transcript.

Notes / conflicts (owner curation decision): Audio saja TANPA frame: aturan visual-only tidak terverifikasi. Cross-check 2026-12-25: pola selection controls belum ditemukan di indeks web designmotionhq.com/patterns saat cek, posting IG/FB resmi tidak terindeks; video/audio sumber primer. Konflik internal batas radio: up to five all visible vs from five jadi dropdown — tepat 5 ambigu; segmented 2-4 tumpang tindih radio. Target row >=44px vs dropdown-design 48px. Tumpang tindih toggle-anatomy + settings-system + bulk-actions (indeterminate) + filter-chips — keputusan kurasi owner.

## Rules

1. **switch-instant-no-save.** switch acts moment you flip it; never a save button behind it.
2. **checkbox-waits-for-save.** checkbox waits, means nothing until user presses save; mixing switch+checkbox in one form nobody knows which settings are live.
3. **radio-up-to-five-visible.** radio chooses one from few: up to five, all visible, no click to reveal; from five list pushes rest of settings off screen, then dropdown (exactly five ambiguous in source).
4. **segmented-two-to-four.** 2-4 exclusive options that must stay in view = segmented control (daily/weekly/monthly side by side); one tap switches view, every option one finger tap away.
5. **parent-checkbox-three-states.** parent checkbox has three states not two: all children on = checked, none = empty, mix = dash; click dash turns every child on; most apps skip dash and show parent empty (wrong).
6. **label-row-target-44.** label is part of control: tap text toggles box, whole row is target at least 44px high; 16px box alone missed by every thumb.
7. **act-now-or-on-save.** five controls, one question: does it act immediately or only on save.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Checkboxes, radios & toggle switches (audio-only provenance): right control per cardinality, instant toggle without spinner (opacity 0.6 >300ms), >=44px mobile hit target. Not for: dropdown selects.
- **Not for:** dropdown selects, filter chips, or tabs

## Provenance Notice (Audio-Only)

> Primary source is audio-only without frame verification. Visual-only rules are tagged `unverifiedVisual: true` and must not be promoted to hard `block` gates without frame/fixture verification.

## Owner Decisions (2026-12-26)

- **Decision 7A & 9A (Owner-approved 2026-12-26):** Mobile hit target `>=44px` (`48px` ideal). Toggles update immediately without embedded knob spinners; show subtle pending opacity (`0.6`) only if async commit takes `>300ms`.

## Merged Pattern: toggle-anatomy

### Toggle Anatomy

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

### Rules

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
