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

function canonicalPath(target) {
  const resolved = path.resolve(target);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function isInside(root, target) {
  if (!root) return true;
  const relative = path.relative(canonicalPath(root), canonicalPath(target));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * A requirements identity file is JSON with a `requirements` array. When one is
 * supplied, the recorded requirement digest is compared to the entry named by
 * the event's requirement id, and the entry's source artifact is re-hashed: the
 * content identity and the plan it came from are both part of applicability.
 */
function requirementIdentity(bytes) {
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  }
  return parsed && Array.isArray(parsed.requirements) ? parsed : null;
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
    if (!isInside(root, absolute)) {
      stale.push({ kind, path: absolute, reason: 'source is outside the repository root', unverifiable: true });
      continue;
    }
    let bytes;
    try {
      bytes = fs.readFileSync(absolute);
    } catch {
      stale.push({ kind, path: absolute, reason: 'source no longer exists', unverifiable: true });
      continue;
    }
    if (kind === 'requirement') {
      const identity = requirementIdentity(bytes);
      if (identity) {
        const id = typeof event.requirement_id === 'string' ? event.requirement_id : null;
        const entry = id ? identity.requirements.find(item => item && item.id === id) : null;
        if (!entry) {
          stale.push({ kind, path: absolute, reason: `requirement ${id || '(none)'} is not present in the identity file`, unverifiable: true });
          continue;
        }
        const actual = typeof entry.contentSha256 === 'string' ? entry.contentSha256 : null;
        checked.push({ kind, path: absolute, recorded, actual });
        if (actual !== recorded) {
          stale.push({ kind, path: absolute, recorded, actual, reason: 'requirement content changed under the same id' });
          continue;
        }
        const sourcePath = entry.source && entry.source.path;
        const sourceSha = entry.source && entry.source.sha256;
        if (sourcePath && sourceSha) {
          if (!isInside(root, sourcePath)) {
            stale.push({ kind, path: sourcePath, reason: 'source is outside the repository root', unverifiable: true });
            continue;
          }
          let sourceBytes;
          try {
            sourceBytes = fs.readFileSync(path.resolve(sourcePath));
          } catch {
            stale.push({ kind, path: sourcePath, reason: 'requirement source artifact no longer exists', unverifiable: true });
            continue;
          }
          const actualSource = sha256(sourceBytes);
          if (actualSource !== sourceSha) {
            stale.push({ kind, path: sourcePath, recorded: sourceSha, actual: actualSource, reason: 'requirement source artifact changed since the identity was generated' });
          }
        }
        continue;
      }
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
  if (stale.some(entry => entry.unverifiable || (entry.reason.includes('no ') && entry.reason.includes('digest')))) {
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
