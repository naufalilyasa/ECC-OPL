---
name: star-rating
description: "Star ratings & review scores: hover preview fill, half-star display vs whole-star input, numeric average + review count, full keyboard/ARIA radio semantics. Not for: favorite bookmarks."
scope: component
---

# Star Rating

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (23).mp4`
(46.2s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/star-rating — core rules match. The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): narration says "render the
real fraction with a clipped half star" while the web specifies exact
fractional clipping (4.4 = four full + fifth clipped to 44%) — half-star
granularity vs exact fraction is unresolved. Web additionally prescribes
fractional fill for input precision (half-star land) and a distribution
breakdown beside the ring (frame shows 5★ 60% / 4★ 25% / 3★ 9% / 2★ 4% /
1★ 2% next to a 4.5/5 ring, narration does not state it). Web's stagger
Do says "when a rating commits"; video presents the 30ms stagger as the
fill behavior generally. Frame-only: preview layer example snaps back to
committed 3 on leave; "reacts on click" vs "previews on hover" contrast
cards. Overlaps animation-timing (30ms stagger far below entrance
200–300ms) as a micro-stagger exception — owner curation decision.

## Rules

1. **Hover previews before click.** Stars fill ahead of the cursor so
   the user sees the value they're about to commit; reacting only
   after the click hides the target.
2. **Preview ≠ committed.** Two separate layers: preview follows the
   cursor, committed is the saved value. Pointer leaves without
   clicking → snap back to committed. Mixing layers makes the value
   flicker on every hover.
3. **Never round averages up.** 4.4 is not five full stars. Render the
   real fraction with a clipped star (web: fifth clipped to 44%).
4. **30ms stagger, left to right.** Fill stars sequentially ~30ms
   apart; popping all five at once feels flat and dead.
5. **Stars to rate, ring to summarize.** Pair the discrete star input
   with one continuous summary ring (frame: 4.5/5); the arc reads
   faster than any number.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Star ratings & review scores: hover preview fill, half-star display vs whole-star input, numeric average + review count, full keyboard/ARIA radio semantics. Not for: favorite bookmarks.
- **Not for:** single-toggle favorite/bookmark stars or KPI cards
