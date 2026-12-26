---
name: dropdown-design
description: "Dropdowns, selects & comboboxes: >=44px mobile touch target (48px ideal), ~150ms open/close, search when >10 items, virtualize >100, keyboard navigation. Not for: right-click context menus."
scope: component
---

# Dropdown Design

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (6).mp4`
(47.3s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day: official Instagram post 2026-04-24
(instagram.com/reel/DXd50_jNsAf, "Your dropdown is broken") and
designmotionhq.com/patterns/dropdown-design. The official Facebook post
of this version was not found indexed via social/browser search on
2026-12-25; the owner's Facebook download is the primary source.

Conflicts (owner curation decisions, not merged):
- Touch target: narration says "minimum 44 pixel click target", but the
  on-screen after-state and the web pattern both say 48px (before-state:
  30px, low-contrast border, no hover). This candidate records both;
  the gate threshold (44 vs 48) is for curation to decide.
- Animation: narration says "animate in under 150 milliseconds", the
  frame labels 50ms too fast / 150ms just right / 500ms too slow, and
  the web says "around 150ms", don't go slower than ~150ms or skip the
  transition. Read together: target ~150ms, not a hard under-150 cap.
- Search threshold: video "past 10 items" / frame "10+ items = search",
  web "passes ~10 items". The video's ">100 items, virtualize" rule is
  absent from the web page.
- A later @designmotionhq dropdown video exists (IG 2026-11-19,
  "The perfect dropdown", instagram.com/reel/Df6mfAgiHBz); its rule
  details were not verified in this run, so no changes are merged here.

This candidate follows the April 2026 version above.

## Five rules

1. **Make the trigger obvious.** A clear caret icon, a hover state, and
   a large click target (44px minimum per narration; 48px in the
   frame/web after-state). Users should never wonder if it is clickable.
2. **Flip on edge.** When the dropdown hits the viewport bottom it opens
   upward. Never clip the last item off the screen.
3. **Keyboard navigation is not optional.** Arrow keys move, Enter
   selects, Esc closes. Every user deserves access.
4. **Past 10 items, add search.** Filtering beats scrolling. Above 100
   items, virtualize the list.
5. **Animate around 150ms.** Fast enough to feel instant, slow enough to
   feel smooth; 50ms reads too fast, 500ms feels janky/sluggish.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Dropdowns, selects & comboboxes: >=44px mobile touch target (48px ideal), ~150ms open/close, search when >10 items, virtualize >100, keyboard navigation. Not for: right-click context menus.
- **Not for:** date pickers, color pickers, or right-click context menus

## Owner Decisions (2026-12-26)

- **Decision 7A (Owner-approved 2026-12-26):** Touch target minimum is `>=44px` on mobile (`48px` ideal; desktop `>=32–36px` per `DESIGN.md` density). Open/close animation targets `120–180ms` (`~150ms`). Enable search filter above `10` items and virtualize above `100` items.
