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
  const directRes = await wf.execute({ command: 'direct', reason: 'single typo fix' }, { sessionID: 'root-sid' });
  assert.equal(directRes.output.ok, true);
  assert.equal(directRes.output.command, 'direct');
  assert.equal(directRes.output.loadedFrom, null);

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
});
