#!/usr/bin/env node
'use strict';

/**
 * Plan Canvas CLI — open plan artifacts in a browser review canvas and block
 * on human feedback.
 *
 *   node scripts/plan-canvas.js open .claude/plans/feature.plan.md
 *   node scripts/plan-canvas.js await .claude/plans/feature.plan.md
 *   node scripts/plan-canvas.js await <file> --reply "Updated section 3."
 *   node scripts/plan-canvas.js end <file>
 *   node scripts/plan-canvas.js stop
 *
 * Agents: `open` returns immediately (the server is a detached process);
 * `await` long-polls until the human sends feedback, a verdict, or ends the
 * session, then prints a JSON payload to stdout. Progress notes go to stderr
 * so stdout stays parseable.
 */

const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const {
  canonicalizeArtifactPath,
  createSessionStore,
  resolveStateDir,
  sessionKeyFor
} = require('./lib/plan-canvas/sessions');
const { openBrowser } = require('./lib/platform-launch');
const { publishBladeAdapter } = require('./lib/plan-canvas/adapters/blade/publish');
const {
  DEFAULT_HOST,
  createPlanCanvasServer,
  resolveIdleTimeoutMs,
  resolvePort
} = require('./lib/plan-canvas/server');

// A missing package.json must not stop the CLI: an installed copy may ship
// without it, and the version is only used for the health/status handshake.
const VERSION = (() => {
  try {
    // An installed copy may carry a package.json without a version field.
    return require('../package.json').version || '0.0.0';
  } catch {
    return '0.0.0';
  }
})();

const SAFE_REQUEST_PATHS = new Set([
  '/',
  '/health',
  '/shutdown',
  '/api/await',
  '/api/sessions',
  '/api/end'
]);
const SESSION_REPLY_PATH = /^\/api\/session\/[a-f0-9]{12}\/(reply|typing)$/;

function usage() {
  return [
    'Plan Canvas - review plans and HTML artifacts in the browser',
    '',
    'Usage:',
    '  node scripts/plan-canvas.js                      Show server status and sessions',
    '  node scripts/plan-canvas.js open <file>          Open (or resume) a review session',
    '  node scripts/plan-canvas.js await <file>         Block until the human sends feedback',
    '  node scripts/plan-canvas.js pending              Show feedback queued for no listener',
    '  node scripts/plan-canvas.js typing <file>        Show a thinking/typing indicator in chat',
    '  node scripts/plan-canvas.js sdk-status <file>    Show whether the preview SDK actually connected',
    '  node scripts/plan-canvas.js end <file>           End a session as the agent',
'  node scripts/plan-canvas.js vendor <app-dir>    Publish the Laravel/Inertia Blade partial',
    '  node scripts/plan-canvas.js stop                 Shut down the canvas server',
    '  node scripts/plan-canvas.js server               Run the server in the foreground',
    '',
    'Options:',
    '  open:  --no-open      Do not launch a browser window',
    '         --reopen       Reopen a session the user ended from the browser',
    '         --run-id <id>  Bind the Canvas to one design-build run (one Canvas for every section)',
    '         --work-item <id>  Bind the Canvas to a work item',
    '         --target <id>  Session target (e.g. antigravity-cli enables strict verdict binding)',
    '         --workspace <path>  Bound workspace for strict verdicts',
    '         --session-dir <path>  Canvas V2 attachment/session storage dir',
    '         --preview-url <url>   Frame a live dev-server URL instead of the artifact file',
    '         --preview-mode <mode> framework-native | standalone-html (implied by --preview-url)',
    '         --edit-mode           Opt in to the three-mode canvas (interact | annotate | edit)',
    '         --revision-digest <sha256>  Digest of the previewed revision (required for framework-native)',
    '         --design-digest <sha256>    Digest of the approved design (required for framework-native)',
    '         --data-mode <mode>          fixture | production — what data the preview renders',
    '         --review-meta <file.json>   Content states, themes and their parameter names (merged into previewMeta)',
    '         --framework <name>          Framework label shown in the Canvas, e.g. react-vite',
    '         --section <slug>      Section label shown in the canvas mode chip',
    '         --revision <rev>      Revision label shown in the canvas mode chip',
    '  await: --reply <msg>  Show an agent reply in the canvas chat before waiting',
    '         --timeout-ms <n>  Return {status:"waiting"} after n ms (tests/debug only)',
    '  typing: --state <thinking|typing|idle>  Defaults to typing',
    '  server: --port <n> --host <h>',
    '',
    'Environment: ECC_PLAN_CANVAS_PORT, ECC_PLAN_CANVAS_STATE_DIR, ECC_PLAN_CANVAS_IDLE_MS'
  ].join('\n');
}

function valueAfter(args, name) {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : null;
}

function serverInfoPath(stateDir) {
  return path.join(stateDir, 'server.json');
}

function readServerInfo(stateDir) {
  try {
    return JSON.parse(fs.readFileSync(serverInfoPath(stateDir), 'utf8'));
  } catch {
    return null;
  }
}

function validatePort(port) {
  const value = Number(port);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(`invalid plan-canvas server port: ${port}`);
  }
  return value;
}

function validateRequestPath(requestPath) {
  if (typeof requestPath !== 'string' || !requestPath.startsWith('/')) {
    throw new Error('plan-canvas request path must be root-relative');
  }
  const url = new URL(requestPath, `http://${DEFAULT_HOST}`);
  if (url.hostname !== DEFAULT_HOST) {
    throw new Error('plan-canvas request path must stay on the loopback server');
  }
  if (!SAFE_REQUEST_PATHS.has(url.pathname) && !SESSION_REPLY_PATH.test(url.pathname)) {
    throw new Error(`unsupported plan-canvas request path: ${url.pathname}`);
  }
  return `${url.pathname}${url.search}`;
}

function requestOptions(port, method, requestPath, headers) {
  return {
    host: DEFAULT_HOST,
    port: validatePort(port),
    method,
    path: validateRequestPath(requestPath),
    agent: false,
    headers
  };
}

function request(port, method, requestPath, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body === null ? null : JSON.stringify(body);
    const req = http.request(
      requestOptions(
        port,
        method,
        requestPath,
        payload
          ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }
          : {}
      ),
      res => {
        let data = '';
        res.on('data', chunk => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            resolve({ statusCode: res.statusCode, body: JSON.parse(data.trim() || '{}') });
          } catch {
            resolve({ statusCode: res.statusCode, body: {} });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function healthCheck(port) {
  try {
    const res = await request(port, 'GET', '/health');
    return res.body && res.body.app === 'ecc-plan-canvas' ? res.body : null;
  } catch {
    return null;
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Start (or reuse) the detached canvas server and return its port. A version
// mismatch after an ECC update restarts the server so browser and CLI never
// disagree about the protocol.
async function ensureServer({ stateDir, port }) {
  const health = await healthCheck(port);
  if (health && health.version === VERSION) return port;
  if (health) {
    await request(port, 'POST', '/shutdown').catch(() => {});
    for (let i = 0; i < 20 && (await healthCheck(port)); i++) await sleep(100);
  }
  fs.mkdirSync(stateDir, { recursive: true });
  const logFd = fs.openSync(path.join(stateDir, 'server.log'), 'a');
  const child = spawn(process.execPath, [__filename, 'server', '--port', String(port)], {
    detached: true,
    stdio: ['ignore', logFd, logFd],
    env: { ...process.env, ECC_PLAN_CANVAS_STATE_DIR: stateDir }
  });
  child.unref();
  fs.closeSync(logFd);
  for (let i = 0; i < 50; i++) {
    await sleep(100);
    if (await healthCheck(port)) return port;
  }
  throw new Error(`plan-canvas server did not become healthy on port ${port}; check ${path.join(stateDir, 'server.log')}`);
}



function output(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

async function cmdStatus({ stateDir, port }) {
  const health = await healthCheck(port);
  if (!health) {
    return { server: 'not running', hint: 'open an artifact to start one', stateDir };
  }
  const sessions = await request(port, 'GET', '/api/sessions');
  return { server: `http://${DEFAULT_HOST}:${port}`, version: health.version, sessions: sessions.body.sessions };
}

// The runtime handshake, not the script tag: true only after the framed app's
// SDK announced itself and the chrome reported it to the server.
function cmdSdkStatus(file, { stateDir }) {
  if (!file) throw new Error('sdk-status requires a file path');
  const store = createSessionStore({ stateDir });
  const session = store.findByFile(path.resolve(file));
  if (!session) {
    return { file: path.resolve(file), session: null, sdkReady: false, reason: 'no session for this artifact' };
  }
  return {
    file: session.file,
    key: session.key,
    previewMode: session.previewMode || null,
    sdkReady: session.sdkReady === true,
    sdkReadyAt: session.sdkReadyAt || null,
  };
}

async function cmdOpen(file, args, { stateDir, port }) {
  if (!file) throw new Error('open requires a file path');
  if (!fs.existsSync(path.resolve(file))) throw new Error(`artifact not found: ${file}`);
  await ensureServer({ stateDir, port });
  const target = valueAfter(args, '--target');
  const workspace = valueAfter(args, '--workspace');
  const sessionDir = valueAfter(args, '--session-dir');
  // Native preview: the artifact file still anchors the session, but the
  // canvas frames the project's own dev server instead of serving it.
  const previewMode = valueAfter(args, '--preview-mode')
    || (valueAfter(args, '--preview-url') ? 'framework-native' : null);
  const previewUrl = valueAfter(args, '--preview-url');
  const section = valueAfter(args, '--section');
  const revision = valueAfter(args, '--revision');
  const revisionDigest = valueAfter(args, '--revision-digest');
  const designDigest = valueAfter(args, '--design-digest');
  const dataMode = valueAfter(args, '--data-mode');
  const framework = valueAfter(args, '--framework');
  // Declared review context lives in one small file: it is the adapter's own
  // description of which states and themes the preview can actually render and
  // under which query parameter, so the Canvas never invents a mechanism.
  const reviewMetaFile = valueAfter(args, '--review-meta');
  let reviewMeta = {};
  if (args.includes('--review-meta')) {
    // A flag with no value or a JSON array would otherwise be accepted as "no
    // declared states", and the canvas would refuse every state at capture time
    // with no hint that the declaration was never read.
    if (!reviewMetaFile) throw new Error('--review-meta requires a JSON file path');
    const parsed = JSON.parse(fs.readFileSync(path.resolve(reviewMetaFile), 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('--review-meta must contain a JSON object');
    }
    reviewMeta = {
      ...(typeof parsed.stateParam === 'string' ? { stateParam: parsed.stateParam } : {}),
      ...(typeof parsed.themeParam === 'string' ? { themeParam: parsed.themeParam } : {}),
      ...(Array.isArray(parsed.states) ? { states: parsed.states } : {}),
      ...(Array.isArray(parsed.themes) ? { themes: parsed.themes } : {})
    };
  }
  const meta = {
    ...(section ? { section } : {}),
    ...(revision ? { revision } : {}),
    ...(revisionDigest ? { revisionDigest } : {}),
    ...(designDigest ? { designDigest } : {}),
    ...(dataMode ? { dataMode } : {}),
    ...(framework ? { framework } : {}),
    ...reviewMeta
  };
  if (previewMode === 'framework-native') {
    // Without the full identity the Canvas cannot bind the approval to what the
    // owner actually reviewed, so the native session would be unapprovable.
    const HEX64 = /^[0-9a-f]{64}$/;
    const missing = !meta.section || !meta.revision
      || !HEX64.test(meta.revisionDigest || '') || !HEX64.test(meta.designDigest || '');
    if (missing) {
      throw new Error('framework-native preview requires --section, --revision, --revision-digest and --design-digest (both 64-char lowercase hex)');
    }
  } else if (previewMode && !['framework-native', 'standalone-html'].includes(previewMode)) {
    throw new Error(`unknown preview mode: ${previewMode}`);
  }
  const res = await request(port, 'POST', '/api/sessions', {
    file: path.resolve(file),
    reopen: args.includes('--reopen'),
    target: target || undefined,
    workspace: workspace || undefined,
    sessionDir: sessionDir || undefined,
    previewMode: previewMode || undefined,
    previewUrl: previewUrl || undefined,
    editMode: args.includes('--edit-mode') || undefined,
    owner: (valueAfter(args, '--run-id') || valueAfter(args, '--work-item'))
      ? { runId: valueAfter(args, '--run-id') || undefined,
        workItemId: valueAfter(args, '--work-item') || undefined,
        workspace: workspace || path.resolve(file) }
      : undefined,
    previewMeta: Object.keys(meta).length > 0 ? meta : undefined
  });
  if (res.statusCode === 409) return res.body;
  if (res.statusCode !== 200) throw new Error(res.body.error || `open failed (HTTP ${res.statusCode})`);
  const url = `http://${DEFAULT_HOST}:${port}${res.body.url}`;
  // One tab per live canvas: the page watches the artifact file, so a revision
  // does not need a second navigation. --reopen and --force-open are explicit
  // owner intent to launch again.
  const existingCanvas = res.body.reused === true
    && !args.includes('--reopen') && !args.includes('--force-open');
  const launchResult = args.includes('--no-open')
    ? { opened: false, reason: 'no-open-flag' }
    : existingCanvas ? { opened: false, reason: 'existing-canvas-reused' } : openBrowser(url);
  const launched = launchResult.opened;
  return {
    status: 'open',
    url,
    browser: launched ? 'launch requested' : 'not opened',
    browserReason: launchResult.reason,
    next_step:
      'Run `ecc-plan-canvas await <file>` and leave it running; it returns when the human sends feedback, a verdict, or ends the session.'
  };
}

function awaitRequest(port, key, timeoutMs) {
  if (!/^[a-f0-9]{12}$/.test(key)) throw new Error('invalid plan-canvas session key');
  const params = new URLSearchParams({ key });
  if (timeoutMs !== null) params.set('timeoutMs', String(timeoutMs));
  return new Promise((resolve, reject) => {
    const req = http.request(
      requestOptions(port, 'GET', `/api/await?${params}`, {}),
      res => {
        let data = '';
        res.on('data', chunk => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(data.trim()));
          } catch {
            reject(new Error('await response was not JSON (server restarted?) - re-run await; feedback is never lost'));
          }
        });
      }
    );
    req.setTimeout(0);
    req.on('error', reject);
    req.end();
  });
}

async function cmdAwait(file, args, { stateDir, port }) {
  if (!file) throw new Error('await requires a file path');
  if (!(await healthCheck(port))) {
    return { status: 'no-server', hint: 'no canvas server is running; use `open` first', stateDir };
  }
  const reply = valueAfter(args, '--reply');
  if (reply) {
    const key = sessionKeyFor(canonicalizeArtifactPath(file));
    await request(port, 'POST', `/api/session/${key}/reply`, { text: reply });
  }
  const timeoutRaw = valueAfter(args, '--timeout-ms');
  const timeoutMs = timeoutRaw === null ? null : Number.parseInt(timeoutRaw, 10) || 0;
  process.stderr.write('[plan-canvas] waiting for human feedback... leave this running (re-run if interrupted; queued feedback is never lost)\n');
  const result = await awaitRequest(port, sessionKeyFor(canonicalizeArtifactPath(file)), timeoutMs);
  if (result.status === 'feedback') {
    result.next_step = result.sessionEnded
      ? 'The user sent this feedback and ended the session. Address it and report in chat; do not reopen the canvas uninvited.'
      : 'Address the feedback, then run `ecc-plan-canvas await <file> --reply "<what you changed>"` to answer in the canvas and keep listening.';
  } else if (result.status === 'ended') {
    result.next_step =
      result.endedBy === 'user'
        ? 'The user ended this review. Stop polling and deliver any remaining updates in chat; do not reopen uninvited.'
        : 'Session ended. Stop polling.';
  }
  return result;
}

// Show the human an activity indicator in the canvas chat. Cheap and
// fire-and-forget: a failed signal must never derail the actual work.
async function cmdTyping(file, args, { port }) {
  if (!file) throw new Error('typing requires a file path');
  const state = valueAfter(args, '--state') || 'typing';
  if (!(await healthCheck(port))) return { status: 'no-server' };
  const key = sessionKeyFor(canonicalizeArtifactPath(file));
  const res = await request(port, 'POST', `/api/session/${key}/typing`, { state });
  if (res.statusCode !== 200) throw new Error(res.body.error || `typing failed (HTTP ${res.statusCode})`);
  return { status: 'ok', state, presence: res.body.presence };
}

// Report feedback the human sent that no agent has picked up yet. Reads state
// directly so it answers even when the server has idled out.
function cmdVendor(appDir) {
  if (!appDir) {
    return { status: 'error', error: 'app-dir is required', next_step: 'node scripts/plan-canvas.js vendor ./my-laravel-app' };
  }
  return publishBladeAdapter(appDir);
}

function cmdPending({ stateDir }) {
  const store = createSessionStore({ stateDir });
  const waiting = store
    .list()
    .filter(session => session.status !== 'ended' && session.pending > 0)
    .map(session => ({ file: session.file, pending: session.pending, updatedAt: session.updatedAt }));
  return {
    status: waiting.length ? 'pending' : 'clear',
    sessions: waiting,
    next_step: waiting.length
      ? 'Run `ecc-plan-canvas await <file>` for each file above to receive the messages.'
      : 'No canvas feedback is waiting.'
  };
}

async function cmdEnd(file, { port }) {
  if (!file) throw new Error('end requires a file path');
  if (!(await healthCheck(port))) return { status: 'no-server' };
  const res = await request(port, 'POST', '/api/end', { file: path.resolve(file) });
  return res.body;
}

async function cmdStop({ stateDir, port }) {
  if (!(await healthCheck(port))) return { status: 'not running' };
  await request(port, 'POST', '/shutdown').catch(() => {});
  fs.rmSync(serverInfoPath(stateDir), { force: true });
  return { status: 'stopping' };
}

async function cmdServer(args, { stateDir, port }) {
  const portArg = valueAfter(args, '--port');
  const hostArg = valueAfter(args, '--host');
  const listenPort = portArg !== null ? Number.parseInt(portArg, 10) : port;
  const store = createSessionStore({ stateDir });
  let shuttingDown = false;
  const shutdown = async code => {
    if (shuttingDown) return;
    shuttingDown = true;
    fs.rmSync(serverInfoPath(stateDir), { force: true });
    await canvas.close().catch(() => {});
    process.exit(code);
  };
  const canvas = createPlanCanvasServer({
    store,
    host: hostArg || DEFAULT_HOST,
    version: VERSION,
    idleTimeoutMs: resolveIdleTimeoutMs(),
    onIdleShutdown: () => shutdown(0),
    log: line => process.stderr.write(`${line}\n`)
  });
  const bound = await canvas.listen(listenPort);
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(
    serverInfoPath(stateDir),
    JSON.stringify({ pid: process.pid, port: bound.port, version: VERSION, startedAt: new Date().toISOString() }, null, 2)
  );
  // Sessions restored from disk resume their file watchers.
  for (const session of store.list()) {
    if (session.status !== 'ended') canvas.watchSession(store.get(session.key));
  }
  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
  process.stderr.write(`[plan-canvas] serving on http://${bound.host}:${bound.port}\n`);
  return new Promise(() => {}); // run until a signal or idle shutdown
}

async function main(argv = process.argv.slice(2)) {
  const args = argv.slice();
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  const command = args[0] && !args[0].startsWith('--') ? args.shift() : null;
  const stateDir = resolveStateDir();
  // A running server may sit on a non-default port; trust its recorded info.
  const recorded = readServerInfo(stateDir);
  const context = { stateDir, port: (recorded && recorded.port) || resolvePort() };
  try {
    if (command === null) output(await cmdStatus(context));
    else if (command === 'open') output(await cmdOpen(args[0], args, context));
    else if (command === 'await') output(await cmdAwait(args[0], args, context));
    else if (command === 'pending') output(cmdPending(context));
    else if (command === 'typing') output(await cmdTyping(args[0], args, context));
    else if (command === 'sdk-status') output(cmdSdkStatus(args[0], context));
    else if (command === 'end') output(await cmdEnd(args[0], context));
    else if (command === 'vendor') output(cmdVendor(args[0]));
    else if (command === 'stop') output(await cmdStop(context));
    else if (command === 'server') await cmdServer(args, context);
    else {
      process.stderr.write(`Unknown command: ${command}\n\n${usage()}\n`);
      return 1;
    }
    return 0;
  } catch (error) {
    output({ error: error.message });
    return 1;
  }
}

if (require.main === module) {
  main().then(code => {
    process.exitCode = code;
  });
}

module.exports = { main, ensureServer, healthCheck };
