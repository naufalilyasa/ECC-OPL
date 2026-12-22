'use strict';

/**
 * Isolated real-binary OpenCode v2.6.6 integration test for candidate
 * `ecc_delegate`, `ecc-mention-routing.js`, and `ecc-subagent-cap.js`.
 *
 * Uses a disposable temp OPENCODE_CONFIG_DIR, `:memory:` OpenCode DB, a local
 * loopback SSE mock OpenAI server, and a mock `codebuddy` binary on PATH.
 * Never modifies ~/.config/opencode or ~/.config/ecc-opl and makes zero paid
 * provider calls.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');

function hasOpenCodeBinary() {
  try {
    const r = require('node:child_process').spawnSync('opencode', ['--version'], { encoding: 'utf8', timeout: 3000 });
    return r.status === 0;
  } catch {
    return false;
  }
}

function startMockLlm(scenarioMode) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      requests.push(parsed);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const send = obj => res.write(`data: ${JSON.stringify(obj)}\n\n`);
      const hasTools = Array.isArray(parsed.tools) && parsed.tools.length > 0;
      const toolMsgs = (parsed.messages || []).filter(m => m.role === 'tool');

      if (hasTools && toolMsgs.length === 0) {
        const call = scenarioMode === 'native_subagent_refusal'
          ? { name: 'subagent', arguments: JSON.stringify({ agent: 'explore', prompt: 'blocked native' }) }
          : { name: 'ecc_delegate', arguments: JSON.stringify({ role: 'explore', task: 'Inspect layout cleanly' }) };
        send({
          id: 'chatcmpl-1',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'mock-model',
          choices: [{
            index: 0,
            delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_live_1', type: 'function', function: call }] },
            finish_reason: null,
          }],
        });
        send({ id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1, model: 'mock-model', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
      } else {
        const content = toolMsgs.length > 0
          ? `DONE:${toolMsgs[0].content.slice(0, 120)}`
          : 'Title';
        send({
          id: 'chatcmpl-2',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'mock-model',
          choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }],
        });
        send({ id: 'chatcmpl-2', object: 'chat.completion.chunk', created: 1, model: 'mock-model', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
      }
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, requests });
    });
  });
}

function runOpenCodeAsync(args, opts) {
  return new Promise((resolve, reject) => {
    const child = spawn('opencode', args, opts);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('opencode run timed out'));
    }, 15_000);
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', status => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
  });
}

test('REAL_RUNTIME isolated OpenCode v2.6.6 loads candidate ecc_delegate, executes codebuddy, catches Read denial, and refuses native subagent', { skip: !hasOpenCodeBinary() }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-oc-live-'));
  const home = path.join(root, 'home');
  const cfgDir = path.join(home, '.config', 'opencode');
  const eccCfgDir = path.join(home, '.config', 'ecc-opl');
  const stateDir = path.join(home, '.local', 'state');
  const dataDir = path.join(home, '.local', 'share');
  const binDir = path.join(root, 'bin');
  const repoDir = path.join(root, 'workrepo');

  for (const d of [cfgDir, path.join(cfgDir, 'plugins'), eccCfgDir, stateDir, dataDir, binDir, repoDir]) {
    fs.mkdirSync(d, { recursive: true });
  }
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  // Symlink candidate plugins & repo scripts into isolated OPENCODE_CONFIG_DIR
  fs.symlinkSync(path.join(REPO, '.opencode/plugins/ecc-mention-routing.js'), path.join(cfgDir, 'plugins/ecc-mention-routing.js'));
  fs.symlinkSync(path.join(REPO, '.opencode/plugins/ecc-subagent-cap.js'), path.join(cfgDir, 'plugins/ecc-subagent-cap.js'));
  fs.symlinkSync(path.join(REPO, 'scripts'), path.join(cfgDir, 'scripts'));
  fs.symlinkSync(path.join(REPO, 'schemas'), path.join(cfgDir, 'schemas'));
  if (fs.existsSync(path.join(REPO, 'vendor'))) {
    fs.symlinkSync(path.join(REPO, 'vendor'), path.join(cfgDir, 'vendor'));
  }

  // Exact v2 15-role config (0/15 opencode)
  fs.writeFileSync(path.join(eccCfgDir, 'config.jsonc'), JSON.stringify({
    version: 2,
    roles: {
      explore: { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'low' },
      planner: { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
    },
  }, null, 2));

  // Mock codebuddy CLI shim in PATH
  const cbShim = path.join(binDir, 'codebuddy');
  fs.writeFileSync(cbShim, `#!/usr/bin/env node
const deny = process.env.MOCK_CB_DENY === '1';
const lines = [
  { type: 'system', subtype: 'init', session_id: 'cb-live-1', model: 'deepseek-v4.1-flash' },
  { type: 'assistant', session_id: 'cb-live-1', message: { model: 'deepseek-v4.1-flash', content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'README.md' } }] } },
  { type: 'user', session_id: 'cb-live-1', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', is_error: deny, content: deny ? 'Error: Permission to use Read has been denied.' : 'ok' }] } },
  { type: 'result', subtype: 'success', is_error: false, session_id: 'cb-live-1', result: deny ? 'Read denied.' : 'LIVE_CB_EXPLORE_OK', permission_denials: deny ? [{ tool_name: 'Read', tool_use_id: 'tu1', tool_input: { file_path: 'README.md' } }] : [], modelUsage: { 'deepseek-v4.1-flash': { inputTokens: 5, outputTokens: 5 } } }
];
for (const l of lines) process.stdout.write(JSON.stringify(l) + '\\n');
`, { mode: 0o755 });

  async function runScenario(scenarioMode, extraEnv = {}) {
    const mock = await startMockLlm(scenarioMode);
    fs.writeFileSync(path.join(cfgDir, 'opencode.json'), JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      default_agent: 'build',
      permission: { '*': 'allow' },
      providers: {
        mock: {
          name: 'Mock',
          package: '@ai-sdk/openai-compatible',
          settings: { baseURL: `http://127.0.0.1:${mock.port}/v1`, apiKey: 'mock-key' },
          models: {
            'mock-model': {
              name: 'Mock Model',
              limit: { context: 32000, output: 4096 },
              capabilities: { tools: true, input: ['text'], output: ['text'] },
            },
          },
        },
      },
      agent: { build: { model: 'mock/mock-model' } },
    }));
    try {
      const res = await runOpenCodeAsync(
        ['--standalone', 'run', '--auto', '--format', 'json', '--agent', 'build', '--model', 'mock/mock-model', 'Check repository without @mention'],
        {
          cwd: repoDir,
          env: {
            ...process.env,
            HOME: home,
            PATH: `${binDir}:${process.env.PATH}`,
            XDG_CONFIG_HOME: path.join(home, '.config'),
            XDG_STATE_HOME: stateDir,
            XDG_DATA_HOME: dataDir,
            OPENCODE_CONFIG_DIR: cfgDir,
            OPENCODE_DISABLE_PROJECT_CONFIG: '1',
            OPENCODE_DISABLE_CLAUDE_CODE: '1',
            OPENCODE_DB: ':memory:',
            ECC_DISPATCH_LOG: path.join(eccCfgDir, 'agy-main-dispatch.log'),
            ECC_MENTION_LOG: path.join(eccCfgDir, 'mention-routing.log'),
            ...extraEnv,
          },
        },
      );
      return { res, requests: mock.requests };
    } finally {
      mock.server.close();
    }
  }

  // 1) Autonomous ecc_delegate on plain prompt -> RESULT_AVAILABLE
  const s1 = await runScenario('autonomous_ok');
  assert.equal(s1.res.status, 0, s1.res.stderr);
  const buildReq = s1.requests.find(r => Array.isArray(r.tools) && r.tools.length > 0);
  assert.ok(buildReq, 'Expected LLM request with tools');
  assert.ok(buildReq.tools.some(tl => tl.function?.name === 'ecc_delegate'), 'ecc_delegate missing from LLM tool definitions');
  const toolReply = s1.requests.flatMap(r => r.messages || []).find(m => m.role === 'tool');
  assert.ok(toolReply);
  const parsedToolOut = JSON.parse(toolReply.content);
  assert.equal(parsedToolOut.ok, true);
  assert.equal(parsedToolOut.effectiveRuntime, 'codebuddy-cli');
  assert.equal(parsedToolOut.text, 'LIVE_CB_EXPLORE_OK');

  // 2) CodeBuddy Read denied -> CODEBUDDY_REQUIRED_TOOL_DENIED (BLOCKED)
  const s2 = await runScenario('autonomous_read_denied', { MOCK_CB_DENY: '1' });
  assert.equal(s2.res.status, 0, s2.res.stderr);
  const toolReplyDenied = s2.requests.flatMap(r => r.messages || []).find(m => m.role === 'tool');
  const parsedDenied = JSON.parse(toolReplyDenied.content);
  assert.equal(parsedDenied.ok, false);
  assert.equal(parsedDenied.code, 'CODEBUDDY_REQUIRED_TOOL_DENIED');
  assert.equal(parsedDenied.taskStatus, 'BLOCKED');

  // 3) Native subagent call on external role refused directing to ecc_delegate
  const s3 = await runScenario('native_subagent_refusal');
  assert.equal(s3.res.status, 0, s3.res.stderr);
  assert.match(s3.res.stdout, /Use ecc_delegate with role=\\"explore\\"/);
});
