---
name: command-palette
description: "Command palette Cmd+K — a system, not a search box: fuzzy matching not exact substring (stg finds Settings/Storage/Staging, matched letters highlighted), never one flat list (group Recent first, then Actions, then Pages — structure makes it fast), fully keyboard-driven (arrows move, Enter runs, Esc closes, hands never touch mouse), never open blank (prefill recent/suggested commands as starting point), async commands spin inline and keep palette open (never freeze whole screen for one call), nested commands drill into submenu with breadcrumb and Esc walks back exactly one level. Make sure to use this skill whenever building or reviewing Cmd+K/command palette/quick switcher — even if user only says 'palette kami kosong pas dibuka' or 'ketik stg nggak nemu Settings'."
---

# Command Palette

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (29).mp4`
(51.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/command-palette — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all six rules; frame adds shortcut badges per row and breadcrumb chip on nested command. Overlaps search-experience-system + navigation-patterns — owner curation.

## Rules

1. **matching.** fuzzy subsequence matching with matched letters highlighted; stg finds Settings.
2. **structure.** group results Recent, Actions, Pages; never one flat list.
3. **keyboard.** arrows move, Enter runs, Esc closes; no mouse needed.
4. **empty state.** open prefilled with recent/suggested commands, never blank void.
5. **async.** async command shows inline spinner, palette stays open, screen never freezes.
6. **nesting.** command can drill into submenu with breadcrumb; Esc back exactly one level.
