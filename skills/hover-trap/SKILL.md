---
name: hover-trap
description: "Hover trap touch has no hover — hover card actions appear tap nothing browser fakes hover first tap becomes sticky hover actions freeze lit until tap elsewhere, guard media query not device sniff @media hover hover asks pointer tablet with mouse full treatment, pair pointer coarse targets grow padding, anything hidden behind hover gone on mobile move actions into card swipe bottom sheet, hover reveals extras never primary action, tap targets 44px 20px icon passes review misses thumb pad hit area keep icon small. Make sure to use this skill whenever hover reveal card actions mobile touch responsive — even if user only says 'di HP tombolnya nggak muncul'."
---

# Hover Trap

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (50).mp4`
(47.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-verified designmotionhq.com/patterns/hover-trap 2026-12-25: all rules match web (sticky hover, hover:hover gate, pointer coarse, in-card/swipe/bottom-sheet, never primary, 44px pad 20px glyph). Frame-only: still-hover 4.4s nobody hovered, tap1 hover spent tap2 click, @media pointer coarse .icon-btn padding 12px, Apple HIG 44pt vs Material 48dp noted in frame. IG/FB official posts not indexed. Conflict/overlap: 44px here vs dropdown-design 48px + date-pickers 44px; swipe home overlaps swipe-actions — owner curation.

## Rules

1. **sticky-hover.** touch has no hover; browser fakes it, first tap spent becoming sticky hover frozen until tap elsewhere.
2. **hover-media.** gate hover styles @media (hover: hover), never device/UA sniff; tablet+mouse keeps full treatment.
3. **pointer-coarse.** pair pointer coarse to grow targets (frame padding 12px) when pointer is thumb.
4. **hidden-home.** hover-hidden actions get real home: in card, behind swipe, or bottom sheet.
5. **never-primary.** hover reveals extras only, never primary action; primary always visible/tappable.
6. **tap-target.** tap target 44px hit area, icon stays 20px; pad box not icon.
