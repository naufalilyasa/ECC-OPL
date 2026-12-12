'use strict';

/**
 * HP-03/HP-04 supplement for HT-08.
 *
 * HP-03: shadow attribution must be honest (never claim enforcement) and the
 * log must supply an observation denominator, not only would-deny records.
 * HP-04: shadow logging must not change any guard decision, the log must stay
 * bounded, and it must never carry the tool payload (only metadata).
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;
const CAP = 256 * 1024;
const RECORD_KEYS = [
  'at',
  'decision',
  'declaration',
  'enforced',
  'kind',
  'label',
  'predicate',
  'reason',
  'session_id',
  'target',
  'tool',
  'would_deny',
];

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-shadow-hp-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function logPath(root) {
  return path.join(root, '.opencode', 'workflows', 'material-shadow.jsonl');
}

function records(root) {
  const file = logPath(root);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line));
}

test('every evaluated declared-Material write is an observation', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  const declared = { workflow: 'implementation', phase: 'p', material_declared: true };

  checkGuards(declared, root, 'write', { filePath: path.join(root, 'src', 'a.js') }, 'ses_hp_a');
  checkGuards({ ...declared, workItemId: 'WI-1' }, root, 'write', { filePath: path.join(root, 'src', 'b.js') }, 'ses_hp_a');

  const log = records(root);
  assert.equal(log.length, 2, 'both the would-deny and the clean write are observations');
  assert.deepEqual(log.map(r => r.would_deny), [true, false]);
  assert.equal(log[0].predicate, log[1].predicate, 'one predicate gives a usable denominator');
  assert.equal(log[0].session_id, 'ses_hp_a');
});

test('attribution is honest: a shadow record never claims enforcement', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  const declared = { workflow: 'implementation', phase: 'p', material_declared: true };

  checkGuards(declared, root, 'write', { filePath: path.join(root, 'src', 'a.js') }, 'ses_hp_b');
  checkGuards(declared, root, 'write', { filePath: path.join(root, 'src', 'b.js') });

  for (const record of records(root)) {
    assert.deepEqual(Object.keys(record).sort(), [...RECORD_KEYS].sort());
    assert.equal(record.enforced, false);
    assert.equal(record.decision, 'allow');
    assert.equal(record.declaration, 'explicit');
    assert.equal(record.kind, 'material-shadow');
    assert.match(record.predicate, /declared-material/);
  }
  // An unknown runtime identity stays null instead of being fabricated.
  assert.equal(records(root)[1].session_id, null);
});

test('the log carries metadata only, never the tool payload', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  const secret = 'SUPER_SECRET_TOKEN_123';

  checkGuards(
    { workflow: 'implementation', phase: 'p', material_declared: true },
    root,
    'write',
    { filePath: path.join(root, 'src', 'pay.js'), content: `const token = '${secret}';` },
    'ses_hp_c',
  );

  const raw = fs.readFileSync(logPath(root), 'utf8');
  assert.ok(!raw.includes(secret), 'the written content must never reach the log');
  assert.ok(raw.includes('src/pay.js'), 'the path is the only payload');
});

test('the log is bounded and rotates once at the cap', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  const file = logPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x'.repeat(CAP));

  checkGuards(
    { workflow: 'implementation', phase: 'p', material_declared: true },
    root,
    'write',
    { filePath: path.join(root, 'src', 'a.js') },
    'ses_hp_d',
  );

  assert.ok(fs.existsSync(`${file}.1`), 'the capped generation is rotated aside');
  assert.equal(fs.statSync(`${file}.1`).size, CAP);
  assert.equal(records(root).length, 1);
  assert.ok(fs.statSync(file).size + fs.statSync(`${file}.1`).size <= 2 * CAP + 4096);
});

test('shadow logging never changes a guard decision', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  const cases = [
    { state: { workflow: 'implementation', phase: 'p' }, tool: 'write', file: 'src/a.js' },
    { state: { workflow: 'tdd', phase: 'red', current_task: 'T' }, tool: 'write', file: 'src/a.js' },
    { state: { workflow: 'tdd', phase: 'red', current_task: 'T' }, tool: 'read', file: 'src/a.js' },
    { state: { workflow: 'implementation', phase: 'p' }, tool: 'write', file: '.opencode/workflows/active.json' },
  ];
  for (const c of cases) {
    const args = { filePath: path.join(root, c.file) };
    const plain = checkGuards(c.state, root, c.tool, args, 'ses_hp_e');
    const declared = checkGuards({ ...c.state, material_declared: true }, root, c.tool, args, 'ses_hp_e');
    assert.deepEqual(declared, plain, `decision changed for ${c.tool} ${c.file}`);
  }
});
