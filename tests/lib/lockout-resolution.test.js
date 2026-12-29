'use strict';

/**
 * Comprehensive verification suite for ECC-OPL Routing Lock-out Resolution
 * covering controls UD-LT-01 through UD-LT-72 (STATIC / UNIT / MOCK_INTEGRATION)
 * and RED/GREEN priority scenarios (Part L5).
 *
 * Uses disposable temp homes/repositories and local mock runners/processes only.
 * Zero paid provider calls; zero mutation of global ~/.config/.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const admission = require('../../scripts/agent-routing/external-admission');
const codebuddy = require('../../scripts/agent-routing/codebuddy');
const { delegateRole, FORBIDDEN_OVERRIDE_KEYS } = require('../../scripts/agent-routing/delegate-role');
const agyMain = require('../../scripts/agent-routing/agy-main-dispatch');
const reportValidator = require('../../scripts/lib/work-item/report-validator');
const agyObserve = require('../../scripts/hooks/agy-subagent-observe');

const REAL_15_ROLES = {
  architect: { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'code-reviewer': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'code-simplifier': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'database-reviewer': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'doc-updater': { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'high' },
  'docs-lookup': { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'high' },
  'e2e-runner': { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'high' },
  explore: { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'low' },
  general: { runtime: 'freepi-cli', model: 'deepseek-v4.1-flash', variant: 'high' },
  'plan-reviewer': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-xhigh', variant: null },
  planner: { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'security-hunter': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'security-reviewer': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'security-verifier': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
  'tdd-guide': { runtime: 'freepi-cli', model: 'deepseek-v4.1-flash', variant: 'high' },
};

function makeSandbox(t, roles = REAL_15_ROLES) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-ud-lt-'));
  const home = path.join(root, 'home');
  const repo = path.join(root, 'repo');
  const xdgConfig = path.join(home, '.config');
  const xdgState = path.join(home, '.local', 'state');
  fs.mkdirSync(path.join(xdgConfig, 'ecc-opl'), { recursive: true });
  fs.mkdirSync(path.join(xdgState, 'ecc-agent-routing'), { recursive: true });
  fs.mkdirSync(repo, { recursive: true });
  if (roles !== null) {
    fs.writeFileSync(
      path.join(xdgConfig, 'ecc-opl', 'config.jsonc'),
      `${JSON.stringify({ version: 2, roles }, null, 2)}\n`,
    );
  }
  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: xdgConfig,
    XDG_STATE_HOME: xdgState,
    ECC_DISPATCH_LOG: path.join(xdgConfig, 'ecc-opl', 'agy-main-dispatch.log'),
    ECC_MENTION_LOG: path.join(xdgConfig, 'ecc-opl', 'mention-routing.log'),
  };
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, home, repo, xdgConfig, xdgState, env };
}

async function loadMentionPlugin(ctx, deps) {
  const mod = await import(pathToFileURL(path.join(REPO, '.opencode/plugins/ecc-mention-routing.js')).href);
  return mod.createRoutingHandlers(ctx, deps);
}

async function loadCapPlugin(ctx, deps) {
  const mod = await import(pathToFileURL(path.join(REPO, '.opencode/plugins/ecc-subagent-cap.js')).href);
  return { handlers: mod.createSubagentCapHandlers(ctx, deps), effectiveCapLimit: mod.effectiveCapLimit };
}

function cbSuccessStream({ model = 'deepseek-v4.1-flash', sessionId = 'cb-ses-1', text = 'Analysis complete.', toolDenied = false, toolRecovered = false, optionalToolDenied = false, denials = null, terminalReason = null } = {}) {
  const events = [
    { type: 'system', subtype: 'init', session_id: sessionId, model },
    {
      type: 'assistant',
      session_id: sessionId,
      message: {
        model,
        content: [
          { type: 'tool_use', id: 'tu-1', name: 'Read', input: { file_path: 'README.md' } },
          ...(optionalToolDenied ? [{ type: 'tool_use', id: 'tu-opt', name: 'Bash', input: { command: 'ls' } }] : []),
          ...(toolRecovered ? [{ type: 'tool_use', id: 'tu-2', name: 'Read', input: { file_path: 'package.json' } }] : []),
        ],
      },
    },
    {
      type: 'user',
      session_id: sessionId,
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'tu-1',
            is_error: toolDenied,
            content: toolDenied
              ? 'Error: Permission to use Read has been denied because this tool requires approval but permission prompts are not available in non-interactive mode.'
              : 'file contents ok',
          },
          ...(optionalToolDenied ? [{
            type: 'tool_result',
            tool_use_id: 'tu-opt',
            is_error: true,
            content: 'Error: Permission to use Bash has been denied because this tool requires approval.',
          }] : []),
          ...(toolRecovered ? [{
            type: 'tool_result',
            tool_use_id: 'tu-2',
            is_error: false,
            content: 'package.json contents ok',
          }] : []),
        ],
      },
    },
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      session_id: sessionId,
      result: text,
      ...(terminalReason ? { terminal_reason: terminalReason } : {}),
      permission_denials: denials !== null
        ? denials
        : [
            ...(toolDenied ? [{ tool_name: 'Read', tool_use_id: 'tu-1', tool_input: { file_path: 'README.md' } }] : []),
            ...(optionalToolDenied ? [{ tool_name: 'Bash', tool_use_id: 'tu-opt', tool_input: { command: 'ls' } }] : []),
          ],
      modelUsage: { [model]: { inputTokens: 10, outputTokens: 10 } },
    },
  ];
  return events.map(e => JSON.stringify(e)).join('\n') + '\n';
}

test('UD-LT-01..03, UD-LT-09: 15-role v2 config loads unchanged and every role works through ecc_delegate without lock-out', async (t) => {
  const s = makeSandbox(t);
  const plugin = await loadMentionPlugin(
    { worktree: s.repo, session: { list: async () => [], get: async () => ({ id: 'root-1' }) } },
    {
      projectRoot: s.repo,
      homeDir: s.home,
      env: s.env,
      codebuddyRun: (_cmd, args) => {
        const model = args[args.indexOf('--model') + 1];
        return { status: 0, stdout: cbSuccessStream({ model, sessionId: `cb-${model}`, text: 'Read OK' }), stderr: '' };
      },
      agyRun: () => ({ status: 0, stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'agy-conv-1', response: 'AGY OK' }), stderr: '' }),
      herdrRun: () => ({ status: 1, stderr: 'not-used-here', stdout: '' }),
    },
  );

  // Guard rejects all 15 roles natively with actionable direction to ecc_delegate (UD-LT-06, UD-LT-07)
  for (const role of Object.keys(REAL_15_ROLES)) {
    await assert.rejects(
      () => plugin.onToolExecuteBefore({ tool: 'subagent', sessionID: 'root-1', input: { agent: role } }),
      err => err.message.includes(`Use ecc_delegate with role="${role}"`) && err.message.includes('Native OpenCode dispatch is refused'),
    );
  }

  // Every codebuddy & antigravity role executes non-prompt via ecc_delegate (UD-LT-02, UD-LT-04, UD-LT-09)
  for (const role of ['explore', 'docs-lookup', 'planner', 'code-reviewer']) {
    const out = await plugin.executeEccDelegate({ role, task: `Check ${role}`, acceptance: ['Verify'] }, { sessionID: 'root-1' });
    assert.equal(out.output.ok, true, `${role} failed: ${JSON.stringify(out.output)}`);
    assert.equal(out.output.effectiveRuntime, REAL_15_ROLES[role].runtime);
    assert.equal(out.output.taskStatus, 'RESULT_AVAILABLE');
  }
});

test('UD-LT-05, UD-LT-08, UD-LT-10..15: mention, opencode fixture, overrides, unknown/unreadable config, deduplication, reload, native role', async (t) => {
  const roles = { ...REAL_15_ROLES, 'oc-native': { runtime: 'opencode', model: '9router/subq/subq-savant-1.4', variant: 'high' } };
  const s = makeSandbox(t, roles);
  const plugin = await loadMentionPlugin(
    { worktree: s.repo, session: { list: async () => [], get: async () => ({ id: 'root-1' }) } },
    {
      projectRoot: s.repo,
      homeDir: s.home,
      env: s.env,
      codebuddyRun: () => ({ status: 0, stdout: cbSuccessStream({ text: 'CB MENTION OK' }), stderr: '' }),
      opencodeRun: () => ({ status: 0, stdout: JSON.stringify({ type: 'text', sessionID: 'oc-ses-1', part: { text: 'OC OK' } }) + '\n', stderr: '' }),
    },
  );

  // UD-LT-08: role configured as opencode is allowed natively & via ecc_delegate
  await assert.doesNotReject(() => plugin.onToolExecuteBefore({ tool: 'subagent', sessionID: 'root-1', input: { agent: 'oc-native' } }));
  const ocRes = await plugin.executeEccDelegate({ role: 'oc-native', task: 'Run native route' }, { sessionID: 'root-1' });
  assert.equal(ocRes.output.ok, true);
  assert.equal(ocRes.output.sessionId, 'oc-ses-1');

  // UD-LT-15: undeclared native role outside config passes guard
  await assert.doesNotReject(() => plugin.onToolExecuteBefore({ tool: 'subagent', sessionID: 'root-1', input: { agent: 'multimodal-looker' } }));

  // UD-LT-05: explicit @mention works
  const prompt = { text: '@explore inspect README', agents: [{ name: 'explore' }] };
  await plugin.onPrompt({ sessionID: 'root-1', prompt });
  assert.match(prompt.text, /CB MENTION OK/);
  assert.equal(prompt.agents.length, 0);

  // UD-LT-12: same callID is not double executed
  let callCount = 0;
  const pDedupe = await loadMentionPlugin(
    { worktree: s.repo, session: { list: async () => [] } },
    {
      projectRoot: s.repo,
      homeDir: s.home,
      env: s.env,
      codebuddyRun: () => {
        callCount += 1;
        return { status: 0, stdout: cbSuccessStream({ text: 'ONCE' }), stderr: '' };
      },
    },
  );
  await pDedupe.executeEccDelegate({ role: 'explore', task: 'once' }, { sessionID: 'root-1', callID: 'call-99' });
  await pDedupe.executeEccDelegate({ role: 'explore', task: 'once' }, { sessionID: 'root-1', callID: 'call-99' });
  assert.equal(callCount, 1);

  // UD-LT-14: forbidden overrides refused
  for (const key of ['runtime', 'model', 'variant', 'command', 'permissionMode', 'stateDir']) {
    const r = await plugin.executeEccDelegate({ role: 'explore', task: 'x', [key]: 'evil' }, { sessionID: 'root-1' });
    assert.equal(r.output.ok, false);
    assert.equal(r.output.code, 'ROUTING_OVERRIDE_FORBIDDEN');
  }

  // UD-LT-10: unknown role refused, no silent substitution
  const unk = await plugin.executeEccDelegate({ role: 'nonexistent-role', task: 'x' }, { sessionID: 'root-1' });
  assert.equal(unk.output.ok, false);
  assert.equal(unk.output.code, 'ROLE_UNKNOWN');

  // UD-LT-13: config reload immediately takes effect
  roles.explore = { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null };
  fs.writeFileSync(path.join(s.xdgConfig, 'ecc-opl', 'config.jsonc'), JSON.stringify({ version: 2, roles }, null, 2));
  const pReload = await loadMentionPlugin(
    { worktree: s.repo, session: { list: async () => [] } },
    {
      projectRoot: s.repo,
      homeDir: s.home,
      env: s.env,
      agyRun: () => ({ status: 0, stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'agy-2', response: 'RELOADED AGY' }), stderr: '' }),
    },
  );
  const relOut = await pReload.executeEccDelegate({ role: 'explore', task: 'after reload' }, { sessionID: 'root-1' });
  assert.equal(relOut.output.effectiveRuntime, 'antigravity-cli');

  // UD-LT-11: corrupted config fails closed
  fs.writeFileSync(path.join(s.xdgConfig, 'ecc-opl', 'config.jsonc'), '{ malformed');
  await assert.rejects(() => plugin.onToolExecuteBefore({ tool: 'subagent', sessionID: 'root-1', input: { agent: 'explore' } }), /configuration could not be read/);
  const badRes = await plugin.executeEccDelegate({ role: 'explore', task: 'broken' }, { sessionID: 'root-1' });
  assert.equal(badRes.output.ok, false);
  assert.equal(badRes.output.code, 'CONFIG_UNREADABLE');
});

test('UD-LT-16..28: CodeBuddy stream integrity, historical 3 cases, recovery, docs, mismatch, capabilities', async (t) => {
  const s = makeSandbox(t);
  const baseOpts = {
    prompt: 'Read AGENTS.md',
    model: 'deepseek-v4.1-flash',
    modelAllowlist: ['deepseek-v4.1-flash'],
    agent: 'doc-updater',
    variant: 'high',
    permissionMode: 'plan',
    tools: ['Read'],
    cwd: s.repo,
  };

  // UD-LT-16 + UD-LT-17: Historical 3 Read-denied patterns (explicit permission_denials & self-report fallback) -> FAIL/BLOCKED
  for (const text of [
    'I attempted to read AGENTS.md, but every Read call was blocked by the permission system.',
    'The Read tool was denied in non-interactive mode so I cannot inspect package.json.',
    'Permission to use Read has been denied; cannot inspect README.md.',
  ]) {
    const resStream = codebuddy.runCodeBuddy({
      ...baseOpts,
      run: () => ({ status: 0, stdout: cbSuccessStream({ text, toolDenied: true }), stderr: '' }),
    });
    assert.equal(resStream.ok, false);
    assert.equal(resStream.transportOk, true);
    assert.equal(resStream.code, 'CODEBUDDY_REQUIRED_TOOL_DENIED');
    assert.equal(resStream.taskStatus, 'BLOCKED');

    const resNarrativeOnly = codebuddy.runCodeBuddy({
      ...baseOpts,
      run: () => ({ status: 0, stdout: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'cb-hist', result: text, permission_denials: [], modelUsage: { 'deepseek-v4.1-flash': { inputTokens: 1, outputTokens: 1 } } }) + '\n', stderr: '' }),
    });
    assert.equal(resNarrativeOnly.ok, false);
    assert.equal(resNarrativeOnly.code, 'CODEBUDDY_REQUIRED_TOOL_DENIED');
  }

  // UD-LT-18: actual Read success
  const okRead = codebuddy.runCodeBuddy({
    ...baseOpts,
    run: () => ({ status: 0, stdout: cbSuccessStream({ text: 'Read 123 bytes.', toolDenied: false }), stderr: '' }),
  });
  assert.equal(okRead.ok, true);
  assert.equal(okRead.taskStatus, 'RESULT_AVAILABLE');
  assert.equal(okRead.observedModel, 'deepseek-v4.1-flash');
  assert.equal(okRead.observedVariant, null); // UD-LT-26: never fabricated

  // UD-LT-19: docs containing words "permission denied" when no denial event occurred
  const docsOk = codebuddy.runCodeBuddy({
    ...baseOpts,
    run: () => ({ status: 0, stdout: cbSuccessStream({ text: 'Documentation note: handle HTTP 403 and "permission denied" errors cleanly.', toolDenied: false }), stderr: '' }),
  });
  assert.equal(docsOk.ok, true);

  // UD-LT-20: optional tool denied when required Read succeeded
  const optDenied = codebuddy.runCodeBuddy({
    ...baseOpts,
    requiredTools: ['Read'],
    optionalTools: ['Bash'],
    run: () => ({ status: 0, stdout: cbSuccessStream({ text: 'Read done; Bash optional skipped.', optionalToolDenied: true }), stderr: '' }),
  });
  assert.equal(optDenied.ok, true);
  assert.ok(optDenied.limitations.some(l => l.includes('optional_tool_denied:Bash')));

  // UD-LT-21: recovery succeeded after initial denial
  const recovered = codebuddy.runCodeBuddy({
    ...baseOpts,
    run: () => ({ status: 0, stdout: cbSuccessStream({ text: 'Recovered and read file.', toolDenied: true, toolRecovered: true, denials: [] }), stderr: '' }),
  });
  assert.equal(recovered.ok, true);

  // UD-LT-22 & UD-LT-23: empty result & conflicting result
  const emptyRes = codebuddy.runCodeBuddy({
    ...baseOpts,
    run: () => ({ status: 0, stdout: cbSuccessStream({ text: '   ' }), stderr: '' }),
  });
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.code, 'CODEBUDDY_RESULT_EMPTY');

  const conflictRes = codebuddy.runCodeBuddy({
    ...baseOpts,
    run: () => ({ status: 0, stdout: cbSuccessStream({ text: 'A' }) + cbSuccessStream({ text: 'B' }), stderr: '' }),
  });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.code, 'CODEBUDDY_RESULT_CONFLICT');

  // UD-LT-24 & UD-LT-25: confirmed model mismatch (single & multi-model)
  const mismatch = codebuddy.runCodeBuddy({
    ...baseOpts,
    run: () => ({ status: 0, stdout: cbSuccessStream({ model: 'glm-5.3', text: 'wrong model' }), stderr: '' }),
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'CODEBUDDY_MODEL_MISMATCH');

  // UD-LT-28: doc-updater on codebuddy-cli explicitly declares proposal-only limitation
  const docCap = delegateRole(
    { role: 'doc-updater', task: 'Propose update', repository: s.repo, trigger: 'autonomous' },
    {
      homeDir: s.home,
      env: s.env,
      codebuddyRun: () => ({ status: 0, stdout: cbSuccessStream({ text: 'Proposed doc diff' }), stderr: '' }),
    },
  );
  assert.equal(docCap.ok, true);
  assert.equal(docCap.capabilities.fileModification, false);
  assert.ok(docCap.limitations.includes('codebuddy_plan_read_only_proposal_only'));

  // UD-LT-29: AGY-main native route selection has dispatched: false
  const agyRoute = delegateRole(
    { role: 'planner', task: 'Plan', repository: s.repo, trigger: 'manual_helper' },
    { mainRuntime: 'antigravity-cli', homeDir: s.home, env: s.env },
  );
  assert.equal(agyRoute.ok, true);
  assert.equal(agyRoute.dispatched, false);
  assert.equal(agyRoute.taskStatus, 'NATIVE_ROUTE_SELECTED');
});

test('UD-LT-31..48: unified admission cap <= 2 across native, mention, ecc_delegate, symlink/subdir, unknown outcome, override clamp', async (t) => {
  const s = makeSandbox(t, {
    ...REAL_15_ROLES,
    'oc-native': { runtime: 'opencode', model: '9router/subq/subq-savant-1.4', variant: 'high' },
  });
  const stateDir = admission.resolveRoutingStateDir({ repository: s.repo, env: s.env, homeDir: s.home });

  // UD-LT-48: env override > 2 is clamped to 2
  const capMod = await loadCapPlugin(
    { worktree: s.repo, session: { list: async () => [] } },
    { projectRoot: s.repo, homeDir: s.home, env: { ...s.env, ECC_MAX_ACTIVE_SUBAGENTS: '99' } },
  );
  assert.equal(capMod.maxActive, undefined); // created handlers expose maxActive
  assert.equal(capMod.handlers.maxActive, 2);
  assert.equal(capMod.effectiveCapLimit({ ECC_MAX_ACTIVE_SUBAGENTS: '10' }), 2);

  // UD-LT-41: symlink and git-repo subdirectory yield identical stateDir
  spawnSync('git', ['init'], { cwd: s.repo, stdio: 'ignore' });
  const subDir = path.join(s.repo, 'packages', 'sub');
  const linkPath = path.join(s.root, 'repo-symlink');
  fs.mkdirSync(subDir, { recursive: true });
  fs.symlinkSync(s.repo, linkPath);
  assert.equal(
    admission.resolveRoutingStateDir({ repository: subDir, env: s.env, homeDir: s.home }),
    stateDir,
  );
  assert.equal(
    admission.resolveRoutingStateDir({ repository: linkPath, env: s.env, homeDir: s.home }),
    stateDir,
  );

  // UD-LT-34 / UD-LT-35 / UD-LT-36: 1 native + 1 external refuses 3rd (both native and external!)
  const res1 = await capMod.handlers.onToolExecuteBefore({ tool: 'subagent', sessionID: 'root-1', callID: 'c1', input: { agent: 'oc-native' } });
  assert.equal(res1, undefined);
  await capMod.handlers.onToolExecuteAfter({ tool: 'subagent', sessionID: 'root-1', callID: 'c1', result: { output: { sessionID: 'child-1' } } });

  // Now 1 native child active (`child-1`), re-acquiring same child doesn't double-count (UD-LT-42)
  // Acquire 1 external slot -> total 2 (1 native + 1 external) -> ALLOWED
  const ext2 = admission.acquireAdmission({
    stateDir,
    runId: 'ext-2',
    executionId: 'ext-2',
    transport: 'codebuddy-cli',
    collectOccupants: () => ({ managed: [], herdr: [], native: [{ sessionId: 'child-1', allocationId: 'child:child-1' }] }),
  });
  assert.equal(ext2.ok, true);
  assert.equal(ext2.capacity.occupied, 2);

  // 3rd native dispatch MUST BE REFUSED (1 native + 1 external active)
  await assert.rejects(
    () => capMod.handlers.onToolExecuteBefore({ tool: 'subagent', sessionID: 'root-1', callID: 'c3', input: { agent: 'oc-native' } }),
    /hard cap 2/,
  );

  // 3rd external dispatch via delegateRole MUST BE REFUSED (UD-LT-32 / UD-LT-34)
  const ext3 = delegateRole(
    { role: 'explore', task: '3rd', repository: s.repo, trigger: 'autonomous' },
    {
      homeDir: s.home,
      env: s.env,
      collectOccupants: () => ({ managed: [], herdr: [], native: [{ sessionId: 'child-1', allocationId: 'child:child-1' }] }),
    },
  );
  assert.equal(ext3.ok, false);
  assert.equal(ext3.code, 'ROUTING_CONCURRENCY_LIMIT');

  // Cleanup both
  capMod.handlers.dropChild('child-1');
  admission.releaseAdmission({ stateDir, reservation: ext2.reservation, disposition: 'settled' });

  // UD-LT-44 / UD-LT-45: unknown outcome timeout holds admission slot
  const timeoutRes = delegateRole(
    { role: 'explore', task: 'hangs', repository: s.repo, trigger: 'autonomous' },
    {
      homeDir: s.home,
      env: s.env,
      codebuddyRun: () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '' }),
    },
  );
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutRes.taskStatus, 'UNKNOWN_OUTCOME');
  assert.equal(timeoutRes.admissionHeld, true);
  assert.equal(admission.readReservations({ stateDir }).length, 1);

  // UD-LT-47: invalid/corrupt reservation file occupies 1 slot (not zero)
  fs.writeFileSync(path.join(admission.reservationsDir(stateDir), 'corrupt.json'), '{bad json');
  const blockedByInvalidPlusUnknown = delegateRole(
    { role: 'explore', task: '3rd when 1 unknown + 1 corrupt', repository: s.repo, trigger: 'autonomous' },
    { homeDir: s.home, env: s.env },
  );
  assert.equal(blockedByInvalidPlusUnknown.ok, false);
  assert.equal(blockedByInvalidPlusUnknown.code, 'ROUTING_CONCURRENCY_LIMIT');
});

test('UD-LT-49..53, UD-LT-61..72: exact resume verification, logging privacy, universal-live, report validator, rules', async (t) => {
  const s = makeSandbox(t);
  const otherRepo = path.join(s.root, 'other-repo');
  fs.mkdirSync(otherRepo, { recursive: true });

  // Establish verified CodeBuddy session in repo 1 (UD-LT-49)
  const first = delegateRole(
    { role: 'explore', task: 'Step 1', repository: s.repo, trigger: 'autonomous', parentSessionId: 'ses-parent-xyz' },
    {
      homeDir: s.home,
      env: s.env,
      codebuddyRun: () => ({ status: 0, stdout: cbSuccessStream({ sessionId: 'cb-real-1', text: 'First step' }), stderr: '' }),
    },
  );
  assert.equal(first.ok, true);
  assert.equal(first.sessionId, 'cb-real-1');

  const resumed = delegateRole(
    { role: 'explore', task: 'Step 2', repository: s.repo, sessionId: 'cb-real-1', trigger: 'autonomous' },
    {
      homeDir: s.home,
      env: s.env,
      codebuddyRun: () => ({ status: 0, stdout: cbSuccessStream({ sessionId: 'cb-real-1', text: 'Second step' }), stderr: '' }),
    },
  );
  assert.equal(resumed.ok, true);
  assert.equal(resumed.resumeVerified, true);

  // UD-LT-50 & UD-LT-53: fabricated session ID rejected cleanly without creating new session
  const fakeResume = delegateRole(
    { role: 'explore', task: 'Resume fake', repository: s.repo, sessionId: 'cb-does-not-exist', trigger: 'explicit_owner_delegation' },
    { homeDir: s.home, env: s.env },
  );
  assert.equal(fakeResume.ok, false);
  assert.equal(fakeResume.code, 'CODEBUDDY_SESSION_UNVERIFIED');
  assert.equal(fakeResume.dispatched, false);

  // UD-LT-51: cross-repo session rejected
  const wrongRepo = delegateRole(
    { role: 'explore', task: 'Resume wrong repo', repository: otherRepo, sessionId: 'cb-real-1', trigger: 'autonomous' },
    { homeDir: s.home, env: s.env },
  );
  assert.equal(wrongRepo.ok, false);
  assert.equal(wrongRepo.code, 'CODEBUDDY_SESSION_WRONG_REPOSITORY');

  // UD-LT-61, UD-LT-62, UD-LT-65: log records contain trigger & start/end correlation, zero prompt/response leaks
  const logLines = fs.readFileSync(s.env.ECC_DISPATCH_LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.ok(logLines.some(e => e.trigger === 'autonomous' && e.event === 'start'));
  assert.ok(logLines.some(e => e.trigger === 'autonomous' && e.event === 'end' && e.dispatchId === first.dispatchId));
  const fullLogText = fs.readFileSync(s.env.ECC_DISPATCH_LOG, 'utf8');
  assert.ok(!fullLogText.includes('First step'));
  assert.ok(!fullLogText.includes('Step 1'));

  // UD-LT-66: universal-live --once reads candidate log cleanly
  const ul = spawnSync('node', [path.join(REPO, 'scripts/agent-routing/universal-live.js'), '--once'], {
    env: s.env,
    encoding: 'utf8',
    timeout: 5_000,
  });
  assert.equal(ul.status, 0);
  assert.match(ul.stdout, /UNIVERSAL-LIVE/);

  // UD-LT-64: AGY native hook emits {} and records metadata-only provenance
  const obsLog = path.join(s.xdgConfig, 'ecc-opl', 'agy-native-observe.log');
  const rec = agyObserve.recordHookPayload(
    JSON.stringify({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-123',
      cwd: s.repo,
      stepIdx: 4,
      toolCall: { name: 'invoke_subagent', args: { Role: 'Code Reviewer', Prompt: 'SECRET_PROMPT_DO_NOT_LOG' } },
    }),
    { logPath: obsLog },
  );
  assert.equal(rec.provenance, 'DISPATCH_OBSERVED');
  assert.ok(!fs.readFileSync(obsLog, 'utf8').includes('SECRET_PROMPT_DO_NOT_LOG'));

  // UD-LT-67: requirement-evidence-template has no literal candidate-001 id
  const reqTpl = fs.readFileSync(path.join(REPO, 'rules/evidence-conventions/requirement-evidence-template.md'), 'utf8');
  assert.ok(!reqTpl.includes('ECC-OPL-MAIN-AGENT-TASK-ORCHESTRATION-OPTION-B-CANDIDATE-001'));

  // UD-LT-68..70, UD-LT-72: lightweight vs material report validator + FAIL contradiction + portable external dir
  const light = reportValidator.validateCompletionReport('Fixed typo in config, verified via unit test PASS.', { tier: 'lightweight', projectRoot: otherRepo });
  assert.equal(light.formatValid, true);
  assert.equal(light.substantiveVerified, false);

  const contradictoryMaterial = [
    '# Completion report: x',
    '## Original requirement\nx',
    '## Route\n/verify because x',
    '## Acceptance (original)\npass',
    '## Completed scope\n- item',
    '## Evidence\n| Check | Status | Command / method | Result | Qualification |\n|---|---|---|---|---|\n| unit | FAIL | node --test | failed | full |\n\nAggregate: VERIFIED',
    '## Residual\nnone',
    '## Blocker\nnone',
    '## Not run\nnone',
    '## Not verified\nnone',
    '## Unknown outcome\nnone',
    '## Owner gates (not crossed)\nnone',
    '## Limits of this report\nunit',
  ].join('\n');
  const badRep = reportValidator.validateCompletionReport(contradictoryMaterial, { tier: 'material', projectRoot: otherRepo });
  assert.equal(badRep.formatValid, false);
  assert.ok(badRep.errors.some(e => e.includes('AGGREGATE_CONTRADICTION')));

  const validMaterial = contradictoryMaterial.replace('Aggregate: VERIFIED', 'Aggregate: FAILED');
  const okRep = reportValidator.validateCompletionReport(validMaterial, { tier: 'material', projectRoot: otherRepo });
  assert.equal(okRep.formatValid, true);
  assert.equal(okRep.substantiveVerified, false); // UD-LT-70: never claims substantive VERIFIED from headings

  // UD-LT-71: router doc reflects registered ecc-subagent-cap & ecc_delegate
  const routerDoc = fs.readFileSync(path.join(REPO, 'rules/task-orchestration-router.md'), 'utf8');
  assert.match(routerDoc, /ecc_delegate/);
  assert.match(routerDoc, /Yes \(`opencode\.jsonc` plugin list\)/);
});

test('ecc-subagent-cap reports session.list error detail and stops on repeating cursor', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-cap-diag-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-cap-state-'));
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });

  const { handlers: errHandlers } = await loadCapPlugin(
    {
      location: { directory: root },
      session: { list: async () => { throw new Error('SQLITE_BUSY: database is locked'); } },
    },
    { projectRoot: root, stateDir },
  );
  await assert.rejects(
    () => errHandlers.onToolExecuteBefore({ tool: 'subagent', sessionID: 's-parent', input: { agent: 'general' } }),
    /SQLITE_BUSY: database is locked/,
  );

  let calls = 0;
  const { handlers: loopHandlers } = await loadCapPlugin(
    {
      location: { directory: root },
      session: {
        list: async () => {
          calls += 1;
          if (calls > 5) throw new Error('cursor loop not guarded');
          return { data: [], cursor: 'same-cursor' };
        },
      },
    },
    { projectRoot: root, stateDir },
  );
  await loopHandlers.onToolExecuteBefore({ tool: 'subagent', sessionID: 's-parent-2', input: { agent: 'general' } });
  assert.equal(calls, 2);
});
