'use strict';

/**
 * K2 Command-to-UD Compatibility Characterization & Isolated Execution Tests.
 *
 * Proves:
 *  1. Characterization before (HEAD) vs after (K2) across the 6 priority commands
 *     (/plan, /tdd, /e2e, /code-review-quick, /update-docs, /refactor-clean) + root mirror parity.
 *  2. Isolated executor proof (`ecc_delegate` -> `delegateRole`) for each external runtime
 *     under the real 15-role config shape (`antigravity-cli`, `freepi-cli`, `codebuddy-cli`),
 *     with zero silent fallback and honest capability / limitation reporting.
 *  3. Preservation of P4b mandatory review, RED/GREEN gates, guarded write boundaries, and
 *     fail-closed `FREEPI_HERDR_REQUIRED` / `HERDR_ENV` behavior.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const REPO = path.resolve(__dirname, '..', '..');
const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;

const { inspectCommandContract, inspectPriorityCompatibility } = require('../../scripts/lib/workflow-compatibility');
const { resolveManagedDispatch } = require('../../scripts/agent-routing/workflow-bridge');
const { delegateRole } = require('../../scripts/agent-routing/delegate-role');
const { loadWorkflowCatalog } = require('../../scripts/lib/workflow-intent');

const ROLES_15_SHAPE = {
  architect: { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'code-reviewer': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'code-simplifier': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-medium', variant: null },
  'database-reviewer': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'doc-updater': { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'high' },
  'docs-lookup': { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'high' },
  'e2e-runner': { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'high' },
  explore: { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'low' },
  general: { runtime: 'freepi-cli', model: 'deepseek-v4.1-flash', variant: 'high' },
  'plan-reviewer': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-xhigh', variant: null },
  planner: { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'security-hunter': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-xhigh', variant: null },
  'security-reviewer': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-xhigh', variant: null },
  'security-verifier': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'tdd-guide': { runtime: 'freepi-cli', model: 'deepseek-v4.1-flash', variant: 'high' },
};

function setupTempHomeAndRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'k2-compat-'));
  const home = path.join(root, 'home');
  const proj = path.join(root, 'repo');
  const stateDir = path.join(root, 'state');
  fs.mkdirSync(path.join(home, '.config', 'ecc-opl'), { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(proj, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: proj });
  fs.writeFileSync(
    path.join(home, '.config', 'ecc-opl', 'config.jsonc'),
    JSON.stringify({ version: 2, roles: ROLES_15_SHAPE }, null, 2),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, home, proj, stateDir, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), PATH: process.env.PATH } };
}

test('K2 characterization: pre-K2 had STOP/native conflicts on /plan, /tdd, /e2e, /update-docs; K2 aligns them via ecc_delegate while preserving gates', t => {
  const { home, env } = setupTempHomeAndRepo(t);
  // Verify pre-K2 baseline from the pinned commit right before K2 (91aee76c~1 = de7c7d86)
  for (const cmd of ['plan', 'tdd', 'e2e']) {
    const before = spawnSync('git', ['show', `91aee76c~1:.opencode/commands/${cmd}.md`], { cwd: REPO, encoding: 'utf8' });
    assert.equal(before.status, 0);
    const cBefore = inspectCommandContract(before.stdout);
    assert.equal(cBefore.stopsOnExternalMode, true, `pre-K2 ${cmd}.md should characterize external STOP conflict`);
    assert.equal(cBefore.routesExternalViaEccDelegate, false);
  }

  // Verify K2 contracts in working tree
  for (const cmd of ['plan', 'tdd', 'e2e', 'update-docs']) {
    const after = fs.readFileSync(path.join(REPO, '.opencode', 'commands', `${cmd}.md`), 'utf8');
    const cAfter = inspectCommandContract(after);
    assert.equal(cAfter.stopsOnExternalMode, false, `K2 ${cmd}.md must not blanket-STOP on external`);
    assert.equal(cAfter.routesExternalViaEccDelegate, true, `K2 ${cmd}.md must route external via ecc_delegate`);
  }

  // Mandatory P4b & refactor-clean safety gates untouched
  const crText = fs.readFileSync(path.join(REPO, '.opencode', 'commands', 'code-review-quick.md'), 'utf8');
  assert.equal(inspectCommandContract(crText).hasMandatoryReviewBinding, true);
  assert.match(crText, /--independence-attested/);
  assert.doesNotMatch(crText, /replace mandatory review with ecc_delegate/i);

  const rcText = fs.readFileSync(path.join(REPO, '.opencode', 'commands', 'refactor-clean.md'), 'utf8');
  assert.match(rcText, /refactor-clean-evidence\.cjs/);
  assert.match(rcText, /PHP_ISOLATION_NOT_VERIFIED/);

  // Matrix inspection with supplied AGY models & fixture homeDir shows mandatory P4b compatible and general commands ecc_delegate aligned
  const compat = inspectPriorityCompatibility({
    repositoryRoot: REPO,
    homeDir: home,
    env,
    agyModels: ['gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh'],
  });
  const byCmd = Object.fromEntries(compat.cases.map(c => [`${c.command}:${c.role}`, c]));
  assert.equal(byCmd['/plan:plan-reviewer'].verdict, 'COMPATIBLE_MANDATORY_P4B');
  assert.equal(byCmd['/code-review-quick:code-reviewer'].verdict, 'COMPATIBLE_MANDATORY_P4B');
  assert.equal(byCmd['/plan:planner'].effectiveChannel, 'ecc_delegate');
  assert.equal(byCmd['/tdd:tdd-guide'].effectiveChannel, 'ecc_delegate');
  assert.equal(byCmd['/e2e:e2e-runner'].effectiveChannel, 'ecc_delegate');
  assert.equal(byCmd['/update-docs:doc-updater'].effectiveChannel, 'ecc_delegate');
  assert.equal(byCmd['/refactor-clean:code-simplifier'].effectiveChannel, 'ecc_delegate');

  // K1 catalog reflects aligned statuses
  const cat = loadWorkflowCatalog({ root: REPO });
  assert.equal(cat.ok, true);
  const planWf = cat.catalog.workflows.find(w => w.command === '/plan');
  assert.equal(planWf.compatibilityStatus, 'COMPATIBLE_VIA_ECC_DELEGATE');
});

test('K2 isolated execution through ecc_delegate reaches shared executor for /plan, /tdd, /e2e, /update-docs, /refactor-clean with fail-closed honesty', async t => {
  const { home, proj, stateDir, env } = setupTempHomeAndRepo(t);
  const { createRoutingHandlers } = await import(
    pathToFileURL(path.join(REPO, '.opencode', 'plugins', 'ecc-mention-routing.js')).href
  );

  // Stub adapters simulating each external backend cleanly
  const agyRun = (bin, argv) => {
    const joined = (argv || []).join(' ');
    const isPlanner = joined.includes('FrozenPlan');
    return {
      status: 0,
      stdout: JSON.stringify({
        status: 'SUCCESS',
        conversation_id: isPlanner ? 'agy-k2-plan-1' : 'agy-k2-rc-1',
        response: isPlanner
          ? '# Plan: K2 Isolated\n**Status**: FROZEN\n**Revision**: r1\n**Readiness**: READY_FOR_EXECUTION\n'
          : 'CLEANUP_ANALYSIS: 1 safe hunk candidate\n',
      }),
      stderr: '',
    };
  };

  const cbRun = () => ({
    status: 0,
    stdout: [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'cb-k2-1', model: 'deepseek-v4.1-flash' }),
      JSON.stringify({ type: 'assistant', session_id: 'cb-k2-1', message: { model: 'deepseek-v4.1-flash', content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'README.md' } }] } }),
      JSON.stringify({ type: 'user', session_id: 'cb-k2-1', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', is_error: false, content: 'ok' }] } }),
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'cb-k2-1', result: 'CB_READONLY_PROPOSAL_OK', permission_denials: [], modelUsage: { 'deepseek-v4.1-flash': { inputTokens: 1, outputTokens: 2 } } }),
    ].join('\n') + '\n',
    stderr: '',
  });

  const handlers = createRoutingHandlers(
    { location: { directory: proj } },
    { homeDir: home, env: { ...env, HERDR_ENV: '0' }, stateDir, logPath: path.join(stateDir, 'dispatch.log'), agyRun, codebuddyRun: cbRun },
  );

  // 1. /plan -> planner (antigravity-cli) via ecc_delegate returns structured draft without fabricating observedModel
  const planRes = (await handlers.executeEccDelegate(
    { role: 'planner', task: 'Produce FrozenPlan draft for K2', acceptance: ['Executable template 2.1'] },
    { callID: 'c-plan', sessionID: 'ses_k2' },
  )).output;
  assert.equal(planRes.ok, true);
  assert.equal(planRes.effectiveRuntime, 'antigravity-cli');
  assert.equal(planRes.observedModel, null);
  assert.match(planRes.text, /Status\*\*: FROZEN/);

  // 2. /tdd -> tdd-guide (freepi-cli) OUTSIDE Herdr fails closed FREEPI_HERDR_REQUIRED (zero silent native fallback!)
  const tddBlocked = (await handlers.executeEccDelegate(
    { role: 'tdd-guide', task: 'Write failing test for subtract' },
    { callID: 'c-tdd-noherdr', sessionID: 'ses_k2' },
  )).output;
  assert.equal(tddBlocked.ok, false);
  assert.equal(tddBlocked.code, 'FREEPI_HERDR_REQUIRED');
  assert.equal(tddBlocked.dispatched, false);

  // Also test native subagent refusal points to ecc_delegate for planner & tdd-guide
  await assert.rejects(
    () => handlers.onToolExecuteBefore({ tool: 'subagent', input: { agent: 'tdd-guide' }, sessionID: 'ses_k2' }),
    err => err.message.includes('Use ecc_delegate with role="tdd-guide"'),
  );

  // 3. /e2e -> e2e-runner (codebuddy-cli) via ecc_delegate executes Read-only proposal and surfaces limitation honestly
  const e2eRes = (await handlers.executeEccDelegate(
    { role: 'e2e-runner', task: 'Propose Playwright journey spec for checkout' },
    { callID: 'c-e2e', sessionID: 'ses_k2' },
  )).output;
  assert.equal(e2eRes.ok, true);
  assert.equal(e2eRes.effectiveRuntime, 'codebuddy-cli');
  assert.equal(e2eRes.observedModel, 'deepseek-v4.1-flash');
  assert.ok(e2eRes.limitations.includes('codebuddy_plan_read_only_proposal_only'));

  // 4. /update-docs -> doc-updater (codebuddy-cli) via ecc_delegate executes Read-only analysis
  const docsRes = (await handlers.executeEccDelegate(
    { role: 'doc-updater', task: 'Analyze doc delta against updated router' },
    { callID: 'c-docs', sessionID: 'ses_k2' },
  )).output;
  assert.equal(docsRes.ok, true);
  assert.equal(docsRes.effectiveRuntime, 'codebuddy-cli');
  assert.ok(docsRes.limitations.includes('codebuddy_plan_read_only_proposal_only'));

  // 5. /refactor-clean -> code-simplifier (antigravity-cli) via ecc_delegate executes read-only analysis cleanly
  const rcRes = (await handlers.executeEccDelegate(
    { role: 'code-simplifier', task: 'Identify dead-code candidates without hand editing' },
    { callID: 'c-rc', sessionID: 'ses_k2' },
  )).output;
  assert.equal(rcRes.ok, true);
  assert.equal(rcRes.effectiveRuntime, 'antigravity-cli');
  assert.ok(rcRes.limitations.includes('agy_plan_sandbox_no_unapproved_writes'));

  // 6. /code-review-quick mandatory-review preserves P4b workflow-bridge external route (never replaced by ecc_delegate)
  const crDecision = resolveManagedDispatch({
    command: 'code-review-quick',
    role: 'code-reviewer',
    capability: 'mandatory-review',
    currentRuntime: 'opencode',
    repositoryRoot: proj,
    homeDir: home,
    env,
    agyModels: ['gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh'],
  });
  assert.equal(crDecision.ok, true);
  assert.equal(crDecision.mode, 'external');
  assert.equal(crDecision.mandatory, true);
  assert.equal(crDecision.authorizationKind, 'owner-mandatory-review');

  // 7. Fail-closed resume check inside delegateRole for missing/unknown sessionId
  const badResume = delegateRole(
    { role: 'e2e-runner', task: 'Resume nonexistent', sessionId: 'cb-nonexistent', repository: proj },
    { homeDir: home, env, stateDir, codebuddyRun: cbRun },
  );
  assert.equal(badResume.ok, false);
  assert.equal(badResume.sessionVerified, false);
});
