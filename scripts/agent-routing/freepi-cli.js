'use strict';

/**
 * freepi-cli adapter (ECC runtime "freepi-cli").
 *
 * free-pi-cli 0.6.40 has no headless mode: it is an interactive TUI only. This
 * adapter therefore drives a dedicated Herdr workspace (never an owner pane):
 *
 *   brief file -> free-pi-cli TUI -> agent writes result.md + done.marker
 *   -> adapter reads the files (not the screen) -> workspace closed
 *
 * Model and thinking level are persisted in freepi's own `default-model.json`
 * inside a per-run adapter HOME, so the owner's `~/.free-pi` is never mutated,
 * the owner's pane is never touched, and two dispatches can run concurrently
 * without sharing session files. Resume is only accepted for a session id the
 * adapter itself recorded in its session index.
 *
 * No silent fallback: every failure returns { ok: false, code, message }.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { spawnProcessAsync, sleepAsync } = require('./async-process');

const RUNTIME = 'freepi-cli';
const FREEPI_VARIANTS = Object.freeze(['off', 'minimal', 'low', 'medium', 'high']);
const DEFAULT_TIMEOUT_MS = 0;
const READY_TIMEOUT_MS = 120_000;
const POLL_MS = 1000;

function nowIso() {
  return new Date().toISOString();
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function stateRoot(env = process.env) {
  const base = env.XDG_STATE_HOME && path.isAbsolute(env.XDG_STATE_HOME)
    ? env.XDG_STATE_HOME
    : path.join(os.homedir(), '.local', 'state');
  return path.join(base, 'ecc-freepi-cli');
}

function parseHerdrEnvelope(result) {
  let parsed = null;
  const text = String(result.stdout || '').trim();
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  return { status: result.status, signal: result.signal, stdout: text, stderr: String(result.stderr || '').trim(), parsed, error: result.error || null };
}

function runHerdr(args, { env = process.env, timeoutMs = 30_000 } = {}) {
  const result = spawnSync('herdr', args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    shell: false,
    env,
  });
  return parseHerdrEnvelope(result);
}

async function runHerdrAsync(args, { env = process.env, timeoutMs = 30_000, signal = null, killGraceMs } = {}) {
  const result = await spawnProcessAsync('herdr', args, {
    encoding: 'utf8',
    timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    signal,
    killGraceMs,
    env,
  });
  return parseHerdrEnvelope(result);
}

function failure(code, message, details = {}) {
  return { ok: false, runtime: RUNTIME, code, message, ...details };
}

/** Copy the owner's existing freepi credential into a per-run HOME (0600). */
function ensureCredential(homeDir, ownerAgentDir) {
  const target = path.join(homeDir, '.free-pi', 'agent', 'credentials.json');
  if (fs.existsSync(target)) return { ok: true, copied: false };
  const source = path.join(ownerAgentDir, 'credentials.json');
  if (!fs.existsSync(source)) {
    return { ok: false, code: 'FREEPI_LOGIN_REQUIRED', message: `No freepi credential at ${source}; run free-pi-cli once and sign in.` };
  }
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.copyFileSync(source, target);
  fs.chmodSync(target, 0o600);
  return { ok: true, copied: true };
}

/** Copy the owner's existing freepi MCP config into a per-run or template HOME (0600). */
function ensureMcpConfig(homeDir, ownerAgentDir) {
  const source = path.join(ownerAgentDir, 'mcp.json');
  if (!fs.existsSync(source)) return { ok: true, copied: false };
  const target = path.join(homeDir, '.free-pi', 'agent', 'mcp.json');
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const srcBuf = fs.readFileSync(source);
  const needsCopy = !fs.existsSync(target) || !fs.readFileSync(target).equals(srcBuf);
  if (needsCopy) {
    fs.writeFileSync(target, srcBuf, { mode: 0o600 });
  }
  fs.chmodSync(target, 0o600);
  // Keep @agentmemory/mcp usable under redirected per-run HOME without copying the full ~/.agentmemory dir.
  const ownerHome = path.dirname(path.dirname(ownerAgentDir));
  const amSecretSrc = path.join(ownerHome, '.agentmemory', 'secret');
  if (fs.existsSync(amSecretSrc)) {
    const amSecretDst = path.join(homeDir, '.agentmemory', 'secret');
    fs.mkdirSync(path.dirname(amSecretDst), { recursive: true, mode: 0o700 });
    const secBuf = fs.readFileSync(amSecretSrc);
    if (!fs.existsSync(amSecretDst) || !fs.readFileSync(amSecretDst).equals(secBuf)) {
      fs.writeFileSync(amSecretDst, secBuf, { mode: 0o600 });
    }
    fs.chmodSync(amSecretDst, 0o600);
  }
  return { ok: true, copied: needsCopy };
}

function prepareHome({ homeDir, ownerAgentDir }) {
  const agentDir = path.join(homeDir, '.free-pi', 'agent');
  fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
  const credential = ensureCredential(homeDir, ownerAgentDir);
  if (!credential.ok) return credential;
  ensureMcpConfig(homeDir, ownerAgentDir);
  // Suppress first-run surfaces that would block an unattended pane.
  const seed = (name, value) => {
    const file = path.join(agentDir, name);
    if (!fs.existsSync(file)) fs.writeFileSync(file, value, { mode: 0o600 });
  };
  seed('agent-drive-offer.json', JSON.stringify({ answer: 'off' }));
  seed('source-asked', '');
  seed('consent.json', JSON.stringify({ version: '4', accepted_at: nowIso() }));
  const configFile = path.join(homeDir, '.free-pi', 'config.json');
  if (!fs.existsSync(configFile)) fs.writeFileSync(configFile, JSON.stringify({ secretShield: true, herdr: false }));
  return { ok: true, agentDir };
}

/**
 * Copy the shared template HOME (already-logged-in credential, onboarding
 * seeds, materialised fd binary, cached model list) into a fresh per-run HOME
 * so startup does not re-download or re-fetch on every dispatch.
 */
function copyTemplate({ root, homeDir, ownerAgentDir }) {
  const template = path.join(root, 'template');
  if (!fs.existsSync(path.join(template, '.free-pi', 'agent', 'credentials.json'))) {
    const built = prepareHome({ homeDir: template, ownerAgentDir });
    if (!built.ok) return built;
    // Reuse the owner's materialised helpers/caches read-only when present.
    const ownerHome = path.dirname(path.dirname(ownerAgentDir));
    for (const rel of ['.pi/agent/bin/fd', '.free-pi/agent/model-list-cache.json']) {
      const source = path.join(ownerHome, rel);
      const target = path.join(template, rel);
      if (fs.existsSync(source) && !fs.existsSync(target)) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(source, target);
      }
    }
  }
  ensureMcpConfig(template, ownerAgentDir);
  fs.mkdirSync(path.dirname(homeDir), { recursive: true, mode: 0o700 });
  fs.cpSync(template, homeDir, { recursive: true });
  const copiedMcp = path.join(homeDir, '.free-pi', 'agent', 'mcp.json');
  if (fs.existsSync(copiedMcp)) fs.chmodSync(copiedMcp, 0o600);
  const copiedAmSecret = path.join(homeDir, '.agentmemory', 'secret');
  if (fs.existsSync(copiedAmSecret)) fs.chmodSync(copiedAmSecret, 0o600);
  return { ok: true };
}

/**
 * The only accepted model ids are the ones the local freepi cache advertises.
 * A stale or missing cache fails closed instead of sending an unverified model
 * id to the service.
 */
function loadModelAllowlist({ homeDir = os.homedir(), env = process.env } = {}) {
  const candidates = [];
  if (typeof env.FREEPI_MODEL_CACHE === 'string' && env.FREEPI_MODEL_CACHE !== '') candidates.push(env.FREEPI_MODEL_CACHE);
  candidates.push(path.join(homeDir, '.free-pi', 'agent', 'model-list-cache.json'));
  for (const file of candidates) {
    try {
      const cache = JSON.parse(fs.readFileSync(file, 'utf8'));
      const listed = cache && Array.isArray(cache.models) ? cache.models : [];
      const ids = listed.map(entry => (entry && typeof entry.id === 'string' ? entry.id : null)).filter(Boolean);
      if (ids.length > 0) return { ok: true, ids, source: file };
    } catch {
      // Try the next candidate.
    }
  }
  return { ok: false, code: 'FREEPI_MODEL_CATALOGUE_MISSING', message: 'No readable freepi model cache; refusing an unverified model id.' };
}

function writeDefaultModel(agentDir, { model, variant }) {
  const file = path.join(agentDir, 'default-model.json');
  fs.writeFileSync(file, JSON.stringify({ provider: 'free-pi', model, thinkingLevel: variant }), { mode: 0o600 });
  return file;
}

/**
 * free-pi-cli asks "Trust this folder?" when it finds trust-requiring project
 * resources. Its ancestor walk exempts the *user* `$HOME/.agents/skills`, but the
 * adapter redirects HOME to a per-run directory, so the owner's own
 * `~/.agents/skills` stops being recognised as a user resource and the prompt
 * appears for every repository under $HOME.
 *
 * Answering it is only safe when the prompt is that false positive: a real
 * project-local `.pi` resource or `.agents/skills` in the assignment cwd would
 * mean executing repository-supplied code, which needs the owner's decision.
 */
const TRUST_RESOURCES = Object.freeze([
  'settings.json',
  'mcp.json',
  'extensions',
  'skills',
  'prompts',
  'themes',
  'SYSTEM.md',
  'APPEND_SYSTEM.md',
]);

function localTrustResources(cwd) {
  const found = [];
  const piDir = path.join(cwd, '.pi');
  for (const entry of TRUST_RESOURCES) {
    if (fs.existsSync(path.join(piDir, entry))) found.push(path.join('.pi', entry));
  }
  if (fs.existsSync(path.join(cwd, '.agents', 'skills'))) found.push('.agents/skills');
  return found;
}

function folderKey(cwd) {
  return `--${path.resolve(cwd).replace(/^[/\\]/, '').replace(/[/\\:]/g, '-')}--`;
}

function readSessions(agentDir, cwd) {
  const dir = path.join(agentDir, 'sessions', folderKey(cwd));
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(name => name.endsWith('.jsonl'))
    .map(name => ({ name, file: path.join(dir, name), mtime: fs.statSync(path.join(dir, name)).mtimeMs }))
    .sort((left, right) => right.mtime - left.mtime);
}

/** First line of a session file is the authoritative session record. */
function sessionInfo(file) {
  try {
    const first = fs.readFileSync(file, 'utf8').split('\n')[0];
    const record = JSON.parse(first);
    if (record && record.type === 'session' && typeof record.id === 'string') {
      return { id: record.id, cwd: record.cwd || null };
    }
  } catch {
    // An unreadable first line is not a session identity.
  }
  return null;
}

function observedThinkingLevel(file) {
  try {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    let level = null;
    for (const line of lines) {
      if (!line.includes('thinking_level_change')) continue;
      const record = JSON.parse(line);
      if (record && record.type === 'thinking_level_change' && typeof record.thinkingLevel === 'string') {
        level = record.thinkingLevel;
      }
    }
    return level;
  } catch {
    return null;
  }
}

function findSession(agentDir, cwd, { sessionId = null, sinceMs = 0 } = {}) {
  for (const entry of readSessions(agentDir, cwd)) {
    if (!sessionId && entry.mtime < sinceMs) continue;
    const info = sessionInfo(entry.file);
    if (!info) continue;
    if (sessionId && info.id !== sessionId) continue;
    return { ...info, file: entry.file };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Session index: the only authority for resume.
// ---------------------------------------------------------------------------
function indexPath(root) {
  return path.join(root, 'sessions.ndjson');
}

function readIndex(root) {
  try {
    return fs.readFileSync(indexPath(root), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function indexSession(root, record) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  fs.appendFileSync(indexPath(root), `${JSON.stringify(record)}\n`, { mode: 0o600 });
}

function lookupSession(root, sessionId) {
  const entries = readIndex(root).filter(entry => entry.sessionId === sessionId);
  return entries.length > 0 ? entries[entries.length - 1] : null;
}

function acquireRunLock(root) {
  const lockFile = path.join(root, 'run.lock');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const read = () => {
    try {
      return JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    } catch {
      return null;
    }
  };
  const alive = (pid) => {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error && error.code === 'EPERM';
    }
  };
  const existing = read();
  if (existing && alive(existing.pid)) {
    return { ok: false, code: 'FREEPI_BUSY', message: `Another freepi-cli dispatch is active in this HOME (pid ${existing.pid}, since ${existing.at}).`, holder: existing };
  }
  const lock = { pid: process.pid, at: nowIso(), nonce: crypto.randomBytes(6).toString('hex') };
  fs.writeFileSync(lockFile, JSON.stringify(lock), { mode: 0o600 });
  return { ok: true, lock, release: () => {
    const current = read();
    if (current && current.nonce === lock.nonce) {
      try { fs.unlinkSync(lockFile); } catch { /* best effort */ }
    }
  } };
}

function paneIdOf(payload) {
  const result = payload && payload.result;
  if (!result) return { workspaceId: null, paneId: null };
  const workspaceId = result.workspace && result.workspace.workspace_id ? result.workspace.workspace_id : null;
  const paneId = (result.root_pane && result.root_pane.pane_id)
    || (result.pane && result.pane.pane_id)
    || null;
  return { workspaceId, paneId };
}

/**
 * One bounded freepi-cli dispatch.
 * Returns { ok, runtime, role, model, variant, sessionId, text, observedThinking, ... }
 */
function prepareFreePiRun(options = {}) {
  const {
    role = null,
    task,
    model,
    variant,
    cwd,
    sessionId = null,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    ownerAgentDir = path.join(os.homedir(), '.free-pi', 'agent'),
    env = process.env,
    binary = env.FREEPI_BIN || 'free-pi-cli',
    waitMs = READY_TIMEOUT_MS,
  } = options;
  if (typeof task !== 'string' || task.trim() === '') return { ok: false, result: failure('FREEPI_TASK_INVALID', 'A non-empty task is required.') };
  if (typeof model !== 'string' || model.trim() === '') return { ok: false, result: failure('FREEPI_MODEL_MISSING', 'An explicit freepi model id is required.') };
  if (!FREEPI_VARIANTS.includes(variant)) {
    return { ok: false, result: failure('FREEPI_VARIANT_INVALID', `Variant "${String(variant)}" is not one of: ${FREEPI_VARIANTS.join(', ')}.`, { allowed: [...FREEPI_VARIANTS] }) };
  }
  const allowlist = loadModelAllowlist({ env });
  if (!allowlist.ok) return { ok: false, result: failure(allowlist.code, allowlist.message) };
  if (!allowlist.ids.includes(model.trim())) {
    return { ok: false, result: failure('FREEPI_MODEL_UNKNOWN', `Model "${model}" is not in the local freepi catalogue (${allowlist.source}).`, { allowed: allowlist.ids }) };
  }
  if (typeof cwd !== 'string' || !fs.existsSync(cwd)) return { ok: false, result: failure('FREEPI_CWD_INVALID', 'An existing cwd is required.') };
  if (env.HERDR_ENV !== '1') {
    return { ok: false, result: failure('FREEPI_HERDR_REQUIRED', 'freepi-cli has no headless mode; the adapter needs a Herdr session (HERDR_ENV=1).') };
  }
  if (!Number.isInteger(timeoutMs) || (timeoutMs !== 0 && timeoutMs < 1000)) return { ok: false, result: failure('FREEPI_TIMEOUT_INVALID', 'timeoutMs must be 0 (no timeout) or an integer >= 1000.') };

  const root = stateRoot(env);
  const resumeEntry = sessionId === null ? null : lookupSession(root, sessionId);
  if (sessionId !== null) {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') return { ok: false, result: failure('FREEPI_SESSION_INVALID', 'A session id is required to resume.') };
    if (!resumeEntry) {
      return { ok: false, result: failure('FREEPI_SESSION_UNVERIFIED', `Session "${sessionId}" was not produced by this adapter; refusing to resume it.`, { sessionId }) };
    }
    if (!fs.existsSync(resumeEntry.sessionFile)) {
      return { ok: false, result: failure('FREEPI_SESSION_UNVERIFIED', `Session "${sessionId}" index entry has no session file on disk.`, { sessionId }) };
    }
  }

  const runId = `freepi-${(role || 'role').replace(/[^a-z0-9-]/gi, '_')}-${process.pid}-${Date.now()}`;
  const homeDir = resumeEntry ? resumeEntry.home : path.join(root, 'homes', runId);
  if (!resumeEntry) copyTemplate({ root, homeDir, ownerAgentDir });
  const prepared = prepareHome({ homeDir, ownerAgentDir });
  if (!prepared.ok) return { ok: false, result: failure(prepared.code, prepared.message) };
  const agentDir = prepared.agentDir;

  const lock = acquireRunLock(homeDir);
  if (!lock.ok) return { ok: false, result: failure(lock.code, lock.message, { holder: lock.holder }) };

  const runDir = path.join(root, 'runs', runId);
  fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
  const briefFile = path.join(runDir, 'brief.md');
  const resultFile = path.join(runDir, 'result.md');
  const doneFile = path.join(runDir, 'done.marker');
  const brief = [
    '# ECC freepi-cli assignment',
    '',
    `Role: ${role || '(none)'}`,
    `Result file: ${resultFile}`,
    `Done marker: ${doneFile}`,
    '',
    'Do exactly this:',
    '1. Perform the task below in this working directory.',
    '2. Write your final answer as plain text into the result file path above (create it, overwrite it).',
    '3. Then write the single word "done" into the done marker path above.',
    'Do not ask questions; if something is missing, say so inside the result file.',
    '',
    '## Task',
    '',
    task.trim(),
    '',
  ].join('\n');
  fs.writeFileSync(briefFile, brief, { mode: 0o600 });

  const envArgs = [
    ['HOME', homeDir],
    ['FREEPI_NO_AUTO_UPDATE', '1'],
    ['FREEPI_NO_INTRO', '1'],
    ['FREEPI_NO_CHOICE', '1'],
    ['FREEPI_NO_GRAVITY_PIXEL', '1'],
    ['FREEPI_HERDR', '0'],
    ['PI_SKIP_VERSION_CHECK', '1'],
  ].flatMap(([key, value]) => ['--env', `${key}=${value}`]);
  const modelFile = writeDefaultModel(agentDir, { model: model.trim(), variant });
  const launch = sessionId
    ? `${binary} --model ${model.trim()} --session ${sessionId.trim()}`
    : `${binary} --model ${model.trim()} --new`;

  return {
    ok: true,
    ctx: {
      role, model: model.trim(), variant, cwd, sessionId, timeoutMs, env, waitMs,
      root, resumeEntry, runId, homeDir, agentDir, lock, briefFile, resultFile, doneFile,
      brief, envArgs, modelFile, launch,
      startedMs: Date.now(),
    },
  };
}

function finalizeFreePiResult(ctx, { paneId, workspaceId }) {
  const { resultFile, agentDir, cwd, sessionId, startedMs, variant, root, resumeEntry, homeDir, role, model, briefFile } = ctx;
  const text = fs.readFileSync(resultFile, 'utf8').trim();
  if (text === '') return failure('FREEPI_RESULT_EMPTY', 'The agent wrote an empty result file.', { resultFile });
  const session = findSession(agentDir, cwd, { sessionId: sessionId ? sessionId.trim() : null, sinceMs: startedMs - 2_000 });
  if (!session) {
    return failure('FREEPI_SESSION_UNVERIFIED', 'The run produced no verifiable freepi session record.', { resultFile });
  }
  if (sessionId && session.id !== sessionId.trim()) {
    return failure('FREEPI_SESSION_MISMATCH', `Requested session "${sessionId}" but freepi reported "${session.id}".`, { sessionId: session.id });
  }
  const observedThinking = observedThinkingLevel(session.file);
  if (observedThinking !== variant) {
    return failure('FREEPI_VARIANT_UNVERIFIED', `Requested thinking level "${variant}" but the session recorded "${String(observedThinking)}".`, {
      requested: variant,
      observed: observedThinking,
      sessionId: session.id,
      text,
    });
  }
  if (!resumeEntry) {
    indexSession(root, {
      sessionId: session.id,
      home: homeDir,
      sessionFile: session.file,
      cwd: path.resolve(cwd),
      role,
      model,
      variant,
      at: nowIso(),
    });
  }
  return {
    ok: true,
    runtime: RUNTIME,
    role,
    model,
    variant,
    sessionId: session.id,
    text,
    paneId,
    workspaceId,
    observedThinking,
    briefFile,
    resultFile,
    durationMs: Date.now() - startedMs,
  };
}

/**
 * One bounded freepi-cli dispatch (sync variant for direct CLI tests).
 */
function runFreePi(options = {}) {
  const prep = prepareFreePiRun(options);
  if (!prep.ok) return prep.result;
  const ctx = prep.ctx;
  const herdrRun = options.herdrRun || runHerdr;
  let workspaceId = null;
  let paneId = null;
  const cleanup = () => {
    try {
      if (workspaceId) herdrRun(['workspace', 'close', workspaceId], { env: ctx.env });
    } catch { /* best effort */ }
    ctx.lock.release();
  };

  try {
    const created = herdrRun([
      'workspace', 'create',
      '--cwd', path.resolve(ctx.cwd),
      '--label', ctx.runId,
      '--no-focus',
      ...ctx.envArgs,
    ], { env: ctx.env, timeoutMs: 30_000 });
    if (created.status !== 0 || !created.parsed) {
      return failure('FREEPI_PANE_FAILED', `herdr workspace create failed: ${created.stderr || created.error?.message || `exit ${created.status}`}`);
    }
    const ids = paneIdOf(created.parsed);
    workspaceId = ids.workspaceId;
    paneId = ids.paneId;
    if (!workspaceId || !paneId) return failure('FREEPI_PANE_FAILED', 'herdr workspace create returned no workspace or pane id.', { payload: created.parsed });

    herdrRun(['pane', 'run', paneId, ctx.launch], { env: ctx.env, timeoutMs: 30_000 });

    const readyPattern = new RegExp(`thinking: (${FREEPI_VARIANTS.join('|')})`);
    const trustPattern = /Trust this folder\? \[y\/N\]/;
    const readyDeadline = Date.now() + ctx.waitMs;
    let ready = false;
    let trustAnswered = false;
    while (Date.now() < readyDeadline) {
      const snapshot = herdrRun(['pane', 'read', paneId, '--source', 'recent-unwrapped', '--lines', '40'], { env: ctx.env, timeoutMs: 15_000 });
      const body = String(snapshot.stdout || '');
      if (!trustAnswered && trustPattern.test(body)) {
        const local = localTrustResources(path.resolve(ctx.cwd));
        if (local.length > 0) {
          return failure(
            'FREEPI_PROJECT_TRUST_REQUIRED',
            `The assignment folder carries trust-requiring project settings (${local.join(', ')}); trusting them runs repository-supplied code and needs an explicit owner decision.`,
            { cwd: path.resolve(ctx.cwd), resources: local },
          );
        }
        herdrRun(['pane', 'send-text', paneId, 'y'], { env: ctx.env, timeoutMs: 15_000 });
        herdrRun(['pane', 'send-keys', paneId, 'enter'], { env: ctx.env, timeoutMs: 15_000 });
        trustAnswered = true;
        sleepSync(POLL_MS);
        continue;
      }
      if (readyPattern.test(body) && !body.includes('Startup is still in progress')) {
        ready = true;
        break;
      }
      sleepSync(POLL_MS);
    }
    if (!ready) {
      const tail = herdrRun(['pane', 'read', paneId, '--source', 'recent-unwrapped', '--lines', '40'], { env: ctx.env });
      return failure('FREEPI_READY_TIMEOUT', 'free-pi-cli did not reach an interactive prompt.', { paneTail: tail.stdout.slice(-1200), modelFile: ctx.modelFile });
    }

    herdrRun(['pane', 'send-text', paneId, ctx.brief], { env: ctx.env, timeoutMs: 30_000 });
    herdrRun(['pane', 'send-keys', paneId, 'enter'], { env: ctx.env, timeoutMs: 30_000 });

    const deadline = ctx.timeoutMs > 0 ? Date.now() + ctx.timeoutMs : Infinity;
    while (Date.now() < deadline) {
      if (fs.existsSync(ctx.doneFile) && fs.existsSync(ctx.resultFile)) break;
      sleepSync(POLL_MS);
    }
    if (!(fs.existsSync(ctx.doneFile) && fs.existsSync(ctx.resultFile))) {
      const tail = herdrRun(['pane', 'read', paneId, '--source', 'recent-unwrapped', '--lines', '60'], { env: ctx.env });
      return failure('FREEPI_TIMEOUT', `free-pi-cli did not write the done marker within ${ctx.timeoutMs} ms.`, {
        paneTail: tail.stdout.slice(-1500),
        briefFile: ctx.briefFile,
        unknownOutcome: true,
        retryable: false,
      });
    }

    return finalizeFreePiResult(ctx, { paneId, workspaceId });
  } finally {
    cleanup();
  }
}

/**
 * Non-blocking async freepi-cli dispatch with AbortSignal cleanup.
 */
async function runFreePiAsync(options = {}) {
  const signal = options.signal || null;
  if (signal && signal.aborted) {
    return failure('FREEPI_CANCELLED', 'freepi-cli dispatch aborted before start.', {
      dispatched: false,
      taskStatus: 'FAILED',
      unknownOutcome: false,
      cleanupConfirmed: true,
      retryable: false,
    });
  }
  const prep = prepareFreePiRun(options);
  if (!prep.ok) return prep.result;
  const ctx = prep.ctx;
  const invokeHerdr = options.herdrRunAsync
    || (typeof options.herdrRun === 'function' ? async (a, o) => Promise.resolve(options.herdrRun(a, o)) : null)
    || ((a, o) => runHerdrAsync(a, { ...o, signal }));

  let workspaceId = null;
  let paneId = null;
  let workspaceClosed = false;
  const cleanup = async () => {
    try {
      if (workspaceId) {
        const closed = await runHerdrAsync(['workspace', 'close', workspaceId], { env: ctx.env, timeoutMs: 15_000 });
        workspaceClosed = closed.status === 0;
      }
    } catch { /* best effort */ }
    ctx.lock.release();
  };

  try {
    const created = await invokeHerdr([
      'workspace', 'create',
      '--cwd', path.resolve(ctx.cwd),
      '--label', ctx.runId,
      '--no-focus',
      ...ctx.envArgs,
    ], { env: ctx.env, timeoutMs: 30_000 });
    if (signal && signal.aborted) {
      return failure('FREEPI_ABORTED_UNKNOWN', 'freepi-cli dispatch aborted during workspace setup.', {
        dispatched: Boolean(workspaceId),
        taskStatus: workspaceId ? 'UNKNOWN_OUTCOME' : 'FAILED',
        unknownOutcome: Boolean(workspaceId),
        retryable: false,
      });
    }
    if (created.status !== 0 || !created.parsed) {
      return failure('FREEPI_PANE_FAILED', `herdr workspace create failed: ${created.stderr || created.error?.message || `exit ${created.status}`}`);
    }
    const ids = paneIdOf(created.parsed);
    workspaceId = ids.workspaceId;
    paneId = ids.paneId;
    if (!workspaceId || !paneId) return failure('FREEPI_PANE_FAILED', 'herdr workspace create returned no workspace or pane id.', { payload: created.parsed });

    await invokeHerdr(['pane', 'run', paneId, ctx.launch], { env: ctx.env, timeoutMs: 30_000 });

    const readyPattern = new RegExp(`thinking: (${FREEPI_VARIANTS.join('|')})`);
    const trustPattern = /Trust this folder\? \[y\/N\]/;
    const readyDeadline = Date.now() + ctx.waitMs;
    let ready = false;
    let trustAnswered = false;
    while (Date.now() < readyDeadline) {
      if (signal && signal.aborted) {
        return failure('FREEPI_ABORTED_UNKNOWN', 'freepi-cli dispatch aborted while waiting for ready prompt.', {
          dispatched: true,
          taskStatus: 'UNKNOWN_OUTCOME',
          unknownOutcome: true,
          retryable: false,
        });
      }
      const snapshot = await invokeHerdr(['pane', 'read', paneId, '--source', 'recent-unwrapped', '--lines', '40'], { env: ctx.env, timeoutMs: 15_000 });
      const body = String(snapshot.stdout || '');
      if (!trustAnswered && trustPattern.test(body)) {
        const local = localTrustResources(path.resolve(ctx.cwd));
        if (local.length > 0) {
          return failure(
            'FREEPI_PROJECT_TRUST_REQUIRED',
            `The assignment folder carries trust-requiring project settings (${local.join(', ')}); trusting them runs repository-supplied code and needs an explicit owner decision.`,
            { cwd: path.resolve(ctx.cwd), resources: local },
          );
        }
        await invokeHerdr(['pane', 'send-text', paneId, 'y'], { env: ctx.env, timeoutMs: 15_000 });
        await invokeHerdr(['pane', 'send-keys', paneId, 'enter'], { env: ctx.env, timeoutMs: 15_000 });
        trustAnswered = true;
        await sleepAsync(POLL_MS, signal);
        continue;
      }
      if (readyPattern.test(body) && !body.includes('Startup is still in progress')) {
        ready = true;
        break;
      }
      await sleepAsync(POLL_MS, signal);
    }
    if (!ready) {
      const tail = await invokeHerdr(['pane', 'read', paneId, '--source', 'recent-unwrapped', '--lines', '40'], { env: ctx.env });
      return failure('FREEPI_READY_TIMEOUT', 'free-pi-cli did not reach an interactive prompt.', { paneTail: tail.stdout.slice(-1200), modelFile: ctx.modelFile });
    }

    await invokeHerdr(['pane', 'send-text', paneId, ctx.brief], { env: ctx.env, timeoutMs: 30_000 });
    await invokeHerdr(['pane', 'send-keys', paneId, 'enter'], { env: ctx.env, timeoutMs: 30_000 });

    const deadline = ctx.timeoutMs > 0 ? Date.now() + ctx.timeoutMs : Infinity;
    while (Date.now() < deadline) {
      if (fs.existsSync(ctx.doneFile) && fs.existsSync(ctx.resultFile)) break;
      if (signal && signal.aborted) {
        return failure('FREEPI_ABORTED_UNKNOWN', 'freepi-cli dispatch aborted in flight; outcome unknown.', {
          dispatched: true,
          taskStatus: 'UNKNOWN_OUTCOME',
          unknownOutcome: true,
          retryable: false,
        });
      }
      await sleepAsync(POLL_MS, signal);
    }
    if (!(fs.existsSync(ctx.doneFile) && fs.existsSync(ctx.resultFile))) {
      const tail = await invokeHerdr(['pane', 'read', paneId, '--source', 'recent-unwrapped', '--lines', '60'], { env: ctx.env });
      return failure('FREEPI_TIMEOUT', `free-pi-cli did not write the done marker within ${ctx.timeoutMs} ms.`, {
        paneTail: tail.stdout.slice(-1500),
        briefFile: ctx.briefFile,
        unknownOutcome: true,
        retryable: false,
      });
    }

    return finalizeFreePiResult(ctx, { paneId, workspaceId });
  } finally {
    await cleanup();
    // eslint-disable-next-line no-unused-vars
    void workspaceClosed;
  }
}

module.exports = {
  RUNTIME,
  FREEPI_VARIANTS,
  DEFAULT_TIMEOUT_MS,
  READY_TIMEOUT_MS,
  stateRoot,
  ensureMcpConfig,
  prepareHome,
  copyTemplate,
  loadModelAllowlist,
  localTrustResources,
  writeDefaultModel,
  findSession,
  sessionInfo,
  observedThinkingLevel,
  readIndex,
  lookupSession,
  acquireRunLock,
  runFreePi,
  runFreePiAsync,
};
