---
name: permission-prompt-system
description: "Browser/OS permission prompts (notifications, camera, location): prime in-context after user intent (never cold load), explain benefit, handle denied state. Not for: delete modals."
scope: component
---

# Permission Prompt System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (90).mp4`
(54.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola permission belum ada di indeks web designmotionhq.com/patterns (76 pattern crawled 2026-12-25), posting IG/FB resmi tidak terindeks saat cek; video sumber primer. Frame: denied forever, ask here sesudah reminder 8:00 PM tersimpan, system prompt still available, says the gain vs says nothing, 1 tap to Settings, 3 denied at launch. Tumpang tindih notification-system + microcopy + settings-system — keputusan kurasi owner.

## Rules

1. **ask-after-action-not-launch.** never ask on first launch (no reason to allow yet, frame denied forever); ask right after the action that needs it, e.g. first reminder set.
2. **own-card-before-system-dialog.** show your own card first because a no there costs nothing; on iOS a no on system dialog means app can never ask again, keep system prompt still available.
3. **say-the-gain.** card states concrete gain (frame Get a reminder at 8 pm, drink water every evening); vague 'we would like to send notifications' gives no reason, gets dismissed.
4. **denied-way-back-settings.** if refused, toggle stays visible but disabled with Open Settings link beside it (frame 1 tap to Settings); feature never a dead end.
5. **one-request-when-needed.** each request comes alone right when needed (camera waits until tap Scan); never all at once at launch (frame 3 asks, 0 context, 3 denied).

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Browser/OS permission prompts (notifications, camera, location): prime in-context after user intent (never cold load), explain benefit, handle denied state. Not for: delete modals.
- **Not for:** RBAC team role settings or destructive confirmation dialogs
