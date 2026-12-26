---
name: destructive-actions
description: "Destructive actions & undo: soft-delete -> optimistic + 5-8s Undo; hard-delete -> confirm dialog, verb-labeled danger CTA (\"Delete project\"), safe focus. Not for: share dialogs."
scope: component
---

# Destructive Actions

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (41).mp4`
(54.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/destructive-actions (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all six rules (300ms, verb labels, placement, red budget, danger zone, 14-day cooldown example). Frame-only examples: red elements count 3, cooldown shown 6 days remaining of 14, delete dialog names Q3 Campaign + 84 assets. Overlaps undo-ux/swipe-actions (instant+undo 5s vs hold/cooldown friction) + context-menu delete placement — owner curation which friction per irreversibility.

## Rules

1. **hold-confirm.** hold-to-confirm ring ~300ms replaces dialog; release early action never fires.
2. **verb-labels.** name action on button Delete project/Keep project; never generic Are you sure Yes/No.
3. **placement.** destructive never in primary/confirm spot; move off happy path against muscle memory.
4. **red-budget.** red spent on destruction only; red logout/badges make delete look routine.
5. **danger-zone.** deletion buried bordered labeled danger zone, last position on page.
6. **cooldown.** irreversible deletion scheduled with cooldown e.g. 14 days to cancel.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Destructive actions & undo: soft-delete -> optimistic + 5-8s Undo; hard-delete -> confirm dialog, verb-labeled danger CTA ("Delete project"), safe focus. Not for: share dialogs.
- **Not for:** share/invite dialogs, non-destructive edit modals, or general buttons

## Owner Decisions (2026-12-26)

- **Decision 9A (Owner-approved 2026-12-26, destructive vs undo):** Soft-delete / reversible actions use immediate execution + `5–8s` Undo toast (`undo-ux` merged here). Hard-delete / financial / irreversible actions require explicit confirmation modal and server truth before removing.

## Merged Pattern: undo-ux

### Undo Ux

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (38).mp4`
(50.9s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/undo-ux (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all rules, adds visible countdown timer on undo toast. Frame-only: confirm 3 clicks every time vs undo 1 click regret optional, punish/protect 1%, friction scale undo<confirm<type-to-confirm, delayed-send frame shows 8s remaining of 10s. Overlaps toast-notifications (undo 5-8s) + drag-and-drop + swipe-actions — owner curation.

### Rules

1. **undo-beats-confirm.** reversible action executes instantly + undo window, no are-you-sure.
2. **soft-delete.** soft delete deleted flag, 30 days trash then purge; deletion state not event.
3. **friction.** friction only irreversible: type-to-confirm name, match friction to cost.
4. **stack.** undo stack Cmd+Z walks back every step in order.
5. **delayed-send.** delayed send hold 10 seconds catch typo wrong recipient.
