---
name: pagination
description: "Pagination — add one row and it breaks: offset pagination drifts (insert at top shifts every page, same item twice or skipped), cursor pagination anchors to a row ID (paginate by after-this-ID, not skip 500, list stable as data changes), three patterns three jobs (numbered for jumping, load-more for control, infinite scroll for feeds), never render 500 page links (truncate first, gap, current neighbors, gap, last — first and last always reachable), back from detail restores scroll to the row you left not top, page state lives in URL (?page=500 shareable and refresh-safe). Make sure to use this skill whenever building or reviewing pagination, data table paging, infinite scroll — even if user only says 'item yang sama muncul dua kali di page sebelah' or 'refresh balik ke page 1'."
---

# Pagination

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (30).mp4`
(54.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/pagination — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all six rules. Internal tension: cursor stability vs numbered jump-to-page-500 + ?page=500 URL (frame shows both ?after=cursor_abc123 and ?page=500) — cursor cannot jump arbitrary page; which state lives in URL is owner curation. Overlaps data-table-ux — owner curation.

## Rules

1. **offset risk.** offset shifts when rows inserted/deleted: duplicates and skips.
2. **cursor.** cursor anchors to row ID (after last ID), stable under inserts/deletes.
3. **pattern choice.** numbered for jumping, load-more for control, infinite scroll for feeds.
4. **page links.** truncate to first, gap, current neighbors, gap, last; never hundreds of links.
5. **return.** back from detail restores scroll to row left, not top.
6. **url.** page state in URL (?page=500), shareable and refresh-safe.
