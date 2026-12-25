---
name: contrast-ratio
description: "Check contrast as a ratio not eye test, text against background 1 to 1 up to 21 to 1 light gray on white about 2 to 1 gone on phone in sun, body text 4.5 to 1 darken gray until checker passes, large text 24px or 19px bold 3 to 1, icons and input borders 3 to 1, placeholder is still text 4.5 to 1, solid grays not black at 50 percent transparency changes with background, text on artwork dark scrim check brightest spot, disabled buttons and logos exempt. Make sure to use this skill whenever picking text gray, muted/secondary text, placeholder, icon/border color, text on image — even if user only says 'teks abu mudanya kelihatan kok'."
---

# Contrast Ratio Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (106).mp4`
(72.2s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web resmi designmotionhq.com/patterns/color-accessibility (crawled 2026-12-25) cocok inti: contrast ratio, WCAG 4.5:1 body + 3:1 large, muted gray 1.5-2:1 gagal. Web menambah jangan encode meaning color alone + second signal icon/label untuk ~8% color vision deficiency; video menambah large=24px/19px bold, icons+input borders 3:1, placeholder 4.5:1, solid gray bukan black 50% (frame 3.9/3.8/1.2:1), scrim + cek brightest spot (frame placeholder 1.7:1), exempt disabled+logo. Posting IG/FB resmi versi ini tidak terindeks saat cek. Tumpang tindih disabled-buttons (51) soal exempt vs jelaskan alasan + form-field-states (8) — keputusan kurasi owner.

## Rules

1. **contrast-is-ratio.** contrast is a ratio, text brightness against its background, 1:1 up to 21:1; light gray on white sits near 2:1, fine on monitor gone on phone in sun — checker, not eye test.
2. **body-45.** body text needs 4.5:1; darken the gray until the checker passes, not until it looks fine.
3. **large-3.** large text, 24px or 19px bold, can drop to 3:1.
4. **icons-borders-3.** icons and input borders need 3:1 too, or the search field disappears.
5. **placeholder-is-text.** placeholder text is still text: 4.5:1 (frame 1.7:1 fails).
6. **solid-grays.** use solid grays, not black at 50%: transparency changes with every background (frame 3.9:1/3.8:1/1.2:1).
7. **scrim-brightest-spot.** text on artwork needs a dark scrim; check the ratio on the brightest spot.
8. **exempt-disabled-logos.** one exception: disabled buttons and logos are exempt.
