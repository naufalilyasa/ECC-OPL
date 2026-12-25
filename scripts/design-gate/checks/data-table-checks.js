'use strict';

const PLACEHOLDER_RE = /^(\u2014|\u2013|-|n\/a|null)$/i;
// Recognizes numeric values (integers, decimals, currency prefix/suffix, %, duration units, abbreviated 1.2M)
// while rejecting IDs (INV-001), ISO dates (2026-12-25), and UUIDs.
const NUMERIC_VALUE_RE = /^[+-]?\(?((?:[$€£¥₹]|Rp\s*|USD\s*|EUR\s*)?\d{1,3}(?:,\d{3})*(?:\.\d+)?|(?:[$€£¥₹]|Rp\s*|USD\s*|EUR\s*)?\d+(?:\.\d+)?)(?:\s*(?:%|ms|s|m|h|k|K|M|B|USD|EUR|IDR|px))?\)?$/;
const SORT_ARROW_GLYPH_RE = /[↑↓▲▼↕⇅▴▾]/;
const MONOSPACE_PRIMARY_RE = /^(ui-monospace|monospace|sfmono-regular|menlo|monaco|consolas|courier|courier new|liberation mono|dejavu sans mono|ubuntu mono|andale mono|inconsolata|fira code|source code pro|cascadia code)$/i;

function isMonospaceFontFamily(fontFamily) {
  if (!fontFamily || typeof fontFamily !== 'string') return false;
  const first = fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '').trim();
  if (!first) return false;
  return MONOSPACE_PRIMARY_RE.test(first) || /\bmono(space)?\b/i.test(first);
}

function normalizeAlign(rawAlign, direction = 'ltr') {
  const a = String(rawAlign || '').toLowerCase().trim();
  if (a === 'start' || a === '-webkit-left' || a === 'left') return direction === 'rtl' ? 'right' : 'left';
  if (a === 'end' || a === '-webkit-right' || a === 'right') return direction === 'rtl' ? 'left' : 'right';
  if (a === 'center' || a === '-webkit-center') return 'center';
  return a || 'left';
}

function parseColorAlpha(colorStr) {
  if (!colorStr) return 0;
  const s = String(colorStr).trim().toLowerCase();
  if (s === 'transparent') return 0;
  const rgba = s.match(/^rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)$/);
  if (rgba) return Number(rgba[1]);
  const rgb = s.match(/^rgb\(/);
  if (rgb) return 1;
  const slash = s.match(/\/\s*([\d.]+)\s*\)$/);
  if (slash) return Number(slash[1]);
  return 1;
}

function isPlaceholder(text) {
  return PLACEHOLDER_RE.test(String(text || '').trim());
}

function isNumericText(text) {
  const t = String(text || '').trim();
  if (!t || isPlaceholder(t)) return false;
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return false; // ISO date
  return NUMERIC_VALUE_RE.test(t);
}

function parseNumberFormatSignature(text) {
  const t = String(text || '').trim();
  if (!t || isPlaceholder(t) || !isNumericText(t)) return null;
  const unsigned = t.replace(/^[+-]/, '').replace(/^\((.*)\)$/, '$1').trim();
  const prefixMatch = unsigned.match(/^([$€£¥₹]|Rp|USD|EUR)\s*/);
  const suffixMatch = unsigned.match(/\s*(%|ms|s|m|h|k|K|M|B|USD|EUR|IDR|px)$/);
  const prefix = prefixMatch ? prefixMatch[1] : '';
  const suffix = suffixMatch ? suffixMatch[1] : '';
  const core = unsigned
    .slice(prefixMatch ? prefixMatch[0].length : 0, suffixMatch ? unsigned.length - suffixMatch[0].length : unsigned.length)
    .trim();
  const decMatch = core.match(/\.(\d+)$/);
  const decimals = decMatch ? decMatch[1].length : 0;
  return { prefix, suffix, decimals, signature: `${prefix || '_'}|${decimals}|${suffix || '_'}` };
}

function detectColumnTypes(tableData, minNumericRatio = 0.8, minSamples = 2) {
  const colCount = Math.max(
    tableData.headers.length,
    ...tableData.rows.map(r => r.cells.length),
    0
  );
  const columns = [];
  for (let c = 0; c < colCount; c++) {
    const header = tableData.headers[c] || null;
    const bodyCells = tableData.rows.map((r, rIdx) => ({ rowIndex: rIdx, cell: r.cells[c] })).filter(x => x.cell);
    const explicitNum = bodyCells.some(x => x.cell.dataType === 'number') || header?.dataType === 'number';
    const explicitDesc = bodyCells.some(x => x.cell.dataType === 'description' || x.cell.dataWrap) || header?.dataType === 'description';
    const explicitAction = header?.dataCol === 'actions' || bodyCells.some(x => x.cell.dataCol === 'actions');
    const explicitSelect = header?.dataCol === 'select' || bodyCells.some(x => x.cell.dataCol === 'select');

    const nonEmptyNonPlaceholder = bodyCells.filter(x => {
      const txt = x.cell.text.trim();
      return txt.length > 0 && !isPlaceholder(txt) && !x.cell.isControlOnly;
    });
    const numericHits = nonEmptyNonPlaceholder.filter(x => isNumericText(x.cell.text)).length;
    const numericRatio = nonEmptyNonPlaceholder.length > 0 ? numericHits / nonEmptyNonPlaceholder.length : 0;
    const isNumeric = explicitNum || (nonEmptyNonPlaceholder.length >= minSamples && numericRatio >= minNumericRatio);

    const avgTextLen = nonEmptyNonPlaceholder.length > 0
      ? nonEmptyNonPlaceholder.reduce((s, x) => s + x.cell.text.trim().length, 0) / nonEmptyNonPlaceholder.length
      : 0;
    const hasBadgesOrIconsOnly = bodyCells.length > 0 && bodyCells.every(x => x.cell.isBadgeOrIconOnly || x.cell.isControlOnly);

    columns.push({
      index: c,
      headerText: header?.text || `col-${c + 1}`,
      header,
      bodyCells,
      footerCell: tableData.footerCells[c] || null,
      isNumeric,
      isDescription: explicitDesc,
      isAction: explicitAction,
      isSelect: explicitSelect,
      hasBadgesOrIconsOnly,
      avgTextLen,
      numericRatio,
    });
  }
  return columns;
}

async function extractTablesFromPage(page, options = {}) {
  const { sectionSelector = null } = options;
  // First move pointer to neutral corner so resting styles have no hover active
  await page.mouse.move(1, 1);

  const tables = await page.evaluate((scopeSel) => {
    const results = [];
    const rootEl = scopeSel ? document.querySelector(scopeSel) : document;
    if (!rootEl) return results;
    const tableEls = Array.from(rootEl.querySelectorAll('table'));

    function effectiveOpacity(el, stopAt) {
      let op = 1;
      let cur = el;
      while (cur && cur !== stopAt && cur.nodeType === 1) {
        const cs = getComputedStyle(cur);
        if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
        op *= parseFloat(cs.opacity || '1');
        cur = cur.parentElement;
      }
      return op;
    }

    function findScrollContainer(el) {
      let cur = el.parentElement;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        const cs = getComputedStyle(cur);
        if (/(auto|scroll)/.test(cs.overflowX) || /(auto|scroll)/.test(cs.overflow)) {
          return cur;
        }
        cur = cur.parentElement;
      }
      return document.documentElement;
    }

    tableEls.forEach((table, tIdx) => {
      const tableRect = table.getBoundingClientRect();
      if (tableRect.width === 0 && tableRect.height === 0) return;

      const scrollContainer = findScrollContainer(table);
      const containerOverflowX = (scrollContainer.scrollWidth - scrollContainer.clientWidth);
      const tableCs = getComputedStyle(table);
      const dir = tableCs.direction || 'ltr';

      const thead = table.querySelector('thead');
      const theadCs = thead ? getComputedStyle(thead) : null;
      const headerRow = thead ? thead.querySelector('tr:last-child') : table.querySelector('tr');
      const headerCells = headerRow ? Array.from(headerRow.children).filter(el => el.tagName === 'TH' || el.tagName === 'TD') : [];

      const headers = headerCells.map((th, cIdx) => {
        const cs = getComputedStyle(th);
        const btn = th.querySelector('button');
        const btnCs = btn ? getComputedStyle(btn) : null;
        const indicators = Array.from(th.querySelectorAll('[data-sort-indicator], .sort-arrow, .sort-icon')).map(ind => ({
          text: (ind.textContent || '').trim(),
          opacity: effectiveOpacity(ind, th.parentElement),
        }));
        const hasVisibleIndicator = indicators.some(i => i.opacity > 0.1);
        const rawText = (th.textContent || '').trim();
        // Visible text excluding hidden sort indicators
        let visibleText = '';
        const walker = document.createTreeWalker(th, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          if (effectiveOpacity(node.parentElement, th.parentElement) > 0.1) {
            visibleText += node.nodeValue || '';
          }
        }
        return {
          colIndex: cIdx,
          tag: th.tagName.toLowerCase(),
          text: rawText,
          visibleText: visibleText.trim(),
          textAlign: cs.textAlign,
          direction: cs.direction || dir,
          position: cs.position,
          top: cs.top,
          left: cs.left,
          backgroundColor: cs.backgroundColor,
          theadPosition: theadCs?.position || null,
          theadTop: theadCs?.top || null,
          theadBg: theadCs?.backgroundColor || null,
          borderRightWidth: parseFloat(cs.borderRightWidth || '0'),
          boxShadow: cs.boxShadow,
          ariaSort: th.getAttribute('aria-sort'),
          dataSortable: th.getAttribute('data-sortable'),
          hasOnClick: Boolean(th.getAttribute('onclick') || th.querySelector('[onclick]')),
          hasButton: Boolean(btn),
          btnTextAlign: btnCs?.textAlign || null,
          hasVisibleIndicator,
          dataType: th.getAttribute('data-type'),
          dataCol: th.getAttribute('data-col'),
          dataIdentityCol: th.getAttribute('data-identity-col') === 'true',
        };
      });

      const tbody = table.querySelector('tbody');
      const bodyRowEls = tbody ? Array.from(tbody.querySelectorAll(':scope > tr')) : [];
      const rows = bodyRowEls.map((tr, rIdx) => {
        const trCs = getComputedStyle(tr);
        const trRect = tr.getBoundingClientRect();
        const cellEls = Array.from(tr.children).filter(el => el.tagName === 'TD' || el.tagName === 'TH');
        const cells = cellEls.map((td, cIdx) => {
          const cs = getComputedStyle(td);
          const rect = td.getBoundingClientRect();
          const text = (td.textContent || '').trim();
          const controls = td.querySelectorAll('button, input, select, textarea, a[role="button"], [role="button"]');
          const media = td.querySelectorAll('svg, img');
          const isControlOnly = text.length === 0 && (controls.length > 0 || media.length > 0);
          const isBadgeOrIconOnly = (text.length <= 2 && /[^\w\s]/.test(text)) || Boolean(td.querySelector('.badge, [data-badge]') && td.children.length === 1);

          // Check truncation on td or first block/inline-block child
          let truncatedChild = null;
          const firstChild = td.firstElementChild;
          if (firstChild) {
            const ccs = getComputedStyle(firstChild);
            truncatedChild = {
              overflowX: ccs.overflowX,
              textOverflow: ccs.textOverflow,
              whiteSpace: ccs.whiteSpace,
              scrollWidth: firstChild.scrollWidth,
              clientWidth: firstChild.clientWidth,
              height: firstChild.getBoundingClientRect().height,
            };
          }

          // Inspect buttons for row-action noise check
          const buttons = Array.from(td.querySelectorAll('button, [role="button"]')).map(b => {
            const label = (b.textContent || b.getAttribute('aria-label') || '').trim();
            const isPrimary = b.getAttribute('data-action-role') === 'primary';
            const isKebab = b.getAttribute('data-action-trigger') === 'kebab' || /^[⋮⋯]+$/.test(label) || /^(more|row menu|menu|options)$/i.test(label);
            return {
              label,
              isPrimary,
              isKebab,
              effectiveOpacity: effectiveOpacity(b, tr.parentElement),
            };
          });

          const borderBottom = parseFloat(cs.borderBottomWidth || '0');
          const fontSizePx = parseFloat(cs.fontSize || '14');
          const parsedLh = parseFloat(cs.lineHeight);
          const lineHeightPx = Number.isFinite(parsedLh) ? parsedLh : fontSizePx * 1.4;
          // Measure actual rendered text line count via Range.getClientRects()
          // so sibling wrapped cells stretching tr height never cause false positives.
          let textLineCount = 0;
          if (text.length > 0) {
            const lineTops = [];
            const tw = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
            let tn;
            while ((tn = tw.nextNode())) {
              if (!tn.nodeValue || !tn.nodeValue.trim()) continue;
              const rng = document.createRange();
              rng.selectNodeContents(tn);
              for (const r of rng.getClientRects()) {
                if (r.width < 0.5 || r.height < 0.5) continue;
                if (!lineTops.some(y => Math.abs(y - r.top) < 3)) {
                  lineTops.push(r.top);
                }
              }
            }
            textLineCount = lineTops.length;
          }

          return {
            colIndex: cIdx,
            text,
            textAlign: cs.textAlign,
            direction: cs.direction || dir,
            fontFamily: cs.fontFamily,
            fontVariantNumeric: cs.fontVariantNumeric,
            fontFeatureSettings: cs.fontFeatureSettings,
            fontSizePx,
            lineHeightPx,
            textLineCount,
            rectHeight: rect.height,
            scrollWidth: td.scrollWidth,
            clientWidth: td.clientWidth,
            overflowX: cs.overflowX,
            overflowY: cs.overflowY,
            textOverflow: cs.textOverflow,
            whiteSpace: cs.whiteSpace,
            position: cs.position,
            left: cs.left,
            backgroundColor: cs.backgroundColor,
            borderBottomWidth: borderBottom,
            borderRightWidth: parseFloat(cs.borderRightWidth || '0'),
            boxShadow: cs.boxShadow,
            dataType: td.getAttribute('data-type'),
            dataCol: td.getAttribute('data-col'),
            dataWrap: td.getAttribute('data-wrap') === 'true',
            dataIdentityCol: td.getAttribute('data-identity-col') === 'true',
            isControlOnly,
            isBadgeOrIconOnly,
            truncatedChild,
            buttons,
          };
        });

        return {
          rowIndex: rIdx,
          height: trRect.height,
          backgroundColor: trCs.backgroundColor,
          borderBottomWidth: parseFloat(trCs.borderBottomWidth || '0'),
          boxShadow: trCs.boxShadow,
          outline: trCs.outline,
          cells,
        };
      });

      const tfoot = table.querySelector('tfoot');
      const footerRow = tfoot ? tfoot.querySelector('tr') : null;
      const footerCells = footerRow
        ? Array.from(footerRow.children).map((td, cIdx) => {
            const cs = getComputedStyle(td);
            return {
              colIndex: cIdx,
              text: (td.textContent || '').trim(),
              textAlign: cs.textAlign,
              direction: cs.direction || dir,
            };
          })
        : [];

      results.push({
        tableIndex: tIdx,
        selector: table.id ? `table#${table.id}` : `table:nth-of-type(${tIdx + 1})`,
        zebraJustified: table.getAttribute('data-zebra-justified') === 'true',
        containerOverflowX,
        headers,
        rows,
        footerCells,
      });
    });

    return results;
  }, sectionSelector);

  // Measure real hover state change on first body row of each table
  for (const t of tables) {
    t.hoverProbe = null;
    if (t.rows.length === 0) continue;
    try {
      const scopeLoc = sectionSelector ? page.locator(sectionSelector).first() : page;
      const rowLoc = scopeLoc.locator('table').nth(t.tableIndex).locator('tbody > tr').first();
      const before = await rowLoc.evaluate(tr => {
        const td = tr.querySelector('td');
        const trCs = getComputedStyle(tr);
        const tdCs = td ? getComputedStyle(td) : null;
        return {
          trBg: trCs.backgroundColor,
          trShadow: trCs.boxShadow,
          trOutline: trCs.outline,
          tdBg: tdCs?.backgroundColor || null,
          tdShadow: tdCs?.boxShadow || null,
        };
      });
      await rowLoc.hover({ timeout: 2000 });
      await page.waitForTimeout(160);
      const after = await rowLoc.evaluate(tr => {
        const td = tr.querySelector('td');
        const trCs = getComputedStyle(tr);
        const tdCs = td ? getComputedStyle(td) : null;
        return {
          trBg: trCs.backgroundColor,
          trShadow: trCs.boxShadow,
          trOutline: trCs.outline,
          tdBg: tdCs?.backgroundColor || null,
          tdShadow: tdCs?.boxShadow || null,
        };
      });
      await page.mouse.move(1, 1);
      const changed =
        before.trBg !== after.trBg ||
        before.trShadow !== after.trShadow ||
        before.trOutline !== after.trOutline ||
        before.tdBg !== after.tdBg ||
        before.tdShadow !== after.tdShadow;
      t.hoverProbe = { before, after, changed };
    } catch (err) {
      t.hoverProbe = { error: err.message, changed: null };
    }
  }

  return tables;
}

const CHECK_REGISTRY = {
  'numeric-right-align'(table, rule) {
    const params = rule.params || {};
    const cols = detectColumnTypes(table, params.minNumericRatio ?? 0.8, params.minSamples ?? 2);
    const numCols = cols.filter(c => c.isNumeric);
    if (numCols.length === 0) return { status: 'SKIP', reason: 'No numeric columns detected' };
    const violations = [];
    for (const col of numCols) {
      const bad = col.bodyCells.filter(x => normalizeAlign(x.cell.textAlign, x.cell.direction) !== 'right');
      if (bad.length > 0) {
        violations.push({
          element: `${table.selector} col[${col.index + 1}] ("${col.headerText}")`,
          actual: `text-align: ${normalizeAlign(bad[0].cell.textAlign, bad[0].cell.direction)} (${bad.length}/${col.bodyCells.length} cells)`,
          expected: 'text-align: right (or end)',
        });
      }
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${numCols.length} numeric column(s)` };
  },

  'numeric-tabular-nums'(table, rule) {
    const params = rule.params || {};
    const acceptMonospace = params.acceptMonospace !== false;
    const cols = detectColumnTypes(table, params.minNumericRatio ?? 0.8, params.minSamples ?? 2);
    const numCols = cols.filter(c => c.isNumeric);
    if (numCols.length === 0) return { status: 'SKIP', reason: 'No numeric columns detected' };
    const violations = [];
    let monoCols = 0;
    for (const col of numCols) {
      let colUsedMono = false;
      const bad = col.bodyCells.filter(x => {
        const fvn = String(x.cell.fontVariantNumeric || '');
        const ffs = String(x.cell.fontFeatureSettings || '');
        const hasTabular = fvn.includes('tabular-nums') || /"tnum"\s*(1|on)?/i.test(ffs);
        if (hasTabular) return false;
        if (acceptMonospace && isMonospaceFontFamily(x.cell.fontFamily)) {
          colUsedMono = true;
          return false;
        }
        return true;
      });
      if (colUsedMono && bad.length === 0) monoCols += 1;
      if (bad.length > 0) {
        violations.push({
          element: `${table.selector} col[${col.index + 1}] ("${col.headerText}")`,
          actual: `font-variant-numeric: ${bad[0].cell.fontVariantNumeric || 'normal'} (font-family: ${bad[0].cell.fontFamily || 'unknown'})`,
          expected: 'font-variant-numeric: tabular-nums (or font-feature-settings: "tnum", or monospace font family)',
        });
      }
    }
    const monoNote = monoCols > 0 ? ` (${monoCols} via monospace)` : '';
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${numCols.length} numeric column(s)${monoNote}` };
  },

  'header-column-alignment'(table) {
    const cols = detectColumnTypes(table);
    if (cols.length === 0 || table.headers.length === 0 || table.rows.length === 0) {
      return { status: 'SKIP', reason: 'Table missing headers or body rows' };
    }
    const violations = [];
    for (const col of cols) {
      if (!col.header || col.bodyCells.length === 0) continue;
      const headerAlign = normalizeAlign(col.header.textAlign, col.header.direction);
      const bodyCounts = {};
      for (const x of col.bodyCells) {
        const a = normalizeAlign(x.cell.textAlign, x.cell.direction);
        bodyCounts[a] = (bodyCounts[a] || 0) + 1;
      }
      const dominantBodyAlign = Object.entries(bodyCounts).sort((a, b) => b[1] - a[1])[0][0];
      if (headerAlign !== dominantBodyAlign) {
        violations.push({
          element: `${table.selector} thead th:nth-child(${col.index + 1}) ("${col.headerText}")`,
          actual: `header text-align: ${headerAlign} vs body text-align: ${dominantBodyAlign}`,
          expected: `header text-align matching body (${dominantBodyAlign})`,
        });
      }
      if (col.footerCell && col.footerCell.text && !isPlaceholder(col.footerCell.text)) {
        const footerAlign = normalizeAlign(col.footerCell.textAlign, col.footerCell.direction);
        if (footerAlign !== dominantBodyAlign) {
          violations.push({
            element: `${table.selector} tfoot td:nth-child(${col.index + 1}) ("${col.headerText}")`,
            actual: `footer text-align: ${footerAlign} vs body text-align: ${dominantBodyAlign}`,
            expected: `footer text-align matching body (${dominantBodyAlign})`,
          });
        }
      }
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${cols.length} column(s)` };
  },

  'text-left-align'(table, rule) {
    const minAvg = rule.params?.minAvgTextLength ?? 10;
    const cols = detectColumnTypes(table);
    const textCols = cols.filter(c => !c.isNumeric && !c.isAction && !c.isSelect && !c.hasBadgesOrIconsOnly && c.avgTextLen >= minAvg);
    if (textCols.length === 0) return { status: 'SKIP', reason: 'No long text columns detected' };
    const violations = [];
    for (const col of textCols) {
      const bad = col.bodyCells.filter(x => normalizeAlign(x.cell.textAlign, x.cell.direction) !== 'left');
      if (bad.length > 0) {
        violations.push({
          element: `${table.selector} col[${col.index + 1}] ("${col.headerText}")`,
          actual: `text-align: ${normalizeAlign(bad[0].cell.textAlign, bad[0].cell.direction)}`,
          expected: 'text-align: left (for text/label columns)',
        });
      }
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${textCols.length} text column(s)` };
  },

  'no-zebra-default'(table, rule) {
    const minRows = rule.params?.minRows ?? 4;
    if (table.zebraJustified) return { status: 'PASS', checked: 'explicitly opted in via data-zebra-justified="true"' };
    if (table.rows.length < minRows) return { status: 'SKIP', reason: `Table has ${table.rows.length} rows (< ${minRows})` };

    // Use row background or first non-sticky cell background
    const rowBgs = table.rows.map(r => {
      if (parseColorAlpha(r.backgroundColor) > 0) return r.backgroundColor;
      const cell = r.cells.find(c => c.position !== 'sticky') || r.cells[0];
      return cell ? cell.backgroundColor : r.backgroundColor;
    });
    const evenBgs = rowBgs.filter((_, i) => i % 2 === 0);
    const oddBgs = rowBgs.filter((_, i) => i % 2 === 1);
    const evenUniform = evenBgs.every(b => b === evenBgs[0]);
    const oddUniform = oddBgs.every(b => b === oddBgs[0]);
    if (evenUniform && oddUniform && evenBgs[0] !== oddBgs[0]) {
      return {
        status: 'FAIL',
        violations: [{
          element: `${table.selector} tbody tr`,
          actual: `alternating row backgrounds (${evenBgs[0]} / ${oddBgs[0]}) without data-zebra-justified="true"`,
          expected: 'uniform row background with subtle hairline dividers',
        }],
      };
    }
    return { status: 'PASS', checked: `${table.rows.length} rows uniform` };
  },

  'row-hairline-divider'(table, rule) {
    const minB = rule.params?.minBorderPx ?? 0.5;
    const maxB = rule.params?.maxBorderPx ?? 1.5;
    if (table.rows.length < 2) return { status: 'SKIP', reason: 'Fewer than 2 body rows' };
    // Check all rows except last (last row border may legitimately be omitted)
    const sampleRows = table.rows.slice(0, -1);
    const violations = [];
    for (const r of sampleRows) {
      const hasRowBorder = r.borderBottomWidth >= minB && r.borderBottomWidth <= maxB;
      const cellBorders = r.cells.map(c => c.borderBottomWidth);
      const hasCellHairline = cellBorders.length > 0 && cellBorders.every(w => w >= minB && w <= maxB);
      const hasShadowDivider = r.boxShadow && r.boxShadow !== 'none';
      if (!hasRowBorder && !hasCellHairline && !hasShadowDivider) {
        const observed = cellBorders[0] ?? r.borderBottomWidth;
        violations.push({
          element: `${table.selector} tbody tr:nth-child(${r.rowIndex + 1})`,
          actual: `border-bottom-width: ${observed}px (box-shadow: ${r.boxShadow || 'none'})`,
          expected: `hairline divider ${minB}px–${maxB}px between rows`,
        });
        break;
      }
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${sampleRows.length} row dividers` };
  },

  'row-hover-feedback'(table) {
    if (table.rows.length === 0) return { status: 'SKIP', reason: 'No body rows' };
    if (!table.hoverProbe || table.hoverProbe.changed === null) {
      return { status: 'SKIP', reason: `Hover probe unavailable: ${table.hoverProbe?.error || 'unknown'}` };
    }
    if (!table.hoverProbe.changed) {
      return {
        status: 'FAIL',
        violations: [{
          element: `${table.selector} tbody tr:first-child`,
          actual: `resting bg=${table.hoverProbe.before.trBg} -> hover bg=${table.hoverProbe.after.trBg} (no visual delta)`,
          expected: 'distinct row hover background, outline, or box-shadow',
        }],
      };
    }
    return { status: 'PASS', checked: `hover delta detected (${table.hoverProbe.before.trBg} -> ${table.hoverProbe.after.trBg})` };
  },

  'row-height-density-token'(table, rule, designTokens) {
    if (table.rows.length === 0) return { status: 'SKIP', reason: 'No body rows' };
    const allowed = (designTokens?.densityRowHeightsPx?.length ? designTokens.densityRowHeightsPx : rule.params?.allowedHeightsPx) || [40, 48, 56];
    const tol = rule.params?.tolerancePx ?? 2;
    const maxVar = rule.params?.maxVariancePx ?? 4;

    // Exclude rows containing explicitly wrapped description cells
    const singleLineRows = table.rows.filter(r => !r.cells.some(c => c.dataWrap || c.dataType === 'description'));
    if (singleLineRows.length === 0) return { status: 'SKIP', reason: 'All rows contain explicit wrapped descriptions' };

    const heights = singleLineRows.map(r => Math.round(r.height * 10) / 10);
    const minH = Math.min(...heights);
    const maxH = Math.max(...heights);
    const violations = [];
    const matchingPreset = allowed.find(p => Math.abs(heights[0] - p) <= tol);
    if (!matchingPreset) {
      violations.push({
        element: `${table.selector} tbody tr`,
        actual: `row height ${heights[0]}px`,
        expected: `one of density presets [${allowed.join(', ')}]px (+/- ${tol}px)`,
      });
    } else if (maxH - minH > maxVar) {
      violations.push({
        element: `${table.selector} tbody tr`,
        actual: `inconsistent single-line row heights min=${minH}px max=${maxH}px (variance ${(maxH - minH).toFixed(1)}px)`,
        expected: `consistent density rhythm (variance <= ${maxVar}px)`,
      });
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${heights[0]}px matches ${matchingPreset}px preset` };
  },

  'no-shrunk-font-for-density'(table, rule, designTokens) {
    if (table.rows.length === 0) return { status: 'SKIP', reason: 'No body rows' };
    const minFont = designTokens?.tableCellMinPx ?? rule.params?.minFontSizePx ?? 13;
    const violations = [];
    for (const r of table.rows) {
      for (const c of r.cells) {
        if (c.isControlOnly || c.isBadgeOrIconOnly) continue;
        if (c.fontSizePx < minFont) {
          violations.push({
            element: `${table.selector} tbody tr:nth-child(${r.rowIndex + 1}) td:nth-child(${c.colIndex + 1})`,
            actual: `font-size: ${c.fontSizePx}px`,
            expected: `font-size >= ${minFont}px`,
          });
          break;
        }
      }
      if (violations.length) break;
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `body cell font-size >= ${minFont}px` };
  },

  'sticky-header'(table, rule) {
    if (table.headers.length === 0) return { status: 'SKIP', reason: 'No table headers' };
    const minAlpha = rule.params?.minBackgroundAlpha ?? 0.95;
    const violations = [];
    for (const th of table.headers) {
      const thSticky = th.position === 'sticky' && parseFloat(th.top) === 0;
      const theadSticky = th.theadPosition === 'sticky' && parseFloat(th.theadTop) === 0;
      const thAlpha = parseColorAlpha(th.backgroundColor);
      const theadAlpha = parseColorAlpha(th.theadBg);
      const effectiveAlpha = thSticky ? Math.max(thAlpha, theadAlpha) : theadAlpha;
      if (!thSticky && !theadSticky) {
        violations.push({
          element: `${table.selector} thead th:nth-child(${th.colIndex + 1}) ("${th.text}")`,
          actual: `position: ${th.position}, top: ${th.top}`,
          expected: 'position: sticky; top: 0px with opaque background',
        });
        break;
      }
      if (effectiveAlpha < minAlpha) {
        violations.push({
          element: `${table.selector} thead th:nth-child(${th.colIndex + 1}) ("${th.text}")`,
          actual: `background-color: ${th.backgroundColor} (alpha=${effectiveAlpha})`,
          expected: `opaque header background (alpha >= ${minAlpha})`,
        });
        break;
      }
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${table.headers.length} sticky opaque header(s)` };
  },

  'sticky-identity-on-overflow'(table, rule) {
    const threshold = rule.params?.overflowThresholdPx ?? 8;
    const minAlpha = rule.params?.minBackgroundAlpha ?? 0.95;
    if (table.containerOverflowX <= threshold) {
      return { status: 'SKIP', reason: `No horizontal overflow (${table.containerOverflowX}px <= ${threshold}px)` };
    }
    const idIdx = Math.max(0, table.headers.findIndex(h => h.dataIdentityCol));
    const th = table.headers[idIdx];
    const firstTd = table.rows[0]?.cells[idIdx];
    const violations = [];
    if (!th || !firstTd) return { status: 'SKIP', reason: 'Missing identity column cells' };

    const thPinned = th.position === 'sticky' && parseFloat(th.left) === 0;
    const tdPinned = firstTd.position === 'sticky' && parseFloat(firstTd.left) === 0;
    const tdAlpha = parseColorAlpha(firstTd.backgroundColor);
    const hasEdge = (firstTd.boxShadow && firstTd.boxShadow !== 'none') || firstTd.borderRightWidth > 0;

    if (!thPinned || !tdPinned) {
      violations.push({
        element: `${table.selector} col[${idIdx + 1}] ("${th.text}")`,
        actual: `th(${th.position}, left:${th.left}), td(${firstTd.position}, left:${firstTd.left}) on ${table.containerOverflowX}px horizontal overflow`,
        expected: 'position: sticky; left: 0px on both header and body identity cells',
      });
    } else if (tdAlpha < minAlpha || !hasEdge) {
      violations.push({
        element: `${table.selector} col[${idIdx + 1}] ("${th.text}")`,
        actual: `bg alpha=${tdAlpha}, border-right=${firstTd.borderRightWidth}px, box-shadow=${firstTd.boxShadow}`,
        expected: `opaque background (alpha >= ${minAlpha}) + edge divider/shadow`,
      });
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `pinned identity col "${th.text}" on ${table.containerOverflowX}px overflow` };
  },

  'no-blank-empty-cells'(table) {
    if (table.rows.length === 0) return { status: 'SKIP', reason: 'No body rows' };
    const cols = detectColumnTypes(table);
    const violations = [];
    for (const col of cols) {
      if (col.isAction || col.isSelect) continue;
      for (const x of col.bodyCells) {
        if (x.cell.isControlOnly) continue;
        if (x.cell.text.trim() === '') {
          violations.push({
            element: `${table.selector} tbody tr:nth-child(${x.rowIndex + 1}) td:nth-child(${col.index + 1}) ("${col.headerText}")`,
            actual: 'empty cell ("")',
            expected: 'explicit placeholder dash "—" (or real value)',
          });
          if (violations.length >= 5) break;
        }
      }
      if (violations.length >= 5) break;
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: 'no blank data cells' };
  },

  'no-truncated-numbers'(table) {
    const cols = detectColumnTypes(table);
    const numCols = cols.filter(c => c.isNumeric);
    if (numCols.length === 0) return { status: 'SKIP', reason: 'No numeric columns detected' };
    const violations = [];
    for (const col of numCols) {
      for (const x of col.bodyCells) {
        const c = x.cell;
        const literalEllipsis = /(\.\.\.|…)/.test(c.text);
        const cssClipped = c.scrollWidth > c.clientWidth + 1 && (c.overflowX === 'hidden' || c.textOverflow === 'ellipsis');
        const childClipped = c.truncatedChild && c.truncatedChild.scrollWidth > c.truncatedChild.clientWidth + 1 &&
          (c.truncatedChild.overflowX === 'hidden' || c.truncatedChild.textOverflow === 'ellipsis');
        if (literalEllipsis || cssClipped || childClipped) {
          violations.push({
            element: `${table.selector} tbody tr:nth-child(${x.rowIndex + 1}) td:nth-child(${col.index + 1}) ("${col.headerText}")`,
            actual: literalEllipsis ? `truncated text "${c.text}"` : `scrollWidth ${c.scrollWidth}px > clientWidth ${c.clientWidth}px (${c.textOverflow})`,
            expected: 'full untruncated numeric value (scrollWidth <= clientWidth)',
          });
          break;
        }
      }
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${numCols.length} numeric column(s) untruncated` };
  },

  'text-truncation-css-complete'(table, rule) {
    const maxLineRatio = rule.params?.maxLineRatio ?? 1.85;
    const cols = detectColumnTypes(table);
    const textCols = cols.filter(c => !c.isNumeric && !c.isDescription && !c.isAction && !c.isSelect);
    if (textCols.length === 0) return { status: 'SKIP', reason: 'No non-description text columns' };
    const violations = [];
    for (const col of textCols) {
      for (const x of col.bodyCells) {
        const c = x.cell;
        if (c.dataWrap || c.isControlOnly || c.text.length < 15) continue;

        const hasCompleteTdTrunc = c.textOverflow === 'ellipsis' && c.overflowX === 'hidden' && c.whiteSpace === 'nowrap';
        const hasCompleteChildTrunc = Boolean(
          c.truncatedChild &&
          c.truncatedChild.textOverflow === 'ellipsis' &&
          c.truncatedChild.overflowX === 'hidden' &&
          c.truncatedChild.whiteSpace === 'nowrap'
        );

        // Partial broken ellipsis declaration
        if (c.textOverflow === 'ellipsis' && !hasCompleteTdTrunc) {
          violations.push({
            element: `${table.selector} tbody tr:nth-child(${x.rowIndex + 1}) td:nth-child(${col.index + 1}) ("${col.headerText}")`,
            actual: `text-overflow: ellipsis with overflow-x: ${c.overflowX}, white-space: ${c.whiteSpace}`,
            expected: 'overflow: hidden + text-overflow: ellipsis + white-space: nowrap together',
          });
          break;
        }
        // Unintended multi-line wrap destroying row rhythm
        if (!hasCompleteTdTrunc && !hasCompleteChildTrunc && c.whiteSpace !== 'nowrap' && c.textLineCount > 1) {
          violations.push({
            element: `${table.selector} tbody tr:nth-child(${x.rowIndex + 1}) td:nth-child(${col.index + 1}) ("${col.headerText}")`,
            actual: `wrapped cell text across ${c.textLineCount} rendered lines (white-space: ${c.whiteSpace})`,
            expected: 'single-line ellipsis truncation (or mark column data-type="description" / data-wrap="true")',
          });
          break;
        }
      }
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${textCols.length} text column(s)` };
  },

  'consistent-column-number-format'(table) {
    const cols = detectColumnTypes(table);
    const numCols = cols.filter(c => c.isNumeric);
    if (numCols.length === 0) return { status: 'SKIP', reason: 'No numeric columns detected' };
    const violations = [];
    for (const col of numCols) {
      const sigs = new Set();
      const samples = [];
      for (const x of col.bodyCells) {
        const parsed = parseNumberFormatSignature(x.cell.text);
        if (parsed) {
          sigs.add(parsed.signature);
          if (samples.length < 4) samples.push(x.cell.text.trim());
        }
      }
      if (sigs.size > 1) {
        violations.push({
          element: `${table.selector} col[${col.index + 1}] ("${col.headerText}")`,
          actual: `mixed numeric formats [${[...sigs].join(', ')}] (samples: ${samples.join(', ')})`,
          expected: 'single consistent currency/unit placement and decimal precision per column',
        });
      }
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${numCols.length} numeric column(s) consistent` };
  },

  'no-always-visible-row-action-icons'(table, rule) {
    const minRows = rule.params?.minRows ?? 3;
    const minSecondary = rule.params?.minSecondaryButtons ?? 2;
    const maxOpacity = rule.params?.restingOpacityMax ?? 0.35;
    if (table.rows.length < minRows) return { status: 'SKIP', reason: `Table has ${table.rows.length} rows (< ${minRows})` };

    const cols = detectColumnTypes(table);
    const actionCols = cols.filter(c => c.isAction || c.bodyCells.some(x => x.cell.buttons.length >= minSecondary));
    if (actionCols.length === 0) return { status: 'SKIP', reason: 'No multi-button row action columns detected' };

    const violations = [];
    for (const col of actionCols) {
      let noisyRows = 0;
      for (const x of col.bodyCells) {
        const visibleSecondary = x.cell.buttons.filter(b => !b.isPrimary && !b.isKebab && b.effectiveOpacity > maxOpacity);
        if (visibleSecondary.length >= minSecondary) noisyRows += 1;
      }
      if (noisyRows >= minRows) {
        violations.push({
          element: `${table.selector} col[${col.index + 1}] ("${col.headerText}")`,
          actual: `${noisyRows}/${col.bodyCells.length} rows display >=${minSecondary} secondary action buttons at opacity > ${maxOpacity} at rest`,
          expected: 'hide secondary row actions at rest (reveal on :hover / :focus-within) while keeping a primary CTA or touch kebab',
        });
      }
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${actionCols.length} action column(s) clean at rest` };
  },

  'sort-headers-accessible-buttons'(table) {
    const sortableHeaders = table.headers.filter(h =>
      h.ariaSort !== null || h.dataSortable !== null || h.hasOnClick || h.hasVisibleIndicator
    );
    if (sortableHeaders.length === 0) return { status: 'SKIP', reason: 'No sortable headers declared' };
    const validAria = new Set(['ascending', 'descending', 'none']);
    const violations = [];
    for (const h of sortableHeaders) {
      if (!h.hasButton) {
        violations.push({
          element: `${table.selector} thead th:nth-child(${h.colIndex + 1}) ("${h.text}")`,
          actual: 'sortable header lacks a native <button> element',
          expected: 'wrap sortable header control in a real <button> with valid aria-sort',
        });
      }
      if (!validAria.has(String(h.ariaSort || ''))) {
        violations.push({
          element: `${table.selector} thead th:nth-child(${h.colIndex + 1}) ("${h.text}")`,
          actual: `aria-sort="${h.ariaSort ?? 'missing'}"`,
          expected: 'aria-sort="ascending" | "descending" | "none"',
        });
      }
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${sortableHeaders.length} sortable header(s)` };
  },

  'sort-arrow-active-only'(table) {
    const inactiveSortable = table.headers.filter(h => h.ariaSort === 'none');
    if (inactiveSortable.length === 0) return { status: 'SKIP', reason: 'No inactive sortable headers (aria-sort="none")' };
    const violations = [];
    for (const h of inactiveSortable) {
      if (h.hasVisibleIndicator || SORT_ARROW_GLYPH_RE.test(h.visibleText)) {
        violations.push({
          element: `${table.selector} thead th:nth-child(${h.colIndex + 1}) ("${h.visibleText}")`,
          actual: 'sort arrow visible on unsorted column (aria-sort="none")',
          expected: 'show sort arrow only on actively sorted column (aria-sort="ascending"|"descending")',
        });
      }
    }
    return violations.length ? { status: 'FAIL', violations } : { status: 'PASS', checked: `${inactiveSortable.length} unsorted header(s) arrow-free` };
  },
};

module.exports = {
  CHECK_REGISTRY,
  KNOWN_CHECKS: new Set(Object.keys(CHECK_REGISTRY)),
  extractTablesFromPage,
  detectColumnTypes,
  isNumericText,
  isMonospaceFontFamily,
  parseNumberFormatSignature,
  normalizeAlign,
  parseColorAlpha,
};
