'use strict';

/**
 * R5.2/R5.3 semantic acceptance for recorded evidence.
 *
 * One recorded event carries what was executed; the current source decides
 * whether that evidence still applies. Execution result and acceptance
 * disposition are kept separate on purpose:
 *
 * - execution: the outcome the event recorded (pass, fail, partial, ...)
 * - acceptance: PASS only when the event passed AND every bound source digest
 *   still matches the current bytes.
 *
 * Sources are optional: only the digests the event recorded are checked. A
 * source that is missing, outside the root, or has no recorded digest is never
 * silently accepted.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE_FIELDS = Object.freeze([
  { kind: 'requirement', digestField: 'requirement_sha256' },
  { kind: 'test', digestField: 'test_sha256' },
  { kind: 'implementation', digestField: 'implementation_sha256' },
]);

const ACCEPTED_EXECUTION = new Set(['pass']);

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function validateAcceptance({ event, sources = {}, root } = {}) {
  if (!event || typeof event !== 'object') {
    return { execution: null, acceptance: 'UNVERIFIABLE', stale: [{ kind: 'event', reason: 'no event supplied' }] };
  }
  const execution = typeof event.outcome === 'string' ? event.outcome : null;
  const stale = [];
  const checked = [];

  for (const { kind, digestField } of SOURCE_FIELDS) {
    const file = sources[kind];
    if (!file) continue;
    const recorded = event[digestField];
    if (typeof recorded !== 'string' || !/^[0-9a-f]{64}$/.test(recorded)) {
      stale.push({ kind, reason: `no ${kind} digest recorded on the event` });
      continue;
    }
    const absolute = path.resolve(file);
    if (root) {
      const relative = path.relative(path.resolve(root), absolute);
      if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
        stale.push({ kind, path: absolute, reason: 'source is outside the repository root' });
        continue;
      }
    }
    let bytes;
    try {
      bytes = fs.readFileSync(absolute);
    } catch {
      stale.push({ kind, path: absolute, reason: 'source no longer exists' });
      continue;
    }
    const actual = sha256(bytes);
    checked.push({ kind, path: absolute, recorded, actual });
    if (actual !== recorded) {
      stale.push({
        kind,
        path: absolute,
        recorded,
        actual,
        // A changed test or requirement is a new identity; a changed
        // implementation is a moved target for the same test.
        reason: kind === 'implementation'
          ? 'implementation changed since the evidence was recorded'
          : `${kind} content changed since the evidence was recorded`,
      });
    }
  }

  let acceptance;
  if (stale.some(entry => entry.reason.includes('no ') && entry.reason.includes('digest'))) {
    acceptance = 'UNVERIFIABLE';
  } else if (stale.some(entry => entry.reason === 'source no longer exists'
    || entry.reason === 'source is outside the repository root')) {
    acceptance = 'UNVERIFIABLE';
  } else if (stale.length > 0) {
    acceptance = 'STALE';
  } else if (execution === 'partial') {
    acceptance = 'PARTIAL';
  } else if (execution === 'not_run' || execution === 'unsupported') {
    acceptance = execution.toUpperCase();
  } else if (ACCEPTED_EXECUTION.has(execution)) {
    acceptance = 'PASS';
  } else {
    acceptance = 'NOT_ACCEPTED';
  }

  return { execution, acceptance, stale, checked };
}

module.exports = { SOURCE_FIELDS, validateAcceptance };
