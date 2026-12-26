'use strict';

const PHASE2_CHECK_REGISTRY = {
  // --- 6. DOM GEOMETRY: RADIUS, SHADOW & ISOLATION ---
  'geo-concentric-corners'(snap) {
    if (!snap || !Array.isArray(snap.nestedCorners) || snap.nestedCorners.length === 0) {
      return { status: 'SKIP', reason: 'No nested rounded containers with padding >= 4px found' };
    }
    const violations = [];
    for (const c of snap.nestedCorners) {
      // Pill shapes (>=999px) are exempt per Owner Decision 1A
      if (c.innerRadius >= 999 || c.outerRadius >= 999) continue;
      // Flag blatant non-concentric collision: inner radius >= outer radius despite outer padding >= 4px
      if (c.paddingPx >= 4 && c.innerRadius >= c.outerRadius) {
        violations.push({
          element: `${c.outerSelector} > ${c.innerSelector}`,
          actual: `inner radius ${c.innerRadius}px >= outer radius ${c.outerRadius}px (padding ${c.paddingPx}px)`,
          expected: `concentric inner radius <= ${Math.max(0, c.outerRadius - c.paddingPx)}px (outer - padding, pills exempt)`,
        });
      }
    }
    return violations.length
      ? { status: 'FAIL', violations: violations.slice(0, 8) }
      : { status: 'PASS', checked: `${snap.nestedCorners.length} nested corner pair(s) concentric` };
  },

  'geo-overlay-isolation'(snap) {
    if (!snap || !Array.isArray(snap.localOverlays) || snap.localOverlays.length === 0) {
      return { status: 'SKIP', reason: 'No non-fixed z-indexed overlay containers found' };
    }
    const violations = [];
    for (const o of snap.localOverlays) {
      if (o.isolation !== 'isolate') {
        violations.push({
          element: o.selector,
          actual: `position:${o.position}, z-index:${o.zIndex}, isolation:${o.isolation}`,
          expected: 'isolation: isolate on reusable non-fixed overlays with z-index to prevent stacking leaks',
        });
      }
    }
    return violations.length
      ? { status: 'FAIL', violations: violations.slice(0, 8) }
      : { status: 'PASS', checked: `${snap.localOverlays.length} reusable overlay(s) isolated` };
  },

  // --- 7. STATIC SVG / ICON ASSETS ---
  'svg-icon-stroke-consistency'(snap, rule) {
    if (!snap || !Array.isArray(snap.svgIcons) || snap.svgIcons.length < 2) {
      return { status: 'SKIP', reason: 'Need >= 2 UI icon <svg> elements to check stroke consistency' };
    }
    const maxSpread = rule.params?.thresholds?.maxStrokeSpreadPx ?? 1.0;
    const strokes = snap.svgIcons.filter(i => i.strokeWidth !== null && i.strokeWidth > 0);
    if (strokes.length < 2) {
      return { status: 'SKIP', reason: 'Fewer than 2 stroked UI icons found' };
    }
    const widths = strokes.map(i => i.strokeWidth);
    const minW = Math.min(...widths);
    const maxW = Math.max(...widths);
    if (maxW - minW > maxSpread + 0.01) {
      const uniq = [...new Set(widths.map(w => Number(w.toFixed(2))))].sort((a, b) => a - b);
      return {
        status: 'FAIL',
        violations: [{
          element: `UI icon SVGs (${strokes.length} icons)`,
          actual: `mixed icon stroke widths [${uniq.join(', ')}]px (spread ${(maxW - minW).toFixed(2)}px > ${maxSpread}px)`,
          expected: `unified icon set stroke width (spread <= ${maxSpread}px)`,
        }],
      };
    }
    return { status: 'PASS', checked: `${strokes.length} stroked icon(s) consistent (${minW}px-${maxW}px)` };
  },

  'svg-icon-viewbox-present'(snap) {
    if (!snap || !Array.isArray(snap.svgIcons) || snap.svgIcons.length === 0) {
      return { status: 'SKIP', reason: 'No UI icon <svg> elements found' };
    }
    const missing = snap.svgIcons.filter(i => !i.hasViewBox);
    if (missing.length > 0) {
      return {
        status: 'FAIL',
        violations: missing.slice(0, 8).map(m => ({
          element: m.selector,
          actual: `<svg> (${m.width}x${m.height}px) missing viewBox attribute`,
          expected: 'every UI icon <svg> must declare viewBox for crisp scaling',
        })),
      };
    }
    return { status: 'PASS', checked: `${snap.svgIcons.length} UI icon(s) declare viewBox` };
  },

  // --- 8. DOM MOTION CSS ---
  'motion-no-slow-sluggish-transitions'(snap, rule) {
    if (!snap || !Array.isArray(snap.slowTransitions)) {
      return { status: 'SKIP', reason: 'No stylesheet transition data' };
    }
    const maxMs = rule.params?.thresholds?.maxTransitionMs ?? 600;
    const slow = snap.slowTransitions.filter(t => t.durationMs > maxMs);
    if (slow.length > 0) {
      return {
        status: 'FAIL',
        violations: slow.slice(0, 8).map(s => ({
          element: `CSS rule "${s.selector}"`,
          actual: `transition-duration ${s.durationMs}ms (> ${maxMs}ms)`,
          expected: `snappy UI transition <= ${maxMs}ms (entrances 200-300ms, exits 150-200ms)`,
        })),
      };
    }
    return { status: 'PASS', checked: `no sluggish transitions (> ${maxMs}ms) in stylesheets` };
  },

  'motion-composite-only-keyframes'(snap) {
    if (!snap || !Array.isArray(snap.layoutKeyframes)) {
      return { status: 'SKIP', reason: 'No stylesheet @keyframes data' };
    }
    if (snap.layoutKeyframes.length > 0) {
      return {
        status: 'FAIL',
        violations: snap.layoutKeyframes.slice(0, 8).map(k => ({
          element: `@keyframes ${k.name}`,
          actual: `animates layout property "${k.property}"`,
          expected: 'animate GPU-composite properties (transform, opacity) instead of layout properties',
        })),
      };
    }
    return { status: 'PASS', checked: 'all non-accordion @keyframes use composite-friendly properties' };
  },

  // --- 9. DOM CONTENT OVERFLOW & FORMATTING ---
  'overflow-no-horizontal-page-bleed'(snap) {
    if (!snap || !snap.docOverflow) return { status: 'SKIP', reason: 'No viewport overflow measurements' };
    const delta = snap.docOverflow.scrollWidth - snap.docOverflow.clientWidth;
    if (delta > 2) {
      return {
        status: 'FAIL',
        violations: [{
          element: 'documentElement',
          actual: `horizontal page overflow +${delta}px (scrollWidth=${snap.docOverflow.scrollWidth}px > clientWidth=${snap.docOverflow.clientWidth}px)`,
          expected: 'zero unintended horizontal page bleed (scrollWidth <= clientWidth)',
        }],
      };
    }
    return { status: 'PASS', checked: `viewport horizontal fit clean (${snap.docOverflow.scrollWidth}px <= ${snap.docOverflow.clientWidth}px)` };
  },

  'overflow-no-truncated-metrics'(snap) {
    if (!snap || !Array.isArray(snap.metricNodes) || snap.metricNodes.length === 0) {
      return { status: 'SKIP', reason: 'No explicit [data-metric|data-kpi|data-currency|data-amount] elements found' };
    }
    const truncated = snap.metricNodes.filter(m => m.isTruncated);
    if (truncated.length > 0) {
      return {
        status: 'FAIL',
        violations: truncated.slice(0, 8).map(m => ({
          element: `${m.selector} ("${m.text}")`,
          actual: `metric clipped (scrollWidth=${m.scrollWidth}px > clientWidth=${m.clientWidth}px, text-overflow=${m.textOverflow})`,
          expected: 'never silently truncate critical numbers/KPIs with ellipsis or clipping',
        })),
      };
    }
    return { status: 'PASS', checked: `${snap.metricNodes.length} metric/KPI element(s) untruncated` };
  },
};

module.exports = {
  PHASE2_CHECK_REGISTRY,
  KNOWN_PHASE2_CHECKS: new Set(Object.keys(PHASE2_CHECK_REGISTRY)),
};
