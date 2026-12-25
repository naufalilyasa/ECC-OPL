---
name: file-upload-ux
description: "File upload UX — same file, one feels broken one feels safe, five signals: dropzone answers back before the drop (border, glow, copy shift to Release to upload; nothing reacting makes users hesitate), honest progress not spinner (percent + time left so user decides wait or walk away), inline retry when upload dies at 90% (file stays loaded, one tap resumes, never start over), filename is not feedback (thumbnail, type, size as visual proof right file received), independent queue (each file own progress and own retry, one failure never blocks the other nine). Make sure to use this skill whenever building or reviewing file upload, dropzone, attachment flows — even if user only says 'upload gagal di 90% harus ulang dari awal' or 'dropzone kami nggak bereaksi'."
---

# File Upload UX

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (31).mp4`
(52.0s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/file-upload-ux — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web matches all five signals. Frame-only: accepted types/size copy (PNG, JPG, PDF up to 50 MB), queue example 5 files '2 of 5 - 1 failed' vs narration ten files, resume-from-90% shown at 99%. Overlaps drag-and-drop + loading-states-system + error-states — owner curation.

## Rules

1. **dropzone.** drag-over answers with border, glow, copy shift before drop.
2. **progress.** show percent complete and time remaining, not bare spinner.
3. **recovery.** failed upload inline retry, file stays loaded, one tap resumes; never start over.
4. **preview.** thumbnail, type, size as proof; filename alone is not feedback.
5. **queue.** each file own progress and own retry; one failure never blocks others.
