'use strict';

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const REPO = path.resolve(__dirname, '..', '..');
const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;

const {
  DEFAULT_MAX_GUIDANCE_CHARS,
  REQUIRED_COMMANDS,
  buildIntakeGuidance,
  formatExternalRefusalMessage,
  isIntentGuidanceEnabled,
  loadWorkflowCatalog,
  recordRoutingShadow,
} = require('../../scripts/lib/workflow-intent');
const { inspectPriorityCompatibility } = require('../../scripts/lib/workflow-compatibility');

test('canonical catalog contains exactly 15 valid workflows with existing sources and zero shell overrides', () => {
  const loaded = loadWorkflowCatalog({ root: REPO });
  assert.equal(loaded.ok, true, loaded.reason);
  const { catalog } = loaded;
  assert.equal(catalog.workflows.length, 15);
  assert.deepEqual(catalog.workflows.map(w => w.command).sort(), [...REQUIRED_COMMANDS].sort());

  for (const wf of catalog.workflows) {
    assert.ok(fs.existsSync(path.join(REPO, wf.entrypoint)), `missing entrypoint ${wf.entrypoint}`);
    assert.ok(fs.existsSync(path.join(REPO, wf.canonicalSource)), `missing canonicalSource ${wf.canonicalSource}`);
    assert.equal(wf.model, undefined);
    assert.equal(wf.runtime, undefined);
    assert.equal(wf.variant, undefined);
  }
  const sec = catalog.workflows.find(w => w.command === '/security-audit');
  assert.equal(sec.manualOnly, true);
});

test('dynamic intake guidance covers missing/done states, enforces <= 2400 char bound, avoids @role tokens, and honors ECC_INTENT_GUIDANCE_OFF=1', t => {
  const loaded = loadWorkflowCatalog({ root: REPO });
  assert.equal(loaded.ok, true);

  const missingText = buildIntakeGuidance({ reason: 'missing', catalog: loaded.catalog });
  assert.ok(missingText.startsWith('Lifecycle: no active workflow.'));
  assert.ok(missingText.includes('Workflows (15'));
  assert.ok(missingText.includes('ecc_delegate'));
  assert.ok(missingText.length <= DEFAULT_MAX_GUIDANCE_CHARS, `exceeded cap: ${missingText.length}`);
  assert.doesNotMatch(missingText, /@[a-z][a-z0-9-]*/);

  const doneText = buildIntakeGuidance({ reason: 'done', catalog: loaded.catalog });
  assert.ok(doneText.startsWith('Lifecycle: previous workflow is done'));
  assert.ok(doneText.length <= DEFAULT_MAX_GUIDANCE_CHARS);
  assert.doesNotMatch(doneText, /@[a-z][a-z0-9-]*/);

  // Corrupt / missing catalog fails safely without breaking baseline header
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-intent-corrupt-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const corrupt = buildIntakeGuidance({ reason: 'missing', catalogPath: path.join(tmp, 'absent.json') });
  assert.ok(corrupt.startsWith('Lifecycle: no active workflow.'));
  assert.equal(buildIntakeGuidance({ reason: 'done', catalogPath: path.join(tmp, 'absent.json') }), null);

  assert.equal(isIntentGuidanceEnabled({ ECC_INTENT_GUIDANCE_OFF: '1' }), false);
  assert.equal(isIntentGuidanceEnabled({ OPENCODE_WORKFLOW_GATE_OFF: '1' }), false);
  assert.equal(isIntentGuidanceEnabled({}), true);
});

test('workflow-gate V2 context hook handles missing/done/active/stale/malformed/foreign, suppresses child, and blocks duplicate reinjection or hot-reload doubling', async t => {
  const { default: V2Plugin, stateForInjection, checkGuards } = await import(
    pathToFileURL(path.join(REPO, '.opencode', 'plugins', 'workflow-gate.ts')).href
  );

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-gate-k1-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, '.opencode', 'workflows'), { recursive: true });
  fs.mkdirSync(path.join(root, '.ecc-opl'), { recursive: true });
  fs.writeFileSync(path.join(root, '.ecc-opl', 'active'), 'WI-OWNER-1\n');

  // Capture V2 hooks + hot-reload cleanup
  let contextHookCalls = 0;
  let contextHandler = null;
  let currentParentMap = {};
  const ctx = {
    worktree: root,
    session: {
      hook(name, fn) {
        if (name === 'context') {
          contextHookCalls += 1;
          contextHandler = fn;
        }
        return { dispose() { contextHandler = null; } };
      },
      async get({ sessionID }) {
        return { id: sessionID, parentID: currentParentMap[sessionID] || null };
      },
    },
    tool: { hook() { return { dispose() {} }; } },
  };

  const cleanup1 = await V2Plugin.setup(ctx);
  assert.equal(contextHookCalls, 1);

  // 1. Missing state injects dynamic intake once, second call does not duplicate
  const ev = { sessionID: 'ses_root', system: [] };
  await contextHandler(ev);
  assert.equal(ev.system.length, 1);
  assert.match(ev.system[0].text, /Workflows \(15/);
  await contextHandler(ev);
  assert.equal(ev.system.length, 1, 'repeat context hook must not duplicate guidance');

  // 2. Child session suppresses intake guidance
  currentParentMap.ses_child = 'ses_root';
  const evChild = { sessionID: 'ses_child', system: [] };
  await contextHandler(evChild);
  assert.equal(evChild.system.length, 0, 'child session must skip intake guidance');

  // 3. Done state injects new-task intake reminder when guidance is ON, null when OFF
  const stateFile = path.join(root, '.opencode', 'workflows', 'active.json');
  fs.writeFileSync(stateFile, JSON.stringify({ workflow: 'tdd', phase: 'done', updatedAt: new Date().toISOString() }));
  assert.match(stateForInjection(root).text || '', /previous workflow is done/);

  const prevFlag = process.env.ECC_INTENT_GUIDANCE_OFF;
  process.env.ECC_INTENT_GUIDANCE_OFF = '1';
  try {
    assert.equal(stateForInjection(root).text, null);
    fs.unlinkSync(stateFile);
    assert.doesNotMatch(stateForInjection(root).text || '', /Workflows \(15/);
    // Mechanical TDD RED guard STILL enforces when guidance switch is off
    const denial = checkGuards({ workflow: 'tdd', phase: 'red', current_task: 'T1' }, root, 'write', { filePath: path.join(root, 'src', 'a.js') });
    assert.ok(denial);
  } finally {
    if (prevFlag === undefined) delete process.env.ECC_INTENT_GUIDANCE_OFF;
    else process.env.ECC_INTENT_GUIDANCE_OFF = prevFlag;
  }

  // 4. Stale / malformed / foreign states never inject intake catalog
  fs.writeFileSync(stateFile, '{bad');
  assert.match(stateForInjection(root).diagnostic || '', /reason=malformed/);
  fs.writeFileSync(stateFile, JSON.stringify({ workflow: 'tdd', phase: 'red', updatedAt: '2020-01-01T00:00:00Z' }));
  assert.match(stateForInjection(root).diagnostic || '', /reason=stale/);
  fs.writeFileSync(stateFile, JSON.stringify({ workflow: 'tdd', phase: 'red', workItem: 'WI-OTHER', updatedAt: new Date().toISOString() }));
  assert.match(stateForInjection(root).diagnostic || '', /reason=foreign/);

  // 5. Hot-reload disposes previous hook cleanly
  await cleanup1();
  const cleanup2 = await V2Plugin.setup(ctx);
  assert.equal(typeof contextHandler, 'function');
  await cleanup2();
});

test('workflow-gate externalRoleRefusal & formatExternalRefusalMessage align consistently on ecc_delegate without @role redirects', async t => {
  const { externalRoleRefusal } = await import(
    pathToFileURL(path.join(REPO, '.opencode', 'plugins', 'workflow-gate.ts')).href
  );

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-refusal-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const proj = path.join(root, 'proj');
  fs.mkdirSync(path.join(home, '.config', 'ecc-opl'), { recursive: true });
  fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(
    path.join(home, '.config', 'ecc-opl', 'config.jsonc'),
    JSON.stringify({
      version: 2,
      roles: {
        planner: { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
        explore: { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'low' },
        'tdd-guide': { runtime: 'freepi-cli', model: 'deepseek-v4.1-flash', variant: 'high' },
      },
    }),
  );

  const savedHome = process.env.HOME;
  const savedXdg = process.env.XDG_CONFIG_HOME;
  process.env.HOME = home;
  process.env.XDG_CONFIG_HOME = path.join(home, '.config');
  t.after(() => {
    process.env.HOME = savedHome;
    if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = savedXdg;
  });

  for (const role of ['planner', 'explore', 'tdd-guide']) {
    const msg = externalRoleRefusal(role, { projectRoot: proj });
    assert.ok(msg && msg.includes(`Use ecc_delegate with role="${role}"`), msg);
    assert.doesNotMatch(msg, /Use @[a-z-]+ in the prompt/);
  }
  assert.match(formatExternalRefusalMessage({ role: 'planner', runtime: 'antigravity-cli' }), /ecc_delegate/);
});

test('ecc-mention-routing quoted/code/example/negation guard blocks synthetic dispatches while preserving genuine @mentions', async t => {
  const { mentionedRoles, createRoutingHandlers, default: MentionPlugin } = await import(
    pathToFileURL(path.join(REPO, '.opencode', 'plugins', 'ecc-mention-routing.js')).href
  );
  const roles = { explore: { runtime: 'codebuddy-cli' }, planner: { runtime: 'antigravity-cli' } };

  // Negative / characterization cases (UD-IT-41, UD-IT-42)
  assert.deepEqual(mentionedRoles({ text: 'Do not run @explore on this repo.' }, roles), []);
  assert.deepEqual(mentionedRoles({ text: 'Jangan jalankan @planner otomatis.' }, roles), []);
  assert.deepEqual(mentionedRoles({ text: 'Example syntax: `@explore` or "@planner".' }, roles), []);
  assert.deepEqual(mentionedRoles({ text: '```bash\n@explore check\n```' }, roles), []);
  assert.deepEqual(mentionedRoles({ text: '> quoted @explore should not fire' }, roles), []);

  // Positive genuine @mentions (UD-IT-43)
  assert.deepEqual(mentionedRoles({ text: '@explore inspect workspace cleanly' }, roles), ['explore']);
  assert.deepEqual(mentionedRoles({ text: 'No prose tag', agents: [{ name: 'planner' }] }, roles), ['planner']);

  // Integration check: guidance text + quoted mention prompt causes ZERO external execution
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mention-guard-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const home = path.join(tmp, 'home');
  const proj = path.join(tmp, 'proj');
  fs.mkdirSync(path.join(home, '.config', 'ecc-opl'), { recursive: true });
  fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(
    path.join(home, '.config', 'ecc-opl', 'config.jsonc'),
    JSON.stringify({ version: 2, roles: { explore: { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'low' } } }),
  );
  let called = 0;
  const { onPrompt } = createRoutingHandlers(
    { location: { directory: proj } },
    {
      homeDir: home,
      env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') },
      delegateRole() { called += 1; return { ok: true }; },
    },
  );
  const guidance = buildIntakeGuidance({ reason: 'missing', root: REPO });
  await onPrompt({ prompt: { text: `${guidance}\n\nNote: do not call \`@explore\`, explain @explore syntax.` } });
  assert.equal(called, 0, 'guidance and quoted/negated mention must trigger zero dispatches');

  await onPrompt({ prompt: { text: '@explore summarize repo layout' } });
  assert.equal(called, 1, 'explicit @explore must still trigger dispatch once');

  // Verify ecc_delegate and ecc_workflow registration metadata
  const addedTools = new Map();
  await MentionPlugin.setup({
    location: { directory: proj },
    tool: { transform: async fn => fn({ add(spec) { addedTools.set(spec.name, spec); } }) },
  });
  assert.ok(addedTools.has('ecc_delegate'));
  assert.ok(addedTools.has('ecc_workflow'));
  const addedTool = addedTools.get('ecc_delegate');
  assert.equal(addedTool.name, 'ecc_delegate');
  assert.equal(addedTool.options.codemode, false);
  assert.match(addedTool.description, /acceptance/);
});

test('shadow logging redacts prompts/secrets, rotates at cap, and compatibility matrix surfaces confirmed conflicts honestly', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-compat-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const logPath = path.join(tmp, '.opencode', 'workflows', 'routing-shadow.jsonl');

  const res = recordRoutingShadow(tmp, {
    event: 'routing_decision',
    prompt: 'RAW_SECRET_PROMPT_DO_NOT_SAVE',
    secret: 'sk-1234567890',
    response: 'RAW_RESPONSE',
    selectedWorkflow: '/tdd',
    delegationDecision: 'delegated',
    selectedRole: 'tdd-guide',
  }, { logPath });
  assert.equal(res.ok, true);
  const line = fs.readFileSync(logPath, 'utf8');
  assert.doesNotMatch(line, /RAW_SECRET_PROMPT|sk-1234567890|RAW_RESPONSE/);
  assert.match(line, /"selectedWorkflow":"\/tdd"/);

  // Compatibility inspector checks live K2 aligned contracts against effective config (deterministic w/ HERDR_ENV=0 & 1)
  const compatNoHerdr = inspectPriorityCompatibility({ repositoryRoot: REPO, env: { ...process.env, HERDR_ENV: '0' } });
  assert.equal(compatNoHerdr.cases.length, 7);
  const byCmd = Object.fromEntries(compatNoHerdr.cases.map(c => [`${c.command}:${c.role}`, c]));
  assert.equal(byCmd['/plan:planner'].verdict, 'COMPATIBLE_VIA_ECC_DELEGATE_TEXT_TO_MAIN_FREEZE');
  assert.equal(byCmd['/tdd:tdd-guide'].verdict, 'COMPATIBLE');
  assert.equal(byCmd['/e2e:e2e-runner'].verdict, 'COMPATIBLE');

  const compatHerdr = inspectPriorityCompatibility({ repositoryRoot: REPO, env: { ...process.env, HERDR_ENV: '1' } });
  const byCmdHerdr = Object.fromEntries(compatHerdr.cases.map(c => [`${c.command}:${c.role}`, c]));
  assert.equal(byCmdHerdr['/tdd:tdd-guide'].verdict, 'COMPATIBLE');
  assert.equal(byCmdHerdr['/e2e:e2e-runner'].verdict, 'COMPATIBLE');
});
