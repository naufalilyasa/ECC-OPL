---
name: tabs-system
description: "Tabs & segmented views: 2-6 concise sibling labels, clear active indicator, roving tabindex + arrow keys, preserve scroll/state when switching. Not for: primary app navigation or accordions."
scope: component
---

# Tabs System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (17).mp4`
(51.1s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/tabs-system — all rules match the web page
(sliding spring indicator slow-in/fast-out, overflow scroll + edge fades
+ chevrons, arrows/Home/End/Tab, focus≠active color, fade-pause-80ms-fade
+ matched heights, mobile segmented <5 / bottom sheet >5). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Frame-only numbers not on web: spring damping 22 / stiffness 200,
content fade 180ms, touch targets ≥44px thumb-zone-first. Notes for
owner curation: exactly 5 tabs is unspecified (under 5 vs over 5 gap);
narration/web say "slow in, fast out" while frame labels the curve
"EASE OUT" (terminology tension); 180ms fade sits between
dropdown-design ~150ms and animation-timing entrance 200–300ms;
overlaps navigation-patterns (mobile tabs) — precedence is an owner
curation decision.

## Rules

1. **The underline slides.** Indicator never teleports/hard-cuts; spring
   (frame: damping 22, stiffness 200) matched to content fade (frame:
   180ms), slow in, fast out.
2. **8 tabs, 1 screen.** Overflow never wraps to a second line: scroll
   horizontal, edge fades show what's coming, chevron buttons on
   desktop.
3. **Arrows. Home. End. Tab.** Arrows move between tabs, Home first,
   End last, Tab moves to the next focusable group. Focus ring and
   active state never share a color.
4. **Mobile is different.** Segmented control under 5 tabs, bottom sheet
   over 5, never just scale down the desktop version (frame: touch
   targets ≥44px, thumb zone first).
5. **Content needs to breathe.** Never hard-cut: fade out, pause 80ms,
   fade in; match panel heights to avoid layout shift — brain reads it
   as one motion.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Tabs & segmented views: 2-6 concise sibling labels, clear active indicator, roving tabindex + arrow keys, preserve scroll/state when switching. Not for: primary app navigation or accordions.
- **Not for:** primary app sidebar navigation, accordions, or steppers
