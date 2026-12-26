---
name: search-experience-system
description: "Search bars, live results & Cmd+K command palettes: debounced instant results, matched-term highlight, keyboard arrow/Enter navigation, recent queries & helpful zero-results. Not for: table filters."
scope: component
---

# Search Experience System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (15).mp4`
(49.9s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/search-experience-system — all five parts
match the web page (placeholder onboarding, recents on focus,
clicks-not-alphabet + category badge + 3 beats 10, keyboard + visible
focus ring, zero-results recovery). The official Instagram/Facebook
posts of this version were not found indexed via browser search on
2026-12-25; the owner's Facebook download is the primary source.

Creator figures unverified (frames only): no-recent 2.4s vs one-tap 0.3s
/ friction 8x; zero-results dead end 4% vs with suggestions 23%, lift
5.8x. Overlaps empty-states (zero results), dropdown-design
(autocomplete list), form-field-states (focus ring) — precedence is an
owner curation decision.

## Rules

1. **Placeholder = first onboarding.** Bare "Search" tells nothing;
   "Search by name, SKU, or brand" tells everything searchable. Frame
   axes: what / how / scope (e.g. "Search 12,000 products", "Filter by
   tag, color, or size").
2. **Empty state isn't empty.** Recent searches load the moment the bar
   is focused; one click/tap fills the bar, friction drops to zero
   (frame: 2.4s typing vs 0.3s one tap).
3. **Autocomplete ranks by clicks, not alphabet.** Each option shows a
   category badge; 3 sharp results beat 10 noisy ones.
4. **Keyboard complete, focus visible.** Arrow keys navigate, Enter
   selects, Escape closes; the focus ring must stay visible at every
   step.
5. **Zero results never a dead end.** Suggest alternatives / popular
   searches / category jumps / recent (frame recovery: "Try: shoes",
   "Browse: Footwear", "Recent: Nike Air Max"). Bad empty states lose
   users at the worst moment (frame: 4% dead end vs 23% with
   suggestions).


## Gabungan kurasi 2026-12-26: obvious-search-bar

Owner menyetujui paket kurasi Lyra 2026-12-26: `obvious-search-bar` merge ke `search-experience-system` (kanonis). Bila angka bertabrakan, aturan `search-experience-system` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

# Obvious Search Bar Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (130).mp4`
(52.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web Search Experience System ada di indeks 76 pattern (versi lima bagian video 15), pola lima fix search bar ini belum sebagai entri sendiri; posting IG/FB resmi tidak terindeks saat cek. Frame: same shape salah, search pill+icon vs field box, names the scope, Cmd-K or slash, debounce 180ms, esc clear-then-close, UX Engine $79. Tumpang tindih berat search-experience-system + command-palette — merge vs pisah keputusan kurasi owner.

## Rules

1. **magnifier-left-inside.** put a magnifier icon on the left inside the field (frame left, inside; search: pill + icon vs field: box, same shape wrong): users spot search by its shape before they read a word
2. **placeholder-names-scope.** the placeholder says what you can search, invoices, people, files (frame names the scope): never just the word search
3. **shortcut-everywhere.** show the shortcut on the right, Command-K or slash, and make it work from anywhere on the page
4. **results-as-you-type.** show results as you type after a short debounce of 150 to 200 milliseconds (frame 180ms): highlight the letters that matched
5. **clear-then-close.** a clear button appears once there is text: Escape clears the query first, then closes the results

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Search bars, live results & Cmd+K command palettes: debounced instant results, matched-term highlight, keyboard arrow/Enter navigation, recent queries & helpful zero-results. Not for: table filters.
- **Not for:** simple table column filters or form select dropdowns

## Merged Pattern: command-palette

### Command Palette

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (29).mp4`
(51.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/command-palette — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all six rules; frame adds shortcut badges per row and breadcrumb chip on nested command. Overlaps search-experience-system + navigation-patterns — owner curation.

### Rules

1. **matching.** fuzzy subsequence matching with matched letters highlighted; stg finds Settings.
2. **structure.** group results Recent, Actions, Pages; never one flat list.
3. **keyboard.** arrows move, Enter runs, Esc closes; no mouse needed.
4. **empty state.** open prefilled with recent/suggested commands, never blank void.
5. **async.** async command shows inline spinner, palette stays open, screen never freezes.
6. **nesting.** command can drill into submenu with breadcrumb; Esc back exactly one level.
