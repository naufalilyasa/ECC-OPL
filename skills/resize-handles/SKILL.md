---
name: resize-handles
description: "Resize handles are UI six rules for one drag — visible divider one pixel grab target twelve 1px line 12px grab miss it resize feels stuck, clamp every drag between min and max width panel never collapse into something cannot reopen limits are the feature, near edge snap fully closed never sliver halfway reads like bug commit open or shut, while dragging invisible overlay whole page otherwise iframe or text selection eats mouse panel freezes mid-drag, resize cursor col-resize whole body not handle alone arrow flicker drift a pixel off keep locked, remember width across reloads exact layout user set by hand. Make sure to use this skill whenever resizable sidebar split pane divider drag panel width — even if user only says 'sidebar bisa digeser lebarnya'."
---

# Resize Handles

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (54).mp4`
(56.0s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pattern NOT in designmotionhq.com/patterns index (76 patterns) at check; IG/FB official posts not indexed. Video is primary source. Frame examples: sidebar min 240 max 640, 44px sliver vs width 0 snap-closed, .handle vs body cursor col-resize. Overlaps drag-and-drop + navigation-patterns (sidebar) — owner curation.

## Rules

1. **hit-area.** visible divider 1px line, grab target 12px; miss it and resize feels stuck.
2. **clamp.** clamp every drag between min and max width (frame sidebar 240-640) so panel never collapses un-reopenable; limits are the feature.
3. **snap-closed.** near edge snap fully closed (width 0), never leave a sliver (frame 44px sliver reads broken); commit open or shut.
4. **drag-overlay.** while dragging, invisible overlay over whole page; otherwise iframe/text selection eats mouse and panel freezes mid-drag.
5. **body-cursor.** set resize cursor (col-resize) on whole body, not handle alone; no flicker when pointer drifts off.
6. **persist-width.** remember width across reloads; don't throw away layout user set by hand.
