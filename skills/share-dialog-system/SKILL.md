---
name: share-dialog-system
description: "Share dialog system: split dialog two sections people invited on top anyone with link below never mix one list, every person role dropdown viewer commenter editor owner row locked nobody removes last owner, copy link primary button most shares pasted link not email invite, pending invites own state dashed avatar pending label resend never fake member row, link access anyone row turns amber says who can open toggle is security decision. Make sure to use this skill whenever building share/invite/permissions/link-access dialogs — even if user only says 'dialog share dokumen'."
---

# Share Dialog System Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (123).mp4`
(55.8s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola share dialog belum ada di indeks web designmotionhq.com/patterns; posting IG/FB resmi tidak terindeks saat cek. Frame: Share Q3 roadmap, People with access vs General access Anyone with the link, owner = locked, primary = copy link Link copied, pending row jun@inkfold.app Pending invite sent 2 days ago Resend pending != member, baris anyone amber, UX Engine /ux-audit $79. Tumpang tindih team-members-settings (116) soal pending + last owner, tapi permukaan dialog share dokumen vs halaman settings tim — merge vs pisah keputusan kurasi owner.

## Rules

1. **two-sections.** split the dialog in two: people you invited on top (frame People with access), anyone with the link below (frame General access); never mix them in one list
2. **role-per-person-owner-locked.** give every person a role dropdown, viewer commenter editor; the owner row stays locked (frame owner = locked) so nobody removes the last owner
3. **copy-link-primary.** make Copy link the primary button (frame primary = copy link, Link copied); most shares are a pasted link, not an email invite
4. **pending-own-state.** pending invites get their own state: dashed avatar, a Pending label, and a Resend action (frame invite sent 2 days ago, pending != member); never a fake member row
5. **public-link-amber.** when link access flips to anyone with the link, the row turns amber and says who can open it; that toggle is a security decision
