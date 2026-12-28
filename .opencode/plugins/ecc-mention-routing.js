// ECC mention routing & non-prompt ecc_delegate interface for OpenCode v2.
//
// Provides:
// 1. Custom non-prompt tool `ecc_delegate` registered via ctx.tool.transform()
//    so OpenCode-main can delegate autonomously to any ECC configured role
//    using the canonical resolver, capability contracts, shared admission, and
//    privacy-safe audit logging.
// 2. Prompt hook `@role` mention routing for external roles through the exact
//    same shared delegateRole executor and admission boundary.
// 3. `task` / `subagent` native dispatch guard refusing external roles cleanly
//    while directing OpenCode-main to `ecc_delegate`.

import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_SCRIPTS_ROOT = resolve(PLUGIN_DIR, "../..");

function firstExisting(candidates) {
  return candidates.find((p) => {
    try {
      statSync(p);
      return true;
    } catch {
      return false;
    }
  });
}

function loadModule(relPath) {
  const full = firstExisting([
    resolve(PLUGIN_DIR, "..", relPath),
    resolve(REPO_SCRIPTS_ROOT, relPath),
  ]);
  if (!full) return null;
  try {
    return require(full);
  } catch (error) {
    console.error(`[ecc-mention-routing] failed to load ${full}: ${error?.message || error}`);
    return null;
  }
}

const resolver = loadModule("scripts/lib/agent-config/resolver.js");
const delegator = loadModule("scripts/agent-routing/delegate-role.js");
const admission = loadModule("scripts/agent-routing/external-admission.js");

function resolveOpenCodeConfigDir(env = process.env) {
  if (env?.OPENCODE_CONFIG_DIR && env.OPENCODE_CONFIG_DIR.trim()) {
    return resolve(env.OPENCODE_CONFIG_DIR.trim());
  }
  const xdg = env?.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.trim()
    ? resolve(env.XDG_CONFIG_HOME.trim())
    : join(homedir(), ".config");
  return join(xdg, "opencode");
}

const ECC_WORKFLOW_COMMANDS = [
  "direct",
  "plan",
  "plan-prd",
  "tdd",
  "code-review-quick",
  "verify",
  "design-build",
  "design-contract",
  "ui-ux-gate",
  "e2e",
  "refactor-clean",
  "update-docs",
  "deep-research",
  "performance-audit",
  "typography",
  "security-audit", // manual-only: ONLY on explicit user request (UD-IT-26)
];

const ECC_WORKFLOW_INPUT_SCHEMA = {
  type: "object",
  properties: {
    command: {
      type: "string",
      enum: ECC_WORKFLOW_COMMANDS,
      description:
        "Workflow command to load into the active turn. Choose 'direct' only for trivial single-file edits (typo, config, copy). " +
        "For features, bugfixes, refactors, UI, or verification, pick the matching workflow command.",
    },
    reason: {
      type: "string",
      description: "One-line reason why this workflow matches the user request.",
    },
  },
  required: ["command", "reason"],
  additionalProperties: false,
};

const ECC_WORKFLOW_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    command: { type: "string" },
    reason: { type: "string" },
    loadedFrom: { type: ["string", "null"] },
    instructions: { type: ["string", "null"] },
    code: { type: ["string", "null"] },
    message: { type: ["string", "null"] },
  },
};

const ECC_DELEGATE_INPUT_SCHEMA = {
  type: "object",
  properties: {
    role: {
      type: "string",
      description: "ECC role name from config (for example: explore, planner, code-reviewer, tdd-guide, docs-lookup, doc-updater).",
    },
    task: {
      type: "string",
      description: "Clear bounded task instruction for the role.",
    },
    acceptance: {
      type: "array",
      items: { type: "string" },
      description: "Optional acceptance criteria the delegated output will be checked against.",
    },
    context: {
      type: "string",
      description: "Optional bounded context or verified handoff summary.",
    },
    sessionId: {
      type: "string",
      description: "Optional exact session ID to resume when continuation is intended.",
    },
  },
  required: ["role", "task"],
  additionalProperties: true,
};

const ECC_DELEGATE_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    dispatchId: { type: "string" },
    role: { type: ["string", "null"] },
    requestedRuntime: { type: ["string", "null"] },
    effectiveRuntime: { type: ["string", "null"] },
    requestedModel: { type: ["string", "null"] },
    observedModel: { type: ["string", "null"] },
    requestedVariant: { type: ["string", "null"] },
    observedVariant: { type: ["string", "null"] },
    dispatched: { type: "boolean" },
    transportOk: { type: "boolean" },
    ok: { type: "boolean" },
    taskStatus: { type: "string" },
    sessionId: { type: ["string", "null"] },
    sessionVerified: { type: "boolean" },
    code: { type: ["string", "null"] },
    message: { type: ["string", "null"] },
    retryable: { type: "boolean" },
    text: { type: ["string", "null"] },
    limitations: { type: "array", items: { type: "string" } },
  },
};

function logMentionRecord(record, env = process.env) {
  try {
    const logPath = env.ECC_MENTION_LOG || join(homedir(), ".config", "ecc-opl", "mention-routing.log");
    mkdirSync(dirname(logPath), { recursive: true });
    appendFileSync(logPath, `${JSON.stringify({ at: new Date().toISOString(), ...record })}\n`);
  } catch {
    // Logging must never break routing.
  }
}

function canonicalRepo(projectRoot) {
  if (admission && typeof admission.resolveCanonicalRepository === "function") {
    return admission.resolveCanonicalRepository(projectRoot);
  }
  return resolve(projectRoot || process.cwd());
}

function loadRoles(projectRoot, { env = process.env, homeDir = homedir() } = {}) {
  if (!resolver || typeof resolver.loadAgentConfig !== "function") return null;
  try {
    const loaded = resolver.loadAgentConfig({
      homeDir,
      projectRoot: canonicalRepo(projectRoot),
      env,
    });
    const roles = loaded?.config?.roles;
    if (!roles || typeof roles !== "object" || Object.keys(roles).length === 0) {
      logMentionRecord({ event: "config_error", message: "roles table is empty or missing", warnings: loaded?.warnings ?? null }, env);
      return null;
    }
    return roles;
  } catch (error) {
    logMentionRecord({ event: "config_error", message: error?.message || String(error) }, env);
    return null;
  }
}

function resolveRole(role, knownRoles, projectRoot, { env = process.env, homeDir = homedir() } = {}) {
  if (!resolver || typeof resolver.resolveAgentConfig !== "function") return null;
  try {
    return resolver.resolveAgentConfig({
      role,
      currentRuntime: "opencode",
      knownRoles,
      homeDir,
      projectRoot: canonicalRepo(projectRoot),
      env,
    });
  } catch (error) {
    logMentionRecord({ event: "resolve_error", role, message: error?.message || String(error) }, env);
    return null;
  }
}

function stripNonAssignmentMentions(rawText) {
  let cleaned = String(rawText || "");
  // 1. Remove fenced code blocks (``` or ~~~)
  cleaned = cleaned.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, " ");
  // 2. Remove inline code spans (`...`)
  cleaned = cleaned.replace(/`[^`\n]*`/g, " ");
  // 3. Remove markdown blockquote lines (> ...)
  cleaned = cleaned.replace(/^[ \t]*>.*$/gm, " ");
  // 4. Remove quoted literal strings containing @role ("..." or '...')
  cleaned = cleaned.replace(/"[^"\n]*@[a-z][a-z0-9-]*[^"\n]*"|'[^'\n]*@[a-z][a-z0-9-]*[^'\n]*'/g, " ");
  // 5. Remove explicit negation / example / meta-syntax mentions (e.g. "do not run @explore", "contoh: @explore", "explain @explore syntax")
  cleaned = cleaned.replace(
    /\b(?:do\s+not|don't|never|avoid|skip|without|jangan|tidak\s+perlu|bukan|example|contoh|literal|e\.g\.|for\s+example|such\s+as|explain|jelaskan|mention(?:ed|ing)?|about)\s+(?:use|call|run|dispatch|execute|jalankan|panggil|kirim|pakai|the|syntax|for)?\s*:?\s*@[a-z][a-z0-9-]*\b/gi,
    " ",
  );
  return cleaned;
}

export function mentionedRoles(prompt, roles) {
  const found = new Set();
  if (Array.isArray(prompt?.agents)) {
    for (const agent of prompt.agents) {
      const name = typeof agent?.name === "string" ? agent.name.trim() : "";
      if (name && Object.prototype.hasOwnProperty.call(roles, name)) found.add(name);
    }
  }
  const text = stripNonAssignmentMentions(typeof prompt?.text === "string" ? prompt.text : "");
  const mention = /(^|[^A-Za-z0-9_./-])@([a-z][a-z0-9-]*)\b/g;
  let match;
  while ((match = mention.exec(text))) {
    const name = match[2];
    if (Object.prototype.hasOwnProperty.call(roles, name)) found.add(name);
  }
  return [...found];
}

function stripMention(text, role) {
  const escaped = role.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[^A-Za-z0-9_./-])@${escaped}\\b`, "g");
  return text.replace(re, `$1${role}`);
}

function formatExternalResult(role, result) {
  const runtime = result.effectiveRuntime || result.requestedRuntime || "external";
  const meta = [
    `runtime=${runtime}`,
    result.requestedModel ? `requestedModel=${result.requestedModel}` : null,
    result.observedModel ? `observedModel=${result.observedModel}` : null,
    result.requestedVariant ? `requestedVariant=${result.requestedVariant}` : null,
    result.observedVariant ? `observedVariant=${result.observedVariant}` : null,
    result.sessionId ? `session=${result.sessionId}` : null,
    `taskStatus=${result.taskStatus || (result.ok ? "RESULT_AVAILABLE" : "FAILED")}`,
  ].filter(Boolean).join(" ");
  if (!result.ok) {
    return [
      `[ECC mention routing] @${role} was routed to ${runtime} but failed (${meta}).`,
      `Error (${result.code || "FAILED"}): ${result.message || "external runtime failed"}`,
      `Do not dispatch @${role} as a native OpenCode subagent.`,
    ].join("\n");
  }
  return [
    `[ECC mention routing] @${role} was executed via ${runtime} (${meta}).`,
    "Result:",
    result.text || "(external runtime returned no text)",
  ].join("\n");
}

async function listLiveNativeOccupants(ctx, parentSessionId) {
  if (typeof ctx?.session?.list !== "function") return [];
  try {
    const listed = await ctx.session.list({});
    const rows = Array.isArray(listed) ? listed : listed?.data;
    if (!Array.isArray(rows)) return [];
    const active = [];
    for (const row of rows) {
      if (!row || row.outcome) continue;
      if (!parentSessionId || row.parentID === parentSessionId) {
        if (row.parentID) {
          active.push({ sessionId: row.id, allocationId: `child:${row.id}`, parentSessionId: row.parentID });
        }
      }
    }
    return active;
  } catch {
    throw new Error("Failed to read active native OpenCode child sessions.");
  }
}

export function createRoutingHandlers(ctx, deps = {}) {
  const projectRoot =
    deps.projectRoot ||
    (ctx && ctx.location && ctx.location.directory) ||
    (ctx && ctx.worktree) ||
    process.cwd();
  const env = deps.env || process.env;
  const homeDir = deps.homeDir || homedir();
  const execDelegate = deps.delegateRole || (delegator && delegator.delegateRole);
  const execDelegateAsync = deps.delegateRoleAsync || (delegator && delegator.delegateRoleAsync);
  const invokeDelegate = async (input, callDeps) => {
    if (typeof deps.delegateRole === "function") {
      return Promise.resolve(deps.delegateRole(input, callDeps));
    }
    if (typeof execDelegateAsync === "function") {
      return execDelegateAsync(input, callDeps);
    }
    return Promise.resolve(execDelegate(input, callDeps));
  };
  const completedCalls = new Map();

  const shadow = (entry) => {
    try {
      const file = join(canonicalRepo(projectRoot), ".opencode", "workflows", "routing-shadow.jsonl");
      mkdirSync(dirname(file), { recursive: true });
      try {
        if (statSync(file).size >= 256 * 1024) renameSync(file, `${file}.1`);
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
      appendFileSync(file, `${JSON.stringify({ schemaVersion: 1, sourceLabel: "AUDIT_DERIVED", at: new Date().toISOString(), ...entry })}\n`);
    } catch {
      // Observation may never change execution.
    }
  };

  async function onPrompt(event) {
    const prompt = event?.prompt;
    if (!prompt || typeof prompt !== "object") return;
    const roles = loadRoles(projectRoot, { env, homeDir });
    if (!roles) return;
    const names = Object.keys(roles);
    const mentioned = mentionedRoles(prompt, roles);
    if (mentioned.length === 0) return;

    const external = [];
    for (const role of mentioned) {
      const resolution = resolveRole(role, names, projectRoot, { env, homeDir });
      if (!resolution) continue;
      if (resolution.runtime === "opencode") continue;
      external.push({ role, resolution });
    }
    if (external.length === 0) return;

    const nativeOccupants = await listLiveNativeOccupants(ctx, event.sessionID || null).catch(() => null);
    let text = typeof prompt.text === "string" ? prompt.text : "";
    const results = [];
    for (const { role, resolution } of external) {
      const taskText = stripMention(text, role).trim() || text.trim();
      let result;
      if (typeof execDelegate !== "function" && typeof execDelegateAsync !== "function") {
        result = { ok: false, requestedRuntime: resolution.runtime, code: "DELEGATE_UNAVAILABLE", message: "Shared ECC delegate executor is unavailable." };
      } else if (nativeOccupants === null) {
        result = { ok: false, requestedRuntime: resolution.runtime, code: "ROUTING_ADMISSION_STATE_UNAVAILABLE", message: "Could not verify native OpenCode child occupancy." };
      } else {
        result = await invokeDelegate(
          {
            role,
            task: taskText,
            repository: projectRoot,
            parentSessionId: event.sessionID || null,
            trigger: "explicit_mention",
          },
          {
            mainRuntime: "opencode",
            env,
            homeDir,
            stateDir: deps.stateDir,
            logPath: deps.logPath,
            run: deps.run,
            opencodeRun: deps.opencodeRun,
            codebuddyRun: deps.codebuddyRun,
            agyRun: deps.agyRun,
            herdrRun: deps.herdrRun,
            collectOccupants: () => ({ managed: [], herdr: [], native: nativeOccupants }),
          },
        );
      }
      logMentionRecord({
        event: `${resolution.runtime}_run`,
        sessionID: event.sessionID || null,
        role,
        model: resolution.model ?? null,
        variant: resolution.variant ?? null,
        ok: result.ok === true,
        code: result.code || null,
        observedModel: result.observedModel ?? null,
        sessionId: result.sessionId ?? null,
      }, env);
      results.push({ role, resolution, result });
      text = stripMention(text, role);
    }

    if (Array.isArray(prompt.agents)) {
      prompt.agents = prompt.agents.filter((agent) => !external.some(({ role }) => agent?.name === role));
    }
    const blocks = results.map(({ role, result }) => formatExternalResult(role, result));
    prompt.text = `${text.trim()}\n\n${blocks.join("\n\n")}`.trim();
    logMentionRecord({
      event: "prompt_routed",
      sessionID: event.sessionID || null,
      mentions: external.map(({ role, resolution }) => ({
        role,
        runtime: resolution.runtime,
        model: resolution.model,
        variant: resolution.variant ?? null,
      })),
      ok: results.every(({ result }) => result.ok === true),
    }, env);
  }

  async function onToolExecuteBefore(event) {
    const tool = String(event?.tool || "").toLowerCase();
    if (tool !== "task" && tool !== "subagent") return;
    const input = event?.input || {};
    const role = String(input.agent ?? input.subagent_type ?? input.category ?? "").trim();
    const sessionID = event?.sessionID || null;
    if (!role) return;

    const roles = loadRoles(projectRoot, { env, homeDir });
    if (!roles) {
      shadow({ kind: "routing", predicate: "config-unreadable", decision: "deny", enforced: true, would_deny: true, role, tool, session_id: sessionID });
      throw new Error(
        `[ecc-mention-routing] Native ${tool} dispatch of "${role}" refused: the ECC role configuration could not be read. ` +
        "No silent native fallback is allowed; fix the configuration and retry.",
      );
    }
    if (!Object.prototype.hasOwnProperty.call(roles, role)) {
      shadow({ kind: "routing", predicate: "unknown-role", decision: "allow", enforced: false, would_deny: false, role, tool, session_id: sessionID });
      return;
    }
    const resolution = resolveRole(role, Object.keys(roles), projectRoot, { env, homeDir });
    if (!resolution) {
      shadow({ kind: "routing", predicate: "resolve-error", decision: "deny", enforced: true, would_deny: true, role, tool, session_id: sessionID });
      throw new Error(
        `[ecc-mention-routing] Native ${tool} dispatch of "${role}" refused: the ECC role resolution failed. ` +
        "No silent native fallback is allowed.",
      );
    }
    const runtime = typeof resolution.runtime === "string" ? resolution.runtime : "";
    const deviation = runtime !== "opencode";
    shadow({
      kind: "routing",
      predicate: "runtime-mismatch",
      decision: deviation ? "deny" : "allow",
      enforced: deviation,
      would_deny: deviation,
      role,
      tool,
      session_id: sessionID,
      configured_runtime: runtime || null,
      configured_model: resolution.model ?? null,
      configured_variant: resolution.variant ?? null,
    });
    if (!deviation) return;
    throw new Error(
      `Role "${role}" uses ${runtime}.\n` +
      `Native OpenCode dispatch is refused.\n` +
      `Use ecc_delegate with role="${role}".\n` +
      `Do not substitute a different runtime.`,
    );
  }

  async function executeEccDelegate(args = {}, toolCtx = {}) {
    const sid = toolCtx?.sessionID || null;
    if (sid && typeof ctx?.session?.get === "function") {
      const info = await ctx.session.get({ sessionID: sid });
      const parentID = info?.parentID || info?.parent_id || null;
      if (parentID) {
        const denied = {
          dispatchId: null,
          role: typeof args.role === "string" ? args.role : null,
          requestedRuntime: null,
          effectiveRuntime: null,
          requestedModel: null,
          observedModel: null,
          requestedVariant: null,
          observedVariant: null,
          dispatched: false,
          transportOk: false,
          ok: false,
          taskStatus: "FAILED",
          sessionId: null,
          sessionVerified: false,
          code: "RECURSION_DENIED",
          message: `Child session "${sid}" (parent=${parentID}) cannot call ecc_delegate recursively.`,
          retryable: false,
          text: null,
          limitations: [],
        };
        return {
          output: denied,
          content: JSON.stringify(denied),
          title: `ecc_delegate:denied`,
        };
      }
    }

    const callId = toolCtx?.callID || toolCtx?.id || null;
    if (callId && completedCalls.has(callId)) {
      const cached = completedCalls.get(callId);
      return {
        output: cached,
        content: JSON.stringify(cached),
        title: cached.ok
          ? `ecc_delegate:${cached.role || "cached"} [${cached.effectiveRuntime || "ok"}]`
          : `ecc_delegate:${cached.role || "cached"} [${cached.taskStatus || "FAILED"}:${cached.code || "ERROR"}]`,
      };
    }

    let result;
    if (typeof execDelegate !== "function" && typeof execDelegateAsync !== "function") {
      result = {
        dispatchId: null,
        role: typeof args.role === "string" ? args.role : null,
        requestedRuntime: null,
        effectiveRuntime: null,
        requestedModel: null,
        observedModel: null,
        requestedVariant: null,
        observedVariant: null,
        dispatched: false,
        transportOk: false,
        ok: false,
        taskStatus: "FAILED",
        sessionId: null,
        sessionVerified: false,
        code: "DELEGATE_UNAVAILABLE",
        message: "Shared ECC delegate executor module is unavailable.",
        retryable: false,
        text: null,
        limitations: [],
      };
    } else {
      let nativeOccupants = [];
      let occupancyError = null;
      try {
        nativeOccupants = await listLiveNativeOccupants(ctx, sid);
      } catch (error) {
        occupancyError = error?.message || String(error);
      }
      if (occupancyError) {
        result = {
          dispatchId: null,
          role: typeof args.role === "string" ? args.role : null,
          requestedRuntime: null,
          effectiveRuntime: null,
          requestedModel: null,
          observedModel: null,
          requestedVariant: null,
          observedVariant: null,
          dispatched: false,
          transportOk: false,
          ok: false,
          taskStatus: "BLOCKED",
          sessionId: null,
          sessionVerified: false,
          code: "ROUTING_ADMISSION_STATE_UNAVAILABLE",
          message: occupancyError,
          retryable: false,
          text: null,
          limitations: [],
        };
      } else {
        const trigger = deps.trigger || "autonomous";
        result = await invokeDelegate(
          {
            ...args,
            repository: projectRoot,
            parentSessionId: sid,
            idempotencyKey: callId ? `opencode:${sid || "root"}:${callId}` : undefined,
            trigger,
            signal: toolCtx?.signal,
          },
          {
            mainRuntime: "opencode",
            env,
            homeDir,
            stateDir: deps.stateDir,
            logPath: deps.logPath,
            run: deps.run,
            opencodeRun: deps.opencodeRun,
            codebuddyRun: deps.codebuddyRun,
            agyRun: deps.agyRun,
            herdrRun: deps.herdrRun,
            timeoutMs: deps.timeoutMs,
            killGraceMs: deps.killGraceMs,
            collectOccupants: () => ({ managed: [], herdr: [], native: nativeOccupants }),
          },
        );
      }
    }

    if (callId) completedCalls.set(callId, result);
    const outPayload = {
      dispatchId: result.dispatchId || "",
      role: result.role ?? null,
      requestedRuntime: result.requestedRuntime ?? null,
      effectiveRuntime: result.effectiveRuntime ?? null,
      requestedModel: result.requestedModel ?? null,
      observedModel: result.observedModel ?? null,
      requestedVariant: result.requestedVariant ?? null,
      observedVariant: result.observedVariant ?? null,
      dispatched: result.dispatched === true,
      transportOk: result.transportOk === true,
      ok: result.ok === true,
      taskStatus: result.taskStatus || (result.ok ? "RESULT_AVAILABLE" : "FAILED"),
      sessionId: result.sessionId ?? null,
      sessionVerified: result.sessionVerified === true,
      code: result.code ?? null,
      message: result.message ?? null,
      retryable: result.retryable === true,
      text: result.text ?? null,
      limitations: Array.isArray(result.limitations) ? result.limitations : [],
      ...(result.taskStatus === "NATIVE_ROUTE_SELECTED" && result.dispatched !== true
        ? {
            actionRequired: `No external delegation ran. Role "${result.role}" is native to OpenCode — invoke native subagent(agent="${result.role}") directly.`,
          }
        : {}),
    };
    return {
      output: outPayload,
      content: JSON.stringify(outPayload),
      title: outPayload.ok
        ? `ecc_delegate:${outPayload.role || "role"} [${outPayload.effectiveRuntime || "ok"}]`
        : `ecc_delegate:${outPayload.role || "role"} [${outPayload.taskStatus}:${outPayload.code || "ERROR"}]`,
    };
  }

  async function executeEccWorkflow(args = {}, toolCtx = {}) {
    const sid = toolCtx?.sessionID || toolCtx?.sessionId || toolCtx?.session?.id || null;
    if (sid && typeof ctx?.session?.get === "function") {
      const info = await ctx.session.get({ sessionID: sid });
      const parentID = info?.parentID || info?.parent_id || null;
      if (parentID) {
        const denied = {
          ok: false,
          command: typeof args.command === "string" ? args.command : "",
          reason: typeof args.reason === "string" ? args.reason : "",
          loadedFrom: null,
          instructions: null,
          code: "RECURSION_DENIED",
          message: `Child session "${sid}" (parent=${parentID}) cannot call ecc_workflow recursively.`,
        };
        return { output: denied, content: JSON.stringify(denied), title: "ecc_workflow:denied" };
      }
    }

    const command = typeof args.command === "string" ? args.command.trim() : "";
    const reason = typeof args.reason === "string" ? args.reason.trim() : "";
    if (!ECC_WORKFLOW_COMMANDS.includes(command)) {
      const bad = {
        ok: false,
        command,
        reason,
        loadedFrom: null,
        instructions: null,
        code: "INVALID_WORKFLOW_COMMAND",
        message: `Unknown command "${command}". Choose one of: ${ECC_WORKFLOW_COMMANDS.join(", ")}.`,
      };
      return { output: bad, content: JSON.stringify(bad), title: "ecc_workflow:invalid" };
    }

    if (sid) {
      globalThis.__eccWorkflowLoadedSessions = globalThis.__eccWorkflowLoadedSessions || new Set();
      globalThis.__eccWorkflowLoadedSessions.add(sid);
    }

    if (command === "direct") {
      const out = {
        ok: true,
        command: "direct",
        reason,
        loadedFrom: null,
        instructions: "Proceed directly with the smallest complete edit and proportional verification. If scope expands past 1 file or touches auth/DB/API/business logic, call ecc_workflow again and delegate code-reviewer before finishing.",
        code: null,
        message: "Direct route selected.",
      };
      return { output: out, content: JSON.stringify(out), title: "ecc_workflow:direct" };
    }

    const candidates = [
      resolve(projectRoot, ".opencode", "commands", `${command}.md`),
      resolve(PLUGIN_DIR, "..", "commands", `${command}.md`),
      resolve(REPO_SCRIPTS_ROOT, ".opencode", "commands", `${command}.md`),
      join(resolveOpenCodeConfigDir(env), "commands", `${command}.md`),
    ];
    const cmdPath = firstExisting(candidates);
    if (!cmdPath) {
      const missing = {
        ok: false,
        command,
        reason,
        loadedFrom: null,
        instructions: null,
        code: "WORKFLOW_FILE_NOT_FOUND",
        message: `Workflow file for "${command}" was not found in project or global commands.`,
      };
      return { output: missing, content: JSON.stringify(missing), title: `ecc_workflow:${command}` };
    }

    const content = readFileSync(cmdPath, "utf8");
    const out = {
      ok: true,
      command,
      reason,
      loadedFrom: cmdPath,
      instructions: content,
      code: null,
      message: `Loaded workflow contract "/${command}" (${content.length} chars). Follow its steps in this turn.`,
    };
    return {
      output: out,
      content: `${out.message}\n\n${content}`,
      title: `ecc_workflow:${command}`,
    };
  }

  return {
    onPrompt,
    onToolExecuteBefore,
    executeEccDelegate,
    executeEccWorkflow,
  };
}

export default {
  id: "ecc-mention-routing",
  async setup(ctx) {
    const handlers = createRoutingHandlers(ctx);

    if (ctx?.tool?.transform) {
      await ctx.tool.transform((registry) => {
        registry.add({
          name: "ecc_delegate",
          description:
            "Delegate a bounded, separable material task to an EXTERNAL ECC specialist role only " +
            "(explore, planner, plan-reviewer, code-reviewer, architect, security-reviewer, database-reviewer, " +
            "docs-lookup). Do NOT use for native OpenCode roles " +
            "(tdd-guide, e2e-runner, doc-updater, code-simplifier, general) — invoke the native subagent tool directly for those. " +
            "Provide bounded task, acceptance criteria, and context; do not pass runtime/model/variant overrides, " +
            "never bypass external-runtime refusals with native subagent/task, and verify returned output against acceptance.",
          options: { codemode: false },
          input: ECC_DELEGATE_INPUT_SCHEMA,
          output: ECC_DELEGATE_OUTPUT_SCHEMA,
          execute: handlers.executeEccDelegate,
        });
        registry.add({
          name: "ecc_workflow",
          description:
            "Select and load an ECC workflow command contract directly into the active turn's tool output before editing files. " +
            "Choose 'direct' only for trivial single-file edits (typo/config/copy); for features, bugfixes, refactors, UI, or " +
            "multi-file changes, pass the matching command (plan, tdd, refactor-clean, design-build, design-contract, ui-ux-gate, e2e, verify, code-review-quick, update-docs).",
          options: { codemode: false },
          input: ECC_WORKFLOW_INPUT_SCHEMA,
          output: ECC_WORKFLOW_OUTPUT_SCHEMA,
          execute: handlers.executeEccWorkflow,
        });
      });
    }

    if (ctx?.session?.hook) {
      ctx.session.hook("prompt", handlers.onPrompt);
    }

    if (ctx?.tool?.hook) {
      ctx.tool.hook("execute.before", handlers.onToolExecuteBefore);
    }
  },
};
