---
name: error-states
description: "Error state design rules — type the error first (validation inline+specific, network non-blocking/transient, server full-surface/blocking, permission gated/requires action; never a 500 modal for a typo), every error needs a way out (retry/refresh/contact, never a dead-end OK), severity drives surface (inline recoverable, toast transient, modal only when nothing else works), write copy for humans (\"Lost connection, reconnecting in 5 seconds\" not \"An error occurred\"), prevent with live inline validation (checklist progress, disable submit until valid). Make sure to use this skill whenever designing, building, fixing, or reviewing error handling, error messages, validation errors, network/server/permission failures, retry flows, or recovery UX — even if the user only says \"the error looks bad\" or \"users get stuck\"."
---

# Error States

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (10).mp4`
(52.9s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/error-states — all five rules match the web
page (type→surface, severity→surface, every error needs an exit, human
copy, live validation prevention). The official Instagram/Facebook posts
of this version were not found indexed via browser search on 2026-12-25;
the owner's Facebook download is the primary source.

Web adds, not in the video narration: lost connection may read as banner
or toast; exit may include expandable technical details; live validation
turns criteria green as each rule passes. The narration's "kills 80% of
errors" figure is not on the web page (which says "most") — treat 80% as
an unverified creator claim, not a measured threshold.

Overlap for owner curation: toast-as-transient-surface vs
toast-notifications (Dec version: blocking errors never toast — consistent
here, modal instead); live validation + disable-submit vs
form-field-states and the later Form Validation Timing pattern (not yet
distilled) — timing of when errors fire may differ.

## Five rules

1. **Match the type to the surface.** Four errors, four patterns:
   validation = inline, specific, under the field; network =
   non-blocking, transient; server = full surface, blocking;
   permission = gated, requires action (e.g. sign in). Never show a
   500 modal for a typo.
2. **Always offer a way out.** Retry, refresh, contact us. A dead end
   (only an OK button) is the worst experience you can ship.
3. **Severity drives surface.** Inline for recoverable, toast for
   transient, modal only when nothing else works (true blockers).
   Most apps overuse modals.
4. **Write copy for humans.** Replace "An error occurred" / raw codes
   with what broke and what happens next: "Lost connection,
   reconnecting in 5 seconds." Humans read humans, not machines.
5. **Prevent with live validation.** Validate inline as the user
   types, show progress (criteria checklist), disable submit until
   valid, catch problems early — before submit, not after.
