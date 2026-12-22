'use strict';

/**
 * Shared ECC role delegation executor for OpenCode-main, @mention routing,
 * and AGY-main.
 *
 * Uses the canonical agent-config resolver, enforces capability contracts,
 * checks combined repository admission, verifies exact session resumes,
 * normalizes results without fabricating observed model/variant telemetry,
 * and writes privacy-safe start/end audit records.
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
const {
  acquireAdmission,
  releaseAdmission,
  resolveCanonicalRepository,
  resolveRoutingStateDir,
  sha256,
} = require('./external-admission');

const ROLE_RE = /^[a-z][a-z0-9-]*$/;
const OPENCODE_TIMEOUT_MS = 300_000;
const CODEBUDDY_TIMEOUT_MS = 180_000;
const AGY_TIMEOUT_MS = 180_000;
const FREEPI_TIMEOUT_MS = 240_000;

const VALID_TRIGGERS = Object.freeze([
  'autonomous',
  'explicit_mention',
  'explicit_owner_delegation',
  'manual_helper',
  'test',
  'unknown',
]);

const FORBIDDEN_OVERRIDE_KEYS = Object.freeze([
  'runtime',
  'model',
  'variant',
  'executable',
  'binary',
  'command',
  'permissionMode',
  'concurrencyLimit',
  'limit',
  'stateDir',
  'tools',
]);

const WRITE_OR_EXEC_ROLES = new Set(['tdd-guide', 'e2e-runner', 'build-error-resolver', 'doc-updater', 'code-simplifier']);
const inFlightKeys = new Set();

function configHome(env = process.env) {
  if (env && typeof env.XDG_CONFIG_HOME === 'string' && path.isAbsolute(env.XDG_CONFIG_HOME)) {
    return env.XDG_CONFIG_HOME;
  }
  return path.join(os.homedir(), '.config');
}

function repoRef(canonicalRepo) {
  const base = path.basename(canonicalRepo) || 'root';
  return `${base}:${sha256(canonicalRepo).slice(0, 12)}`;
}

function redactRef(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  return sha256(value.trim()).slice(0, 16);
}

function normalizeTrigger(trigger) {
  return VALID_TRIGGERS.includes(trigger) ? trigger : 'unknown';
}

function capabilitiesFor(runtime, role) {
  if (runtime === 'codebuddy-cli') {
    const limitations = [];
    if (WRITE_OR_EXEC_ROLES.has(role)) {
      limitations.push('codebuddy_plan_read_only_proposal_only');
    }
    return {
      capabilities: {
        readAnalysis: true,
        proposalGeneration: true,
        fileModification: false,
        commandExecution: false,
        sessionContinuation: true,
        modelObservation: true,
        variantObservation: false,
      },
      limitations,
    };
  }
  if (runtime === 'antigravity-cli') {
    const limitations = ['agy_print_model_variant_not_observable'];
    if (WRITE_OR_EXEC_ROLES.has(role)) {
      limitations.push('agy_plan_sandbox_no_unapproved_writes');
    }
    return {
      capabilities: {
        readAnalysis: true,
        proposalGeneration: true,
        fileModification: false,
        commandExecution: false,
        sessionContinuation: true,
        modelObservation: false,
        variantObservation: false,
      },
      limitations,
    };
  }
  if (runtime === 'freepi-cli') {
    return {
      capabilities: {
        readAnalysis: true,
        proposalGeneration: true,
        fileModification: true,
        commandExecution: true,
        sessionContinuation: true,
        modelObservation: false,
        variantObservation: true,
      },
      limitations: ['freepi_model_not_observable', 'requires_herdr_env'],
    };
  }
  if (runtime === 'opencode') {
    return {
      capabilities: {
        readAnalysis: true,
        proposalGeneration: true,
        fileModification: true,
        commandExecution: true,
        sessionContinuation: true,
        modelObservation: false,
        variantObservation: false,
      },
      limitations: [],
    };
  }
  return {
    capabilities: {
      readAnalysis: false,
      proposalGeneration: false,
      fileModification: false,
      commandExecution: false,
      sessionContinuation: false,
      modelObservation: false,
      variantObservation: false,
    },
    limitations: ['unsupported_runtime'],
  };
}

function writeDispatchLog(record, { env = process.env, logPath = null } = {}) {
  try {
    const target = logPath
      || (env && env.ECC_DISPATCH_LOG)
      || path.join(configHome(env), 'ecc-opl', 'agy-main-dispatch.log');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.appendFileSync(target, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    return null;
  } catch (error) {
    return error.message;
  }
}

function sessionIndexPath(stateDir, runtime) {
  return path.join(stateDir, `${runtime}-sessions.ndjson`);
}

function recordVerifiedSession(stateDir, runtime, { sessionId, role, repository }) {
  if (!stateDir || !sessionId) return;
  try {
    const file = sessionIndexPath(stateDir, runtime);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const entry = {
      sessionId,
      runtime,
      role,
      repository: resolveCanonicalRepository(repository),
      at: new Date().toISOString(),
    };
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  } catch {
    // Session index write failure fails closed on subsequent resume lookup.
  }
}

function findSessionInAllIndexes(stateBaseDir, runtime, sessionId) {
  if (!fs.existsSync(stateBaseDir)) return null;
  let dirs = [];
  try {
    dirs = fs.readdirSync(stateBaseDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  } catch {
    return null;
  }
  for (const dir of dirs) {
    const file = sessionIndexPath(path.join(stateBaseDir, dir), runtime);
    if (!fs.existsSync(file)) continue;
    try {
      const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const parsed = JSON.parse(lines[i]);
        if (parsed && parsed.sessionId === sessionId) return parsed;
      }
    } catch {
      continue;
    }
  }
  return null;
}

function verifyExternalSessionOwnership({ stateDir, runtime, sessionId, repository, env = process.env, homeDir = os.homedir() }) {
  const canonicalRepo = resolveCanonicalRepository(repository);
  const localFile = sessionIndexPath(stateDir, runtime);
  if (fs.existsSync(localFile)) {
    try {
      const lines = fs.readFileSync(localFile, 'utf8').split('\n').filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const entry = JSON.parse(lines[i]);
        if (entry && entry.sessionId === sessionId) {
          if (resolveCanonicalRepository(entry.repository) !== canonicalRepo) {
            return {
              ok: false,
              code: `${runtime.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_SESSION_WRONG_REPOSITORY`,
              message: `Session "${sessionId}" belongs to a different repository.`,
            };
          }
          return { ok: true, entry };
        }
      }
    } catch {
      // Fall through to fail closed.
    }
  }
  const stateBase = env && env.XDG_STATE_HOME && path.isAbsolute(env.XDG_STATE_HOME)
    ? env.XDG_STATE_HOME
    : path.join(homeDir, '.local', 'state');
  const other = findSessionInAllIndexes(path.join(stateBase, 'ecc-agent-routing'), runtime, sessionId);
  if (other) {
    return {
      ok: false,
      code: `${runtime.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_SESSION_WRONG_REPOSITORY`,
      message: `Session "${sessionId}" belongs to repository "${other.repository}", not "${canonicalRepo}".`,
    };
  }
  return {
    ok: false,
    code: `${runtime.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_SESSION_UNVERIFIED`,
    message: `Session "${sessionId}" could not be verified for ${runtime} in this repository.`,
  };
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

function exportOpenCodeSession(sessionId, repository, { run, homeDir = os.homedir() } = {}) {
  const args = ['session', 'export', sessionId];
  const options = {
    cwd: repository,
    env: { ...process.env, HOME: homeDir, XDG_STATE_HOME: path.join(homeDir, '.local', 'state') },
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

function runOpenCodeAdapter({ role, task, resolution, repository, session, run, homeDir, signal }) {
  if (signal && signal.aborted) {
    return { ok: false, transportOk: false, dispatched: false, code: 'OPENCODE_CANCELLED', taskStatus: 'FAILED', message: 'Cancelled before dispatch.' };
  }
  const model = composeOpenCodeModel(resolution.model, resolution.variant);
  if (!model) {
    return { ok: false, transportOk: false, dispatched: false, code: 'OPENCODE_MODEL_MISSING', taskStatus: 'FAILED', message: `Role "${role}" has no OpenCode model configured.` };
  }
  if (typeof session === 'string' && session.trim() !== '') {
    const verified = exportOpenCodeSession(session, repository, { run, homeDir });
    if (!verified.ok) return { ...verified, transportOk: false, dispatched: false, taskStatus: 'FAILED' };
  }
  const args = [
    'run', '--auto', '--format', 'json',
    '--agent', role,
    '--model', model,
    '--title', `ecc-delegate ${role}`,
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
  if (!proc) {
    return { ok: false, transportOk: false, dispatched: false, code: 'OPENCODE_RUN_FAILED', taskStatus: 'FAILED', message: 'opencode run produced no result.' };
  }
  const timedOut = proc.signal === 'SIGTERM' || proc.signal === 'SIGKILL' || proc.error?.code === 'ETIMEDOUT';
  if (proc.error) {
    return {
      ok: false,
      transportOk: false,
      dispatched: timedOut,
      code: timedOut ? 'OPENCODE_TIMEOUT_UNKNOWN' : 'OPENCODE_RUN_FAILED',
      taskStatus: timedOut ? 'UNKNOWN_OUTCOME' : 'FAILED',
      unknownOutcome: timedOut,
      message: String(proc.error.message || proc.error),
    };
  }
  const parsed = parseOpenCodeStream(proc.stdout);
  if (proc.status !== 0) {
    return {
      ok: false,
      transportOk: false,
      dispatched: true,
      code: timedOut ? 'OPENCODE_TIMEOUT_UNKNOWN' : 'OPENCODE_RUN_FAILED',
      taskStatus: timedOut ? 'UNKNOWN_OUTCOME' : 'FAILED',
      unknownOutcome: timedOut,
      message: `opencode run exited with ${String(proc.status)}.`,
      sessionId: parsed.sessionId,
    };
  }
  if (!parsed.sessionId || parsed.text === '') {
    return {
      ok: false,
      transportOk: true,
      dispatched: true,
      code: 'OPENCODE_RESULT_MISSING',
      taskStatus: 'UNKNOWN_OUTCOME',
      unknownOutcome: true,
      message: 'opencode run emitted no session or text result.',
      sessionId: parsed.sessionId,
    };
  }
  if (typeof session === 'string' && session.trim() !== '' && parsed.sessionId !== session) {
    return {
      ok: false,
      transportOk: true,
      dispatched: true,
      code: 'OPENCODE_SESSION_MISMATCH',
      taskStatus: 'FAILED',
      message: `Requested session "${session}" but OpenCode reported "${parsed.sessionId}".`,
      sessionId: parsed.sessionId,
    };
  }
  return {
    ok: true,
    transportOk: true,
    dispatched: true,
    taskStatus: 'RESULT_AVAILABLE',
    observedModel: null,
    observedVariant: null,
    sessionId: parsed.sessionId,
    sessionVerified: true,
    text: parsed.text,
  };
}

function runAgyHeadlessAdapter({ role, task, resolution, repository, session, stateDir, env = process.env, homeDir = os.homedir(), run }) {
  const agy = (env && env.AGY_PATH) || path.join(homeDir, '.local', 'bin', 'agy');
  if (typeof run !== 'function' && !fs.existsSync(agy)) {
    return { ok: false, transportOk: false, dispatched: false, code: 'AGY_UNAVAILABLE', taskStatus: 'FAILED', message: `AGY executable not found at ${agy}.` };
  }
  if (typeof session === 'string' && session.trim() !== '') {
    const owned = verifyExternalSessionOwnership({ stateDir, runtime: 'antigravity-cli', sessionId: session.trim(), repository, env, homeDir });
    if (!owned.ok) {
      return {
        ok: false,
        transportOk: false,
        dispatched: false,
        code: owned.code === 'ANTIGRAVITY_CLI_SESSION_WRONG_REPOSITORY' ? 'AGY_SESSION_WRONG_REPOSITORY' : 'AGY_SESSION_UNVERIFIED',
        taskStatus: 'FAILED',
        message: owned.message,
      };
    }
  }
  const args = [
    '--model', resolution.model,
    '--mode', 'plan',
    '--sandbox',
    '--output-format', 'json',
  ];
  if (typeof session === 'string' && session.trim() !== '') {
    args.push('--conversation', session.trim());
  }
  if (resolution.variant) args.push('--effort', resolution.variant);
  args.push(`--print=${task}`);

  const proc = typeof run === 'function'
    ? run(agy, args, { cwd: repository, env, timeoutMs: AGY_TIMEOUT_MS })
    : spawnSync(agy, args, {
      cwd: repository,
      env,
      encoding: 'utf8',
      timeout: AGY_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
      shell: false,
    });
  if (!proc) {
    return { ok: false, transportOk: false, dispatched: false, code: 'AGY_RUN_FAILED', taskStatus: 'FAILED', message: 'AGY produced no result.' };
  }
  const timedOut = proc.signal === 'SIGTERM' || proc.signal === 'SIGKILL' || proc.error?.code === 'ETIMEDOUT';
  if (proc.error) {
    return {
      ok: false,
      transportOk: false,
      dispatched: timedOut,
      code: timedOut ? 'AGY_TIMEOUT_UNKNOWN' : 'AGY_RUN_FAILED',
      taskStatus: timedOut ? 'UNKNOWN_OUTCOME' : 'FAILED',
      unknownOutcome: timedOut,
      message: String(proc.error.message || proc.error),
    };
  }
  let parsed = null;
  try {
    parsed = JSON.parse(String(proc.stdout || ''));
  } catch {
    parsed = null;
  }
  if (proc.status !== 0 || !parsed || parsed.status !== 'SUCCESS') {
    const cancelled = parsed && parsed.status === 'CANCELLED';
    const detail = parsed?.error || String(proc.stderr || '').trim() || `exit ${String(proc.status)}`;
    return {
      ok: false,
      transportOk: proc.status === 0,
      dispatched: true,
      code: cancelled ? 'AGY_CANCELLED' : (timedOut ? 'AGY_TIMEOUT_UNKNOWN' : 'AGY_RUN_FAILED'),
      taskStatus: timedOut ? 'UNKNOWN_OUTCOME' : 'FAILED',
      unknownOutcome: timedOut,
      message: `AGY request failed: ${detail}`,
      sessionId: parsed?.conversation_id || null,
    };
  }
  const text = typeof parsed.response === 'string' ? parsed.response.trim() : '';
  const convId = typeof parsed.conversation_id === 'string' && parsed.conversation_id.trim() !== ''
    ? parsed.conversation_id.trim()
    : null;
  if (typeof session === 'string' && session.trim() !== '' && convId && convId !== session.trim()) {
    return {
      ok: false,
      transportOk: true,
      dispatched: true,
      code: 'AGY_SESSION_MISMATCH',
      taskStatus: 'FAILED',
      message: `Requested conversation "${session}" but AGY returned "${convId}".`,
      sessionId: convId,
    };
  }
  if (text === '') {
    return {
      ok: false,
      transportOk: true,
      dispatched: true,
      code: 'AGY_RESULT_EMPTY',
      taskStatus: 'BLOCKED',
      message: 'AGY returned an empty response.',
      sessionId: convId,
    };
  }
  if (convId) recordVerifiedSession(stateDir, 'antigravity-cli', { sessionId: convId, role, repository });
  return {
    ok: true,
    transportOk: true,
    dispatched: true,
    taskStatus: 'RESULT_AVAILABLE',
    observedModel: typeof parsed.model === 'string' && parsed.model.trim() !== '' ? parsed.model.trim() : null,
    observedVariant: null,
    sessionId: convId,
    sessionVerified: Boolean(convId),
    text,
  };
}

function runCodeBuddyAdapter({ role, task, resolution, repository, session, stateDir, env = process.env, homeDir = os.homedir(), run, requiredTools, optionalTools }) {
  if (typeof resolution.model !== 'string' || resolution.model.trim() === '') {
    return { ok: false, transportOk: false, dispatched: false, code: 'CODEBUDDY_MODEL_MISSING', taskStatus: 'FAILED', message: `Role "${role}" has no CodeBuddy model configured.` };
  }
  if (typeof session === 'string' && session.trim() !== '') {
    const owned = verifyExternalSessionOwnership({ stateDir, runtime: 'codebuddy-cli', sessionId: session.trim(), repository, env, homeDir });
    if (!owned.ok) {
      return {
        ok: false,
        transportOk: false,
        dispatched: false,
        code: owned.code === 'CODEBUDDY_CLI_SESSION_WRONG_REPOSITORY' ? 'CODEBUDDY_SESSION_WRONG_REPOSITORY' : 'CODEBUDDY_SESSION_UNVERIFIED',
        taskStatus: 'FAILED',
        message: owned.message,
      };
    }
  }
  const runResult = runCodeBuddy({
    prompt: task,
    model: resolution.model,
    modelAllowlist: [resolution.model],
    agent: role,
    variant: resolution.variant ?? undefined,
    ...(typeof session === 'string' && session.trim() !== '' ? { resumeSessionId: session.trim() } : {}),
    permissionMode: 'plan',
    tools: ['Read'],
    requiredTools,
    optionalTools,
    maxTurns: 4,
    cwd: repository,
    timeoutMs: CODEBUDDY_TIMEOUT_MS,
    env,
    ...(typeof run === 'function' ? { run } : {}),
  });
  const timedOut = runResult.signal === 'SIGTERM' || runResult.signal === 'SIGKILL' || runResult.code === 'CODEBUDDY_OUTCOME_UNKNOWN';
  if (!runResult.ok) {
    return {
      ok: false,
      transportOk: runResult.transportOk === true,
      dispatched: runResult.dispatched !== false && !['CODEBUDDY_EXEC_FAILED', 'CODEBUDDY_MODEL_NOT_ALLOWED', 'CODEBUDDY_EFFORT_INVALID', 'CODEBUDDY_SESSION_UNVERIFIED'].includes(runResult.code),
      code: runResult.code || 'CODEBUDDY_RUN_FAILED',
      taskStatus: timedOut ? 'UNKNOWN_OUTCOME' : (runResult.taskStatus || 'FAILED'),
      unknownOutcome: timedOut || runResult.taskStatus === 'UNKNOWN_OUTCOME',
      observedModel: runResult.observedModel || null,
      observedVariant: null,
      sessionId: runResult.sessionId || null,
      sessionVerified: false,
      message: runResult.message || 'CodeBuddy run failed.',
      limitations: runResult.limitations || [],
      permissionDenials: runResult.permissionDenials || [],
    };
  }
  if (runResult.sessionId) recordVerifiedSession(stateDir, 'codebuddy-cli', { sessionId: runResult.sessionId, role, repository });
  return {
    ok: true,
    transportOk: true,
    dispatched: true,
    taskStatus: 'RESULT_AVAILABLE',
    observedModel: runResult.observedModel || null,
    observedVariant: null,
    sessionId: runResult.sessionId || null,
    sessionVerified: Boolean(runResult.sessionId),
    text: runResult.text,
    limitations: runResult.limitations || [],
  };
}

function runFreePiAdapter({ role, task, resolution, repository, session, env = process.env, binary, herdrRun }) {
  if (typeof resolution.model !== 'string' || resolution.model.trim() === '') {
    return { ok: false, transportOk: false, dispatched: false, code: 'FREEPI_MODEL_MISSING', taskStatus: 'FAILED', message: `Role "${role}" has no freepi model configured.` };
  }
  const runResult = runFreePi({
    role,
    task,
    model: resolution.model,
    variant: resolution.variant,
    cwd: repository,
    sessionId: typeof session === 'string' && session.trim() !== '' ? session.trim() : null,
    timeoutMs: FREEPI_TIMEOUT_MS,
    env,
    ...(binary ? { binary } : {}),
    ...(typeof herdrRun === 'function' ? { herdrRun } : {}),
  });
  const unknownOutcome = runResult.code === 'FREEPI_TIMEOUT';
  if (!runResult.ok) {
    return {
      ok: false,
      transportOk: false,
      dispatched: !['FREEPI_HERDR_REQUIRED', 'FREEPI_MODEL_UNKNOWN', 'FREEPI_VARIANT_INVALID', 'FREEPI_SESSION_UNVERIFIED', 'FREEPI_SESSION_INVALID', 'FREEPI_LOGIN_REQUIRED', 'FREEPI_PROJECT_TRUST_REQUIRED'].includes(runResult.code),
      code: runResult.code || 'FREEPI_FAILED',
      taskStatus: unknownOutcome ? 'UNKNOWN_OUTCOME' : 'FAILED',
      unknownOutcome,
      observedModel: null,
      observedVariant: null,
      sessionId: runResult.sessionId || null,
      sessionVerified: false,
      message: runResult.message || 'freepi-cli run failed.',
    };
  }
  return {
    ok: true,
    transportOk: true,
    dispatched: true,
    taskStatus: 'RESULT_AVAILABLE',
    observedModel: null,
    observedVariant: runResult.observedThinking || null,
    sessionId: runResult.sessionId || null,
    sessionVerified: Boolean(runResult.sessionId),
    text: runResult.text,
  };
}

function buildComposedTask({ task, context = null, acceptance = null }) {
  const parts = [String(task || '').trim()];
  if (typeof context === 'string' && context.trim() !== '') {
    parts.push(`\n## Context\n${context.trim()}`);
  }
  if (Array.isArray(acceptance) && acceptance.length > 0) {
    const clean = acceptance.map(item => String(item || '').trim()).filter(Boolean);
    if (clean.length > 0) {
      parts.push(`\n## Acceptance criteria\n${clean.map((line, i) => `${i + 1}. ${line}`).join('\n')}`);
    }
  }
  return parts.join('\n').trim();
}

/**
 * Validate caller arguments and execute one bounded role delegation.
 * Designed for shared consumption by OpenCode-main (`ecc_delegate`),
 * `@mention` prompt routing, and AGY-main (`agy-main-dispatch.js`).
 */
function delegateRole(input = {}, deps = {}) {
  const startedMs = Date.now();
  const env = deps.env || process.env;
  const homeDir = deps.homeDir || os.homedir();
  const mainRuntime = deps.mainRuntime || 'opencode';
  const trigger = normalizeTrigger(input.trigger || deps.trigger);
  const dispatchId = input.dispatchId || `d-${process.pid}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const parentSessionRef = redactRef(input.parentSessionId || null);
  const workItemRef = typeof input.workItemId === 'string' && input.workItemId.trim() !== '' ? input.workItemId.trim() : null;

  for (const forbidden of FORBIDDEN_OVERRIDE_KEYS) {
    if (Object.hasOwn(input, forbidden) && input[forbidden] !== undefined && input[forbidden] !== null) {
      return {
        ok: false,
        dispatchId,
        role: typeof input.role === 'string' ? input.role : null,
        requestedRuntime: null,
        effectiveRuntime: null,
        requestedModel: null,
        observedModel: null,
        requestedVariant: null,
        observedVariant: null,
        dispatched: false,
        transportOk: false,
        taskStatus: 'FAILED',
        sessionId: null,
        sessionVerified: false,
        code: 'ROUTING_OVERRIDE_FORBIDDEN',
        message: `Caller cannot override "${forbidden}"; runtime, model, variant, permissions, and limits come strictly from ECC configuration.`,
        retryable: false,
        text: null,
        limitations: [],
        trigger,
      };
    }
  }

  const role = typeof input.role === 'string' ? input.role.trim() : '';
  const rawTask = typeof input.task === 'string' ? input.task.trim() : '';
  const session = typeof input.sessionId === 'string' ? input.sessionId.trim() : (typeof input.session === 'string' ? input.session.trim() : '');
  const rawRepo = typeof input.repository === 'string' && input.repository.trim() !== '' ? input.repository.trim() : process.cwd();

  const emitFailure = ({ code, message, runtime = null, model = null, variant = null, taskStatus = 'FAILED', dispatched = false, transportOk = false, limitations = [] }) => ({
    ok: false,
    dispatchId,
    role: role || null,
    requestedRuntime: runtime,
    effectiveRuntime: runtime,
    requestedModel: model,
    observedModel: null,
    requestedVariant: variant,
    observedVariant: null,
    dispatched,
    transportOk,
    taskStatus,
    sessionId: null,
    sessionVerified: false,
    code,
    message,
    retryable: false,
    text: null,
    limitations,
    trigger,
    runtime,
    model,
    variant,
  });

  if (!role || !ROLE_RE.test(role)) {
    return emitFailure({ code: 'ROLE_INVALID', message: 'A valid role identifier is required.' });
  }
  if (!rawTask) {
    return emitFailure({ code: 'TASK_INVALID', message: 'A non-empty task description is required.' });
  }
  if (!fs.existsSync(rawRepo) || !fs.statSync(rawRepo).isDirectory()) {
    return emitFailure({ code: 'REPOSITORY_INVALID', message: `Repository path "${rawRepo}" is not a directory.` });
  }

  const canonicalRepo = resolveCanonicalRepository(rawRepo);
  const repositoryTag = repoRef(canonicalRepo);

  let loaded;
  let resolution;
  try {
    loaded = loadAgentConfig({ homeDir, projectRoot: canonicalRepo, env });
    const declaredRoles = Object.keys(loaded?.config?.roles || {});
    if (declaredRoles.length === 0) {
      return emitFailure({ code: 'CONFIG_UNREADABLE', message: 'ECC agent role table is empty or missing; refusing silent native fallback.' });
    }
    resolution = resolveAgentConfig({
      role,
      currentRuntime: mainRuntime,
      knownRoles: declaredRoles,
      homeDir,
      projectRoot: canonicalRepo,
      env,
    });
  } catch (error) {
    if (error instanceof AgentConfigError) {
      const code = error.code === 'ROLE_UNKNOWN' ? 'ROLE_UNKNOWN' : 'CONFIG_UNREADABLE';
      return emitFailure({ code, message: error.message });
    }
    return emitFailure({ code: 'CONFIG_UNREADABLE', message: error?.message || String(error) });
  }

  const { capabilities, limitations: roleLimitations } = capabilitiesFor(resolution.runtime, role);
  const dedupeKey = input.idempotencyKey ? String(input.idempotencyKey) : null;
  if (dedupeKey && inFlightKeys.has(dedupeKey)) {
    return emitFailure({
      code: 'DUPLICATE_DISPATCH_REFUSED',
      message: `Dispatch key "${dedupeKey}" is already in progress; refusing duplicate execution.`,
      runtime: resolution.runtime,
      model: resolution.model,
      variant: resolution.variant ?? null,
    });
  }
  if (dedupeKey) inFlightKeys.add(dedupeKey);

  const stateDir = deps.stateDir || resolveRoutingStateDir({ repository: canonicalRepo, env, homeDir });
  const composedTask = buildComposedTask({ task: rawTask, context: input.context, acceptance: input.acceptance });

  writeDispatchLog({
    event: 'start',
    timestamp: new Date().toISOString(),
    at: new Date().toISOString(),
    dispatchId,
    parentSessionRef,
    repositoryRef: repositoryTag,
    workItemRef,
    mainRuntime,
    trigger,
    role,
    configuredRuntime: resolution.runtime,
    effectiveRuntime: resolution.runtime,
    runtime: resolution.runtime,
    requestedModel: resolution.model ?? null,
    model: resolution.model ?? null,
    requestedVariant: resolution.variant ?? null,
    variant: resolution.variant ?? null,
    resumeRequested: Boolean(session),
    resumeVerified: false,
  }, { env, logPath: deps.logPath });

  let out;
  let admissionDecision = 'not_required';
  let admissionHeld = false;

  try {
    // Same-host native route when caller is AGY-main and configured runtime is AGY.
    if (mainRuntime === 'antigravity-cli' && resolution.runtime === 'antigravity-cli') {
      out = {
        ok: true,
        transportOk: true,
        dispatched: false,
        mode: 'native',
        taskStatus: 'NATIVE_ROUTE_SELECTED',
        observedModel: null,
        observedVariant: null,
        sessionId: null,
        sessionVerified: false,
        text: null,
        message: `Role "${role}" is configured for antigravity-cli; route via AGY native subagent (route selection only, not yet executed).`,
      };
    } else if (!['opencode', 'codebuddy-cli', 'freepi-cli', 'antigravity-cli'].includes(resolution.runtime)) {
      out = {
        ok: false,
        transportOk: false,
        dispatched: false,
        taskStatus: 'FAILED',
        code: 'ROUTING_RUNTIME_UNSUPPORTED',
        message: `Unsupported runtime "${resolution.runtime}".`,
      };
    } else {
      const runId = `${mainRuntime}-${role}-${process.pid}-${Date.now()}`;
      const admitted = acquireAdmission({
        stateDir,
        runId,
        executionId: runId,
        transport: resolution.runtime,
        parentSessionId: input.parentSessionId || null,
        collectOccupants: typeof deps.collectOccupants === 'function' ? deps.collectOccupants : () => ({ managed: [], herdr: [] }),
        // Do not auto-release on ownerPid death alone: cleanup must be confirmed.
        resolveReservation: typeof deps.resolveReservation === 'function' ? deps.resolveReservation : null,
      });
      if (!admitted.ok) {
        admissionDecision = admitted.code || 'ROUTING_CONCURRENCY_LIMIT';
        out = {
          ok: false,
          transportOk: false,
          dispatched: false,
          taskStatus: 'BLOCKED',
          code: admitted.code || 'ROUTING_CONCURRENCY_LIMIT',
          message: admitted.message || 'Concurrency limit reached (max 2 active subagents).',
          capacity: admitted.capacity || null,
        };
      } else {
        admissionDecision = 'admitted';
        try {
          if (resolution.runtime === 'opencode') {
            out = runOpenCodeAdapter({
              role,
              task: composedTask,
              resolution,
              repository: canonicalRepo,
              session,
              run: deps.opencodeRun || deps.run,
              homeDir,
              signal: input.signal,
            });
          } else if (resolution.runtime === 'codebuddy-cli') {
            out = runCodeBuddyAdapter({
              role,
              task: composedTask,
              resolution,
              repository: canonicalRepo,
              session,
              stateDir,
              env,
              homeDir,
              run: deps.codebuddyRun || deps.run,
              requiredTools: deps.requiredTools,
              optionalTools: deps.optionalTools,
            });
          } else if (resolution.runtime === 'antigravity-cli') {
            out = runAgyHeadlessAdapter({
              role,
              task: composedTask,
              resolution,
              repository: canonicalRepo,
              session,
              stateDir,
              env,
              homeDir,
              run: deps.agyRun || deps.run,
            });
          } else {
            out = runFreePiAdapter({
              role,
              task: composedTask,
              resolution,
              repository: canonicalRepo,
              session,
              env,
              binary: deps.freepiBinary,
              herdrRun: deps.herdrRun,
            });
          }
        } finally {
          if (out && out.unknownOutcome === true) {
            admissionHeld = true;
          } else {
            releaseAdmission({ stateDir, reservation: admitted.reservation, disposition: out?.ok ? 'settled' : 'settled-error' });
          }
        }
      }
    }
  } finally {
    if (dedupeKey) inFlightKeys.delete(dedupeKey);
  }

  const durationMs = Date.now() - startedMs;
  const combinedLimitations = [...new Set([...(roleLimitations || []), ...((out && out.limitations) || [])])];
  const terminalStatus = out.taskStatus || (out.ok ? 'RESULT_AVAILABLE' : 'FAILED');
  const resumeVerified = Boolean(session) && Boolean(out.sessionVerified);

  const logError = writeDispatchLog({
    event: 'end',
    timestamp: new Date().toISOString(),
    at: new Date().toISOString(),
    dispatchId,
    parentSessionRef,
    childSessionRef: redactRef(out.sessionId || null),
    sessionId: out.sessionId || null,
    repositoryRef: repositoryTag,
    workItemRef,
    mainRuntime,
    trigger,
    role,
    configuredRuntime: resolution.runtime,
    effectiveRuntime: resolution.runtime,
    runtime: resolution.runtime,
    requestedModel: resolution.model ?? null,
    model: resolution.model ?? null,
    observedModel: out.observedModel ?? null,
    requestedVariant: resolution.variant ?? null,
    variant: resolution.variant ?? null,
    observedVariant: out.observedVariant ?? null,
    admissionDecision,
    admissionHeld,
    dispatchStatus: out.dispatched === true ? 'dispatched' : (out.mode === 'native' ? 'native_route_only' : 'refused'),
    terminalStatus,
    ok: out.ok === true,
    code: out.code || null,
    durationMs,
    resumeRequested: Boolean(session),
    resumeVerified,
    message: out.code || terminalStatus,
  }, { env, logPath: deps.logPath });

  const normalized = {
    dispatchId,
    role,
    requestedRuntime: resolution.runtime,
    effectiveRuntime: resolution.runtime,
    runtime: resolution.runtime,
    requestedModel: resolution.model ?? null,
    model: resolution.model ?? null,
    observedModel: out.observedModel ?? null,
    requestedVariant: resolution.variant ?? null,
    variant: resolution.variant ?? null,
    observedVariant: out.observedVariant ?? null,
    dispatched: out.dispatched === true,
    transportOk: out.transportOk === true,
    ok: out.ok === true,
    taskStatus: terminalStatus,
    mode: out.mode || (out.dispatched ? 'external' : 'refused'),
    sessionId: out.sessionId || null,
    sessionRequested: session || null,
    sessionVerified: out.sessionVerified === true,
    resumeVerified,
    code: out.code || null,
    message: out.message || null,
    retryable: false,
    text: out.text ?? null,
    capabilities,
    limitations: combinedLimitations,
    admissionDecision,
    admissionHeld,
    trigger,
    repository: canonicalRepo,
    ...(out.capacity ? { capacity: out.capacity } : {}),
    ...(out.permissionDenials ? { permissionDenials: out.permissionDenials } : {}),
    ...(logError ? { logError } : {}),
  };
  return normalized;
}

module.exports = {
  AGY_TIMEOUT_MS,
  CODEBUDDY_TIMEOUT_MS,
  FORBIDDEN_OVERRIDE_KEYS,
  FREEPI_TIMEOUT_MS,
  OPENCODE_TIMEOUT_MS,
  VALID_TRIGGERS,
  buildComposedTask,
  capabilitiesFor,
  composeOpenCodeModel,
  delegateRole,
  exportOpenCodeSession,
  parseOpenCodeStream,
  recordVerifiedSession,
  verifyExternalSessionOwnership,
};
