---
name: date-pickers
description: "Form date & date-range pickers: allow direct typed entry alongside calendar popover, smart presets (Last 7/30 days), range highlight, >=44px mobile targets. Not for: full event calendars."
scope: component
---

# Date Pickers

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (16).mp4`
(47.3s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/date-pickers — all five parts match the web
page (presets ~90%, hover/click/drag range, two months / three wide,
full keyboard, mobile full-screen sheet). The official Instagram/Facebook
posts of this version were not found indexed via browser search on
2026-12-25; the owner's Facebook download is the primary source.

Frame-only details not on web: touch target ≥44px, confirm action always
visible, keyboard row also shows Home/End keys (narration/web do not
specify their behavior — unverified). The ~90% preset coverage is a
creator figure, unverified. Overlaps form-field-states (typed input +
validation), dropdown-design (touch target 48px there vs ≥44px here —
conflict), navigation-patterns/bottom-sheet patterns (mobile sheet) —
precedence is an owner curation decision.

## Rules

1. **Presets cover ~90%.** Today, Yesterday, Last 7 days, Last 30 days,
   Last quarter as one-click presets; custom range only for the rest.
   Same date should be one click, not six.
2. **Hover. Click. Drag.** Hover paints a live range preview, first
   click locks start, second click locks end, drag the edges to refine
   without starting over.
3. **Cross-month is normal.** Show two months side by side, three on
   widescreens; never make users click "next" four times.
4. **Type. Arrow. Validate.** Arrows move the cursor, type the date
   directly, Enter validates/confirms, Escape closes, PageUp jumps a
   month, Shift+PageUp jumps a year.
5. **Mobile is a sheet.** Not a tiny popover: full-screen sheet,
   calendar scrolls vertically, today stays at the top, big confirm
   button at the bottom (frame: touch target ≥44px, confirm visible).

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Form date & date-range pickers: allow direct typed entry alongside calendar popover, smart presets (Last 7/30 days), range highlight, >=44px mobile targets. Not for: full event calendars.
- **Not for:** full-page scheduling calendars or timestamps
