---
name: autosave-ux
description: "Debounced autosave & draft indicators: quiet Saving/Saved/Offline status badge, never steal focus or pop toasts per keystroke, preserve unsaved local draft on failure. Not for: explicit Submit forms."
scope: component
---

# Autosave UX

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (45).mp4`
(49.4s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-verified designmotionhq.com/patterns/autosave-ux 2026-12-25: all five rules match (web: roughly/around 800ms). Frame-only: debounce window 750/800ms writes:0, queue example 3 pending synced 1/4, beforeunload code, 2 unsaved changes. IG/FB official posts not indexed 2026-12-25. Overlaps optimistic-ui + inline-editing — owner curation.

## Rules

1. **debounce.** never every keystroke; timer resets typing, 800ms silence then one clean write.
2. **status-pill.** pill state machine typing saving saved offline error; never let it lie.
3. **offline-queue.** offline edits local queue badge counts waiting; reconnect drain oldest first.
4. **conflict.** two tabs merge or warn; never last-write-wins overwrite in silence.
5. **exit-guard.** closing unsaved: beforeunload browser asks first.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Debounced autosave & draft indicators: quiet Saving/Saved/Offline status badge, never steal focus or pop toasts per keystroke, preserve unsaved local draft on failure. Not for: explicit Submit forms.
- **Not for:** explicit checkout/payment submit forms or toast systems
