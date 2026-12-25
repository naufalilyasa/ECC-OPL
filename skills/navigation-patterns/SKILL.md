---
name: navigation-patterns
description: "Navigation pattern selection rules — mobile = bottom tabs (3–5 top-level destinations, always visible, thumb-reachable), desktop = persistent sidebar (hierarchical content or 5+ sections, never hidden behind a click or collapsed by default), hamburger only for secondary mobile content (never primary nav; hiding primary drops engagement ~40%, desktop hamburger ~56%), command palette (Cmd K) only as a power-user accelerator paired with visible nav (never primary for new users), breadcrumbs only when hierarchy is deeper than 2 levels (never on flat structures). Make sure to use this skill whenever choosing, building, fixing, or reviewing app navigation, menus, tab bars, sidebars, hamburger menus, command palettes, or breadcrumbs / information architecture — users getting lost, hidden primary destinations, or \"which nav pattern\" questions — even if the user only says \"the menu feels wrong\"."
---

# Navigation Patterns

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (9).mp4`
(57.0s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/navigation-patterns — all five patterns and
thresholds match the web page (tabs 3–5, sidebar 5+ sections persistent,
hamburger secondary ~40%/~56% engagement drop, Cmd K accelerator,
breadcrumbs depth >2). The official Instagram/Facebook posts of this
version were not found indexed via browser search on 2026-12-25; the
owner's Facebook download is the primary source. No later
@designmotionhq navigation version was found in this run's search.

Stat provenance differs by surface, not a rule conflict: narration
says hidden menus get ~40% fewer clicks; the frame attributes the
desktop-hamburger −56% engagement figure to Nielsen Norman, 2018; the
web page carries both (~40% buried-in-hamburger, ~56% desktop).
Narration allows a collapsible sidebar; frame/web warn only against
collapsed *by default* / hidden behind a click.

## Five patterns, one system

Mobile = tabs. Desktop = sidebar. Everything else has a specific job.

1. **Bottom tabs — mobile only, 3–5 top-level destinations max.**
   Beyond five users cannot parse what is there. Always visible,
   always thumb-reachable.
2. **Sidebar — desktop only,** for hierarchical content or more than
   five sections. Persistent and collapsible, but never hidden behind
   a click and never collapsed by default — that hides the map and
   kills discoverability.
3. **Hamburger — mobile only, secondary content** (settings, account,
   support). Never primary navigation; ~40% fewer users click hidden
   menus, and on desktop it costs ~56% engagement vs a visible nav.
   You have the pixels — use them.
4. **Command palette — power users only.** Cmd K, search-driven
   (Linear, Notion, Raycast). A shortcut on top of visible nav, never
   the primary nav for new users — they do not know it exists.
5. **Breadcrumbs — only when hierarchy goes deeper than two levels**
   (nested 3+). They show position ("where am I?"), not navigation.
   On a flat/two-level structure they add noise, not orientation.
