---
name: file-upload-ux
description: "File upload dropzones & progress lists: explicit allowed types/size upfront, drag-over border highlight, per-file progress + cancel/retry, inline error per bad file. Not for: card drag-and-drop."
scope: component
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

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** File upload dropzones & progress lists: explicit allowed types/size upfront, drag-over border highlight, per-file progress + cancel/retry, inline error per bad file. Not for: card drag-and-drop.
- **Not for:** kanban drag-and-drop or file-tree browsers
