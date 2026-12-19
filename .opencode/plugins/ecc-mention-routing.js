// ECC mention routing for OpenCode v2.
//
// OpenCode's @role mention only suggests a native subagent to the model. ECC
// roles configured for an external runtime (codebuddy-cli, antigravity-cli)
// must not run as native OpenCode subagents. This plugin intercepts prompts
// before they reach the model, runs the configured external runtime inline for
// those roles, injects the result into the prompt, and refuses any remaining
// native task/subagent dispatch for external roles. OpenCode-native roles are
// left untouched.
import { existsSync, appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));
const OPENCODE_DIR = resolve(PLUGIN_DIR, "..");
const resolverPath = resolve(OPENCODE_DIR, "scripts/lib/agent-config/resolver.js");
const codebuddyPath = resolve(OPENCODE_DIR, "scripts/agent-routing/codebuddy.js");
const freepiPath = resolve(OPENCODE_DIR, "scripts/agent-routing/freepi-cli.js");
const admissionPath = resolve(OPENCODE_DIR, "scripts/agent-routing/external-admission.js");

function loadModule(path) {
  try {
    return require(path);
  } catch (error) {
    console.error(`[ecc-mention-routing] failed to load ${path}: ${error?.message || error}`);
    return null;
  }
}
const resolver = loadModule(resolverPath);
const codebuddy = loadModule(codebuddyPath);
const freepi = loadModule(freepiPath);
const admission = loadModule(admissionPath);
const crypto = require("node:crypto");

function logRecord(record) {
  try {
    const logPath = process.env.ECC_MENTION_LOG || join(homedir(), ".config", "ecc-opl", "mention-routing.log");
    mkdirSync(dirname(logPath), { recursive: true });
    appendFileSync(logPath, `${JSON.stringify({ at: new Date().toISOString(), ...record })}\n`);
  } catch {
    // Logging must never break routing.
  }
}

function loadRoles(projectRoot) {
  if (!resolver || typeof resolver.loadAgentConfig !== "function") return null;
  try {
    const loaded = resolver.loadAgentConfig({
      homeDir: homedir(),
      projectRoot,
      env: process.env,
    });
    const roles = loaded?.config?.roles;
    // An empty roles table means the unified config is missing or unreadable
    // (resolver returns `{ roles: {} }` with a "no unified configuration"
    // warning). Treating that as "role unknown, allow" would be a silent native
    // fallback for every configured external role.
    if (!roles || typeof roles !== "object" || Object.keys(roles).length === 0) {
      logRecord({ event: "config_error", message: "roles table is empty or missing", warnings: loaded?.warnings ?? null });
      return null;
    }
    return roles;
  } catch (error) {
    logRecord({ event: "config_error", message: error?.message || String(error) });
    return null;
  }
}

function resolveRole(role, knownRoles, projectRoot) {
  if (!resolver || typeof resolver.resolveAgentConfig !== "function") return null;
  try {
    return resolver.resolveAgentConfig({
      role,
      currentRuntime: "opencode",
      knownRoles,
      homeDir: homedir(),
      projectRoot,
      env: process.env,
    });
  } catch (error) {
    logRecord({ event: "resolve_error", role, message: error?.message || String(error) });
    return null;
  }
}

function mentionedRoles(prompt, roles) {
  const found = new Set();
  if (Array.isArray(prompt?.agents)) {
    for (const agent of prompt.agents) {
      const name = typeof agent?.name === "string" ? agent.name.trim() : "";
      if (name && Object.prototype.hasOwnProperty.call(roles, name)) found.add(name);
    }
  }
  const text = typeof prompt?.text === "string" ? prompt.text : "";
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

function runCodeBuddyRole({ role, resolution, task, cwd, sessionID }) {
  if (!codebuddy || typeof codebuddy.runCodeBuddy !== "function") {
    return { ok: false, runtime: "codebuddy-cli", message: "CodeBuddy adapter module is unavailable." };
  }
  const run = codebuddy.runCodeBuddy({
    prompt: task,
    model: resolution.model,
    modelAllowlist: [resolution.model],
    agent: role,
    variant: resolution.variant ?? undefined,
    permissionMode: "plan",
    tools: ["Read"],
    maxTurns: 4,
    cwd,
    timeoutMs: 180_000,
  });
  logRecord({
    event: "codebuddy_run",
    sessionID,
    role,
    model: resolution.model,
    variant: resolution.variant ?? null,
    ok: run.ok === true,
    code: run.code || null,
    message: run.message || null,
    observedModel: run.observedModel || null,
    sessionId: run.sessionId || null,
    requested: run.requested || null,
  });
  if (!run.ok) {
    return {
      ok: false,
      runtime: "codebuddy-cli",
      message: `${run.code || "CODEBUDDY_FAILED"}: ${run.message || "CodeBuddy request failed."}`,
    };
  }
  return {
    ok: true,
    runtime: "codebuddy-cli",
    model: resolution.model,
    variant: resolution.variant ?? null,
    text: typeof run.text === "string" ? run.text.trim() : "",
    sessionId: run.sessionId || null,
    observedModel: run.observedModel || null,
  };
}

function runFreePiRole({ role, resolution, task, cwd, sessionID }) {
  if (!freepi || typeof freepi.runFreePi !== "function") {
    return { ok: false, runtime: "freepi-cli", message: "freepi-cli adapter module is unavailable." };
  }
  if (!admission || typeof admission.acquireAdmission !== "function") {
    return { ok: false, runtime: "freepi-cli", message: "External admission store is unavailable; refusing to run without the concurrency cap." };
  }
  const stateBase = process.env.XDG_STATE_HOME && process.env.XDG_STATE_HOME.startsWith("/")
    ? process.env.XDG_STATE_HOME
    : join(homedir(), ".local", "state");
  const stateDir = join(stateBase, "ecc-agent-routing", crypto.createHash("sha256").update(cwd).digest("hex"));
  const runId = `mention-freepi-${role}-${process.pid}-${Date.now()}`;
  const admitted = admission.acquireAdmission({
    stateDir,
    runId,
    executionId: runId,
    transport: "freepi-cli",
    collectOccupants: () => ({ managed: [], herdr: [] }),
  });
  if (!admitted.ok) {
    logRecord({ event: "freepi_run", sessionID, role, ok: false, code: admitted.code || "ROUTING_CONCURRENCY_LIMIT", message: admitted.message || null });
    return {
      ok: false,
      runtime: "freepi-cli",
      message: `${admitted.code || "ROUTING_CONCURRENCY_LIMIT"}: ${admitted.message || "external dispatch limit reached"}`,
    };
  }
  let run;
  try {
    run = freepi.runFreePi({
      role,
      task: task,
      model: resolution.model,
      variant: resolution.variant,
      cwd,
      timeoutMs: 240_000,
    });
  } finally {
    admission.releaseAdmission({ stateDir, reservation: admitted.reservation, disposition: "settled" });
  }
  logRecord({
    event: "freepi_run",
    sessionID,
    role,
    model: resolution.model,
    variant: resolution.variant ?? null,
    ok: run.ok === true,
    code: run.code || null,
    message: run.message || null,
    observedThinking: run.observedThinking || null,
    sessionId: run.sessionId || null,
  });
  if (!run.ok) {
    return {
      ok: false,
      runtime: "freepi-cli",
      message: `${run.code || "FREEPI_FAILED"}: ${run.message || "freepi-cli request failed."}`,
    };
  }
  return {
    ok: true,
    runtime: "freepi-cli",
    model: resolution.model,
    variant: resolution.variant,
    text: run.text,
    sessionId: run.sessionId || null,
    observedThinking: run.observedThinking || null,
  };
}
function runAgyRole({ role, resolution, task, cwd, sessionID }) {
  const agy = process.env.AGY_PATH || join(homedir(), ".local", "bin", "agy");
  if (!existsSync(agy)) {
    return { ok: false, runtime: "antigravity-cli", message: `AGY executable not found at ${agy}.` };
  }
  const args = [
    "--model", resolution.model,
    "--mode", "plan",
    "--sandbox",
    "--output-format", "json",
    `--print=${task}`,
  ];
  if (resolution.variant) args.push("--effort", resolution.variant);
  const proc = spawnSync(agy, args, {
    cwd,
    env: process.env,
    encoding: "utf8",
    timeout: 180_000,
    maxBuffer: 16 * 1024 * 1024,
    shell: false,
  });
  const stdout = proc.stdout || "";
  const stderr = proc.stderr || "";
  let parsed = null;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    parsed = null;
  }
  const ok = !proc.error && proc.status === 0 && parsed && parsed.status === "SUCCESS";
  logRecord({
    event: "agy_run",
    sessionID,
    role,
    model: resolution.model,
    variant: resolution.variant ?? null,
    ok,
    exitCode: proc.status ?? null,
    error: proc.error ? String(proc.error.message || proc.error) : null,
    conversationId: parsed?.conversation_id || null,
    status: parsed?.status || null,
    responseHead: typeof parsed?.response === "string" ? parsed.response.slice(0, 200) : null,
    stderrHead: stderr.slice(0, 200),
  });
  if (!ok) {
    const detail = parsed?.error || stderr.trim() || (proc.error ? String(proc.error.message || proc.error) : `exit ${proc.status}`);
    return { ok: false, runtime: "antigravity-cli", message: `AGY request failed: ${detail}` };
  }
  return {
    ok: true,
    runtime: "antigravity-cli",
    model: resolution.model,
    variant: resolution.variant ?? null,
    text: typeof parsed.response === "string" ? parsed.response.trim() : "",
    conversationId: parsed.conversation_id || null,
  };
}

function formatExternalResult(role, resolution, result) {
  const meta = [
    `runtime=${result.runtime || resolution.runtime}`,
    `model=${resolution.model}`,
    resolution.variant ? `variant=${resolution.variant}` : null,
    result.sessionId ? `session=${result.sessionId}` : null,
    result.conversationId ? `conversation=${result.conversationId}` : null,
    result.observedThinking ? `thinking=${result.observedThinking}` : null,
  ].filter(Boolean).join(" ");
  if (!result.ok) {
    return [
      `[ECC mention routing] @${role} was routed to ${resolution.runtime} but failed (${meta}).`,
      `Error: ${result.message || "external runtime failed"}`,
      `Do not dispatch @${role} as a native OpenCode subagent.`,
    ].join("\n");
  }
  return [
    `[ECC mention routing] @${role} was executed via ${resolution.runtime} (${meta}).`,
    "Result:",
    result.text || "(external runtime returned no text)",
  ].join("\n");
}

export default {
  id: "ecc-mention-routing",
  async setup(ctx) {
    const projectRoot =
      (ctx && ctx.location && ctx.location.directory) ||
      (ctx && ctx.worktree) ||
      process.cwd();

    if (ctx?.session?.hook) {
      ctx.session.hook("prompt", async (event) => {
        const prompt = event?.prompt;
        if (!prompt || typeof prompt !== "object") return;
        const roles = loadRoles(projectRoot);
        if (!roles) return;
        const names = Object.keys(roles);
        const mentioned = mentionedRoles(prompt, roles);
        if (mentioned.length === 0) return;
        const external = [];
        for (const role of mentioned) {
          const resolution = resolveRole(role, names, projectRoot);
          if (!resolution) continue;
          if (resolution.runtime === "opencode") continue;
          external.push({ role, resolution });
        }
        if (external.length === 0) return;

        let text = typeof prompt.text === "string" ? prompt.text : "";
        const results = [];
        for (const { role, resolution } of external) {
          const taskText = stripMention(text, role).trim() || text.trim();
          const result = resolution.runtime === "codebuddy-cli"
            ? runCodeBuddyRole({ role, resolution, task: taskText, cwd: projectRoot, sessionID: event.sessionID })
            : resolution.runtime === "antigravity-cli"
              ? runAgyRole({ role, resolution, task: taskText, cwd: projectRoot, sessionID: event.sessionID })
              : resolution.runtime === "freepi-cli"
                ? runFreePiRole({ role, resolution, task: taskText, cwd: projectRoot, sessionID: event.sessionID })
                : { ok: false, runtime: resolution.runtime, message: `Unsupported external runtime "${resolution.runtime}".` };
          results.push({ role, resolution, result });
          text = stripMention(text, role);
        }
        if (Array.isArray(prompt.agents)) {
          prompt.agents = prompt.agents.filter((agent) => !external.some(({ role }) => agent?.name === role));
        }
        const blocks = results.map(({ role, resolution, result }) => formatExternalResult(role, resolution, result));
        prompt.text = `${text.trim()}\n\n${blocks.join("\n\n")}`.trim();
        logRecord({
          event: "prompt_routed",
          sessionID: event.sessionID || null,
          mentions: external.map(({ role, resolution }) => ({
            role,
            runtime: resolution.runtime,
            model: resolution.model,
            variant: resolution.variant ?? null,
          })),
          ok: results.every(({ result }) => result.ok === true),
        });
      });
    }

    if (ctx?.tool?.hook) {
      // This guard runs first among the installed plugins, so it owns the routing
      // shadow record for every dispatch it evaluates: one line per evaluation
      // with the predicate's verdict, whether it was enforced, and whether it
      // would have denied. Promotion of any further predicate needs this counted
      // denominator, never an assumption.
      const shadow = (entry) => {
        try {
          const file = join(projectRoot, ".opencode", "workflows", "routing-shadow.jsonl");
          mkdirSync(dirname(file), { recursive: true });
          try {
            if (statSync(file).size >= 256 * 1024) renameSync(file, `${file}.1`);
          } catch (error) {
            if (error?.code !== "ENOENT") throw error;
          }
          appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, "utf8");
        } catch {
          // Observation may never change execution.
        }
      };
      ctx.tool.hook("execute.before", async (event) => {
        const tool = String(event?.tool || "").toLowerCase();
        if (tool !== "task" && tool !== "subagent") return;
        const input = event?.input || {};
        const role = String(input.agent ?? input.subagent_type ?? input.category ?? "").trim();
        const sessionID = event?.sessionID || null;
        if (!role) return;
        const roles = loadRoles(projectRoot);
        if (!roles) {
          // Fail closed: an unreadable role table must not become a silent native
          // fallback for a role that may be configured for an external runtime.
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
        const resolution = resolveRole(role, Object.keys(roles), projectRoot);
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
        const detail = `${runtime}${resolution.model ? ` / ${resolution.model}` : ""}${resolution.variant ? ` / ${resolution.variant}` : ""}`;
        throw new Error(
          `[ecc-mention-routing] Role "${role}" is configured for ECC runtime ${detail}; native OpenCode subagent dispatch is refused. ` +
          `Use @${role} in the prompt so ECC routes it through ${runtime}.`,
        );
      });
    }
  },
};
