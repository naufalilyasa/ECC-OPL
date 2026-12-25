---
name: drag-and-drop
description: "Drag and drop board interaction — the board does the thinking, moving a card is moving state; pickup needs three signals at once (video: cursor changes, card lifts, background fades) so the grab reads instantly, drop zones speak first before release (insertion line between items, filled highlight for a whole column — no preview equals blind drop), snap matches structure and free matches canvas (Kanban snaps to columns, Figma drops anywhere; pick wrong and users fight your UI), bad drop gets a toast with five seconds to undo. Make sure to use this skill whenever building or reviewing drag-and-drop, kanban/board card moving, reorder lists, or canvas dragging — even if the user only says \"drag-nya terasa stuck\" or \"kartu board susah dipindah\"."
---

# Drag and Drop

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (22).mp4`
(41.6s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/drag-and-drop. The official Instagram/Facebook
posts of this version were not found indexed via browser search on
2026-12-25; the owner's Facebook download is the primary source.

Conflict video vs web (owner curation decision): the "three signals"
differ. Video/frame: cursor changes + card lifts + background fades.
Web: slight scale-up + deeper shadow + small tilt. Both claim three
cues at once; neither set is a subset of the other (lift overlaps
scale/shadow only loosely). Web additionally specifies exposing valid
target slots as dashed outlines while dragging on a snapping surface —
the video frame shows a dashed column-fill outline but narration does
not state the rule. Overlaps toast-notifications / notification-system
(undo toast 5s here vs undo 5–8s in the Dec toast version) and the
separate Undo UX pattern on the web library — precedence is an owner
curation decision.

## Rules

1. **Three pickup signals at once.** Cursor changes, card lifts,
   background fades — together they say "I'm holding this". No signal
   feels stuck. (Web's three cues differ — see conflict note.)
2. **Drop zones speak first.** Reveal where the item lands before
   release, never after. No preview equals blind drop.
3. **Match the cue to the scope.** Between items → insertion line;
   whole column → fill highlight (frame: "Between items → line •
   Whole column → fill").
4. **Snap matches structure, free matches canvas.** Kanban snaps to
   columns; Figma drops anywhere. Snap for structured lists, free for
   canvas — pick the wrong one and users fight your UI.
5. **Five seconds to undo a bad drop.** Toast on drop ("Moved to Done
   — Tap Undo to send it back", frame) with a 5-second undo window;
   a wrong move costs one click, not a redo.
