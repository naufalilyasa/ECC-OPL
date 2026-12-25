---
name: scroll-restoration
description: "Scroll is state scroll restoration — hit back lost exact post scrolled down to single-page app resets scroll zero every route change browser used to remember router forgot, save scroll position per history entry scrollY restore exact on return position is state scrollRestoration manual save on leave scrollTo saved, sticky header hides row you land on offset restore by header height land close but wrong, jump links anchor need scroll-margin-top heading tucks under bar title invisible, infinite scroll pushes footer further forever links contact terms nobody reaches buried footer unreachable. Make sure to use this skill whenever back navigation scroll position SPA route anchor sticky header infinite feed — even if user only says 'balik ke list posisinya hilang ke atas'."
---

# Scroll Restoration

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (55).mp4`
(50.3s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pattern NOT in designmotionhq.com/patterns index (76 patterns) at check; IG/FB official posts not indexed. Video is primary source. Frame examples: history.scrollRestoration='manual', save(key, scrollY) /feed=1840 restored, header offset scrollTo(y-88), :target scroll-margin-top 96px, footer 4,873px away — example values, not universal constants. Overlaps navigation-patterns + pagination (infinite scroll) — owner curation.

## Rules

1. **save-per-entry.** save scrollY per history entry on leave, restore exact position on return; position is state (frame: scrollRestoration='manual', /feed 1840 restored).
2. **route-not-reset.** client-side route change must not dump user at zero on back; browser used to remember, router must rehydrate.
3. **header-offset.** offset restore by sticky header height (frame scrollTo(y-88)) or landed row hides under header.
4. **scroll-margin-top.** jump links/anchors need scroll-margin-top (frame :target 96px) or heading tucks under bar invisible.
5. **infinite-footer.** infinite scroll buries footer forever (links/contact/terms unreachable); mind the infinite feed.
