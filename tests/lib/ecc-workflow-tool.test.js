'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const REPO_ROOT = path.resolve(__dirname, '../..');
const PLUGIN_URL = pathToFileURL(path.join(REPO_ROOT, '.opencode/plugins/ecc-mention-routing.js')).href;

test('ecc-mention-routing registers ecc_workflow alongside ecc_delegate and loads real workflow commands', async () => {
  const mod = await import(PLUGIN_URL);
  const plugin = mod.default;
  const registered = new Map();
  const mockCtx = {
    directory: REPO_ROOT,
    tool: {
      async transform(fn) {
        fn({
          add(toolDef) {
            registered.set(toolDef.name, toolDef);
          },
        });
      },
      hook() {},
    },
    session: {
      hook() {},
      async get({ sessionID }) {
        if (sessionID === 'child-sid') return { parentID: 'root-sid' };
        return {};
      },
    },
  };

  await plugin.setup(mockCtx);
  assert.ok(registered.has('ecc_delegate'), 'ecc_delegate must remain registered');
  assert.ok(registered.has('ecc_workflow'), 'ecc_workflow must be registered');

  const wf = registered.get('ecc_workflow');

  // 1. direct route
  const directRes = await wf.execute({ command: 'direct', reason: 'single typo fix' }, { sessionID: 'direct-only-sid' });
  assert.equal(directRes.output.ok, true);
  assert.equal(directRes.output.command, 'direct');
  assert.equal(directRes.output.loadedFrom, null);
  assert.ok(globalThis.__eccWorkflowLoadedSessions?.has('direct-only-sid'), 'direct route must mark session as loaded to suppress missing-state nag');

  // 2. loads ui-ux-gate command contract straight into tool_result
  const gateRes = await wf.execute({ command: 'ui-ux-gate', reason: 'verify rendered table page' }, { sessionID: 'root-sid' });
  assert.equal(gateRes.output.ok, true);
  assert.equal(gateRes.output.command, 'ui-ux-gate');
  assert.match(gateRes.output.loadedFrom, /ui-ux-gate\.md$/);
  assert.match(gateRes.content, /PASS_PARTIAL/);
  assert.match(gateRes.content, /UNENFORCED/);

  // 3. invalid command fails closed
  const badRes = await wf.execute({ command: 'nonexistent-cmd', reason: 'bad' }, { sessionID: 'root-sid' });
  assert.equal(badRes.output.ok, false);
  assert.equal(badRes.output.code, 'INVALID_WORKFLOW_COMMAND');

  // 4. child session recursion denied
  const childRes = await wf.execute({ command: 'tdd', reason: 'child attempt' }, { sessionID: 'child-sid' });
  assert.equal(childRes.output.ok, false);
  assert.equal(childRes.output.code, 'RECURSION_DENIED');

  // 5. full 15-workflow catalog parity + direct
  const fs = require('node:fs');
  const catalog = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'rules/workflow-routing-catalog.json'), 'utf8'));
  const enumSet = new Set(wf.input.properties.command.enum);
  assert.ok(enumSet.has('direct'), 'enum must include direct');
  for (const entry of catalog.workflows) {
    const cmdName = entry.command.replace(/^\//, '');
    assert.ok(enumSet.has(cmdName), `enum missing catalog workflow: ${cmdName}`);
  }
  assert.equal(enumSet.size, catalog.workflows.length + 1, 'enum must match 15 workflows + direct exactly');

  // 6. loaded session marker set to suppress missing-state nag loop
  assert.ok(globalThis.__eccWorkflowLoadedSessions?.has('root-sid'), 'root-sid must be recorded as loaded');

  // 7. OPENCODE_CONFIG_DIR respected when project/repo commands absent
  const os = require('node:os');
  const tmpCfg = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-wf-cfg-'));
  const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-wf-proj-'));
  try {
    fs.mkdirSync(path.join(tmpCfg, 'commands'), { recursive: true });
    fs.writeFileSync(path.join(tmpCfg, 'commands', 'typography.md'), '# custom typo marker\n', 'utf8');
    const prevCfg = process.env.OPENCODE_CONFIG_DIR;
    process.env.OPENCODE_CONFIG_DIR = tmpCfg;
    try {
      const reg2 = new Map();
      await plugin.setup({
        directory: tmpProj,
        tool: { async transform(fn) { fn({ add(t) { reg2.set(t.name, t); } }); }, hook() {} },
        session: { hook() {}, async get() { return {}; } },
      });
      const r2 = await reg2.get('ecc_workflow').execute({ command: 'typography', reason: 'override check' }, { sessionID: 's2' });
      assert.equal(r2.output.ok, true);
      assert.ok(r2.output.loadedFrom.endsWith(path.join('commands', 'typography.md')));
    } finally {
      if (prevCfg === undefined) delete process.env.OPENCODE_CONFIG_DIR;
      else process.env.OPENCODE_CONFIG_DIR = prevCfg;
    }
  } finally {
    fs.rmSync(tmpCfg, { recursive: true, force: true });
    fs.rmSync(tmpProj, { recursive: true, force: true });
  }
});
