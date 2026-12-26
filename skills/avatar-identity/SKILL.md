---
name: avatar-identity
description: "User avatars & stacks: deterministic initials fallback, accessible alt/aria-label, overlap ~30% with 2px surface ring, +N overflow cap after 4. Not for: brand logos or icons."
scope: component
---

# Avatar Identity

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook.mp4` (57.2s, designmotionhq, versi Desember 2026) via faster-whisper transcript + frame inspection. Cross-verified same day against the official @designmotionhq Instagram and Facebook posts of the same video (posted 2026-12-24): all five rules and numbers match. Not present in designmotionhq.com/patterns (76 patterns checked 2026-12-25). Caution: the creator's older August 2026 avatar video uses a different system (presence ring, sizes 24/32/48) — this skill follows the December version; do not merge the two.

## Five rules

1. **Initials, hashed color.** No photo means two initials on a color picked from a hash of the name, from a fixed palette (video shows 8 fixed colors), so the same person keeps the same color everywhere. Never a grey silhouette.
2. **Circles for people, rounded squares for teams.** Person avatars are circles; team/workspace avatars are rounded squares. Shape alone tells who is who.
3. **Stack at 30%, ringed.** In an avatar stack, overlap faces by about 30% with a 2px ring in the page/background color. After four faces, show `+N`.
4. **Status dot, a quarter.** Presence dot is 25% of the avatar width, bottom-right, with the same 2px ring.
5. **Four sizes, fixed.** Use a fixed scale: 24, 32, 40, 64px. Initials at about 40% of the diameter.

## Notes

- Hash color must be deterministic across sessions/devices: hash the stable name/id, map into the fixed palette, never random per render.
- The `+N` overflow is itself an avatar-sized element in the stack, not plain text beside it.
- Ring color follows the surface the stack sits on, not a fixed white.


## Gabungan kurasi 2026-12-26: avatar-fallback

Owner menyetujui paket kurasi Lyra 2026-12-26: `avatar-fallback` merge ke `avatar-identity` (kanonis). Bila angka bertabrakan, aturan `avatar-identity` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

# Avatar Fallback

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (59).mp4`
(53.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pattern NOT in designmotionhq.com/patterns index (76 patterns) at check; IG/FB official posts not indexed. Video is primary source. CONFLICT with avatar-identity (Facebook.mp4, Dec 2026 version): this earlier version uses presence RING vs Dec status dot 25% bottom-right; three sizes 24/32/40 vs Dec four 24/32/40/64; generic icon last resort vs Dec never grey silhouette; no person-circle/team-square shape rule; stack cap unspecified (narration spill +3, frame summary +1) vs Dec after four faces +N. Frame examples: Sarah Chen hash 0x629b2403 %6=1 #0EA5E9, initials shown 48/32/24px drop to one at 16px, 7 members. Merge vs keep separate — owner curation, do not silently pick.

## Rules

1. **fallback-chain.** image first, initials when it fails, generic icon last resort; never a broken square — degrade, don't break.
2. **deterministic-color.** generate background color from name itself via hash (frame Sarah Chen 0x629b2403 %6=1 #0EA5E9); same person same color every screen forever, no random palette.
3. **two-initials.** two initials by default first+last name, drop to single letter only at tiny sizes (frame 16px); JD reads as person, lone J reads as bug.
4. **overlap-cap.** overlap avatars to show group, cap the row and spill rest into +N (narration +3, frame summary +1 — cap count unspecified).
5. **status-on-ring.** ring around avatar shows who's online; status lives on the ring, never a second badge.
6. **three-sizes.** pick three sizes and stop: 24 lists, 32 headers, 40 profiles; three tokens, nothing between.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** User avatars & stacks: deterministic initials fallback, accessible alt/aria-label, overlap ~30% with 2px surface ring, +N overflow cap after 4. Not for: brand logos or icons.
- **Not for:** product icons, logos, or image galleries
