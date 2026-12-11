/**
 * Fail-capable static checks for the policy and prompt sources the managed
 * discovery block points at. These cannot prove behavior; they only pin the
 * required anchors, the forbidden unconditional phrases and the projection.
 *
 * Run with: node tests/lib/policy-source-contract.test.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { isManagedBlockOperation } = require('../../scripts/lib/install/agents-block');
const { createInstallPlanFromRequest } = require('../../scripts/lib/install/runtime');

const REPO_ROOT = path.join(__dirname, '..', '..');
const ECC_COMMON_PATH = path.join(REPO_ROOT, '.opencode', 'instructions', 'ECC-COMMON.md');
const PROJECTION_PATH = path.join(REPO_ROOT, 'policy', 'ecc-policy', 'ECC-COMMON.md');
const BUILD_PROMPT_PATH = path.join(REPO_ROOT, '.opencode', 'prompts', 'agents', 'build.txt');
const AGENTS_RULE_DIR = path.join(REPO_ROOT, 'rules', 'common');
const AGENTS_RULE_PATH = path.join(AGENTS_RULE_DIR, 'agents.md');
const TEMPLATE_PATH = path.join(REPO_ROOT, 'manifests', 'install-assets', 'opencode-agents-discovery-block.md');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  ✗ ${name}`);
    console.log(`     ${error.message}`);
  }
}

function read(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function relative(filePath) {
  return path.relative(REPO_ROOT, filePath);
}

function assertContains(filePath, content, anchor) {
  assert.ok(content.includes(anchor),
    `${relative(filePath)} must contain "${anchor}"`);
}

function section(content, heading) {
  const start = content.indexOf(heading);
  assert.ok(start >= 0, `rules/common/agents.md must contain "${heading}"`);
  const rest = content.slice(start + heading.length);
  const end = rest.search(/\n## /);
  return end === -1 ? rest : rest.slice(0, end);
}

// --- (a) canonical policy anchors ----------------------------------------

const POLICY_ANCHORS = [
  'at most two', 'sequentially', 'do not recurse by default', 'Daily',
  'Comprehensive', 'three layers', 'financial', 'production',
  'classification is not authorization',
];

test('ECC-COMMON carries every required work/assurance anchor', () => {
  const content = read(ECC_COMMON_PATH);
  for (const anchor of POLICY_ANCHORS) assertContains(ECC_COMMON_PATH, content, anchor);
});

test('ECC-COMMON keeps no unconditional delegation phrase', () => {
  const content = read(ECC_COMMON_PATH);
  for (const phrase of ['ALWAYS use parallel', 'Launch 3 agents', 'No user prompt needed']) {
    assert.ok(!content.includes(phrase), `.opencode/instructions/ECC-COMMON.md must not contain "${phrase}"`);
  }
  assert.match(content, /## Scope[\s\S]*adds no workflow stages, gates, or approval steps\./,
    '.opencode/instructions/ECC-COMMON.md keeps its Scope disclaimer');
});

// --- (b) Antigravity projection ------------------------------------------

test('the Antigravity projection body is byte-identical to the canonical policy', () => {
  const canonical = read(ECC_COMMON_PATH);
  const projection = read(PROJECTION_PATH);
  assert.match(projection, /^---\ntrigger: always_on\n---\n/,
    'policy/ecc-policy/ECC-COMMON.md keeps its always_on frontmatter');
  const body = projection.replace(/^---\ntrigger: always_on\n---\n/, '');
  assert.strictEqual(body, canonical,
    'policy/ecc-policy/ECC-COMMON.md body must equal .opencode/instructions/ECC-COMMON.md');
});

// --- (c) build prompt ----------------------------------------------------

test('the build prompt carries the bounded assurance anchors and keeps high-risk review', () => {
  const content = read(BUILD_PROMPT_PATH);
  for (const anchor of [
    'at most two subagents active', 'sequentially', 'do not recurse by default',
    'Daily', 'Comprehensive', 'three layers', 'financial', 'production',
  ]) {
    assertContains(BUILD_PROMPT_PATH, content, anchor);
  }
  assert.match(content, /high-risk finding/,
    '.opencode/prompts/agents/build.txt keeps the mandatory high-risk specialist rule');
  assert.match(content, /dispatch the relevant specialist/,
    '.opencode/prompts/agents/build.txt keeps mandatory specialist dispatch');
});

// --- (d) shared agent orchestration rule ---------------------------------

test('rules/common/agents.md bounds both parallel and multi-perspective sections', () => {
  const content = read(AGENTS_RULE_PATH);
  const parallel = section(content, '## Parallel Task Execution');
  assertContains(AGENTS_RULE_PATH, parallel, 'two-active bound');
  assertContains(AGENTS_RULE_PATH, parallel, 'sequentially');
  const multi = section(content, '## Multi-Perspective Analysis');
  assertContains(AGENTS_RULE_PATH, multi, 'two-active bound');
  assertContains(AGENTS_RULE_PATH, multi, 'Never launch all five at once');
  assert.match(content, /## Delegation Completion Contract/,
    'rules/common/agents.md keeps its completion contract');
});

test('rules/common/agents.md has no unconditional parallel or five-role fanout', () => {
  const content = read(AGENTS_RULE_PATH);
  for (const phrase of ['ALWAYS use parallel', 'Launch 3 agents', 'No user prompt needed']) {
    assert.ok(!content.includes(phrase), `rules/common/agents.md must not contain "${phrase}"`);
  }
  const multi = section(content, '## Multi-Perspective Analysis');
  const roleBullets = ['Factual reviewer', 'Senior engineer', 'Security expert',
    'Consistency reviewer', 'Redundancy checker']
    .filter(role => new RegExp(`^- ${role}$`, 'm').test(multi));
  assert.deepStrictEqual(roleBullets, [], 'the five roles are never listed for simultaneous launch');
});

// --- (e) the case-insensitive alias --------------------------------------

test('rules/common has exactly one agents.md entry and both names are the same inode', () => {
  const entries = fs.readdirSync(AGENTS_RULE_DIR)
    .filter(name => name.toLowerCase() === 'agents.md');
  assert.strictEqual(entries.length, 1,
    `expected exactly one case-insensitive agents.md entry, found ${entries.join(', ')}`);
  const lowerPath = path.join(AGENTS_RULE_DIR, 'agents.md');
  const upperPath = path.join(AGENTS_RULE_DIR, 'AGENTS.md');
  if (fs.existsSync(lowerPath) && fs.existsSync(upperPath)) {
    assert.strictEqual(fs.statSync(lowerPath).ino, fs.statSync(upperPath).ino,
      'agents.md and AGENTS.md resolve to the same inode');
  }
});

// --- (f) the referenced policy is actually planned -----------------------

test('the OpenCode home plan delivers instructions/ECC-COMMON.md and never INSTRUCTIONS.md', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'policy-contract-'));
  try {
    const plan = createInstallPlanFromRequest(
      { mode: 'manifest', target: 'opencode', moduleIds: ['platform-configs'] },
      {
        sourceRoot: REPO_ROOT,
        homeDir: root,
        projectRoot: root,
        env: { OPENCODE_CONFIG_DIR: root },
        exemptValidationCodes: ['opencode-plugin-not-built'],
      }
    );
    const destinations = plan.operations.map(operation => (
      String(operation.destinationPath).split(path.sep).join('/')
    ));
    assert.ok(destinations.some(destination => destination.endsWith('/instructions/ECC-COMMON.md')),
      'instructions/ECC-COMMON.md is a planned destination');
    assert.ok(fs.existsSync(path.join(REPO_ROOT, '.opencode', 'instructions', 'INSTRUCTIONS.md')),
      'INSTRUCTIONS.md exists in the source tree');
    assert.ok(!read(TEMPLATE_PATH).includes('INSTRUCTIONS.md'),
      'the block deliberately does not reference INSTRUCTIONS.md');
    assert.strictEqual(plan.operations.filter(isManagedBlockOperation).length, 1,
      'exactly one AGENTS.md block operation is planned');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  process.exitCode = 1;
}
