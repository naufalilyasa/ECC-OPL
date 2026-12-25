---
name: file-tree
description: "File tree four levels deep where are you, indent 16px a step per level thin guideline drops from every open folder follow the line instead of counting gaps, rotate chevron quarter circle 90deg transition 180ms keep same icon never swap glyphs eye stays put, arrow keys drive whole tree right opens left closes up down move rows role tree aria-expanded never reach mouse, lazy children large folder fetches only when opened skeleton rows hold place rest of tree stays usable one spinner over whole panel locks every click, spring-loaded folders drag file onto closed folder wait 600ms hover it springs open drop deeper without letting go. Make sure to use this skill whenever designing or reviewing a file tree, folder explorer, sidebar tree, drag into folder — even if user only says 'tree foldernya gimana'."
---

# File Tree

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (87).mp4`
(55.3s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola file tree belum ada di indeks web designmotionhq.com/patterns (76 pattern, crawled 2026-12-25), posting IG/FB resmi tidak terindeks saat cek; video sumber primer. Frame: 8px no guides vs 16px + guides, node_modules 1,284 items, rotate(90deg) .chevron transition rotate 180ms icon swap two glyphs eye jumps, role=tree aria-expanded i next row, fetching skeleton still usable tree locked one spinner whole panel every click waits for 1,284 items, hover closed folder wait 600ms drop deeper. Tumpang tindih navigation-patterns + drag-and-drop + loading-states-system (skeleton) — keputusan kurasi owner.

## Rules

1. **indent-guides.** each level shifts right one step (frame 16px + guides, vs 8px no guides) and thin guideline drops from every open folder; four levels down follow the line instead of counting gaps.
2. **rotate-chevron-keep-icon.** folder opens chevron rotates quarter circle rotate(90deg), transition rotate 180ms; icon never swaps (two glyphs = eye jumps), eye stays put.
3. **arrow-keys-whole-tree.** arrow keys drive whole tree, never reach mouse: right opens folder, left closes it, up/down move between rows (frame role=tree, aria-expanded).
4. **lazy-children-skeleton.** large folder fetches children only when opened (frame node_modules 1,284 items); skeleton rows hold place underneath while rest of tree stays usable — never one spinner over whole panel locking every click.
5. **spring-loaded-folders.** drag file onto closed folder and wait (frame wait 600ms hover); it springs open so file drops deeper without letting go.
