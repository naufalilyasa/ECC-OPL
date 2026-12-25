---
name: voice-note-recorder
description: "Hold to record slide to cancel voice note, feedback before first word timer starts same frame and button swells past the thumb so she knows it hears her, slide left past a fixed line hint becomes trash can letting go deletes instead of sending, slide up to lock for long message thumb free stop button replaces gesture nothing ends by accident, waveform moves with voice flat line means muted mic warn after no sound 2 seconds with unmute, playback bubble shows length and waveform drag to seek bars fill speed 1.5x. Make sure to use this skill whenever designing or reviewing voice note, hold to record, audio message, mic gesture — even if user only says 'voice note-nya gimana'."
---

# Voice Note Recorder

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (81).mp4`
(53.6s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: pola voice note belum ditemukan di indeks web designmotionhq.com/patterns (search site: 2026-12-25 no results), posting IG/FB resmi versi ini tidak terindeks saat cek; video sumber primer. Frame: timer+swell same frame before a sound, under thumb vs past thumb, drag distance release delete, locked 0:43/0:50 long message vs hold short, no sound for 2 seconds your mic looks muted + Unmute, playback position 1:00 speed 1.5x time left 0:15, chapter 0:42/0:52. DUPLIKAT: Facebook (83).mp4 isi identik persis (transkrip + contact sheet sama, MD5 file beda) — tidak didistill ulang. Tumpang tindih chat-ui-system + swipe-actions (slide cancel) — keputusan kurasi owner.

## Rules

1. **feedback-before-first-word.** on press timer starts same frame and button swells past the thumb; feedback before first word, she knows it hears her before she speaks (under thumb = is it recording?).
2. **slide-past-line-deletes.** slide left past a fixed line, hint turns into trash can; letting go past the line deletes instead of sending (frame: drag distance, release: delete).
3. **slide-up-to-lock.** long message slide up to lock, thumb free while recording continues; stop button replaces gesture so nothing ends by accident; short = hold, long = locked.
4. **flat-waveform-muted-warning.** waveform moves with voice; flat line means muted mic — warn no sound for 2 seconds, your mic looks muted, with Unmute action, before she waits a minute.
5. **playback-seek-speed.** receiver bubble shows length + waveform, drag to the part needed, bars fill as voice moves; speed control (frame 1.5x, position 1:00, time left 0:15).
