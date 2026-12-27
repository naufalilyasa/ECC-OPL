---
name: card-system
description: "UI cards & summary tiles: surface separation (border/shadow/flat), consistent padding, clear title-metric-meta hierarchy, restrained hover elevation. Not for: empty states or modals."
scope: component
---

# Card System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (73).mp4`
(80.2s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: Cards-are-a-System pattern NOT in designmotionhq.com/patterns index (76 patterns); IG/FB official posts not indexed — video primary. Adjacent web Perfect Card (padding 12->40px radius 24px, title 600 ~38px body 55% opacity, two shadows, hairline ~12%, hover lift ~8px scale 1.02) and Card Hover Anatomy (lift ~8px 200ms ease-out, never scale whole card, image scale 1.05) — CONFLICT/overlap: video treatment by background border/shadow/flat + dark border one step lighter vs web perfect-card shadow stack + hairline on dark; hover lift whole card (video, no px/ms) vs web 8px/200ms. Frame backgrounds border #FFFFFF, shadow #F4F4F5, flat #FAFAFA. Owner curation, do not silently pick.

## Rules

1. **one-card-one-entity.** a card is one entity: one title, one subject, one place to go (frame 1 card = 1 thing, title/subject/destination); cards for everything is the AI-made tell — a form/settings section is not a card (frame 3 sections).
2. **background-picks-treatment.** background picks treatment (frame white -> border #FFFFFF, tinted -> shadow #F4F4F5, panel -> flat #FAFAFA; 3 backgrounds 3 treatments 1 component); on white shadow barely reads, on gray border is noise.
3. **one-surface-one-action.** clickable card is clickable everywhere: one action, whole surface (frame 1 surface 1 action); two buttons inside means it is not a card, it is a panel; hover lifts the whole thing.
4. **never-nest.** never nest cards: card inside card is box inside box (frame 0 nested dividers inside); flatten the inner one, dividers do the grouping.
5. **one-media-ratio.** media inside cards keeps one aspect ratio across the grid: 16:9 on every card (frame 1 ratio 0 broken rows), cropped never stretched; one tall image breaks the row.
6. **dark-mode-borders.** dark mode kills shadows, borders come back: one step lighter than the surface, elevation becomes surface tint.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** UI cards & summary tiles: surface separation (border/shadow/flat), consistent padding, clear title-metric-meta hierarchy, restrained hover elevation. Not for: empty states or modals.
- **Not for:** empty states, credit-card input forms, or modal dialogs
