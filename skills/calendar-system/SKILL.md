---
name: calendar-system
description: "Calendar week view is a system 40 events zero overlap six layout rules, seven columns 24 rows one hour each hour labels on line not cell red now line opens scrolled to now not midnight, color per calendar 3px stripe left fill 10 percent title readable every color full fills rainbow, overlapping events side by side half width each three a third never stacked never hidden plus one, height is duration 60px an hour 15 minutes title single line clipped under that bar hover, drag empty space event draws snap 15 minutes move by body resize bottom edge only time label updates while drag, all-day events pinned row above grid never eat morning scroll hours row stays. Make sure to use this skill whenever bikin atau audit calendar week schedule grid — even if user only says 'kalender mingguan-ku berantakan'."
---

# Calendar System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (70).mp4`
(76.3s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pattern not yet in designmotionhq.com/patterns index (76 patterns, checked 2026-12-25); IG/FB official posts not indexed — video is primary source. Frame contrast: white on amber full fill 1.9:1 vs stripe+10% fill 11.4:1; opens scrolled 8:00 example. INTERNAL TENSION: frame 15 min -> 30px minimum one line and 5 min -> 6px bar, so minimum height overrides strict 60px/hour proportionality below 30 min — owner curation. Overlaps drag-and-drop (drag/resize), date-pickers (different surface), scroll-restoration (open at now).

## Rules

1. **grid-and-now.** seven columns, 24 rows, one hour each; hour labels sit on the line, not in the cell; a red line marks now and the view opens scrolled to it, not to midnight (frame scroll 8:00).
2. **stripe-not-fill.** color per calendar as a 3px stripe on the left with the fill at 10%, title readable on every color (frame white-on-amber full fill 1.9:1 vs stripe+10% 11.4:1); full fills turn a busy week into a rainbow.
3. **overlap-columns.** two events the same hour sit side by side at half width each, three at a third — never stacked, never hidden behind a +1.
4. **height-is-duration.** height is duration at 60px an hour (2h = 120px, 1h = 60px); 15 minutes still gets a title on a single clipped line (frame min 30px), under that a bar you hover for the title (frame 5 min = 6px).
5. **drag-snap-resize.** drag on empty space and the event draws, snapping to 15 minutes; move by the body, resize by the bottom edge only (frame resize-top-edge crossed out); the time label updates while you drag, not after.
6. **pinned-all-day.** all-day events live in a pinned row above the grid and never eat the morning; scroll the hours and the row stays.
