---
name: chat-ui-system
description: "Conversational & AI chat timelines: distinct sender alignment, grouped messages with quiet timestamps, sticky scroll-to-bottom pill, readable max-width. Not for: comment forms."
scope: flow-template
---

# Chat UI System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (69).mp4`
(76.4s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pattern not yet in designmotionhq.com/patterns index (76 patterns, checked 2026-12-25); IG/FB official posts not indexed — video is primary source. Frame: 13 avatars -> 6, 39% shorter; timeline Enter keypress, bubble in list 0f, Sent +12f, 0 spinners; failed 'Not sent / Retry' stays on the message. Overlaps optimistic-ui (send), avatar-identity/avatar-fallback (group avatar), scroll-restoration (anchoring) — owner curation.

## Rules

1. **grouping.** same sender under two minutes = one group, one avatar; 4px gap inside the group, 16px between groups (frame 13 avatars -> 6, 39% shorter) — the reader scans people, not lines.
2. **timestamps.** no time on every bubble; a date divider when the date changes, the exact time only on hover — precision on demand, never in the way.
3. **optimistic-send.** hit Enter and the bubble is already there (frame bubble in list at 0f, Sent at +12f); sent state fades in after, failed shows a red inline retry on the message — never a spinner between you and your own words, 0 spinners.
4. **scroll-anchoring.** new messages while reading do not make the list jump; a pill counts them, tap it to slide to the bottom; auto-anchor only when already at the bottom.
5. **typing-in-flow.** typing indicator lives in the flow where the next message lands, three dots with avatar attached, and leaves without moving anything else — not a bar above the composer.
6. **composer.** composer grows to five lines then scrolls (max 5 lines); Enter sends, Shift+Enter breaks the line; attachment previews sit above the text, never inside it.

## Trigger Scope & Boundaries

- **Scope:** `flow-template`
- **Use for:** Conversational & AI chat timelines: distinct sender alignment, grouped messages with quiet timestamps, sticky scroll-to-bottom pill, readable max-width. Not for: comment forms.
- **Not for:** AI input composer internals or toast stacks
