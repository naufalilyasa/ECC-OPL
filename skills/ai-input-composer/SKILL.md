---
name: ai-input-composer
description: "AI prompt & chat composers (audio-only provenance): calm resting ring without border jump, send wakes on text, auto-grow up to ~5 lines, streaming stop state. Not for: generic form inputs."
scope: component
---

# AI Input Composer

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (86).m4a`
(35.6s, designmotionhq) via faster-whisper transcript saja.

Notes / conflicts (owner curation decision): Audio saja narasi Jerman, TANPA frame: aturan visual-only (ukuran ring, animasi tumbuh, ikon) tidak terverifikasi. Cross-check 2026-12-25: pola AI input/composer belum ada di indeks web designmotionhq.com/patterns (76 pattern, crawled 2026-12-25), posting IG/FB resmi tidak terindeks saat cek; audio sumber primer. Transkrip: weicher Fokusring Rand springt nicht; ein Buchstabe Senden-Button wacht auf (whisper 'Wachau' = wacht auf); Feld wächst nach oben Symbolleiste bleibt; Datei reinziehen hochgeladen kein Modalfenster; Senden wird Stopp während Antwort generiert; vier Ebenen jeder Zustand durchdacht. Tumpang tindih chat-ui-system (composer maks 5 baris) + file-upload-ux + focus-states — keputusan kurasi owner.

## Rules

1. **soft-focus-ring-no-jump.** starts calm: click in gets soft focus ring, border does not jump (kein Springen des Rands).
2. **send-wakes-on-first-letter.** type a single letter and send button wakes up — enabled state responds to first character, not before.
3. **grows-up-toolbar-stays.** while writing field grows upward and toolbar stays exactly where it is.
4. **drop-file-no-modal.** drag a file in and it uploads right there in the composer; no modal window.
5. **send-becomes-stop.** press send and button becomes stop while answer is generating; premium is in state details — four layers, every state considered.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** AI prompt & chat composers (audio-only provenance): calm resting ring without border jump, send wakes on text, auto-grow up to ~5 lines, streaming stop state. Not for: generic form inputs.
- **Not for:** standard form text inputs, search bars, or command palettes

## Provenance Notice (Audio-Only)

> Primary source is audio-only without frame verification. Visual-only rules are tagged `unverifiedVisual: true` and must not be promoted to hard `block` gates without frame/fixture verification.
