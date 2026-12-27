---
name: hicks-law
description: "UX cognitive psychology principles (Hick, F-pattern, Serial Position, Peak-End, Zeigarnik, Honest Promo): reduce choice overload, ethical urgency, memorable completion. Opt-in judgment only."
scope: style-preset
---

# Hick's Law Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (105).mp4`
(71.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola Hick's law belum ada di indeks web resmi designmotionhq.com/patterns (76 pattern, crawled 2026-12-25), posting IG/FB resmi versi ini tidak terindeks saat cek; video sumber primer. Frame: grafik decision time 1/2/4/8/12 each doubling one step slower, toolbar akhir Crop/Adjust/Filters/Erase/More, More tools grup EDIT Rotate/Flip/Stickers/Text/Markup + ADJUST Light/Auto/Contrast, shortcut Cmd+R, UX Engine $79. Catatan: keep four (narasi) vs three to five (narasi berikut) — rentang, bukan angka tunggal. Tumpang tindih navigation-patterns (9) + context-menu (40) + command-palette (29) — keputusan kurasi owner.

## Rules

1. **doubling-slower.** Hick's law: the more equal choices you show, the longer people take to pick one; decision time grows with every doubling of options (frame 1/2/4/8/12, 12 icons feel slow before anyone taps).
2. **daily-tools-only.** stop showing every tool, keep four — the tools people use every day, three to five of them; count what they tap, not what you shipped.
3. **one-accent.** give one action the accent, the rest stay quiet, so the eye lands on the first try.
4. **label-every-icon.** put a word under every icon: a label turns a guess into a glance (frame Crop/Adjust/Filters/Erase/More).
5. **rare-behind-more.** move rare tools behind More: rotate, flip, stickers stay one tap away, never in the way.
6. **group-by-job.** group what is left by job, edit then adjust (frame EDIT/ADJUST); two short groups read faster than one long row.
7. **experts-shortcuts.** one exception, experts: give them shortcuts so they skip the menu entirely (frame Cmd+R).

## Trigger Scope & Boundaries

- **Scope:** `style-preset`
- **Use for:** UX cognitive psychology principles (Hick, F-pattern, Serial Position, Peak-End, Zeigarnik, Honest Promo): reduce choice overload, ethical urgency, memorable completion. Opt-in judgment only.
- **Not for:** automated DOM/CSS gate checks or component pattern-mapping

## Merged Pattern: f-pattern-scanning

### F-Pattern Scanning Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (131).mp4`
(53.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola F-pattern belum ada di indeks web 76 pattern (Visual Hierarchy berdekatan); posting IG/FB resmi tidak terindeks saat cek. Frame: 232 users 2006, answer line 1, first 2 words the key, left 69% | right 30% (narasi 69% left half 2010, frame right 30% jumlah 99% pembulatan), break every 3. Klaim Nielsen 232/69% dari kreator, belum diverifikasi independen di run ini. Tumpang tindih serial-position + visual-weight-balance + line-length-readability — keputusan kurasi owner.

### Rules

1. **scan-in-f.** they scan in an F, two sweeps across the top then one down the left side (Jakob Nielsen tracked 232 users in 2006)
2. **key-first-two-lines.** put the key message in the first two lines (frame answer: line 1): the second sweep is already shorter than the first
3. **two-key-words-first.** start every heading with its two most informative words (frame first 2 words: the key): lower down, the left edge is all that gets read
4. **left-half-69.** in 2010 users spent 69% of their time on the left half of the page (frame left 69% | right 30%): keep secondary content on the right
5. **break-every-3-to-4.** break the F with a heading or a visual every three to four paragraphs (frame a break every 3): each break restarts a horizontal sweep

## Merged Pattern: serial-position

### Serial Position

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (12).mp4`
(45.0s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/serial-position — all three applications
match the web page (navbar logo first/CTA last, landing strongest USP
first/strongest proof last, onboarding slide 1 hooks/slide N pays off).
The official Instagram/Facebook posts of this version were not found
indexed via browser search on 2026-12-25; the owner's Facebook
download is the primary source.

Frame-only numbers (not in narration, not on web): 9-item recall peaks
88% first / 78% last; navbar demo logo 89% primacy, middle nav items
12% (skipped), CTA 76% recency. Treat as illustrative creator figures,
not verified study data. Narration says items 2–8 vanish; frame labels
middle #2–#8. No rule conflict with existing candidates; overlaps
navigation-patterns (navbar ordering) as a psychology layer on top of
the structural nav rules — curation decision for owner.

### Rules

1. **Strongest first, strongest last.** First slot = primacy, last
   slot = recency; the middle is the skipping zone. Put weakest
   content in the middle, never bury the gold there.
2. **Navbar: logo first, conversion CTA last.** The five links between
   them mostly won't be recalled — order middle links by weakness,
   strongest links at the edges.
3. **Landing page: strongest USP first, strongest proof last**
   (testimonial, logo wall, founder note / case study). Middle
   sections are filler territory.
4. **Onboarding: slide 1 hooks, slide N pays off.** Middle slides get
   scrolled past — move filler to the middle, magic to the bookends.
5. **Item order is a design decision.** Anything important dropped
   into the low-recall middle quietly loses impact; never order
   arbitrarily assuming equal recall.

## Merged Pattern: peak-end-rule

### Peak-End Rule

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (14).mp4`
(42.1s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/peak-end-rule — all core rules match the web
page (peak+end stored, one delight outweighs five neutral steps, joyful
ending beats cold confirmation, error ending tanks memory, concentrate
effort on peak and end). The official Instagram/Facebook posts of this
version were not found indexed via browser search on 2026-12-25; the
owner's Facebook download is the primary source.

Creator figures unverified: +40% recall / memory 94 vs 58 (joyful vs cold
ending), memory 22/100 after payment-failed ending — illustrative numbers
from frames, not cited studies. Overlaps serial-position (recency) and
zeigarnik-effect as a psychology layer; also error-states for the bad
ending — precedence is an owner curation decision.

### Rules

1. **Memory = peak + end, not average.** Average, time spent, and effort
   are struck through in the frame; a 2-second flow and a 2-day vacation
   use the same wiring.
2. **Plant one intentional peak.** The aha moment (filters click), a
   shipping date beating expectation, a surprise upgrade / free express
   shipping. One delight beats five neutral interactions — one is enough.
3. **Polish the end.** Same 60-second identical form/loading: confetti /
   "You're all set!" ending rates ~40% higher in memory (94 vs 58) than
   a cold "Order placed." that just stops. Audit the final interaction
   of every flow; it weighs heaviest.
4. **The rule cuts both ways.** Perfect onboarding ending in a payment
   error: users only remember the error, the 99% that worked is gone
   (memory 22/100). Never let a flow end on friction/error/cold dead-end.
5. **Concentrate effort, don't spread it evenly.** Forget the average;
   budget goes to the peak and the end first.

## Merged Pattern: zeigarnik-effect

### Zeigarnik Effect

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (13).mp4`
(44.1s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/zeigarnik-effect — core rules match the web
page (80% meter pull, leave one box unchecked, profile-completion
meters, outcomes-not-chores catch, open loop → pull → return). The
official Instagram/Facebook posts of this version were not found
indexed via browser search on 2026-12-25; the owner's Facebook
download is the primary source.

Discrepancies for owner curation: narration says onboarding checklists
leave "one or two items unchecked", frame + web say leave exactly 1
box unchecked. Narration claim "up to twice as long in active memory"
vs frame graphic "recalled 11x" (completed 0x) — creator figures,
unverified. Overlaps empty-states / onboarding-adjacent patterns as a
psychology layer; precedence undecided.

### Rules

1. **Don't close the loop — leave it open.** Unfinished tasks are open
   loops in active memory (creator claim: up to 2x longer than
   completed); 100% complete is forgotten, 80% nags.
2. **Onboarding checklist: leave 1 box unchecked** (narration variant:
   1–2). The visible gap pulls users back daily; a fully checked list
   gives no return reason.
3. **Profile meter at ~80% with a concrete next step** — LinkedIn
   "add 3 more skills" is a deliberate trigger, not a suggestion.
   Keep the remaining percentage salient.
4. **Outcomes, not chores.** The effect only fires for tasks the user
   actually wants to finish (course progress toward a cert = right
   fit). A 30% bar on a marketing email is friction/noise, not
   motivation — never manufacture progress on chores.

## Merged Pattern: honest-promo-dark-patterns

### Honest Promo Dark Patterns Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (113).mp4`
(56.0s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola ini belum ada di indeks web designmotionhq.com/patterns saat cek, posting IG/FB resmi tidak terindeks; web resmi UX Engine $79 cocok frame promo $79 lowest price of last 30 days -> $59. Frame: $149/$298 -50%, price history $149 1mo ago spike $298, timer 10:00 reset 09:59, SAVE50 expires at midnight, Only 3 left every visitor all week, UX Engine Solo $59 Friday to Monday narasi. Klaim hukum EU dari kreator, belum diverifikasi independen — keputusan kurasi owner.

### Rules

1. **real-old-price.** old crossed-out price must be real: in the EU the old price must be the lowest one from the last 30 days; never raise price a week before sale so crossed-out number was never real
2. **timer-reaches-zero.** countdown must reach zero: never reset to 10 minutes on reload; timer that never gets to zero only pressures buying before comparing, EU law bans that per creator
3. **promo-code-really-expires.** promo code expiring tonight must really expire: same code must not come back tomorrow morning with same banner
4. **real-stock-count.** only-3-left badge only when real: real stock count drops when people buy, show it only when it does; never same 3 for every visitor all week
5. **real-promo-example.** make real promos: state lowest price of last 30 days and real window (frame $79 lowest -> $59, Friday to Monday)
