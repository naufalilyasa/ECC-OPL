---
name: line-length-readability
description: "Line length readability: keep body lines 45 to 75 characters about 65 sweet spot, set max-width 65ch on the text not the whole page layout stays wide paragraph readable, longer lines need more line-height at 75 chars go 1.4 to 1.6, align body left never justified rivers of white, mobile 16px padding each side lines never touch edge. Make sure to use this skill whenever setting paragraph width, prose, article/blog/docs text — even if user only says 'paragrafnya susah dibaca'."
---

# Line Length Readability Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (114).mp4`
(58.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola ini belum ada di indeks web designmotionhq.com/patterns saat cek, posting IG/FB resmi tidak terindeks. Frame: contoh buruk 128 chars, baik 65 chars skala 45-75, p{max-width:65ch}, line-height 1.4 buruk 75 chars/line, text-align justify buruk vs left, WCAG 1.4.8 not justified, mobile padding 0 = 43 chars buruk, UX Engine /ux-audit $79->$59 until Monday 30/11 23:59 Paris. Tumpang tindih typography-system + type-scale-ratio line-height — keputusan kurasi owner.

## Rules

1. **45-to-75-chars.** keep body lines between 45 and 75 characters, about 65 is the sweet spot; eye jumps back to next line without getting lost (frame bad 128 chars)
2. **limit-text-not-page.** set max-width:65ch on the text, not the whole page; layout stays wide, paragraph stays readable
3. **long-lines-more-air.** longer lines need more line height: at 75 characters go from 1.4 to 1.6 so eye finds next line again
4. **align-left.** align body text left; justified text on web stretches spaces and opens rivers of white (frame WCAG 1.4.8: not justified)
5. **mobile-16px-sides.** on mobile screen does the work: keep 16px padding on each side so lines never touch the edge (frame padding:0 bad)
