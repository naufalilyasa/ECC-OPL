---
name: css-has-selector
description: "CSS has parent selector one line whole card reacts own checkbox plan has checked twenty years CSS looked down forward now looks up every browser since 2023 Chrome 105 Safari 15.4 Firefox 121, field has user-invalid border label icon turn at once no onChange no error state React browser knows email wrong form has user-invalid pay button grays, app has aside grid template columns 280px 1fr sidebar renders grid grows remove collapses layout follows DOM not boolean prop, plans has nth-child n+5 density compact quantity query fifth card tighten no counting JavaScript, body has dialog open overflow hidden scroll locks page dims opacity .4 close everything reverts no cleanup effect five selectors zero JavaScript. Make sure to use this skill whenever CSS :has parent selector styling parent dari child state DOM quantity query — even if user only says 'gimana styling card dari checkbox di dalamnya'."
---

# CSS Has Selector

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (66).mp4`
(78.7s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: designmotionhq.com/patterns/css-has-selector agrees all five selectors (web adds form opacity .4, :user-invalid vs :invalid timing so errors show after leaving field, do/don't list); IG/FB official posts not indexed. OVERLAP/CONFLICT: form-field-states + form-validation-timing (validation styling), disabled-buttons (pay button greys out vs tell user why disabled) — owner curation, do not silently pick.

## Rules

1. **parent-selector.** :has() is the parent selector: .plan:has(:checked) styles the whole card from its own radio/checkbox; for 20 years CSS only looked down and forward, now it looks up — every browser since 2023 (frame Chrome 105, Safari 15.4, Firefox 121, Edge 105).
2. **validation-without-handler.** .field:has(:user-invalid) { border-color: var(--error) } turns border, label and icon at once — no onChange, no error state in React, the browser already knows the email is wrong; escalate form:has(:user-invalid) and the pay button greys out with it (web: opacity .4).
3. **layout-follows-dom.** .app:has(aside) { grid-template-columns: 280px 1fr }: render a sidebar and the grid grows a column, remove it and the grid collapses — layout follows the DOM, not a boolean prop.
4. **quantity-query.** .plans:has(> :nth-child(n + 5)) { --density: compact }: four cards sit wide, a fifth arrives and all of them tighten — a quantity query in CSS, no counting in JavaScript (frame: children 4, --density wide).
5. **document-reacts-modal.** body:has(dialog[open]) { overflow: hidden } plus body:has(dialog[open]) .app { opacity: .4 }: scroll locks, page behind dims, the dialog itself does nothing; close it and everything comes back, no cleanup effect — 1 attribute, 2 rules.
