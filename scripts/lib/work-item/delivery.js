'use strict';

// Provenance records only. Nothing here updates manifests, pointers, progress or acceptance.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const FIELDS = ['work_item', 'brief_sha256', 'baseline_commit', 'candidate_tree',
  'review_evidence_sha256', 'verification_evidence_sha256', 'owner_authorization_ref',
  'result_commit', 'result_tree', 'disposition'];
const ID = /^WI-\d{8}-\d{3}-[a-z0-9-]+$/;

function safe(file, directory = false) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || !(directory ? stat.isDirectory() : stat.isFile())) {
    throw new Error('unsafe delivery path');
  }
}

function locate(workspace, id) {
  if (!ID.test(id || '')) throw new Error('delivery requires an explicit valid --id');
  safe(workspace, true);
  const matches = [];
  for (const area of ['work-items', 'archive']) {
    const base = path.join(workspace, area);
    if (!fs.existsSync(base)) continue;
    safe(base, true);
    const dir = path.join(base, id);
    if (!fs.existsSync(dir)) continue;
    safe(dir, true);
    if (!fs.realpathSync(dir).startsWith(`${fs.realpathSync(workspace)}${path.sep}`)) {
      throw new Error('delivery path escapes workspace');
    }
    matches.push(dir);
  }
  if (matches.length > 1) throw new Error('ambiguous delivery work item');
  if (matches.length === 1) return matches[0];
  throw new Error('unknown delivery work item');
}

function validate(receipt, id) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) throw new Error('receipt must be an object');
  for (const key of FIELDS) {
    if (!Object.hasOwn(receipt, key)) throw new Error(`missing receipt field: ${key}`);
    const value = receipt[key];
    if (value !== null && (typeof value !== 'string' || !value.trim())) throw new Error(`invalid receipt field: ${key}`);
    if (value !== null && key.endsWith('_sha256') && !/^[a-f0-9]{64}$/.test(value)) throw new Error(`invalid digest: ${key}`);
    if (value !== null && /_(commit|tree)$/.test(key) && !/^[a-f0-9]{40}$/.test(value)) throw new Error(`invalid object id: ${key}`);
  }
  if (receipt.work_item !== id) throw new Error('receipt work_item does not match --id');
  if (!['completed', 'committed', 'completed_without_commit', 'blocked'].includes(receipt.disposition)) throw new Error('invalid disposition');
  if (receipt.disposition === 'completed_without_commit' && (receipt.result_commit !== null || receipt.result_tree !== null)) {
    throw new Error('completed_without_commit requires null result commit/tree');
  }
  if (receipt.disposition === 'committed' && (receipt.result_commit === null || receipt.result_tree === null)) {
    throw new Error('committed requires result commit/tree');
  }
  if (receipt.backfilled !== undefined && typeof receipt.backfilled !== 'boolean') throw new Error('backfilled must be boolean');
  if (!receipt.backfilled && receipt.sources != null) throw new Error('sources require backfilled true');
  if (receipt.backfilled && (!Array.isArray(receipt.sources) || !receipt.sources.length
    || receipt.sources.some(source => typeof source !== 'string' || !source.trim()))) throw new Error('backfill requires sources');
}

function read(dir) {
  const file = path.join(dir, 'deliveries.json');
  if (!fs.existsSync(file)) return [];
  safe(file);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (data.version !== 1 || !Array.isArray(data.receipts)) throw new Error('invalid deliveries file');
  return data.receipts;
}

function delivery({ flag, workspace, withLock }) {
  if (flag.verify) {
    if (flag.file) throw new Error('delivery --verify is read-only; --file is not permitted');
    const dir = locate(workspace, flag.id);
    return require('./delivery-verify').verifyDelivery({ id: flag.id, receipts: read(dir), root: path.dirname(workspace), flag });
  }
  if (flag['result-commit']) {
    if (!/^[a-f0-9]{40}$/.test(flag['result-commit']) || flag.file || flag.id) throw new Error('invalid delivery query');
    const matches = [];
    for (const area of ['work-items', 'archive']) {
      const base = path.join(workspace, area);
      if (!fs.existsSync(base)) continue;
      safe(workspace, true);
      safe(base, true);
      for (const id of fs.readdirSync(base).sort()) {
        if (!ID.test(id)) continue;
        const dir = path.join(base, id);
        try {
          safe(dir, true);
          for (const receipt of read(dir)) if (receipt.result_commit === flag['result-commit']) {
            matches.push({ work_item: id, location: area, path: path.join(dir, 'deliveries.json'), receipt });
          }
        } catch (error) {
          matches.push({ work_item: id, location: area, unknown: error.message });
        }
      }
    }
    return matches;
  }
  if (typeof flag.file !== 'string') throw new Error('delivery requires --file <json>');
  const receipt = JSON.parse(fs.readFileSync(flag.file, 'utf8'));
  validate(receipt, flag.id);
  return withLock(() => {
    const dir = locate(workspace, flag.id);
    const receipts = read(dir);
    const identical = receipts.find(row => JSON.stringify(row) === JSON.stringify(receipt));
    if (identical) return { path: path.join(dir, 'deliveries.json'), receipt: identical };
    const duplicate = receipts.find(row => receipt.result_commit !== null && row.result_commit === receipt.result_commit);
    if (duplicate) {
      if (JSON.stringify(duplicate) !== JSON.stringify(receipt)) throw new Error('conflicting receipt for result commit');
      return { path: path.join(dir, 'deliveries.json'), receipt: duplicate };
    }
    const file = path.join(dir, 'deliveries.json');
    const temporary = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(temporary, `${JSON.stringify({ version: 1, receipts: [...receipts, receipt] }, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
      if (fs.existsSync(file)) safe(file);
      fs.renameSync(temporary, file);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
    return { path: file, receipt };
  });
}

function receiptClaim(dir) {
  try {
    const receipts = read(dir);
    return { state: receipts.length ? 'REPORTED' : 'NOT_RECORDED', receipts: receipts.length, verified: 'NOT_CHECKED' };
  } catch (error) { return { state: 'INVALID', verified: 'NOT_CHECKED', reason: error.message }; }
}

module.exports = { delivery, receiptClaim };
