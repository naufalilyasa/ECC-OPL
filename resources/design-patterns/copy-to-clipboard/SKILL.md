---
name: copy-to-clipboard
description: "Copy-to-clipboard triggers: icon morph to checkmark + brief \"Copied\" label for 1.5-2s, aria-live announcement, no disruptive modal/toast spam. Not for: general buttons."
scope: component
---

# Copy to Clipboard

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (56).mp4`
(48.2s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pattern NOT in designmotionhq.com/patterns index (76 patterns) at check; IG/FB official posts not indexed. Video is primary source. Frame examples: spinner-wait 480ms vs instant 0ms, aria-live="polite", try navigator.clipboard.writeText catch execCommand('copy'), NotAllowedError on http://app.local — example values/code, not universal constants. Overlaps optimistic-ui (instant feedback) + notification-system — owner curation.

## Rules

1. **instant-flip.** flip copy icon to check the instant copy fires, same frame 0ms; no spinner, no delay (frame spinner path waits 480ms).
2. **auto-reset-2s.** hold check about two seconds then fade back to copy icon; stuck forever means next copy gives no signal.
3. **raw-value.** copy raw value, not formatted span with line breaks and hidden zero-width characters; pasted into terminal it breaks (frame parse error: newline).
4. **live-region.** announce 'copied' via live region (frame aria-live="polite"); screen readers hear nothing when icon quietly changes, silent success is failure.
5. **insecure-fallback.** on insecure origin clipboard call fails silently (frame NotAllowedError); fall back to execCommand('copy') — a silent button lies.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Copy-to-clipboard triggers: icon morph to checkmark + brief "Copied" label for 1.5-2s, aria-live announcement, no disruptive modal/toast spam. Not for: general buttons.
- **Not for:** generic action buttons or multi-step share dialogs
