'use strict';

/**
 * Bounded Herdr external activeTransport.
 *
 * Two layers live here:
 *
 * - `createHerdrTransport` wraps the installed `herdr` CLI through argument
 *   arrays. No shell string is built from configuration, peer output, or the
 *   assignment, and peer output is never executed.
 * - `dispatchExternalAssignment` performs one bounded assignment: validate the
 *   owner authorization, verify the peer identity, submit exactly one prompt,
 *   reconcile a timeout once, and verify a structured result.
 *
 * The default test path injects a fake activeTransport. Nothing here answers approval
 * dialogs, spawns panes or agents, recurses, or writes workflow state.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  MANDATORY_SCOPE,
  ROUTING_SCOPE,
  RoutingError,
  buildAssignmentPrompt,
  selectPeer,
  validateAssignmentRecord,
} = require('./decision');
const { buildModelRecord } = require('../lib/agent-config/selection');
const { verifyAssignmentResult } = require('./verdict');
const { resolveCallerPane } = require('./caller-pane');

const READY_STATES = new Set(['idle', 'done']);
const DEFAULT_TIMEOUT_MS = 120000;
const READ_LINES = 200;
// A completed prompt only proves the input was accepted. The rendered answer can
// lag the settled status, so the result read gets its own single bounded budget.
const DEFAULT_RECONCILIATION_MS = 15000;
const DEFAULT_READ_INTERVAL_MS = 250;
// A static screen is not proof of completion: a peer can be idle while its TUI
// is still rendering, and the model may take several seconds to start emitting.
// Keep polling until the bounded budget expires; this cap only prevents a
// non-advancing injected clock from spinning forever.
const DEFAULT_MAX_UNCHANGED_READS = 120;
const TRANSIENT_RESULT_CODES = new Set([
  'RESULT_INCOMPLETE',
  'RESULT_UNSTRUCTURED',
  'RESULT_MISSING_FIELD',
  'RESULT_INVALID_DIGEST',
  'RESULT_INVALID_BLOCKERS',
  'RESULT_EMPTY_FINDINGS',
  'RESULT_INVALID_VERDICT',
]);

function sleepMs(milliseconds) {
  if (milliseconds > 0) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
  }
}

function parseEnvelope(text) {
  const trimmed = String(text || '').trim();
  if (trimmed === '') return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function cliCodeOf(payload) {
  if (payload && payload.error && typeof payload.error.code === 'string') return payload.error.code;
  return 'cli_error';
}

/**
 * Classify a spawn-level failure that produced no usable CLI envelope.
 * A missing binary is not a routing decision; a killed submission is a timeout.
 */
function spawnFailure(result) {
  const code = result && result.error && result.error.code;
  if (code === 'ENOENT') return 'unavailable';
  if (code === 'ETIMEDOUT' || code === 'EACCES' || code === 'EPERM') return code === 'ETIMEDOUT' ? 'timeout' : 'unavailable';
  if (result && result.status === null && result.signal === 'SIGTERM') return 'timeout';
  return null;
}

/**
 * Create the real activeTransport. `run` is an injection seam for tests; the default
 * runner is argument-based `spawnSync` with `shell: false`.
 */
function createHerdrTransport({ binary = 'herdr', timeoutMs = DEFAULT_TIMEOUT_MS, run, env = process.env, opencodeBinary, opencodeRun } = {}) {
  const runner = typeof run === 'function'
    ? run
    : (args, options) => spawnSync(binary, args, {
      encoding: 'utf8',
      timeout: options && options.timeout ? options.timeout : timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      shell: false,
      env: options && options.env ? options.env : env,
    });

  function invoke(args, { timeout = timeoutMs, env: invokeEnv } = {}) {
    let result;
    try {
      result = runner(args, { timeout, encoding: 'utf8', env: invokeEnv || env });
    } catch (error) {
      throw new RoutingError('HERDR_CLI_UNAVAILABLE', `Cannot run herdr: ${error.message}`, { args });
    }
    if (!result || typeof result !== 'object') {
      throw new RoutingError('HERDR_CLI_UNAVAILABLE', 'herdr produced no result.', { args });
    }
    return result;
  }

  function assertUsable(result, args) {
    const failure = spawnFailure(result);
    if (failure === 'unavailable') {
      throw new RoutingError('HERDR_CLI_UNAVAILABLE', `herdr is not runnable (${(result.error && result.error.code) || result.signal}).`, { args });
    }
    return failure;
  }

  // Supported read-only OpenCode session retrieval. The installed v2 CLI
  // exposes `session export`; the session store is authoritative even when the
  // TUI exposes no scrollback. HOME is derived from the OS account so an
  // isolated ECC home does not hide the user's OpenCode service.
  function exportSession(sessionId, { repositoryRoot } = {}) {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      throw new RoutingError('OPENCODE_SESSION_ID_MISSING', 'A session id is required to export an OpenCode session.');
    }
    if (typeof repositoryRoot !== 'string' || repositoryRoot.trim() === '') {
      throw new RoutingError('OPENCODE_SESSION_REPOSITORY_MISSING', 'A repository root is required to export an OpenCode session.');
    }
    const home = env.OPENCODE_HOME || (() => {
      try {
        return os.userInfo().homedir;
      } catch {
        return env.HOME;
      }
    })();
    const childEnv = {
      ...env,
      HOME: home,
      XDG_STATE_HOME: path.join(home, '.local', 'state'),
    };
    const exportArgs = ['session', 'export', sessionId];
    const exportOptions = {
      cwd: repositoryRoot,
      env: childEnv,
      encoding: 'utf8',
      timeout: 15000,
      maxBuffer: 64 * 1024 * 1024,
      shell: false,
    };
    let result;
    try {
      result = typeof opencodeRun === 'function'
        ? opencodeRun(exportArgs, exportOptions)
        : spawnSync(opencodeBinary || env.OPENCODE_BIN || 'opencode', exportArgs, exportOptions);
    } catch (error) {
      throw new RoutingError(
        'OPENCODE_SESSION_EXPORT_UNAVAILABLE',
        `Cannot export the OpenCode session: ${error.message}`,
        { code: error && error.code ? error.code : null },
      );
    }
    if (!result || typeof result !== 'object') {
      throw new RoutingError('OPENCODE_SESSION_EXPORT_UNAVAILABLE', 'opencode session export produced no result.');
    }
    if (result.error) {
      throw new RoutingError(
        'OPENCODE_SESSION_EXPORT_UNAVAILABLE',
        `Cannot export the OpenCode session: ${result.error.message}`,
        { code: result.error.code || null },
      );
    }
    if (result.status !== 0) {
      throw new RoutingError(
        'OPENCODE_SESSION_EXPORT_FAILED',
        `opencode session export failed with status ${result.status}.`,
        { status: result.status, stderr: String(result.stderr || '').trim().slice(0, 500) },
      );
    }
    try {
      return JSON.parse(String(result.stdout || ''));
    } catch {
      throw new RoutingError('OPENCODE_SESSION_EXPORT_INVALID', 'opencode session export did not return valid JSON.');
    }
  }

  function control(args, options = {}) {
    const result = invoke(args, options);
    const spawnOutcome = assertUsable(result, args);
    const stdout = String(result.stdout || '');
    const stderr = String(result.stderr || '');
    if (spawnOutcome === 'timeout') {
      throw new RoutingError('HERDR_CLI_UNAVAILABLE', `herdr ${args.slice(0, 2).join(' ')} did not answer in time.`, { args });
    }
    if (result.status === 2) {
      throw new RoutingError('HERDR_CLI_ERROR', `herdr rejected the syntax of "${args.join(' ')}".`, {
        args,
        cliCode: 'cli_syntax',
      });
    }
    if (result.status !== 0) {
      const payload = parseEnvelope(stderr) || parseEnvelope(stdout);
      const cliCode = cliCodeOf(payload);
      const error = new RoutingError(
        'HERDR_CLI_ERROR',
        `herdr ${args.slice(0, 2).join(' ')} failed (${cliCode}).`,
        { args, cliCode },
      );
      error.cliCode = cliCode;
      throw error;
    }
    const payload = parseEnvelope(stdout);
    if (!payload) {
      throw new RoutingError('HERDR_CLI_ERROR', `herdr ${args.slice(0, 2).join(' ')} returned non-JSON output.`, { args });
    }
    return payload;
  }

  return {
    listAgents() {
      const payload = control(['agent', 'list']);
      const agents = payload.result && payload.result.agents;
      return Array.isArray(agents) ? agents : [];
    },
    getAgent(target) {
      try {
        const payload = control(['agent', 'get', target]);
        return (payload.result && payload.result.agent) || null;
      } catch (error) {
        if (error instanceof RoutingError && error.details && error.details.cliCode === 'agent_not_found') return null;
        throw error;
      }
    },
    wait(target, { timeout = timeoutMs } = {}) {
      const payload = control(['agent', 'wait', target, '--timeout', String(timeout)], { timeout: timeout + 5000 });
      const agent = payload.result && (payload.result.agent || payload.result);
      return { status: agent && typeof agent.agent_status === 'string' ? agent.agent_status : 'unknown' };
    },
    read(target, { lines = READ_LINES, source = 'recent-unwrapped' } = {}) {
      const result = invoke(['agent', 'read', target, '--source', source, '--lines', String(lines)]);
      if (assertUsable(result, ['agent', 'read', target]) === 'timeout') {
        throw new RoutingError('HERDR_CLI_UNAVAILABLE', 'herdr agent read did not answer in time.', {
          args: ['agent', 'read', target],
        });
      }
      if (result.status !== 0) {
        const payload = parseEnvelope(result.stderr) || parseEnvelope(result.stdout);
        throw new RoutingError('HERDR_CLI_ERROR', `herdr agent read failed (${cliCodeOf(payload)}).`, {
          args: ['agent', 'read', target],
          cliCode: cliCodeOf(payload),
        });
      }
      return String(result.stdout || '');
    },
    readSession(sessionId, options = {}) {
      return exportSession(sessionId, options);
    },
    splitPane({ cwd, direction = 'right', originPaneId } = {}) {
      if (typeof cwd !== 'string' || cwd.trim() === '') {
        throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', 'A cwd is required to split a worker pane.');
      }
      if (direction !== 'right' && direction !== 'down') {
        throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', 'Pane split direction must be "right" or "down".');
      }
      // The verified caller pane is the origin. Without one the CLI keeps its
      // focused-pane behaviour; provisioning always supplies the proven id.
      const origin = typeof originPaneId === 'string' && originPaneId.trim() !== '' ? originPaneId.trim() : null;
      const payload = control(
        origin
          ? ['pane', 'split', '--pane', origin, '--direction', direction, '--cwd', cwd, '--no-focus']
          : ['pane', 'split', '--current', '--direction', direction, '--cwd', cwd, '--no-focus'],
      );
      const pane = payload.result && (payload.result.pane || payload.result);
      const paneId = pane && typeof pane.pane_id === 'string' ? pane.pane_id : null;
      if (!paneId) {
        throw new RoutingError('HERDR_CLI_ERROR', 'herdr pane split returned no pane id.');
      }
      return { paneId, pane };
    },
    startAgent(name, { kind, paneId, timeout = 30000 } = {}) {
      if (typeof name !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(name)) {
        throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', 'A unique Herdr agent name is required.');
      }
      if (typeof kind !== 'string' || kind.trim() === '') {
        throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', 'An agent kind is required.');
      }
      if (typeof paneId !== 'string' || paneId.trim() === '') {
        throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', 'A pane id is required to start an agent.');
      }
      const payload = control(['agent', 'start', name, '--kind', kind, '--pane', paneId, '--timeout', String(timeout)], {
        timeout: timeout + 5000,
      });
      return payload.result || payload;
    },
    closePane(paneId) {
      if (typeof paneId !== 'string' || paneId.trim() === '') {
        throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', 'A pane id is required to close a pane.');
      }
      control(['pane', 'close', paneId]);
      return true;
    },
    prompt(target, text, { timeout = timeoutMs } = {}) {
      const result = invoke(['agent', 'prompt', target, text, '--wait', '--timeout', String(timeout)], {
        timeout: timeout + 5000,
      });
      if (result.status === 0) {
        const payload = parseEnvelope(result.stdout);
        const agent = payload && payload.result && payload.result.agent;
        return { status: 'ok', ...(agent ? { agent } : {}) };
      }
      // A killed submission is indistinguishable from a slow one: reconcile it
      // rather than reporting an infrastructure error that invites a resend.
      if (spawnFailure(result) === 'timeout') return { status: 'timeout' };
      assertUsable(result, ['agent', 'prompt', target]);
      const payload = parseEnvelope(result.stderr) || parseEnvelope(result.stdout);
      const cliCode = cliCodeOf(payload);
      if (cliCode === 'agent_blocked' || cliCode === 'agent_prompt_stalled' || cliCode === 'timeout') {
        return { status: cliCode };
      }
      throw new RoutingError('HERDR_CLI_ERROR', `herdr agent prompt failed (${cliCode}).`, {
        args: ['agent', 'prompt', target],
        cliCode,
      });
    },
  };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function usableMessageId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function normalizePromptText(value) {
  return String(value || '').replace(/\r\n/g, '\n').trimEnd();
}

function worktreeRoot(directory) {
  if (typeof directory !== 'string' || directory.trim() === '') return null;
  const result = spawnSync('git', ['-C', directory, 'rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: 1024 * 1024,
    shell: false,
  });
  if (!result || result.status !== 0) return null;
  const root = String(result.stdout || '').trim();
  if (root === '') return null;
  try {
    return fs.realpathSync(root);
  } catch {
    return path.resolve(root);
  }
}

/**
 * Directory equality is not enough: an OpenCode session records its working
 * directory, which may be a subdirectory of the assigned worktree. Accept only
 * an exact path or two paths that resolve to the same Git worktree. A foreign
 * repository or a different worktree of the same common repository is refused.
 */
function sameRepositoryWorktree(left, right) {
  if (samePath(left, right)) return true;
  if (typeof left !== 'string' || typeof right !== 'string' || left === '' || right === '') return false;
  try {
    if (fs.realpathSync(left) === fs.realpathSync(right)) return true;
  } catch {
    // fall through to the Git worktree check
  }
  const leftRoot = worktreeRoot(left);
  const rightRoot = worktreeRoot(right);
  return Boolean(leftRoot && rightRoot && leftRoot === rightRoot);
}

/**
 * Extract the assistant text attributable to one assignment from a supported
 * `opencode session export` document.
 *
 * The export is the authoritative full transcript; the terminal viewport is not.
 * Attribution uses the pre-submission message boundary, the exact submitted
 * prompt and available message ids. User messages, reasoning parts and tool
 * parts are excluded; only assistant `text` parts after the current prompt are
 * concatenated.
 */
function extractSessionResult(exported, {
  sessionId,
  repositoryRoot,
  assignmentId,
  boundaryId,
  submittedPrompt,
  preSubmissionMessageIds,
} = {}) {
  if (!isPlainObject(exported) || !isPlainObject(exported.info)) {
    throw new RoutingError('OPENCODE_SESSION_EXPORT_INVALID', 'The OpenCode session export has no session info.');
  }
  if (typeof sessionId !== 'string' || exported.info.id !== sessionId) {
    throw new RoutingError('OPENCODE_SESSION_IDENTITY_MISMATCH', 'The OpenCode export is not for the selected session.', {
      expected: sessionId,
      actual: exported.info.id,
    });
  }
  const directory = exported.info.location && exported.info.location.directory;
  if (!sameRepositoryWorktree(directory, repositoryRoot)) {
    throw new RoutingError('OPENCODE_SESSION_DIRECTORY_MISMATCH', 'The OpenCode export is for a different repository worktree.', {
      expected: repositoryRoot,
      actual: directory,
      expectedWorktree: worktreeRoot(repositoryRoot),
      actualWorktree: worktreeRoot(directory),
    });
  }
  const messages = Array.isArray(exported.messages) ? exported.messages : [];
  let boundaryIndex = -1;
  if (boundaryId !== undefined && boundaryId !== null) {
    const normalizedBoundary = usableMessageId(boundaryId);
    if (normalizedBoundary === null) {
      throw new RoutingError('OPENCODE_SESSION_BOUNDARY_MISSING', 'The pre-submission message boundary id is unusable.', {
        boundaryId,
        reason: 'unusable-boundary-id',
      });
    }
    boundaryIndex = messages.findIndex(message => message && usableMessageId(message.id) === normalizedBoundary);
    if (boundaryIndex < 0) {
      throw new RoutingError('OPENCODE_SESSION_BOUNDARY_MISSING', 'The pre-submission message boundary is gone.', {
        boundaryId,
      });
    }
  }
  const start = boundaryIndex >= 0 ? boundaryIndex + 1 : 0;
  const expectedPrompt = typeof submittedPrompt === 'string' && normalizePromptText(submittedPrompt) !== ''
    ? normalizePromptText(submittedPrompt)
    : null;
  const isPromptMessage = message => (
    message
    && message.type === 'user'
    && typeof message.text === 'string'
    && (expectedPrompt === null
      ? message.text.includes(`ASSIGNMENT: ${assignmentId}`)
      : normalizePromptText(message.text) === expectedPrompt)
  );
  // Use the last matching prompt after the boundary: the current submission is
  // appended at the end. A historical same-assignment prompt can never donate
  // its answer to this submission.
  let userIndex = -1;
  for (let index = messages.length - 1; index >= start; index -= 1) {
    if (isPromptMessage(messages[index])) {
      userIndex = index;
      break;
    }
  }
  if (userIndex < 0) {
    if (boundaryIndex >= 0 && isPromptMessage(messages[boundaryIndex])) {
      throw new RoutingError(
        'OPENCODE_SESSION_BOUNDARY_MISSING',
        'The recorded boundary is the submitted prompt itself; the export is stale or replaced.',
        { boundaryId, reason: 'boundary-is-prompt', stale: true },
      );
    }
    if (expectedPrompt !== null) {
      const staleSameAssignment = messages.slice(start).some(message => (
        message
        && message.type === 'user'
        && typeof message.text === 'string'
        && message.text.includes(`ASSIGNMENT: ${assignmentId}`)
      ));
      if (staleSameAssignment) {
        throw new RoutingError(
          'OPENCODE_SESSION_BOUNDARY_MISSING',
          'A same-assignment prompt is present but it is not the submitted prompt.',
          { reason: 'stale-prompt', stale: true },
        );
      }
    }
    return {
      text: '',
      session: {
        id: sessionId,
        directory,
        boundaryId: boundaryId || null,
        userMessageId: null,
        assistantMessageIds: [],
        source: 'opencode-session-export',
      },
    };
  }
  const userMessageId = usableMessageId(messages[userIndex].id);
  if (userMessageId === null) {
    throw new RoutingError('OPENCODE_SESSION_EXPORT_INVALID', 'The current prompt message has no usable id.', {
      field: 'message.id',
      index: userIndex,
    });
  }
  const preIds = new Set(
    (Array.isArray(preSubmissionMessageIds) ? preSubmissionMessageIds : [])
      .map(usableMessageId)
      .filter(Boolean),
  );
  if (preIds.has(userMessageId)) {
    throw new RoutingError(
      'OPENCODE_SESSION_BOUNDARY_MISSING',
      'The current prompt id was already present before submission; the export is stale.',
      { boundaryId: userMessageId, stale: true },
    );
  }
  // A genuinely empty pre-submission session cannot contain a prior user or
  // assistant message before the current prompt. Anything else means the
  // session was replaced or repopulated and attribution is unsafe. Leading
  // status messages are allowed.
  if (boundaryIndex < 0) {
    const stale = messages.slice(0, userIndex).some(message => (
      message && (message.type === 'assistant' || message.type === 'user')
    ));
    if (stale) {
      throw new RoutingError(
        'OPENCODE_SESSION_BOUNDARY_MISSING',
        'The session had no pre-submission message but contains prior conversation before the current prompt.',
        { userIndex, stale: true },
      );
    }
  }
  const texts = [];
  const assistantMessageIds = [];
  for (let index = userIndex + 1; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message || message.type !== 'assistant') continue;
    const assistantId = usableMessageId(message.id);
    if (assistantId === null) {
      throw new RoutingError('OPENCODE_SESSION_EXPORT_INVALID', 'An assistant message has no usable id.', {
        field: 'message.id',
        index,
      });
    }
    assistantMessageIds.push(assistantId);
    const parts = Array.isArray(message.content) ? message.content : [];
    for (const part of parts) {
      if (part && part.type === 'text' && typeof part.text === 'string') texts.push(part.text);
    }
  }
  return {
    text: texts.join('\n'),
    session: {
      id: sessionId,
      directory,
      boundaryId: boundaryId || null,
      userMessageId,
      assistantMessageIds,
      source: 'opencode-session-export',
    },
  };
}

function assertTransport(transport) {
  for (const method of ['listAgents', 'getAgent', 'wait', 'read', 'prompt']) {
    if (!transport || typeof transport[method] !== 'function') {
      throw new TypeError(`activeTransport.${method} must be a function`);
    }
  }
}

function peerModelOf(peer) {
  if (!isPlainObject(peer)) return { model: undefined, variant: undefined };
  const session = isPlainObject(peer.agent_session) ? peer.agent_session : {};
  return {
    model: peer.model !== undefined ? peer.model : session.model,
    variant: peer.variant !== undefined ? peer.variant : session.variant,
  };
}

/**
 * Normalize the structured Herdr session identity. Herdr 0.9.5 reports
 * `agent_session: { agent, kind, source, value }`; a bare string is accepted as
 * the value form. Absence is `null` and is treated as unverifiable by the
 * dispatcher, never as a matching empty identity.
 */
function peerSessionOf(peer) {
  if (!isPlainObject(peer)) return null;
  const session = peer.agent_session;
  if (typeof session === 'string' && session.trim() !== '') {
    return {
      agent: typeof peer.agent === 'string' ? peer.agent : null,
      kind: null,
      source: null,
      value: session.trim(),
    };
  }
  if (!isPlainObject(session)) return null;
  if (typeof session.value !== 'string' || session.value.trim() === '') return null;
  return {
    agent: typeof session.agent === 'string' ? session.agent : null,
    kind: typeof session.kind === 'string' ? session.kind : null,
    source: typeof session.source === 'string' ? session.source : null,
    value: session.value.trim(),
  };
}

function sameSession(left, right) {
  if (!left || !right) return false;
  return left.agent === right.agent
    && left.kind === right.kind
    && left.source === right.source
    && left.value === right.value;
}

function samePath(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  if (left === '' || right === '') return false;
  return path.resolve(left) === path.resolve(right);
}

/**
 * Dispatch one bounded external assignment.
 *
 * Returns a typed outcome for every path; only a broken transport contract throws.
 */
function dispatchExternalAssignment({
  decision,
  authorization,
  assignment,
  repositoryRoot,
  env = process.env,
  transport,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  reconciliationTimeoutMs = DEFAULT_RECONCILIATION_MS,
  readIntervalMs = DEFAULT_READ_INTERVAL_MS,
  maxUnchangedReads = DEFAULT_MAX_UNCHANGED_READS,
  sleep = sleepMs,
  now = Date.now,
  preSubmit,
  callerPaneRun,
} = {}) {
  const mandatory = Boolean(decision && decision.mandatory === true);
  const outcome = {
    ok: false,
    code: null,
    message: null,
    assignmentId: assignment && assignment.assignmentId ? assignment.assignmentId : null,
    peer: null,
    submitted: false,
    promptCalls: 0,
    promptOutcome: null,
    model: null,
    reconciliation: { getCalls: 0, waitCalls: 0, readCalls: 0, budgetMs: reconciliationTimeoutMs, elapsedMs: 0 },
    result: null,
    resultSource: null,
    sessionExport: null,
    mandatory,
    advisory: true,
    decisionEligible: false,
    authority: 'advisory-evidence-only',
    incomplete: false,
  };

  try {
    if (!isPlainObject(decision) || decision.ok !== true || decision.mode !== 'external') {
      throw new RoutingError(
        'ROUTING_MODE_NOT_EXTERNAL',
        'dispatchExternalAssignment only accepts an external routing decision.',
      );
    }

    // Every value that the prompt and the verifier depend on is validated here,
    // before any transport call. An identity or digest that cannot be verified
    // must never reach a submitted prompt.
    if (typeof repositoryRoot !== 'string' || repositoryRoot.trim() === '') {
      throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', 'repositoryRoot is required and must not default.', {
        field: 'repositoryRoot',
      });
    }
    const expectedRepository = path.resolve(repositoryRoot);
    const record = validateAssignmentRecord(assignment);
    outcome.assignmentId = record.assignmentId;

    if (!isPlainObject(authorization) || authorization.authorized !== true) {
      throw new RoutingError(
        'ROUTING_OWNER_AUTHORIZATION_REQUIRED',
        'An external assignment requires an explicit owner authorization record. Configuration, HERDR_ENV, and peer availability are not permission.',
      );
    }

    const bindings = [
      ['authorization.scope', authorization.scope, mandatory ? MANDATORY_SCOPE : ROUTING_SCOPE],
      ['authorization.command', authorization.command, decision.command],
      ['authorization.role', authorization.role, decision.role],
      ['authorization.peerRuntime', authorization.peerRuntime, decision.runtime],
      ['authorization.assignmentId', authorization.assignmentId, record.assignmentId],
    ];
    for (const [field, actual, expected] of bindings) {
      if (actual !== expected) {
        throw new RoutingError(
          'ROUTING_AUTHORIZATION_MISMATCH',
          `${field} does not match the decision or assignment.`,
          { field, actual, expected },
        );
      }
    }
    if (mandatory) {
      const mandatoryBindings = [
        ['authorization.mandatory', authorization.mandatory, true],
        ['authorization.ownerOptIn', authorization.ownerOptIn, true],
        ['authorization.independenceAttested', authorization.independenceAttested, true],
        ['authorization.capability', authorization.capability, 'mandatory-review'],
        ['authorization.specialistRole', authorization.specialistRole, decision.specialistRole],
      ];
      for (const [field, actual, expected] of mandatoryBindings) {
        if (actual !== expected) {
          throw new RoutingError(
            'ROUTING_AUTHORIZATION_MISMATCH',
            `${field} does not match the mandatory authorization contract.`,
            { field, actual, expected },
          );
        }
      }
    } else if (authorization.mandatory === true) {
      throw new RoutingError(
        'ROUTING_AUTHORIZATION_MISMATCH',
        'A mandatory authorization record cannot be used for an advisory decision.',
        { field: 'authorization.mandatory' },
      );
    }
    if (!samePath(authorization.repository, expectedRepository)) {
      throw new RoutingError(
        'ROUTING_AUTHORIZATION_MISMATCH',
        'authorization.repository does not match the resolved repository root.',
        { field: 'authorization.repository', actual: authorization.repository, expected: expectedRepository },
      );
    }

    // Caller verification is mandatory, even with a complete injected
    // environment: env, focus and cwd are not ownership proof. An unverified
    // caller never reaches peer selection.
    let bound;
    try {
      bound = resolveCallerPane({ repositoryRoot: expectedRepository, env, run: callerPaneRun });
    } catch (error) {
      throw new RoutingError(
        error && typeof error.code === 'string' ? error.code : 'ROUTING_HERDR_BINDING_UNAVAILABLE',
        error && error.message ? error.message : String(error),
        (error && error.details) || {},
      );
    }
    const selfPaneId = bound.paneId;

    // The actual transport inherits the verified caller's endpoint environment.
    // An ambient process.env, an injected pane id or the focused pane is never
    // the origin of a dispatch.
    const activeTransport = transport || createHerdrTransport({ env: bound.env });
    assertTransport(activeTransport);

    const peer = selectPeer({
      agents: activeTransport.listAgents(),
      repositoryRoot: expectedRepository,
      peerKind: decision.peerKind,
      selfPaneId,
    });
    const selectedSession = peerSessionOf(peer);
    if (!selectedSession) {
      throw new RoutingError(
        'HERDR_PEER_SESSION_UNVERIFIABLE',
        'The selected peer exposes no structured agent_session identity; a change cannot be detected.',
        { paneId: peer.pane_id },
      );
    }
    outcome.peer = { paneId: peer.pane_id, kind: peer.agent, cwd: peer.cwd, session: selectedSession };

    // Revalidate identity and readiness immediately before input. Herdr state is
    // live; the listing that selected the peer is not proof it is still usable.
    const verified = activeTransport.getAgent(peer.pane_id);
    if (!isPlainObject(verified)) {
      throw new RoutingError('HERDR_PEER_IDENTITY_MISMATCH', 'The selected peer disappeared before input.', {
        paneId: peer.pane_id,
      });
    }
    const identityChecks = [
      ['pane_id', verified.pane_id, peer.pane_id],
      ['agent', verified.agent, peer.agent],
    ];
    for (const [field, actual, expected] of identityChecks) {
      if (actual !== expected) {
        throw new RoutingError('HERDR_PEER_IDENTITY_MISMATCH', `The peer's ${field} changed before input.`, {
          field, actual, expected,
        });
      }
    }
    const verifiedSession = peerSessionOf(verified);
    if (!verifiedSession) {
      throw new RoutingError(
        'HERDR_PEER_SESSION_UNVERIFIABLE',
        'The peer no longer exposes a structured agent_session identity before input.',
        { paneId: peer.pane_id },
      );
    }
    if (!sameSession(selectedSession, verifiedSession)) {
      throw new RoutingError(
        'HERDR_PEER_SESSION_CHANGED',
        'The peer session changed between selection and input.',
        { field: 'agent_session', expected: selectedSession, actual: verifiedSession },
      );
    }
    if (!samePath(verified.cwd, expectedRepository)) {
      throw new RoutingError('HERDR_PEER_IDENTITY_MISMATCH', "The peer's cwd changed before input.", {
        field: 'cwd', actual: verified.cwd, expected: expectedRepository,
      });
    }
    if (verified.agent_status === 'blocked') {
      throw new RoutingError('HERDR_BLOCKED', 'The peer is waiting at an approval or question dialog.', {
        paneId: peer.pane_id,
      });
    }
    if (!READY_STATES.has(verified.agent_status) || verified.interactive_ready === false) {
      throw new RoutingError('HERDR_PEER_NOT_READY', 'The peer is not idle and interactive.', {
        paneId: peer.pane_id,
        status: verified.agent_status,
        interactiveReady: verified.interactive_ready,
      });
    }

    // Actual model/variant verification. Herdr exposes no structured model field
    // today, so an explicit preference fails closed rather than being assumed.
    let actualModel = { model: undefined, variant: undefined };
    if (decision.requiresPeerModelVerification) {
      const actual = peerModelOf(verified);
      actualModel = actual;
      if (decision.requested.model !== null) {
        if (actual.model === undefined || actual.model === null) {
          throw new RoutingError(
            'ROUTING_MODEL_UNVERIFIABLE',
            'An explicit model preference cannot be verified on the selected peer through a supported mechanism.',
            { model: decision.requested.model, paneId: peer.pane_id },
          );
        }
        if (actual.model !== decision.requested.model) {
          throw new RoutingError('ROUTING_MODEL_MISMATCH', 'The selected peer uses a different model.', {
            expected: decision.requested.model,
            actual: actual.model,
          });
        }
      }
      if (decision.requested.variant !== null) {
        if (actual.variant === undefined || actual.variant === null) {
          throw new RoutingError(
            'ROUTING_VARIANT_UNVERIFIABLE',
            'An explicit variant preference cannot be verified on the selected peer through a supported mechanism.',
            { variant: decision.requested.variant, paneId: peer.pane_id },
          );
        }
        if (actual.variant !== decision.requested.variant) {
          throw new RoutingError('ROUTING_VARIANT_MISMATCH', 'The selected peer uses a different variant.', {
            expected: decision.requested.variant,
            actual: actual.variant,
          });
        }
      }
    }

    // Stage 3: record requested/selected/effective separately. `selected` is the
    // canonical preference (never a fallback here); `effective` is what the peer
    // actually exposes, or inherited when nothing was requested.
    outcome.model = buildModelRecord({
      selection: decision.selection,
      effective: {
        model: actualModel.model === undefined ? null : actualModel.model,
        variant: actualModel.variant === undefined ? null : actualModel.variant,
        source: actualModel.model === undefined ? 'inherited' : 'peer',
      },
    });

    const prompt = buildAssignmentPrompt({
      decision,
      authorization,
      assignment: record,
      repositoryRoot: expectedRepository,
    });

    // Bind the answer to the exact peer session and capture the pre-submission
    // message boundary. For OpenCode, the supported `session export` is the
    // authoritative full transcript; the terminal viewport may expose only 18
    // rows with no scrollback. AGY keeps the existing terminal path.
    let sessionBoundary = null;
    let sessionPreSubmissionIds = [];
    let resultSource = 'pane';
    if (peer.agent === 'opencode' && typeof activeTransport.readSession === 'function') {
      const fallbackCodes = new Set([
        'OPENCODE_SESSION_EXPORT_UNAVAILABLE',
        'OPENCODE_SESSION_EXPORT_FAILED',
        'OPENCODE_SESSION_EXPORT_INVALID',
      ]);
      const markUnavailable = code => {
        outcome.sessionExport = {
          sessionId: selectedSession.value,
          available: false,
          code: code || 'OPENCODE_SESSION_EXPORT_UNAVAILABLE',
        };
      };
      let before = null;
      try {
        before = activeTransport.readSession(selectedSession.value, { repositoryRoot: expectedRepository });
      } catch (error) {
        if (!error || !fallbackCodes.has(error.code)) throw error;
        markUnavailable(error.code);
      }
      if (before) {
        if (!Array.isArray(before.messages)) {
          markUnavailable('OPENCODE_SESSION_EXPORT_INVALID');
        } else {
          let boundary = null;
          let usable = true;
          if (before.messages.length > 0) {
            const last = before.messages[before.messages.length - 1];
            const lastId = usableMessageId(last && last.id);
            if (lastId === null) {
              markUnavailable('OPENCODE_SESSION_EXPORT_INVALID');
              usable = false;
            } else {
              boundary = lastId;
            }
          }
          if (usable) {
            try {
              // Validates session identity and repository before anything is sent.
              extractSessionResult(before, {
                sessionId: selectedSession.value,
                repositoryRoot: expectedRepository,
                assignmentId: record.assignmentId,
                boundaryId: boundary,
              });
            } catch (error) {
              if (!error || !fallbackCodes.has(error.code)) throw error;
              markUnavailable(error.code);
              usable = false;
            }
          }
          if (usable) {
            sessionBoundary = boundary;
            sessionPreSubmissionIds = before.messages
              .map(message => usableMessageId(message && message.id))
              .filter(Boolean);
            resultSource = 'opencode-session-export';
            outcome.sessionExport = {
              sessionId: selectedSession.value,
              boundaryId: sessionBoundary,
              directory: before.info && before.info.location ? before.info.location.directory : null,
              source: 'opencode-session-export',
            };
          }
        }
      } else if (!outcome.sessionExport) {
        markUnavailable('OPENCODE_SESSION_EXPORT_INVALID');
      }
    }
    outcome.resultSource = resultSource;

    // The caller may revalidate bytes one last time after peer/model checks and
    // immediately before input. A throw here sends no prompt.
    if (typeof preSubmit === 'function') preSubmit();

    outcome.promptCalls += 1;
    // Until a terminal prompt status is known, delivery is unproven. A thrown
    // transport error or an unknown status must not be reported as "not sent".
    outcome.submitted = null;
    const submission = activeTransport.prompt(peer.pane_id, prompt, { wait: true, timeout: timeoutMs });
    const promptStatus = isPlainObject(submission) && typeof submission.status === 'string' ? submission.status : 'unknown';
    outcome.promptOutcome = promptStatus;
    // Tri-state: true = herdr confirmed submission, null = delivery unprovable
    // (timeout/stall/unknown), false = rejected before input. A null submission
    // must never be re-dispatched.
    if (promptStatus === 'ok') outcome.submitted = true;
    else if (promptStatus === 'agent_blocked') outcome.submitted = false;

    if (promptStatus === 'agent_blocked') {
      // Herdr rejects a blocked submission before writing input. Read the dialog
      // only so the operator can see it; never answer it.
      outcome.reconciliation.readCalls += 1;
      activeTransport.read(peer.pane_id, { lines: READ_LINES, source: 'recent-unwrapped' });
      throw new RoutingError('HERDR_BLOCKED', 'The peer was blocked at submit time; no input was sent.', {
        paneId: peer.pane_id,
      });
    }

    if (promptStatus !== 'ok' && promptStatus !== 'timeout' && promptStatus !== 'agent_prompt_stalled') {
      throw new RoutingError('HERDR_CLI_ERROR', `Unexpected prompt outcome "${promptStatus}".`, {
        paneId: peer.pane_id,
        promptStatus,
      });
    }

    if (promptStatus === 'ok') {
      // A confirmed submission is still not proof that the same peer session
      // produced the answer. Revalidate the session once before reading it.
      outcome.reconciliation.getCalls += 1;      const settled = activeTransport.getAgent(peer.pane_id);
      if (!isPlainObject(settled)) {
        outcome.incomplete = true;
        outcome.code = 'HERDR_PEER_NOT_READY';
        outcome.message = 'The peer disappeared after submission; completion cannot be attributed.';
        return outcome;
      }
      const settledSession = peerSessionOf(settled);
      if (!settledSession) {
        throw new RoutingError(
          'HERDR_PEER_SESSION_UNVERIFIABLE',
          'The peer no longer exposes a structured agent_session identity after submission.',
          { paneId: peer.pane_id },
        );
      }
      if (!sameSession(selectedSession, settledSession)) {
        throw new RoutingError(
          'HERDR_PEER_SESSION_CHANGED',
          'The peer session changed after submission; the result cannot be attributed to the assignment.',
          { field: 'agent_session', expected: selectedSession, actual: settledSession },
        );
      }
    }

    if (promptStatus !== 'ok') {
      // A timeout or stall does not prove non-delivery, so the task is never
      // resubmitted. Reconcile the already-submitted assignment once.
      outcome.reconciliation.getCalls += 1;
      let state = activeTransport.getAgent(peer.pane_id);
      if (isPlainObject(state)) {
        const reconciledSession = peerSessionOf(state);
        if (!reconciledSession) {
          throw new RoutingError(
            'HERDR_PEER_SESSION_UNVERIFIABLE',
            'The peer no longer exposes a structured agent_session identity during reconciliation.',
            { paneId: peer.pane_id },
          );
        }
        if (!sameSession(selectedSession, reconciledSession)) {
          throw new RoutingError(
            'HERDR_PEER_SESSION_CHANGED',
            'The peer session changed during reconciliation; the result cannot be attributed to the assignment.',
            { field: 'agent_session', expected: selectedSession, actual: reconciledSession },
          );
        }
      }
      if (isPlainObject(state) && state.agent_status === 'working') {
        outcome.reconciliation.waitCalls += 1;
        activeTransport.wait(peer.pane_id, { timeout: timeoutMs });
        outcome.reconciliation.getCalls += 1;
        state = activeTransport.getAgent(peer.pane_id);
        if (isPlainObject(state)) {
          const waitedSession = peerSessionOf(state);
          if (!waitedSession) {
            throw new RoutingError(
              'HERDR_PEER_SESSION_UNVERIFIABLE',
              'The peer no longer exposes a structured agent_session identity during reconciliation.',
              { paneId: peer.pane_id },
            );
          }
          if (!sameSession(selectedSession, waitedSession)) {
            throw new RoutingError(
              'HERDR_PEER_SESSION_CHANGED',
              'The peer session changed during reconciliation; the result cannot be attributed to the assignment.',
              { field: 'agent_session', expected: selectedSession, actual: waitedSession },
            );
          }
        }
      }
      if (isPlainObject(state) && state.agent_status === 'blocked') {
        throw new RoutingError('HERDR_BLOCKED', 'The peer moved to a blocked dialog during reconciliation.', {
          paneId: peer.pane_id,
        });
      }
      if (!isPlainObject(state) || !READY_STATES.has(state.agent_status)) {
        // Not settled, or the peer disappeared. Reading now could accept a
        // partial or stale block as if it were the finished answer.
        outcome.incomplete = true;
        outcome.code = promptStatus === 'timeout' ? 'HERDR_TIMEOUT' : 'HERDR_PROMPT_STALLED';
        outcome.message = 'The assignment has not settled; completion cannot be established.';
        outcome.details = { status: isPlainObject(state) ? state.agent_status : 'missing' };
        return outcome;
      }
    }

    // Bounded result reconciliation. A settled status is not evidence that the
    // review is complete: the terminal can report idle/done before the rendered
    // answer is fully readable. Re-read until the structured result verifies, the
    // single budget is exhausted, or the transcript stops changing. Identity,
    // session, cwd, readiness and an explicit model are revalidated before every
    // read and once more before the result is accepted, so a replacement or drift
    // can never become review evidence.
    const expectedDigest = record.reviewedSha256 || record.artifactSha256;
    const deadline = now() + reconciliationTimeoutMs;
    let verifiedResult = null;
    let lastText = null;
    let unchangedReads = 0;

    const assertPeerAttribution = (state, phase) => {
      if (!isPlainObject(state)) {
        const error = new RoutingError('HERDR_PEER_NOT_READY', `The peer disappeared ${phase}.`, {
          paneId: peer.pane_id,
        });
        error.incomplete = true;
        throw error;
      }
      for (const [field, actual, expected] of [
        ['pane_id', state.pane_id, peer.pane_id],
        ['agent', state.agent, peer.agent],
      ]) {
        if (actual !== expected) {
          throw new RoutingError('HERDR_PEER_IDENTITY_MISMATCH', `The peer's ${field} changed ${phase}.`, {
            field, actual, expected,
          });
        }
      }
      const stateSession = peerSessionOf(state);
      if (!stateSession) {
        throw new RoutingError(
          'HERDR_PEER_SESSION_UNVERIFIABLE',
          `The peer no longer exposes a structured agent_session identity ${phase}.`,
          { paneId: peer.pane_id },
        );
      }
      if (!sameSession(selectedSession, stateSession)) {
        throw new RoutingError(
          'HERDR_PEER_SESSION_CHANGED',
          `The peer session changed ${phase}; the result cannot be attributed to the assignment.`,
          { field: 'agent_session', expected: selectedSession, actual: stateSession },
        );
      }
      if (!samePath(state.cwd, expectedRepository)) {
        throw new RoutingError('HERDR_PEER_IDENTITY_MISMATCH', `The peer's cwd changed ${phase}.`, {
          field: 'cwd', actual: state.cwd, expected: expectedRepository,
        });
      }
      if (state.agent_status === 'blocked') {
        throw new RoutingError('HERDR_BLOCKED', `The peer moved to a blocked dialog ${phase}.`, {
          paneId: peer.pane_id,
        });
      }
      if (state.interactive_ready === false) {
        const error = new RoutingError('HERDR_PEER_NOT_READY', `The peer is not interactive ${phase}.`, {
          paneId: peer.pane_id,
        });
        error.incomplete = true;
        throw error;
      }
      if (decision.requiresPeerModelVerification) {
        const actual = peerModelOf(state);
        if (decision.requested.model !== null && actual.model !== decision.requested.model) {
          throw new RoutingError('ROUTING_MODEL_MISMATCH', `The selected peer model changed ${phase}.`, {
            expected: decision.requested.model,
            actual: actual.model,
          });
        }
        if (decision.requested.variant !== null && actual.variant !== decision.requested.variant) {
          throw new RoutingError('ROUTING_VARIANT_MISMATCH', `The selected peer variant changed ${phase}.`, {
            expected: decision.requested.variant,
            actual: actual.variant,
          });
        }
      }
      return state;
    };

    // Revalidate the whole peer contract and settle one working state. Throws a
    // typed refusal on drift; returns only an idle/done peer.
    const settledPeer = (phase) => {
      outcome.reconciliation.getCalls += 1;
      let state = assertPeerAttribution(activeTransport.getAgent(peer.pane_id), phase);
      while (state.agent_status === 'working') {
        const remaining = deadline - now();
        if (remaining <= 0) break;
        const before = now();
        outcome.reconciliation.waitCalls += 1;
        activeTransport.wait(peer.pane_id, { timeout: Math.max(1, remaining) });
        outcome.reconciliation.getCalls += 1;
        state = assertPeerAttribution(activeTransport.getAgent(peer.pane_id), phase);
        // An injected clock that does not advance cannot spend the budget; do
        // not spin on a transport seam that returns immediately.
        if (now() === before) break;
      }
      if (!READY_STATES.has(state.agent_status)) {
        const error = new RoutingError('HERDR_PEER_NOT_READY', `The peer is not ready ${phase}.`, {
          paneId: peer.pane_id,
          status: state.agent_status,
        });
        error.incomplete = true;
        throw error;
      }
      return state;
    };

    for (;;) {
      settledPeer('before reading the answer');
      outcome.reconciliation.readCalls += 1;
      let text;
      if (resultSource === 'opencode-session-export') {
        const exported = activeTransport.readSession(selectedSession.value, { repositoryRoot: expectedRepository });
        const extracted = extractSessionResult(exported, {
          sessionId: selectedSession.value,
          repositoryRoot: expectedRepository,
          assignmentId: record.assignmentId,
          boundaryId: sessionBoundary,
          submittedPrompt: prompt,
          preSubmissionMessageIds: sessionPreSubmissionIds,
        });
        text = extracted.text;
        outcome.sessionExport = { ...outcome.sessionExport, ...extracted.session };
      } else {
        text = activeTransport.read(peer.pane_id, { lines: READ_LINES, source: 'recent-unwrapped' });
      }
      verifiedResult = verifyAssignmentResult(text, {
        assignmentId: record.assignmentId,
        artifactSha256: expectedDigest,
        mode: mandatory ? 'mandatory' : 'advisory',
        // The export already excludes user messages; passing the prompt echo
        // would falsely reject an assistant quote of the prompt as stale.
        ...(resultSource === 'pane' ? { promptEcho: prompt } : {}),
      });
      if (verifiedResult.ok) {
        // Never accept the answer before a final full-state revalidation. A cwd,
        // identity, model, readiness or session change invalidates the result.
        settledPeer('before accepting the result');
        break;
      }

      const remaining = deadline - now();
      if (!TRANSIENT_RESULT_CODES.has(verifiedResult.code) || remaining <= 0) break;
      unchangedReads = lastText !== null && text === lastText ? unchangedReads + 1 : 0;
      lastText = text;
      if (unchangedReads >= maxUnchangedReads) break;

      const pause = Math.min(readIntervalMs, deadline - now());
      if (pause > 0) sleep(pause);
    }
    outcome.reconciliation.elapsedMs = Math.max(0, reconciliationTimeoutMs - Math.max(0, deadline - now()));

    if (!verifiedResult.ok) {
      outcome.incomplete = true;
      if (promptStatus === 'timeout') {
        outcome.code = 'HERDR_TIMEOUT';
        outcome.message = 'The assignment timed out and no verified structured result could be reconciled.';
        outcome.details = { verification: verifiedResult.code };
        return outcome;
      }
      if (promptStatus === 'agent_prompt_stalled') {
        outcome.code = 'HERDR_PROMPT_STALLED';
        outcome.message = 'The submission stalled and no verified structured result could be reconciled.';
        outcome.details = { verification: verifiedResult.code };
        return outcome;
      }
      outcome.code = verifiedResult.code;
      outcome.message = verifiedResult.message;
      outcome.details = verifiedResult.details;
      return outcome;
    }

    outcome.ok = true;
    outcome.code = null;
    outcome.incomplete = false;
    outcome.advisory = !mandatory;
    outcome.decisionEligible = mandatory;
    outcome.authority = mandatory ? 'mandatory-specialist-review' : 'advisory-evidence-only';
    outcome.result = {
      assignmentId: verifiedResult.assignmentId,
      verdict: verifiedResult.verdict,
      reviewedSha256: verifiedResult.reviewedSha256,
      blockersOpen: verifiedResult.blockersOpen,
      findings: verifiedResult.findings,
      advisory: !mandatory,
      mandatory,
      authority: outcome.authority,
    };
    return outcome;
  } catch (error) {
    if (error instanceof RoutingError) {
      outcome.ok = false;
      outcome.code = error.code;
      outcome.message = error.message;
      outcome.details = error.details;
      if (error.code === 'HERDR_TIMEOUT' || error.code === 'HERDR_PROMPT_STALLED') outcome.incomplete = true;
      if (error.code === 'HERDR_PEER_NOT_READY' && outcome.promptCalls > 0) outcome.incomplete = true;
      // Any failure after the prompt was invoked with no terminal status is an
      // uncertain delivery, not a proven non-delivery. Never invite a resend.
      if (outcome.promptCalls > 0 && outcome.submitted === null) outcome.incomplete = true;
      // A session change or loss after submission makes the answer unattributable
      // even when Herdr confirmed delivery.
      if ((error.code === 'HERDR_PEER_SESSION_CHANGED' || error.code === 'HERDR_PEER_SESSION_UNVERIFIABLE')
        && outcome.promptCalls > 0) outcome.incomplete = true;
      if (outcome.promptCalls > 0 && typeof error.code === 'string' && error.code.startsWith('OPENCODE_SESSION_')) {
        outcome.incomplete = true;
      }
      return outcome;
    }
    throw error;
  }
}

module.exports = {
  DEFAULT_MAX_UNCHANGED_READS,
  DEFAULT_READ_INTERVAL_MS,
  DEFAULT_RECONCILIATION_MS,
  DEFAULT_TIMEOUT_MS,
  READ_LINES,
  createHerdrTransport,
  dispatchExternalAssignment,
  extractSessionResult,
  peerModelOf,
  peerSessionOf,
  sameRepositoryWorktree,
};
