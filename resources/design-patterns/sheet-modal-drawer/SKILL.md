---
name: sheet-modal-drawer
description: "Modals, sheets & drawers (audio-only provenance): match surface to task, never stack two sheets (replace + back arrow), Escape/backdrop dismiss, focus trap. Not for: share/delete dialogs."
scope: component
---

# Sheet Modal Drawer

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (78).m4a`
(84.7s, audio saja narasi Jerman, TANPA frame, designmotionhq) via faster-whisper transcript.

Notes / conflicts (owner curation decision): Audio saja TANPA frame: aturan visual-only tidak terverifikasi. Cross-check 2026-12-25: web designmotionhq.com/patterns/modal-hierarchy (crawled 2026-12-25) sepakat modal full scrim satu keputusan kritis/destruktif, bottom sheet drag handle snap points halaman belakang sebagian terlihat, tanya does it block user; web menambah popover ~200px + drawer navigasi dims only area it covers. Konflik/ruang lingkup: audio drawer = sheet desktop 320px-40% form/list tetap terbaca vs web drawer = navigasi; snap peek/half/full, velocity dismiss, never stack tidak ada di web — keputusan kurasi owner. Posting IG/FB resmi tidak terindeks saat cek. Tumpang tindih destructive-actions + swipe-actions.

## Rules

1. **sheet-visible-modal-scrim.** sheet keeps page visible, modal hides page behind scrim; need order while editing address = sheet, need full stop like delete account = modal; that is whole decision.
2. **three-snap-points.** sheet never sits at random height: three snap points peek/half/full; peek shows summary, half gives form, full takes over for long content; release between two points snaps to nearest.
3. **velocity-not-distance.** swipe to close reads velocity not distance: short flick closes from anywhere, slow drag must cross midline; distance alone leaves sheet stuck.
4. **desktop-side-drawer-bounds.** on desktop sheet becomes side drawer: min 320px else form breaks, max 40% of screen else it becomes a page; list stays readable beside it.
5. **never-stack-sheets.** never stack two sheets: tap saved address in sheet, replace content and add back arrow; one sheet, one swipe to leave.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Modals, sheets & drawers (audio-only provenance): match surface to task, never stack two sheets (replace + back arrow), Escape/backdrop dismiss, focus trap. Not for: share/delete dialogs.
- **Not for:** Radix Dialog* sub-parts, destructive AlertDialogs, or tooltips

## Provenance Notice (Audio-Only)

> Primary source is audio-only without frame verification. Visual-only rules are tagged `unverifiedVisual: true` and must not be promoted to hard `block` gates without frame/fixture verification.
