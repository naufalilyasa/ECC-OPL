'use strict';

/**
 * Lightweight, read-only validator for completion reports following
 * `rules/evidence-conventions/completion-report-template.md`.
 *
 * Separates structural/semantic consistency (`formatValid`, `errors`) from
 * substantive task acceptance (`substantiveVerified` is ALWAYS false here:
 * complete headings never prove the owner's acceptance was met).
 */

const fs = require('node:fs');
const path = require('node:path');

const MATERIAL_REQUIRED_SECTIONS = Object.freeze([
  'Original requirement',
  'Route',
  'Acceptance (original)',
  'Completed scope',
  'Evidence',
  'Residual',
  'Blocker',
  'Not run',
  'Not verified',
  'Unknown outcome',
  'Owner gates (not crossed)',
  'Limits of this report',
]);

const VALID_AGGREGATES = new Set(['VERIFIED', 'PARTIALLY VERIFIED', 'FAILED', 'BLOCKED']);
const VALID_CHECK_STATUSES = new Set(['PASS', 'FAIL', 'BLOCKED', 'NOT_RUN', 'NOT_APPLICABLE']);

function extractSections(markdown) {
  const sections = new Map();
  let current = null;
  let buf = [];
  for (const line of String(markdown || '').split(/\r?\n/)) {
    const match = /^##\s+(.+?)\s*$/.exec(line);
    if (match) {
      if (current !== null) sections.set(current.toLowerCase(), buf.join('\n').trim());
      current = match[1];
      buf = [];
    } else if (current !== null) {
      buf.push(line);
    }
  }
  if (current !== null) sections.set(current.toLowerCase(), buf.join('\n').trim());
  return sections;
}

function parseEvidenceRows(evidenceBody) {
  const rows = [];
  for (const line of String(evidenceBody || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    if (/^\|\s*-+/.test(trimmed)) continue;
    const cells = trimmed.slice(1, -1).split('|').map(c => c.trim());
    if (cells.length < 2) continue;
    if (cells[0].toLowerCase() === 'check' && cells[1].toLowerCase() === 'status') continue;
    rows.push({
      check: cells[0],
      status: cells[1].toUpperCase(),
      method: cells[2] || '',
      result: cells[3] || '',
      qualification: cells[4] || '',
    });
  }
  return rows;
}

function parseAggregate(evidenceBody) {
  const match = /\bAggregate\s*:\s*\*{0,2}(VERIFIED|PARTIALLY VERIFIED|FAILED|BLOCKED)\*{0,2}/i.exec(String(evidenceBody || ''));
  return match ? match[1].toUpperCase() : null;
}

function isNonTrivialMissing(text) {
  const clean = String(text || '').trim().toLowerCase();
  return clean !== '' && clean !== 'none' && clean !== 'n/a' && !clean.startsWith('not_applicable') && clean !== '-';
}

/**
 * Validate a markdown completion report without mutating files or advancing any
 * workflow gate. Works from any project directory (`projectRoot` optional).
 */
function validateCompletionReport(markdown, options = {}) {
  const tier = options.tier === 'lightweight' ? 'lightweight' : 'material';
  const text = String(markdown || '');
  const errors = [];
  const warnings = [];

  if (text.trim() === '') {
    return {
      tier,
      formatValid: false,
      substantiveVerified: false,
      aggregate: null,
      errors: ['REPORT_EMPTY: Report content is empty.'],
      warnings,
      projectRoot: options.projectRoot ? path.resolve(options.projectRoot) : null,
    };
  }

  if (tier === 'lightweight') {
    const hasSubstance = text.trim().length >= 20;
    if (!hasSubstance) errors.push('LIGHTWEIGHT_TOO_SHORT: Describe action, check/evidence, result, and limits.');
    return {
      tier,
      formatValid: errors.length === 0,
      substantiveVerified: false,
      aggregate: parseAggregate(text),
      errors,
      warnings,
      projectRoot: options.projectRoot ? path.resolve(options.projectRoot) : null,
    };
  }

  const sections = extractSections(text);
  for (const name of MATERIAL_REQUIRED_SECTIONS) {
    if (!sections.has(name.toLowerCase())) {
      errors.push(`MISSING_SECTION: Required section "## ${name}" is absent.`);
    } else if (sections.get(name.toLowerCase()) === '') {
      errors.push(`EMPTY_SECTION: Section "## ${name}" is empty (write "none" if empty).`);
    }
  }

  const evidenceBody = sections.get('evidence') || '';
  const rows = parseEvidenceRows(evidenceBody);
  const aggregate = parseAggregate(evidenceBody);

  if (!aggregate || !VALID_AGGREGATES.has(aggregate)) {
    errors.push('MISSING_AGGREGATE: Evidence section must declare "Aggregate: VERIFIED | PARTIALLY VERIFIED | FAILED | BLOCKED".');
  }
  if (rows.length === 0) {
    errors.push('MISSING_EVIDENCE_ROWS: Evidence table must contain at least one check row.');
  }
  for (const row of rows) {
    if (!VALID_CHECK_STATUSES.has(row.status)) {
      errors.push(`INVALID_CHECK_STATUS: Check "${row.check}" has invalid status "${row.status}".`);
    }
  }

  const hasFail = rows.some(r => r.status === 'FAIL');
  const hasBlocked = rows.some(r => r.status === 'BLOCKED');
  const hasNotRun = rows.some(r => r.status === 'NOT_RUN');
  const hasNotVerifiedSection = isNonTrivialMissing(sections.get('not verified'));
  const hasNotRunSection = isNonTrivialMissing(sections.get('not run'));
  const hasUnknownSection = isNonTrivialMissing(sections.get('unknown outcome'));

  if (hasFail && aggregate && aggregate !== 'FAILED') {
    errors.push(`AGGREGATE_CONTRADICTION: Evidence contains FAIL check(s) so Aggregate MUST be FAILED (got "${aggregate}").`);
  }
  if (!hasFail && hasBlocked && aggregate === 'VERIFIED') {
    errors.push('AGGREGATE_CONTRADICTION: Evidence contains BLOCKED check(s); Aggregate cannot be VERIFIED.');
  }
  if (!hasFail && (hasNotRun || hasNotRunSection || hasNotVerifiedSection || hasUnknownSection) && aggregate === 'VERIFIED') {
    errors.push('AGGREGATE_CONTRADICTION: Report lists NOT_RUN / NOT_VERIFIED / UNKNOWN_OUTCOME items; Aggregate cannot be VERIFIED.');
  }
  if (!sections.has('delegation')) {
    warnings.push('RECOMMENDED_SECTION: "## Delegation" is recommended to record route, trigger, runtime, and session status.');
  }

  return {
    tier,
    formatValid: errors.length === 0,
    // Structural check NEVER certifies owner acceptance substantively.
    substantiveVerified: false,
    aggregate,
    checkCount: rows.length,
    errors,
    warnings,
    projectRoot: options.projectRoot ? path.resolve(options.projectRoot) : null,
  };
}

function validateReportFile(filePath, options = {}) {
  const abs = path.resolve(options.projectRoot || process.cwd(), filePath);
  const content = fs.readFileSync(abs, 'utf8');
  return validateCompletionReport(content, { ...options, projectRoot: options.projectRoot || path.dirname(abs) });
}

module.exports = {
  MATERIAL_REQUIRED_SECTIONS,
  VALID_AGGREGATES,
  VALID_CHECK_STATUSES,
  extractSections,
  parseAggregate,
  parseEvidenceRows,
  validateCompletionReport,
  validateReportFile,
};
