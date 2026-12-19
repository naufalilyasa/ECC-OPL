'use strict';

/**
 * AGY-main dispatch helper.
 *
 * Antigravity CLI (AGY) as the main agent has no ECC prompt hook or external
 * dispatcher: this helper is the single CLI path it calls through its
 * run_command tool. It resolves the role from the canonical ECC agent config
 * (same resolver as OpenCode-main) and dispatches by configured runtime:
 *
 * - opencode        -> `opencode run --agent <role>` (headless, verified session)
 * - codebuddy-cli   -> codebuddy.js runCodeBuddy (verified session on resume)
 * - freepi-cli      -> freepi-cli.js runFreePi (Herdr TUI pane + result files)
 * - antigravity-cli -> native AGY subagent (no external dispatch)
 *
 * Failures are explicit codes, never a silent native fallback. External
 * dispatches share the repository admission cap (max 2 concurrent) with the
 * existing external-admission store.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { loadAgentConfig, resolveAgentConfig, AgentConfigError } = require('../lib/agent-config/resolver');
const { runCodeBuddy } = require('./codebuddy');
const { runFreePi } = require('./freepi-cli');
const { sameRepositoryWorktree } = require('./herdr');
const { acquireAdmission, releaseAdmission, sha256 } = require('./external-admission');

const CURRENT_RUNTIME = 'antigravity-cli';
const OPENCODE_TIMEOUT_MS = 300_000;
const CODEBUDDY_TIMEOUT_MS = 180_000;
const ROLE_RE = /^[a-z][a-z0-9-]*$/;

function parseFlags(argv) {
  const flags = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        index += 1;
      }
    } else {
      flags._.push(arg);
    }
  }
  return flags;
}

function composeOpenCodeModel(model, variant) {
  if (typeof model !== 'string' || model.trim() === '') return null;
  return typeof variant === 'string' && variant.trim() !== '' ? `${model}#${variant}` : model;
}

function parseOpenCodeStream(stdout) {
  const events = [];
  for (const raw of String(stdout || '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      // Non-JSON lines are ignored; success still requires a parsed session.
    }
  }
  let sessionId = null;
  const texts = [];
  for (const event of events) {
    if (!sessionId && typeof event.sessionID === 'string' && event.sessionID !== '') sessionId = event.sessionID;
    if (event.type === 'text' && event.part && typeof event.part.text === 'string' && event.part.text !== '') {
      texts.push(event.part.text);
    }
  }
  return { sessionId, text: texts.join('\n').trim() };
}

function configHome(env = process.env) {
  if (env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)) return env.XDG_CONFIG_HOME;
  return path.join(os.homedir(), '.config');
}

function stateDirFor(repository, env = process.env) {
  const home = os.homedir();
  const base = env.XDG_STATE_HOME && path.isAbsolute(env.XDG_STATE_HOME)
    ? env.XDG_STATE_HOME
    : path.join(home, '.local', 'state');
  return path.join(base, 'ecc-agent-routing', sha256(path.resolve(repository)));
}

function ownerAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error && error.code === 'EPERM';
  }
}

function resolveRoleForMain({ role, repository, env = process.env }) {
  const loaded = loadAgentConfig({ projectRoot: repository, env });
  const knownRoles = Object.keys(loaded.config.roles || {});
  return resolveAgentConfig({ role, currentRuntime: CURRENT_RUNTIME, knownRoles, projectRoot: repository, env });
}

function exportOpenCodeSession(sessionId, repository, { run } = {}) {
  const home = (() => {
    try {
      return os.userInfo().homedir;
    } catch {
      return process.env.HOME;
    }
  })();
  const args = ['session', 'export', sessionId];
  const options = {
    cwd: repository,
    env: { ...process.env, HOME: home, XDG_STATE_HOME: path.join(home, '.local', 'state') },
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 64 * 1024 * 1024,
    shell: false,
  };
  const result = typeof run === 'function'
    ? run(args, options)
    : spawnSync(process.env.OPENCODE_BIN || 'opencode', args, options);
  if (!result || result.error || result.status !== 0) {
    return { ok: false, code: 'OPENCODE_SESSION_UNVERIFIED', message: 'OpenCode session export failed.' };
  }
  let exported;
  try {
    exported = JSON.parse(String(result.stdout || ''));
  } catch {
    return { ok: false, code: 'OPENCODE_SESSION_UNVERIFIED', message: 'OpenCode session export was not JSON.' };
  }
  const info = exported && exported.info;
  if (!info || info.id !== sessionId) {
    return { ok: false, code: 'OPENCODE_SESSION_UNVERIFIED', message: `Session "${sessionId}" was not found.` };
  }
  const directory = info.location && info.location.directory;
  if (!sameRepositoryWorktree(directory, repository)) {
    return {
      ok: false,
      code: 'OPENCODE_SESSION_WRONG_REPOSITORY',
      message: `Session "${sessionId}" belongs to a different repository.`,
      sessionDirectory: directory || null,
    };
  }
  return { ok: true, info };
}

function dispatchOpenCode({ role, task, resolution, repository, session, run }) {
  const model = composeOpenCodeModel(resolution.model, resolution.variant);
  if (!model) {
    return { ok: false, code: 'OPENCODE_MODEL_MISSING', message: `Role "${role}" has no OpenCode model configured.` };
  }
  if (typeof session === 'string' && session.trim() !== '') {
    const verified = exportOpenCodeSession(session, repository, { run });
    if (!verified.ok) return { ...verified, runtime: 'opencode', role };
  }
  const args = [
    'run', '--auto', '--format', 'json',
    '--agent', role,
    '--model', model,
    '--title', `agy-main ${role}`,
  ];
  if (typeof session === 'string' && session.trim() !== '') args.push('--session', session);
  args.push(task);
  const options = {
    cwd: repository,
    env: process.env,
    encoding: 'utf8',
    timeout: OPENCODE_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
    shell: false,
  };
  const proc = typeof run === 'function'
    ? run(args, options)
    : spawnSync(process.env.OPENCODE_BIN || 'opencode', args, options);
  if (!proc || proc.error) {
    return {
      ok: false,
      runtime: 'opencode',
      role,
      code: 'OPENCODE_RUN_FAILED',
      message: proc && proc.error ? String(proc.error.message || proc.error) : 'opencode run produced no result.',
    };
  }
  const parsed = parseOpenCodeStream(proc.stdout);
  if (proc.status !== 0) {
    return {
      ok: false,
      runtime: 'opencode',
      role,
      code: 'OPENCODE_RUN_FAILED',
      message: `opencode run exited with ${String(proc.status)}.`,
      stderr: String(proc.stderr || '').trim().slice(0, 500),
      sessionId: parsed.sessionId,
    };
  }
  if (!parsed.sessionId || parsed.text === '') {
    return {
      ok: false,
      runtime: 'opencode',
      role,
      code: 'OPENCODE_RESULT_MISSING',
      message: 'opencode run emitted no session or text result.',
      stderr: String(proc.stderr || '').trim().slice(0, 500),
      sessionId: parsed.sessionId,
    };
  }
  if (typeof session === 'string' && session.trim() !== '' && parsed.sessionId !== session) {
    return {
      ok: false,
      runtime: 'opencode',
      role,
      code: 'OPENCODE_SESSION_MISMATCH',
      message: `Requested session "${session}" but OpenCode reported "${parsed.sessionId}".`,
      sessionId: parsed.sessionId,
    };
  }
  return {
    ok: true,
    runtime: 'opencode',
    role,
    model: resolution.model,
    variant: resolution.variant ?? null,
    sessionId: parsed.sessionId,
    text: parsed.text,
    dispatched: true,
  };
}

function dispatchCodeBuddy({ role, task, resolution, repository, session }) {
  if (typeof resolution.model !== 'string' || resolution.model.trim() === '') {
    return { ok: false, runtime: 'codebuddy-cli', role, code: 'CODEBUDDY_MODEL_MISSING', message: `Role "${role}" has no CodeBuddy model configured.` };
  }
  const run = runCodeBuddy({
    prompt: task,
    model: resolution.model,
    modelAllowlist: [resolution.model],
    agent: role,
    variant: resolution.variant ?? undefined,
    ...(typeof session === 'string' && session.trim() !== '' ? { resumeSessionId: session } : {}),
    permissionMode: 'plan',
    tools: ['Read'],
    maxTurns: 4,
    cwd: repository,
    timeoutMs: CODEBUDDY_TIMEOUT_MS,
  });
  if (!run.ok) {
    return {
      ok: false,
      runtime: 'codebuddy-cli',
      role,
      code: run.code || 'CODEBUDDY_RUN_FAILED',
      message: run.message || 'CodeBuddy run failed.',
      sessionId: run.sessionId || null,
    };
  }
  if (typeof session === 'string' && session.trim() !== '' && run.sessionId !== session) {
    return {
      ok: false,
      runtime: 'codebuddy-cli',
      role,
      code: 'CODEBUDDY_SESSION_MISMATCH',
      message: `Requested session "${session}" but CodeBuddy reported "${run.sessionId}".`,
      sessionId: run.sessionId || null,
    };
  }
  return {
    ok: true,
    runtime: 'codebuddy-cli',
    role,
    model: resolution.model,
    variant: resolution.variant ?? null,
    sessionId: run.sessionId || null,
    observedModel: run.observedModel || null,
    text: run.text,
    dispatched: true,
  };
}

function dispatchFreePi({ role, task, resolution, repository, session = '' }) {
  if (typeof resolution.model !== 'string' || resolution.model.trim() === '') {
    return { ok: false, runtime: 'freepi-cli', role, code: 'FREEPI_MODEL_MISSING', message: `Role "${role}" has no freepi model configured.` };
  }
  const run = runFreePi({
    role,
    task,
    model: resolution.model,
    variant: resolution.variant,
    cwd: repository,
    sessionId: session === '' ? null : session,
    timeoutMs: 240_000,
  });
  if (!run.ok) {
    return {
      ok: false,
      runtime: 'freepi-cli',
      role,
      code: run.code || 'FREEPI_FAILED',
      message: run.message || 'freepi-cli run failed.',
      sessionId: run.sessionId || null,
    };
  }
  return {
    ok: true,
    runtime: 'freepi-cli',
    role,
    model: resolution.model,
    variant: resolution.variant ?? null,
    sessionId: run.sessionId || null,
    observedThinking: run.observedThinking || null,
    text: run.text,
    dispatched: true,
  };
}
function writeLog(record, env = process.env) {
  try {
    const dir = path.join(configHome(env), 'ecc-opl');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'agy-main-dispatch.log'), `${JSON.stringify(record)}\n`);
    return null;
  } catch (error) {
    return error.message;
  }
}

function main(argv = process.argv.slice(2), deps = {}) {
  const flags = parseFlags(argv);
  let role = typeof flags.role === 'string' ? flags.role.trim() : '';
  let task = typeof flags.task === 'string' ? flags.task.trim() : '';
  if (!role && task) {
    const mention = /^@([a-z][a-z0-9-]*)\s+([\s\S]+)$/.exec(task);
    if (mention) {
      role = mention[1];
      task = mention[2].trim();
    }
  }
  const repository = path.resolve(typeof flags.repository === 'string' ? flags.repository : process.cwd());
  const session = typeof flags.session === 'string' ? flags.session.trim() : '';
  const emit = (result) => {
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return result.ok ? 0 : 1;
  };
  if (!role || !ROLE_RE.test(role)) return emit({ ok: false, code: 'CLI_USAGE', message: '--role (or a leading @role in --task) is required.' });
  if (!task) return emit({ ok: false, code: 'CLI_USAGE', message: '--task is required.' });
  if (!fs.existsSync(repository) || !fs.statSync(repository).isDirectory()) {
    return emit({ ok: false, code: 'REPOSITORY_INVALID', message: `Repository path "${repository}" is not a directory.` });
  }
  let resolution;
  try {
    resolution = resolveRoleForMain({ role, repository });
  } catch (error) {
    if (error instanceof AgentConfigError) return emit({ ok: false, code: error.code, message: error.message });
    return emit({ ok: false, code: 'CONFIG_UNREADABLE', message: error.message });
  }
  const base = {
    role,
    runtime: resolution.runtime,
    model: resolution.model,
    variant: resolution.variant ?? null,
    repository,
    sessionRequested: session || null,
  };
  let result;
  const dispatchId = `d-${process.pid}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const startedMs = Date.now();
  // Append-only activity record for universal-live: one start line before the
  // dispatch and one end line after it. No prompt or secret is written.
  writeLog({
    event: 'start',
    dispatchId,
    at: new Date().toISOString(),
    role,
    runtime: resolution.runtime,
    model: resolution.model ?? null,
    variant: resolution.variant ?? null,
    sessionRequested: session || null,
    repository,
  });
  if (resolution.runtime === 'antigravity-cli') {
    result = {
      ok: true,
      ...base,
      mode: 'native',
      dispatched: false,
      message: `Role "${role}" is configured for antigravity-cli; use an AGY native subagent.`,
    };
  } else if (resolution.runtime === 'opencode' || resolution.runtime === 'codebuddy-cli' || resolution.runtime === 'freepi-cli') {
    const stateDir = deps.stateDir || stateDirFor(repository);
    const runId = `agy-main-${role}-${process.pid}-${Date.now()}`;
    const admission = acquireAdmission({
      stateDir,
      runId,
      executionId: runId,
      transport: 'agy-main',
      collectOccupants: () => ({ managed: [], herdr: [] }),
      // A killed helper never reaches its finally block; release only when the
      // recorded owner process is confirmed dead.
      resolveReservation: (reservation) => (
        reservation && !reservation.released && !ownerAlive(reservation.ownerPid)
          ? { released: true, disposition: 'owner-process-dead' }
          : null
      ),
    });
    if (!admission.ok) {
      result = { ok: false, ...base, code: admission.code, capacity: admission.capacity || null };
    } else {
      try {
        if (resolution.runtime === 'opencode') {
          result = dispatchOpenCode({ role, task, resolution, repository, session, run: deps.run });
        } else if (resolution.runtime === 'codebuddy-cli') {
          result = dispatchCodeBuddy({ role, task, resolution, repository, session });
        } else {
          // freepi-cli resume is verified against the adapter's own session index.
          result = dispatchFreePi({ role, task, resolution, repository, session });
        }
      } finally {
        releaseAdmission({ stateDir, reservation: admission.reservation, disposition: 'settled' });
      }
    }
  } else {
    result = { ok: false, ...base, code: 'ROUTING_RUNTIME_UNSUPPORTED', message: `Unsupported runtime "${resolution.runtime}".` };
  }
  const excerpt = result.ok && typeof result.text === 'string' && result.text.trim() !== ''
    ? result.text.replace(/\s+/g, ' ').trim().slice(0, 140)
    : null;
  const message = !result.ok && typeof result.message === 'string'
    ? result.message.replace(/\s+/g, ' ').trim().slice(0, 200)
    : null;
  const logError = writeLog({
    event: 'end',
    dispatchId,
    at: new Date().toISOString(),
    role,
    runtime: resolution.runtime,
    model: resolution.model,
    variant: resolution.variant ?? null,
    sessionRequested: session || null,
    sessionId: result.sessionId || null,
    ok: result.ok === true,
    code: result.code || null,
    durationMs: Date.now() - startedMs,
    message,
    excerpt,
  });
  if (logError) result.logError = logError;
  return emit(result);
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  CURRENT_RUNTIME,
  OPENCODE_TIMEOUT_MS,
  CODEBUDDY_TIMEOUT_MS,
  parseFlags,
  composeOpenCodeModel,
  parseOpenCodeStream,
  resolveRoleForMain,
  exportOpenCodeSession,
  main,
};
