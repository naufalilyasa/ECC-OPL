---
name: alignment-edges
description: "Alignment edges: one screen one main edge two or three total at most, gap 1-4px between edges reads as mistake align exactly or offset 16+ so it looks intended, every edge on 8px grid 16/24/32, numbers align right text aligns left never center data, every element shares an edge with at least one other no orphans. Make sure to use this skill whenever laying out screens, dashboards, tables or cards that look slightly broken — even if user only says 'layout-nya miring dikit'."
---

# Alignment Edges Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (127).mp4`
(53.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola alignment edges belum ada di indeks web 76 pattern; web Grid System/Visual Hierarchy berdekatan, posting IG/FB resmi tidak terindeks saat cek. Frame: 5 left edges salah, 2 edges benar, gap 3px salah, edges 13/19/27px salah, numbers centered salah, 2 orphans salah, UX Engine. Tumpang tindih spacing-scale-8 (grid 8) + data-table-system (numbers right) + same-or-very-different (beda kecil = error) — keputusan kurasi owner.

## Rules

1. **one-main-edge.** count the vertical lines your left edges draw: one screen needs one main edge and two or three in total at most (frame 5 left edges wrong, 2 edges right)
2. **exact-or-16-apart.** a gap of 1-4px between two edges reads as a mistake (frame gap 3px): align exactly, or offset by 16 or more so it looks intended
3. **edges-on-8-grid.** put every edge on an 8px grid, 16/24/32 (frame 13, 19, 27px wrong): edges then line up on their own
4. **numbers-right-text-left.** numbers align right, text aligns left (frame numbers centered wrong): those two rules cover every column of a table
5. **share-an-edge.** every element should share an edge with at least one other (frame 2 orphans wrong): anything that aligns with nothing looks dropped there
