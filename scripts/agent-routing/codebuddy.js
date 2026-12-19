'use strict';

/**
 * Narrow CodeBuddy CLI adapter (isolated candidate pattern after AGY).
 *
 * One headless `-p` invocation, with fail-closed local validation:
 * - `--model` must appear in an explicit allowlist (no local guessing);
 * - `--agent` (optional) must be an explicit custom-agent id validated locally
 *   (for example a `~/.codebuddy/agents/<name>.md` role definition);
 * - `--effort` must be one of the CLI's documented enum values (invalid values
 *   are rejected locally instead of silently falling back to settings); an ECC
 *   role `variant` maps to the same enum and is sent as `--effort`;
 * - `--resume` accepts an exact session id only (no `--continue`,
 *   `--resume-create-missing`, or fork);
 * - permissions are explicit (`--permission-mode` and `--tools`), and bypass /
 *   `-y` is never emitted;
 * - success comes from parsed stream-json `result` data, not the exit code; a
 *   zero exit with an error/warning on stderr or no result is a failure.
 *
 * The process environment is scrubbed of the known stale/internal CodeBuddy
 * variables so an unrelated shell export cannot redirect the request.
 */

const { spawnSync } = require('node:child_process');

const EFFORT_LEVELS = Object.freeze(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const SAFE_PERMISSION_MODES = Object.freeze(['default', 'plan', 'dontAsk', 'acceptEdits', 'auto']);
const SCRUBBED_ENV_KEYS = Object.freeze([
  'CODEBUDDY_API_KEY',
  'CODEBUDDY_INTERNET_ENVIRONMENT',
  'CODEBUDDY_MODEL',
  'CODEBUDDY_GATEWAY_BASE_PATH',
]);
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const AGENT_ID_RE = /^[a-z][a-z0-9-]{0,63}$/;
const TOOL_NAME_RE = /^[A-Za-z*][A-Za-z0-9_.:()-]*$/;
const DEFAULT_TIMEOUT_MS = 180_000;
const DEFAULT_MAX_BUFFER = 16 * 1024 * 1024;

function failure(code, message, details = {}) {
  return { ok: false, code, message, ...details };
}

function buildCodeBuddyEnv({ env = process.env } = {}) {
  const clean = { ...env };
  for (const key of SCRUBBED_ENV_KEYS) delete clean[key];
  return clean;
}

function normalizeTools(tools) {
  if (tools === undefined || tools === null) return { ok: true, value: '' };
  if (!Array.isArray(tools)) {
    return failure('CODEBUDDY_TOOLS_INVALID', 'tools must be an array of tool names; use [] to disable all tools.');
  }
  const names = [];
  for (const raw of tools) {
    if (typeof raw !== 'string' || raw.trim() === '' || raw.includes(',')) {
      return failure('CODEBUDDY_TOOLS_INVALID', 'each tool name must be a non-empty string without commas.');
    }
    const name = raw.trim();
    if (!TOOL_NAME_RE.test(name)) {
      return failure('CODEBUDDY_TOOLS_INVALID', `Invalid tool name "${name}".`);
    }
    if (!names.includes(name)) names.push(name);
  }
  return { ok: true, value: names.join(',') };
}

function resolveCodeBuddyPlan(options = {}) {
  const {
    prompt,
    model,
    modelAllowlist,
    agent,
    effort,
    variant,
    resumeSessionId,
    permissionMode = 'plan',
    tools = [],
    maxTurns,
    cwd,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    env = process.env,
  } = options;

  if (typeof prompt !== 'string' || prompt.trim() === '') {
    return failure('CODEBUDDY_PROMPT_INVALID', 'A non-empty prompt is required.');
  }
  if (!Array.isArray(modelAllowlist) || modelAllowlist.length === 0
    || modelAllowlist.some(item => typeof item !== 'string' || item.trim() === '')) {
    return failure('CODEBUDDY_MODEL_ALLOWLIST_REQUIRED', 'An explicit non-empty modelAllowlist is required; no model is accepted implicitly.');
  }
  if (typeof model !== 'string' || model.trim() === '') {
    return failure('CODEBUDDY_MODEL_INVALID', 'A model id from the allowlist is required.');
  }
  if (!modelAllowlist.includes(model)) {
    return failure('CODEBUDDY_MODEL_NOT_ALLOWED', `Model "${model}" is not in the configured allowlist.`, {
      model,
      allowed: [...modelAllowlist],
    });
  }
  if (agent !== undefined && agent !== null) {
    if (typeof agent !== 'string' || !AGENT_ID_RE.test(agent)) {
      return failure('CODEBUDDY_AGENT_INVALID', 'agent must be an explicit lowercase custom-agent id (for example "docs-lookup").', {
        agent,
      });
    }
  }
  const explicitEffort = effort === undefined || effort === null ? null : effort;
  const explicitVariant = variant === undefined || variant === null ? null : variant;
  if (explicitEffort !== null && explicitVariant !== null && explicitEffort !== explicitVariant) {
    return failure('CODEBUDDY_EFFORT_CONFLICT', 'effort and variant request different values.', {
      effort: explicitEffort,
      variant: explicitVariant,
    });
  }
  const resolvedEffort = explicitEffort !== null ? explicitEffort : explicitVariant;
  if (resolvedEffort !== null && !EFFORT_LEVELS.includes(resolvedEffort)) {
    return failure('CODEBUDDY_EFFORT_INVALID', `Effort/variant "${String(resolvedEffort)}" is not one of: ${EFFORT_LEVELS.join(', ')}.`, {
      effort: resolvedEffort,
      variant: explicitVariant,
      allowed: [...EFFORT_LEVELS],
    });
  }
  if (!SAFE_PERMISSION_MODES.includes(permissionMode)) {
    return failure('CODEBUDDY_PERMISSION_INVALID', `Permission mode "${String(permissionMode)}" is not allowed; bypassPermissions and -y are refused.`, {
      permissionMode,
      allowed: [...SAFE_PERMISSION_MODES],
    });
  }
  const normalizedTools = normalizeTools(tools);
  if (!normalizedTools.ok) return normalizedTools;
  if (resumeSessionId !== undefined && resumeSessionId !== null) {
    if (typeof resumeSessionId !== 'string' || !SESSION_ID_RE.test(resumeSessionId)) {
      return failure('CODEBUDDY_RESUME_INVALID', 'resumeSessionId must be one exact session id; --continue and --resume-create-missing are not supported.', {
        resumeSessionId,
      });
    }
  }
  if (maxTurns !== undefined && maxTurns !== null && (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > 1000)) {
    return failure('CODEBUDDY_MAX_TURNS_INVALID', 'maxTurns must be a positive integer no greater than 1000.');
  }
  if (typeof cwd !== 'string' || cwd.trim() === '') {
    return failure('CODEBUDDY_CWD_INVALID', 'An explicit cwd is required.');
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    return failure('CODEBUDDY_TIMEOUT_INVALID', 'timeoutMs must be a positive integer.');
  }

  const args = [
    '-p',
    prompt,
    '--output-format',
    'stream-json',
    '--model',
    model,
  ];
  if (agent !== undefined && agent !== null) args.push('--agent', agent);
  if (resolvedEffort !== null) args.push('--effort', resolvedEffort);
  if (resumeSessionId !== undefined && resumeSessionId !== null) args.push('--resume', resumeSessionId);
  args.push('--permission-mode', permissionMode, '--tools', normalizedTools.value);
  if (maxTurns !== undefined && maxTurns !== null) args.push('--max-turns', String(maxTurns));

  return {
    ok: true,
    command: 'codebuddy',
    args,
    cwd,
    env: buildCodeBuddyEnv({ env }),
    timeoutMs,
    requested: {
      model,
      agent: agent === undefined || agent === null ? null : agent,
      effort: resolvedEffort,
      variant: explicitVariant,
      resumeSessionId: resumeSessionId === undefined ? null : resumeSessionId,
      permissionMode,
      tools: normalizedTools.value === '' ? [] : normalizedTools.value.split(','),
      maxTurns: maxTurns === undefined ? null : maxTurns,
    },
  };
}

function parseCodeBuddyStream(stdout) {
  const lines = String(stdout || '').split('\n').map(line => line.trim()).filter(Boolean);
  const models = [];
  const eventTypes = [];
  let result = null;
  let resultCount = 0;
  let sessionId = null;
  let invalidLines = 0;

  for (const line of lines) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      invalidLines += 1;
      continue;
    }
    if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.type !== 'string') {
      invalidLines += 1;
      continue;
    }
    eventTypes.push(event.type);
    if (typeof event.session_id === 'string' && sessionId === null) sessionId = event.session_id;
    if (typeof event.model === 'string' && event.model.trim() !== '') {
      if (!models.includes(event.model)) models.push(event.model);
    }
    if (event.type === 'assistant' && event.message && typeof event.message.model === 'string' && event.message.model.trim() !== '') {
      if (!models.includes(event.message.model)) models.push(event.message.model);
    }
    if (event.type === 'result') {
      resultCount += 1;
      result = event;
      if (event.modelUsage && typeof event.modelUsage === 'object' && !Array.isArray(event.modelUsage)) {
        for (const key of Object.keys(event.modelUsage)) {
          if (key.trim() !== '' && !models.includes(key)) models.push(key);
        }
      }
    }
  }
  return { result, resultCount, models, sessionId, eventTypes, invalidLines };
}

function stderrFailure(stderr) {
  const text = String(stderr || '');
  if (/No conversation found with session ID/i.test(text)) {
    return { code: 'CODEBUDDY_RESUME_NOT_FOUND', message: 'The exact session id was not found.' };
  }
  if (/Currently supported models|service info not found|\b400\b[^\n]*model/i.test(text)) {
    return { code: 'CODEBUDDY_MODEL_REJECTED', message: 'CodeBuddy rejected the requested model.' };
  }
  if (/quota_balance_exhausted|\b429\b|rate[ -]?limit/i.test(text)) {
    return { code: 'CODEBUDDY_QUOTA_EXCEEDED', message: 'CodeBuddy quota or rate limit refused the request.' };
  }
  if (/\b401\b|unauthori[sz]ed|authentication (failed|required)/i.test(text)) {
    return { code: 'CODEBUDDY_AUTH_FAILED', message: 'CodeBuddy authentication was rejected.' };
  }
  return null;
}

function defaultRun(command, args, options) {
  return spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env,
    encoding: 'utf8',
    timeout: options.timeoutMs,
    maxBuffer: DEFAULT_MAX_BUFFER,
    shell: false,
  });
}

function runCodeBuddy(options = {}) {
  const plan = resolveCodeBuddyPlan(options);
  if (!plan.ok) return plan;
  const run = options.run || defaultRun;
  let proc;
  try {
    proc = run(options.command || plan.command, plan.args, {
      cwd: plan.cwd,
      env: plan.env,
      timeoutMs: plan.timeoutMs,
    });
  } catch (error) {
    return failure('CODEBUDDY_EXEC_FAILED', `CodeBuddy could not be executed: ${error.message}`);
  }
  if (!proc || typeof proc !== 'object') {
    return failure('CODEBUDDY_EXEC_FAILED', 'CodeBuddy returned no process result.');
  }
  const exitCode = proc.status !== undefined ? proc.status : proc.code;
  const signal = proc.signal || null;
  const stdout = proc.stdout || '';
  const stderr = proc.stderr || '';
  const base = {
    requested: plan.requested,
    exitCode: exitCode === undefined ? null : exitCode,
    signal,
    stderr,
  };
  if (proc.error) {
    return failure('CODEBUDDY_EXEC_FAILED', `CodeBuddy execution error: ${proc.error.message || String(proc.error)}`, base);
  }

  const parsed = parseCodeBuddyStream(stdout);
  const observedModels = parsed.models;
  const observedModel = observedModels.length > 0 ? observedModels[0] : null;
  const evidence = {
    ...base,
    observedModels,
    observedModel,
    modelMatch: observedModel === null ? null : observedModels.includes(plan.requested.model),
    sessionId: parsed.result && typeof parsed.result.session_id === 'string'
      ? parsed.result.session_id
      : parsed.sessionId,
    eventTypes: parsed.eventTypes,
    invalidLines: parsed.invalidLines,
  };

  if (!parsed.result) {
    const stderrIssue = stderrFailure(stderr);
    if (stderrIssue) return failure(stderrIssue.code, stderrIssue.message, evidence);
    return failure('CODEBUDDY_RESULT_MISSING', 'No stream-json result event was emitted; exit code alone is not success.', evidence);
  }
  if (parsed.resultCount > 1) {
    return failure('CODEBUDDY_RESULT_CONFLICT', 'More than one result event was emitted.', evidence);
  }
  const result = parsed.result;
  if (result.is_error === true || result.subtype !== 'success') {
    return failure('CODEBUDDY_RESULT_ERROR', `CodeBuddy reported ${String(result.subtype)}${result.is_error === true ? ' (is_error)' : ''}.`, {
      ...evidence,
      result: {
        subtype: result.subtype ?? null,
        isError: result.is_error === true,
        text: typeof result.result === 'string' ? result.result : null,
      },
    });
  }
  if (exitCode !== 0) {
    return failure('CODEBUDDY_EXIT_NONZERO', `CodeBuddy exited with ${String(exitCode)} despite a success result.`, evidence);
  }
  if (typeof result.result !== 'string') {
    return failure('CODEBUDDY_RESULT_UNSTRUCTURED', 'The success result event carries no text result.', evidence);
  }
  const stderrIssue = stderrFailure(stderr);
  if (stderrIssue) return failure(stderrIssue.code, stderrIssue.message, evidence);
  return {
    ok: true,
    code: null,
    message: null,
    text: result.result,
    result: {
      subtype: result.subtype,
      isError: false,
      text: result.result,
      sessionId: evidence.sessionId,
      usage: result.usage || null,
    },
    ...evidence,
  };
}

module.exports = {
  EFFORT_LEVELS,
  SAFE_PERMISSION_MODES,
  SCRUBBED_ENV_KEYS,
  buildCodeBuddyEnv,
  parseCodeBuddyStream,
  resolveCodeBuddyPlan,
  runCodeBuddy,
};
