---
name: type-scale-ratio
description: "Type scale one ratio: stop picking font sizes, pick one ratio and multiply 16px body x1.25 = 20, 25, 31, 39, four or five sizes per screen max, two sizes 1px apart read as mistake not hierarchy, body starts 16px web smaller only labels/captions never paragraphs, line-height shrinks as size grows about 1.5 body about 1.2 headings, two weights regular + semibold size and weight carry hierarchy. Make sure to use this skill whenever setting font sizes, type scale, heading hierarchy — even if user only says 'ukuran fontnya acak'."
---

# Type Scale Ratio Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (112).mp4`
(58.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola type-scale ini belum ada di indeks web designmotionhq.com/patterns saat cek (web Visual Hierarchy berdekatan: primary ~2x body, weight 800/400/300), posting IG/FB resmi tidak terindeks. Frame: skala 16/20/25/31/39, contoh buruk 7 sizes dan 16/17/20/22/23px, 400 Regular 600 Semibold, UX Engine /restyle $79. Konflik: frame label h1{line-height:1.5} p{line-height:1.5} vs narasi heading ~1.2 body ~1.5; dua weight 400/600 cocok typography-system (71) vs font-from-product-world (98) 400/700 vs Visual Hierarchy web 800/400/300 — keputusan kurasi owner.

## Rules

1. **one-ratio-multiply.** pick one ratio and multiply: 16px body x1.25 = 20, 25, 31, 39; stop picking font sizes by eye
2. **five-sizes-max.** four or five sizes per screen are enough (frame Five sizes max, 7 sizes bad); two sizes 1px apart do not read as hierarchy, they read as a mistake
3. **body-starts-16.** body text starts at 16px on the web (frame p{font-size:16px}); anything smaller is for labels and captions, never for paragraphs
4. **line-height-shrinks.** line height shrinks as size grows: about 1.5 for body text, about 1.2 for headings or big titles fall apart
5. **two-weights.** two weights are enough: 400 Regular for text, 600 Semibold for what leads; size and weight together already carry the hierarchy
