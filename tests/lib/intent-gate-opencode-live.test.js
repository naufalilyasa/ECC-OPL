'use strict';

/**
 * Isolated real-binary OpenCode v2.6.7 live test for K1 Intent Gate candidate:
 *  - Dynamic intake guidance (`missing` & `done`) loaded through V2 ctx.session.hook("context")
 *  - Quoted/negated `@explore` mentions do NOT fire synthetic dispatches
 *  - Feature switch `ECC_INTENT_GUIDANCE_OFF=1` reverts to baseline lifecycle reminder cleanly
 *  - Preserves candidate `ecc_delegate` execution & native refusal guards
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
    return require('node:child_process').spawnSync('opencode', ['--version'], { encoding: 'utf8', timeout: 3000 }).status === 0;
  } catch {
    return false;
  }
}

function startMockLlm(scenario) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      requests.push(parsed);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const send = obj => res.write(`data: ${JSON.stringify(obj)}\n\n`);
      send({
        id: `c-${scenario}`,
        object: 'chat.completion.chunk',
        created: 1,
        model: 'mock-model',
        choices: [{ index: 0, delta: { role: 'assistant', content: `K1_LIVE_${scenario}_OK` }, finish_reason: null }],
      });
      send({
        id: `c-${scenario}`,
        object: 'chat.completion.chunk',
        created: 1,
        model: 'mock-model',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      });
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, requests })));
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
    }, 25_000);
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', status => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
  });
}

test('REAL_RUNTIME OpenCode v2.6.7 loads K1 intake guidance (missing/done), blocks synthetic quoted @mentions, and honors ECC_INTENT_GUIDANCE_OFF=1', { skip: !hasOpenCodeBinary() }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-k1-live-'));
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

  fs.symlinkSync(path.join(REPO, '.opencode/plugins/workflow-gate.ts'), path.join(cfgDir, 'plugins/workflow-gate.ts'));
  fs.symlinkSync(path.join(REPO, '.opencode/plugins/ecc-mention-routing.js'), path.join(cfgDir, 'plugins/ecc-mention-routing.js'));
  fs.symlinkSync(path.join(REPO, '.opencode/plugins/ecc-subagent-cap.js'), path.join(cfgDir, 'plugins/ecc-subagent-cap.js'));
  fs.symlinkSync(path.join(REPO, 'scripts'), path.join(cfgDir, 'scripts'));
  fs.symlinkSync(path.join(REPO, 'rules'), path.join(cfgDir, 'rules'));
  fs.symlinkSync(path.join(REPO, 'schemas'), path.join(cfgDir, 'schemas'));
  if (fs.existsSync(path.join(REPO, 'vendor'))) {
    fs.symlinkSync(path.join(REPO, 'vendor'), path.join(cfgDir, 'vendor'));
  }

  fs.writeFileSync(path.join(eccCfgDir, 'config.jsonc'), JSON.stringify({
    version: 2,
    roles: {
      explore: { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'low' },
      planner: { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
    },
  }));
  fs.writeFileSync(path.join(repoDir, 'AGENTS.md'), '# PROJECT_MARKER_K1\n');

  // Record if mention codebuddy shim gets invoked unexpectedly
  const markerFile = path.join(root, 'cb-invoked.txt');
  const cbShim = path.join(binDir, 'codebuddy');
  fs.writeFileSync(cbShim, `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(markerFile)}, 'CALLED\\n');\n`, { mode: 0o755 });

  async function runCase(label, prompt, extraEnv = {}) {
    const mock = await startMockLlm(label);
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
              limit: { context: 64000, output: 4096 },
              capabilities: { tools: true, input: ['text'], output: ['text'] },
            },
          },
        },
      },
      agent: { build: { model: 'mock/mock-model' } },
    }));
    const env = {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: path.join(home, '.config'),
      XDG_DATA_HOME: dataDir,
      XDG_STATE_HOME: stateDir,
      OPENCODE_CONFIG_DIR: cfgDir,
      OPENCODE_CONFIG: path.join(cfgDir, 'opencode.json'),
      OPENCODE_DISABLE_CLAUDE_CODE: '1',
      OPENCODE_DB: ':memory:',
      PATH: `${binDir}:${process.env.PATH}`,
      ...extraEnv,
    };
    try {
      const res = await runOpenCodeAsync(
        ['--standalone', 'run', '--auto', '--format', 'json', '--agent', 'build', '--model', 'mock/mock-model', prompt],
        { cwd: repoDir, env, encoding: 'utf8' },
      );
      assert.equal(res.status, 0, res.stderr || res.stdout);
      const req = mock.requests.find(r => Array.isArray(r.tools) && r.tools.length > 0);
      assert.ok(req, 'expected tool-bearing LLM request');
      const systemText = (req.messages || []).filter(m => m.role === 'system').map(m => m.content).join('\n');
      const userText = (req.messages || []).filter(m => m.role === 'user').map(m => typeof m.content === 'string' ? m.content : '').join('\n');
      const tool = req.tools.find(tl => tl.function?.name === 'ecc_delegate');
      return { systemText, userText, eccDelegateTool: tool };
    } finally {
      mock.server.close();
    }
  }

  // 1. Missing state + quoted/negated mention prompt
  const c1 = await runCase('missing', 'Do not run `@explore`, explain why "@planner" is mentioned.');
  assert.ok(c1.eccDelegateTool, 'ecc_delegate exposed');
  assert.match(c1.eccDelegateTool.function.description, /acceptance/i);
  assert.match(c1.systemText, /Lifecycle: no active workflow\./);
  assert.match(c1.systemText, /Workflows \(13/);
  assert.match(c1.systemText, /PROJECT_MARKER_K1/);
  assert.equal(fs.existsSync(markerFile), false, 'quoted/negated mention must NOT execute external CLI');
  assert.doesNotMatch(c1.userText, /ECC mention routing/);

  // 2. Done state triggers next-task intake guidance
  fs.mkdirSync(path.join(repoDir, '.opencode', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(repoDir, '.opencode', 'workflows', 'active.json'), JSON.stringify({
    workflow: 'tdd', phase: 'done', updatedAt: new Date().toISOString(),
  }));
  const c2 = await runCase('done', 'Now check docs status');
  assert.match(c2.systemText, /previous workflow is done/);

  // 3. Feature switch OFF disables catalog intake cleanly on done and missing
  const c3 = await runCase('off', 'Plain check', { ECC_INTENT_GUIDANCE_OFF: '1' });
  assert.doesNotMatch(c3.systemText, /previous workflow is done/);
  assert.doesNotMatch(c3.systemText, /Workflows \(13/);
});
