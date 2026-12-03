'use strict';

/**
 * Structured external-result verification.
 *
 * External output is untrusted data, not an exception, so every rejection is a
 * typed `{ ok: false, code }` value rather than a throw. Nothing here reinterprets
 * prose as a verdict, and no result can approve anything: the returned object is
 * advisory unless a mandatory result was verified.
 *
 * The identifier and digest rules are imported from the decision layer so the
 * prompt builder, the dispatcher and this verifier can never diverge: a value the
 * prompt accepts must be a value this verifier can bind.
 *
 * A transcript may contain the prompt echo above the peer's answer and terminal
 * scrollback below it. Results are therefore parsed as assignment-scoped blocks:
 * only a block that ends with `RESULT: COMPLETE` is a candidate. The prompt echo
 * has no completion marker and is ignored; more than one completed block is
 * refused rather than choosing the latest.
 */

const { ASSIGNMENT_ID_RE, HEX64 } = require('./decision');

const REQUIRED_FIELDS = Object.freeze(['VERDICT', 'REVIEWED_SHA256', 'BLOCKERS_OPEN', 'FINDINGS', 'RESULT']);
const MANDATORY_REQUIRED_FIELDS = Object.freeze([...REQUIRED_FIELDS, 'AUTHORITY']);
// A terminal renderer may indent the whole answer by its content gutter (AGY
// rendered every answer line with two leading spaces). Indentation is accepted
// only as a *consistent block-wide* prefix of at most four spaces, and only for
// the contract's own field names; arbitrary prose is never trimmed into a field.
// Some peers reproduce the prompt template's literal "> " marker; a consistent
// "> " prefix is accepted as a block prefix but never mixed with indentation.
const BLOCK_PREFIX = '(>[ \\t]?|[ ]{0,4})';
const ASSIGNMENT_RE = new RegExp(`^${BLOCK_PREFIX}ASSIGNMENT:[ \\t]*(\\S+)[ \\t]*$`);
const FIELD_RE = new RegExp(`^${BLOCK_PREFIX}(VERDICT|REVIEWED_SHA256|BLOCKERS_OPEN|FINDINGS|RESULT|AUTHORITY):[ \\t]*(.*)$`);
// The prompt echo may be rendered with a terminal prefix (`> `) and the same
// content gutter; only its identity plus REPOSITORY context is used.
const ECHO_ASSIGNMENT_RE = /^(?:>[ \t]?)?ASSIGNMENT:[ \t]*(\S+)[ \t]*$/;
const ECHO_REPOSITORY_RE = /^(?:>[ \t]?)?REPOSITORY:/;
const MANDATORY_AUTHORITY = 'MANDATORY_SPECIALIST_REVIEW';
const VERDICTS = Object.freeze(['APPROVE', 'REQUEST_CHANGES', 'BLOCKED']);
const NO_FINDINGS_RE = /^(none|<none>|no findings)\.?$/i;
const SAFE_COUNT_RE = /^\d{1,15}$/;

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fail(code, message, details = {}) {
  return { ok: false, code, message, details, advisory: true };
}

function normalizeDigest(value) {
  return String(value || '').trim().toLowerCase();
}

// A peer may restate the prompt's own output template with its assignment id
// substituted. That block carries placeholder digest/verdict/blocker values and
// must not make a genuine answer ambiguous. An answer-shaped block has a real
// identity, a 64-hex or "n/a" digest, a safe blocker count and a known verdict;
// field-level failures on a single fallback block still produce their specific
// code below.
function isAnswerShapedBlock(block) {
  if (!ASSIGNMENT_ID_RE.test(block.assignment)) return false;
  const digest = normalizeDigest(block.fields.get('REVIEWED_SHA256'));
  if (!(digest === 'n/a' || HEX64.test(digest))) return false;
  if (!SAFE_COUNT_RE.test(block.fields.get('BLOCKERS_OPEN') || '')) return false;
  if (!VERDICTS.includes(block.fields.get('VERDICT'))) return false;
  return true;
}

function blockSignature(lines, block) {
  const fields = [...block.fields.entries()].sort(([left], [right]) => left.localeCompare(right));
  return JSON.stringify({
    fields,
    findings: collectFindings(lines, block).trim(),
    duplicates: [...block.duplicates].sort(),
  });
}

/**
 * Split a transcript into assignment-scoped blocks. A block starts at an
 * `ASSIGNMENT:` line carrying a consistent prefix: zero to four spaces, or a
 * literal `> ` / `>` marker. Only field lines carrying exactly the block's
 * prefix belong to it, so a prompt echo, a quoted template, or a differently
 * rendered region cannot donate fields to the block.
 */
function parseBlocks(lines) {
  const blocks = [];
  let current = null;

  const close = () => {
    if (current) blocks.push(current);
    current = null;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    const assignmentMatch = ASSIGNMENT_RE.exec(raw);
    if (assignmentMatch) {
      close();
      current = {
        assignment: assignmentMatch[2],
        prefix: assignmentMatch[1],
        startIndex: index,
        reviewedLineIndex: -1,
        fields: new Map(),
        duplicates: new Set(),
        findingsLineIndex: -1,
      };
      continue;
    }
    if (!current) continue;
    const fieldMatch = FIELD_RE.exec(raw);
    if (!fieldMatch) continue;
    if (fieldMatch[1] !== current.prefix) continue;
    const name = fieldMatch[2];
    if (current.fields.has(name)) {
      current.duplicates.add(name);
    } else {
      current.fields.set(name, fieldMatch[3].trim());
      if (name === 'FINDINGS') current.findingsLineIndex = index;
      if (name === 'REVIEWED_SHA256') current.reviewedLineIndex = index;
    }
  }
  close();

  // A narrow pane can wrap the 64-hex value onto the line after the field name.
  // Join only a bare digest or "n/a" carrying the block's exact prefix; never
  // absorb prose or a following field into the value.
  for (const block of blocks) {
    if (block.fields.get('REVIEWED_SHA256') !== '' || block.reviewedLineIndex < 0) continue;
    const next = lines[block.reviewedLineIndex + 1];
    if (typeof next !== 'string') continue;
    const continuation = new RegExp(`^${escapeRegExp(block.prefix)}([0-9a-fA-F]{64}|n/a)[ \\t]*$`, 'i').exec(next);
    if (continuation) block.fields.set('REVIEWED_SHA256', continuation[1]);
  }
  return blocks;
}

function collectFindings(lines, block) {
  if (block.findingsLineIndex < 0) return '';
  const collected = [];
  const stripPrefix = raw => (block.prefix && raw.startsWith(block.prefix) ? raw.slice(block.prefix.length) : raw);
  for (let index = block.findingsLineIndex; index < lines.length; index += 1) {
    const raw = lines[index];
    if (index > block.findingsLineIndex) {
      const assignmentMatch = ASSIGNMENT_RE.exec(raw);
      if (assignmentMatch) break;
      const fieldMatch = FIELD_RE.exec(raw);
      if (fieldMatch && (fieldMatch[1] === block.prefix || fieldMatch[1] === '')) break;
    }
    if (index === block.findingsLineIndex) {
      collected.push(stripPrefix(raw).replace(/^FINDINGS:[ \t]*/, ''));
    } else {
      collected.push(stripPrefix(raw));
    }
  }
  return collected.join('\n').replace(/\s+$/, '');
}

/**
 * Locate the last prompt echo for the expected assignment. An echo is an
 * `ASSIGNMENT:` identity line whose following lines include the assignment's
 * `REPOSITORY:` context; the peer's own completed block never carries that
 * field. Returns the line index of the last echo, or -1 when the transcript
 * shows no echo (a session export, for example).
 */
function findEchoBoundary(lines, assignmentId) {
  let boundary = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const text = String(lines[index]).trim();
    const match = ECHO_ASSIGNMENT_RE.exec(text);
    if (!match || match[1] !== assignmentId) continue;
    const limit = Math.min(index + 3, lines.length - 1);
    for (let lookahead = index + 1; lookahead <= limit; lookahead += 1) {
      if (ECHO_REPOSITORY_RE.test(String(lines[lookahead]).trim())) {
        boundary = index;
        break;
      }
    }
  }
  return boundary;
}

/**
 * Verify one external assignment result against the current assignment identity
 * and expected artifact digest.
 *
 * @param {string} text - the peer's returned text
 * @param {object} expected
 * @param {string} expected.assignmentId
 * @param {string|'n/a'} expected.artifactSha256
 * @param {'advisory'|'mandatory'} [expected.mode]
 * @param {string} [expected.promptEcho] - the exact submitted prompt; when the
 *   transcript still contains its echo, only a completed block below the last
 *   echo is attributable to this submission.
 * @returns {object} { ok: true, verdict, reviewedSha256, blockersOpen, findings, advisory } or { ok: false, code }
 */
function verifyAssignmentResult(text, expected = {}) {
  const { assignmentId, artifactSha256, mode = 'advisory', promptEcho } = expected || {};
  if (mode !== 'advisory' && mode !== 'mandatory') {
    throw new TypeError('verifyAssignmentResult mode must be "advisory" or "mandatory"');
  }
  const mandatory = mode === 'mandatory';
  if (typeof assignmentId !== 'string' || !ASSIGNMENT_ID_RE.test(assignmentId)) {
    throw new TypeError('verifyAssignmentResult requires a valid assignmentId');
  }
  const expectedDigest = normalizeDigest(artifactSha256 === undefined ? 'n/a' : artifactSha256);
  if (!(expectedDigest === 'n/a' || HEX64.test(expectedDigest))) {
    throw new TypeError('verifyAssignmentResult requires a 64-hex artifactSha256 or "n/a"');
  }
  if (typeof text !== 'string' || text.trim() === '') {
    return fail('RESULT_UNSTRUCTURED', 'The peer returned no readable text to verify.');
  }

  const lines = text.split(/\r?\n/);
  const blocks = parseBlocks(lines);

  if (blocks.length === 0) {
    const sawField = lines.some(line => FIELD_RE.test(line));
    return sawField
      ? fail('RESULT_MISSING_FIELD', 'The result does not identify its assignment.', { field: 'ASSIGNMENT' })
      : fail('RESULT_UNSTRUCTURED', 'No structured assignment or verdict fields were found.');
  }

  const completed = blocks.filter(block => block.fields.get('RESULT') === 'COMPLETE');
  if (completed.length === 0) {
    return fail(
      'RESULT_INCOMPLETE',
      'No completed result block carrying the terminal "RESULT: COMPLETE" marker was found.',
    );
  }

  // Only blocks for this assignment can satisfy this submission. Scrollback
  // from an earlier, distinct assignment is not an error and is not a candidate.
  const current = completed.filter(block => block.assignment === assignmentId);
  if (current.length === 0) {
    const own = blocks.filter(block => block.assignment === assignmentId);
    if (own.length > 0) {
      return fail(
        'RESULT_INCOMPLETE',
        'The current assignment block is present but has no completed "RESULT: COMPLETE" marker.',
      );
    }
    return fail(
      'RESULT_ASSIGNMENT_MISMATCH',
      `The transcript contains no block for assignment "${assignmentId}".`,
      { field: 'ASSIGNMENT', found: completed.map(block => block.assignment), expected: assignmentId },
    );
  }
  // A peer can restate the prompt's own output template with its assignment id
  // substituted. Such a block is not an answer: its digest, verdict and blocker
  // fields are placeholders. Only answer-shaped blocks can make a second block
  // ambiguous; a single invalid fallback is still validated so the specific
  // failure code remains meaningful.
  const answerShaped = current.filter(isAnswerShapedBlock);
  if (answerShaped.length > 1) {
    const signature = blockSignature(lines, answerShaped[0]);
    const conflicting = answerShaped.some(block => blockSignature(lines, block) !== signature);
    return fail(
      conflicting ? 'RESULT_CONFLICT' : 'RESULT_DUPLICATE_FIELD',
      conflicting
        ? 'The transcript contains conflicting completed result blocks for this assignment; none can be accepted as an independent review.'
        : 'The transcript contains more than one completed result block for this assignment; a stale or repeated result is ambiguous.',
      { field: 'RESULT', blocks: answerShaped.length },
    );
  }

  const block = answerShaped.length === 1 ? answerShaped[0] : current[0];
  if (block.duplicates.size > 0) {
    const field = [...block.duplicates][0];
    return fail('RESULT_DUPLICATE_FIELD', `The result declares ${field} more than once.`, { field });
  }

  // Freshness. A same-assignment block above the last prompt echo came from an
  // earlier submission and must never be accepted for this one. A later
  // completed block (any assignment) means the pane has moved on and this
  // answer is no longer the newest attributable output.
  if (typeof promptEcho === 'string' && promptEcho.trim() !== '') {
    const boundary = findEchoBoundary(lines, assignmentId);
    if (boundary >= 0 && block.startIndex <= boundary) {
      return fail(
        'RESULT_INCOMPLETE',
        'The only completed result for this assignment precedes the current submission.',
        { field: 'ASSIGNMENT', stale: true },
      );
    }
    const newer = completed.find(candidate => isAnswerShapedBlock(candidate) && candidate.startIndex > block.startIndex);
    if (newer) {
      return fail(
        'RESULT_INCOMPLETE',
        'A newer completed result appeared after this assignment; output attribution is ambiguous.',
        { field: 'ASSIGNMENT', stale: true, newerAssignment: newer.assignment },
      );
    }
  }

  for (const field of mandatory ? MANDATORY_REQUIRED_FIELDS : REQUIRED_FIELDS) {
    if (!block.fields.has(field)) {
      if (field === 'AUTHORITY') {
        // A missing authority is an authority failure, not a generic missing
        // field: the mandatory path is only satisfied by the exact marker.
        return fail(
          'RESULT_AUTHORITY_MISMATCH',
          `A mandatory result requires AUTHORITY: ${MANDATORY_AUTHORITY}.`,
          { field: 'AUTHORITY', expected: MANDATORY_AUTHORITY },
        );
      }
      return fail('RESULT_MISSING_FIELD', `The result is missing ${field}.`, { field });
    }
  }

  if (mandatory) {
    if (block.fields.get('AUTHORITY') !== MANDATORY_AUTHORITY) {
      return fail(
        'RESULT_AUTHORITY_MISMATCH',
        `A mandatory result requires AUTHORITY: ${MANDATORY_AUTHORITY}.`,
        { field: 'AUTHORITY', expected: MANDATORY_AUTHORITY },
      );
    }
  } else if (block.fields.has('AUTHORITY')) {
    return fail(
      'RESULT_AUTHORITY_MISMATCH',
      'An advisory result must not carry an AUTHORITY field.',
      { field: 'AUTHORITY' },
    );
  }

  const reviewedRaw = block.fields.get('REVIEWED_SHA256');
  const reviewedSha256 = normalizeDigest(reviewedRaw);
  if (!(reviewedSha256 === 'n/a' || HEX64.test(reviewedSha256))) {
    return fail('RESULT_INVALID_DIGEST', `REVIEWED_SHA256 "${reviewedRaw}" is not a 64-hex digest or "n/a".`, {
      field: 'REVIEWED_SHA256',
    });
  }
  if (reviewedSha256 !== expectedDigest) {
    return fail(
      'RESULT_DIGEST_MISMATCH',
      `The result reviewed "${reviewedSha256}", but the assignment artifact is "${expectedDigest}".`,
      { field: 'REVIEWED_SHA256', found: reviewedSha256, expected: expectedDigest },
    );
  }

  const blockersRaw = block.fields.get('BLOCKERS_OPEN');
  if (!SAFE_COUNT_RE.test(blockersRaw)) {
    return fail('RESULT_INVALID_BLOCKERS', `BLOCKERS_OPEN "${blockersRaw}" is not a safe non-negative integer.`, {
      field: 'BLOCKERS_OPEN',
    });
  }
  const blockersOpen = Number.parseInt(blockersRaw, 10);
  if (!Number.isSafeInteger(blockersOpen)) {
    return fail('RESULT_INVALID_BLOCKERS', `BLOCKERS_OPEN "${blockersRaw}" exceeds the safe integer range.`, {
      field: 'BLOCKERS_OPEN',
    });
  }

  const verdict = block.fields.get('VERDICT');
  if (!VERDICTS.includes(verdict)) {
    return fail('RESULT_INVALID_VERDICT', `VERDICT "${verdict}" is not one of ${VERDICTS.join(', ')}.`, {
      field: 'VERDICT',
    });
  }
  if (verdict === 'APPROVE' && blockersOpen !== 0) {
    return fail('RESULT_INCONSISTENT_BLOCKERS', 'APPROVE requires BLOCKERS_OPEN to be 0.', {
      field: 'BLOCKERS_OPEN',
      verdict,
      blockersOpen,
    });
  }
  if (verdict === 'REQUEST_CHANGES' && blockersOpen === 0) {
    return fail('RESULT_INCONSISTENT_BLOCKERS', 'REQUEST_CHANGES requires at least one open blocker.', {
      field: 'BLOCKERS_OPEN',
      verdict,
      blockersOpen,
    });
  }

  const findings = collectFindings(lines, block).trim();
  if (findings === '') {
    return fail('RESULT_EMPTY_FINDINGS', 'FINDINGS is empty; use an explicit no-findings value for APPROVE.', {
      field: 'FINDINGS',
    });
  }
  if (verdict !== 'APPROVE' && NO_FINDINGS_RE.test(findings)) {
    return fail(
      'RESULT_EMPTY_FINDINGS',
      `${verdict} requires substantive findings, not a no-findings marker.`,
      { field: 'FINDINGS', verdict },
    );
  }

  return {
    ok: true,
    advisory: !mandatory,
    mandatory,
    authority: mandatory ? 'mandatory-specialist-review' : 'advisory-evidence-only',
    assignmentId,
    verdict,
    reviewedSha256,
    blockersOpen,
    findings,
  };
}

module.exports = {
  MANDATORY_REQUIRED_FIELDS,
  REQUIRED_FIELDS,
  VERDICTS,
  verifyAssignmentResult,
};
