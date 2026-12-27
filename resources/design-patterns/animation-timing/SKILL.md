---
name: animation-timing
description: "UI motion timing & view transitions: entrances 200-300ms, exits 150-200ms faster, composite-only transform/opacity, prefers-reduced-motion fallback. Not for: tooltip hover delays."
scope: global-foundation
---

# Animation Timing

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (11).mp4`
(53.2s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/animation-timing — all five numbers match
the web page (entrance 200–300ms, exit ~150ms paired with 250ms
entrance, feedback under 100ms, attention 500–800ms bounce, stagger
~50ms). The official Instagram/Facebook posts of this version were not
found indexed via browser search on 2026-12-25; the owner's Facebook
download is the primary source.

Web adds, not in the video narration: cubic ease-out for entrances,
exits roughly 40% faster than their entrance, match easing to intent
and reserve springs/bounce for genuine attention moments. Frame nuance:
feedback 100ms is labeled "OK" and 50ms "instant" on screen, while
narration/web say stay under 100ms — treat 100ms as the ceiling, not
the target.

Conflicts for owner curation: the video labels feedback <100ms "the
Doherty threshold", but loading-states-system uses Doherty 200/400ms
and the web library has a separate Doherty Threshold pattern (cross
400ms) — same name, different numbers. Entrance 200–300ms vs
dropdown-design ~150ms opening: specific-component rule vs general
entrance rule, precedence undecided.

## Five numbers

1. **Entrance 200–300ms** — page transitions, modals, panels.
   Faster feels broken (50ms), slower feels heavy (700ms); 250ms is
   the demonstrated sweet spot.
2. **Exit 150–200ms, faster than entrance.** The user already
   decided; don't make them wait. In 250 / out 150 is correct;
   same speed in/out = sluggish exit.
3. **Feedback under 100ms** — button press, hover, toggle.
   Anything slower feels laggy, not responsive (200ms = laggy).
4. **Attention 500–800ms with bounce** — errors, notifications,
   the wiggle; bouncy + shake is eye-catching, smooth fade is
   boring. Slow enough to notice, fast enough to not annoy.
5. **Stagger 50ms per item** — not 30 (blurs into one), not 100
   (list crawls). The sweet spot where motion guides the eye.

## Trigger Scope & Boundaries

- **Scope:** `global-foundation`
- **Use for:** UI motion timing & view transitions: entrances 200-300ms, exits 150-200ms faster, composite-only transform/opacity, prefers-reduced-motion fallback. Not for: tooltip hover delays.
- **Not for:** tooltip hover delays, toast auto-dismiss timers, or loading spinners

## Merged Pattern: view-transitions

### View Transitions

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (77).mp4`
(85.2s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola View Transitions belum ditemukan di indeks web designmotionhq.com/patterns saat cek, posting IG/FB resmi versi ini tidak terindeks; video sumber primer. Frame: view-transition-name hero, width 1080px top 64px radius 0px contoh, li view-transition-name var(--trip) trip-1..5, ::view-transition-new(root) animation reveal 600ms clip-path circle(0 at var(--x) var(--y)), btn name share -> none -> dialog share showModal(), @view-transition navigation auto, Chrome 126+ Safari 18.2+. Tumpang tindih animation-timing + dark-mode-system + modal/sheet — keputusan kurasi owner.

### Rules

1. **same-name-morph.** card becomes page: card image and page header same view-transition-name (frame hero); browser snapshots both states and morphs size, position, corners interpolated; one line CSS no animation library.
2. **spa-start-view-transition.** in SPA one document.startViewTransition call wraps DOM update.
3. **unique-name-per-item.** reorder list: every item own unique view-transition-name (frame var(--trip), trip-1..5); sort/filter/delete each row slides to new spot; two items same name and whole transition is skipped.
4. **theme-root-circular-wipe.** theme toggle: whole page one snapshot root; animate clip-path circle on ::view-transition-new(root) (frame reveal 600ms circle(0 at var(--x) var(--y))); dark mode spreads from clicked button.
5. **modal-born-from-button.** modal grows from its button: button holds name (share), on open name moves to dialog (button none, dialog share, showModal); expands from tapped place instead of fading from nowhere.
6. **cross-page-navigation-auto.** works across real page loads: @view-transition { navigation: auto } on both pages, multi-page no framework same morph; frame Chrome 126+ Safari 18.2+; without support instant swap, nothing breaks.
