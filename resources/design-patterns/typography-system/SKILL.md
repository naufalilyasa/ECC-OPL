---
name: typography-system
description: "Typography system: 1.25 scale, 2-3 weights (400/600 core), heading/body leading & tracking, 45-75ch measure, font pairing, tabular numerals. Not for: table layout or icon sizing."
scope: global-foundation
---

# Typography system

Make the content feel deliberately typeset and make the interface easier to use. Work from the reader's task, actual copy, language, and brand. An uncommon font is an option, not a quality test. Google Fonts is the default source for new fonts; preserve user-specified or established brand fonts unless replacement is requested.

## Start with the work in front of you

For an existing site, inspect its implementation and rendered pages before prescribing fonts. Identify the current families, loaded files and weights, role tokens, text widths, spacing, and representative components. If only a screenshot is available, separate visible observations from implementation guesses; do not claim to know the font, DOM semantics, network behavior, or accessibility from pixels alone.

For a new experience, infer the brief from available context: audience and reading task; product versus marketing surfaces; desired tone; content density; actual languages; technical constraints. Ask only when a missing answer materially changes the work. When proceeding with an assumption, state it briefly.

Respect scope: a typography repair normally changes type, text measure, rhythm, and the component dimensions needed to accommodate those changes. Preserve product behavior, copy, navigation, brand colors, and unrelated layout unless the request authorizes broader changes. Do not rewrite content just to fit a font.

## Choose the appropriate references

- **Choosing a direction or repairing generic styling:** read [selection-and-audit.md](references/selection-and-audit.md).
- **Selecting actual families:** read the relevant contexts in [pairings.md](references/pairings.md). Treat the recipes as curated starting points; preview them with the project's content.
- **Defining sizes, hierarchy, responsive behavior, or accessibility:** read [typography-systems.md](references/typography-systems.md).
- **Loading or implementing fonts:** read [font-engineering.md](references/font-engineering.md).
- **Working outside Latin text:** read [multilingual.md](references/multilingual.md) before choosing families or applying tracking.
- **Checking capabilities, generating a load URL, or previewing recipes:** read [tooling.md](references/tooling.md). The verified catalog is [font-catalog.json](references/font-catalog.json); load only the needed records, not the entire dataset by default.

## Build a system, not a font collection

1. **Choose the text foundation.** Test body and UI candidates using a real paragraph, labels, numbers, and a narrow component. Look for readable character distinctions, usable weight/style coverage, correct script support, suitable width, and tone. A display face does not establish that its paragraphs or controls will work.
2. **Give every family a job.** One versatile family can serve the whole product. Two families are a useful starting budget when display and text need different voices. Add a third only for a concrete role such as code or a required script; this is a complexity heuristic, not a standard or hard cap. A fallback family is not another branding voice, but its metrics still matter.
3. **Choose a relationship.** Contrast one or two meaningful traits—construction, width, stroke contrast, texture—while keeping the overall tone and apparent scale compatible. Related serif/sans families are another valid approach. Same-category pairings can work if their distinct roles are perceptible. “Serif plus sans” alone is not a rationale.
4. **Assign semantic roles.** Map the roles the content needs: display, page title, section title, card title, lead, body, label, caption, data/code. Each role specifies family, weight, size behavior, line height, tracking, and measure where relevant. Do not invent a separate size or font for every element. Visual role classes are independent of correct HTML heading levels.
5. **Tune in context.** Match apparent size and texture optically, not by identical CSS numbers. Adjust measure and paragraph rhythm together. Preserve a readable body anchor on mobile; reduce headline drama before reducing text legibility. Apply tracking by face, role, and script, not globally.
6. **Implement and inspect.** Load only used families, weights, styles, and appropriate subsets. Confirm exact Google family names and capabilities, and inspect the actual delivered font when a feature matters. Consolidate existing tokens/loaders instead of stacking new ones. Compare representative pages at wide and narrow widths, with loaded and fallback fonts.

## Distinction without a new template

Find an observable problem: weak hierarchy, inappropriate tone, cramped paragraphs, indistinguishable labels, oversized repeated headlines, monotonous emphasis, unreliable numerals, or too many unassigned styles. Fix that problem directly. Avoid substituting one fashionable pairing across every domain.

For an open-ended brief, compare two or three materially different directions using the same real copy. For a specific edit or an established identity, skip unnecessary alternatives. Select the direction that best supports the content; do not present subjective taste as scientific proof. A dense application can gain character through proportions, rhythm, and consistent emphasis while keeping a familiar family.

## Verification that changes the outcome

Check representative text at its real sizes and widths: a long title, body paragraph, navigation, form label and error, button, price/table, and required scripts. Verify real font loading, available weight/style, line breaks, character coverage, and interactions. Use browser automation if available; otherwise provide the implementation and explicitly identify unverified rendering checks.

For web work, preserve semantic headings and labels, text resizing, reflow, text-spacing overrides, and contrast. The detailed reference distinguishes WCAG requirements from starting values. Neither a `clamp()` formula nor a contrast calculation alone establishes accessibility.

When a visual test fails, change the smallest relevant decision and retest the affected context. Stop when the requested scope works and remaining checks are clear; do not keep collecting fonts without a design reason.

## Deliver

Complete the requested implementation when files or tools are available. Report the selected families and their roles, why they fit this content, what changed, and what was actually verified. Include reusable tokens and the loading strategy when relevant. For a recommendations-only request, provide a concise implementable specification. Mention material limitations, not an exhaustive process log.

## Gabungan kurasi katalog

Curated pattern distillation merged alongside existing `typography-system` guidance (existing typography workflow & references remain authoritative).

### Typography System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (71).mp4`
(84.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pattern not yet in designmotionhq.com/patterns index (76 patterns, checked 2026-12-25); IG/FB official posts not indexed — video is primary source. Frame: container 1400px, measure 66ch, characters per line 166 -> 66, comfort band 45-75; tracking body 16px stays 0, label 13px uppercase below 16px +0.05em, title 32px above 24px -0.02em. CONFLICTS: two weights 400/600 vs web Visual Hierarchy 800/400/300; heading tracking -2% above 24px vs reverse-engineered-linear 13px text -0.01em; tabular figures overlaps number-formatting/data-table-system — owner curation, do not silently pick.

#### Rules

1. **five-sizes-one-ratio.** five sizes max from one ratio, 1.25, never handpicked pixels — eleven sizes collapse to five.
2. **three-inks.** three text colors do more than ten sizes: primary, secondary, muted; color ranks inside a line, size ranks between blocks.
3. **two-weights.** two weights do all the work, 400 and 600: regular for reading, semibold for scanning — when everything is bold, nothing is.
4. **leading-against-size.** line height moves opposite to size: 1.1 on headings, 1.5 on body; the same value everywhere is the AI-made tell (frame size up, leading down).
5. **tracking-extremes.** letter-spacing tightens above 24px by -2% (-0.02em), small uppercase labels open up +5% (+0.05em, frame label 13px below 16px); body text stays at 0 — tracking is for the extremes, not reading sizes.
6. **cap-the-measure.** body text stays between 45 and 75 characters per line (frame container 1400px, measure 66ch, 166 -> 66 chars); cap the measure, not the container.
7. **tabular-figures.** numbers in tables, prices, and timers use tabular figures (font-variant-numeric: tabular-nums), otherwise the column wobbles on every update.

## Role-Bound Font Floor (Anti-Font-Mini)

- **Never shrink to `10–11px` or disguise prose as `caption`:** Do not drop visible UI text below `12px`, and do not style description sentences, alert banners, or subtitles as `caption`/`meta` to avoid wrapping or overflow. Fix overflow with layout, grid, or column structure — never by shrinking letters.
- **Enforce floors by surface profile:**
  - `app-dashboard`: `body` / alert / description / sidebar labels `>= 14px`, dense table cells `>= 13px`, short 1–2 word meta (badges, tags, table headers, timestamps) `>= 12px`.
  - `landing-editorial`: `body` / prose `>= 16px`, hard visible floor `>= 12px`.
- **Preserve brand fonts:** `/typography` keeps the project's existing brand font families unless the owner explicitly requests a replacement.

## Trigger Scope & Boundaries

- **Scope:** `global-foundation`
- **Use for:** Typography system: 1.25 scale, 2-3 weights (400/600 core), heading/body leading & tracking, 45-75ch measure, font pairing, tabular numerals. Not for: table layout or icon sizing.
- **Not for:** table-specific layout, icon sizing, or color contrast

## Owner Decisions (2026-12-26)

- **Decision 13A (Owner-approved 2026-12-26):** Default UI apps use `2–3` weights (`400`/`600` core, optional `700` display/marketing). Tracking: `0` on body, `-0.02em` on headings `>24px`, `+0.05em` on uppercase labels `<16px`. Tight `-0.01em` tracking on `13px` text applies ONLY when `reverse-engineered-linear` preset is active in `DESIGN.md`.

## Merged Pattern: line-length-readability

### Line Length Readability Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (114).mp4`
(58.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola ini belum ada di indeks web designmotionhq.com/patterns saat cek, posting IG/FB resmi tidak terindeks. Frame: contoh buruk 128 chars, baik 65 chars skala 45-75, p{max-width:65ch}, line-height 1.4 buruk 75 chars/line, text-align justify buruk vs left, WCAG 1.4.8 not justified, mobile padding 0 = 43 chars buruk, UX Engine /ux-audit $79->$59 until Monday 30/11 23:59 Paris. Tumpang tindih typography-system + type-scale-ratio line-height — keputusan kurasi owner.

### Rules

1. **45-to-75-chars.** keep body lines between 45 and 75 characters, about 65 is the sweet spot; eye jumps back to next line without getting lost (frame bad 128 chars)
2. **limit-text-not-page.** set max-width:65ch on the text, not the whole page; layout stays wide, paragraph stays readable
3. **long-lines-more-air.** longer lines need more line height: at 75 characters go from 1.4 to 1.6 so eye finds next line again
4. **align-left.** align body text left; justified text on web stretches spaces and opens rivers of white (frame WCAG 1.4.8: not justified)
5. **mobile-16px-sides.** on mobile screen does the work: keep 16px padding on each side so lines never touch the edge (frame padding:0 bad)

## Merged Pattern: type-scale-ratio

### Type Scale Ratio Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (112).mp4`
(58.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola type-scale ini belum ada di indeks web designmotionhq.com/patterns saat cek (web Visual Hierarchy berdekatan: primary ~2x body, weight 800/400/300), posting IG/FB resmi tidak terindeks. Frame: skala 16/20/25/31/39, contoh buruk 7 sizes dan 16/17/20/22/23px, 400 Regular 600 Semibold, UX Engine /restyle $79. Konflik: frame label h1{line-height:1.5} p{line-height:1.5} vs narasi heading ~1.2 body ~1.5; dua weight 400/600 cocok typography-system (71) vs font-from-product-world (98) 400/700 vs Visual Hierarchy web 800/400/300 — keputusan kurasi owner.

### Rules

1. **one-ratio-multiply.** pick one ratio and multiply: 16px body x1.25 = 20, 25, 31, 39; stop picking font sizes by eye
2. **five-sizes-max.** four or five sizes per screen are enough (frame Five sizes max, 7 sizes bad); two sizes 1px apart do not read as hierarchy, they read as a mistake
3. **body-starts-16.** body text starts at 16px on the web (frame p{font-size:16px}); anything smaller is for labels and captions, never for paragraphs
4. **line-height-shrinks.** line height shrinks as size grows: about 1.5 for body text, about 1.2 for headings or big titles fall apart
5. **two-weights.** two weights are enough: 400 Regular for text, 600 Semibold for what leads; size and weight together already carry the hierarchy

## Merged Pattern: ui-font-selection

### UI Font Selection

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (96).mp4`
(58.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola font selection belum ada di indeks web designmotionhq.com/patterns (76 pattern, crawled 2026-12-25; web Data Table sepakat tabular figures), posting IG/FB resmi tidak terindeks saat cek; video sumber primer. Frame lisensi: Geist/IBM Plex Sans/Manrope SIL OFL, Satoshi Fontshare free license no redistribution (fonts/ 4 files shared ditolak). Contoh frame Tallyroom $48,210/1,284/3.6%, Manrope border-radius 16px (8-16) hanya frame. Tumpang tindih typography-system + number-formatting + font-from-product-world (98) soal Inter/default generik — keputusan kurasi owner.

### Rules

1. **inter-safe-but-generic.** Inter is the safe default with every weight and tabular figures, but so many products ship it that the dashboard reads as generic / seen it before.
2. **geist-technical-mono-pair.** Geist (Vercel, SIL OFL) is tighter and more technical; pair Geist for UI text with Geist Mono for IDs/code so they match the screen (frame acc_7f3k2).
3. **plex-dense-enterprise.** IBM Plex Sans (SIL OFL) has more character and holds up in dense enterprise tables because each letter stays distinct at small sizes.
4. **manrope-consumer-friendlier.** Manrope (SIL OFL) is rounder and friendlier for consumer products; the same numbers feel softer, fitting budgeting or fitness apps.
5. **satoshi-premium-no-redistribution.** Satoshi is geometric with a premium landing-page feel, free for commercial use on Fontshare, but the font files cannot be shared/redistributed.
6. **tabular-or-it-wobbles.** before picking, check the numbers in your table: if digits are not tabular the columns wobble when a value changes; set font-variant-numeric: tabular-nums so the edge stays put.

## Merged Pattern: font-from-product-world

### Font From Product World

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (98).mp4`
(53.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola ini belum ada di indeks web designmotionhq.com/patterns (76 pattern, crawled 2026-12-25; web De-AI Landing Hero sibling), posting IG/FB resmi tidak terindeks saat cek; video sumber primer. Contoh frame Northside Cycles: bank Lora wrong world, fintech Montserrat, workshop Bricolage sturdy warm; skala 40/700, 24/700, 18/400, 14/400; link bricolage-grotesque woff2 display=swap. Konflik/tumpang tindih: dua weight 400/700 di sini vs typography-system (71) 400/600; default system-ui di sini vs Inter generik ui-font-selection (96); sibling de-ai-dashboard/landing/pricing — keputusan kurasi owner.

### Rules

1. **default-stack-same-template.** most generated apps ship the same default font stack (frame system-ui, sans-serif x3), so the screen looks like a starter template people recognize before reading a single booking.
2. **font-from-product-world.** pick a font from the product's world: a repair shop should not sound like a bank; for bike repair bookings use a sturdy, warm face like a workshop sign (frame Bricolage Grotesque, not bank Lora / fintech Montserrat).
3. **load-it-for-real.** load the font for real (frame woff2 link, display=swap) so every visitor's browser downloads the same font; skip it and the fallback ships while your own machine hides it because the font is installed locally.
4. **one-family-two-weights.** keep one family with two weights (frame 400/700) and build hierarchy from size and weight: shop name 40/700, next repair 24/700, name 18/400, time 14/400; never three fonts on one screen.
