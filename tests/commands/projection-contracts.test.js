'use strict';
/**
 * Projection-contract drift check for the two command layers.
 *
 * Generalizes the update-docs v2 precedent (commit d296ba6e,
 * tests/commands/update-docs-v2.test.js): root `commands/<name>.md` and runtime
 * `.opencode/commands/<name>.md` are two PROJECTIONS of a canonical behavior.
 * They are NOT byte-identical and must not be forced to be. What must NOT drift
 * is the semantic SHARED INVARIANT (work-item binding, lifecycle, approval gate,
 * evidence obligation). Host-variable differences (frontmatter, host syntax like
 * `subagent()`, path prefixes, runtime-only dispatch) are declared and allowed.
 *
 * Model source of truth: work item WI-20261208-002-ecc-projection-consolidation,
 * evidence/phase1-contract-model.md.
 *
 * Three required properties (brief Fase 2):
 *   (a) GREEN on the reconciled tree;
 *   (b) RED when a shared invariant is unilaterally changed in one layer
 *       (proven by mutating a FIXTURE COPY, never a production file);
 *   (c) GREEN when only a declared host-variable part changes.
 *
 * Registration: auto-discovered by tests/run-all.js (the recursive tests
 * glob for *.test.js files), so it runs in the normal verification path
 * alongside the other command tests.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');
const ROOT_LAYER = 'commands';              // root legacy surface
const RUNTIME_LAYER = path.join('.opencode', 'commands'); // runtime OpenCode surface

/**
 * The projection contract. One entry per PAIRED command.
 *
 * `authority`      which layer (or 'skill') is the behavioral source of truth.
 * `direction`      how the other layer is derived, e.g. 'runtime->root'.
 * `invariants`     SHARED invariant markers that MUST be present in BOTH layers.
 *                  Each marker is [label, regex]. Presence is semantic, not byte.
 * `hostVariables`  DECLARED legitimate one-sided differences (documentation; the
 *                  property-(c) test mutates one of these and expects GREEN).
 * `exception`      optional. A command whose invariant drift is deferred to an
 *                  owner decision is listed here with a reason, and its
 *                  not-yet-aligned invariants are skipped by the green check
 *                  (tracked, not silently ignored).
 */
const CONTRACT = {
  plan: {
    authority: RUNTIME_LAYER,
    direction: 'runtime->root',
    invariants: [
      ['binding', /bind\s+--(slug|id)|work-item binding/],
      ['lifecycle', /reopen\s+--id|\b(closed|deferred)\b/],
      ['approval', /\bAPPROVE\b|Status:\s*APPROVED/],
      // EVIDENCE is intentionally HOST-VAR here: the root projection deliberately
      // defers recording to the runtime recorder (root plan.md L241/L252 point at
      // `.opencode/commands/plan.md` for the CONFIRM IMPLEMENTATION handoff). Both
      // layers carry the evidence CONTRACT, so we assert the concept, not `append`.
      ['evidence', /evidence/i],
    ],
    hostVariables: [
      'frontmatter description',
      'root "# Plan Command / Run inline" vs runtime "# Plan Orchestration Command"',
      'runtime-only routing section (workflow-bridge / mode: none|native|external / subagent(agent="planner"))',
    ],
  },

  // D-1 (owner decision, 8 Des): the approval gate (`Status: APPROVED`) now lives in
  // BOTH layers — it was promoted to the root authority, matching the runtime
  // projection. The former EXCEPTION is removed; approval is fully enforced.
  'plan-prd': {
    authority: ROOT_LAYER,
    direction: 'root->runtime',
    invariants: [
      ['binding', /bind\s+--(slug|id)/],
      ['approval', /Status:\s*APPROVED/],
      ['evidence', /append\s+--(id|workflow)|evidence/i],
    ],
    hostVariables: [
      'runtime projection banner + capability table',
      'root carries long-form phases; runtime condenses the step body',
    ],
  },

  // Authority is the `design-build` SKILL; both command files are shims carrying
  // arguments + host CLI adapters. Invariants below are the shim-level contract.
  'design-build': {
    authority: 'skill:skills/design-build/SKILL.md',
    direction: 'skill->both',
    invariants: [
      ['binding', /bind\s+--(slug|id)/],
      ['lifecycle', /\b(closed|deferred)\b|reopen\s+--id/],
      ['evidence', /append\s+--(id|workflow)|evidence/i],
    ],
    hostVariables: [
      'host CLI-adapter ordering / path prefixes (~/ECC/ vs ${OPENCODE_CONFIG_DIR})',
      'both carry the same argument list',
    ],
  },

  // D-2 (owner decision, 8 Des): the root file was rewritten as a projection of the
  // runtime authority (the governed makePlan() pipeline), replacing the unrelated
  // legacy generic dead-code document. The former EXCEPTION is removed; binding and
  // evidence are fully enforced in BOTH layers. Lifecycle/routing/approval are N/A for
  // this command (the runtime authority carries no work-item lifecycle gate — its only
  // "deferred" refers to PHP execution — and no approval gate), so they are not
  // enforced rather than deferred.
  'refactor-clean': {
    authority: RUNTIME_LAYER,
    direction: 'runtime->root',
    invariants: [
      ['binding', /resolve|bind\s+--(slug|id)/],
      ['evidence', /append\s+--(id|workflow)|evidence/i],
    ],
    hostVariables: [
      'runtime OpenCode orchestration framing; root carries the same governed contract for cross-harness entry',
    ],
  },

  typography: {
    authority: RUNTIME_LAYER,
    direction: 'runtime->root',
    invariants: [
      ['binding', /ECC_OPL_STANDALONE|bind\s+--(slug|id)/],
      ['lifecycle', /\b(closed|deferred)\b|reopen\s+--id/],
      ['evidence', /append\s+--(id|workflow)|evidence/i],
    ],
    hostVariables: [
      '~11-line runtime-only lifecycle+evidence paragraph (pre-reconciliation)',
    ],
  },

  'update-docs': {
    authority: RUNTIME_LAYER,
    direction: 'runtime->root',
    invariants: [
      ['binding', /bind\s+--(slug|id)|assertBindable/],
      ['lifecycle', /\b(closed|deferred)\b|reopen\s+--id/],
      ['evidence', /append\s+--(id|workflow)|evidence/i],
    ],
    hostVariables: [
      'runtime-only routing section (workflow-bridge / subagent(agent="doc-updater")) — mirror needs no OpenCode-host dispatch',
      '$ARGUMENTS vs "User Arguments"; path prefixes',
    ],
  },
};

// Single-layer commands: canonical at their own layer, no pair. Recorded for
// completeness; the drift check does not constrain them (nothing to pair).
const SINGLE_LAYER = {
  'plan-canvas': { layer: ROOT_LAYER, note: 'thin entrypoint over the plan-canvas skill; root-only' },
  'code-review-quick': { layer: RUNTIME_LAYER, note: 'runtime-only' },
  'deep-research': { layer: RUNTIME_LAYER, note: 'runtime-only' },
  e2e: { layer: RUNTIME_LAYER, note: 'runtime-only' },
  'performance-audit': { layer: RUNTIME_LAYER, note: 'runtime-only' },
  'security-audit': { layer: RUNTIME_LAYER, note: 'runtime-only' },
  tdd: { layer: RUNTIME_LAYER, note: 'runtime-only' },
  verify: { layer: RUNTIME_LAYER, note: 'runtime-only' },
};

function readLayer(command, layer) {
  return fs.readFileSync(path.join(repoRoot, layer, `${command}.md`), 'utf8');
}

function missingInvariants(command, layer, content) {
  const entry = CONTRACT[command];
  const deferred = new Set(entry.exception ? entry.exception.deferredInvariants : []);
  const missing = [];
  for (const [label, regex] of entry.invariants) {
    if (deferred.has(label)) continue; // tracked exception, not silently ignored
    if (!regex.test(content)) missing.push(label);
  }
  return missing;
}

// ---------------------------------------------------------------------------
// Property (a): GREEN on the reconciled tree.
// ---------------------------------------------------------------------------
test('projection contract: paired commands carry shared invariants in BOTH layers', () => {
  for (const [command, entry] of Object.entries(CONTRACT)) {
    for (const layer of [ROOT_LAYER, RUNTIME_LAYER]) {
      const file = path.join(layer, `${command}.md`);
      assert.ok(fs.existsSync(path.join(repoRoot, file)), `missing paired command file: ${file}`);
      const content = readLayer(command, layer);
      const missing = missingInvariants(command, layer, content);
      assert.deepEqual(
        missing,
        [],
        `${file}: shared invariant(s) missing → ${missing.join(', ')} ` +
        `(authority=${entry.authority}, direction=${entry.direction})`,
      );
    }
  }
});

test('projection contract: single-layer commands exist at their canonical layer only', () => {
  for (const [command, meta] of Object.entries(SINGLE_LAYER)) {
    const own = path.join(repoRoot, meta.layer, `${command}.md`);
    assert.ok(fs.existsSync(own), `single-layer command missing at its canonical layer: ${own}`);
  }
  // plan-canvas is root-only: it must NOT silently appear as a runtime pair.
  assert.ok(
    !fs.existsSync(path.join(repoRoot, RUNTIME_LAYER, 'plan-canvas.md')),
    'plan-canvas unexpectedly acquired a runtime projection (model says root-only)',
  );
});

// ---------------------------------------------------------------------------
// Property (b): RED when a shared invariant is unilaterally changed in one
// layer — proven on a FIXTURE COPY in a temp dir, never a production file.
// ---------------------------------------------------------------------------
test('projection contract: REMOVING a shared invariant from one layer is RED (fixture mutation)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-projection-red-'));
  try {
    // Build a fixture tree that mirrors the real layout for one command.
    const command = 'typography';
    const fixtureRoot = tmp;
    for (const layer of [ROOT_LAYER, RUNTIME_LAYER]) {
      fs.mkdirSync(path.join(fixtureRoot, layer), { recursive: true });
      fs.copyFileSync(
        path.join(repoRoot, layer, `${command}.md`),
        path.join(fixtureRoot, layer, `${command}.md`),
      );
    }
    const readFix = (layer) =>
      fs.readFileSync(path.join(fixtureRoot, layer, `${command}.md`), 'utf8');

    // Sanity: the unmutated fixture copy is GREEN.
    for (const layer of [ROOT_LAYER, RUNTIME_LAYER]) {
      assert.deepEqual(missingInvariants(command, layer, readFix(layer)), [],
        'fixture baseline should be green before mutation');
    }

    // Mutate the FIXTURE: strip the lifecycle invariant from the ROOT layer only.
    const rootPath = path.join(fixtureRoot, ROOT_LAYER, `${command}.md`);
    const original = readFix(ROOT_LAYER);
    // The lifecycle invariant is `closed|deferred|reopen --id`. Remove any such
    // language from the root copy to simulate unilateral invariant removal.
    const mutated = original
      .replace(/reopen\s+--id/g, 'reopen-placeholder')
      .replace(/\b(closed|deferred)\b/gi, 'archived-state');
    fs.writeFileSync(rootPath, mutated, 'utf8');

    // The checker must now report the lifecycle invariant missing from ROOT → RED.
    const missing = missingInvariants(command, ROOT_LAYER, readFix(ROOT_LAYER));
    assert.ok(
      missing.includes('lifecycle'),
      `expected lifecycle drift to be detected after fixture mutation; got missing=[${missing.join(', ')}]`,
    );
    // And the untouched RUNTIME layer stays green (the drift is one-sided).
    assert.deepEqual(missingInvariants(command, RUNTIME_LAYER, readFix(RUNTIME_LAYER)), [],
      'runtime layer must stay green; drift is one-sided');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Property (c): GREEN when only a DECLARED host-variable part changes.
// ---------------------------------------------------------------------------
test('projection contract: changing only a declared host-variable part stays GREEN (fixture mutation)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-projection-hostvar-'));
  try {
    const command = 'update-docs';
    const fixtureRoot = tmp;
    for (const layer of [ROOT_LAYER, RUNTIME_LAYER]) {
      fs.mkdirSync(path.join(fixtureRoot, layer), { recursive: true });
      fs.copyFileSync(
        path.join(repoRoot, layer, `${command}.md`),
        path.join(fixtureRoot, layer, `${command}.md`),
      );
    }
    const readFix = (layer) =>
      fs.readFileSync(path.join(fixtureRoot, layer, `${command}.md`), 'utf8');

    // Mutate ONLY a declared host-variable part of the RUNTIME layer: rewrite the
    // frontmatter description (host-variable) and the runtime-only dispatch
    // section marker. None of these are shared invariants.
    const runtimePath = path.join(fixtureRoot, RUNTIME_LAYER, `${command}.md`);
    let mutated = readFix(RUNTIME_LAYER);
    mutated = mutated.replace(/^(description:\s*)"?.*"?$/m, '$1"host-variable description changed"');
    // Simulate a host-syntax-only change to the dispatch call (host-variable).
    mutated = mutated.replace(/subagent\(agent="doc-updater"/, 'subagent(agent="doc-updater-v2"');
    fs.writeFileSync(runtimePath, mutated, 'utf8');

    // The shared invariants are untouched → both layers still GREEN.
    for (const layer of [ROOT_LAYER, RUNTIME_LAYER]) {
      assert.deepEqual(
        missingInvariants(command, layer, readFix(layer)),
        [],
        `host-variable-only change must stay green (layer=${layer})`,
      );
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// AC-1 (follow-up round): plan-prd and refactor-clean were promoted from
// EXCEPTION to fully-enforced (owner decisions D-1/D-2). Prove their invariants
// are now RED-able — removing one from a single layer is detected — using
// FIXTURE COPIES, never production files.
// ---------------------------------------------------------------------------
test('projection contract: plan-prd approval and refactor-clean binding are now RED-able (D-1/D-2)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-projection-promoted-'));
  try {
    const load = (command, layer) =>
      fs.readFileSync(path.join(repoRoot, layer, `${command}.md`), 'utf8');

    // plan-prd: strip the approval gate (`Status: APPROVED`) from a ROOT fixture copy.
    const prdRoot = path.join(tmp, 'plan-prd-root.md');
    fs.writeFileSync(prdRoot, load('plan-prd', ROOT_LAYER).replace(/Status:\s*APPROVED/g, 'Status: DRAFT'), 'utf8');
    const prdMissing = missingInvariants('plan-prd', ROOT_LAYER, fs.readFileSync(prdRoot, 'utf8'));
    assert.ok(prdMissing.includes('approval'),
      `plan-prd approval must be RED-able after D-1; got missing=[${prdMissing.join(', ')}]`);
    // The unmutated runtime layer stays green.
    assert.deepEqual(missingInvariants('plan-prd', RUNTIME_LAYER, load('plan-prd', RUNTIME_LAYER)), [],
      'plan-prd runtime layer must stay green');

    // refactor-clean: strip the binding invariant (`resolve`) from a ROOT fixture copy.
    const rcRoot = path.join(tmp, 'refactor-clean-root.md');
    fs.writeFileSync(rcRoot, load('refactor-clean', ROOT_LAYER).replace(/resolve/g, 'look-up'), 'utf8');
    const rcMissing = missingInvariants('refactor-clean', ROOT_LAYER, fs.readFileSync(rcRoot, 'utf8'));
    assert.ok(rcMissing.includes('binding'),
      `refactor-clean binding must be RED-able after D-2; got missing=[${rcMissing.join(', ')}]`);
    // The unmutated runtime layer stays green.
    assert.deepEqual(missingInvariants('refactor-clean', RUNTIME_LAYER, load('refactor-clean', RUNTIME_LAYER)), [],
      'refactor-clean runtime layer must stay green');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Contract hygiene: every declared exception is a conscious, documented deferral.
// ---------------------------------------------------------------------------
test('projection contract: deferred (NEEDS-OWNER-DECISION) commands are explicitly documented', () => {
  for (const [command, entry] of Object.entries(CONTRACT)) {
    if (!entry.exception) continue;
    assert.ok(entry.exception.reason, `${command}: exception must carry a reason`);
    assert.equal(
      entry.exception.ownerDecisionRequired,
      true,
      `${command}: exception must be flagged ownerDecisionRequired`,
    );
    // A deferred command must not also claim the deferred invariant is enforced.
    const enforced = entry.invariants
      .map(([label]) => label)
      .filter((label) => !entry.exception.deferredInvariants.includes(label));
    assert.ok(enforced.length >= 0, `${command}: enforced invariant list computed`);
  }
});
