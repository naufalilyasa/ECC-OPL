'use strict';

// P5 transport-repair regressions: rendered-answer reconciliation, AGY
// indentation, reused-worker scrollback, freshness, installed helper resolution
// and bound evidence recording. No live Herdr dispatch, provider access or real
// workflow-state mutation is used here.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const routing = require('../../scripts/agent-routing');
const bridge = require('../../scripts/agent-routing/workflow-bridge');
const { extractSessionResult } = require('../../scripts/agent-routing/herdr');

const {
  verifyAssignmentResult,
  RoutingError,
} = routing;
const {
  prepareRun,
  dispatchConfirmedAssignment,
  recordMandatoryEvidence,
  resolveWorkItemHelper,
} = bridge;

const DIGEST_ARTIFACT = '# P5 repair fixture artifact\n\nStable review bytes.\n';
const DIGEST = crypto.createHash('sha256').update(DIGEST_ARTIFACT).digest('hex');
const ITEM = 'WI-20261203-999-p5-repair';
const HERDR_CONFIG = `{
  "version": 1,
  "roles": {
    "advisory-review": { "runtime": "antigravity-cli", "delegation": "herdr" },
    "plan-reviewer": { "runtime": "antigravity-cli", "delegation": "herdr" },
    "code-reviewer": { "runtime": "antigravity-cli", "delegation": "herdr" }
  }
}`;

const OPENCODE_PEER_CONFIG = `{
  "version": 1,
  "roles": {
    "advisory-review": { "runtime": "opencode", "delegation": "herdr" },
    "plan-reviewer": { "runtime": "opencode", "delegation": "herdr" },
    "code-reviewer": { "runtime": "opencode", "delegation": "herdr" }
  }
}`;

function fixture(config = HERDR_CONFIG) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-p5-repair-'));
  const home = path.join(base, 'home');
  const project = path.join(base, 'project');
  const stateDir = path.join(base, 'state');
  fs.mkdirSync(path.join(home, '.config', 'ecc-opl'), { recursive: true });
  fs.mkdirSync(path.join(project, '.ecc-opl'), { recursive: true });
  fs.writeFileSync(path.join(project, '.ecc-opl', 'config.jsonc'), config);
  fs.mkdirSync(path.join(project, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(project, 'docs', 'plans', 'fixture.md'), DIGEST_ARTIFACT);
  fs.mkdirSync(path.join(project, '.ecc-opl', 'work-items', ITEM, 'review'), { recursive: true });
  fs.writeFileSync(
    path.join(project, '.ecc-opl', 'work-items', ITEM, 'manifest.json'),
    JSON.stringify({ id: ITEM, status: 'active' }),
  );
  return {
    base,
    home,
    project,
    stateDir,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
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

function opencodeAgent(f, overrides = {}) {
  return agent(f, {
    agent: 'opencode',
    agent_session: { agent: 'opencode', kind: 'id', source: 'herdr:opencode', value: 'ses_test' },
    ...overrides,
  });
}

function sessionExport(f, messages, sessionId = 'ses_test') {
  return {
    info: { id: sessionId, location: { directory: fs.realpathSync(f.project) } },
    messages,
  };
}

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function initGitRepo(dir) {
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 'p6@example.invalid']);
  git(dir, ['config', 'user.name', 'P6 Fixture']);
  fs.writeFileSync(path.join(dir, 'tracked.txt'), 'fixture\n');
  git(dir, ['add', 'tracked.txt']);
  git(dir, ['commit', '-q', '-m', 'fixture']);
}

function resultBody(overrides = {}) {
  return [
    `ASSIGNMENT: ${overrides.assignmentId || 'P5-REPAIR-ADV-01'}`,
    ...(overrides.mandatory ? ['AUTHORITY: MANDATORY_SPECIALIST_REVIEW'] : []),
    `VERDICT: ${overrides.verdict || 'APPROVE'}`,
    `REVIEWED_SHA256: ${overrides.reviewedSha256 || DIGEST}`,
    `BLOCKERS_OPEN: ${overrides.blockersOpen === undefined ? 0 : overrides.blockersOpen}`,
    `FINDINGS: ${overrides.findings || 'none'}`,
    'RESULT: COMPLETE',
  ].join('\n');
}

function planOptions(f, overrides = {}) {
  return {
    command: 'plan',
    role: 'advisory-review',
    currentRuntime: 'opencode',
    repositoryRoot: f.project,
    assignmentId: 'P5-REPAIR-ADV-01',
    objective: 'Review the P5 repair fixture artifact',
    artifactPath: 'docs/plans/fixture.md',
    homeDir: f.home,
    projectRoot: f.project,
    ...overrides,
  };
}

function mandatoryOptions(f, overrides = {}) {
  return planOptions(f, {
    role: 'plan-reviewer',
    externalMandatory: true,
    evidenceMode: 'bound',
    item: ITEM,
    assignmentId: 'P5-REPAIR-MAN-01',
    ...overrides,
  });
}

function preparedRun(f, overrides = {}, mode = 'advisory') {
  const options = mode === 'mandatory' ? mandatoryOptions(f, overrides) : planOptions(f, overrides);
  return prepareRun({
    ...options,
    mode,
    runId: overrides.runId || (mode === 'mandatory' ? 'P5-REPAIR-MAN-RUN' : 'P5-REPAIR-ADV-RUN'),
    stateDir: f.stateDir,
  });
}

function fakeTransport(f, options = {}) {
  const state = { getCalls: 0, waitCalls: 0, readCalls: 0, readSessionCalls: 0, promptCalls: 0, prompts: [] };
  return {
    state,
    listAgents: () => {
      if (typeof options.listAgents === 'function') return options.listAgents();
      return options.listAgents || [agent(f)];
    },
    getAgent(target) {
      state.getCalls += 1;
      const value = typeof options.get === 'function'
        ? options.get(target, state.getCalls)
        : options.get || agent(f);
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
      return value === undefined ? resultBody({ reviewedSha256: DIGEST }) : value;
    },
    readSession(sessionId, readOptions = {}) {
      state.readSessionCalls += 1;
      const value = typeof options.readSession === 'function'
        ? options.readSession(sessionId, state.readSessionCalls, readOptions)
        : options.readSession;
      if (value === undefined) {
        throw new RoutingError('OPENCODE_SESSION_EXPORT_UNAVAILABLE', 'no session export fixture');
      }
      return value;
    },
    prompt(target, text) {
      state.promptCalls += 1;
      state.prompts.push({ target, text });
      const value = typeof options.prompt === 'function' ? options.prompt(target, text, state.promptCalls) : options.prompt;
      return value || { status: 'ok' };
    },
  };
}

function clock() {
  let now = 0;
  return {
    now: () => now,
    sleep: milliseconds => { now += milliseconds; },
  };
}

function dispatch(f, prepared, transport, overrides = {}) {
  const time = clock();
  const repositoryRoot = fs.realpathSync(f.project);
  return dispatchConfirmedAssignment({
    runId: prepared.runId,
    bindingSha256: prepared.bindingSha256,
    stateDir: f.stateDir,
    repositoryRoot: f.project,
    homeDir: f.home,
    env: { HERDR_ENV: '1', HERDR_PANE_ID: 'w1:pA', OPENCODE_SESSION_ID: 'ses_p5_owner' },
    callerPaneRun: () => ({
      status: 0,
      stderr: '',
      stdout: JSON.stringify({ result: { agents: [{ pane_id: 'w1:pA', cwd: repositoryRoot, agent_session: { value: 'ses_p5_owner' } }] } }),
    }),
    transport: transport || fakeTransport(f),
    sleep: time.sleep,
    now: time.now,
    ...overrides,
  });
}

function readFixture(name) {
  return fs.readFileSync(path.join(REPO, 'tests', 'fixtures', 'agent-routing', name), 'utf8');
}

// ---------------------------------------------------------------------------
// M1 rendering reconciliation
// ---------------------------------------------------------------------------

test('a settled status is not a completed review: the answer is re-read until it renders', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const complete = resultBody({ reviewedSha256: DIGEST });
    const transport = fakeTransport(f, {
      read: (target, call) => (call === 1 ? 'ASSIGNMENT: P5-REPAIR-ADV-01\nVERDICT: APPROVE\n' : complete),
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.promptCalls, 1);
    assert.equal(transport.state.promptCalls, 1);
    assert.equal(transport.state.readCalls, 2, 'the first partial render must not be accepted');
    assert.ok(outcome.reconciliation.readCalls >= 2);
    assert.equal(outcome.result.verdict, 'APPROVE');
  } finally {
    f.cleanup();
  }
});

test('a partial result followed by a completed result is reconciled without a second prompt', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const complete = resultBody({ reviewedSha256: DIGEST });
    const partial = complete.replace('\nRESULT: COMPLETE', '');
    const transport = fakeTransport(f, {
      read: (target, call) => (call === 1 ? partial : complete),
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, outcome.code);
    assert.equal(outcome.promptCalls, 1);
    assert.equal(transport.state.promptCalls, 1);
    assert.equal(transport.state.readCalls, 2);
  } finally {
    f.cleanup();
  }
});

test('a wrapped REVIEWED_SHA256 value is retried instead of treated as final', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const complete = resultBody({ reviewedSha256: DIGEST });
    const partial = complete.replace(`REVIEWED_SHA256: ${DIGEST}`, 'REVIEWED_SHA256:');
    const transport = fakeTransport(f, {
      read: (target, call) => (call === 1 ? partial : complete),
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.promptCalls, 1);
    assert.equal(transport.state.promptCalls, 1);
    assert.equal(transport.state.readCalls, 2);
  } finally {
    f.cleanup();
  }
});

test('a completed > marker block appearing in a later viewport read is accepted', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const block = [
      '> ASSIGNMENT: P5-REPAIR-ADV-01',
      '> VERDICT: APPROVE',
      `> REVIEWED_SHA256: ${DIGEST}`,
      '> BLOCKERS_OPEN: 0',
      '> FINDINGS: none',
      '> RESULT: COMPLETE',
    ].join('\n');
    const transport = fakeTransport(f, {
      read: (target, call) => (call === 1 ? 'tail prose without a structured block' : block),
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.result.verdict, 'APPROVE');
    assert.equal(transport.state.readCalls, 2);
  } finally {
    f.cleanup();
  }
});

test('an unchanged transcript is abandoned inside the single reconciliation budget', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const transport = fakeTransport(f, { read: 'I think this looks fine. Ship it.' });
    const outcome = dispatch(f, prepared, transport, {
      reconciliationTimeoutMs: 5000,
      readIntervalMs: 10,
      maxUnchangedReads: 3,
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'RESULT_UNSTRUCTURED');
    assert.equal(outcome.incomplete, true);
    assert.equal(transport.state.promptCalls, 1);
    assert.ok(transport.state.readCalls <= 5, 'no busy polling after the transcript stops changing');
  } finally {
    f.cleanup();
  }
});

test('a session replacement during reconciliation is never accepted as evidence', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const transport = fakeTransport(f, {
      read: 'ASSIGNMENT: P5-REPAIR-ADV-01\nVERDICT: APPROVE\n',
      get: (target, call) => agent(f, call >= 3
        ? { agent_session: { agent: 'agy', kind: 'id', source: 'herdr:antigravity_cli', value: 'session-b' } }
        : {}),
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'HERDR_PEER_SESSION_CHANGED');
    assert.equal(outcome.incomplete, true);
    assert.equal(outcome.result, null);
    assert.equal(transport.state.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a peer that becomes blocked during reconciliation stops without a result', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const transport = fakeTransport(f, {
      read: 'ASSIGNMENT: P5-REPAIR-ADV-01\nVERDICT: APPROVE\n',
      get: (target, call) => agent(f, call >= 3 ? { agent_status: 'blocked' } : {}),
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'HERDR_BLOCKED');
    assert.equal(outcome.result, null);
    assert.equal(transport.state.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a timeout reconciles once and never re-submits the consumed assignment', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const transport = fakeTransport(f, {
      prompt: { status: 'timeout' },
      get: (target, call) => agent(f, call === 1 ? { agent_status: 'idle' } : { agent_status: 'working' }),
      wait: { status: 'working' },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'HERDR_TIMEOUT');
    assert.equal(outcome.incomplete, true);
    assert.equal(transport.state.promptCalls, 1);
    assert.equal(transport.state.readCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('an artifact changed while the peer runs discards the verified result', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const transport = fakeTransport(f, {
      prompt: () => {
        fs.writeFileSync(path.join(f.project, 'docs', 'plans', 'fixture.md'), 'mutated after submission\n');
        return { status: 'ok' };
      },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'RESULT_ARTIFACT_CHANGED');
    assert.equal(outcome.result, null);
    assert.equal(outcome.decisionEligible, false);
  } finally {
    f.cleanup();
  }
});

test('a verified first read is not accepted when the peer state drifted', () => {
  const cases = [
    ['cwd', () => ({ cwd: '/tmp/drifted-repository' }), 'HERDR_PEER_IDENTITY_MISMATCH'],
    ['blocked', () => ({ agent_status: 'blocked' }), 'HERDR_BLOCKED'],
    ['interactive readiness', () => ({ interactive_ready: false }), 'HERDR_PEER_NOT_READY'],
    ['pane identity', () => ({ agent: 'opencode' }), 'HERDR_PEER_IDENTITY_MISMATCH'],
  ];
  for (const [label, drift, code] of cases) {
    const f = fixture();
    try {
      const prepared = preparedRun(f);
      const transport = fakeTransport(f, {
        get: (target, call) => agent(f, call >= 4 ? drift() : {}),
      });
      const outcome = dispatch(f, prepared, transport);
      assert.equal(outcome.ok, false, label);
      assert.equal(outcome.code, code, `${label}: ${outcome.code}`);
      assert.equal(outcome.result, null, label);
      assert.equal(outcome.decisionEligible, false, label);
      assert.equal(transport.state.promptCalls, 1, label);
    } finally {
      f.cleanup();
    }
  }
});

test('a model change at final acceptance is refused for an explicit model preference', () => {
  const config = `{
    "version": 1,
    "roles": {
      "advisory-review": { "runtime": "antigravity-cli", "delegation": "herdr", "model": "agy-model-a" }
    }
  }`;
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.project, '.ecc-opl', 'config.jsonc'), config);
    const prepared = preparedRun(f, {
      runtimeCatalog: { 'antigravity-cli': { models: ['agy-model-a', 'agy-model-b'], variants: [], roles: ['advisory-review'] } },
    });
    assert.equal(prepared.available, true, prepared.code);
    assert.equal(prepared.decision.requiresPeerModelVerification, true);
    const transport = fakeTransport(f, {
      get: (target, call) => agent(f, call >= 4
        ? { model: 'agy-model-b' }
        : { model: 'agy-model-a' }),
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'ROUTING_MODEL_MISMATCH');
    assert.equal(outcome.result, null);
    assert.equal(transport.state.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a working peer is waited within the budget before the answer is read', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const transport = fakeTransport(f, {
      get: (target, call) => agent(f, call === 3 ? { agent_status: 'working' } : { agent_status: 'idle' }),
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, outcome.code);
    assert.equal(outcome.result.verdict, 'APPROVE');
    assert.equal(transport.state.promptCalls, 1);
    assert.ok(transport.state.waitCalls >= 1);
  } finally {
    f.cleanup();
  }
});

// ---------------------------------------------------------------------------
// OpenCode session-export retrieval
// ---------------------------------------------------------------------------

test('the OpenCode session export retrieves a block outside the 18-row viewport', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    assert.equal(prepared.available, true, `${prepared.code}: ${prepared.message}`);
    const peer = opencodeAgent(f);
    const before = [
      { id: 'm1', type: 'user', text: 'ASSIGNMENT: P5-REPAIR-OLD-01\nREPOSITORY: old' },
      { id: 'm2', type: 'assistant', content: [{ type: 'text', text: resultBody({ assignmentId: 'P5-REPAIR-OLD-01' }) }] },
      { id: 'm3', type: 'idle' },
    ];
    const after = [
      ...before,
      { id: 'm4', type: 'user', text: prepared.prompt },
      {
        id: 'm5',
        type: 'assistant',
        content: [
          { type: 'reasoning', text: 'thinking only' },
          { type: 'tool', text: resultBody({ reviewedSha256: DIGEST }) },
          { type: 'text', text: resultBody({ reviewedSha256: DIGEST }) },
        ],
      },
      { id: 'm6', type: 'idle' },
    ];
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? sessionExport(f, before) : sessionExport(f, after)),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.resultSource, 'opencode-session-export');
    assert.equal(outcome.sessionExport.userMessageId, 'm4');
    assert.equal(outcome.sessionExport.boundaryId, 'm3');
    assert.deepEqual(outcome.sessionExport.assistantMessageIds, ['m5']);
    assert.equal(outcome.result.assignmentId, 'P5-REPAIR-ADV-01');
    assert.equal(transport.state.readCalls, 0);
    assert.equal(transport.state.promptCalls, 1);
    assert.equal(outcome.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a replaced OpenCode session export is refused after one submission', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = [{ id: 'm1', type: 'idle' }];
    const after = [
      { id: 'm1', type: 'idle' },
      { id: 'm2', type: 'user', text: prepared.prompt },
      { id: 'm3', type: 'assistant', content: [{ type: 'text', text: resultBody({ reviewedSha256: DIGEST }) }] },
    ];
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1
        ? sessionExport(f, before)
        : sessionExport(f, after, 'ses_other')),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'OPENCODE_SESSION_IDENTITY_MISMATCH');
    assert.equal(outcome.incomplete, true);
    assert.equal(outcome.result, null);
    assert.equal(outcome.promptCalls, 1);
    assert.equal(transport.state.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a wrong-directory OpenCode export is refused', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = [{ id: 'm1', type: 'idle' }];
    const after = [
      { id: 'm1', type: 'idle' },
      { id: 'm2', type: 'user', text: prepared.prompt },
      { id: 'm3', type: 'assistant', content: [{ type: 'text', text: resultBody({ reviewedSha256: DIGEST }) }] },
    ];
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1
        ? sessionExport(f, before)
        : { info: { id: 'ses_test', location: { directory: '/tmp/other-repository' } }, messages: after }),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'OPENCODE_SESSION_DIRECTORY_MISMATCH');
    assert.equal(outcome.incomplete, true);
    assert.equal(outcome.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a missing pre-submission session boundary is refused', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = [{ id: 'm1', type: 'idle' }];
    const after = [
      { id: 'm2', type: 'user', text: prepared.prompt },
      { id: 'm3', type: 'assistant', content: [{ type: 'text', text: resultBody({ reviewedSha256: DIGEST }) }] },
    ];
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? sessionExport(f, before) : sessionExport(f, after)),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'OPENCODE_SESSION_BOUNDARY_MISSING');
    assert.equal(outcome.incomplete, true);
    assert.equal(outcome.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a wrapped digest and long findings are accepted from the session export', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const block = [
      '  ASSIGNMENT: P5-REPAIR-ADV-01',
      '  VERDICT: APPROVE',
      '  REVIEWED_SHA256:',
      `  ${DIGEST}`,
      '  BLOCKERS_OPEN: 0',
      '  FINDINGS:',
      '  - [HIGH] scripts/a.js:10 — first',
      '  - [LOW] scripts/b.js:20 — second',
      '  RESULT: COMPLETE',
    ].join('\n');
    const before = [{ id: 'm1', type: 'idle' }];
    const after = [
      { id: 'm1', type: 'idle' },
      { id: 'm2', type: 'user', text: prepared.prompt },
      { id: 'm3', type: 'assistant', content: [{ type: 'text', text: block }] },
    ];
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? sessionExport(f, before) : sessionExport(f, after)),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.result.reviewedSha256, DIGEST);
    assert.match(outcome.result.findings, /scripts\/a\.js:10/);
    assert.equal(transport.state.readCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('a static session export without completion times out without a second prompt', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = [{ id: 'm1', type: 'idle' }];
    const after = [
      { id: 'm1', type: 'idle' },
      { id: 'm2', type: 'user', text: prepared.prompt },
      { id: 'm3', type: 'assistant', content: [{ type: 'text', text: 'ASSIGNMENT: P5-REPAIR-ADV-01\nVERDICT: APPROVE\n' }] },
    ];
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? sessionExport(f, before) : sessionExport(f, after)),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport, {
      reconciliationTimeoutMs: 5000,
      readIntervalMs: 10,
      maxUnchangedReads: 3,
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'RESULT_INCOMPLETE');
    assert.equal(outcome.incomplete, true);
    assert.equal(outcome.promptCalls, 1);
    assert.equal(transport.state.promptCalls, 1);
    assert.ok(transport.state.readSessionCalls >= 2);
    assert.equal(transport.state.readCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('an AGY peer keeps the terminal retrieval path', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const transport = fakeTransport(f, {
      readSession: () => { throw new Error('must not export an AGY session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.resultSource, 'pane');
    assert.equal(transport.state.readSessionCalls, 0);
    assert.ok(transport.state.readCalls >= 1);
  } finally {
    f.cleanup();
  }
});

test('a genuinely empty session accepts the current prompt after leading status messages', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = sessionExport(f, []);
    const after = sessionExport(f, [
      { id: 'm1', type: 'idle' },
      { id: 'm2', type: 'user', text: prepared.prompt },
      { id: 'm3', type: 'assistant', content: [{ type: 'text', text: resultBody({ reviewedSha256: DIGEST }) }] },
    ]);
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? before : after),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.sessionExport.boundaryId, null);
    assert.equal(outcome.sessionExport.userMessageId, 'm2');
    assert.deepEqual(outcome.sessionExport.assistantMessageIds, ['m3']);
  } finally {
    f.cleanup();
  }
});

test('an export without a message list falls back to the pane exactly once', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: () => ({ info: { id: 'ses_test', location: { directory: fs.realpathSync(f.project) } } }),
      read: () => resultBody({ reviewedSha256: DIGEST }),
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.resultSource, 'pane');
    assert.equal(outcome.sessionExport.available, false);
    assert.equal(outcome.sessionExport.code, 'OPENCODE_SESSION_EXPORT_INVALID');
    assert.equal(transport.state.promptCalls, 1);
    assert.equal(transport.state.readSessionCalls, 1);
    assert.ok(transport.state.readCalls >= 1);
  } finally {
    f.cleanup();
  }
});

test('a pre-submission message without a usable id falls back to the pane', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: () => sessionExport(f, [{ id: 'm1' }, { type: 'idle' }]),
      read: () => resultBody({ reviewedSha256: DIGEST }),
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.resultSource, 'pane');
    assert.equal(outcome.sessionExport.available, false);
    assert.equal(outcome.sessionExport.code, 'OPENCODE_SESSION_EXPORT_INVALID');
    assert.equal(transport.state.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('an unavailable export falls back to the pane without a second prompt', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: () => { throw new RoutingError('OPENCODE_SESSION_EXPORT_UNAVAILABLE', 'service unavailable'); },
      read: () => resultBody({ reviewedSha256: DIGEST }),
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.resultSource, 'pane');
    assert.equal(outcome.sessionExport.available, false);
    assert.equal(outcome.sessionExport.code, 'OPENCODE_SESSION_EXPORT_UNAVAILABLE');
    assert.equal(transport.state.promptCalls, 1);
    assert.ok(transport.state.readCalls >= 1);
  } finally {
    f.cleanup();
  }
});

test('a same-assignment block above the boundary is not the result', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const stale = resultBody({ verdict: 'APPROVE', reviewedSha256: DIGEST });
    const current = resultBody({ verdict: 'REQUEST_CHANGES', reviewedSha256: DIGEST, blockersOpen: 1, findings: '- [LOW] scripts/x.js:1 — nit' });
    const before = [
      { id: 'm1', type: 'user', text: 'ASSIGNMENT: P5-REPAIR-ADV-01\nREPOSITORY: old' },
      { id: 'm2', type: 'assistant', content: [{ type: 'text', text: stale }] },
      { id: 'm3', type: 'idle' },
    ];
    const after = [
      ...before,
      { id: 'm4', type: 'user', text: prepared.prompt },
      { id: 'm5', type: 'assistant', content: [{ type: 'text', text: current }] },
    ];
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? sessionExport(f, before) : sessionExport(f, after)),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.result.verdict, 'REQUEST_CHANGES');
    assert.deepEqual(outcome.sessionExport.assistantMessageIds, ['m5']);
  } finally {
    f.cleanup();
  }
});

test('the session export uses an argument array and the real user home', () => {
  const calls = [];
  const transport = routing.createHerdrTransport({
    env: { OPENCODE_HOME: '/tmp/oc-home' },
    opencodeRun: (args, options) => {
      calls.push({ args, options });
      return {
        status: 0,
        stdout: JSON.stringify({ info: { id: 'ses_x', location: { directory: '/repo' } }, messages: [] }),
      };
    },
  });
  const exported = transport.readSession('ses_x', { repositoryRoot: '/repo' });
  assert.equal(exported.info.id, 'ses_x');
  assert.deepEqual(calls[0].args, ['session', 'export', 'ses_x']);
  assert.equal(calls[0].options.cwd, '/repo');
  assert.equal(calls[0].options.shell, false);
  assert.equal(calls[0].options.timeout, 15000);
  assert.equal(calls[0].options.maxBuffer, 64 * 1024 * 1024);
  assert.equal(calls[0].options.env.HOME, '/tmp/oc-home');
  assert.equal(calls[0].options.env.XDG_STATE_HOME, '/tmp/oc-home/.local/state');
});

test('the session export fails closed on a bad status, invalid JSON, or a missing argument', () => {
  const failed = routing.createHerdrTransport({
    env: { OPENCODE_HOME: '/tmp/oc-home' },
    opencodeRun: () => ({ status: 3, stdout: '', stderr: 'nope' }),
  });
  assert.throws(
    () => failed.readSession('ses_x', { repositoryRoot: '/repo' }),
    error => error.code === 'OPENCODE_SESSION_EXPORT_FAILED',
  );
  const invalid = routing.createHerdrTransport({
    env: { OPENCODE_HOME: '/tmp/oc-home' },
    opencodeRun: () => ({ status: 0, stdout: 'not json' }),
  });
  assert.throws(
    () => invalid.readSession('ses_x', { repositoryRoot: '/repo' }),
    error => error.code === 'OPENCODE_SESSION_EXPORT_INVALID',
  );
  const seam = routing.createHerdrTransport({ env: { OPENCODE_HOME: '/tmp/oc-home' } });
  assert.throws(
    () => seam.readSession('', { repositoryRoot: '/repo' }),
    error => error.code === 'OPENCODE_SESSION_ID_MISSING',
  );
  assert.throws(
    () => seam.readSession('ses_x', {}),
    error => error.code === 'OPENCODE_SESSION_REPOSITORY_MISSING',
  );
});

// P6 D5-1/D5-3/D5-4 hardening

test('an empty snapshot cannot accept a historical same-assignment prompt/answer', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = sessionExport(f, []);
    const after = sessionExport(f, [
      { id: 'm1', type: 'user', text: 'ASSIGNMENT: P5-REPAIR-ADV-01\nREPOSITORY: old' },
      { id: 'm2', type: 'assistant', content: [{ type: 'text', text: resultBody({ reviewedSha256: DIGEST }) }] },
    ]);
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? before : after),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'OPENCODE_SESSION_BOUNDARY_MISSING');
    assert.equal(outcome.incomplete, true);
    assert.equal(outcome.promptCalls, 1);
    assert.equal(transport.state.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a prompt id already present before submission is refused as stale', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = sessionExport(f, [{ id: 'm1', type: 'idle' }]);
    const after = sessionExport(f, [
      { id: 'm1', type: 'user', text: prepared.prompt },
      { id: 'm2', type: 'assistant', content: [{ type: 'text', text: resultBody({ reviewedSha256: DIGEST }) }] },
    ]);
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? before : after),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'OPENCODE_SESSION_BOUNDARY_MISSING');
    assert.equal(outcome.details.stale, true);
    assert.equal(outcome.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a contributing assistant message with a whitespace-only id is refused', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = sessionExport(f, [{ id: 'm1', type: 'idle' }]);
    const after = sessionExport(f, [
      { id: 'm1', type: 'idle' },
      { id: 'm2', type: 'user', text: prepared.prompt },
      { id: '   ', type: 'assistant', content: [{ type: 'text', text: resultBody({ reviewedSha256: DIGEST }) }] },
    ]);
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? before : after),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'OPENCODE_SESSION_EXPORT_INVALID');
    assert.equal(outcome.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a whitespace-only boundary id is unusable and fails closed', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    assert.throws(
      () => extractSessionResult(sessionExport(f, [{ id: 'm1', type: 'idle' }]), {
        sessionId: 'ses_test',
        repositoryRoot: f.project,
        assignmentId: 'P5-REPAIR-ADV-01',
        boundaryId: '   ',
      }),
      error => error.code === 'OPENCODE_SESSION_BOUNDARY_MISSING',
    );
  } finally {
    f.cleanup();
  }
});

test('a whitespace-only session id is unusable and fails closed', () => {
  const seam = routing.createHerdrTransport({ env: { OPENCODE_HOME: '/tmp/oc-home' } });
  assert.throws(
    () => seam.readSession('   ', { repositoryRoot: '/repo' }),
    error => error.code === 'OPENCODE_SESSION_ID_MISSING',
  );
});

test('the export seam maps a throw, an error result and a null result to typed unavailability', () => {
  const thrown = routing.createHerdrTransport({
    env: { OPENCODE_HOME: '/tmp/oc-home' },
    opencodeRun: () => { throw Object.assign(new Error('spawn failed'), { code: 'ENOENT' }); },
  });
  assert.throws(
    () => thrown.readSession('ses_x', { repositoryRoot: '/repo' }),
    error => error.code === 'OPENCODE_SESSION_EXPORT_UNAVAILABLE' && error.details.code === 'ENOENT',
  );
  const errored = routing.createHerdrTransport({
    env: { OPENCODE_HOME: '/tmp/oc-home' },
    opencodeRun: () => ({ error: { code: 'ECONNREFUSED', message: 'service down' } }),
  });
  assert.throws(
    () => errored.readSession('ses_x', { repositoryRoot: '/repo' }),
    error => error.code === 'OPENCODE_SESSION_EXPORT_UNAVAILABLE' && error.details.code === 'ECONNREFUSED',
  );
  const empty = routing.createHerdrTransport({
    env: { OPENCODE_HOME: '/tmp/oc-home' },
    opencodeRun: () => null,
  });
  assert.throws(
    () => empty.readSession('ses_x', { repositoryRoot: '/repo' }),
    error => error.code === 'OPENCODE_SESSION_EXPORT_UNAVAILABLE',
  );
});

test('the export HOME falls back to the environment when userInfo throws', () => {
  const original = os.userInfo;
  const calls = [];
  try {
    os.userInfo = () => { throw new Error('no account'); };
    const transport = routing.createHerdrTransport({
      env: { HOME: '/tmp/fallback-home' },
      opencodeRun: (args, options) => {
        calls.push(options);
        return {
          status: 0,
          stdout: JSON.stringify({ info: { id: 'ses_x', location: { directory: '/repo' } }, messages: [] }),
        };
      },
    });
    transport.readSession('ses_x', { repositoryRoot: '/repo' });
    assert.equal(calls[0].env.HOME, '/tmp/fallback-home');
    assert.equal(calls[0].env.XDG_STATE_HOME, '/tmp/fallback-home/.local/state');
  } finally {
    os.userInfo = original;
  }
});

test('a session in a subdirectory of the same worktree is accepted', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    initGitRepo(f.project);
    const subdir = path.join(f.project, 'pkg');
    fs.mkdirSync(subdir);
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = {
      info: { id: 'ses_test', location: { directory: fs.realpathSync(subdir) } },
      messages: [{ id: 'm1', type: 'idle' }],
    };
    const after = {
      info: { id: 'ses_test', location: { directory: fs.realpathSync(subdir) } },
      messages: [
        { id: 'm1', type: 'idle' },
        { id: 'm2', type: 'user', text: prepared.prompt },
        { id: 'm3', type: 'assistant', content: [{ type: 'text', text: resultBody({ reviewedSha256: DIGEST }) }] },
      ],
    };
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? before : after),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.sessionExport.directory, fs.realpathSync(subdir));
  } finally {
    f.cleanup();
  }
});

test('a session in a foreign repository is refused', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-p6-foreign-'));
  try {
    initGitRepo(other);
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = sessionExport(f, [{ id: 'm1', type: 'idle' }]);
    const after = {
      info: { id: 'ses_test', location: { directory: fs.realpathSync(other) } },
      messages: [
        { id: 'm1', type: 'user', text: prepared.prompt },
        { id: 'm2', type: 'assistant', content: [{ type: 'text', text: resultBody({ reviewedSha256: DIGEST }) }] },
      ],
    };
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? before : after),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'OPENCODE_SESSION_DIRECTORY_MISMATCH');
    assert.equal(outcome.promptCalls, 1);
  } finally {
    fs.rmSync(other, { recursive: true, force: true });
    f.cleanup();
  }
});

test('a session in a different worktree is refused', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    initGitRepo(f.project);
    const worktree = path.join(f.base, 'other-worktree');
    git(f.project, ['worktree', 'add', '-q', worktree, '-b', 'p6-other']);
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = sessionExport(f, [{ id: 'm1', type: 'idle' }]);
    const after = {
      info: { id: 'ses_test', location: { directory: fs.realpathSync(worktree) } },
      messages: [
        { id: 'm1', type: 'user', text: prepared.prompt },
        { id: 'm2', type: 'assistant', content: [{ type: 'text', text: resultBody({ reviewedSha256: DIGEST }) }] },
      ],
    };
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? before : after),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'OPENCODE_SESSION_DIRECTORY_MISMATCH');
    assert.equal(outcome.promptCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a foreign pre-submission export is refused before any prompt', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-p6-foreign-pre-'));
  try {
    initGitRepo(other);
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = { info: { id: 'ses_test', location: { directory: fs.realpathSync(other) } }, messages: [] };
    const after = sessionExport(f, [
      { id: 'm1', type: 'user', text: prepared.prompt },
      { id: 'm2', type: 'assistant', content: [{ type: 'text', text: resultBody({ reviewedSha256: DIGEST }) }] },
    ]);
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? before : after),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'OPENCODE_SESSION_DIRECTORY_MISMATCH');
    assert.equal(outcome.promptCalls, 0);
    assert.equal(transport.state.promptCalls, 0);
  } finally {
    fs.rmSync(other, { recursive: true, force: true });
    f.cleanup();
  }
});

test('a different-worktree pre-submission export is refused before any prompt', () => {
  const f = fixture(OPENCODE_PEER_CONFIG);
  try {
    initGitRepo(f.project);
    const worktree = path.join(f.base, 'pre-worktree');
    git(f.project, ['worktree', 'add', '-q', worktree, '-b', 'p6-pre']);
    const prepared = preparedRun(f, { currentRuntime: 'antigravity-cli' });
    const peer = opencodeAgent(f);
    const before = { info: { id: 'ses_test', location: { directory: fs.realpathSync(worktree) } }, messages: [] };
    const after = sessionExport(f, [
      { id: 'm1', type: 'user', text: prepared.prompt },
      { id: 'm2', type: 'assistant', content: [{ type: 'text', text: resultBody({ reviewedSha256: DIGEST }) }] },
    ]);
    const transport = fakeTransport(f, {
      listAgents: () => [peer],
      get: peer,
      readSession: (sessionId, call) => (call === 1 ? before : after),
      read: () => { throw new Error('the pane must not be read for an OpenCode session'); },
    });
    const outcome = dispatch(f, prepared, transport);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'OPENCODE_SESSION_DIRECTORY_MISMATCH');
    assert.equal(outcome.promptCalls, 0);
    assert.equal(transport.state.promptCalls, 0);
  } finally {
    f.cleanup();
  }
});

// ---------------------------------------------------------------------------
// M2 rendering compatibility and attribution
// ---------------------------------------------------------------------------

test('the actual AGY transcript verifies both results despite the two-space gutter', () => {
  const text = readFixture('agy-p5-canary.txt');
  const advisory = verifyAssignmentResult(text, {
    assignmentId: 'P5-CANARY-OC-AGY-ADV-01',
    artifactSha256: '6b5c86b026cc74389612e32bc6a147fd3185d153a4cfe3b6059d5089edb6667c',
    mode: 'advisory',
  });
  assert.equal(advisory.ok, true, `${advisory.code}: ${advisory.message}`);
  assert.equal(advisory.verdict, 'APPROVE');
  assert.equal(advisory.authority, 'advisory-evidence-only');

  const mandatory = verifyAssignmentResult(text, {
    assignmentId: 'P5-CANARY-OC-AGY-MAN-01',
    artifactSha256: '6b5c86b026cc74389612e32bc6a147fd3185d153a4cfe3b6059d5089edb6667c',
    mode: 'mandatory',
  });
  assert.equal(mandatory.ok, true, `${mandatory.code}: ${mandatory.message}`);
  assert.equal(mandatory.verdict, 'APPROVE');
  assert.equal(mandatory.authority, 'mandatory-specialist-review');
});

test('the actual OpenCode export verifies the advisory and mandatory blocks', () => {
  const text = readFixture('opencode-p5-canary.txt');
  for (const [assignmentId, mode] of [
    ['P5-CANARY-AGY-OC-ADV-01', 'advisory'],
    ['P5-CANARY-AGY-OC-MAN-01', 'mandatory'],
  ]) {
    const verified = verifyAssignmentResult(text, {
      assignmentId,
      artifactSha256: '6b5c86b026cc74389612e32bc6a147fd3185d153a4cfe3b6059d5089edb6667c',
      mode,
    });
    assert.equal(verified.ok, true, `${assignmentId}: ${verified.code}`);
  }
});

test('a literal > block prefix and a wrapped AGY digest both verify', () => {
  const marker = [
    'ASSIGNMENT: P5-REPAIR-ADV-01',
    'REPOSITORY: /tmp/repo',
    'WORKING DIRECTORY: /tmp/repo',
    'ROLE: advisory reviewer',
    '',
    '> ASSIGNMENT: P5-REPAIR-ADV-01',
    '> VERDICT: APPROVE',
    `> REVIEWED_SHA256: ${DIGEST}`,
    '> BLOCKERS_OPEN: 0',
    '> FINDINGS: none',
    '> RESULT: COMPLETE',
    '',
    'Digest recomputed with shasum and matches.',
  ].join('\n');
  const verified = verifyAssignmentResult(marker, {
    assignmentId: 'P5-REPAIR-ADV-01',
    artifactSha256: DIGEST,
    promptEcho: 'ASSIGNMENT: P5-REPAIR-ADV-01\nREPOSITORY: /tmp/repo',
  });
  assert.equal(verified.ok, true, `${verified.code}: ${verified.message}`);
  assert.equal(verified.verdict, 'APPROVE');

  const wrapped = [
    '  ASSIGNMENT: P5-REPAIR-MAN-01',
    '  AUTHORITY: MANDATORY_SPECIALIST_REVIEW',
    '  VERDICT: APPROVE',
    '  REVIEWED_SHA256:',
    `  ${DIGEST}`,
    '  BLOCKERS_OPEN: 0',
    '  FINDINGS: none',
    '  RESULT: COMPLETE',
  ].join('\n');
  const joined = verifyAssignmentResult(wrapped, {
    assignmentId: 'P5-REPAIR-MAN-01',
    artifactSha256: DIGEST,
    mode: 'mandatory',
  });
  assert.equal(joined.ok, true, `${joined.code}: ${joined.message}`);
  assert.equal(joined.authority, 'mandatory-specialist-review');

  const prose = wrapped.replace(`  ${DIGEST}`, '  not-a-digest');
  const rejected = verifyAssignmentResult(prose, {
    assignmentId: 'P5-REPAIR-MAN-01',
    artifactSha256: DIGEST,
    mode: 'mandatory',
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 'RESULT_INVALID_DIGEST');
});

test('a restated output template does not mask a valid answer', () => {
  const template = [
    '> ASSIGNMENT: P5-REPAIR-ADV-01',
    '> VERDICT: <APPROVE|REQUEST_CHANGES|BLOCKED>',
    '> REVIEWED_SHA256: <64-hex digest or n/a>',
    '> BLOCKERS_OPEN: <non-negative integer>',
    '> FINDINGS: <bullets with file:line, or "none">',
    '> RESULT: COMPLETE',
  ].join('\n');
  const answer = resultBody({ reviewedSha256: DIGEST });
  for (const transcript of [`${template}\n${answer}`, `${answer}\n${template}`]) {
    const verified = verifyAssignmentResult(transcript, {
      assignmentId: 'P5-REPAIR-ADV-01',
      artifactSha256: DIGEST,
    });
    assert.equal(verified.ok, true, `${verified.code}: ${verified.message}`);
    assert.equal(verified.verdict, 'APPROVE');
  }
});

test('an indented block with an authority marker stays advisory-incompatible', () => {
  const text = [
    '  ASSIGNMENT: P5-REPAIR-ADV-01',
    '  AUTHORITY: MANDATORY_SPECIALIST_REVIEW',
    '  VERDICT: APPROVE',
    `  REVIEWED_SHA256: ${DIGEST}`,
    '  BLOCKERS_OPEN: 0',
    '  FINDINGS: none',
    '  RESULT: COMPLETE',
  ].join('\n');
  const verified = verifyAssignmentResult(text, {
    assignmentId: 'P5-REPAIR-ADV-01',
    artifactSha256: DIGEST,
    mode: 'advisory',
  });
  assert.equal(verified.ok, false);
  assert.equal(verified.code, 'RESULT_AUTHORITY_MISMATCH');
});

test('a mandatory indented block without the authority marker is refused', () => {
  const text = [
    '  ASSIGNMENT: P5-REPAIR-MAN-01',
    '  VERDICT: APPROVE',
    `  REVIEWED_SHA256: ${DIGEST}`,
    '  BLOCKERS_OPEN: 0',
    '  FINDINGS: none',
    '  RESULT: COMPLETE',
  ].join('\n');
  const verified = verifyAssignmentResult(text, {
    assignmentId: 'P5-REPAIR-MAN-01',
    artifactSha256: DIGEST,
    mode: 'mandatory',
  });
  assert.equal(verified.ok, false);
  assert.equal(verified.code, 'RESULT_AUTHORITY_MISMATCH');
});

test('a field line with a different indentation cannot join an indented block', () => {
  const text = [
    '  ASSIGNMENT: P5-REPAIR-ADV-01',
    'VERDICT: APPROVE',
    `  REVIEWED_SHA256: ${DIGEST}`,
    '  BLOCKERS_OPEN: 0',
    '  FINDINGS: none',
    '  RESULT: COMPLETE',
  ].join('\n');
  const verified = verifyAssignmentResult(text, {
    assignmentId: 'P5-REPAIR-ADV-01',
    artifactSha256: DIGEST,
  });
  assert.equal(verified.ok, false);
  assert.equal(verified.code, 'RESULT_MISSING_FIELD');
  assert.equal(verified.details.field, 'VERDICT');
});

test('a previous completed assignment in scrollback does not invalidate the current one', () => {
  const previous = resultBody({ assignmentId: 'P5-REPAIR-OLD-01' });
  const current = resultBody({ assignmentId: 'P5-REPAIR-ADV-01' });
  const transcript = `${previous}\n${current}`;
  const verified = verifyAssignmentResult(transcript, {
    assignmentId: 'P5-REPAIR-ADV-01',
    artifactSha256: DIGEST,
  });
  assert.equal(verified.ok, true, verified.code);
});

test('two completed candidates for the current assignment are refused', () => {
  const current = resultBody({ assignmentId: 'P5-REPAIR-ADV-01' });
  const verified = verifyAssignmentResult(`${current}\n${current}`, {
    assignmentId: 'P5-REPAIR-ADV-01',
    artifactSha256: DIGEST,
  });
  assert.equal(verified.ok, false);
  assert.equal(verified.code, 'RESULT_DUPLICATE_FIELD');
});

test('a same-assignment result above the current prompt echo is stale and refused', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const stale = resultBody({ assignmentId: 'P5-REPAIR-ADV-01' });
    const transcript = `${stale}\n${prepared.prompt}\nshell$ `;
    const verified = verifyAssignmentResult(transcript, {
      assignmentId: 'P5-REPAIR-ADV-01',
      artifactSha256: DIGEST,
      promptEcho: prepared.prompt,
    });
    assert.equal(verified.ok, false);
    assert.equal(verified.code, 'RESULT_INCOMPLETE');
    assert.equal(verified.details.stale, true);
  } finally {
    f.cleanup();
  }
});

test('a newer completed assignment after the current one makes attribution ambiguous', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const current = resultBody({ assignmentId: 'P5-REPAIR-ADV-01' });
    const newer = resultBody({ assignmentId: 'P5-REPAIR-NEWER-02' });
    const transcript = `${prepared.prompt}\n${current}\n${newer}`;
    const verified = verifyAssignmentResult(transcript, {
      assignmentId: 'P5-REPAIR-ADV-01',
      artifactSha256: DIGEST,
      promptEcho: prepared.prompt,
    });
    assert.equal(verified.ok, false);
    assert.equal(verified.code, 'RESULT_INCOMPLETE');
    assert.equal(verified.details.stale, true);
  } finally {
    f.cleanup();
  }
});

test('a prompt echo with structured-looking template fields never becomes a verdict', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f);
    const transcript = `${prepared.prompt}\nI will review this now.\n`;
    const verified = verifyAssignmentResult(transcript, {
      assignmentId: 'P5-REPAIR-ADV-01',
      artifactSha256: DIGEST,
      promptEcho: prepared.prompt,
    });
    assert.equal(verified.ok, false);
    assert.equal(verified.code, 'RESULT_INCOMPLETE');
  } finally {
    f.cleanup();
  }
});

// ---------------------------------------------------------------------------
// M3 installed helper resolution and bound evidence
// ---------------------------------------------------------------------------

test('the default helper resolves inside the managed routing tree with its dependency', () => {
  const f = fixture();
  try {
    const resolved = resolveWorkItemHelper({ repository: fs.realpathSync(f.project) });
    assert.equal(resolved.ok, true, resolved.message);
    assert.equal(path.basename(resolved.helper), 'work-item.js');
    assert.ok(fs.existsSync(resolved.helper));
    assert.ok(fs.existsSync(path.join(path.dirname(resolved.helper), '..', 'state-store', 'file-lock.js')));
  } finally {
    f.cleanup();
  }
});

test('an arbitrary helper path is refused on containment, not on its filename', () => {
  const f = fixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-p5-outside-'));
  try {
    const helper = path.join(outside, 'work-item.js');
    fs.writeFileSync(helper, "'use strict';\n");
    const resolved = resolveWorkItemHelper({ repository: fs.realpathSync(f.project), helperPath: helper });
    assert.equal(resolved.ok, false);
    assert.equal(resolved.code, 'ROUTING_ARTIFACT_OUT_OF_SCOPE');
  } finally {
    fs.rmSync(outside, { recursive: true, force: true });
    f.cleanup();
  }
});

test('a missing helper is a typed unavailability, not a guessed repository path', () => {
  const f = fixture();
  try {
    const resolved = resolveWorkItemHelper({
      repository: fs.realpathSync(f.project),
      helperPath: path.join(f.project, 'scripts', 'lib', 'work-item', 'work-item.js'),
    });
    assert.equal(resolved.ok, false);
    assert.equal(resolved.code, 'ROUTING_ARTIFACT_UNAVAILABLE');
  } finally {
    f.cleanup();
  }
});

test('an installed consumer records mandatory bound evidence without ECC-OPL source files', () => {
  const f = fixture();
  try {
    // A consumer work item created by the real helper, as the installed runtime
    // would see it. The consumer project contains no scripts/ tree.
    const helper = path.join(REPO, 'scripts', 'lib', 'work-item', 'work-item.js');
    const bind = spawnSync(process.execPath, [helper, 'bind', '--slug', 'p5-repair-bound', '--root', f.project], {
      encoding: 'utf8',
    });
    assert.equal(bind.status, 0, bind.stderr);
    const item = bind.stdout.trim();
    assert.match(item, /^WI-\d{8}-\d{3,}-p5-repair-bound$/);
    fs.mkdirSync(path.join(f.project, '.ecc-opl', 'work-items', item, 'review'), { recursive: true });

    const prepared = preparedRun(f, { item, runId: 'P5-REPAIR-INSTALLED-01' }, 'mandatory');
    assert.equal(prepared.available, true, prepared.code);
    const transport = fakeTransport(f, {
      read: resultBody({
        assignmentId: 'P5-REPAIR-MAN-01',
        mandatory: true,
        reviewedSha256: prepared.assignment.reviewedSha256,
      }),
    });
    const outcome = dispatch(f, prepared, transport, { independenceAttested: true });
    assert.equal(outcome.ok, true, `${outcome.code}: ${outcome.message}`);
    assert.equal(outcome.decisionEligible, true);

    // No helperPath: the default must resolve the managed helper, and the work
    // item lives in the consumer repository, not in this source tree.
    const recorded = recordMandatoryEvidence({
      item,
      command: 'plan',
      runId: prepared.runId,
      stateDir: f.stateDir,
      repositoryRoot: f.project,
    });
    assert.equal(recorded.ok, true, `${recorded.code}: ${recorded.message}`);
    assert.equal(recorded.appended, true);
    assert.ok(fs.existsSync(recorded.path));
    assert.ok(fs.existsSync(recorded.evidencePath));
    assert.equal(
      fs.readFileSync(recorded.evidencePath, 'utf8'),
      `verdict: APPROVE\nreviewed_plan_sha256: ${prepared.assignment.reviewedSha256}\n`,
    );
    assert.equal(fs.existsSync(path.join(f.project, 'scripts')), false, 'the consumer must not need ECC-OPL source');
  } finally {
    f.cleanup();
  }
});

// ---------------------------------------------------------------------------
// M4 safeguards
// ---------------------------------------------------------------------------

test('prepare refuses an inert independence attestation and writes no record', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f, { independenceAttested: true, runId: 'P5-REPAIR-INERT-01' }, 'mandatory');
    assert.equal(prepared.available, false);
    assert.equal(prepared.code, 'ROUTING_ASSIGNMENT_INVALID');
    assert.equal(fs.existsSync(path.join(f.stateDir, 'P5-REPAIR-INERT-01.json')), false);
  } finally {
    f.cleanup();
  }
});

test('prepare resolves configuration from the explicit --home directory', () => {
  const f = fixture();
  try {
    const prepared = preparedRun(f, { runId: 'P5-REPAIR-HOME-01' });
    assert.equal(prepared.available, true, prepared.code);
    assert.equal(prepared.decision.mode, 'external');
    assert.equal(prepared.decision.runtime, 'antigravity-cli');
  } finally {
    f.cleanup();
  }
});
