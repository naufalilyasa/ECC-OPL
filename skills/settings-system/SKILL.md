---
name: settings-system
description: "Account, workspace & team member settings: grouped scannable sections, instant-vs-explicit save clarity, role/pending-invite rows, last-owner protection, isolated danger zone. Not for: billing pages."
scope: flow-template
---

# Settings System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (46).mp4`
(54.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-verified designmotionhq.com/patterns/settings-system 2026-12-25: all rules match; web adds advanced collapse explicitly (also narration), examples differ (web twenty rows/six nested menus vs video 40 settings/three levels deep) — illustrative, not rule conflict. Frame-only: type to filter enter to jump, 2 modified, font 14->16px, unsaved changes save bar. IG/FB official posts not indexed 2026-12-25. Overlaps destructive-actions + toggle-anatomy + search-experience-system — owner curation.

## Rules

1. **apply-model.** match blast radius: toggles instant, identity explicit save bar + cancel.
2. **group-task.** group by task not table/org chart; hide advanced behind one click.
3. **searchable.** one search finds setting three levels deep; highlight match show path, type filter enter jump.
4. **modified-reset.** every changed setting dot/bar + per-setting reset; undo one click.
5. **danger-zone.** destructive quarantine red border bottom; type exact name, button dead until matches.

## Trigger Scope & Boundaries

- **Scope:** `flow-template`
- **Use for:** Account, workspace & team member settings: grouped scannable sections, instant-vs-explicit save clarity, role/pending-invite rows, last-owner protection, isolated danger zone. Not for: billing pages.
- **Not for:** billing pages or individual toggle switches

## Merged Pattern: team-members-settings

### Team Members Settings Rules

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (116).mp4`
(78.3s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola team members belum ada di indeks web designmotionhq.com/patterns (76 pattern; Settings System web berdekatan tapi soal apply model/grouping, bukan invite/seat/role), posting IG/FB resmi tidak terindeks saat cek. Frame: pending section, seat limit reached buruk vs 8 of 10 seats, role Owner/Admin/Member tanda tanya who sees billing/who can delete, last active 2 hours/Yesterday/3 days/3 months paid seat, Remove Owen Tak? 12 projects move to you, pending invites 3 links expire after 7 days expires in 1/5 days expired 94 days resend, last owner tooltip You're the only owner transfer ownership first, UX Engine /ux-design $79. Tumpang tindih settings-system (46) + destructive-actions + dropdown-design — keputusan kurasi owner.

### Rules

1. **pending-own-section.** pending invites get their own section with their age and a rescind button; mixed into members table they look like people who already joined
2. **seats-next-to-invite.** put seat count right next to Invite button (frame 8 of 10 seats) so people see it before they hit the limit, instead of after (frame seat limit reached)
3. **one-line-per-role.** each role in dropdown gets one line on what it can do; Admin/Member mean nothing until you say who sees billing and who can delete the workspace
4. **last-active-relative.** show last active in relative time; 3 months ago on a paid seat tells you someone is paying for a person who left
5. **remove-in-row-menu.** Remove lives in the row menu, never a button on every line; its confirm says what happens to that person's projects (frame 12 projects move to you) so nobody loses work by surprise
6. **invites-expire-7d.** give every invite an expiry, 7 days is common; row shows when it expires so an old link never lets a stranger in months later
7. **last-owner-stays.** last owner can never be demoted (owner_count >= 1); disable the control and add tooltip that says why, so they transfer ownership first
