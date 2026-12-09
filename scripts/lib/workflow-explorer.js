'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ITEMS = '.ecc-opl/work-items';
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
  const item = { id, title: text(manifest?.title) || text(manifest?.slug), status: text(manifest?.status),
    disposition: text(manifest?.disposition), manifestSource, acceptance: recordedAcceptance?.acceptance ?? null,
    verificationStatus: recordedAcceptance?.verificationStatus ?? null, acceptanceSource: recordedAcceptance?.source ?? null,
    delivery, receiptSource, issues };
  return detail ? { ...item, rows: itemHistory(root, prefix, { events, manifest, progress, receipts }) } : item;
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

module.exports = { readItems, readItem, readBytes, readText, readRecord, acceptanceFrom, ITEM_ID, digest, text };
