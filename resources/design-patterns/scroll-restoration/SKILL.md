---
name: scroll-restoration
description: "Scroll position restoration & deep links: restore exact scroll offset on back navigation, scroll-margin-top for sticky headers, smooth scroll respects reduced-motion. Not for: infinite scroll."
scope: component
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

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Scroll position restoration & deep links: restore exact scroll offset on back navigation, scroll-margin-top for sticky headers, smooth scroll respects reduced-motion. Not for: infinite scroll.
- **Not for:** pagination or pull-to-refresh
