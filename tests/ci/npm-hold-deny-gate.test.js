#!/usr/bin/env node
/**
 * CL-05 npm publication deny gate (WI-20261209-001).
 *
 * Static analysis + local guard-logic simulation ONLY. This test never publishes
 * to any registry (no `npm publish`, not even `--dry-run`) and never runs a
 * workflow. It proves:
 *   1. both release workflows carry the npm HOLD guard BEFORE the publish step;
 *   2. the guard is default-deny (unset / empty / any value other than the exact
 *      string "false" => publication denied; only "false" releases it);
 *   3. no workflow file contains an npm publish command that is not guarded;
 *   4. the publish surface stays at exactly TWO npm publish commands, so any new
 *      unguarded publish path forces re-enumeration (this test fails).
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const yaml = require('js-yaml');

const repoRoot = path.resolve(__dirname, '..', '..');
const workflowsDir = path.join(repoRoot, '.github', 'workflows');

const GUARD_NAME = 'Enforce npm publish hold (default deny)';
const GUARDED_WORKFLOWS = [
  '.github/workflows/release.yml',
  '.github/workflows/reusable-release.yml',
];

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    return true;
  } catch (error) {
    console.log(`  ✗ ${name}`);
    console.log(`    Error: ${error.message}`);
    return false;
  }
}

function loadWorkflow(rel) {
  const file = path.join(repoRoot, rel);
  assert.ok(fs.existsSync(file), `workflow must exist: ${rel}`);
  return yaml.load(fs.readFileSync(file, 'utf8'));
}

function stepIndex(steps, name) {
  return steps.findIndex((step) => step && step.name === name);
}

/**
 * Extract the guard's shell conditional from a workflow and simulate it locally.
 * We run only the guard's if/else logic (its GITHUB_OUTPUT writes are stripped),
 * driven by an environment variable — no workflow, runner, or publish occurs.
 */
function guardBody(rel) {
  const doc = loadWorkflow(rel);
  const steps = doc.jobs.publish.steps;
  const guard = steps[stepIndex(steps, GUARD_NAME)];
  const run = guard && guard.run;
  assert.ok(typeof run === 'string', `${rel}: guard step must have a run block`);
  const line = run
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('if ['));
  assert.ok(line, `${rel}: guard run block must contain the deny conditional`);
  return line.replace(/^if \[ /, '').replace(/ \]; then$/, '');
}

/**
 * Evaluate the guard's comparison for a given hold value in a Node sandbox.
 * In the workflow the guard reads `"${NPM_PUBLISH_HOLD}"` — the placeholder sits
 * inside shell double-quotes, so we substitute it with String(value) (no added
 * quotes) to mirror that exactly: an unset GitHub variable surfaces as the
 * string "undefined", an empty one as "", and only the exact string "false"
 * releases the hold. This is a pure logic simulation — no workflow, runner, or
 * publish is ever invoked.
 */
function guardVerdict(body, holdValue) {
  const expr = body.replace(/\$\{NPM_PUBLISH_HOLD\}/g, String(holdValue));
  const script = `if (${expr}) { console.log('DENY'); } else { console.log('ALLOW'); }`;
  const out = execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }).trim();
  return out === 'DENY' ? 'denied' : 'allowed';
}

function allWorkflowsWithNpmPublish() {
  const hits = [];
  for (const entry of fs.readdirSync(workflowsDir)) {
    if (!entry.endsWith('.yml') && !entry.endsWith('.yaml')) continue;
    const rel = `.github/workflows/${entry}`;
    const raw = fs.readFileSync(path.join(workflowsDir, entry), 'utf8');
    if (/(^|\s)(npm|yarn|pnpm) +publish(\s|"|$)/m.test(raw)) hits.push(rel);
  }
  return hits.sort();
}

function isGuardedPublishStep(step) {
  return Boolean(
    step &&
      step.name === 'Publish npm package' &&
      typeof step.if === 'string' &&
      step.if.includes('steps.npm_hold.outputs.hold_active') &&
      step.if.includes("!= 'true'"),
  );
}

function run() {
  let passed = 0;
  let failed = 0;

  // 1. Both release workflows carry the guard before the publish (and promote) step.
  for (const rel of GUARDED_WORKFLOWS) {
    if (test(`${rel}: guard step present before npm publish`, () => {
      const doc = loadWorkflow(rel);
      const steps = doc.jobs.publish.steps;
      const gi = stepIndex(steps, GUARD_NAME);
      const pi = stepIndex(steps, 'Publish npm package');
      assert.ok(gi !== -1, 'guard step missing from publish job');
      assert.ok(pi !== -1, 'publish step missing from publish job');
      assert.ok(gi < pi, 'guard must run BEFORE the publish step');
    })) passed++; else failed++;

    if (test(`${rel}: npm publish step is gated on the hold guard (default deny)`, () => {
      const doc = loadWorkflow(rel);
      const steps = doc.jobs.publish.steps;
      const pub = steps[stepIndex(steps, 'Publish npm package')];
      assert.ok(isGuardedPublishStep(pub), 'publish step must AND the hold guard into its if-condition');
    })) passed++; else failed++;

    if (test(`${rel}: npm dist-tag promote step is gated on the hold guard`, () => {
      const doc = loadWorkflow(rel);
      const steps = doc.jobs.publish.steps;
      const prom = steps.find((s) => s && typeof s.run === 'string' && /npm dist-tag add/.test(s.run));
      assert.ok(prom, 'promote (dist-tag) step missing');
      assert.ok(
        typeof prom.if === 'string' &&
          prom.if.includes('steps.npm_hold.outputs.hold_active') &&
          prom.if.includes("!= 'true'"),
        'promote step must be gated on the hold guard',
      );
    })) passed++; else failed++;
  }

  // 2. Default-deny semantics, simulated locally from the guard's own conditional.
  for (const rel of GUARDED_WORKFLOWS) {
    if (test(`${rel}: guard is default-deny (unset/empty/other => denied, only "false" releases)`, () => {
      const body = guardBody(rel);
      assert.strictEqual(guardVerdict(body, undefined), 'denied', 'unset variable must deny');
      assert.strictEqual(guardVerdict(body, ''), 'denied', 'empty variable must deny');
      assert.strictEqual(guardVerdict(body, 'true'), 'denied', '"true" must deny');
      assert.strictEqual(guardVerdict(body, 'yes'), 'denied', 'any non-"false" value must deny');
      assert.strictEqual(guardVerdict(body, 'false'), 'allowed', 'exact "false" must release the hold');
    })) passed++; else failed++;
  }

  // 3. No workflow has an npm publish command without a guard in front of it.
  if (test('no workflow contains an unguarded npm publish command', () => {
    const withPublish = allWorkflowsWithNpmPublish();
    for (const rel of withPublish) {
      const doc = loadWorkflow(rel);
      const steps = doc.jobs && doc.jobs.publish && doc.jobs.publish.steps;
      assert.ok(steps, `${rel}: publish job must expose its steps for guarding`);
      const pub = steps.find((s) => s && typeof s.run === 'string' && /(npm|yarn|pnpm) +publish/.test(s.run));
      assert.ok(pub, `${rel}: npm publish step missing`);
      assert.ok(isGuardedPublishStep(pub), `${rel}: npm publish step is not guarded by the npm HOLD gate`);
    }
  })) passed++; else failed++;

  // 4. Publish surface stays at exactly TWO npm publish commands (re-enumeration tripwire).
  if (test('npm publish surface stays at exactly the two enumerated, guarded workflows', () => {
    const withPublish = allWorkflowsWithNpmPublish();
    assert.deepStrictEqual(
      withPublish,
      ['.github/workflows/release.yml', '.github/workflows/reusable-release.yml'],
      'unexpected npm publish path appeared — re-run the CL-05 publication enumeration',
    );
  })) passed++; else failed++;

  console.log(`\nPassed: ${passed}`);
  console.log(`Failed: ${failed}`);

  process.exit(failed > 0 ? 1 : 0);
}

run();
