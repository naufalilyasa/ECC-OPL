---
name: kanban-system
description: "Kanban boards & swimlane columns: WIP limits, card density, column scroll & collapse, drag drop-zone cues, quick-add ergonomics. Not for: data tables or general card grids."
scope: component
---

# Kanban System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (76).mp4`
(74.4s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola Kanban belum ditemukan di indeks web designmotionhq.com/patterns (search site: 2026-12-25 no results), posting IG/FB resmi versi ini tidak terindeks saat cek; video sumber primer. Frame: scale 1.03, +8 px shadow, 3° tilt, placeholder 96 px = 96 px 0 layout shift, header 4/4, Done 42, swimlane Web/Mobile, contoh Tempo Sprint 38. Tumpang tindih drag-and-drop (tilt/shadow/placeholder) + navigation-patterns (collapse vs scroll) — keputusan kurasi owner.

## Rules

1. **drag-preview-lifts.** drag preview lifts: scale 1.03, +8px shadow, 3 degree tilt (Trello tilts same way); tilt says card is in your hand, flat drag reads not grabbed.
2. **placeholder-exact-card-height.** drop placeholder is exact size/height of card (frame 96px = 96px, 0 layout shift); column opens once then nothing else moves; thin line makes every card below jump when it lands.
3. **wip-limit-on-header.** WIP limits live on column header (In progress 4/4); hit limit and header turns amber; board says stop before manager does.
4. **collapse-dont-scroll.** columns collapse to vertical label with count (Done 42); horizontal scroll is failure mode, scrolling sideways loses board; collapse > scroll.
5. **swimlanes-before-second-board.** swimlanes before second board: split rows by team or priority, same columns same flow, 1 board N lanes; two boards means two truths.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Kanban boards & swimlane columns: WIP limits, card density, column scroll & collapse, drag drop-zone cues, quick-add ergonomics. Not for: data tables or general card grids.
- **Not for:** KPI dashboards, data tables, or simple vertical lists
