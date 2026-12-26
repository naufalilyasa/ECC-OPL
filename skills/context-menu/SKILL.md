---
name: context-menu
description: "Right-click & overflow context menus: grouped actions, destructive last with divider, right-aligned shortcuts, viewport flip. Not for: React Context providers or selects."
scope: component
---

# Context Menu

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (40).mp4`
(52.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/context-menu (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all five rules. Frame-only: long press 500ms, example 3 groups by intent +1 destructive, safe triangle vertex=cursor tip base=submenu edge. Overlaps dropdown-design + destructive-actions (delete red bottom) — owner curation.

## Rules

1. **measure-flip.** measure before open: no room below flips up, no room right mirrors left, anchored cursor inside viewport.
2. **group-intent.** group by intent with dividers; delete alone at bottom in red.
3. **safe-triangle.** invisible safe triangle cursor tip to submenu edge; inside path menu holds (hover intent).
4. **keyboard.** arrows walk list, letters type-ahead jump, Escape closes one level only.
5. **mobile-trigger.** mobile long press 500ms opens same actions as bottom sheet; one system two triggers.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Right-click & overflow context menus: grouped actions, destructive last with divider, right-aligned shortcuts, viewport flip. Not for: React Context providers or selects.
- **Not for:** React *Context providers, form select inputs, or primary navigation
