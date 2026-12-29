'use strict';

const { isMonospaceFontFamily } = require('./data-table-checks');

function parseRgbString(str) {
  if (!str || typeof str !== 'string') return null;
  const s = str.trim().toLowerCase();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const m = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (!m) return null;
  let a = 1;
  if (m[4] !== undefined) {
    a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  }
  return {
    r: Math.max(0, Math.min(255, Number(m[1]))),
    g: Math.max(0, Math.min(255, Number(m[2]))),
    b: Math.max(0, Math.min(255, Number(m[3]))),
    a: Math.max(0, Math.min(1, Number.isFinite(a) ? a : 1)),
  };
}

function compositeOver(fg, bg) {
  const a = fg.a + bg.a * (1 - fg.a);
  if (a <= 0) return { r: 255, g: 255, b: 255, a: 1 };
  return {
    r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
    g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
    b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
    a,
  };
}

function relativeLuminance(rgb) {
  const toLin = c => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLin(rgb.r) + 0.7152 * toLin(rgb.g) + 0.0722 * toLin(rgb.b);
}

function contrastRatio(fgRgb, bgRgb) {
  const effectiveFg = fgRgb.a < 1 ? compositeOver(fgRgb, bgRgb) : fgRgb;
  const l1 = relativeLuminance(effectiveFg);
  const l2 = relativeLuminance(bgRgb);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToHex(rgb) {
  const h = n => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
  return `#${h(rgb.r)}${h(rgb.g)}${h(rgb.b)}`;
}

async function extractPageAuditSnapshot(page, options = {}) {
  const { sectionSelector = null, exemptSelectors = [] } = options;
  const normalizedExempts = [...new Set(
    (Array.isArray(exemptSelectors) ? exemptSelectors : [])
      .filter(s => typeof s === 'string' && s.trim().length > 0)
      .map(s => s.trim())
  )];
  return page.evaluate(({ scopeSel, extraExempts }) => {
    const rootEl = scopeSel ? document.querySelector(scopeSel) : document.body;
    if (!rootEl) return null;

    function safeClosest(el, sel) {
      try {
        return Boolean(el.closest(sel));
      } catch {
        return false;
      }
    }

    function matchedExemptList(el) {
      if (!extraExempts.length) return [];
      const out = [];
      for (const sel of extraExempts) {
        if (safeClosest(el, sel)) out.push(sel);
      }
      return out;
    }

    function cssPath(el) {
      if (!el || el.nodeType !== 1) return 'unknown';
      const tag = el.tagName.toLowerCase();
      if (el.id) return `${tag}#${el.id}`;
      const cls = typeof el.className === 'string'
        ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.')
        : '';
      return cls ? `${tag}.${cls}` : tag;
    }

    function isVisible(el) {
      if (!el || el.nodeType !== 1) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') === 0) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      // Ignore sr-only / visually-hidden clipped 1px elements
      if (rect.width <= 1 && rect.height <= 1 && (cs.overflow === 'hidden' || cs.clip !== 'auto')) return false;
      return true;
    }

    function isDisabledOrExempt(el) {
      return Boolean(
        el.closest('[disabled], [aria-disabled="true"], [aria-hidden="true"], code, pre, svg, .sr-only')
      );
    }

    function hasBackgroundImageInChain(el) {
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const bgImg = getComputedStyle(cur).backgroundImage;
        if (bgImg && bgImg !== 'none') return true;
        cur = cur.parentElement;
      }
      return false;
    }

    function bgChain(el) {
      const chain = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const cs = getComputedStyle(cur);
        if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') {
          chain.push(cs.backgroundColor);
        }
        cur = cur.parentElement;
      }
      const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
      if (htmlBg && htmlBg !== 'rgba(0, 0, 0, 0)' && htmlBg !== 'transparent') chain.push(htmlBg);
      return chain;
    }

    const bodyCs = getComputedStyle(document.body);
    const htmlCs = getComputedStyle(document.documentElement);
    const isDarkHint =
      document.documentElement.classList.contains('dark') ||
      document.body.classList.contains('dark') ||
      document.documentElement.getAttribute('data-theme') === 'dark' ||
      document.body.getAttribute('data-theme') === 'dark';

    // 1. Typography samples
    const paragraphs = [];
    for (const p of rootEl.querySelectorAll('p')) {
      if (!isVisible(p) || isDisabledOrExempt(p)) continue;
      if (p.closest('table, nav, header, footer, aside')) continue;
      const text = (p.innerText || '').trim();
      if (text.length < 80) continue;
      const cs = getComputedStyle(p);
      const rect = p.getBoundingClientRect();
      const fontSize = parseFloat(cs.fontSize) || 16;
      const lineHeight = parseFloat(cs.lineHeight) || fontSize * 1.5;
      paragraphs.push({
        selector: cssPath(p),
        textLen: text.length,
        widthPx: rect.width,
        fontSize,
        lineHeight,
        estimatedCh: Math.round(rect.width / (fontSize * 0.52)),
      });
    }

    const headings = [];
    for (const h of rootEl.querySelectorAll('h1, h2, h3')) {
      if (!isVisible(h) || isDisabledOrExempt(h)) continue;
      const cs = getComputedStyle(h);
      const fontSize = parseFloat(cs.fontSize) || 16;
      const lineHeight = parseFloat(cs.lineHeight) || fontSize * 1.2;
      if (fontSize >= 20) {
        headings.push({
          selector: cssPath(h),
          fontSize,
          lineHeight,
          ratio: Number((lineHeight / fontSize).toFixed(2)),
        });
      }
    }

    const distinctSizes = new Set();
    const distinctWeights = new Set();
    const textSamples = [];
    const textNodes = rootEl.querySelectorAll('p, h1, h2, h3, h4, h5, h6, a, button, label, li, td, th, span');
    let scannedText = 0;
    for (const el of textNodes) {
      if (scannedText >= 250) break;
      if (!isVisible(el) || isDisabledOrExempt(el)) continue;
      // Only direct-text leafish elements to avoid scanning outer wrappers repeatedly
      const directText = Array.from(el.childNodes)
        .filter(n => n.nodeType === 3)
        .map(n => n.textContent.trim())
        .join(' ')
        .trim();
      if (!directText || directText.length < 2) continue;
      scannedText += 1;
      const cs = getComputedStyle(el);
      const fontSize = Math.round(parseFloat(cs.fontSize) || 16);
      const fontWeight = parseInt(cs.fontWeight, 10) || 400;
      distinctSizes.add(fontSize);
      distinctWeights.add(fontWeight);
      if (!hasBackgroundImageInChain(el)) {
        textSamples.push({
          selector: cssPath(el),
          text: directText.slice(0, 40),
          color: cs.color,
          bgChain: bgChain(el),
          fontSize: parseFloat(cs.fontSize) || 16,
          fontWeight,
        });
      }
    }

    const metricNodes = [];
    for (const m of rootEl.querySelectorAll('[data-metric], [data-kpi], [data-currency], [data-amount]')) {
      if (!isVisible(m)) continue;
      const cs = getComputedStyle(m);
      const isTruncated =
        (cs.overflow === 'hidden' || cs.overflowX === 'hidden' || cs.textOverflow === 'ellipsis') &&
        m.scrollWidth > m.clientWidth + 1;
      metricNodes.push({
        selector: cssPath(m),
        text: (m.innerText || '').trim().slice(0, 30),
        fontVariantNumeric: cs.fontVariantNumeric || '',
        fontFamily: cs.fontFamily || '',
        textOverflow: cs.textOverflow || 'clip',
        scrollWidth: m.scrollWidth,
        clientWidth: m.clientWidth,
        isTruncated,
      });
    }

    // 1b. Typography floor & body-size samples (does not skip gradient backgrounds)
    const SKIP_FLOOR_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE', 'META', 'LINK', 'HEAD']);
    const BODY_PROSE_SELECTORS = 'p, [role="alert"], [data-description], [data-subtitle], .description, .subtitle, .alert';
    const fontFloorSamples = [];
    for (const el of rootEl.querySelectorAll('*')) {
      if (fontFloorSamples.length >= 500) break;
      if (SKIP_FLOOR_TAGS.has(el.tagName)) continue;
      if (!isVisible(el)) continue;
      if (el.closest('svg, sub, sup, kbd, .sr-only, [aria-hidden="true"]')) continue;
      const directText = Array.from(el.childNodes)
        .filter(n => n.nodeType === 3)
        .map(n => n.textContent.trim())
        .join(' ')
        .trim();
      if (!directText) continue;
      const cs = getComputedStyle(el);
      const fontSize = Number((parseFloat(cs.fontSize) || 0).toFixed(2));
      if (fontSize <= 0) continue;
      fontFloorSamples.push({
        selector: cssPath(el),
        tag: el.tagName.toLowerCase(),
        text: directText.slice(0, 40),
        fontSize,
        matchedExempts: matchedExemptList(el),
      });
    }

    const bodySizeSamples = [];
    const seenBodyEls = new Set();
    const recordBodyCandidate = (el, textSource) => {
      if (bodySizeSamples.length >= 250 || seenBodyEls.has(el)) return;
      if (!isVisible(el)) return;
      if (el.closest('svg, sub, sup, kbd, .sr-only, [aria-hidden="true"], code, pre, th, .badge, .chip, .tag, [data-badge], [data-chip], [data-tag]')) return;
      const text = textSource.trim();
      if (text.length < 1) return;
      const cs = getComputedStyle(el);
      const fontSize = Number((parseFloat(cs.fontSize) || 0).toFixed(2));
      if (fontSize <= 0) return;
      seenBodyEls.add(el);
      bodySizeSamples.push({
        selector: cssPath(el),
        tag: el.tagName.toLowerCase(),
        text: text.slice(0, 50),
        textLen: text.length,
        fontSize,
        matchedExempts: matchedExemptList(el),
      });
    };

    for (const el of rootEl.querySelectorAll(BODY_PROSE_SELECTORS)) {
      if (el.parentElement && el.parentElement.closest(BODY_PROSE_SELECTORS)) continue;
      recordBodyCandidate(el, el.innerText || el.textContent || '');
    }
    for (const el of rootEl.querySelectorAll('div, span, li, dd, blockquote')) {
      if (el.closest(BODY_PROSE_SELECTORS) || el.closest('h1, h2, h3, h4, h5, h6')) continue;
      const directText = Array.from(el.childNodes)
        .filter(n => n.nodeType === 3)
        .map(n => n.textContent.trim())
        .join(' ')
        .trim();
      if (directText.length >= 25) {
        recordBodyCandidate(el, directText);
      }
    }

    // 2. Dark elevated surfaces
    const elevatedSurfaces = [];
    for (const surf of rootEl.querySelectorAll('[role="dialog"], [data-card], .card, article')) {
      if (!isVisible(surf)) continue;
      const cs = getComputedStyle(surf);
      if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') {
        elevatedSurfaces.push({
          selector: cssPath(surf),
          bg: cs.backgroundColor,
        });
      }
    }

    // 3. Spacing & interactive targets (includes CSS ::before / ::after expanded hit-areas)
    const interactiveTargets = [];
    for (const el of rootEl.querySelectorAll('button, [role="button"], [role="switch"], [role="tab"], select, input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])')) {
      if (!isVisible(el) || isDisabledOrExempt(el)) continue;
      // Exempt inline table-header sort buttons when parent <th> already provides a >=32px hit area
      const parentTh = el.closest('th');
      if (parentTh && parentTh.getBoundingClientRect().height >= 32) continue;
      const rect = el.getBoundingClientRect();
      let effWidth = rect.width;
      let effHeight = rect.height;
      for (const pseudo of ['::after', '::before']) {
        const pcs = getComputedStyle(el, pseudo);
        if (pcs && pcs.content && pcs.content !== 'none' && pcs.content !== 'normal' && pcs.position === 'absolute' && pcs.pointerEvents !== 'none') {
          const pw = parseFloat(pcs.width);
          const ph = parseFloat(pcs.height);
          const negX = Math.max(0, -(parseFloat(pcs.left) || 0)) + Math.max(0, -(parseFloat(pcs.right) || 0));
          const negY = Math.max(0, -(parseFloat(pcs.top) || 0)) + Math.max(0, -(parseFloat(pcs.bottom) || 0));
          if (Number.isFinite(pw) && pw > effWidth) effWidth = pw;
          if (Number.isFinite(ph) && ph > effHeight) effHeight = ph;
          if (rect.width + negX > effWidth) effWidth = rect.width + negX;
          if (rect.height + negY > effHeight) effHeight = rect.height + negY;
        }
      }
      interactiveTargets.push({
        selector: cssPath(el),
        tag: el.tagName.toLowerCase(),
        width: Math.round(effWidth),
        height: Math.round(effHeight),
        label: ((el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || '').trim()).slice(0, 30),
      });
    }

    const layoutGaps = [];
    let gapScanned = 0;
    const LAYOUT_TAGS = new Set(['DIV', 'MAIN', 'SECTION', 'ARTICLE', 'FORM', 'UL', 'OL', 'NAV', 'HEADER', 'FOOTER', 'ASIDE', 'FIELDSET']);
    for (const el of rootEl.querySelectorAll('*')) {
      if (gapScanned >= 200) break;
      if (!LAYOUT_TAGS.has(el.tagName) || !isVisible(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'flex' || cs.display === 'inline-flex' || cs.display === 'grid' || cs.display === 'inline-grid') {
        gapScanned += 1;
        for (const prop of ['rowGap', 'columnGap']) {
          const val = cs[prop];
          if (val && val.endsWith('px')) {
            const px = parseFloat(val);
            // Ignore hairline/micro icon gaps (<= 6px, e.g. Tailwind gap-1.5 = 6px)
            if (px > 6 && px <= 96) {
              layoutGaps.push({ selector: cssPath(el), prop, px: Math.round(px) });
            }
          }
        }
      }
    }

    // 4. Semantics & a11y controls
    const unlabeledButtons = [];
    for (const btn of rootEl.querySelectorAll('button, [role="button"]')) {
      if (!isVisible(btn) || btn.closest('[aria-hidden="true"]')) continue;
      const id = btn.getAttribute('id');
      const hasForLabel = id ? Boolean(document.querySelector(`label[for="${CSS.escape(id)}"]`)) : false;
      const hasWrapLabel = Boolean(btn.closest('label'));
      const text = (btn.innerText || btn.textContent || '').trim();
      const ariaLabel = (btn.getAttribute('aria-label') || '').trim();
      const ariaLabelledBy = (btn.getAttribute('aria-labelledby') || '').trim();
      const title = (btn.getAttribute('title') || '').trim();
      const imgAlt = btn.querySelector('img[alt]')?.getAttribute('alt')?.trim() || '';
      const svgLabel = btn.querySelector('svg[aria-label], svg title')?.textContent?.trim() || '';
      if (!hasForLabel && !hasWrapLabel && !text && !ariaLabel && !ariaLabelledBy && !title && !imgAlt && !svgLabel) {
        unlabeledButtons.push({ selector: cssPath(btn) });
      }
    }

    const unlabeledInputs = [];
    for (const inp of rootEl.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea')) {
      if (!isVisible(inp) || inp.closest('[aria-hidden="true"]')) continue;
      const id = inp.getAttribute('id');
      const hasForLabel = id ? Boolean(document.querySelector(`label[for="${CSS.escape(id)}"]`)) : false;
      const hasWrapLabel = Boolean(inp.closest('label'));
      const ariaLabel = (inp.getAttribute('aria-label') || '').trim();
      const ariaLabelledBy = (inp.getAttribute('aria-labelledby') || '').trim();
      const title = (inp.getAttribute('title') || '').trim();
      if (!hasForLabel && !hasWrapLabel && !ariaLabel && !ariaLabelledBy && !title) {
        unlabeledInputs.push({
          selector: cssPath(inp),
          type: inp.getAttribute('type') || inp.tagName.toLowerCase(),
        });
      }
    }

    const missingAltImages = [];
    for (const img of rootEl.querySelectorAll('img')) {
      if (!isVisible(img) || img.closest('[aria-hidden="true"]')) continue;
      if (!img.hasAttribute('alt')) {
        missingAltImages.push({ selector: cssPath(img), src: (img.getAttribute('src') || '').slice(0, 60) });
      }
    }

    const clickableNonSemantic = [];
    for (const el of rootEl.querySelectorAll('div[onclick], span[onclick]')) {
      if (!isVisible(el) || el.closest('[aria-hidden="true"]')) continue;
      const role = el.getAttribute('role');
      const tabIndex = el.getAttribute('tabindex');
      if (!role || tabIndex === null) {
        clickableNonSemantic.push({ selector: cssPath(el), role: role || null, tabIndex });
      }
    }

    // 5. Static CSS / stylesheet & z-index inspection + Fase 2 motion/geometry/svg/overflow
    const eagerInvalidSelectors = [];
    const slowTransitions = [];
    const layoutKeyframes = [];
    const LAYOUT_PROPS = ['width', 'height', 'top', 'left', 'right', 'bottom', 'margin', 'padding'];
    const EXEMPT_KEYFRAME_RE = /accordion|collapsible|radix|caret|progress/i;
    let hasReducedMotionMedia = false;
    let hasNonTrivialMotionCss = false;
    try {
      for (const sheet of Array.from(document.styleSheets)) {
        let rules;
        try {
          rules = sheet.cssRules;
        } catch {
          continue; // cross-origin stylesheet
        }
        if (!rules) continue;
        const walkRules = (ruleList) => {
          for (const r of Array.from(ruleList)) {
            if (r.type === CSSRule.MEDIA_RULE) {
              if (/prefers-reduced-motion/i.test(r.conditionText || r.media?.mediaText || '')) {
                hasReducedMotionMedia = true;
              }
              if (r.cssRules) walkRules(r.cssRules);
            } else if (r.type === CSSRule.KEYFRAMES_RULE) {
              hasNonTrivialMotionCss = true;
              const kfName = r.name || '';
              if (!EXEMPT_KEYFRAME_RE.test(kfName)) {
                for (const kf of Array.from(r.cssRules || [])) {
                  for (const lp of LAYOUT_PROPS) {
                    if (kf.style && kf.style.getPropertyValue(lp)) {
                      layoutKeyframes.push({ name: kfName, property: lp });
                      break;
                    }
                  }
                }
              }
            } else if (r.type === CSSRule.STYLE_RULE) {
              const sel = r.selectorText || '';
              if (/:invalid\b/.test(sel) && !/:user-invalid\b/.test(sel) && !/:focus/.test(sel)) {
                eagerInvalidSelectors.push(sel.slice(0, 80));
              }
              const td = r.style?.transitionDuration || '';
              const ad = r.style?.animationDuration || '';
              const isSpinner = /spin|pulse|bounce|shimmer|skeleton|loading/i.test(sel);
              if (td && !isSpinner) {
                const m = td.match(/([\d.]+)(m?s)/);
                if (m) {
                  const ms = m[2] === 's' ? parseFloat(m[1]) * 1000 : parseFloat(m[1]);
                  if (ms > 150) hasNonTrivialMotionCss = true;
                  if (ms > 600) slowTransitions.push({ selector: sel.slice(0, 80), durationMs: Math.round(ms) });
                }
              }
              if (ad) {
                const m = ad.match(/([\d.]+)(m?s)/);
                if (m) {
                  const ms = m[2] === 's' ? parseFloat(m[1]) * 1000 : parseFloat(m[1]);
                  if (ms > 150) hasNonTrivialMotionCss = true;
                }
              }
            }
          }
        };
        walkRules(rules);
      }
    } catch {
      // ignore CSSOM errors
    }

    const runawayZIndex = [];
    for (const el of rootEl.querySelectorAll('*')) {
      if (!isVisible(el)) continue;
      const z = getComputedStyle(el).zIndex;
      if (z && z !== 'auto') {
        const num = parseInt(z, 10);
        if (Number.isFinite(num) && Math.abs(num) > 9999) {
          runawayZIndex.push({ selector: cssPath(el), zIndex: num });
        }
      }
    }

    // 6. Nested concentric corners & reusable non-fixed overlays
    const nestedCorners = [];
    for (const outer of rootEl.querySelectorAll('[data-card], .card, [role="dialog"], [data-surface]')) {
      if (!isVisible(outer)) continue;
      const oCs = getComputedStyle(outer);
      const outerRadius = parseFloat(oCs.borderTopLeftRadius) || 0;
      const paddingPx = Math.min(parseFloat(oCs.paddingTop) || 0, parseFloat(oCs.paddingLeft) || 0);
      if (outerRadius < 8 || paddingPx < 4) continue;
      for (const inner of outer.querySelectorAll(':scope > button, :scope > input, :scope > [data-inner], :scope > .card, :scope > div > button')) {
        if (!isVisible(inner)) continue;
        const iCs = getComputedStyle(inner);
        const innerRadius = parseFloat(iCs.borderTopLeftRadius) || 0;
        if (innerRadius > 0) {
          nestedCorners.push({
            outerSelector: cssPath(outer),
            innerSelector: cssPath(inner),
            outerRadius: Math.round(outerRadius),
            innerRadius: Math.round(innerRadius),
            paddingPx: Math.round(paddingPx),
          });
          if (nestedCorners.length >= 40) break;
        }
      }
    }

    const localOverlays = [];
    for (const ov of rootEl.querySelectorAll('[data-overlay], [role="menu"], [role="tooltip"]')) {
      if (!isVisible(ov)) continue;
      const cs = getComputedStyle(ov);
      if ((cs.position === 'relative' || cs.position === 'absolute') && cs.zIndex !== 'auto') {
        localOverlays.push({
          selector: cssPath(ov),
          position: cs.position,
          zIndex: cs.zIndex,
          isolation: cs.isolation || 'auto',
        });
      }
    }

    // 7. UI icon SVGs (<=32px, excluding brand logos, illustrations, charts)
    const svgIcons = [];
    for (const svg of rootEl.querySelectorAll('svg')) {
      if (!isVisible(svg)) continue;
      if (svg.closest('[data-brand-logo], [data-illustration], [data-chart], .recharts-wrapper, .recharts-surface')) continue;
      const rect = svg.getBoundingClientRect();
      if (rect.width > 32 || rect.height > 32 || rect.width < 8 || rect.height < 8) continue;
      const swAttr = svg.getAttribute('stroke-width') || svg.querySelector('[stroke-width]')?.getAttribute('stroke-width');
      const swCs = getComputedStyle(svg).strokeWidth;
      const rawSw = swAttr || (swCs && swCs !== '1px' ? swCs : null);
      const parsedSw = rawSw ? parseFloat(rawSw) : null;
      svgIcons.push({
        selector: cssPath(svg),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        hasViewBox: svg.hasAttribute('viewBox'),
        strokeWidth: Number.isFinite(parsedSw) ? parsedSw : null,
      });
      if (svgIcons.length >= 80) break;
    }

    // 8. Document horizontal overflow
    const docOverflow = {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    };

    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      bodyBg: bodyCs.backgroundColor,
      htmlBg: htmlCs.backgroundColor,
      isDarkHint,
      paragraphs,
      headings,
      distinctSizes: [...distinctSizes].sort((a, b) => a - b),
      distinctWeights: [...distinctWeights].sort((a, b) => a - b),
      textSamples,
      fontFloorSamples,
      bodySizeSamples,
      metricNodes,
      elevatedSurfaces,
      interactiveTargets,
      layoutGaps,
      unlabeledButtons,
      unlabeledInputs,
      missingAltImages,
      clickableNonSemantic,
      eagerInvalidSelectors: [...new Set(eagerInvalidSelectors)].slice(0, 10),
      slowTransitions: slowTransitions.slice(0, 10),
      layoutKeyframes: layoutKeyframes.slice(0, 10),
      hasReducedMotionMedia,
      hasNonTrivialMotionCss,
      runawayZIndex: runawayZIndex.slice(0, 10),
      nestedCorners,
      localOverlays,
      svgIcons,
      docOverflow,
    };
  }, { scopeSel: sectionSelector, extraExempts: normalizedExempts });
}

function resolveBgColor(chain, fallback = { r: 255, g: 255, b: 255, a: 1 }) {
  let acc = fallback;
  // Walk from outermost ancestor inward
  const layers = [...chain].reverse();
  for (const cStr of layers) {
    const parsed = parseRgbString(cStr);
    if (!parsed || parsed.a === 0) continue;
    acc = parsed.a >= 1 ? parsed : compositeOver(parsed, acc);
  }
  return acc;
}

const GENERIC_CHECK_REGISTRY = {
  // --- 1. DOM TYPOGRAPHY METRICS ---
  'typo-body-measure'(snap, rule) {
    if (!snap || snap.paragraphs.length === 0) return { status: 'SKIP', reason: 'No long body paragraphs (>=80 chars) found' };
    const maxCh = rule.params?.thresholds?.maxCh ?? 85;
    const violations = [];
    for (const p of snap.paragraphs) {
      if (p.estimatedCh > maxCh) {
        violations.push({
          element: p.selector,
          actual: `~${p.estimatedCh}ch (${Math.round(p.widthPx)}px at ${p.fontSize}px font)`,
          expected: `body measure <= ${maxCh}ch (comfort band 45-75ch)`,
        });
      }
    }
    return violations.length
      ? { status: 'FAIL', violations: violations.slice(0, 8) }
      : { status: 'PASS', checked: `${snap.paragraphs.length} paragraph(s) within measure <= ${maxCh}ch` };
  },

  'typo-heading-body-leading'(snap) {
    if (!snap || snap.headings.length === 0 || snap.paragraphs.length === 0) {
      return { status: 'SKIP', reason: 'Need both headings (>=20px) and body paragraphs to compare leading' };
    }
    const violations = [];
    for (const h of snap.headings) {
      if (h.ratio > 1.45) {
        violations.push({
          element: h.selector,
          actual: `heading line-height ratio ${h.ratio} (${h.lineHeight}px / ${h.fontSize}px)`,
          expected: 'heading line-height ratio <= 1.45 (tighter than body ~1.1-1.3)',
        });
      }
    }
    for (const p of snap.paragraphs) {
      const ratio = Number((p.lineHeight / p.fontSize).toFixed(2));
      if (ratio < 1.35) {
        violations.push({
          element: p.selector,
          actual: `body line-height ratio ${ratio} (${p.lineHeight}px / ${p.fontSize}px)`,
          expected: 'body line-height ratio >= 1.35 (target ~1.5)',
        });
      }
    }
    return violations.length
      ? { status: 'FAIL', violations: violations.slice(0, 8) }
      : { status: 'PASS', checked: `${snap.headings.length} heading(s) and ${snap.paragraphs.length} paragraph(s) leading valid` };
  },

  'typo-weight-discipline'(snap, rule) {
    if (!snap || snap.distinctWeights.length === 0) return { status: 'SKIP', reason: 'No visible text weights detected' };
    const maxWeights = rule.params?.thresholds?.maxDistinctWeights ?? 4;
    if (snap.distinctWeights.length > maxWeights) {
      return {
        status: 'FAIL',
        violations: [{
          element: 'page typography',
          actual: `${snap.distinctWeights.length} distinct font weights [${snap.distinctWeights.join(', ')}]`,
          expected: `<= ${maxWeights} font weights (core 400/600, optional display 700)`,
        }],
      };
    }
    return { status: 'PASS', checked: `${snap.distinctWeights.length} font weight(s) [${snap.distinctWeights.join(', ')}]` };
  },

  'typo-numeric-tabular'(snap) {
    if (!snap || snap.metricNodes.length === 0) return { status: 'SKIP', reason: 'No explicit [data-metric|data-kpi|data-currency|data-amount] elements found' };
    const violations = [];
    for (const m of snap.metricNodes) {
      const hasTab = /tabular-nums/i.test(m.fontVariantNumeric);
      const isMono = isMonospaceFontFamily(m.fontFamily);
      if (!hasTab && !isMono) {
        violations.push({
          element: `${m.selector} ("${m.text}")`,
          actual: `font-variant-numeric: "${m.fontVariantNumeric || 'normal'}", font-family: "${m.fontFamily.slice(0, 40)}"`,
          expected: 'font-variant-numeric: tabular-nums (or verified monospace stack)',
        });
      }
    }
    return violations.length
      ? { status: 'FAIL', violations: violations.slice(0, 8) }
      : { status: 'PASS', checked: `${snap.metricNodes.length} metric/KPI element(s) use tabular-nums or monospace` };
  },

  'typo-distinct-size-cap'(snap, rule) {
    if (!snap || snap.distinctSizes.length === 0) return { status: 'SKIP', reason: 'No visible text sizes detected' };
    const maxSizes = rule.params?.thresholds?.maxDistinctSizes ?? 8;
    if (snap.distinctSizes.length > maxSizes) {
      return {
        status: 'FAIL',
        violations: [{
          element: 'page typography scale',
          actual: `${snap.distinctSizes.length} distinct font sizes [${snap.distinctSizes.join(', ')}]px`,
          expected: `<= ${maxSizes} disciplined scale steps`,
        }],
      };
    }
    return { status: 'PASS', checked: `${snap.distinctSizes.length} distinct font size(s)` };
  },

  'typo-min-font-floor'(snap, rule, designTokens) {
    const samples = Array.isArray(snap?.fontFloorSamples) ? snap.fontFloorSamples : [];
    const ruleExempts = new Set(Array.isArray(rule.params?.exemptSelectors) ? rule.params.exemptSelectors : []);
    const activeSamples = samples.filter(s => !(Array.isArray(s.matchedExempts) && s.matchedExempts.some(sel => ruleExempts.has(sel))));
    if (!snap || activeSamples.length === 0) {
      return { status: 'SKIP', reason: 'No visible non-exempt text elements found' };
    }
    const minPx = designTokens?.minFontSizePx ?? rule.params?.thresholds?.minFontSizePx ?? 12;
    const violations = [];
    for (const s of activeSamples) {
      if (s.fontSize < minPx - 0.05) {
        violations.push({
          element: `${s.selector} ("${s.text}")`,
          actual: `font-size ${s.fontSize}px`,
          expected: `>= ${minPx}px hard visible font floor (fix overflow via layout, not shrinking font)`,
        });
      }
    }
    return violations.length
      ? { status: 'FAIL', violations: violations.slice(0, 10) }
      : { status: 'PASS', checked: `${activeSamples.length} visible text element(s) >= ${minPx}px floor` };
  },

  'typo-min-body-size'(snap, rule, designTokens) {
    const samples = Array.isArray(snap?.bodySizeSamples) ? snap.bodySizeSamples : [];
    const minTextLength = rule.params?.thresholds?.minTextLength ?? 25;
    const ruleExempts = new Set(Array.isArray(rule.params?.exemptSelectors) ? rule.params.exemptSelectors : []);
    const activeSamples = samples.filter(s =>
      s.textLen >= minTextLength &&
      !(Array.isArray(s.matchedExempts) && s.matchedExempts.some(sel => ruleExempts.has(sel)))
    );
    if (!snap || activeSamples.length === 0) {
      return { status: 'SKIP', reason: `No body/description/alert prose (>=${minTextLength} chars) found` };
    }
    const profile = designTokens?.surfaceProfile ?? rule.params?.thresholds?.surfaceProfile ?? 'app-dashboard';
    const bodyMinPx = designTokens?.bodyMinPx
      ?? (profile === 'landing-editorial'
        ? (rule.params?.thresholds?.editorialBodyMinPx ?? 16)
        : (rule.params?.thresholds?.bodyMinPx ?? 14));
    const violations = [];
    for (const s of activeSamples) {
      if (s.fontSize < bodyMinPx - 0.05) {
        violations.push({
          element: `${s.selector} ("${s.text}")`,
          actual: `font-size ${s.fontSize}px (${s.textLen} chars)`,
          expected: `>= ${bodyMinPx}px body minimum for surfaceProfile "${profile}"`,
        });
      }
    }
    return violations.length
      ? { status: 'FAIL', violations: violations.slice(0, 10) }
      : { status: 'PASS', checked: `${activeSamples.length} body/alert/description element(s) >= ${bodyMinPx}px (${profile})` };
  },

  // --- 2. DOM COLOR & CONTRAST ---
  'color-wcag-body-contrast'(snap, rule) {
    if (!snap || snap.textSamples.length === 0) return { status: 'SKIP', reason: 'No solid-background text samples found' };
    const minBody = rule.params?.thresholds?.minBodyContrastAA ?? 4.5;
    const minLarge = rule.params?.thresholds?.minLargeOrUiContrastAA ?? 3.0;
    const rootBg = resolveBgColor([snap.bodyBg, snap.htmlBg].filter(Boolean));
    const violations = [];
    for (const t of snap.textSamples) {
      const fg = parseRgbString(t.color);
      if (!fg || fg.a === 0) continue;
      const bg = resolveBgColor(t.bgChain, rootBg);
      const ratio = contrastRatio(fg, bg);
      const isLarge = t.fontSize >= 24 || (t.fontSize >= 18.66 && t.fontWeight >= 700);
      const req = isLarge ? minLarge : minBody;
      if (ratio < req - 0.05) {
        violations.push({
          element: `${t.selector} ("${t.text}")`,
          actual: `contrast ${ratio.toFixed(2)}:1 (${rgbToHex(fg)} on ${rgbToHex(bg)}, ${Math.round(t.fontSize)}px/${t.fontWeight})`,
          expected: `WCAG AA >= ${req}:1 (${isLarge ? 'large text' : 'body text'})`,
        });
      }
    }
    return violations.length
      ? { status: 'FAIL', violations: violations.slice(0, 10) }
      : { status: 'PASS', checked: `${snap.textSamples.length} text element(s) passed WCAG AA contrast` };
  },

  'color-dark-no-pure-black'(snap) {
    if (!snap) return { status: 'SKIP', reason: 'No page snapshot' };
    const bg = resolveBgColor([snap.bodyBg, snap.htmlBg].filter(Boolean));
    const lum = relativeLuminance(bg);
    if (!snap.isDarkHint && lum >= 0.15) {
      return { status: 'SKIP', reason: 'Page is light mode (not dark theme)' };
    }
    if (bg.r <= 2 && bg.g <= 2 && bg.b <= 2) {
      return {
        status: 'FAIL',
        violations: [{
          element: 'body',
          actual: `pure black canvas ${rgbToHex(bg)} (luminance ${(lum * 100).toFixed(2)}%)`,
          expected: 'near-black dark canvas (L >= 4%, e.g. #0B0D10-#121212) to preserve elevation depth',
        }],
      };
    }
    return { status: 'PASS', checked: `dark canvas ${rgbToHex(bg)} avoids pure #000000` };
  },

  'color-dark-elevation-separation'(snap) {
    if (!snap || snap.elevatedSurfaces.length === 0) return { status: 'SKIP', reason: 'No elevated surfaces found' };
    const canvasBg = resolveBgColor([snap.bodyBg, snap.htmlBg].filter(Boolean));
    const canvasLum = relativeLuminance(canvasBg);
    if (!snap.isDarkHint && canvasLum >= 0.15) {
      return { status: 'SKIP', reason: 'Page is light mode' };
    }
    const violations = [];
    for (const s of snap.elevatedSurfaces) {
      const parsed = parseRgbString(s.bg);
      if (!parsed || parsed.a === 0) continue;
      const eff = parsed.a < 1 ? compositeOver(parsed, canvasBg) : parsed;
      const sLum = relativeLuminance(eff);
      if (sLum + 0.002 < canvasLum) {
        violations.push({
          element: s.selector,
          actual: `surface ${rgbToHex(eff)} (L=${(sLum * 100).toFixed(1)}%) darker than canvas ${rgbToHex(canvasBg)} (L=${(canvasLum * 100).toFixed(1)}%)`,
          expected: 'elevated dark-mode surfaces must be lighter than or equal to base canvas',
        });
      }
    }
    return violations.length
      ? { status: 'FAIL', violations: violations.slice(0, 8) }
      : { status: 'PASS', checked: `${snap.elevatedSurfaces.length} elevated dark surface(s) properly lifted` };
  },

  // --- 3. DOM SPACING & INTERACTIVE TARGETS ---
  'spacing-interactive-hit-target'(snap, rule) {
    if (!snap || snap.interactiveTargets.length === 0) return { status: 'SKIP', reason: 'No interactive controls found' };
    const isMobile = snap.viewport.width < 768;
    const minPx = isMobile
      ? (rule.params?.thresholds?.minMobileTargetPx ?? 44)
      : (rule.params?.thresholds?.minDesktopTargetPx ?? 24);
    const violations = [];
    for (const t of snap.interactiveTargets) {
      const smallest = Math.min(t.width, t.height);
      if (smallest < minPx) {
        violations.push({
          element: `${t.selector}${t.label ? ` ("${t.label}")` : ''}`,
          actual: `hit box ${t.width}x${t.height}px (min dimension ${smallest}px)`,
          expected: `>= ${minPx}px minimum hit target (${isMobile ? 'mobile' : 'desktop'})`,
        });
      }
    }
    return violations.length
      ? { status: 'FAIL', violations: violations.slice(0, 10) }
      : { status: 'PASS', checked: `${snap.interactiveTargets.length} control(s) >= ${minPx}px hit target` };
  },

  'spacing-grid-scale'(snap, rule, designTokens) {
    if (!snap || snap.layoutGaps.length === 0) return { status: 'SKIP', reason: 'No flex/grid gap containers (>2px) found' };
    const base = designTokens?.gridBasePx ?? rule.params?.thresholds?.gridBasePx ?? 4;
    const violations = [];
    for (const g of snap.layoutGaps) {
      if (g.px % base !== 0) {
        violations.push({
          element: `${g.selector} (${g.prop})`,
          actual: `${g.px}px (not a multiple of ${base}px grid base)`,
          expected: `gap aligned to ${base}px scale (e.g. 4, 8, 12, 16, 24, 32, 48px)`,
        });
      }
    }
    return violations.length
      ? { status: 'FAIL', violations: violations.slice(0, 10) }
      : { status: 'PASS', checked: `${snap.layoutGaps.length} layout gap(s) aligned to ${base}px grid` };
  },

  // --- 4. DOM SEMANTICS & A11Y CONTROLS ---
  'a11y-interactive-accessible-name'(snap) {
    if (!snap) return { status: 'SKIP', reason: 'No page snapshot' };
    if (snap.unlabeledButtons.length > 0) {
      return {
        status: 'FAIL',
        violations: snap.unlabeledButtons.slice(0, 10).map(b => ({
          element: b.selector,
          actual: 'button has no visible text, aria-label, aria-labelledby, or title',
          expected: 'non-empty accessible name on every interactive button',
        })),
      };
    }
    return { status: 'PASS', checked: 'all visible buttons have accessible names' };
  },

  'a11y-form-controls-labeled'(snap) {
    if (!snap) return { status: 'SKIP', reason: 'No page snapshot' };
    if (snap.unlabeledInputs.length > 0) {
      return {
        status: 'FAIL',
        violations: snap.unlabeledInputs.slice(0, 10).map(i => ({
          element: `${i.selector} (${i.type})`,
          actual: 'form control missing associated <label>, aria-label, aria-labelledby, or title',
          expected: 'every visible input/select/textarea must have an accessible label',
        })),
      };
    }
    return { status: 'PASS', checked: 'all visible form controls are labeled' };
  },

  'a11y-img-alt-text'(snap) {
    if (!snap) return { status: 'SKIP', reason: 'No page snapshot' };
    if (snap.missingAltImages.length > 0) {
      return {
        status: 'FAIL',
        violations: snap.missingAltImages.slice(0, 10).map(img => ({
          element: img.selector,
          actual: `<img> missing alt attribute (src="${img.src}")`,
          expected: 'provide descriptive alt text (or alt="" for decorative images)',
        })),
      };
    }
    return { status: 'PASS', checked: 'all visible <img> elements declare alt' };
  },

  'a11y-no-clickable-non-semantic-div'(snap) {
    if (!snap) return { status: 'SKIP', reason: 'No page snapshot' };
    if (snap.clickableNonSemantic.length > 0) {
      return {
        status: 'FAIL',
        violations: snap.clickableNonSemantic.slice(0, 10).map(el => ({
          element: el.selector,
          actual: `clickable non-semantic element with role=${el.role || 'none'}, tabindex=${el.tabIndex ?? 'none'}`,
          expected: 'use native <button>/<a> or declare both role and tabindex="0"',
        })),
      };
    }
    return { status: 'PASS', checked: 'no clickable non-semantic div/span lacking role+tabindex' };
  },

  // --- 5. STATIC CSS & TOKENS ---
  'static-css-no-eager-invalid'(snap) {
    if (!snap) return { status: 'SKIP', reason: 'No page snapshot' };
    if (snap.eagerInvalidSelectors.length > 0) {
      return {
        status: 'FAIL',
        violations: snap.eagerInvalidSelectors.map(sel => ({
          element: `CSS rule "${sel}"`,
          actual: 'uses eager :invalid selector without :user-invalid or focus guard',
          expected: 'use :user-invalid so empty untouched fields do not show premature red errors',
        })),
      };
    }
    return { status: 'PASS', checked: 'no eager :invalid CSS rules found' };
  },

  'static-css-reduced-motion-guard'(snap) {
    if (!snap || !snap.hasNonTrivialMotionCss) {
      return { status: 'SKIP', reason: 'No CSS transitions/animations >150ms detected in stylesheets' };
    }
    if (!snap.hasReducedMotionMedia) {
      return {
        status: 'FAIL',
        violations: [{
          element: 'stylesheets',
          actual: 'CSS defines animations/transitions >150ms without @media (prefers-reduced-motion)',
          expected: 'include @media (prefers-reduced-motion: reduce) fallback',
        }],
      };
    }
    return { status: 'PASS', checked: 'prefers-reduced-motion media query present' };
  },

  'static-css-zindex-discipline'(snap) {
    if (!snap) return { status: 'SKIP', reason: 'No page snapshot' };
    if (snap.runawayZIndex.length > 0) {
      return {
        status: 'FAIL',
        violations: snap.runawayZIndex.map(z => ({
          element: z.selector,
          actual: `z-index: ${z.zIndex} (> 9999)`,
          expected: 'disciplined z-index scale (<= 9999) with isolation: isolate on overlays',
        })),
      };
    }
    return { status: 'PASS', checked: 'no runaway z-index (> 9999) detected' };
  },
};

module.exports = {
  GENERIC_CHECK_REGISTRY,
  KNOWN_GENERIC_CHECKS: new Set(Object.keys(GENERIC_CHECK_REGISTRY)),
  extractPageAuditSnapshot,
  parseRgbString,
  compositeOver,
  relativeLuminance,
  contrastRatio,
};
