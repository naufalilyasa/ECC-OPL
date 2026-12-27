---
name: empty-states
description: "Empty states & first-run onboarding: distinguish no-data vs no-search-results vs cleared-inbox, clear headline + 1 primary CTA, progressive checklist & starter templates. Not for: error states."
scope: component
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

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Empty states & first-run onboarding: distinguish no-data vs no-search-results vs cleared-inbox, clear headline + 1 primary CTA, progressive checklist & starter templates. Not for: error states.
- **Not for:** error/failure states or loading skeletons

## Merged Pattern: first-run-onboarding

### First-Run Onboarding

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (92).mp4`
(54.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola onboarding belum ada di indeks web designmotionhq.com/patterns (76 pattern, crawled 2026-12-25), posting IG/FB resmi tidak terindeks saat cek; video sumber primer. Frame: Pennywise first run, 5 pieces, Get started 3 steps about 2 min, Create account ticked, empty Budgets one button Create your first budget, 1 tip near thumb zone, skip+resume progress kept. Inkonsistensi frame: piece 2 menampilkan 0/3 padahal Create account tercentang, frame akhir 1/3 — keputusan kurasi owner. Tumpang tindih empty-states + zeigarnik-effect + permission-prompt-system (ask after action) + tooltip-design — keputusan kurasi owner.

### Rules

1. **one-question-before-value.** ask one question on first run then open the app; every extra question (frame role question before a budget) costs activation, user quits before seeing value.
2. **checklist-one-already-done.** home opens on a checklist of 3 tasks with 1 already ticked (frame 1/3, 3 steps about 2 min); already started, so user taps next task instead of closing.
3. **empty-state-one-button.** empty home shows one button instead of a blank list (frame Create your first budget); tap it and the first item fills the space.
4. **one-coach-mark-near-thumb.** one coach mark near the thumb on the button needed next; past three tooltips people stop reading and tap through (frame 5 tips 0 read).
5. **skip-same-corner-resume.** Skip stays in the same corner on every step so user can leave anytime; on return the checklist remembers where they stopped, progress kept.
