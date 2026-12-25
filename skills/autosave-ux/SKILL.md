---
name: autosave-ux
description: "Autosave — saved it wasn't wifi died mid-word, nothing saves every keystroke debounce timer starts pause resets typing 800ms silence one clean write, status pill state machine typing saving saved offline error never let it lie, offline local queue badge counts waiting reconnect drains oldest first, two tabs last-write-wins erases hour merge or warn never overwrite silence, closing unsaved browser beforeunload asks one ugly dialog beats afternoon retyped. Make sure to use this skill whenever designing autosave draft editor document notes — even if user only says 'bikin autosave kayak Google Docs'."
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
