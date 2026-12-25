'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const { delegateRoleAsync } = require('../../scripts/agent-routing/delegate-role');
const admission = require('../../scripts/agent-routing/external-admission');
const { reconcileOrphans } = require('../../scripts/agent-routing/reconcile-orphans');

function setupSandbox(t, { agyScriptBody = null, cbScriptBody = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-async-spawn-'));
  const home = path.join(root, 'home');
  const xdgConfig = path.join(home, '.config');
  const xdgState = path.join(home, '.local', 'state');
  const eccCfg = path.join(xdgConfig, 'ecc-opl');
  const repo = path.join(root, 'repo');
  const binDir = path.join(root, 'bin');

  for (const d of [eccCfg, xdgState, repo, binDir]) {
    fs.mkdirSync(d, { recursive: true });
  }
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.writeFileSync(path.join(eccCfg, 'config.jsonc'), JSON.stringify({
    version: 2,
    roles: {
      'code-reviewer': { runtime: 'antigravity-cli', model: 'gemini-4-hydrogen-high', variant: null },
      explore: { runtime: 'codebuddy-cli', model: 'deepseek-v4.1-flash', variant: 'low' },
    },
  }, null, 2));

  const mockAgy = path.join(binDir, 'mock-agy');
  fs.writeFileSync(mockAgy, agyScriptBody || `#!/usr/bin/env node
console.log(JSON.stringify({ status: 'SUCCESS', conversation_id: 'agy-conv-1', response: 'MOCK_AGY_OK' }));
`, { mode: 0o755 });

  const mockCb = path.join(binDir, 'codebuddy');
  fs.writeFileSync(mockCb, cbScriptBody || `#!/usr/bin/env node
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'cb-1', result: 'MOCK_CB_OK', modelUsage: { 'deepseek-v4.1-flash': { inputTokens: 1, outputTokens: 1 } } }));
`, { mode: 0o755 });

  const logPath = path.join(eccCfg, 'agy-main-dispatch.log');
  const stateDir = admission.resolveRoutingStateDir({ repository: repo, env: { ...process.env, HOME: home, XDG_STATE_HOME: xdgState }, homeDir: home });
  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: xdgConfig,
    XDG_STATE_HOME: xdgState,
    ECC_DISPATCH_LOG: logPath,
    AGY_PATH: mockAgy,
    PATH: `${binDir}:${process.env.PATH || ''}`,
  };

  return { root, home, repo, stateDir, logPath, env, mockAgy, mockCb };
}

function readLog(logPath) {
  if (!fs.existsSync(logPath)) return [];
  return fs.readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

test('(a) executeEccDelegate non-blocking: event loop timers & HTTP health probes keep firing while AGY child runs', async (t) => {
  const s = setupSandbox(t, {
    agyScriptBody: `#!/usr/bin/env node
setTimeout(() => {
  console.log(JSON.stringify({ status: 'SUCCESS', conversation_id: 'agy-conv-async', response: 'ASYNC_REVIEW_OK' }));
}, 600);
`,
  });

  const plugin = await import(pathToFileURL(path.join(REPO, '.opencode/plugins/ecc-mention-routing.js')).href);
  const handlers = plugin.createRoutingHandlers(
    { location: { directory: s.repo }, session: { list: async () => [] } },
    { projectRoot: s.repo, homeDir: s.home, env: s.env, stateDir: s.stateDir, logPath: s.logPath },
  );

  let ticks = 0;
  const interval = setInterval(() => { ticks += 1; }, 40);
  const server = http.createServer((req, res) => {
    res.writeHead(200);
    res.end('ok');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    clearInterval(interval);
    server.close();
  });

  const port = server.address().port;
  const probes = [];
  const callPromise = handlers.executeEccDelegate(
    { role: 'code-reviewer', task: 'Review diff cleanly' },
    { callID: 'c-hb', sessionID: 'ses-root-hb' },
  );

  for (let i = 0; i < 4; i += 1) {
    await new Promise(r => setTimeout(r, 80));
    const status = await new Promise((resolve) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 100 }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('timeout', () => { req.destroy(); resolve('TIMEOUT'); });
      req.on('error', () => resolve('ERR'));
    });
    probes.push(status);
  }

  const res = (await callPromise).output;
  clearInterval(interval);

  assert.equal(res.ok, true);
  assert.equal(res.text, 'ASYNC_REVIEW_OK');
  assert.ok(ticks >= 6, `expected event loop timer ticks >= 6 during 600ms child run, got ${ticks}`);
  assert.deepEqual(probes, [200, 200, 200, 200]);
});

test('(b) AbortSignal mid-flight kills child process group, records childPid + end record, releases admission, returns unknown & retryable=false', async (t) => {
  const grandchildPidFile = path.join(os.tmpdir(), `ecc-grandchild-${process.pid}-${Date.now()}.pid`);
  t.after(() => {
    try {
      if (fs.existsSync(grandchildPidFile)) {
        const gpid = Number(fs.readFileSync(grandchildPidFile, 'utf8').trim());
        if (isAlive(gpid)) process.kill(gpid, 'SIGKILL');
        fs.unlinkSync(grandchildPidFile);
      }
    } catch {}
  });

  const s = setupSandbox(t, {
    agyScriptBody: `#!/bin/sh
node -e "setTimeout(() => {}, 10000)" &
echo $! > "${grandchildPidFile}"
wait
`,
  });

  assert.equal(typeof delegateRoleAsync, 'function');
  const ac = new AbortController();
  setTimeout(() => ac.abort(new Error('client aborted')), 220);

  const out = await delegateRoleAsync(
    { role: 'code-reviewer', task: 'Abortable run', repository: s.repo, trigger: 'autonomous', signal: ac.signal },
    { homeDir: s.home, env: s.env, stateDir: s.stateDir, logPath: s.logPath, killGraceMs: 250 },
  );

  // Allow OS process table to reap killed processes briefly
  await new Promise(r => setTimeout(r, 80));

  assert.equal(out.ok, false);
  assert.equal(out.taskStatus, 'UNKNOWN_OUTCOME');
  assert.equal(out.retryable, false);
  assert.equal(out.admissionHeld, false);
  assert.equal(admission.readReservations({ stateDir: s.stateDir }).length, 0);

  const logs = readLog(s.logPath);
  const startEv = logs.find(e => e.event === 'start' && e.dispatchId === out.dispatchId);
  const endEv = logs.find(e => e.event === 'end' && e.dispatchId === out.dispatchId);
  assert.ok(startEv, 'start record must exist');
  assert.ok(endEv, 'end record must exist on abort');
  assert.ok(Number.isInteger(startEv.childPid) && startEv.childPid > 0, 'start record must record childPid');
  assert.equal(isAlive(startEv.childPid), false, 'child process must be dead after abort');
  if (fs.existsSync(grandchildPidFile)) {
    const gpid = Number(fs.readFileSync(grandchildPidFile, 'utf8').trim());
    assert.equal(isAlive(gpid), false, 'grandchild in child process group must also be dead');
  }
});

test('(c) adapter timeout kills child group, writes end record, releases admission on confirmed kill, returns UNKNOWN_OUTCOME + retryable=false', async (t) => {
  const s = setupSandbox(t, {
    agyScriptBody: `#!/usr/bin/env node
setTimeout(() => {
  console.log(JSON.stringify({ status: 'SUCCESS', conversation_id: 'late', response: 'TOO_LATE' }));
}, 8000);
`,
  });

  const out = await delegateRoleAsync(
    { role: 'code-reviewer', task: 'Slow run', repository: s.repo, trigger: 'autonomous' },
    { homeDir: s.home, env: s.env, stateDir: s.stateDir, logPath: s.logPath, timeoutMs: 200, killGraceMs: 200 },
  );

  assert.equal(out.ok, false);
  assert.equal(out.code, 'AGY_TIMEOUT_UNKNOWN');
  assert.equal(out.taskStatus, 'UNKNOWN_OUTCOME');
  assert.equal(out.retryable, false);
  assert.equal(admission.readReservations({ stateDir: s.stateDir }).length, 0);

  const logs = readLog(s.logPath);
  const startEv = logs.find(e => e.event === 'start' && e.dispatchId === out.dispatchId);
  const endEv = logs.find(e => e.event === 'end' && e.dispatchId === out.dispatchId);
  assert.ok(startEv && Number.isInteger(startEv.childPid) && startEv.childPid > 0);
  assert.ok(endEv && endEv.terminalStatus === 'UNKNOWN_OUTCOME');
  assert.equal(isAlive(startEv.childPid), false);
});

test('(d) normal completion writes paired start/end with childPid, releases admission, preserves exact result and telemetry', async (t) => {
  const s = setupSandbox(t);
  const out = await delegateRoleAsync(
    { role: 'code-reviewer', task: 'Normal completion', repository: s.repo, trigger: 'autonomous' },
    { homeDir: s.home, env: s.env, stateDir: s.stateDir, logPath: s.logPath },
  );

  assert.equal(out.ok, true);
  assert.equal(out.taskStatus, 'RESULT_AVAILABLE');
  assert.equal(out.sessionId, 'agy-conv-1');
  assert.equal(out.text, 'MOCK_AGY_OK');
  assert.equal(out.observedModel, null);
  assert.equal(out.retryable, false);
  assert.equal(admission.readReservations({ stateDir: s.stateDir }).length, 0);

  const logs = readLog(s.logPath);
  const startEv = logs.find(e => e.event === 'start' && e.dispatchId === out.dispatchId);
  const endEv = logs.find(e => e.event === 'end' && e.dispatchId === out.dispatchId);
  assert.ok(startEv && Number.isInteger(startEv.childPid) && startEv.childPid > 0);
  assert.ok(endEv && endEv.ok === true && endEv.terminalStatus === 'RESULT_AVAILABLE');

  // CodeBuddy async completion also works end-to-end
  const cbOut = await delegateRoleAsync(
    { role: 'explore', task: 'Async explore', repository: s.repo, trigger: 'autonomous' },
    { homeDir: s.home, env: s.env, stateDir: s.stateDir, logPath: s.logPath },
  );
  assert.equal(cbOut.ok, true);
  assert.equal(cbOut.observedModel, 'deepseek-v4.1-flash');
  assert.equal(cbOut.text, 'MOCK_CB_OK');
  assert.equal(admission.readReservations({ stateDir: s.stateDir }).length, 0);
});

test('(e) reconciler dry-run finds dead-owner orphan fixture without mutating; apply releases & appends end unknown while leaving live ownerPid untouched', async (t) => {
  const s = setupSandbox(t);
  const resDir = admission.reservationsDir(s.stateDir);
  fs.mkdirSync(resDir, { recursive: true });

  // Spawn & reap a real short-lived child so we have a guaranteed-dead PID
  const deadChild = spawn(process.execPath, ['-e', 'process.exit(0)']);
  await new Promise(resolve => deadChild.on('exit', resolve));
  const deadPid = deadChild.pid;

  // Keep a genuinely live child process for live reservation guard
  const liveChild = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)']);
  t.after(() => { try { liveChild.kill('SIGKILL'); } catch {} });

  const oldIso = new Date(Date.now() - 3600_000).toISOString();
  const deadResPath = path.join(resDir, 'orphan-dead.json');
  const liveResPath = path.join(resDir, 'active-live.json');
  fs.writeFileSync(deadResPath, JSON.stringify({
    admissionVersion: 2,
    reservationId: 'orphan-dead',
    runId: `opencode-code-reviewer-${deadPid}-1000`,
    executionId: `opencode-code-reviewer-${deadPid}-1000`,
    transport: 'antigravity-cli',
    ownerPid: deadPid,
    createdAt: oldIso,
    released: false,
  }, null, 2));
  fs.writeFileSync(liveResPath, JSON.stringify({
    admissionVersion: 2,
    reservationId: 'active-live',
    runId: `opencode-code-reviewer-${liveChild.pid}-2000`,
    executionId: `opencode-code-reviewer-${liveChild.pid}-2000`,
    transport: 'antigravity-cli',
    ownerPid: liveChild.pid,
    createdAt: oldIso,
    released: false,
  }, null, 2));

  const originalStartLine = JSON.stringify({
    event: 'start',
    at: oldIso,
    timestamp: oldIso,
    dispatchId: `d-${deadPid}-old-aaaa`,
    role: 'code-reviewer',
    runtime: 'antigravity-cli',
    model: 'gemini-4-hydrogen-high',
  });
  const liveStartLine = JSON.stringify({
    event: 'start',
    at: oldIso,
    timestamp: oldIso,
    dispatchId: `d-${liveChild.pid}-live-bbbb`,
    role: 'code-reviewer',
    runtime: 'antigravity-cli',
    model: 'gemini-4-hydrogen-high',
  });
  fs.writeFileSync(s.logPath, `${originalStartLine}\n${liveStartLine}\n`);
  const preLogRaw = fs.readFileSync(s.logPath, 'utf8');

  // Dry-run (default)
  const dry = reconcileOrphans({ stateDir: s.stateDir, logPath: s.logPath, minAgeMs: 60_000 });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.candidateReservations.length, 1);
  assert.equal(dry.candidateReservations[0].reservationId, 'orphan-dead');
  assert.equal(dry.candidateLogEntries.length, 1);
  assert.equal(dry.candidateLogEntries[0].dispatchId, `d-${deadPid}-old-aaaa`);
  assert.equal(fs.readFileSync(s.logPath, 'utf8'), preLogRaw);
  assert.equal(JSON.parse(fs.readFileSync(deadResPath, 'utf8')).released, false);

  // Apply
  const applied = reconcileOrphans({ stateDir: s.stateDir, logPath: s.logPath, minAgeMs: 60_000, apply: true });
  assert.equal(applied.dryRun, false);
  assert.equal(applied.releasedReservations.length, 1);
  assert.equal(applied.appendedLogEntries.length, 1);

  assert.equal(JSON.parse(fs.readFileSync(deadResPath, 'utf8')).released, true);
  assert.equal(JSON.parse(fs.readFileSync(liveResPath, 'utf8')).released, false, 'live ownerPid reservation must stay untouched');

  const postLogRaw = fs.readFileSync(s.logPath, 'utf8');
  assert.ok(postLogRaw.startsWith(preLogRaw), 'existing dispatch log lines must remain byte-for-byte intact');
  const postEvents = readLog(s.logPath);
  const reconciledEnd = postEvents.find(e => e.event === 'end' && e.dispatchId === `d-${deadPid}-old-aaaa`);
  assert.ok(reconciledEnd);
  assert.equal(reconciledEnd.terminalStatus, 'UNKNOWN_OUTCOME');
  assert.equal(reconciledEnd.retryable, false);
  assert.equal(postEvents.some(e => e.event === 'end' && e.dispatchId === `d-${liveChild.pid}-live-bbbb`), false);
});

test('(f) spawn-failure, pre-aborted signal, and internal exception paths always write paired end record and release admission', async (t) => {
  const s = setupSandbox(t);

  // 1. Pre-aborted signal before spawn
  const preAborted = new AbortController();
  preAborted.abort(new Error('already cancelled'));
  const preRes = await delegateRoleAsync(
    { role: 'code-reviewer', task: 'Pre-aborted', repository: s.repo, trigger: 'autonomous', signal: preAborted.signal },
    { homeDir: s.home, env: s.env, stateDir: s.stateDir, logPath: s.logPath },
  );
  assert.equal(preRes.ok, false);
  assert.equal(preRes.code, 'AGY_CANCELLED');
  assert.equal(preRes.retryable, false);

  // 2. Non-existent AGY executable (spawn failure)
  const missingEnv = { ...s.env, AGY_PATH: path.join(s.root, 'does-not-exist-agy') };
  const missingRes = await delegateRoleAsync(
    { role: 'code-reviewer', task: 'Missing binary', repository: s.repo, trigger: 'autonomous' },
    { homeDir: s.home, env: missingEnv, stateDir: s.stateDir, logPath: s.logPath },
  );
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.code, 'AGY_UNAVAILABLE');

  // 3. Injected adapter throws unexpectedly
  const throwRes = await delegateRoleAsync(
    { role: 'code-reviewer', task: 'Boom', repository: s.repo, trigger: 'autonomous' },
    {
      homeDir: s.home,
      env: s.env,
      stateDir: s.stateDir,
      logPath: s.logPath,
      agyRun: () => { throw new Error('boom'); },
    },
  );
  assert.equal(throwRes.ok, false);
  assert.equal(throwRes.code, 'DELEGATE_INTERNAL_ERROR');

  assert.equal(admission.readReservations({ stateDir: s.stateDir }).length, 0);
  const logs = readLog(s.logPath);
  for (const id of [preRes.dispatchId, missingRes.dispatchId, throwRes.dispatchId]) {
    assert.ok(logs.some(e => e.event === 'start' && e.dispatchId === id), `missing start for ${id}`);
    assert.ok(logs.some(e => e.event === 'end' && e.dispatchId === id), `missing end for ${id}`);
  }
});
