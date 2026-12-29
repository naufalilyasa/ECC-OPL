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
const { spawnProcessAsync, DEFAULT_KILL_GRACE_MS } = require('./async-process');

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
    allowedTools,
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
  let normalizedAllowedTools = { ok: true, value: '' };
  let allowedList = [];
  if (allowedTools !== undefined && allowedTools !== null) {
    normalizedAllowedTools = normalizeTools(allowedTools);
    if (!normalizedAllowedTools.ok) {
      return failure('CODEBUDDY_ALLOWED_TOOLS_INVALID', normalizedAllowedTools.message);
    }
    allowedList = normalizedAllowedTools.value === '' ? [] : normalizedAllowedTools.value.split(',');
    if (allowedList.some(name => /^mcp__\*$/i.test(name))) {
      return failure('CODEBUDDY_ALLOWED_TOOLS_INVALID', 'Bare mcp__* is not valid in --allowedTools (use explicit mcp__<server> names).');
    }
  }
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
  if (!Number.isInteger(timeoutMs) || timeoutMs < 0) {
    return failure('CODEBUDDY_TIMEOUT_INVALID', 'timeoutMs must be 0 (no timeout) or a positive integer.');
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
  // Emit --allowedTools last as variadic space-separated arguments (required by CodeBuddy CLI 2.192+).
  if (allowedList.length > 0) args.push('--allowedTools', ...allowedList);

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
      allowedTools: allowedList,
      maxTurns: maxTurns === undefined ? null : maxTurns,
    },
  };
}

function parseCodeBuddyStream(stdout) {
  const lines = String(stdout || '').split('\n').map(line => line.trim()).filter(Boolean);
  const models = [];
  const primaryModels = [];
  const eventTypes = [];
  const toolUses = new Map();
  const toolResults = [];
  const permissionDenials = [];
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
    if (event.type === 'assistant' && event.message && typeof event.message === 'object') {
      if (typeof event.message.model === 'string' && event.message.model.trim() !== '') {
        if (!models.includes(event.message.model)) models.push(event.message.model);
        if (!primaryModels.includes(event.message.model)) primaryModels.push(event.message.model);
      }
      if (Array.isArray(event.message.content)) {
        for (const block of event.message.content) {
          if (block && block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
            toolUses.set(block.id, { id: block.id, name: block.name, input: block.input || {} });
          }
        }
      }
    }
    if (event.type === 'user' && event.message && Array.isArray(event.message.content)) {
      for (const block of event.message.content) {
        if (block && block.type === 'tool_result') {
          const toolUse = typeof block.tool_use_id === 'string' ? toolUses.get(block.tool_use_id) : null;
          const text = typeof block.content === 'string'
            ? block.content
            : Array.isArray(block.content)
              ? block.content.map(item => (item && typeof item.text === 'string' ? item.text : '')).join('\n')
              : '';
          const isPermDenied = /Permission to use .* has been denied|tool requires approval/i.test(text);
          toolResults.push({
            toolUseId: block.tool_use_id || null,
            toolName: toolUse ? toolUse.name : (block.tool_name || null),
            isError: block.is_error === true || isPermDenied,
            permissionDenied: isPermDenied,
            text,
          });
        }
      }
    }
    if (event.type === 'function_call_result') {
      const text = event.output && typeof event.output.text === 'string' ? event.output.text : '';
      const isPermDenied = /Permission to use .* has been denied|tool requires approval/i.test(text);
      toolResults.push({
        toolUseId: event.callId || null,
        toolName: event.name || null,
        isError: event.status === 'error' || event.status === 'incomplete' || isPermDenied,
        permissionDenied: isPermDenied,
        text,
      });
    }
    if (event.type === 'result') {
      resultCount += 1;
      result = event;
      if (Array.isArray(event.permission_denials)) {
        for (const denial of event.permission_denials) {
          if (denial && typeof denial === 'object') {
            permissionDenials.push({
              toolName: denial.tool_name || denial.toolName || null,
              toolUseId: denial.tool_use_id || denial.toolUseId || null,
              toolInput: denial.tool_input || denial.toolInput || null,
            });
          }
        }
      }
      if (event.modelUsage && typeof event.modelUsage === 'object' && !Array.isArray(event.modelUsage)) {
        for (const key of Object.keys(event.modelUsage)) {
          if (key.trim() !== '' && !models.includes(key)) models.push(key);
        }
      }
    }
  }
  return {
    result,
    resultCount,
    models,
    primaryModels,
    sessionId,
    eventTypes,
    invalidLines,
    toolUses: [...toolUses.values()],
    toolResults,
    permissionDenials,
    terminalReason: result && typeof result.terminal_reason === 'string' ? result.terminal_reason : null,
  };
}

function evaluatePermissionDenials(parsed, { requiredTools = null, optionalTools = [], allowTextFallback = false, resultText = '' } = {}) {
  const optionalSet = new Set(Array.isArray(optionalTools) ? optionalTools : []);
  const requiredSet = Array.isArray(requiredTools) ? new Set(requiredTools) : null;
  const succeededTools = new Set(
    parsed.toolResults
      .filter(entry => !entry.isError && typeof entry.toolName === 'string' && entry.toolName !== '')
      .map(entry => entry.toolName),
  );
  const denialEvents = [...parsed.permissionDenials];
  for (const tr of parsed.toolResults) {
    if (tr.permissionDenied && !denialEvents.some(d => d.toolUseId && tr.toolUseId && d.toolUseId === tr.toolUseId)) {
      denialEvents.push({ toolName: tr.toolName || 'unknown', toolUseId: tr.toolUseId || null, toolInput: null });
    }
  }
  const unrecoveredRequiredDenials = [];
  const recoveredDenials = [];
  const optionalDenials = [];
  for (const denial of denialEvents) {
    const name = denial.toolName || 'unknown';
    if (optionalSet.has(name) && !(requiredSet && requiredSet.has(name))) {
      optionalDenials.push(denial);
      continue;
    }
    if (succeededTools.has(name)) {
      recoveredDenials.push(denial);
      continue;
    }
    if (!requiredSet || requiredSet.has(name) || denialEvents.length > 0) {
      unrecoveredRequiredDenials.push(denial);
    }
  }
  // Narrative self-report fallback ONLY when stream contains no denial/success
  // tool events and the text explicitly confesses tool blocking.
  const explicitBlockingConfession =
    parsed.toolResults.length === 0
    && denialEvents.length === 0
    && /(?:every\s+[A-Za-z]+\s+call\s+was\s+(?:blocked|denied)|(?:the\s+)?[A-Za-z]+\s+tool\s+was\s+(?:denied|blocked)(?:\s+(?:in\s+non-interactive\s+mode|by\s+the\s+permission\s+system))?|permission\s+to\s+use\s+[A-Za-z]+\s+has\s+been\s+denied|cannot\s+(?:read|inspect)\b[^\n]*(?:permission\s+(?:denied|blocked)|requires?\s+approval|non-interactive))/i.test(resultText);

  return {
    denialEvents,
    unrecoveredRequiredDenials,
    recoveredDenials,
    optionalDenials,
    explicitBlockingConfession: allowTextFallback ? explicitBlockingConfession : false,
    blocked: unrecoveredRequiredDenials.length > 0 || (allowTextFallback && explicitBlockingConfession),
  };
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
    ...(options.timeoutMs > 0 ? { timeout: options.timeoutMs } : {}),
    maxBuffer: DEFAULT_MAX_BUFFER,
    shell: false,
  });
}

function finalizeCodeBuddyResult(plan, proc, options = {}) {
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
  if (proc.aborted) {
    if (proc.dispatched === false) {
      return failure('CODEBUDDY_CANCELLED', 'CodeBuddy dispatch aborted before start.', {
        ...base,
        dispatched: false,
        taskStatus: 'FAILED',
        unknownOutcome: false,
        cleanupConfirmed: proc.cleanupConfirmed !== false,
        retryable: false,
      });
    }
    return failure('CODEBUDDY_OUTCOME_UNKNOWN', 'CodeBuddy dispatch aborted in flight; outcome unknown.', {
      ...base,
      dispatched: true,
      taskStatus: 'UNKNOWN_OUTCOME',
      unknownOutcome: true,
      cleanupConfirmed: proc.cleanupConfirmed === true,
      retryable: false,
    });
  }
  if (proc.timedOut || proc.error?.code === 'ETIMEDOUT') {
    return failure('CODEBUDDY_OUTCOME_UNKNOWN', `CodeBuddy timed out after ${plan.timeoutMs}ms; outcome unknown.`, {
      ...base,
      dispatched: proc.dispatched !== false,
      taskStatus: 'UNKNOWN_OUTCOME',
      unknownOutcome: true,
      cleanupConfirmed: proc.cleanupConfirmed === true,
      retryable: false,
    });
  }
  if (proc.error) {
    return failure('CODEBUDDY_EXEC_FAILED', `CodeBuddy execution error: ${proc.error.message || String(proc.error)}`, {
      ...base,
      dispatched: false,
      cleanupConfirmed: proc.cleanupConfirmed !== false,
    });
  }

  const parsed = parseCodeBuddyStream(stdout);
  const observedModels = parsed.models;
  const primaryModel = parsed.primaryModels.length > 0
    ? parsed.primaryModels[parsed.primaryModels.length - 1]
    : null;
  const observedModel = primaryModel !== null
    ? primaryModel
    : (observedModels.length === 1 ? observedModels[0] : null);
  const modelUsageKeys = parsed.result && parsed.result.modelUsage && typeof parsed.result.modelUsage === 'object'
    ? Object.keys(parsed.result.modelUsage).filter(k => k.trim() !== '')
    : [];
  const modelMatch = (() => {
    if (primaryModel !== null) return primaryModel === plan.requested.model;
    if (modelUsageKeys.length === 1) return modelUsageKeys[0] === plan.requested.model;
    if (observedModels.length === 1) return observedModels[0] === plan.requested.model;
    if (observedModels.length > 1) return false;
    return null;
  })();
  const evidence = {
    ...base,
    transportOk: proc.status === 0,
    requestedModel: plan.requested.model,
    requestedVariant: plan.requested.variant ?? null,
    observedModels,
    observedModel,
    observedVariant: null,
    modelMatch,
    sessionId: parsed.result && typeof parsed.result.session_id === 'string'
      ? parsed.result.session_id
      : parsed.sessionId,
    eventTypes: parsed.eventTypes,
    invalidLines: parsed.invalidLines,
    permissionDenials: parsed.permissionDenials,
    terminalReason: parsed.terminalReason,
  };

  if (!parsed.result) {
    const stderrIssue = stderrFailure(stderr);
    if (stderrIssue) return failure(stderrIssue.code, stderrIssue.message, { ...evidence, retryable: false });
    if (parsed.invalidLines > 0 && parsed.eventTypes.length === 0) {
      return failure('CODEBUDDY_STREAM_INVALID', 'CodeBuddy output could not be parsed as stream-json.', { ...evidence, retryable: false });
    }
    return failure('CODEBUDDY_RESULT_MISSING', 'No stream-json result event was emitted; exit code alone is not success.', { ...evidence, taskStatus: 'UNKNOWN_OUTCOME', retryable: false });
  }
  if (parsed.resultCount > 1) {
    return failure('CODEBUDDY_RESULT_CONFLICT', 'More than one result event was emitted.', { ...evidence, taskStatus: 'UNKNOWN_OUTCOME', retryable: false });
  }
  if (parsed.invalidLines > 0) {
    return failure('CODEBUDDY_STREAM_INVALID', `Malformed line(s) encountered in CodeBuddy stream (${parsed.invalidLines}).`, { ...evidence, taskStatus: 'UNKNOWN_OUTCOME', retryable: false });
  }
  const result = parsed.result;
  if (parsed.terminalReason && parsed.terminalReason.startsWith('aborted')) {
    return failure('CODEBUDDY_OUTCOME_UNKNOWN', `CodeBuddy ended with terminal_reason=${parsed.terminalReason}.`, {
      ...evidence,
      taskStatus: 'UNKNOWN_OUTCOME',
      retryable: false,
    });
  }
  if (result.is_error === true || result.subtype !== 'success') {
    return failure('CODEBUDDY_RESULT_ERROR', `CodeBuddy reported ${String(result.subtype)}${result.is_error === true ? ' (is_error)' : ''}.`, {
      ...evidence,
      taskStatus: 'FAILED',
      retryable: false,
      result: {
        subtype: result.subtype ?? null,
        isError: result.is_error === true,
        text: typeof result.result === 'string' ? result.result : null,
      },
    });
  }
  if (exitCode !== 0) {
    return failure('CODEBUDDY_EXIT_NONZERO', `CodeBuddy exited with ${String(exitCode)} despite a success result.`, { ...evidence, taskStatus: 'FAILED', retryable: false });
  }
  if (typeof result.result !== 'string') {
    return failure('CODEBUDDY_RESULT_UNSTRUCTURED', 'The success result event carries no text result.', { ...evidence, taskStatus: 'FAILED', retryable: false });
  }
  if (result.result.trim() === '') {
    return failure('CODEBUDDY_RESULT_EMPTY', 'CodeBuddy returned an empty result string.', { ...evidence, taskStatus: 'BLOCKED', retryable: false });
  }
  const stderrIssue = stderrFailure(stderr);
  if (stderrIssue) return failure(stderrIssue.code, stderrIssue.message, { ...evidence, taskStatus: 'FAILED', retryable: false });

  if (plan.requested.resumeSessionId !== null && evidence.sessionId !== plan.requested.resumeSessionId) {
    return failure(
      'CODEBUDDY_SESSION_MISMATCH',
      `Requested session "${plan.requested.resumeSessionId}" but CodeBuddy reported "${String(evidence.sessionId)}".`,
      { ...evidence, taskStatus: 'FAILED', retryable: false },
    );
  }
  if (modelMatch === false) {
    return failure(
      'CODEBUDDY_MODEL_MISMATCH',
      `Requested model "${plan.requested.model}" but observed "${observedModels.join(', ') || String(observedModel)}".`,
      { ...evidence, taskStatus: 'FAILED', retryable: false },
    );
  }

  const denialAudit = evaluatePermissionDenials(parsed, {
    requiredTools: options.requiredTools,
    optionalTools: options.optionalTools,
    allowTextFallback: options.allowTextDenialFallback !== false,
    resultText: result.result,
  });
  if (denialAudit.blocked) {
    const deniedNames = denialAudit.unrecoveredRequiredDenials.map(d => d.toolName).filter(Boolean);
    return failure(
      'CODEBUDDY_REQUIRED_TOOL_DENIED',
      deniedNames.length > 0
        ? `Required tool permission denied (${deniedNames.join(', ')}) in non-interactive ${plan.requested.permissionMode} mode.`
        : 'Required Read/tool access was denied in non-interactive mode.',
      {
        ...evidence,
        dispatched: true,
        taskStatus: 'BLOCKED',
        retryable: false,
        limitations: ['permission_denied_non_interactive'],
        denialAudit,
      },
    );
  }

  const limitations = [];
  if (denialAudit.optionalDenials.length > 0) {
    limitations.push(`optional_tool_denied:${denialAudit.optionalDenials.map(d => d.toolName).join(',')}`);
  }
  if (evidence.observedVariant === null && plan.requested.variant !== null) {
    limitations.push('variant_not_observable_in_stream_json');
  }
  return {
    ok: true,
    dispatched: true,
    code: null,
    message: null,
    taskStatus: 'RESULT_AVAILABLE',
    retryable: false,
    text: result.result,
    denialAudit,
    limitations,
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
  return finalizeCodeBuddyResult(plan, proc, options);
}

async function runCodeBuddyAsync(options = {}) {
  const plan = resolveCodeBuddyPlan(options);
  if (!plan.ok) return plan;
  if (options.signal && options.signal.aborted) {
    return failure('CODEBUDDY_CANCELLED', 'CodeBuddy dispatch aborted before start.', {
      dispatched: false,
      taskStatus: 'FAILED',
      unknownOutcome: false,
      cleanupConfirmed: true,
      retryable: false,
      requested: plan.requested,
    });
  }
  const run = options.runAsync || options.run;
  let proc;
  try {
    if (typeof run === 'function') {
      proc = await Promise.resolve(run(options.command || plan.command, plan.args, {
        cwd: plan.cwd,
        env: plan.env,
        timeoutMs: plan.timeoutMs,
        signal: options.signal,
        onSpawn: options.onSpawn,
        killGraceMs: options.killGraceMs ?? DEFAULT_KILL_GRACE_MS,
      }));
      if (proc && Number.isInteger(proc.pid) && proc.pid > 0 && typeof options.onSpawn === 'function') {
        try { options.onSpawn(proc.pid); } catch {}
      }
    } else {
      proc = await spawnProcessAsync(options.command || plan.command, plan.args, {
        cwd: plan.cwd,
        env: plan.env,
        timeoutMs: plan.timeoutMs,
        maxBuffer: DEFAULT_MAX_BUFFER,
        signal: options.signal,
        killGraceMs: options.killGraceMs ?? DEFAULT_KILL_GRACE_MS,
        onSpawn: options.onSpawn,
      });
    }
  } catch (error) {
    return failure('CODEBUDDY_EXEC_FAILED', `CodeBuddy could not be executed: ${error.message}`);
  }
  return finalizeCodeBuddyResult(plan, proc, options);
}

module.exports = {
  EFFORT_LEVELS,
  SAFE_PERMISSION_MODES,
  SCRUBBED_ENV_KEYS,
  buildCodeBuddyEnv,
  evaluatePermissionDenials,
  parseCodeBuddyStream,
  resolveCodeBuddyPlan,
  runCodeBuddy,
  runCodeBuddyAsync,
};
