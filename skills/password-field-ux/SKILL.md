---
name: password-field-ux
description: "Password field UX — eight characters one symbol still weak, strength is entropy not checkboxes (length beats symbols: 23-char passphrase 73 bits/3 centuries vs complex short 28 bits/2 hours in source example), show requirements checklist while typing ticking green before submit never rules-after-submit, live strength meter growing bar coaches almost, eye toggle for masked-dot typos and never block paste so password managers fill stronger, offer one-tap generated unique saved password zero typing/weak/reuse. Make sure to use this skill whenever building or reviewing sign-up, login, password fields — even if user only says 'password kami wajib simbol tapi tetap lemah' or 'paste password kami diblokir'."
---

# Password Field UX

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (32).mp4`
(57.1s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/password-field-ux — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all six insights. Frame-only examples: P@ssw0rd! 28 bits/crack 2 hours vs wrong-mango-battery-sky 23 chars zero symbols 73 bits/3 centuries; checklist 1 uppercase, 8+ characters, 1 number, 1 symbol; pasted 22 chars unique. Internal tension: checklist still enforces uppercase/number/symbol while entropy rule says length beats symbols — owner curation. Overlaps form-field-states + form-validation-timing (live checklist is exception to validate-on-blur) — owner curation.

## Rules

1. **entropy.** strength is entropy not checkbox tally; length beats symbols.
2. **checklist.** requirements checklist while typing, ticks green before submit; never reveal rules only after submit.
3. **meter.** live strength meter growing bar coaches in real time.
4. **reveal.** eye toggle to unmask; masked dots cause typos.
5. **paste.** never block paste; password managers fill stronger passwords.
6. **generated.** offer one-tap generated unique saved password; zero typing weak reuse.
