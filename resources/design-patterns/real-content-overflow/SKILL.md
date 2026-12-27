---
name: real-content-overflow
description: "Stress-testing real content overflow: long names/URLs/German strings, line-clamp with full-text reveal, flex min-w-0, never silently truncate critical numbers or IDs. Not for: Radix *Content wrappers."
scope: component
---

# Real Content Overflow

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (48).mp4`
(51.4s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: designmotionhq.com/patterns index (76 patterns, crawled 2026-12-25) has no matching overflow pattern page; IG/FB official posts not indexed in search. Video is primary source. Frame-only: 38-character name, .name overflow hidden/text-overflow ellipsis/min-width 0, quarterly_rep...nal_v3.pdf keep/drop/keep, 1,111 vs 8,888 five characters two widths -> one width, URL 0 spaces 0 break opportunities, word-break break-all struck through in favour of overflow-wrap anywhere. Overlaps data-table-ux (tabular figures/truncation) — owner curation.

## Rules

1. **min-width-0.** flex child that should shrink gets min-width 0 or ellipsis never fires; flex children default min-width auto.
2. **truncate-middle.** truncate middle not end for filenames emails paths; extension/domain is the answer, both ends survive.
3. **tabular-nums.** live numbers font-variant-numeric tabular-nums; digits one width, layout never twitches.
4. **overflow-wrap.** overflow-wrap anywhere for long URL/hash one word no break; not word-break break-all.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Stress-testing real content overflow: long names/URLs/German strings, line-clamp with full-text reveal, flex min-w-0, never silently truncate critical numbers or IDs. Not for: Radix *Content wrappers.
- **Not for:** Radix/shadcn *Content primitives or intentional horizontal scroll areas
