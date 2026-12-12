'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ITEMS = '.ecc-opl/work-items';
const { parsePlanRequirements, requirementDigest } = require('./work-item/work-item');
const { decisionFacts } = require('./decision-facts');

const ITEM_ID = /^WI-\d{8}-\d{3}-[a-z0-9-]+$/;
const DIGEST = /^[a-f0-9]{64}$/i;
const PREVIEW_EXTENSIONS = new Set(['.md', '.txt', '.json', '.jsonl', '.log']);
const LIMIT = 512 * 1024;
const PREVIEW_LIMIT = 24 * 1024;
const MAX_EVENTS = 400;
const text = value => typeof value === 'string' && value.trim() ? value : null;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const digest = value => text(value) && DIGEST.test(value) ? value : null;

function plainPath(root, relative, directory = false) {
  let file = root;
  const parts = relative.split('/');
  for (const [index, part] of parts.entries()) {
    if (!part || part === '.' || part === '..' || /[\\:\p{Cc}]/u.test(part)) {
      throw new Error('Unsafe path');
    }
    file = path.join(file, part);
    const stat = fs.lstatSync(file);
    const isDirectory = directory || index < parts.length - 1;
    if (isDirectory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) {
      throw new Error('Not a plain path');
    }
  }
  return file;
}

function readBytes(root, relative, limit = LIMIT) {
  const file = plainPath(root, relative);
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY
    | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  try {
    const opened = fs.fstatSync(descriptor);
    const current = fs.lstatSync(plainPath(root, relative));
    if (!opened.isFile() || opened.nlink !== 1 || opened.ino !== current.ino
        || opened.dev !== current.dev || opened.size > limit) throw new Error('Unreadable file');
    const buffer = Buffer.alloc(opened.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = fs.readSync(descriptor, buffer, offset, buffer.length - offset, null);
      if (!count) break;
      offset += count;
    }
    if (offset !== opened.size) throw new Error('File changed during read');
    return buffer.subarray(0, offset);
  } finally {
    fs.closeSync(descriptor);
  }
}

function readText(root, relative, limit) {
  return new TextDecoder('utf-8', { fatal: true }).decode(readBytes(root, relative, limit));
}

function readRecord(root, source, issues, required = false) {
  try {
    const data = JSON.parse(readText(root, source));
    if (!object(data)) throw new Error('Expected an object');
    return data;
  } catch (error) {
    if (error.code === 'ENOENT' && !required) return null;
    issues.push(`${source}: unavailable or invalid`);
    return undefined;
  }
}

function readEvents(root, source, issues) {
  let lines;
  try {
    lines = readText(root, source).split(/\r?\n/u);
  } catch (error) {
    if (error.code !== 'ENOENT') issues.push(`${source}: unavailable`);
    return [];
  }
  const events = [];
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    if (events.length >= MAX_EVENTS) {
      issues.push(`${source}: only the first ${MAX_EVENTS} valid events are shown`);
      break;
    }
    try {
      const data = JSON.parse(line);
      if (!object(data) || !text(data.artifact)) throw new Error('Expected an event');
      events.push({ data, source: `${source}:${index + 1}`, key: `event-${index + 1}` });
    } catch {
      if (issues.length < 20) issues.push(`${source}:${index + 1}: invalid event`);
    }
  }
  return events;
}

function stage(event) {
  if (event.artifact === 'approval') return 'Approval';
  if (event.artifact === 'review' || ['code-review', 'code-review-quick'].includes(event.workflow)) return 'Review';
  if (event.artifact === 'prd') return 'PRD';
  if (event.artifact === 'plan') return event.amends || event.supersedes ? 'Amendment' : 'Plan';
  if (['test', 'red', 'green', 'refactor', 'e2e'].includes(event.artifact)
      || ['tdd', 'e2e'].includes(event.workflow)) return 'TDD / test';
  if (event.artifact === 'acceptance' || event.workflow === 'verify') return 'Acceptance / verify';
  if (event.artifact === 'evidence') return 'Evidence';
  return 'Other history';
}

function isPlan(row) {
  return ['PRD', 'Plan', 'Amendment'].includes(row.kind);
}

function unique(rows) {
  return rows.length === 1 ? rows[0] : null;
}

function linkHistory(rows) {
  for (const [index, row] of rows.entries()) {
    const { data } = row;
    const earlier = rows.slice(0, index);
    const scope = previous => !data.scope || !previous.data.scope || data.scope === previous.data.scope;
    if (row.kind === 'Approval') {
      const approvalDigest = digest(data.plan_sha256) || digest(data.amends);
      const target = approvalDigest && unique(earlier.filter(previous => isPlan(previous) && scope(previous)
        && previous.data.plan_sha256 === approvalDigest));
      if (target) {
        row.parent = target.key;
        if (data.outcome === 'pass') target.approvedBy = row.key;
      } else {
        row.linkIssue = 'No unique earlier plan matched this approval’s recorded digest';
      }
      continue;
    }
    if (text(data.supersedes) || text(data.amends)) {
      const target = text(data.supersedes)
        ? unique(rows.filter(previous => previous.data.event_id === data.supersedes))
        : unique(earlier.filter(previous => isPlan(previous) && previous.data.plan_sha256 === digest(data.amends)));
      if (target && earlier.includes(target) && scope(target)
          && (!data.amends || digest(data.amends) === target.data.plan_sha256)) {
        row.parent = target.key;
        target.supersededBy = row.key;
      } else {
        row.linkIssue = 'Recorded lineage could not be linked uniquely';
      }
    } else if (digest(data.plan_sha256)) {
      const target = unique(earlier.filter(previous => isPlan(previous) && scope(previous)
        && previous.data.plan_sha256 === data.plan_sha256));
      if (target) row.parent = target.key;
    }
  }
}

function readPreview(root, prefix, recordedPath) {
  if (!recordedPath) return null;
  const relative = path.isAbsolute(recordedPath) ? path.relative(root, recordedPath).split(path.sep).join('/') : recordedPath;
  // Do not resolve paths in nested records, or turn recorded paths into URLs.
  if (!relative.startsWith(`${prefix}/`) || !PREVIEW_EXTENSIONS.has(path.extname(relative).toLowerCase())) return null;
  try {
    const content = readText(root, relative, PREVIEW_LIMIT);
    return content.includes('\0') ? null : { source: relative, text: content };
  } catch {
    return null;
  }
}

function acceptanceFrom(data) {
  if (!object(data)) return null;
  const record = object(data.acceptance) ? data.acceptance : data;
  if (data.syntheticEvidence === true || record.syntheticEvidence === true) return null;
  const acceptance = text(record.acceptance);
  const verificationStatus = text(record.verificationStatus);
  return acceptance || verificationStatus ? { acceptance, verificationStatus } : null;
}

function readScopedRecord(root, source, id, field, issues, required = false) {
  const data = readRecord(root, source, issues, required);
  if (!data) return null;
  if (data[field] === id || (!required && !Object.hasOwn(data, field))) return data;
  issues.push(`${source}: work item ID does not match its directory`);
  return null;
}

function readReceipts(root, source, id, issues) {
  const record = readRecord(root, source, issues);
  if (record === null) return { delivery: 'absent', receipts: [] };
  if (!record || record.version !== 1 || !Array.isArray(record.receipts)) {
    if (record) issues.push(`${source}: invalid receipt collection`);
    return { delivery: 'unavailable', receipts: [] };
  }
  const receipts = record.receipts.flatMap((data, index) => {
    if (!object(data) || data.work_item !== id || !text(data.disposition) || data.syntheticEvidence === true) {
      issues.push(`${source} · receipt ${index + 1}: invalid or not scoped to this item`);
      return [];
    }
    return [{ data, source, key: `receipt-${index + 1}`, entry: index + 1,
      kind: 'Delivery receipt', status: data.disposition, parent: null }];
  });
  return { delivery: receipts.length ? 'recorded' : record.receipts.length ? 'unavailable' : 'absent', receipts };
}

function integratedFixture(root, prefix) {
  // The integrated P1/P2 run stores a separate, explicitly marked fixture result.
  const source = `${prefix}/evidence/integrated-acceptance/result.json`;
  const data = readRecord(root, source, []);
  if (data?.syntheticEvidence !== true) return [];
  return [{ key: 'integrated-fixture', kind: 'Fixture evidence', source, data, parent: null }];
}

function readItem(root, id, { detail = true } = {}) {
  if (typeof id !== 'string' || !ITEM_ID.test(id)) return null;
  root = fs.realpathSync(root);
  const prefix = `${ITEMS}/${id}`;
  try { plainPath(root, prefix, true); } catch { return null; }
  const issues = [];
  const manifestSource = `${prefix}/manifest.json`;
  const progressSource = `${prefix}/progress.json`;
  const manifest = readScopedRecord(root, manifestSource, id, 'id', issues, true);
  const events = readEvents(root, `${prefix}/timeline.jsonl`, issues);
  const progress = readScopedRecord(root, progressSource, id, 'workItem', issues);
  // Prefer the last typed record in append order; progress and manifest are fallbacks, not event history.
  const recordedAcceptance = [
    { data: manifest, source: manifestSource },
    { data: progress, source: progressSource },
    ...events.filter(({ data }) => data.artifact === 'acceptance'),
  ].flatMap(({ data, source }) => {
    const record = acceptanceFrom(data);
    return record ? [{ ...record, source }] : [];
  }).at(-1);
  const receiptSource = `${prefix}/deliveries.json`;
  const { delivery, receipts } = readReceipts(root, receiptSource, id, issues);
  const requirementsSource = `${prefix}/plan/requirements.json`;
  const requirementsRecord = readRecord(root, requirementsSource, issues);
  const requirements = {
    source: requirementsSource,
    planSha256: digest(requirementsRecord?.planSha256),
    entries: Array.isArray(requirementsRecord?.requirements)
      ? requirementsRecord.requirements.flatMap((entry, index) => {
        if (!object(entry) || !text(entry.id) || !text(entry.content)) {
          if (issues.length < 20) issues.push(`${requirementsSource} · requirement ${index + 1}: invalid or incomplete`);
          return [];
        }
        return [{ id: entry.id, kind: text(entry.kind), content: entry.content,
          contentSha256: digest(entry.contentSha256), source: text(entry.source?.path) }];
      })
      : [],
  };
  const item = { id, title: text(manifest?.title) || text(manifest?.slug), status: text(manifest?.status),
    disposition: text(manifest?.disposition), manifestSource, acceptance: recordedAcceptance?.acceptance ?? null,
    verificationStatus: recordedAcceptance?.verificationStatus ?? null, acceptanceSource: recordedAcceptance?.source ?? null,
    fixture: manifest?.fixture === true, delivery, receiptSource, requirements, issues };
  return detail ? { ...item, rows: itemHistory(root, prefix, { events, manifest, progress, receipts }) } : item;
}

/**
 * Compact recorded-event chain for one item: kind, revision, outcome, timestamp, source and the
 * recorded note. Reads `timeline.jsonl` only (no artifact previews), so the main-view tree stays
 * cheap while every row still points at its source. Read-only.
 */
function readEventChain(root, id) {
  if (typeof id !== 'string' || !ITEM_ID.test(id)) return null;
  root = fs.realpathSync(root);
  const prefix = `${ITEMS}/${id}`;
  try { plainPath(root, prefix, true); } catch { return null; }
  return readEvents(root, `${prefix}/timeline.jsonl`, []).map(({ data, ...fields }) => ({
    kind: stage(data),
    revision: text(data.revision),
    status: text(data.outcome),
    at: text(data.ts),
    source: fields.source,
    note: text(data.note),
  }));
}

function itemHistory(root, prefix, { events, manifest, progress, receipts }) {
  const rows = events.map(({ data, ...fields }) => {
    const recordedPath = text(data.path);
    return { ...fields, data, kind: stage(data), revision: text(data.revision),
      status: text(data.outcome), at: text(data.ts), recordedPath, parent: null,
      file: readPreview(root, prefix, recordedPath) };
  });
  linkHistory(rows);
  if (manifest) rows.unshift({ key: 'manifest', data: manifest, kind: 'Item manifest', source: `${prefix}/manifest.json`, parent: null });
  if (progress) rows.push({ key: 'progress', data: progress, kind: 'Recorded progress', source: `${prefix}/progress.json`, parent: null });
  for (const row of rows.filter(row => row.file?.source.endsWith('.json'))) {
    // A referenced JSON artifact is inspectable, never an implicit status update.
    rows.push({ key: `evidence-${row.key}`, kind: 'Supporting evidence', source: row.file.source,
      file: row.file, parent: row.key });
  }
  return [...rows, ...receipts, ...integratedFixture(root, prefix)];
}

function readItems(root) {
  root = fs.realpathSync(root);
  try {
    const names = fs.readdirSync(plainPath(root, ITEMS, true), { withFileTypes: true });
    const items = names.filter(entry => entry.isDirectory() && ITEM_ID.test(entry.name))
      .map(entry => readItem(root, entry.name, { detail: false })).filter(Boolean)
      .sort((a, b) => b.id.localeCompare(a.id));
    return { items, issue: null };
  } catch (error) {
    return { items: [], issue: error.code === 'ENOENT' ? null : `${ITEMS}: unavailable` };
  }
}

// --- Unified Owner Decision View (Ronde D, WI-20261210-004) ---
//
// Aggregates, across every work item, the things that are recorded as waiting
// on an OWNER decision. Read-only: it reads manifests, timelines, progress and
// final-owner-reports and cites the source file for every entry. It never
// writes, never mutates acceptance, and never infers a status the files do not
// state (no synthetic scoring — the matched status string is shown verbatim).
//
// Detection heuristics (each entry carries the exact matched evidence):
//   gate-awaiting-approval — a plan/prd timeline event recorded with
//     outcome "pending_approval" and the item has NO approval event after it.
//   partial-blocked-status — a recorded partial/blocked/incomplete outcome, OR
//     an explicit "Status: PARTIAL|BLOCKED|..." declaration in the item's
//     final-owner-report.md.
//   residual-owner-decision — the item's final-owner-report.md records a named
//     residual / owner-decision marker awaiting an owner call.
const PARTIAL_STATUS_RE = /\b(partial|blocked|incomplete)\b/i;
const STATUS_LINE_RE = /status[^\n]{0,40}?\b(PARTIAL|BLOCKED|INCOMPLETE)\b/i;
const OWNER_DECISION_RE = /\b(owner decision|keputusan owner|menunggu keputusan owner|needs-owner-decision|awaiting owner|menunggu persetujuan owner|residual)\b/i;
const DECISION_CATEGORIES = Object.freeze({
  gate: 'gate-awaiting-approval',
  partial: 'partial-blocked-status',
  residual: 'residual-owner-decision',
});

function excerpt(match, source) {
  if (!match) return null;
  const value = match[0].trim();
  return { text: value, source };
}

/**
 * Build the Owner Decisions view for every work item under `.ecc-opl/work-items/`.
 * Read-only. Returns `{ categories, items, issue }` where `categories` maps each
 * category key to its labelled entries (each with a `source` file path and a
 * verbatim `evidence` excerpt), and `items` counts what was scanned.
 */
function readOwnerDecisions(root) {
  root = fs.realpathSync(root);
  const { items, issue } = readItems(root);
  const decisions = { gate: [], partial: [], residual: [] };
  let scanned = 0;

  for (const summary of items) {
    const id = summary.id;
    const prefix = `${ITEMS}/${id}`;
    const itemIssues = [];
    const manifestSource = `${prefix}/manifest.json`;
    const timelineSource = `${prefix}/timeline.jsonl`;
    const reportSource = `${prefix}/final-owner-report.md`;
    const base = { id, title: summary.title || id, status: summary.status || null, manifestSource };

    // Read the raw timeline to reason about recorded outcomes and approval order.
    const events = readEvents(root, timelineSource, itemIssues);
    scanned += 1;

    // An owner-decision view surfaces things still awaiting a decision, so an
    // item the manifest marks "closed" is treated as decided and excluded (its
    // historical partial/blocked outcomes are not live owner decisions).
    if ((summary.status || '').toLowerCase() === 'closed') continue;

    // A later approval opens a pending gate ONLY when it is a successful plan
    // approval bound to the SAME governing workflow AND the SAME plan identity.
    // Identity equality requires a digest that is actually PRESENT on both sides:
    // two absent digests are not an identity match, so a legacy digestless gate is
    // never silently resolved.
    const approvalOpens = (approval, pending, approvalIndex) => {
      if (approval.artifact !== 'approval') return false;
      if (approval.outcome !== 'pass') return false;
      if (text(approval.approval_kind) && approval.approval_kind !== 'plan') return false;
      const approvalWorkflow = text(approval.workflow);
      const pendingWorkflow = text(pending.workflow);
      // R1-F05: a missing governing workflow is not an identity match. Without a
      // recorded governing workflow on BOTH sides the relation is unknown, so the
      // gate stays fail-visible instead of being silently resolved by an approval
      // that names no governing workflow.
      if (!approvalWorkflow || !pendingWorkflow || approvalWorkflow !== pendingWorkflow) return false;
      // `supersedes` ON an approval means the approval replaces an earlier event; it
      // does not mean the approval is itself superseded. Only a LATER event that
      // names this approval's event id in `supersedes` closes it again.
      const approvalEventId = text(approval.event_id);
      if (approvalEventId) {
        const laterSupersede = events.some((event, index) => index > approvalIndex
          && text(event.data.supersedes) === approvalEventId);
        if (laterSupersede) return false;
      }
      const approvalDigest = digest(approval.plan_sha256);
      const pendingDigest = digest(pending.plan_sha256);
      return Boolean(approvalDigest) && Boolean(pendingDigest) && approvalDigest === pendingDigest;
    };
    const approvalEvents = events
      .map((event, index) => ({ data: event.data, index }));

    // Category 1 — a plan/prd awaiting approval with no later approval recorded.
    const pending = events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => event.data.outcome === 'pending_approval'
        && ['plan', 'prd'].includes(event.data.artifact));
    for (const { event, index } of pending) {
      const laterApproval = approvalEvents
        .some(approval => approval.index > index && approvalOpens(approval.data, event.data, approval.index));
      if (laterApproval) continue; // The gate was opened by a recorded, identity-bound approval.
      decisions.gate.push({
        ...base,
        category: DECISION_CATEGORIES.gate,
        reason: `A ${event.data.artifact} event is recorded with outcome "pending_approval"; no later plan approval bound to the same governing workflow and plan identity opens it.`,
        evidence: excerpt({ 0: `outcome: pending_approval` }, `${timelineSource}:${event.source.split(':').pop()}`),
        source: `${timelineSource}:${event.source.split(':').pop()}`,
        link: id,
        facts: decisionFacts({ ...event.data, kind: 'gate-awaiting-approval', applicability: 'pending',
          source: `${timelineSource}:${event.source.split(':').pop()}` }),
      });
    }

    // Category 2 — a recorded partial/blocked/incomplete outcome.
    const unresolved = events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => typeof event.data.outcome === 'string'
        && PARTIAL_STATUS_RE.test(event.data.outcome));
    for (const { event } of unresolved) {
      decisions.partial.push({
        ...base,
        category: DECISION_CATEGORIES.partial,
        reason: `A recorded ${event.data.artifact} event has outcome "${event.data.outcome}".`,
        evidence: excerpt({ 0: `outcome: ${event.data.outcome}` }, `${timelineSource}:${event.source.split(':').pop()}`),
        source: `${timelineSource}:${event.source.split(':').pop()}`,
        link: id,
        facts: decisionFacts({ ...event.data, kind: 'partial-status',
          source: `${timelineSource}:${event.source.split(':').pop()}` }),
      });
    }

    // Category 2 (report) + Category 3 — explicit status / owner-decision in the report.
    let reportText = null;
    try {
      reportText = readText(root, reportSource);
    } catch {
      reportText = null; // No final-owner-report recorded for this item.
    }
    if (reportText) {
      const statusLine = STATUS_LINE_RE.exec(reportText);
      if (statusLine) {
        decisions.partial.push({
          ...base,
          category: DECISION_CATEGORIES.partial,
          reason: `The item's final-owner-report declares a ${statusLine[1].toUpperCase()} status.`,
          evidence: excerpt(statusLine, reportSource),
          source: reportSource,
          link: id,
          facts: decisionFacts({ kind: 'partial-status', applicability: 'reported', source: reportSource }),
        });
      }
      const ownerMarker = OWNER_DECISION_RE.exec(reportText);
      if (ownerMarker) {
        decisions.residual.push({
          ...base,
          category: DECISION_CATEGORIES.residual,
          reason: 'The item\'s final-owner-report records a residual / owner-decision item awaiting an owner call.',
          evidence: excerpt(ownerMarker, reportSource),
          source: reportSource,
          link: id,
          facts: decisionFacts({ kind: 'residual-owner-decision', applicability: 'pending', source: reportSource }),
        });
      }
    }
  }

  return {
    categories: [
      { key: 'gate', label: 'Gate awaiting approval', decision: DECISION_CATEGORIES.gate, entries: decisions.gate },
      { key: 'partial', label: 'Partial / blocked status', decision: DECISION_CATEGORIES.partial, entries: decisions.partial },
      { key: 'residual', label: 'Residual awaiting an owner decision', decision: DECISION_CATEGORIES.residual, entries: decisions.residual },
    ],
    items: { scanned, total: items.length },
    issue,
  };
}

// --- Requirement Traceability Matrix (Ronde E, WI-20261210-005) ---
//
// Per work item, a matrix requirement <-> test <-> evidence <-> verificationStatus
// built ONLY from data recorded in the item's own `.ecc-opl` files. Read-only.
//
// Linking rules (documented in the final report) — a relationship is shown ONLY
// when a recorded field explicitly binds it; anything else is an honest, labelled
// gap. No name-similarity guessing, no invented links.
//
//   requirement — an acceptance event that records `requirement_id` (the P2
//     identity shape), OR a requirement parsed from a recorded plan/PRD markdown
//     file that is present on disk. A plan referenced only by a gone file is
//     reported as `no requirement file on disk`, not parsed from a guess.
//   test        — the acceptance event's recorded `test_sha256` (and/or test path).
//   evidence    — the file path recorded on the acceptance/verification event.
//   verificationStatus — the P2 value recorded for the requirement/event
//     (PASS_VERIFIED / EXECUTION_ONLY / PASS_REPORTED / NOT_APPLICABLE), verbatim.
//
// A work item whose integrated-acceptance evidence is an explicitly-marked
// synthetic fixture (syntheticEvidence: true) is reported in a separate
// `fixture` block, never merged into the item's own status (consistent with the
// A-8 / A-10 treatment of fixture results).
const VERIFICATION_STATUSES = ['PASS_VERIFIED', 'EXECUTION_ONLY', 'PASS_REPORTED', 'NOT_APPLICABLE'];

function recordedVerificationStatus(value) {
  return typeof value === 'string' && VERIFICATION_STATUSES.includes(value) ? value : null;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Find the explicitly-marked synthetic integrated-acceptance fixture for an item, if any. */
function traceabilityFixture(root, prefix) {
  const source = `${prefix}/evidence/integrated-acceptance/result.json`;
  const data = readRecord(root, source, []);
  if (data?.syntheticEvidence !== true) return null;
  const itemTimeline = readEvents(root, `${prefix}/evidence/integrated-acceptance/fixture-item/timeline.jsonl`, []);
  const acceptance = itemTimeline.filter(({ data: event }) => event.artifact === 'acceptance');
  const rows = acceptance.map(({ data: event, source: eventSource }) => {
    const requirementId = text(event.requirement_id);
    return {
      requirementId: requirementId || null,
      test: text(event.test_sha256) ? { sha256: event.test_sha256, source: eventSource } : null,
      implementation: text(event.implementation_sha256) ? { sha256: event.implementation_sha256, source: eventSource } : null,
      requirementSha256: digest(event.requirement_sha256),
      evidence: text(event.path) ? { path: event.path, source: eventSource } : null,
      verificationStatus: recordedVerificationStatus(event.verificationStatus),
      outcome: text(event.outcome),
      source: eventSource,
    };
  });
  return {
    fixture: true,
    syntheticEvidence: true,
    source,
    label: 'Synthetic integrated-acceptance fixture — fixture data, not this item\'s own acceptance status',
    rows,
    // The fixture records its own P2 checks (verificationStatus values) in
    // result.json; shown verbatim and clearly scoped to the fixture.
    checks: isPlainObject(data.checks) ? data.checks : null,
    recordedStatuses: (() => {
      const found = [];
      const walk = (value, path) => {
        if (typeof value === 'string') {
          if (VERIFICATION_STATUSES.includes(value)) found.push({ path, value });
          return;
        }
        if (isPlainObject(value)) for (const [key, nested] of Object.entries(value)) walk(nested, path ? `${path}.${key}` : key);
        if (Array.isArray(value)) value.forEach((nested, index) => walk(nested, `${path}[${index}]`));
      };
      walk(data.checks, 'checks');
      return found;
    })(),
  };
}

/**
 * Build the Requirement Traceability Matrix for every work item. Read-only.
 * Returns `{ items, issue }` where each item carries its `rows` (one per
 * recorded requirement, with labelled gaps), a `summary` (counts from real
 * data), a separate `fixture` block when a synthetic fixture is present, and
 * the item-level `verificationStatus` recorded in its manifest/progress/acceptance.
 */
function readTraceabilityMatrix(root) {
  root = fs.realpathSync(root);
  const { items, issue } = readItems(root);
  const matrix = [];

  for (const summary of items) {
    const id = summary.id;
    const prefix = `${ITEMS}/${id}`;
    const readIssues = [];
    const manifestSource = `${prefix}/manifest.json`;
    const timelineSource = `${prefix}/timeline.jsonl`;
    const progressSource = `${prefix}/progress.json`;

    const manifest = readScopedRecord(root, manifestSource, id, 'id', readIssues, true);
    const progress = readScopedRecord(root, progressSource, id, 'workItem', readIssues);
    const events = readEvents(root, timelineSource, readIssues);

    // Item-level P2 verificationStatus, from the same records acceptance reads.
    const acceptanceRecord = [
      { data: manifest, source: manifestSource },
      { data: progress, source: progressSource },
      ...events.filter(({ data }) => data.artifact === 'acceptance'),
    ].flatMap(({ data, source }) => {
      const record = acceptanceFrom(data);
      return record ? [{ ...record, source }] : [];
    }).at(-1);

    // Requirements recorded on any timeline event. Identity is not tied to an
    // artifact name: tdd, verify, review and acceptance events all carry it,
    // and filtering by label silently discarded recorded evidence.
    const acceptanceRows = events
      .filter(({ data }) => text(data.requirement_id))
      .map(({ data: event, source: eventSource }) => ({
        requirementId: event.requirement_id,
        requirementSha256: digest(event.requirement_sha256),
        test: text(event.test_sha256) ? { sha256: event.test_sha256, source: eventSource } : null,
        implementation: text(event.implementation_sha256) ? { sha256: event.implementation_sha256, source: eventSource } : null,
        evidence: text(event.path) ? { path: event.path, source: eventSource } : null,
        verificationStatus: recordedVerificationStatus(event.verificationStatus),
        outcome: text(event.outcome),
        source: eventSource,
        recordedIn: `timeline.jsonl (${text(event.artifact) || text(event.workflow) || 'recorded'} event)`,
      }));

    // Requirements declared in the item's generated identity file. Events stay
    // authoritative: an identity row is only added when no event records it.
    const identitySource = `${prefix}/plan/requirements.json`;
    const identityRecord = readRecord(root, identitySource, readIssues);
    const identityRows = (Array.isArray(identityRecord?.requirements) ? identityRecord.requirements : [])
      .filter(requirement => text(requirement?.id))
      .map(requirement => ({
        requirementId: requirement.id,
        requirementSha256: digest(requirement.contentSha256),
        requirementText: text(requirement.content),
        test: null,
        implementation: null,
        evidence: { path: identitySource, source: identitySource },
        verificationStatus: null,
        outcome: null,
        source: identitySource,
        recordedIn: 'plan/requirements.json',
      }));

    // Requirements parsed from a recorded plan/PRD markdown file present on disk.
    const planRows = [];
    for (const event of events) {
      if (!['plan', 'prd'].includes(event.data.artifact)) continue;
      const recordedPath = text(event.data.path);
      if (!recordedPath) continue;
      const relative = path.isAbsolute(recordedPath) ? path.relative(root, recordedPath).split(path.sep).join('/') : recordedPath;
      let requirements = null;
      try {
        requirements = parsePlanRequirements(readText(root, relative));
      } catch {
        requirements = null; // Plan file not on disk -> honest gap, never guessed.
      }
      if (requirements && requirements.length) {
        for (const requirement of requirements) {
          planRows.push({
            requirementId: requirement.id,
            requirementSha256: requirement.contentSha256,
            requirementText: requirement.content,
            test: null,
            evidence: { path: relative, source: `${timelineSource}` },
            verificationStatus: null,
            source: `${timelineSource}`,
            recordedIn: 'plan/PRD file (parsed requirements)',
          });
        }
      }
    }

    // One relation per requirement id. Several events may record the same
    // requirement id (red then green then an amendment), and identity is the
    // requirement DIGEST, not the id: when the current digest differs from the
    // digest a verification was recorded against, the historical verification is
    // not current. It stays visible in `history` and never supplies the current
    // status. Counts do not inflate with re-runs.
    const relations = new Map();
    for (const row of acceptanceRows) {
      const prior = relations.get(row.requirementId);
      const entry = {
        requirementSha256: row.requirementSha256,
        verificationStatus: row.verificationStatus,
        test: row.test,
        implementation: row.implementation,
        evidence: row.evidence,
        outcome: row.outcome,
        source: row.source,
        recordedIn: row.recordedIn,
      };
      relations.set(row.requirementId, {
        ...(prior || {}),
        ...row,
        history: [...(prior?.history || []), entry],
        sources: prior ? [...(prior.sources || [prior.source]), row.source] : [row.source],
      });
    }
    // The generated identity file, when present, states the CURRENT digest for an
    // id. It wins over whatever digest older events recorded, so a regenerated
    // requirements.json is visible instead of being masked by stale history.
    const identityDigestById = new Map(identityRows.map(row => [row.requirementId, row.requirementSha256]));
    const collapsedRows = [...relations.values()].map(row => {
      const identityDigest = identityDigestById.get(row.requirementId) ?? null;
      const lastDigest = digest(row.requirementSha256);
      const historicalDigests = [...new Set(
        row.history.map(entry => digest(entry.requirementSha256)).filter(Boolean),
      )];
      const currentDigest = identityDigest ?? lastDigest;
      // A row is LEGACY only when no event ever recorded a digest. A row whose
      // digest was known and then erased by digestless bookkeeping has an UNKNOWN
      // current identity: its historical verification must not read as current.
      const identityUnknown = currentDigest === null && historicalDigests.length > 0;
      const carriesEvidence = entry => Boolean(entry.verificationStatus
        || (entry.test && entry.implementation));
      // With a current digest, only same-digest evidence counts. Legacy rows that
      // never recorded a digest keep their latest complete relation (the documented
      // pre-identity behaviour); a row with an UNKNOWN identity resolves nothing.
      const currentRow = identityUnknown
        ? null
        : [...row.history].reverse().find(entry => (currentDigest === null
          ? carriesEvidence(entry)
          : digest(entry.requirementSha256) === currentDigest && carriesEvidence(entry))) || null;
      const relationBasis = currentRow
        ? (currentDigest !== null && digest(currentRow.requirementSha256) === currentDigest
          ? 'digest-matched'
          : 'latest recorded relation')
        : null;
      return {
        ...row,
        requirementSha256: currentDigest,
        verificationStatus: currentRow ? currentRow.verificationStatus : null,
        test: currentRow ? currentRow.test : null,
        implementation: currentRow ? currentRow.implementation : null,
        // R1-F05: attribute the row to the SAME recorded event that supplied the
        // relation. A later bookkeeping event must never lend its path/source to a
        // relation it did not record — or, when no digest identifies the current
        // relation, `relationBasis` says so explicitly.
        evidence: currentRow ? currentRow.evidence : row.evidence,
        outcome: currentRow ? currentRow.outcome : null,
        source: currentRow ? currentRow.source : row.source,
        recordedIn: currentRow ? currentRow.recordedIn : row.recordedIn,
        relationBasis,
        identityChanged: identityUnknown
          || (identityDigest !== null
            && digest(row.requirementSha256) !== null
            && row.requirementSha256 !== identityDigest),
        // Owner-readable identity state, rendered by the Matrix (not only modelled):
        // CURRENT   - a known digest with matching evidence
        // HISTORICAL- a known digest whose evidence does not match it
        // UNKNOWN   - identity was recorded and then erased; nothing is current
        // LEGACY    - no digest was ever recorded
        identityState: currentDigest === null
          ? (identityUnknown ? 'UNKNOWN' : 'LEGACY')
          : (currentRow ? 'CURRENT' : 'HISTORICAL'),
        history: row.history,
      };
    });

    const eventIds = new Set(collapsedRows.map(row => row.requirementId));
    const identityIds = new Set(identityRows.map(row => row.requirementId));
    const rows = [
      ...collapsedRows,
      ...identityRows.filter(row => !eventIds.has(row.requirementId)),
      // A plan parse and a generated identity describe the same requirements:
      // the recorded identity wins, so counts are never doubled.
      ...planRows.filter(row => !eventIds.has(row.requirementId) && !identityIds.has(row.requirementId)),
    ];
    const linked = rows.filter(row => row.test || row.verificationStatus).length;
    matrix.push({
      id,
      title: summary.title || id,
      status: summary.status || null,
      manifestSource,
      verificationStatus: acceptanceRecord?.verificationStatus ?? null,
      acceptance: acceptanceRecord?.acceptance ?? null,
      acceptanceSource: acceptanceRecord?.source ?? null,
      rows,
      fixture: traceabilityFixture(root, prefix),
      summary: {
        requirements: rows.length,
        linkedTestOrStatus: linked,
        gaps: rows.length - linked,
        note: rows.length ? null : 'No requirement identity recorded in this item\'s files (no acceptance event with requirement_id, no on-disk plan/PRD to parse).',
      },
      issues: readIssues,
    });
  }

  return { items: matrix, issue };
}

// --- Operational Intelligence (Ronde J, WI-20261210-011) ---
//
// Efficiency analytics computed ONLY from data that already exists:
//   - work-item manifests + recorded timeline events under .ecc-opl/work-items/
//     (this repository only),
//   - the doctor capability fleet for the three surfaces, injected by the caller
//     (Explorer builds it live from scripts/lib/doctor-capability.js).
//
// Read-only: it never writes a manifest/timeline/progress/acceptance file. Every
// number carries the source path it was derived from. It never invents trends,
// projections, or cost — the limitation block travels with the data.
const ANALYTICS_ARTIFACTS = Object.freeze(['plan', 'review', 'approval', 'acceptance', 'evidence']);
const ANALYTICS_LIMITATIONS = Object.freeze({
  present: [
    'Inventaris mentah yang tercatat: setiap direktori work item di bawah .ecc-opl/work-items/ (hanya repositori ini) dan kejadian linimasa yang tercatat.',
    'Status kapabilitas Doctor untuk 3 permukaan (global, AGY cc-reminder, AGY rlogic-wms), dibaca langsung dari scripts/lib/doctor-capability.js.',
  ],
  absent: [
    'Pemisahan item simulasi hanya memakai penanda fixture eksplisit di manifest. Item sintetis tanpa penanda dihitung sebagai item nyata; tidak ada heuristik yang menebaknya.',
    'Pengukuran operasional formal A-1 (mulai 16 Des 2026) — belum tercatat.',
    'Tren antar-periode (efisiensi naik/turun) — tidak ada periode pembanding sebelumnya di data ini.',
    'Biaya atau pemakaian token per ronde — tidak tercatat di sumber mana pun yang diizinkan.',
    'Durasi waktu nyata di luar rentang antar stempel waktu kejadian tercatat (celah idle tidak diketahui).',
    'Riwayat kejadian lengkap untuk setiap item — sebagian item hanya mencatat pembuatan manifest, sehingga hitungan rencana/tinjauan/persetujuan 0 karena tidak ada rekaman, bukan bukti bahwa tidak pernah terjadi.',
    'Berkas linimasa yang hilang, kosong, atau tidak terbaca dilaporkan sebagai status cakupan tersendiri dan tidak pernah diperlakukan sebagai nol aktivitas.',
    'Penambahan mundur spekulatif — tidak ada kejadian yang dikarang untuk mengisi celah.',
    'Klaim produktivitas — hitungan kejadian tercatat bukan ukuran produktivitas.',
  ],
  rule: 'Jangan menyimpulkan tren, proyeksi, atau biaya dari data yang tidak dimuat tampilan ini.',
});

function parseTimestamp(value) {
  if (!text(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// Coverage states for an item's recorded timeline. "eventCount === 0" conflates a
// missing file, an empty file, a manifest-only file, and a file whose every line
// is invalid; each is a different fact about the record and is reported apart.
function timelineCoverage(root, source) {
  let size;
  try {
    size = fs.lstatSync(plainPath(root, source)).size;
  } catch (error) {
    return error.code === 'ENOENT' ? 'missing' : 'unreadable';
  }
  if (size === 0) return 'empty';
  const events = readEvents(root, source, []);
  if (!events.length) return 'unreadable';
  return events.some(({ data }) => text(data.artifact) !== 'manifest') ? 'substantive' : 'manifest-only';
}

function summarizeAnalyticsItem(root, id) {
  const prefix = `${ITEMS}/${id}`;
  const issues = [];
  const manifest = readScopedRecord(root, `${prefix}/manifest.json`, id, 'id', issues, false) || {};
  const events = readEvents(root, `${prefix}/timeline.jsonl`, issues).map(({ data }) => data);
  const stamps = events.map(event => parseTimestamp(event.ts)).filter(value => value !== null);
  const createdTs = parseTimestamp(manifest.created) ?? (stamps.length ? Math.min(...stamps) : null);
  const lastTs = stamps.length ? Math.max(...stamps) : createdTs;
  const counts = {};
  for (const name of ANALYTICS_ARTIFACTS) counts[name] = 0;
  for (const event of events) if (Object.prototype.hasOwnProperty.call(counts, event.artifact)) counts[event.artifact] += 1;
  return {
    id,
    title: text(manifest.title) || text(manifest.slug) || id,
    // An explicit marker is the only fixture signal; absence is a real item.
    fixture: manifest.fixture === true,
    status: text(manifest.status) || null,
    created: createdTs !== null ? new Date(createdTs).toISOString() : null,
    lastEvent: lastTs !== null ? new Date(lastTs).toISOString() : null,
    durationMs: createdTs !== null && lastTs !== null ? lastTs - createdTs : null,
    eventCount: events.length,
    evidenceCoverage: timelineCoverage(root, `${prefix}/timeline.jsonl`),
    counts,
    sources: { manifest: `${prefix}/manifest.json`, timeline: `${prefix}/timeline.jsonl` },
    issues,
  };
}

/**
 * Build the operational-intelligence view for `.ecc-opl/work-items/`.
 * `fleet` is injected by the caller (`{ source, surfaces: [{ surface, root, status }] }`)
 * so this function stays testable with a fixture fleet and never reaches outside the
 * repo for its data. Read-only.
 */
function readAnalytics(root, { fleet = null } = {}) {
  root = fs.realpathSync(root);
  const { items: bases, issue } = readItems(root);
  const items = bases.map(base => summarizeAnalyticsItem(root, base.id))
    .sort((left, right) => right.id.localeCompare(left.id));
  const realItems = items.filter(item => !item.fixture);
  const fixtureItems = items.filter(item => item.fixture);
  const totals = {
    items: items.length,
    realItems: realItems.length,
    fixtureItems: fixtureItems.length,
    events: 0,
    fixtureEvents: 0,
    // Only a manifest-only timeline counts here. A missing, empty, or unreadable
    // timeline is a different recorded-state fact and is counted separately.
    manifestOnly: realItems.filter(item => item.evidenceCoverage === 'manifest-only').length,
    missingTimeline: realItems.filter(item => item.evidenceCoverage === 'missing').length,
    emptyTimeline: realItems.filter(item => item.evidenceCoverage === 'empty').length,
    unreadableTimeline: realItems.filter(item => item.evidenceCoverage === 'unreadable').length,
    substantiveTimeline: realItems.filter(item => item.evidenceCoverage === 'substantive').length,
  };
  for (const name of ANALYTICS_ARTIFACTS) totals[name] = 0;
  // Aggregate counts cover real work; fixture activity is reported separately so
  // a synthetic item can never inflate a delivery number.
  for (const item of realItems) {
    totals.events += item.eventCount;
    for (const name of ANALYTICS_ARTIFACTS) totals[name] += item.counts[name];
  }
  for (const item of fixtureItems) totals.fixtureEvents += item.eventCount;
  return {
    items,
    totals,
    fleet: fleet || null,
    limitations: ANALYTICS_LIMITATIONS,
    issue,
    sources: { items: `${ITEMS}/*/manifest.json`, timeline: `${ITEMS}/*/timeline.jsonl` },
  };
}

module.exports = { readItems, readItem, readEventChain, readOwnerDecisions, readTraceabilityMatrix, readAnalytics, ANALYTICS_LIMITATIONS, parsePlanRequirements, readBytes, readText, readRecord, acceptanceFrom, ITEM_ID, digest, text };
