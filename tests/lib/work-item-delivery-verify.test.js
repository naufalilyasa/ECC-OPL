'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const helper = path.resolve(__dirname, '../../scripts/lib/work-item/work-item.js');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-delivery-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const run = (...args) => spawnSync(process.execPath, [helper, ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  fs.writeFileSync(path.join(root, 'candidate.txt'), 'exact candidate');
  git('add', 'candidate.txt');
  git('-c', 'user.name=P2 Fixture', '-c', 'user.email=p2@example.invalid', 'commit', '-qm', 'candidate');
  const commit = git('rev-parse', 'HEAD');
  const tree = git('rev-parse', 'HEAD^{tree}');
  const bound = run('bind', '--slug', 'delivery-proof');
  assert.equal(bound.status, 0, bound.stderr);
  const id = bound.stdout.trim();
  const dir = path.join(root, '.ecc-opl/work-items', id);
  fs.writeFileSync(path.join(root, 'brief.md'), 'brief');
  const binding = { candidate_tree: tree, brief_sha256: sha('brief') };
  const contents = {
    'review.json': JSON.stringify({ ...binding, verdict: 'APPROVE', blockers_open: 0 }),
    'verification.json': JSON.stringify({ ...binding, outcome: 'pass' }),
    'authorization.json': JSON.stringify({ ...binding, authorized: true }),
  };
  for (const [name, value] of Object.entries(contents)) fs.writeFileSync(path.join(root, name), value);
  const receipt = { work_item: id, brief_sha256: binding.brief_sha256, baseline_commit: commit,
    candidate_tree: tree, review_evidence_sha256: sha(contents['review.json']),
    verification_evidence_sha256: sha(contents['verification.json']), owner_authorization_ref: 'authorization.json',
    result_commit: commit, result_tree: tree, disposition: 'committed' };
  const file = path.join(dir, 'deliveries.json');
  const store = rows => fs.writeFileSync(file, JSON.stringify({ version: 1, receipts: rows }));
  store([receipt]);
  const verify = () => {
    const result = run('delivery', '--verify', '--id', id, '--brief', 'brief.md', '--review-evidence', 'review.json', '--verification-evidence', 'verification.json');
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  return { root, run, id, dir, file, store, verify, receipt, tree };
}

test('real commit receipt verifies content-bound chain independently of closed lifecycle', t => {
  const f = fixture(t);
  assert.equal(f.run('progress', '--id', f.id).status, 0);
  assert.equal(f.run('close', '--id', f.id).status, 0);
  const snapshot = () => Object.fromEntries(fs.readdirSync(f.dir).filter(name => fs.statSync(path.join(f.dir, name)).isFile())
    .map(name => [name, sha(fs.readFileSync(path.join(f.dir, name)))]));
  const before = snapshot();
  const result = f.verify();
  assert.equal(result.verdict, 'DELIVERY_VERIFIED');
  assert.ok(result.fields.every(field => field.status === 'MATCH'));
  assert.deepEqual(snapshot(), before);
  const summary = JSON.parse(f.run('summary', '--id', f.id).stdout);
  assert.equal(summary.delivery.verified, 'NOT_CHECKED');
});

test('missing, null, mismatched and ambiguous receipts never verify', t => {
  const f = fixture(t);
  f.store([]); assert.equal(f.verify().verdict, 'NO_RECEIPT');
  f.store([{ ...f.receipt, candidate_tree: null }]); assert.equal(f.verify().verdict, 'DELIVERY_UNVERIFIABLE');
  f.store([{ ...f.receipt, brief_sha256: '0'.repeat(64) }]); assert.equal(f.verify().verdict, 'DELIVERY_MISMATCH');
  f.store([f.receipt, f.receipt]); assert.equal(f.verify().verdict, 'AMBIGUOUS');
});

test('hashes alone do not prove evidence was about the candidate or authorized', t => {
  const f = fixture(t);
  const text = JSON.stringify({ candidate_tree: '0'.repeat(40), brief_sha256: f.receipt.brief_sha256, outcome: 'pass' });
  fs.writeFileSync(path.join(f.root, 'verification.json'), text);
  f.store([{ ...f.receipt, verification_evidence_sha256: sha(text) }]);
  assert.notEqual(f.verify().verdict, 'DELIVERY_VERIFIED');
  fs.writeFileSync(path.join(f.root, 'authorization.json'), 'owner said something unrelated');
  assert.notEqual(f.verify().verdict, 'DELIVERY_VERIFIED');
});

test('role failures, non-ancestor baseline and escaped authorization are mismatches', t => {
  const f = fixture(t);
  const reject = (name, value) => {
    fs.writeFileSync(path.join(f.root, name), value);
    const receipt = { ...f.receipt };
    if (name === 'review.json') receipt.review_evidence_sha256 = sha(value);
    if (name === 'verification.json') receipt.verification_evidence_sha256 = sha(value);
    if (name === 'authorization.json') receipt.owner_authorization_ref = name;
    f.store([receipt]);
    const result = f.verify();
    assert.equal(result.verdict, 'DELIVERY_MISMATCH', name);
    assert.ok(result.fields.some(field => field.status === 'MISMATCH'), name);
  };
  const binding = JSON.stringify({ candidate_tree: f.tree, brief_sha256: sha('brief') });
  const restore = () => {
    for (const [name, value] of Object.entries({
      'review.json': JSON.stringify({ ...JSON.parse(binding), verdict: 'APPROVE', blockers_open: 0 }),
      'verification.json': JSON.stringify({ ...JSON.parse(binding), outcome: 'pass' }),
      'authorization.json': JSON.stringify({ ...JSON.parse(binding), authorized: true }),
    })) fs.writeFileSync(path.join(f.root, name), value);
  };
  reject('review.json', JSON.stringify({ ...JSON.parse(binding), verdict: 'REQUEST_CHANGES', blockers_open: 1 }));
  reject('verification.json', JSON.stringify({ ...JSON.parse(binding), outcome: 'fail' }));
  reject('authorization.json', JSON.stringify({ ...JSON.parse(binding), authorized: false }));
  restore();

  const outside = path.join(path.dirname(f.root), `outside-${process.pid}.json`);
  fs.writeFileSync(outside, JSON.stringify({ ...JSON.parse(binding), authorized: true }));
  t.after(() => fs.rmSync(outside, { force: true }));
  f.store([{ ...f.receipt, owner_authorization_ref: `../${path.basename(outside)}` }]);
  assert.notEqual(f.verify().verdict, 'DELIVERY_VERIFIED');

  // A real commit that is not an ancestor of the result commit cannot verify.
  f.store([{ ...f.receipt, baseline_commit: f.tree.slice(0, 40) }]);
  assert.equal(f.verify().verdict, 'DELIVERY_UNVERIFIABLE');
});

test('symlinked and malformed evidence stays unverified without touching its target', t => {
  const f = fixture(t);
  const target = path.join(f.root, 'outside-review.json');
  const original = fs.readFileSync(path.join(f.root, 'review.json'));
  fs.writeFileSync(target, original);
  fs.unlinkSync(path.join(f.root, 'review.json'));
  fs.symlinkSync(target, path.join(f.root, 'review.json'));
  assert.notEqual(f.verify().verdict, 'DELIVERY_VERIFIED');
  assert.deepEqual(fs.readFileSync(target), original);
  f.store([{ ...f.receipt, result_commit: 'not-an-object-id' }]);
  assert.notEqual(f.verify().verdict, 'DELIVERY_VERIFIED');
});
