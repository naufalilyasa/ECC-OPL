---
name: reverse-engineered-vercel
description: "Opt-in brand craft studies (Vercel, Notion, Raycast, Airbnb Search, Revolut; Revolut audio-only): calm canvas, status dots, fast launcher, filter search. Opt-in inspiration only."
scope: style-preset
---

# Reverse-Engineered Vercel

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (97).mp4`
(57.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola Vercel belum ada di indeks web designmotionhq.com/patterns (76 pattern, crawled 2026-12-25; web memuat sibling Reverse-Engineered Linear), posting IG/FB resmi tidak terindeks saat cek; video sumber primer. Contoh frame: orbit-docs Ready docs new auth guide preview/auth 3h ago, ledger-api feat export invoices as CSV main 1h ago vs vanity chart 12.4k views, solid 1 ghost 4, hash a3f9c21 copied. Tumpang tindih reverse-engineered-linear + badge-system (status dot vs badge) + context-menu (actions in menu) + de-ai-dashboard — keputusan kurasi owner.

## Rules

1. **status-dot-one-word.** status is a small dot and one word (Ready / Building / Error); color never fills the card, so 20 projects still look calm (frame: 20 alarms avoid).
2. **card-says-what-shipped.** each card tells what shipped last: commit message, branch, and when (frame feat: export invoices as CSV, main, 1h ago), so you see what changed without opening anything, instead of a vanity chart.
3. **one-solid-button-per-screen.** the screen has one solid button (Add New) and every other control stays ghost (frame solid 1, ghost 4), so the eye finds the next action without hunting.
4. **mono-only-for-copy.** monospace appears only on strings you copy, like a domain or commit hash (frame a3f9c21); the rest stays sans so each card reads like a sentence.
5. **actions-wait-in-one-menu.** Visit, Logs and Settings stay in one menu until you reach for a card, so 20 cards never turn into a wall of icons.

## Trigger Scope & Boundaries

- **Scope:** `style-preset`
- **Use for:** Opt-in brand craft studies (Vercel, Notion, Raycast, Airbnb Search, Revolut; Revolut audio-only): calm canvas, status dots, fast launcher, filter search. Opt-in inspiration only.
- **Not for:** automated DOM gate checks or general component mapping

## Merged Pattern: reverse-engineered-notion-blank-page

### Reverse-Engineered Notion Blank Page

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (94).mp4`
(53.9s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola Notion blank page belum ada di indeks web designmotionhq.com/patterns (76 pattern, crawled 2026-12-25), posting IG/FB resmi tidak terindeks saat cek; video sumber primer, frame Notion-style page recreated. Frame starters Table/Board/List/Templates vs narasi table/board/template (List hanya frame). Konflik: placeholder pale vs keterbacaan/kontras (web Color Accessibility) dan hover-only actions vs hover-trap di mobile — keputusan kurasi owner. Tumpang tindih empty-states + command-palette (slash) + focus-states — keputusan kurasi owner.

### Rules

1. **focus-in-title-no-create.** new page opens with cursor already in the title, 0 clicks to type; no create button or document-name dialog before the first word.
2. **hover-actions-zero-chrome.** icon, cover and comment stay hidden until hover on the title (frame 0 chrome until hover); page opens with nothing between user and first word.
3. **one-grey-slash-hint.** body shows one grey line teaching the slash shortcut (Press '/' for commands); pressing slash opens every block type in a menu, no tutorial needed.
4. **pale-placeholder-gone-on-type.** placeholder grey is pale enough to never be mistaken for content and disappears when typing, so the field never looks filled.
5. **starters-vanish-first-key.** a few starting points wait under the cursor (frame Table, Board, List, Templates) and vanish on the first key/letter, page stays clean.

## Merged Pattern: reverse-engineered-raycast

### Reverse-Engineered Raycast

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (82).mp4`
(52.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola Raycast belum ditemukan di indeks web designmotionhq.com/patterns (search site: 2026-12-25 no results), posting IG/FB resmi versi ini tidak terindeks saat cek; video sumber primer. Frame: no spinner 40 ms, rows on screen 7 fresh 1/7 sampai 4/7, times seen 1/3/4/6/10, same keys same spot every row, dim black veil 60% context lost vs blur 20px context kept. Keputusan 2 progress line hanya narasi + checklist akhir (cached first, progress line, action bar, action panel, blur not dim), frame khususnya tidak tertangkap sheet. Tumpang tindih command-palette + search-experience-system + loading-states-system (stale vs skeleton) — keputusan kurasi owner.

### Rules

1. **cached-first-stale-first.** last results show up first (cached/stale first, no spinner, frame 40 ms, rows on screen 7); fresh results replace them row by row (fresh 1/7).
2. **progress-line-not-spinner.** thin progress line under search bar shows the work while fresh results load; no spinner blocking the list.
3. **action-bar-names-action-and-key.** bottom bar always names main action + key that runs it (Open Command Enter, Actions Command K); same keys same spot every row, read every time so shortcuts stick without tutorial (times seen 10).
4. **cmdk-second-palette.** Command K opens second palette/action panel on selected row (copy, paste, pin); every action lists its own shortcut so next time skip panel entirely.
5. **blur-not-dim.** window blurs desktop behind (frame blur 20px, context kept) instead of dimming (black veil 60%, context lost); still see which app is behind, list stays readable.

## Merged Pattern: reverse-engineered-airbnb-search

### Reverse-Engineered Airbnb Search

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (93).mp4`
(52.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola Airbnb search belum ada di indeks web designmotionhq.com/patterns (76 pattern, crawled 2026-12-25; web Search Experience System berdekatan), posting IG/FB resmi tidak terindeks saat cek; video sumber primer, frame menyebut Airbnb-style search recreated. Contoh frame: Port Alder, November 2026, Show 312 places, harga peta €96–€210 ilustratif. Tumpang tindih search-experience-system + stepper-wizard + date-pickers + filter-chips + sheet-modal-drawer — keputusan kurasi owner.

### Rules

1. **full-screen-sheet-one-task.** tapping the search pill opens a full-screen sheet covering the page: 1 screen = 1 task, nothing else competes for the thumb.
2. **one-step-folds-to-line.** where, when, who come one step at a time, never a long form; each finished step folds into one line that can be tapped again.
3. **live-count-on-button.** result count sits on the button and updates as filters change (frame Show 312 places); user sees what is left before committing.
4. **map-list-one-bottom-pill.** map and list sit behind one floating pill near the bottom in the thumb zone; thumb stays low, never travels to the top.
5. **recent-nearby-before-typing.** before typing, sheet shows recent searches and nearby places; most trips start with one tap, zero keystrokes, instead of a keyboard.

## Merged Pattern: reverse-engineered-revolut

> **Provenance notice:** Source `reverse-engineered-revolut` is audio-only without video frame verification; visual-only details remain unverified judgment.

### Reverse-Engineered Revolut Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (102).m4a`
(52.9s, designmotionhq) via faster-whisper transcript (audio only, no frames).

Notes / conflicts (owner curation decision): Audio saja narasi Prancis, TANPA frame — aturan visual-only tidak terverifikasi. Cross-check 2026-12-25: pola Revolut belum ada di indeks web designmotionhq.com/patterns (76 pattern, crawled 2026-12-25), posting IG/FB resmi versi ini tidak terindeks saat cek. Transkrip Prancis diterjemahkan apa adanya: solde texte le plus grand, signe moins/plus, écran récapitulatif destinataire/montant/arrivée, en attente puis terminé, bouton de blocage sur l'écran de la carte. Tumpang tindih billing-page-system (95) + destructive-actions (41, freeze satu tekan vs friksi) + number-formatting (58) — keputusan kurasi owner.

### Rules

1. **balance-largest-text.** your balance is the largest text on screen, so you check your money first; each transaction below is written smaller.
2. **signed-transactions.** each transaction says who you paid and how much with a minus sign; money coming in gets a plus, so a refund never looks like a payment.
3. **review-before-send.** before sending, a review screen recaps recipient, amount, and arrival time; a wrong name is caught there, before the money leaves.
4. **pending-then-completed.** after sending, the transfer shows as pending, then moves to completed; you never have to guess whether money left your account.
5. **freeze-on-card-screen.** if you lose your card, the freeze/block button sits right on the card screen; one press locks it, no digging through settings.
