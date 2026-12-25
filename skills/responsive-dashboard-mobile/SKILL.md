---
name: responsive-dashboard-mobile
description: "Dashboard breaks on phone five spots at 375px, table keeps every column status deadline hide behind swipe under 640px each row becomes card, big figure wraps plus sign lands alone keep amounts one line nowrap tabular-nums shrink 48px wraps to 30px max on phones, input text under 16px Safari zooms use 16px right keyboard per field inputmode autocomplete enterkeyhint, thumb misses 28px buttons touch pointer coarse min-height 44px mouse pointer fine keeps dense layout, fixed bottom bar slides under home indicator pad safe area leave room under content last row visible. Make sure to use this skill whenever making a dashboard or app responsive/mobile — even if user only says 'di HP rusak nih'."
---

# Responsive Dashboard Mobile

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (89).mp4`
(57.0s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola responsive belum ada di indeks web designmotionhq.com/patterns (76 pattern crawled 2026-12-25), posting IG/FB resmi tidak terindeks; web resmi UX Engine v2.4 skill Responsive: tables/amounts/inputs/touch targets/bottom bars under 640px — cocok lima fix video (UX Engine 2.3). Frame stats inputs zoom iOS 53% vs 2.3 0%, blind duels 20 of 24 — klaim kreator belum terverifikasi. Konflik: responsive-table (64) breakpoint container 700px vs 640px di sini; target 44px vs dropdown-design 48px — keputusan kurasi owner.

## Rules

1. **under-640-row-becomes-card.** under 640px each table row becomes a card (frame 375px); never keep every column so status/deadline hide behind a swipe.
2. **big-numbers-one-line.** keep amounts on one line: white-space nowrap + tabular-nums, shrink big figures on phones (frame 48px wraps, plus sign alone, to 30px max).
3. **input-16px-right-keyboard.** input text under 16px makes iOS Safari zoom on tap; use 16px on phones with right keyboard per field (frame inputmode=numeric, autocomplete=cc-number, enterkeyhint=next).
4. **touch-44-pointer-coarse-only.** thumbs miss 28px buttons: @media (pointer: coarse) min-height 44px; mouse (pointer: fine) keeps dense layout, rule only applies to touch.
5. **bottom-bar-safe-area.** fixed bottom bar pad with safe-area inset and leave room under content so it never covers last row / slides under home indicator.
