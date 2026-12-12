'use strict';

// P4a workflow bridge — catalogue, assignment binding, single-use dispatch,
// advisory evidence, command consumption and runtime projection.
//
// Every test uses an injected fake transport or a disposable filesystem. No live
// Herdr dispatch, provider access, authentication read, or workflow-state write.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const bridge = (() => {
  try {
    return require('../../scripts/agent-routing/workflow-bridge');
  } catch {
    return null;
  }
})();

function notImplemented() {
  throw new Error('scripts/agent-routing/workflow-bridge is not implemented');
}

const {
  buildRuntimeCatalog = notImplemented,
  buildReviewScope = notImplemented,
  planSupplementalReview = notImplemented,
  planMandatoryReview = notImplemented,
  prepareRun = notImplemented,
  dispatchConfirmedAssignment = notImplemented,
  recordAdvisoryEvidence = notImplemented,
  recordMandatoryEvidence = notImplemented,
} = bridge || {};

const routing = (() => {
  try {
    return require('../../scripts/agent-routing');
  } catch {
    return null;
  }
})();
const { verifyAssignmentResult = notImplemented, RoutingError = Error } = routing || {};

const DIGEST_ARTIFACT = '# P4a plan artifact\n\nStable review bytes.\n';

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function fixture(projectConfig = null) {
  const base = tempDir('ecc-p4-workflow-');
  const home = path.join(base, 'home');
  const project = path.join(base, 'project');
  const stateDir = path.join(base, 'state');
  fs.mkdirSync(path.join(home, '.config', 'ecc-opl'), { recursive: true });
  fs.mkdirSync(path.join(project, '.ecc-opl'), { recursive: true });
  fs.mkdirSync(path.join(project, 'docs', 'plans'), { recursive: true });
  if (projectConfig) fs.writeFileSync(path.join(project, '.ecc-opl', 'config.jsonc'), projectConfig);
  const artifact = path.join(project, 'docs', 'plans', 'p4a-review.md');
  fs.writeFileSync(artifact, DIGEST_ARTIFACT);
  return {
    base,
    home,
    project,
    stateDir,
    artifact,
    artifactSha256: sha256(DIGEST_ARTIFACT),
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

const HERDR_CONFIG = `{
  "version": 1,
  "roles": {
    "advisory-review": { "runtime": "antigravity-cli", "delegation": "herdr" },
    "evidence-only": { "runtime": "antigravity-cli", "delegation": "herdr" },
    "planner": { "delegation": "native" }
  }
}`;

function planOptions(f, overrides = {}) {
  return {
    command: 'plan',
    role: 'advisory-review',
    currentRuntime: 'opencode',
    repositoryRoot: f.project,
    assignmentId: 'P4A-REVIEW-01',
    objective: 'Review the P4a executable plan',
    artifactPath: 'docs/plans/p4a-review.md',
    homeDir: f.home,
    projectRoot: f.project,
    ...overrides,
  };
}

function agent(f, overrides = {}) {
  return {
    agent: 'agy',
    pane_id: 'w1:pD',
    cwd: fs.realpathSync(f.project),
    agent_status: 'idle',
    interactive_ready: true,
    agent_session: { agent: 'agy', kind: 'id', source: 'herdr:antigravity_cli', value: 'session-a' },
    ...overrides,
  };
}

function resultBody(overrides = {}) {
  const assignmentId = overrides.assignmentId || 'P4A-REVIEW-01';
  const digest = overrides.artifactSha256 || null;
  return [
    `ASSIGNMENT: ${assignmentId}`,
    'VERDICT: APPROVE',
    `REVIEWED_SHA256: ${digest || 'n/a'}`,
    'BLOCKERS_OPEN: 0',
    'FINDINGS: none',
    'RESULT: COMPLETE',
  ].join('\n');
}

function fakeTransport(f, options = {}) {
  const state = { listCalls: 0, getCalls: 0, waitCalls: 0, readCalls: 0, promptCalls: 0, prompts: [] };
  const agents = options.agents === undefined ? [agent(f)] : options.agents;
  return {
    state,
    listAgents() {
      state.listCalls += 1;
      return agents;
    },
    getAgent(target) {
      state.getCalls += 1;
      const value = typeof options.get === 'function'
        ? options.get(target, state.getCalls)
        : options.get || (Array.isArray(agents) ? agents.find(entry => entry.pane_id === target) : null);
      if (!value) throw new RoutingError('HERDR_PEER_NOT_FOUND', `no agent for ${target}`);
      return value;
    },
    wait(target) {
      state.waitCalls += 1;
      const value = typeof options.wait === 'function' ? options.wait(target, state.waitCalls) : options.wait;
      return value || { status: 'idle' };
    },
    read(target) {
      state.readCalls += 1;
      const value = typeof options.read === 'function' ? options.read(target, state.readCalls) : options.read;
      return value === undefined ? resultBody({ artifactSha256: f.artifactSha256 }) : value;
    },
    prompt(target, text) {
      state.promptCalls += 1;
      state.prompts.push({ target, text });
      const value = typeof options.prompt === 'function' ? options.prompt(target, text, state.promptCalls) : options.prompt;
      return value || { status: 'ok' };
    },
  };
}

const ENV = Object.freeze({ HERDR_ENV: '1', HERDR_PANE_ID: 'w1:pA', OPENCODE_SESSION_ID: 'ses_workflow_owner' });

function ownerListRun(repositoryRoot, paneId = 'w1:pA', sessionId = ENV.OPENCODE_SESSION_ID) {
  return () => ({
    status: 0,
    stderr: '',
    stdout: JSON.stringify({ result: { agents: [{ pane_id: paneId, cwd: repositoryRoot, agent_session: { value: sessionId } }] } }),
  });
}

function prepare(f, overrides = {}) {
  return planSupplementalReview(planOptions(f, overrides));
}

function preparedRun(f, overrides = {}) {
  return prepareRun({
    ...planOptions(f, overrides),
    runId: overrides.runId || 'P4A-RUN-01',
    stateDir: f.stateDir,
  });
}

function dispatchRun(f, prepared, transport, overrides = {}) {
  return dispatchConfirmedAssignment({
    runId: prepared.runId,
    bindingSha256: prepared.bindingSha256,
    stateDir: f.stateDir,
    repositoryRoot: f.project,
    homeDir: f.home,
    independenceAttested: true,
    env: ENV,
    callerPaneRun: ownerListRun(fs.realpathSync(f.project)),
    transport: transport || fakeTransport(f),
    ...overrides,
  });
}

// ---------------------------------------------------------------------------
// Availability and fail-closed surface
// ---------------------------------------------------------------------------

test('no configuration is unavailable and preserves native workflow behaviour', () => {
  const f = fixture(null);
  try {
    const result = prepare(f);
    assert.equal(result.available, false);
    assert.equal(result.code, 'ROUTING_MODE_NOT_EXTERNAL');
    assert.match(result.reason, /native/i);
  } finally {
    f.cleanup();
  }
});

test('delegation none and native are unavailable without an assignment', () => {
  for (const config of [
    HERDR_CONFIG.replace('"advisory-review": { "runtime": "antigravity-cli", "delegation": "herdr" }', '"advisory-review": { "delegation": "none" }'),
    HERDR_CONFIG.replace('"advisory-review": { "runtime": "antigravity-cli", "delegation": "herdr" }', '"advisory-review": { "delegation": "native" }'),
  ]) {
    const f = fixture(config);
    try {
      const result = prepare(f);
      assert.equal(result.available, false);
      assert.equal(result.code, 'ROUTING_MODE_NOT_EXTERNAL');
    } finally {
      f.cleanup();
    }
  }
});

test('class C and class D commands are refused before any assignment exists', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    for (const command of ['tdd', 'refactor-clean', 'security-audit', 'typography']) {
      const result = prepare(f, { command });
      assert.equal(result.available, false, command);
      assert.equal(result.code, 'ROUTING_COMMAND_NOT_PERMITTED', command);
      assert.equal(Object.hasOwn(result, 'assignment'), false, command);
    }
  } finally {
    f.cleanup();
  }
});

test('a specialist role is refused on the advisory path and requires the mandatory token', () => {
  const config = `{
    "version": 1,
    "roles": {
      "plan-reviewer": { "runtime": "antigravity-cli", "delegation": "herdr" },
      "code-reviewer": { "runtime": "antigravity-cli", "delegation": "herdr" }
    }
  }`;
  const f = fixture(config);
  try {
    for (const role of ['plan-reviewer', 'code-reviewer']) {
      const result = planSupplementalReview(planOptions(f, { role }));
      assert.equal(result.available, false, role);
      assert.equal(result.code, 'ROUTING_MANDATORY_OPT_IN_REQUIRED', role);
    }
  } finally {
    f.cleanup();
  }
});

test('an unknown runtime or malformed configuration is reported, never silently ignored', () => {
  const f = fixture('{ this is not jsonc }');
  try {
    const result = prepare(f);
    assert.equal(result.available, false);
    assert.match(result.code, /^CONFIG_/);
  } finally {
    f.cleanup();
  }
});

// ---------------------------------------------------------------------------
// Runtime catalogue
// ---------------------------------------------------------------------------

test('the OpenCode catalogue derives model ids from configuration without reading secrets', () => {
  const f = fixture(null);
  try {
    fs.mkdirSync(path.join(f.home, '.config', 'opencode'), { recursive: true });
    fs.writeFileSync(path.join(f.home, '.config', 'opencode', 'opencode.json'), JSON.stringify({
      provider: {
        p: {
          models: { 'provider/model-a': {}, 'provider/model-b': {} },
          options: { apiKey: 'SECRET-MUST-NOT-LEAK' },
        },
      },
      agent: { reviewer: { model: 'provider/model-c', variant: 'high' } },
    }));
    const catalogue = buildRuntimeCatalog({ currentRuntime: 'opencode', repositoryRoot: f.project, homeDir: f.home });
    const opencode = catalogue.opencode;
    assert.ok(opencode.models.includes('provider/model-a'));
    assert.ok(opencode.models.includes('provider/model-b'));
    assert.ok(opencode.models.includes('provider/model-c'));
    assert.deepEqual(opencode.variants, ['high']);
    assert.equal(JSON.stringify(opencode).includes('SECRET-MUST-NOT-LEAK'), false);
    assert.equal(JSON.stringify(opencode).includes('options'), false);
  } finally {
    f.cleanup();
  }
});

test('the AGY catalogue exists with roles but no model list and stays available for inherited routing', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const catalogue = buildRuntimeCatalog({ currentRuntime: 'opencode', repositoryRoot: f.project, homeDir: f.home });
    assert.deepEqual(catalogue['antigravity-cli'].roles, ['advisory-review', 'evidence-only', 'mandatory-review']);
    assert.equal(Object.hasOwn(catalogue['antigravity-cli'], 'models'), false);
    const result = prepare(f, { runtimeCatalog: catalogue });
    assert.equal(result.available, true, result.code);
    assert.equal(result.decision.requested.model, null);
    assert.equal(result.decision.status.model, 'inherited');
  } finally {
    f.cleanup();
  }
});

// ---------------------------------------------------------------------------
// Assignment binding and artifact scope
// ---------------------------------------------------------------------------

test('an available assignment binds the exact command, role, peer, repository, objective, artifact and prompt', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const result = prepare(f);
    assert.equal(result.available, true, result.code);
    assert.equal(result.decision.mode, 'external');
    assert.equal(result.assignment.artifactSha256, f.artifactSha256);
    assert.equal(result.assignment.artifactPath, fs.realpathSync(f.artifact));
    assert.match(result.bindingSha256, /^[a-f0-9]{64}$/);
    assert.equal(result.authorizationRequest.authorized, false);
    assert.equal(result.authorizationRequest.command, 'plan');
    assert.equal(result.authorizationRequest.role, 'advisory-review');
    assert.equal(result.authorizationRequest.peerRuntime, 'antigravity-cli');
    assert.equal(result.authorizationRequest.repository, fs.realpathSync(f.project));
    assert.equal(result.authorizationRequest.assignmentId, 'P4A-REVIEW-01');
    assert.equal(result.authorizationRequest.scope, routing.ROUTING_SCOPE);
    assert.equal(result.authorizationRequest.bindingSha256, result.bindingSha256);
    assert.match(result.prompt, /RESULT: COMPLETE/);
    assert.match(result.prompt, /^ASSIGNMENT: P4A-REVIEW-01$/m);
    assert.match(result.scopeText, new RegExp(result.bindingSha256));
  } finally {
    f.cleanup();
  }
});

test('missing, out-of-scope, symlinked and credential-like artifacts are refused before any prompt', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const outside = path.join(f.base, 'outside.md');
    fs.writeFileSync(outside, 'outside');
    const link = path.join(f.project, 'docs', 'plans', 'link.md');
    fs.symlinkSync(outside, link);
    const cases = [
      ['missing', { artifactPath: 'docs/plans/missing.md' }, 'ROUTING_ARTIFACT_UNAVAILABLE'],
      ['outside', { artifactPath: outside }, 'ROUTING_ARTIFACT_OUT_OF_SCOPE'],
      ['symlink escape', { artifactPath: 'docs/plans/link.md' }, 'ROUTING_ARTIFACT_OUT_OF_SCOPE'],
      ['digest mismatch', { artifactSha256: 'b'.repeat(64) }, 'ROUTING_ARTIFACT_MISMATCH'],
    ];
    for (const [label, override, code] of cases) {
      const result = prepare(f, override);
      assert.equal(result.available, false, label);
      assert.equal(result.code, code, `${label}: got ${result.code}`);
    }
  } finally {
    f.cleanup();
  }
});

test('a relative artifact path is resolved inside the repository and an absolute path is accepted only when contained', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const nested = path.join(f.project, 'docs', 'plans', 'nested');
    fs.mkdirSync(nested, { recursive: true });
    const artifact = path.join(nested, 'artifact.md');
    fs.writeFileSync(artifact, DIGEST_ARTIFACT);
    const absolute = prepare(f, { artifactPath: artifact });
    assert.equal(absolute.available, true, absolute.code);
    assert.equal(absolute.assignment.artifactSha256, f.artifactSha256);
  } finally {
    f.cleanup();
  }
});

// ---------------------------------------------------------------------------
// Single-use preparation, replay, mutation and authorization denial
// ---------------------------------------------------------------------------

test('a prepared run dispatches exactly once and a replay is refused', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const prepared = preparedRun(f);
    assert.equal(prepared.available, true, prepared.code);
    const transport = fakeTransport(f);
    const first = dispatchRun(f, prepared, transport);
    assert.equal(first.ok, true, first.code);
    assert.equal(first.advisory, true);
    assert.equal(first.decisionEligible, false);
    assert.equal(first.authority, 'advisory-evidence-only');
    assert.equal(first.result.verdict, 'APPROVE');
    assert.equal(transport.state.promptCalls, 1);

    const replay = dispatchRun(f, prepared, transport);
    assert.equal(replay.ok, false);
    assert.equal(replay.code, 'ROUTING_CONFIRMATION_CONSUMED');
    assert.equal(transport.state.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a missing or wrong confirmation sends no prompt', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const prepared = preparedRun(f);
    const transport = fakeTransport(f);
    const wrong = dispatchRun(f, prepared, transport, { bindingSha256: 'b'.repeat(64) });
    assert.equal(wrong.ok, false);
    assert.equal(wrong.code, 'ROUTING_CONFIRMATION_MISMATCH');
    assert.equal(transport.state.promptCalls, 0);

    const missing = dispatchConfirmedAssignment({
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
      env: ENV,
      transport,
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.code, 'ROUTING_CONFIRMATION_REQUIRED');
    assert.equal(transport.state.promptCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('a stale prepared run is refused', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const prepared = preparedRun(f);
    const recordPath = path.join(f.stateDir, `${prepared.runId}.json`);
    const record = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
    record.createdAt = '2020-01-01T00:00:00.000Z';
    fs.writeFileSync(recordPath, JSON.stringify(record));
    const transport = fakeTransport(f);
    const outcome = dispatchRun(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'ROUTING_CONFIRMATION_REQUIRED');
    assert.match(outcome.message, /stale|expired/i);
    assert.equal(transport.state.promptCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('an artifact changed after preparation is refused before any prompt', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const prepared = preparedRun(f);
    fs.writeFileSync(f.artifact, `${DIGEST_ARTIFACT}mutated`);
    const transport = fakeTransport(f);
    const outcome = dispatchRun(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'ROUTING_CONFIRMATION_MISMATCH');
    assert.equal(transport.state.promptCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('an artifact changed after the result is discarded as incomplete', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const prepared = preparedRun(f);
    const transport = fakeTransport(f, {
      read: () => {
        fs.writeFileSync(f.artifact, `${DIGEST_ARTIFACT}changed-after-result`);
        return resultBody({ artifactSha256: f.artifactSha256 });
      },
    });
    const outcome = dispatchRun(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'RESULT_ARTIFACT_CHANGED');
    assert.equal(outcome.incomplete, true);
    assert.equal(outcome.result, null);
  } finally {
    f.cleanup();
  }
});

// ---------------------------------------------------------------------------
// Model preferences and composed execution
// ---------------------------------------------------------------------------

test('an explicit external model that cannot be verified sends no prompt', () => {
  const f = fixture(`{
    "version": 1,
    "roles": {
      "advisory-review": { "runtime": "antigravity-cli", "delegation": "herdr", "model": "agy-model-a" }
    }
  }`);
  try {
    const result = prepare(f);
    assert.equal(result.available, false);
    assert.equal(result.code, 'ROUTING_MODEL_CATALOGUE_MISSING');
  } finally {
    f.cleanup();
  }
});

test('an inherited model is preserved and a composed dispatch records an advisory outcome only', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const prepared = preparedRun(f);
    const transport = fakeTransport(f);
    const outcome = dispatchRun(f, prepared, transport);
    assert.equal(outcome.ok, true, outcome.code);
    assert.equal(outcome.submitted, true);
    assert.equal(outcome.result.advisory, true);
    assert.equal(outcome.decisionEligible, false);
    assert.equal(outcome.result.approval, undefined);
    assert.equal(outcome.promptCalls, 1);
    assert.equal(transport.state.prompts.length, 1);
    assert.match(transport.state.prompts[0].text, /^ROLE: advisory reviewer$/m);
    assert.match(transport.state.prompts[0].text, /RESULT: COMPLETE/);
  } finally {
    f.cleanup();
  }
});

test('a full bridge dispatch leaves workflow state and approval machinery untouched', () => {
  const statePath = path.join(REPO, '.opencode', 'workflows', 'active.json');
  const before = sha256(fs.readFileSync(statePath));
  const f = fixture(HERDR_CONFIG);
  try {
    const prepared = preparedRun(f);
    const outcome = dispatchRun(f, prepared);
    assert.equal(outcome.ok, true, outcome.code);
  } finally {
    f.cleanup();
  }
  assert.equal(sha256(fs.readFileSync(statePath)), before);
  const loaded = Object.keys(require.cache).map(entry => entry.split(path.sep).join('/'));
  assert.equal(loaded.some(entry => entry.endsWith('/lib/workflow-state.js')), false);
  assert.equal(loaded.some(entry => entry.endsWith('/lib/approval-handoff.js')), false);
  assert.equal(loaded.some(entry => entry.endsWith('/preflight-plan.js')), false);
});

// ---------------------------------------------------------------------------
// Advisory evidence recording
// ---------------------------------------------------------------------------

test('record writes under the bound work item and appends with an explicit --id', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const item = 'WI-20261203-999-p4a-test';
    const itemDir = path.join(f.project, '.ecc-opl', 'work-items', item);
    fs.mkdirSync(path.join(itemDir, 'review'), { recursive: true });
    fs.writeFileSync(path.join(itemDir, 'manifest.json'), JSON.stringify({ id: item, status: 'active' }));
    const argsFile = path.join(f.base, 'helper-args.json');
    const helperDir = path.join(f.project, 'scripts', 'lib', 'work-item');
    fs.mkdirSync(helperDir, { recursive: true });
    const helper = path.join(helperDir, 'work-item.js');
    fs.writeFileSync(helper, [
      "'use strict';",
      "const fs = require('node:fs');",
      `fs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));`,
    ].join('\n'));

    const prepared = preparedRun(f);
    const outcome = dispatchRun(f, prepared);
    assert.equal(outcome.ok, true, outcome.code);
    const recorded = recordAdvisoryEvidence({
      item,
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
      helperPath: helper,
    });
    assert.equal(recorded.ok, true, recorded.code);
    assert.ok(recorded.path.startsWith(path.join(fs.realpathSync(f.project), '.ecc-opl', 'work-items', item, 'review')));
    assert.ok(path.basename(recorded.path).includes('P4A-REVIEW-01'));
    assert.equal(fs.readFileSync(recorded.path, 'utf8').includes('supplemental evidence only'), true);

    const args = JSON.parse(fs.readFileSync(argsFile, 'utf8'));
    assert.equal(args.includes('--id'), true);
    assert.equal(args[args.indexOf('--id') + 1], item);
    assert.equal(args[args.indexOf('--artifact') + 1], 'review');
    assert.equal(args[args.indexOf('--run') + 1], prepared.runId);
    assert.equal(args[args.indexOf('--path') + 1], path.relative(fs.realpathSync(f.project), recorded.path));
  } finally {
    f.cleanup();
  }
});

test('record refuses an unbound run and never guesses an item', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const prepared = preparedRun(f);
    assert.equal(dispatchRun(f, prepared).ok, true);
    const recorded = recordAdvisoryEvidence({
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
    });
    assert.equal(recorded.ok, false);
    assert.equal(recorded.code, 'ROUTING_ASSIGNMENT_INVALID');
  } finally {
    f.cleanup();
  }
});

// ---------------------------------------------------------------------------
// Command documents and runtime projection
// ---------------------------------------------------------------------------

test('/plan keeps the mandatory review, cap and gates while adding the bridge procedure', () => {
  const text = fs.readFileSync(path.join(REPO, '.opencode', 'commands', 'plan.md'), 'utf8');
  assert.match(text, /plan-reviewer/);
  assert.match(text, /Cap automatic review convergence at 3 rounds/);
  assert.match(text, /workflow-bridge\.js/);
  assert.match(text, /bindingSha256|--confirm/);
  assert.match(text, /advisory/i);
  assert.doesNotMatch(text, /gates\.approved\s*[:=]\s*true/);
  assert.doesNotMatch(text, /\bspawn\s*\(/);
});

test('/code-review-quick keeps the mandatory reviewer and adds a supplemental path', () => {
  const text = fs.readFileSync(path.join(REPO, '.opencode', 'commands', 'code-review-quick.md'), 'utf8');
  assert.match(text, /code-reviewer/);
  assert.match(text, /workflow-bridge\.js/);
  assert.match(text, /advisory/i);
  assert.match(text, /CRITICAL/);
  assert.match(text, /HIGH/);
  assert.doesNotMatch(text, /gates\.approved\s*[:=]\s*true/);
  assert.doesNotMatch(text, /\bspawn\s*\(/);
});

test('the full AGY profile projects both commands from the .opencode command sources', () => {
  const { createManifestInstallPlan } = require('../../scripts/lib/install/plan');
  const root = tempDir('ecc-p4-projection-');
  try {
    const plan = createManifestInstallPlan({
      sourceRoot: REPO,
      projectRoot: root,
      homeDir: root,
      target: 'antigravity-cli',
      profileId: 'full',
    });
    const find = suffix => plan.operations.find(operation => String(operation.destinationPath).endsWith(suffix));
    const planSkill = find('/skills/opl-plan/SKILL.md');
    const reviewSkill = find('/skills/opl-code-review-quick/SKILL.md');
    assert.ok(planSkill, 'opl-plan must be planned');
    assert.ok(reviewSkill, 'opl-code-review-quick must be planned');
    assert.equal(planSkill.sourceRelativePath, '.opencode/commands/plan.md');
    assert.equal(reviewSkill.sourceRelativePath, '.opencode/commands/code-review-quick.md');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the routing module plans the workflow bridge for both supported targets', () => {
  const { createManifestInstallPlan } = require('../../scripts/lib/install/plan');
  for (const target of ['opencode', 'antigravity-cli']) {
    const root = tempDir(`ecc-p4-bridge-plan-${target}-`);
    try {
      const plan = createManifestInstallPlan({
        sourceRoot: REPO,
        projectRoot: root,
        homeDir: root,
        target,
        moduleIds: ['agent-routing-core'],
      });
      const matches = plan.operations.filter(operation => String(operation.destinationPath).endsWith('/scripts/agent-routing/workflow-bridge.js'));
      assert.equal(matches.length, 1, `${target} must plan exactly one workflow bridge`);
      assert.equal(matches[0].moduleId, 'agent-routing-core');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

test('the CLI prepare command is executable and reports a typed unavailable result', () => {
  const f = fixture(null);
  try {
    const cli = path.join(REPO, 'scripts', 'agent-routing', 'workflow-bridge.js');
    const run = spawnSync(process.execPath, [
      cli, 'prepare',
      '--command', 'plan',
      '--role', 'advisory-review',
      '--current-runtime', 'opencode',
      '--repository', f.project,
      '--run-id', 'CLI-RUN-01',
      '--assignment-id', 'CLI-ASSIGN-01',
      '--objective', 'Review the CLI path',
      '--artifact', 'docs/plans/p4a-review.md',
      '--state-dir', f.stateDir,
      '--home', f.home,
      '--json',
    ], { encoding: 'utf8', timeout: 30000 });
    assert.equal(run.status, 2, run.stderr);
    const payload = JSON.parse(run.stdout);
    assert.equal(payload.available, false);
    assert.equal(payload.code, 'ROUTING_MODE_NOT_EXTERNAL');
  } finally {
    f.cleanup();
  }
});

test('the CLI prepare path returns a confirmable binding and refuses a wrong confirmation without a transport call', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const cli = path.join(REPO, 'scripts', 'agent-routing', 'workflow-bridge.js');
    const prepare = spawnSync(process.execPath, [
      cli, 'prepare',
      '--command', 'plan',
      '--role', 'advisory-review',
      '--current-runtime', 'opencode',
      '--repository', f.project,
      '--run-id', 'CLI-RUN-02',
      '--assignment-id', 'CLI-ASSIGN-02',
      '--objective', 'Review the CLI prepare path',
      '--artifact', 'docs/plans/p4a-review.md',
      '--state-dir', f.stateDir,
      '--json',
    ], { encoding: 'utf8', timeout: 30000 });
    assert.equal(prepare.status, 0, prepare.stderr);
    const prepared = JSON.parse(prepare.stdout);
    assert.equal(prepared.available, true, prepared.code);
    assert.match(prepared.bindingSha256, /^[a-f0-9]{64}$/);

    const dispatch = spawnSync(process.execPath, [
      cli, 'dispatch',
      '--run-id', 'CLI-RUN-02',
      '--confirm', 'b'.repeat(64),
      '--repository', f.project,
      '--state-dir', f.stateDir,
      '--json',
    ], { encoding: 'utf8', timeout: 30000 });
    assert.equal(dispatch.status, 2, dispatch.stderr);
    const refused = JSON.parse(dispatch.stdout);
    assert.equal(refused.ok, false);
    assert.equal(refused.code, 'ROUTING_CONFIRMATION_MISMATCH');
    assert.equal(refused.promptCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('credential-like artifact names are refused even inside the repository', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    for (const name of ['.env', '.env.local', 'id_rsa', 'auth.json']) {
      const file = path.join(f.project, name);
      fs.writeFileSync(file, 'sensitive');
      const result = prepare(f, { artifactPath: name });
      assert.equal(result.available, false, name);
      assert.equal(result.code, 'ROUTING_ARTIFACT_OUT_OF_SCOPE', name);
    }
  } finally {
    f.cleanup();
  }
});

test('the default prepared-run directory is stable across prepare and dispatch', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const prepared = prepareRun({
      ...planOptions(f),
      runId: 'DEFAULT-DIR-01',
    });
    assert.equal(prepared.available, true, prepared.code);
    const expectedDir = path.join(
      f.home,
      '.local',
      'state',
      'ecc-agent-routing',
      sha256(fs.realpathSync(f.project)),
    );
    assert.equal(prepared.stateDir, expectedDir);
    assert.equal(fs.existsSync(path.join(expectedDir, 'DEFAULT-DIR-01.json')), true);

    const transport = fakeTransport(f);
    const outcome = dispatchConfirmedAssignment({
      runId: 'DEFAULT-DIR-01',
      bindingSha256: prepared.bindingSha256,
      repositoryRoot: f.project,
      homeDir: f.home,
      env: ENV,
      callerPaneRun: ownerListRun(fs.realpathSync(f.project)),
      transport,
    });
    assert.equal(outcome.ok, true, outcome.code);
    assert.equal(transport.state.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a mutated or malformed prepared record is refused without a prompt', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const prepared = preparedRun(f, { runId: 'MUTATED-RECORD-01' });
    const recordPath = path.join(f.stateDir, 'MUTATED-RECORD-01.json');
    const record = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
    record.assignment.objective = 'A different objective after confirmation';
    fs.writeFileSync(recordPath, JSON.stringify(record));
    const transport = fakeTransport(f);
    const mutated = dispatchRun(f, prepared, transport);
    assert.equal(mutated.ok, false);
    assert.equal(mutated.code, 'ROUTING_CONFIRMATION_MISMATCH');
    assert.equal(transport.state.promptCalls, 0);

    // Each malformed record starts from a valid prepared run and is then broken
    // in one place, so every case exercises the typed shape guard rather than a
    // check that already existed before the correction.
    const malformedCases = [
      ['MALFORMED-REPO-01', record => { record.repository = null; }],
      ['MALFORMED-DECISION-01', record => { record.decision.requested = null; }],
      ['MALFORMED-ASSIGNMENT-01', record => { delete record.assignment.artifactSha256; }],
    ];
    for (const [runId, mutate] of malformedCases) {
      const malformedPrepared = preparedRun(f, { runId });
      assert.equal(malformedPrepared.available, true, malformedPrepared.code);
      const malformedPath = path.join(f.stateDir, `${runId}.json`);
      const malformedRecord = JSON.parse(fs.readFileSync(malformedPath, 'utf8'));
      mutate(malformedRecord);
      fs.writeFileSync(malformedPath, JSON.stringify(malformedRecord));
      const malformedTransport = fakeTransport(f);
      const malformed = dispatchConfirmedAssignment({
        runId,
        bindingSha256: malformedRecord.bindingSha256,
        stateDir: f.stateDir,
        repositoryRoot: f.project,
        env: ENV,
        transport: malformedTransport,
      });
      assert.equal(malformed.ok, false, runId);
      assert.equal(malformed.code, 'ROUTING_CONFIRMATION_MISMATCH', runId);
      assert.equal(malformedTransport.state.promptCalls, 0, runId);
    }
  } finally {
    f.cleanup();
  }
});

test('an artifact mutated after peer discovery is refused immediately before input', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const prepared = preparedRun(f, { runId: 'PRESUBMIT-01' });
    const transport = fakeTransport(f);
    const originalList = transport.listAgents;
    transport.listAgents = () => {
      fs.writeFileSync(f.artifact, `${DIGEST_ARTIFACT}mutated-during-discovery`);
      return originalList();
    };
    const outcome = dispatchRun(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'ROUTING_CONFIRMATION_MISMATCH');
    assert.equal(transport.state.promptCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('a peer session changed after submission cannot produce an accepted result', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const prepared = preparedRun(f, { runId: 'POST-SUBMIT-SESSION-01' });
    const sessionA = { agent: 'agy', kind: 'id', source: 'herdr:antigravity_cli', value: 'session-a' };
    const sessionB = { agent: 'agy', kind: 'id', source: 'herdr:antigravity_cli', value: 'session-b' };
    const transport = fakeTransport(f, {
      agents: [agent(f, { agent_session: sessionA })],
      get: (target, call) => agent(f, { agent_session: call === 1 ? sessionA : sessionB }),
      prompt: { status: 'ok' },
      read: resultBody({ artifactSha256: f.artifactSha256 }),
    });
    const outcome = dispatchRun(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'HERDR_PEER_SESSION_CHANGED');
    assert.equal(outcome.incomplete, true);
    assert.equal(outcome.result, null);
    assert.equal(transport.state.readCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('a symlinked review directory cannot redirect advisory evidence outside the work item', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const item = 'WI-20261203-998-p4a-symlink';
    const itemDir = path.join(f.project, '.ecc-opl', 'work-items', item);
    fs.mkdirSync(itemDir, { recursive: true });
    const outside = path.join(f.base, 'outside-review');
    fs.mkdirSync(outside, { recursive: true });
    fs.symlinkSync(outside, path.join(itemDir, 'review'));
    const helperDir = path.join(f.project, 'scripts', 'lib', 'work-item');
    fs.mkdirSync(helperDir, { recursive: true });
    const helper = path.join(helperDir, 'work-item.js');
    fs.writeFileSync(helper, "'use strict';\nprocess.exit(0);\n");

    const prepared = preparedRun(f, { runId: 'SYMLINK-REVIEW-01' });
    assert.equal(prepared.available, true, prepared.code);
    const dispatched = dispatchRun(f, prepared);
    assert.equal(dispatched.ok, true, `${dispatched.code}: ${dispatched.message}`);
    const recorded = recordAdvisoryEvidence({
      item,
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
      helperPath: helper,
    });
    assert.equal(recorded.ok, false);
    assert.equal(recorded.code, 'ROUTING_ASSIGNMENT_INVALID');
    assert.equal(fs.readdirSync(outside).length, 0);
  } finally {
    f.cleanup();
  }
});

test('a corrupt dispatch result is a typed record refusal', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const item = 'WI-20261203-997-p4a-corrupt';
    fs.mkdirSync(path.join(f.project, '.ecc-opl', 'work-items', item, 'review'), { recursive: true });
    const prepared = preparedRun(f, { runId: 'CORRUPT-RESULT-01' });
    assert.equal(dispatchRun(f, prepared).ok, true);
    fs.writeFileSync(path.join(f.stateDir, 'CORRUPT-RESULT-01.result.json'), '{ not json');
    const recorded = recordAdvisoryEvidence({
      item,
      command: 'plan',
      runId: 'CORRUPT-RESULT-01',
      stateDir: f.stateDir,
      repositoryRoot: f.project,
    });
    assert.equal(recorded.ok, false);
    assert.equal(recorded.code, 'ROUTING_CONFIRMATION_REQUIRED');
  } finally {
    f.cleanup();
  }
});

test('a second prepare for the same run id is refused and leaves the first record intact', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const first = preparedRun(f, { runId: 'NO-OVERWRITE-01' });
    assert.equal(first.available, true, first.code);
    const recordPath = path.join(f.stateDir, 'NO-OVERWRITE-01.json');
    const before = fs.readFileSync(recordPath, 'utf8');
    const second = preparedRun(f, { runId: 'NO-OVERWRITE-01', objective: 'A different objective' });
    assert.equal(second.available, false);
    assert.equal(second.code, 'ROUTING_CONFIRMATION_REQUIRED');
    assert.equal(fs.readFileSync(recordPath, 'utf8'), before);
  } finally {
    f.cleanup();
  }
});

test('a missing work-item helper leaves no evidence file or review directory', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const item = 'WI-20261203-996-p4a-helper';
    fs.mkdirSync(path.join(f.project, '.ecc-opl', 'work-items', item), { recursive: true });
    const prepared = preparedRun(f, { runId: 'MISSING-HELPER-01' });
    assert.equal(dispatchRun(f, prepared).ok, true);
    const recorded = recordAdvisoryEvidence({
      item,
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
      helperPath: path.join(f.base, 'missing-helper', 'work-item.js'),
    });
    assert.equal(recorded.ok, false);
    assert.equal(recorded.code, 'ROUTING_ARTIFACT_UNAVAILABLE');
    assert.equal(fs.existsSync(path.join(f.project, '.ecc-opl', 'work-items', item, 'review')), false);
  } finally {
    f.cleanup();
  }
});

test('an unsupported record command is refused before any evidence is written', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const item = 'WI-20261203-995-p4a-command';
    fs.mkdirSync(path.join(f.project, '.ecc-opl', 'work-items', item), { recursive: true });
    const prepared = preparedRun(f, { runId: 'BAD-COMMAND-01' });
    assert.equal(dispatchRun(f, prepared).ok, true);
    const recorded = recordAdvisoryEvidence({
      item,
      command: 'tdd',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
    });
    assert.equal(recorded.ok, false);
    assert.equal(recorded.code, 'ROUTING_ASSIGNMENT_INVALID');
    assert.equal(fs.existsSync(path.join(f.project, '.ecc-opl', 'work-items', item, 'review')), false);
  } finally {
    f.cleanup();
  }
});

test('the prompt echo alone is not a completed result', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    preparedRun(f, { runId: 'ECHO-ONLY-01' });
    const record = JSON.parse(fs.readFileSync(path.join(f.stateDir, 'ECHO-ONLY-01.json'), 'utf8'));
    const verified = verifyAssignmentResult(record.prompt, {
      assignmentId: 'P4A-REVIEW-01',
      artifactSha256: f.artifactSha256,
    });
    assert.equal(verified.ok, false);
    assert.equal(verified.code, 'RESULT_INCOMPLETE');
  } finally {
    f.cleanup();
  }
});

test('a failed work-item append leaves no orphan evidence file', () => {
  const f = fixture(HERDR_CONFIG);
  try {
    const item = 'WI-20261203-994-p4a-append';
    fs.mkdirSync(path.join(f.project, '.ecc-opl', 'work-items', item), { recursive: true });
    const helperDir = path.join(f.project, 'scripts', 'lib', 'work-item');
    fs.mkdirSync(helperDir, { recursive: true });
    const helper = path.join(helperDir, 'work-item.js');
    fs.writeFileSync(helper, "'use strict';\nprocess.stderr.write('append failed');\nprocess.exit(1);\n");
    const prepared = preparedRun(f, { runId: 'FAILED-APPEND-01' });
    assert.equal(dispatchRun(f, prepared).ok, true);
    const recorded = recordAdvisoryEvidence({
      item,
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
      helperPath: helper,
    });
    assert.equal(recorded.ok, false);
    assert.equal(recorded.code, 'ROUTING_ARTIFACT_UNAVAILABLE');
    const reviewDir = path.join(f.project, '.ecc-opl', 'work-items', item, 'review');
    assert.equal(fs.existsSync(reviewDir), true);
    assert.equal(fs.readdirSync(reviewDir).length, 0);
  } finally {
    f.cleanup();
  }
});

// ---------------------------------------------------------------------------
// P4b mandatory specialist capability
// ---------------------------------------------------------------------------

const MANDATORY_CONFIG = `{
  "version": 1,
  "roles": {
    "plan-reviewer": { "runtime": "antigravity-cli", "delegation": "herdr" },
    "code-reviewer": { "runtime": "antigravity-cli", "delegation": "herdr" }
  }
}`;
const P4B_ITEM = 'WI-20261203-999-p4b-test';

function mandatoryFixture() {
  const f = fixture(MANDATORY_CONFIG);
  fs.mkdirSync(path.join(f.project, '.ecc-opl', 'work-items', P4B_ITEM), { recursive: true });
  fs.writeFileSync(
    path.join(f.project, '.ecc-opl', 'work-items', P4B_ITEM, 'manifest.json'),
    JSON.stringify({ id: P4B_ITEM, status: 'active' }),
  );
  return f;
}

function mandatoryPlanOptions(f, overrides = {}) {
  return {
    command: 'plan',
    role: 'plan-reviewer',
    currentRuntime: 'opencode',
    repositoryRoot: f.project,
    assignmentId: 'P4B-REVIEW-01',
    objective: 'Review the P4b executable plan',
    artifactPath: 'docs/plans/p4a-review.md',
    homeDir: f.home,
    projectRoot: f.project,
    externalMandatory: true,
    evidenceMode: 'bound',
    item: P4B_ITEM,
    ...overrides,
  };
}

function mandatoryPrepare(f, overrides = {}) {
  return prepareRun({
    ...mandatoryPlanOptions(f, overrides),
    mode: 'mandatory',
    runId: overrides.runId || 'P4B-RUN-01',
    stateDir: f.stateDir,
  });
}

function mandatoryResultBody(overrides = {}) {
  return [
    `ASSIGNMENT: ${overrides.assignmentId || 'P4B-REVIEW-01'}`,
    'VERDICT: APPROVE',
    `REVIEWED_SHA256: ${overrides.reviewedSha256 || 'a'.repeat(64)}`,
    'BLOCKERS_OPEN: 0',
    'FINDINGS: none',
    'AUTHORITY: MANDATORY_SPECIALIST_REVIEW',
    'RESULT: COMPLETE',
  ].join('\n');
}

function fakeHelper(f, { fail = false } = {}) {
  const dir = path.join(f.project, 'scripts', 'lib', 'work-item');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'work-item.js');
  const argsFile = path.join(f.base, 'mandatory-helper-args.json');
  fs.writeFileSync(file, fail
    ? "'use strict';\nprocess.stderr.write('append failed');\nprocess.exit(1);\n"
    : `'use strict';\nconst fs = require('node:fs');\nfs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));\n`);
  return { file, argsFile };
}

test('mandatory planning requires the token, independence, and the matching specialist role', () => {
  const f = mandatoryFixture();
  try {
    const noToken = prepareRun({
      ...mandatoryPlanOptions(f),
      mode: 'mandatory',
      externalMandatory: false,
      runId: 'P4B-NO-TOKEN',
      stateDir: f.stateDir,
    });
    assert.equal(noToken.available, false);
    assert.equal(noToken.code, 'ROUTING_MANDATORY_OPT_IN_REQUIRED');
    assert.equal(fs.existsSync(path.join(f.stateDir, 'P4B-NO-TOKEN.json')), false);

    const preparedWithoutAttestation = prepareRun({
      ...mandatoryPlanOptions(f, { independenceAttested: false }),
      mode: 'mandatory',
      runId: 'P4B-NO-INDEPENDENCE',
      stateDir: f.stateDir,
    });
    assert.equal(preparedWithoutAttestation.available, true, preparedWithoutAttestation.code);
    const noAttestation = dispatchConfirmedAssignment({
      runId: 'P4B-NO-INDEPENDENCE',
      bindingSha256: preparedWithoutAttestation.bindingSha256,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
      homeDir: f.home,
      env: ENV,
      transport: fakeTransport(f),
    });
    assert.equal(noAttestation.ok, false);
    assert.equal(noAttestation.code, 'ROUTING_MANDATORY_OPT_IN_REQUIRED');

    const wrongRole = prepareRun({
      ...mandatoryPlanOptions(f, { role: 'code-reviewer' }),
      mode: 'mandatory',
      runId: 'P4B-WRONG-ROLE',
      stateDir: f.stateDir,
    });
    assert.equal(wrongRole.available, false);
    assert.equal(wrongRole.code, 'ROUTING_EXTERNAL_ROLE_MISMATCH');

    const advisory = planSupplementalReview(planOptions(f, { role: 'plan-reviewer' }));
    assert.equal(advisory.available, false);
    assert.equal(advisory.code, 'ROUTING_MANDATORY_OPT_IN_REQUIRED');
  } finally {
    f.cleanup();
  }
});

test('mandatory prepare binds the specialist role, capability, evidence, and reviewed digest', () => {
  const f = mandatoryFixture();
  try {
    const prepared = mandatoryPrepare(f, { runId: 'P4B-BIND-01' });
    assert.equal(prepared.available, true, prepared.code);
    assert.equal(prepared.decision.mandatory, true);
    assert.equal(prepared.decision.capability, 'mandatory-review');
    assert.equal(prepared.decision.specialistRole, 'plan-reviewer');
    assert.equal(prepared.assignment.reviewedSha256, f.artifactSha256);
    assert.equal(prepared.authorizationRequest.capability, 'mandatory-review');
    assert.equal(prepared.authorizationRequest.specialistRole, 'plan-reviewer');
    assert.equal(prepared.binding.evidence.mode, 'bound');
    assert.equal(prepared.binding.evidence.item, P4B_ITEM);
    assert.match(prepared.scopeText, /^ROLE: plan-reviewer$/m);
    assert.match(prepared.scopeText, /^CAPABILITY: mandatory-review$/m);
    assert.match(prepared.scopeText, /^REVIEWED SNAPSHOT SHA-256: [a-f0-9]{64}$/m);
    assert.match(prepared.scopeText, /^EVIDENCE MODE: bound \(WI-20261203-999-p4b-test\)$/m);
    const record = JSON.parse(fs.readFileSync(path.join(f.stateDir, 'P4B-BIND-01.json'), 'utf8'));
    assert.equal(record.mode, 'mandatory');
    assert.equal(record.capability, 'mandatory-review');
    assert.equal(record.specialistRole, 'plan-reviewer');
    assert.equal(record.evidenceMode, 'bound');
    assert.equal(record.item, P4B_ITEM);
    assert.equal(record.reviewedSha256, f.artifactSha256);
  } finally {
    f.cleanup();
  }
});

test('a verified mandatory result is decision-eligible and the prompt carries the reviewed snapshot', () => {
  const f = mandatoryFixture();
  try {
    const prepared = mandatoryPrepare(f, { runId: 'P4B-DISPATCH-01' });
    assert.equal(prepared.available, true, prepared.code);
    const transport = fakeTransport(f, {
      read: mandatoryResultBody({
        assignmentId: 'P4B-REVIEW-01',
        reviewedSha256: prepared.assignment.reviewedSha256,
      }),
    });
    const outcome = dispatchRun(f, prepared, transport);
    assert.equal(outcome.ok, true, outcome.code);
    assert.equal(outcome.advisory, false);
    assert.equal(outcome.decisionEligible, true);
    assert.equal(outcome.authority, 'mandatory-specialist-review');
    assert.equal(outcome.result.authority, 'mandatory-specialist-review');
    assert.equal(outcome.result.advisory, false);
    assert.equal(transport.state.promptCalls, 1);
    assert.match(transport.state.prompts[0].text, /> AUTHORITY: MANDATORY_SPECIALIST_REVIEW/);
    assert.match(
      transport.state.prompts[0].text,
      new RegExp(`^REVIEWED SNAPSHOT SHA-256: ${prepared.assignment.reviewedSha256}$`, 'm'),
    );
  } finally {
    f.cleanup();
  }
});

test('a failed mandatory result is not decision-eligible and cannot be recorded', () => {
  const f = mandatoryFixture();
  try {
    const prepared = mandatoryPrepare(f, { runId: 'P4B-FAIL-01' });
    const transport = fakeTransport(f, {
      read: resultBody({ assignmentId: 'P4B-REVIEW-01', artifactSha256: prepared.assignment.reviewedSha256 }),
    });
    const outcome = dispatchRun(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'RESULT_AUTHORITY_MISMATCH');
    assert.equal(outcome.decisionEligible, false);
    assert.equal(outcome.result, null);
    const recorded = recordMandatoryEvidence({
      item: P4B_ITEM,
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
      helperPath: fakeHelper(f).file,
    });
    assert.equal(recorded.ok, false);
    assert.equal(recorded.code, 'RESULT_AUTHORITY_MISMATCH');
  } finally {
    f.cleanup();
  }
});

test('mandatory bound evidence writes a full report and exact two-field strict evidence', () => {
  const f = mandatoryFixture();
  try {
    const prepared = mandatoryPrepare(f, { runId: 'P4B-RECORD-01' });
    const transport = fakeTransport(f, {
      read: mandatoryResultBody({
        assignmentId: 'P4B-REVIEW-01',
        reviewedSha256: prepared.assignment.reviewedSha256,
      }),
    });
    assert.equal(dispatchRun(f, prepared, transport).ok, true);
    const helper = fakeHelper(f);
    const recorded = recordMandatoryEvidence({
      item: P4B_ITEM,
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
      helperPath: helper.file,
    });
    assert.equal(recorded.ok, true, recorded.code);
    assert.equal(recorded.mode, 'bound');
    assert.equal(recorded.appended, true);
    assert.match(path.basename(recorded.evidencePath), /-evidence\.md$/);
    assert.equal(
      fs.readFileSync(recorded.evidencePath, 'utf8'),
      `verdict: APPROVE\nreviewed_plan_sha256: ${prepared.assignment.reviewedSha256}\n`,
    );
    const report = fs.readFileSync(recorded.path, 'utf8');
    assert.match(report, /Mandatory Specialist External Review/);
    assert.match(report, /^- specialist_role: plan-reviewer$/m);
    assert.match(report, /^- capability: mandatory-review$/m);
    assert.match(report, /^- authority: mandatory-specialist-review$/m);
    const args = JSON.parse(fs.readFileSync(helper.argsFile, 'utf8'));
    assert.equal(args.includes('--id'), true);
    assert.equal(args[args.indexOf('--id') + 1], P4B_ITEM);

    const wrongItem = recordMandatoryEvidence({
      item: 'WI-20261203-999-other',
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
      helperPath: helper.file,
    });
    assert.equal(wrongItem.ok, false);
    assert.equal(wrongItem.code, 'ROUTING_CONFIRMATION_MISMATCH');
  } finally {
    f.cleanup();
  }
});

test('standalone /plan evidence writes under docs/plans and never touches .ecc-opl', () => {
  const f = fixture(MANDATORY_CONFIG);
  try {
    const prepared = prepareRun({
      ...mandatoryPlanOptions(f, { evidenceMode: 'standalone', item: undefined }),
      mode: 'mandatory',
      runId: 'P4B-STANDALONE-01',
      stateDir: f.stateDir,
    });
    assert.equal(prepared.available, true, prepared.code);
    const transport = fakeTransport(f, {
      read: mandatoryResultBody({
        assignmentId: 'P4B-REVIEW-01',
        reviewedSha256: prepared.assignment.reviewedSha256,
      }),
    });
    assert.equal(dispatchRun(f, prepared, transport).ok, true);
    const itemRoot = path.join(f.project, '.ecc-opl', 'work-items');
    const before = fs.existsSync(itemRoot) ? fs.readdirSync(itemRoot).sort() : [];
    const recorded = recordMandatoryEvidence({
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
    });
    assert.equal(recorded.ok, true, recorded.code);
    assert.equal(recorded.mode, 'standalone');
    assert.equal(recorded.appended, false);
    assert.ok(recorded.evidencePath.startsWith(path.join(fs.realpathSync(f.project), 'docs', 'plans')));
    const after = fs.existsSync(itemRoot) ? fs.readdirSync(itemRoot).sort() : [];
    assert.deepEqual(after, before);
  } finally {
    f.cleanup();
  }
});

test('standalone /code-review-quick mandatory mode is refused before dispatch', () => {
  const f = fixture(MANDATORY_CONFIG);
  try {
    const prepared = prepareRun({
      ...mandatoryPlanOptions(f, {
        command: 'code-review-quick',
        role: 'code-reviewer',
        evidenceMode: 'standalone',
        item: undefined,
      }),
      mode: 'mandatory',
      runId: 'P4B-STANDALONE-CODE-01',
      stateDir: f.stateDir,
    });
    assert.equal(prepared.available, false);
    assert.equal(prepared.code, 'ROUTING_STANDALONE_EVIDENCE_UNSUPPORTED');
    assert.equal(fs.existsSync(path.join(f.stateDir, 'P4B-STANDALONE-CODE-01.json')), false);
  } finally {
    f.cleanup();
  }
});

test('the code-review scope binds actual code bytes and refuses a changed file with an unchanged manifest', () => {
  const f = mandatoryFixture();
  try {
    fs.mkdirSync(path.join(f.project, 'src'), { recursive: true });
    fs.writeFileSync(path.join(f.project, 'src', 'a.js'), 'const a = 1;\n');
    const scope = buildReviewScope({
      repositoryRoot: f.project,
      base: 'HEAD',
      target: 'worktree',
      files: ['src/a.js'],
      output: 'evidence/scope.json',
    });
    assert.equal(scope.ok, true, scope.code);
    const prepared = prepareRun({
      ...mandatoryPlanOptions(f, {
        command: 'code-review-quick',
        role: 'code-reviewer',
        assignmentId: 'P4B-CODE-01',
        reviewScopePath: 'evidence/scope.json',
        artifactPath: undefined,
      }),
      mode: 'mandatory',
      runId: 'P4B-SCOPE-01',
      stateDir: f.stateDir,
    });
    assert.equal(prepared.available, true, prepared.code);
    assert.equal(prepared.assignment.reviewedSha256, scope.scopeSha256);
    assert.notEqual(scope.scopeSha256, scope.manifestSha256);
    assert.match(prepared.prompt, new RegExp(`^REVIEWED SNAPSHOT SHA-256: ${scope.scopeSha256}$`, 'm'));
    assert.match(prepared.prompt, new RegExp(`^ARTIFACT SHA-256: ${scope.manifestSha256}$`, 'm'));

    fs.writeFileSync(path.join(f.project, 'src', 'a.js'), 'const a = 2;\n');
    const transport = fakeTransport(f);
    const outcome = dispatchRun(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'RESULT_ARTIFACT_CHANGED');
    assert.equal(transport.state.promptCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('a code change during the peer run discards an otherwise verified mandatory result', () => {
  const f = mandatoryFixture();
  try {
    fs.mkdirSync(path.join(f.project, 'src'), { recursive: true });
    fs.writeFileSync(path.join(f.project, 'src', 'a.js'), 'const a = 1;\n');
    const scope = buildReviewScope({
      repositoryRoot: f.project,
      files: ['src/a.js'],
      output: 'evidence/scope.json',
    });
    const prepared = prepareRun({
      ...mandatoryPlanOptions(f, {
        command: 'code-review-quick',
        role: 'code-reviewer',
        assignmentId: 'P4B-CODE-02',
        reviewScopePath: 'evidence/scope.json',
        artifactPath: undefined,
      }),
      mode: 'mandatory',
      runId: 'P4B-SCOPE-02',
      stateDir: f.stateDir,
    });
    assert.equal(prepared.available, true, prepared.code);
    const transport = fakeTransport(f, {
      prompt: () => {
        fs.writeFileSync(path.join(f.project, 'src', 'a.js'), 'const a = 3;\n');
        return { status: 'ok' };
      },
      read: mandatoryResultBody({
        assignmentId: 'P4B-CODE-02',
        reviewedSha256: scope.scopeSha256,
      }),
    });
    const outcome = dispatchRun(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'RESULT_ARTIFACT_CHANGED');
    assert.equal(outcome.result, null);
    assert.equal(outcome.decisionEligible, false);
  } finally {
    f.cleanup();
  }
});

test('an absent specialist role resolves native instead of ROLE_UNKNOWN', () => {
  const f = fixture(null);
  try {
    const prepared = prepareRun({
      command: 'plan',
      mode: 'mandatory',
      role: 'plan-reviewer',
      currentRuntime: 'opencode',
      repositoryRoot: f.project,
      assignmentId: 'P4B-NATIVE-01',
      objective: 'Review the native plan',
      artifactPath: 'docs/plans/p4a-review.md',
      externalMandatory: true,
      evidenceMode: 'standalone',
      homeDir: f.home,
      projectRoot: f.project,
      runId: 'P4B-NATIVE-RUN',
      stateDir: f.stateDir,
    });
    assert.equal(prepared.available, false);
    assert.equal(prepared.code, 'ROUTING_MODE_NOT_EXTERNAL');
    assert.notEqual(prepared.code, 'ROLE_UNKNOWN');
  } finally {
    f.cleanup();
  }
});

test('the scope CLI refuses an output outside the repository', () => {
  const f = fixture(MANDATORY_CONFIG);
  try {
    assert.throws(
      () => buildReviewScope({
        repositoryRoot: f.project,
        files: ['docs/plans/p4a-review.md'],
        output: '../escape.json',
      }),
      error => error.code === 'ROUTING_REVIEW_SCOPE_INVALID',
    );
  } finally {
    f.cleanup();
  }
});

test('both command documents carry the P4b opt-in path and standalone diagnostic', () => {
  const plan = fs.readFileSync(path.join(REPO, '.opencode', 'commands', 'plan.md'), 'utf8');
  assert.match(plan, /2b\. Mandatory external review/);
  assert.match(plan, /--external-mandatory-review/);
  assert.match(plan, /REVIEWED SNAPSHOT SHA-256/);
  const review = fs.readFileSync(path.join(REPO, '.opencode', 'commands', 'code-review-quick.md'), 'utf8');
  assert.match(review, /Step 1b/);
  assert.match(review, /--external-mandatory-review/);
  assert.match(review, /ROUTING_STANDALONE_EVIDENCE_UNSUPPORTED/);
  assert.match(review, /do \*\*not\*\*/);
  assert.match(review, /dispatch the native `code-reviewer`/);
});

test('both command documents ask for the independence attestation at dispatch, not prepare', () => {
  for (const file of ['plan.md', 'code-review-quick.md']) {
    const text = fs.readFileSync(path.join(REPO, '.opencode', 'commands', file), 'utf8');
    assert.equal((text.match(/--independence-attested/g) || []).length, 1, `${file} must carry one attestation flag`);
    assert.match(
      text,
      /dispatch --run-id "<run-id>" --confirm "<bindingSha256>"\s*\n\s*--repository "\$PWD" --independence-attested/,
      `${file} dispatch must carry the attestation flag`,
    );
    const prepareBlock = text.match(/prepare --command[\s\S]*?--json`\./);
    assert.ok(prepareBlock, `${file} prepare block must exist`);
    assert.doesNotMatch(prepareBlock[0], /--independence-attested/, `${file} prepare must not claim the attestation`);
  }
});

test('a mandatory code-review result must echo the scope digest, not the manifest digest', () => {
  const f = mandatoryFixture();
  try {
    fs.mkdirSync(path.join(f.project, 'src'), { recursive: true });
    fs.writeFileSync(path.join(f.project, 'src', 'a.js'), 'const a = 1;\n');
    const scope = buildReviewScope({
      repositoryRoot: f.project,
      files: ['src/a.js'],
      output: 'evidence/scope.json',
    });
    const good = prepareRun({
      ...mandatoryPlanOptions(f, {
        command: 'code-review-quick',
        role: 'code-reviewer',
        assignmentId: 'P4B-CODE-03',
        reviewScopePath: 'evidence/scope.json',
        artifactPath: undefined,
      }),
      mode: 'mandatory',
      runId: 'P4B-SCOPE-03',
      stateDir: f.stateDir,
    });
    assert.equal(good.available, true, good.code);
    const goodOutcome = dispatchRun(f, good, fakeTransport(f, {
      read: mandatoryResultBody({ assignmentId: 'P4B-CODE-03', reviewedSha256: scope.scopeSha256 }),
    }));
    assert.equal(goodOutcome.ok, true, goodOutcome.code);
    assert.equal(goodOutcome.decisionEligible, true);
    assert.equal(goodOutcome.result.reviewedSha256, scope.scopeSha256);

    const bad = prepareRun({
      ...mandatoryPlanOptions(f, {
        command: 'code-review-quick',
        role: 'code-reviewer',
        assignmentId: 'P4B-CODE-04',
        reviewScopePath: 'evidence/scope.json',
        artifactPath: undefined,
      }),
      mode: 'mandatory',
      runId: 'P4B-SCOPE-04',
      stateDir: f.stateDir,
    });
    assert.equal(bad.available, true, bad.code);
    const badOutcome = dispatchRun(f, bad, fakeTransport(f, {
      read: mandatoryResultBody({ assignmentId: 'P4B-CODE-04', reviewedSha256: scope.manifestSha256 }),
    }));
    assert.equal(badOutcome.ok, false);
    assert.equal(badOutcome.code, 'RESULT_DIGEST_MISMATCH');
  } finally {
    f.cleanup();
  }
});

test('a verified mandatory result cannot be recorded as advisory evidence', () => {
  const f = mandatoryFixture();
  try {
    const prepared = mandatoryPrepare(f, { runId: 'P4B-ADVISORY-RECORD-01' });
    const transport = fakeTransport(f, {
      read: mandatoryResultBody({
        assignmentId: 'P4B-REVIEW-01',
        reviewedSha256: prepared.assignment.reviewedSha256,
      }),
    });
    assert.equal(dispatchRun(f, prepared, transport).ok, true);
    const recorded = recordAdvisoryEvidence({
      item: P4B_ITEM,
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
      helperPath: fakeHelper(f).file,
    });
    assert.equal(recorded.ok, false);
    assert.equal(recorded.code, 'RESULT_AUTHORITY_MISMATCH');
  } finally {
    f.cleanup();
  }
});

test('mandatory evidence refuses a result whose digest was altered in the result ledger', () => {
  const f = mandatoryFixture();
  try {
    const prepared = mandatoryPrepare(f, { runId: 'P4B-FORGED-RESULT-01' });
    const transport = fakeTransport(f, {
      read: mandatoryResultBody({
        assignmentId: 'P4B-REVIEW-01',
        reviewedSha256: prepared.assignment.reviewedSha256,
      }),
    });
    assert.equal(dispatchRun(f, prepared, transport).ok, true);
    const resultPath = path.join(f.stateDir, 'P4B-FORGED-RESULT-01.result.json');
    const payload = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
    payload.outcome.result.reviewedSha256 = 'b'.repeat(64);
    payload.outcome.result.verdict = 'REQUEST_CHANGES';
    fs.writeFileSync(resultPath, JSON.stringify(payload));
    const recorded = recordMandatoryEvidence({
      item: P4B_ITEM,
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
      helperPath: fakeHelper(f).file,
    });
    assert.equal(recorded.ok, false);
    assert.equal(recorded.code, 'RESULT_AUTHORITY_MISMATCH');
  } finally {
    f.cleanup();
  }
});

test('mandatory review refuses to prepare without an artifact to review', () => {
  const f = mandatoryFixture();
  try {
    const prepared = prepareRun({
      ...mandatoryPlanOptions(f, { artifactPath: undefined }),
      mode: 'mandatory',
      runId: 'P4B-NO-ARTIFACT-01',
      stateDir: f.stateDir,
    });
    assert.equal(prepared.available, false);
    assert.equal(prepared.code, 'ROUTING_ARTIFACT_UNAVAILABLE');
    assert.equal(fs.existsSync(path.join(f.stateDir, 'P4B-NO-ARTIFACT-01.json')), false);
  } finally {
    f.cleanup();
  }
});

test('a scope file removed before dispatch is a changed snapshot, not an invalid scope', () => {
  const f = mandatoryFixture();
  try {
    fs.mkdirSync(path.join(f.project, 'src'), { recursive: true });
    fs.writeFileSync(path.join(f.project, 'src', 'a.js'), 'const a = 1;\n');
    fs.writeFileSync(path.join(f.project, 'src', 'b.js'), 'const b = 1;\n');
    buildReviewScope({
      repositoryRoot: f.project,
      files: ['src/a.js', 'src/b.js'],
      output: 'evidence/scope.json',
    });
    const prepared = prepareRun({
      ...mandatoryPlanOptions(f, {
        command: 'code-review-quick',
        role: 'code-reviewer',
        assignmentId: 'P4B-CODE-05',
        reviewScopePath: 'evidence/scope.json',
        artifactPath: undefined,
      }),
      mode: 'mandatory',
      runId: 'P4B-SCOPE-05',
      stateDir: f.stateDir,
    });
    assert.equal(prepared.available, true, prepared.code);
    fs.unlinkSync(path.join(f.project, 'src', 'b.js'));
    const transport = fakeTransport(f);
    const outcome = dispatchRun(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'RESULT_ARTIFACT_CHANGED');
    assert.equal(outcome.decisionEligible, false);
    assert.equal(transport.state.promptCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('mandatory evidence refuses a result whose reviewed digest is n/a', () => {
  const f = mandatoryFixture();
  try {
    const prepared = mandatoryPrepare(f, { runId: 'P4B-NA-DIGEST-01' });
    const transport = fakeTransport(f, {
      read: mandatoryResultBody({
        assignmentId: 'P4B-REVIEW-01',
        reviewedSha256: prepared.assignment.reviewedSha256,
      }),
    });
    assert.equal(dispatchRun(f, prepared, transport).ok, true);
    const resultPath = path.join(f.stateDir, 'P4B-NA-DIGEST-01.result.json');
    const payload = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
    payload.outcome.reviewedSha256 = 'n/a';
    payload.outcome.result.reviewedSha256 = 'n/a';
    payload.assignment.reviewedSha256 = 'n/a';
    fs.writeFileSync(resultPath, JSON.stringify(payload));
    const recorded = recordMandatoryEvidence({
      item: P4B_ITEM,
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
      helperPath: fakeHelper(f).file,
    });
    assert.equal(recorded.ok, false);
    assert.equal(recorded.code, 'RESULT_AUTHORITY_MISMATCH');
  } finally {
    f.cleanup();
  }
});

test('a result that cannot be recorded is a non-mandatory failure surface', () => {
  const f = mandatoryFixture();
  try {
    const prepared = mandatoryPrepare(f, { runId: 'P4B-UNRECORDED-01' });
    fs.mkdirSync(path.join(f.stateDir, 'P4B-UNRECORDED-01.result.json'));
    const transport = fakeTransport(f, {
      read: mandatoryResultBody({
        assignmentId: 'P4B-REVIEW-01',
        reviewedSha256: prepared.assignment.reviewedSha256,
      }),
    });
    const outcome = dispatchRun(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'ROUTING_RESULT_UNRECORDED');
    assert.equal(outcome.result, null);
    assert.equal(outcome.advisory, true);
    assert.equal(outcome.authority, 'advisory-evidence-only');
    assert.equal(outcome.mandatory, false);
    assert.equal(outcome.decisionEligible, false);
    assert.equal(outcome.incomplete, true);
  } finally {
    f.cleanup();
  }
});

test('a scope path that traverses an intermediate symlink is refused', () => {
  const f = mandatoryFixture();
  try {
    fs.symlinkSync(path.join(f.project, 'docs', 'plans'), path.join(f.project, 'plan-alias'));
    assert.throws(
      () => buildReviewScope({
        repositoryRoot: f.project,
        files: ['plan-alias/p4a-review.md'],
        output: 'evidence/scope-alias.json',
      }),
      error => error.code === 'ROUTING_REVIEW_SCOPE_INVALID',
    );
    assert.equal(fs.existsSync(path.join(f.project, 'evidence', 'scope-alias.json')), false);
  } finally {
    f.cleanup();
  }
});
