---
name: animation-timing
description: "UI animation timing numbers — entrances 200-300ms (page transitions, modals, panels; 50ms feels broken, 700ms feels heavy), exits 150-200ms always faster than entrances (in 250 / out 150; same speed = sluggish), feedback under 100ms (button press, hover, toggle; slower feels laggy), attention 500-800ms with bounce/shake (errors, notifications, wiggle), list stagger 50ms per item (not 30, not 100). Make sure to use this skill whenever choosing, building, fixing, or reviewing animation durations, transitions, modal/panel motion, micro-interactions, hover/press feedback, notification motion, or staggered lists — even if the user only says \"it feels laggy\", \"too slow\", or \"make it snappier\"."
---

# Animation Timing

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (11).mp4`
(53.2s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/animation-timing — all five numbers match
the web page (entrance 200–300ms, exit ~150ms paired with 250ms
entrance, feedback under 100ms, attention 500–800ms bounce, stagger
~50ms). The official Instagram/Facebook posts of this version were not
found indexed via browser search on 2026-12-25; the owner's Facebook
download is the primary source.

Web adds, not in the video narration: cubic ease-out for entrances,
exits roughly 40% faster than their entrance, match easing to intent
and reserve springs/bounce for genuine attention moments. Frame nuance:
feedback 100ms is labeled "OK" and 50ms "instant" on screen, while
narration/web say stay under 100ms — treat 100ms as the ceiling, not
the target.

Conflicts for owner curation: the video labels feedback <100ms "the
Doherty threshold", but loading-states-system uses Doherty 200/400ms
and the web library has a separate Doherty Threshold pattern (cross
400ms) — same name, different numbers. Entrance 200–300ms vs
dropdown-design ~150ms opening: specific-component rule vs general
entrance rule, precedence undecided.

## Five numbers

1. **Entrance 200–300ms** — page transitions, modals, panels.
   Faster feels broken (50ms), slower feels heavy (700ms); 250ms is
   the demonstrated sweet spot.
2. **Exit 150–200ms, faster than entrance.** The user already
   decided; don't make them wait. In 250 / out 150 is correct;
   same speed in/out = sluggish exit.
3. **Feedback under 100ms** — button press, hover, toggle.
   Anything slower feels laggy, not responsive (200ms = laggy).
4. **Attention 500–800ms with bounce** — errors, notifications,
   the wiggle; bouncy + shake is eye-catching, smooth fade is
   boring. Slow enough to notice, fast enough to not annoy.
5. **Stagger 50ms per item** — not 30 (blurs into one), not 100
   (list crawls). The sweet spot where motion guides the eye.
