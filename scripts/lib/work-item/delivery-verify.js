'use strict';

// Findings only: no lifecycle, receipt, acceptance or authorization writes.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const oid = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function artifact(file, root, contained = false) {
  if (typeof file !== 'string' || !file.trim()) return null;
  try {
    const absolute = path.resolve(root, file);
    const stat = fs.lstatSync(absolute);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) return null;
    if (contained) {
      const relative = path.relative(fs.realpathSync(root), fs.realpathSync(absolute));
      if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
    }
    const bytes = fs.readFileSync(absolute);
    let data = null;
    try { data = JSON.parse(bytes.toString('utf8')); } catch { /* Not structured binding evidence. */ }
    return { sha256: crypto.createHash('sha256').update(bytes).digest('hex'), data };
  } catch { return null; }
}

function verifyDelivery({ id, receipts, root, flag }) {
  const rows = flag['result-commit'] ? receipts.filter(row => row?.result_commit === flag['result-commit']) : receipts;
  if (rows.length !== 1) return { verdict: rows.length ? 'AMBIGUOUS' : 'NO_RECEIPT', fields: [], readOnly: true };
  const receipt = rows[0] && typeof rows[0] === 'object' ? rows[0] : {};
  const fields = [];
  const check = (field, actual, valid, basis) => {
    const expected = receipt[field] ?? null;
    fields.push({ field, expected, actual: actual ?? null,
      status: !valid || actual == null ? 'UNVERIFIABLE' : expected === actual ? 'MATCH' : 'MISMATCH', ...(basis ? { basis } : {}) });
  };
  const git = (...args) => {
    try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
    catch { return null; }
  };
  check('work_item', id, typeof receipt.work_item === 'string');
  const brief = artifact(flag.brief, root);
  check('brief_sha256', brief?.sha256, digest(receipt.brief_sha256));
  const commit = oid(receipt.result_commit) ? git('rev-parse', '--verify', `${receipt.result_commit}^{commit}`) : null;
  const tree = commit ? git('rev-parse', '--verify', `${commit}^{tree}`) : null;
  check('result_commit', commit, oid(receipt.result_commit));
  check('result_tree', tree, oid(receipt.result_tree));
  check('candidate_tree', tree, oid(receipt.candidate_tree), 'result_commit_tree');
  const baseline = oid(receipt.baseline_commit) ? git('rev-parse', '--verify', `${receipt.baseline_commit}^{commit}`) : null;
  check('baseline_commit', baseline, oid(receipt.baseline_commit));
  if (baseline && commit && git('merge-base', '--is-ancestor', baseline, commit) === null) {
    fields[fields.length - 1].status = 'MISMATCH';
    fields[fields.length - 1].reason = 'baseline is not an ancestor of result commit';
  }
  const bound = data => data && typeof data === 'object' && oid(receipt.candidate_tree)
    && digest(receipt.brief_sha256) && data.candidate_tree === receipt.candidate_tree && data.brief_sha256 === receipt.brief_sha256;
  for (const [field, input, role] of [
    ['review_evidence_sha256', 'review-evidence', data => data.verdict === 'APPROVE' && data.blockers_open === 0],
    ['verification_evidence_sha256', 'verification-evidence', data => data.outcome === 'pass'],
  ]) {
    const source = artifact(flag[input], root);
    check(field, source?.sha256, digest(receipt[field]));
    if (source && digest(receipt[field]) && (!bound(source.data) || !role(source.data))) {
      fields[fields.length - 1].status = oid(receipt.candidate_tree) ? 'MISMATCH' : 'UNVERIFIABLE';
      fields[fields.length - 1].reason = 'evidence does not bind successful verification to this candidate and brief';
    }
  }
  const authorization = artifact(receipt.owner_authorization_ref, root, true);
  check('owner_authorization_ref', authorization ? receipt.owner_authorization_ref : null,
    typeof receipt.owner_authorization_ref === 'string', 'content_binding');
  if (authorization && (!bound(authorization.data) || authorization.data.authorized !== true)) {
    fields[fields.length - 1].status = oid(receipt.candidate_tree) ? 'MISMATCH' : 'UNVERIFIABLE';
  }
  const verdict = fields.some(field => field.status === 'MISMATCH') ? 'DELIVERY_MISMATCH'
    : receipt.disposition !== 'committed' || fields.some(field => field.status !== 'MATCH') ? 'DELIVERY_UNVERIFIABLE' : 'DELIVERY_VERIFIED';
  return { verdict, fields, readOnly: true, identityClaim: false,
    basis: 'candidate content binding; not native owner identity or workflow approval' };
}

module.exports = { verifyDelivery };
