---
name: password-field-ux
description: "Password inputs & strength meters: show/hide eye toggle (accessible label), live requirement checklist (not vague bar only), allow paste & password managers. Not for: OTP or plain text inputs."
scope: component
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

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Password inputs & strength meters: show/hide eye toggle (accessible label), live requirement checklist (not vague bar only), allow paste & password managers. Not for: OTP or plain text inputs.
- **Not for:** generic text inputs, OTP codes, or login layout
