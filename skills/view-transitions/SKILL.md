---
name: view-transitions
description: "A card becomes a page one line of CSS no animation library, give card image and page header same view-transition-name browser snapshots both states morphs size position corners interpolated, SPA one startViewTransition call wraps DOM update, reorder list every item own unique name sort filter delete each row slides to new spot duplicate name whole transition skipped, theme toggle whole page root snapshot clip-path circle on view-transition-new(root) dark mode spreads from clicked button, modal grows from button name moves button to dialog expands from tapped place, cross page loads one at-rule navigation auto both pages multi-page no framework Chrome 126+ Safari 18.2+ no support instant swap nothing breaks four morphs one CSS property. Make sure to use this skill whenever implementing view transitions, shared element morph card ke detail, theme wipe, modal origin — even if user only says 'transisi halamannya biar morph'."
---

# View Transitions

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (77).mp4`
(85.2s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola View Transitions belum ditemukan di indeks web designmotionhq.com/patterns saat cek, posting IG/FB resmi versi ini tidak terindeks; video sumber primer. Frame: view-transition-name hero, width 1080px top 64px radius 0px contoh, li view-transition-name var(--trip) trip-1..5, ::view-transition-new(root) animation reveal 600ms clip-path circle(0 at var(--x) var(--y)), btn name share -> none -> dialog share showModal(), @view-transition navigation auto, Chrome 126+ Safari 18.2+. Tumpang tindih animation-timing + dark-mode-system + modal/sheet — keputusan kurasi owner.

## Rules

1. **same-name-morph.** card becomes page: card image and page header same view-transition-name (frame hero); browser snapshots both states and morphs size, position, corners interpolated; one line CSS no animation library.
2. **spa-start-view-transition.** in SPA one document.startViewTransition call wraps DOM update.
3. **unique-name-per-item.** reorder list: every item own unique view-transition-name (frame var(--trip), trip-1..5); sort/filter/delete each row slides to new spot; two items same name and whole transition is skipped.
4. **theme-root-circular-wipe.** theme toggle: whole page one snapshot root; animate clip-path circle on ::view-transition-new(root) (frame reveal 600ms circle(0 at var(--x) var(--y))); dark mode spreads from clicked button.
5. **modal-born-from-button.** modal grows from its button: button holds name (share), on open name moves to dialog (button none, dialog share, showModal); expands from tapped place instead of fading from nowhere.
6. **cross-page-navigation-auto.** works across real page loads: @view-transition { navigation: auto } on both pages, multi-page no framework same morph; frame Chrome 126+ Safari 18.2+; without support instant swap, nothing breaks.
