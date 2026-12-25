---
name: live-cursors
description: "Live Cursors — multiplayer presence is a system: server sends 10 positions a second screen draws 60 interpolation fills gaps cursors glide not teleport, every user color hash from ID same person same color every session deterministic no server coordination, avatar stack three faces then +5 counter feel the room before reading names, selection lock element glows editor color one shape one editor conflict prevented before exists, follow mode click avatar viewport follows their pans zooms live review without screen share. Make sure to use this skill whenever designing collaborative canvas multiplayer presence live cursors follow mode — even if user only says 'canvas kami mau lihat kursor teman'."
---

# Live Cursors

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (42).mp4`
(50.7s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/live-cursors (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all five rules. Frame-only: hash(user_id)->hue example #14B8A6, deterministic no server coordination, presence example 8 online. Overlaps avatar-identity (hash color + avatar stack overflow) — owner curation boundary presence vs identity.

## Rules

1. **interpolation.** server ~10 positions/s, screen 60fps, interpolate gaps so cursors glide not teleport.
2. **identity-color.** color hashed from user ID; same person same color every session.
3. **presence-stack.** avatar stack 3 faces then +5 overflow counter before anyone speaks.
4. **selection-lock.** selected element locked outlined in editor color; one shape one editor.
5. **follow-mode.** click avatar binds viewport to theirs: pans and zooms live.
