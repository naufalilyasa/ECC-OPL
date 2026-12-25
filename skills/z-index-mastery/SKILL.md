---
name: z-index-mastery
description: "CSS z-index and stacking-context rules — z-index only works on positioned elements (relative/absolute/fixed/sticky), a parent stacking context caps its children (child 9999 still loses to a sibling context at 1–2), isolation isolate contains a reusable component in one line, and debug with Chrome DevTools Layers panel instead of escalating numbers. Make sure to use this skill whenever fixing layering bugs — dropdown, modal, tooltip, sticky header, or overlay rendering behind something — or writing/reviewing z-index, position, isolation, or stacking-context CSS, even if the user only says \"the dropdown is hidden behind the modal\"."
---

# Z-Index Mastery

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (5).mp4`
(48.0s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against designmotionhq.com/patterns/z-index-mastery
— all four rules match, and the web page adds the arms-race framing
(9999 → 99999 is a symptom of an unexpected stacking context). The
official Instagram/Facebook post of this April 2026 version was not found
indexed via social/browser search on 2026-12-25; the owner's Facebook
download is the primary source.

Version notes (owner curation decisions, not merged):
- Later @designmotionhq z-index video (IG 2026-12-23,
  instagram.com/reel/DhTHWqAhwc6): modal 9999 stuck behind header 10
  because its parent context is 1; transform/opacity also create the
  trapping context; recommended escape is native `<dialog>` +
  `showModal()` (top layer), not a bigger number. This candidate does
  not include the dialog rule — decide at curation whether to add it.
- The source states rule 1 without the CSS flex/grid-item exception;
  kept faithful to the source.

This candidate follows the April 2026 version above.

## Four rules

1. **z-index needs position.** It only works on positioned elements —
   relative, absolute, fixed, or sticky. On a static element the browser
   ignores it completely.
2. **Parent caps child.** Every stacking context is its own universe: a
   child at z-index 9999 inside a context of 1 still sits below a sibling
   context of 2. Raising the child number never fixes it; fix the parent
   context.
3. **`isolation: isolate` for components.** One line creates a new
   stacking context with no position required, so a reusable component's
   internal layers never leak into the rest of the app.
4. **Debug visually, stop guessing.** Chrome DevTools' Layers panel shows
   every stacking context in three dimensions. Inspect the real stack
   instead of spraying z-index 9000/9999 everywhere.
