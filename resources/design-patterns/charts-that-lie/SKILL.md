---
name: charts-that-lie
description: "Honest data visualization & charts: zero-baseline bars, clear axis units, direct labels, no 3D/dual-axis distortion, accessible legends & tooltips. Not for: data tables or progress bars."
scope: component
---

# Charts That Lie

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (24).mp4`
(54.5s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet. Cross-verified same day against
designmotionhq.com/patterns/charts-that-lie — rules match (see notes). The official
Instagram/Facebook posts of this version were not found indexed via
browser search on 2026-12-25; the owner's Facebook download is the
primary source.

Notes / conflicts (owner curation decision): Web adds title-with-takeaway ('Revenue flat since March', frame-only in video) as sixth insight; narration 2% gap vs frame 47/48% (1pt) vs web +4%->+400% — illustrative numbers differ, rule same. Data-ink frame 28%->78% illustrative. Overlaps data-table-ux dashboard context — owner curation.

## Rules

1. **bar axis.** bar chart y-axis starts at zero, no exceptions; truncated baseline exaggerates small gaps.
2. **chart type.** bars compare values, lines change over time, pie breaks past 5 slices.
3. **color encoding.** categorical=groups, sequential=scale, diverging=above/below; one accent, rest gray.
4. **chartjunk.** strip heavy gridlines/3D/shadows; maximize data-ink; label line directly, drop legend.
5. **aspect ratio.** balance aspect so average slope near 45 degrees; squished kills trend, stretched spikes it.
6. **chart title.** title states takeaway not metric (web/frame: 'Revenue flat since March').


## Gabungan kurasi 2026-12-26: chart-five-fixes

Owner menyetujui paket kurasi Lyra 2026-12-26: `chart-five-fixes` merge ke `charts-that-lie` (kanonis). Bila angka bertabrakan, aturan `charts-that-lie` di atas yang menang; isi di bawah dipertahankan sebagai sub-bagian/provenance. Rule hasil merge diturunkan ke severity warn.

# Chart Five Fixes

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (88).mp4`
(53.3s, designmotionhq) via faster-whisper transcript + 8-frame contact sheet.

Notes / conflicts (owner curation decision): Cross-check 2026-12-25: web designmotionhq.com/patterns/charts-that-lie (76 pattern index crawled 2026-12-25) sepakat zero baseline + one hero color + direct label; web menambah aspect ratio ~45deg, title takeaway, pie past ~5 slices, data-ink; video menambah table past 5 series + annotate spikes. Narasi small gain 3x vs frame W8/W3 4x. Posting IG/FB resmi versi ini tidak terindeks saat cek. Tumpang tindih berat charts-that-lie (24) — merge vs pisah keputusan kurasi owner.

## Rules

1. **zero-baseline-bars.** bars compare length so axis goes to zero (frame starts at 90, W8/W3 4x, narasi small gain looks 3x bigger); line charts may skip zero, label it.
2. **one-accent-rest-gray.** five plans five bright colors nothing stands out; make the plan that matters teal/accent and rest gray so eye lands there.
3. **direct-labels-no-legend-trip.** legend box makes every line cost a trip down and back (frame trips: 5); move each name to end of its line.
4. **table-past-five-series.** twelve series is spaghetti nobody can follow; once chart passes five series switch to sortable table (frame or small multiples, usage + trend sparkline + change).
5. **annotate-the-peak.** spike gets short note on the peak itself (frame Launch day, Product Hunt) so team stops guessing why.

## Trigger Scope & Boundaries

- **Scope:** `component`
- **Use for:** Honest data visualization & charts: zero-baseline bars, clear axis units, direct labels, no 3D/dual-axis distortion, accessible legends & tooltips. Not for: data tables or progress bars.
- **Not for:** tabular data tables, React ChartContext providers, or loading skeletons
