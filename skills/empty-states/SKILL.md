---
name: empty-states
description: "Empty state rules — small illustration over void, human brand-voice copy, one mandatory primary CTA, four kinds of empty (first run, no results, error, filtered-out) each designed separately, and empty as onboarding with a ghost preview. Make sure to use this skill whenever building or reviewing any screen, list, table, inbox, search, or dashboard that can have zero items, no results, an error, or active filters, even if the user only says \"what if there's no data yet\" without mentioning empty states."
---

# Empty States

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (2).mp4`
(39.5s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day: official @designmotionhq Instagram post of
the same video (2026-04-16, instagram.com/reel/DXMgbFOsjFu) and
designmotionhq.com/patterns/empty-states — all five rules match. The
official Facebook post was not found indexed via social/browser search on
2026-12-25; the owner's Facebook download is the primary source.

Version conflict (owner curation decision, not merged): a later
@designmotionhq empty-state video (IG 2026-11-23) uses four rules and a
different taxonomy (first use / no results / all done; no error or
filtered-out kind, adds "say what goes here" and labeled example preview).
This candidate follows the April 2026 version above.

## Five rules

1. **Illustration over void.** A blank screen tells users nothing and reads
   as broken. One small illustration or icon signals the empty state is
   intentional.
2. **Tone is brand voice.** Copy sounds human, like a product, not a log
   file. Corporate error copy ("ERROR 404 — result set empty") is the
   anti-pattern; a warm line in brand voice replaces it.
3. **Primary CTA is mandatory.** Every empty state needs one primary
   action — the next step users would take if they knew what to do
   (e.g. "+ New project"), never a passive "try refreshing".
4. **Context is design: four kinds of empty.** First run, no results,
   error, and filtered-out are different states. Design each one with its
   own copy and CTA (video examples: first run → start tutorial / create,
   no results → clear search, error → retry, filtered → reset filters).
   One generic screen for all four is a bug.
5. **Empty is onboarding.** The empty state is the best onboarding moment:
   use it to teach what the feature does before users touch it, e.g. a
   ghost preview of what a real item will look like.

## Notes

- Complements `data-table-ux`, which requires verifying the no-rows state;
  this skill defines how that state is designed. No rule conflict found
  2026-12-25.
- The CTA must resolve the cause of emptiness (create, clear, retry,
  reset), not merely reload the same empty screen.
