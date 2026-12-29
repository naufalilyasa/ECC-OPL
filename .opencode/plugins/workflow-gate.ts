import type { Plugin } from "@opencode-ai/plugin";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const requireLocal = createRequire(import.meta.url);
const pluginDir = dirname(fileURLToPath(import.meta.url));
const workflowWriter = requireLocal(existsSync(resolve(pluginDir, "../scripts/lib/workflow-state.js"))
  ? resolve(pluginDir, "../scripts/lib/workflow-state.js")
  : resolve(pluginDir, "../../scripts/lib/workflow-state.js"));
// F4: the approval binding is read through the same logic the recorder uses.
const approvalReader = requireLocal(existsSync(resolve(pluginDir, "../scripts/lib/approval-handoff.js"))
  ? resolve(pluginDir, "../scripts/lib/approval-handoff.js")
  : resolve(pluginDir, "../../scripts/lib/approval-handoff.js"));

// The canonical agent configuration decides which role is delegated externally.
// It is resolved from the installed surface at call time; no role or runtime is
// hardcoded here.
const agentConfigResolver: any = (() => {
  const file = existsSync(resolve(pluginDir, "../scripts/lib/agent-config/resolver.js"))
    ? resolve(pluginDir, "../scripts/lib/agent-config/resolver.js")
    : resolve(pluginDir, "../../scripts/lib/agent-config/resolver.js");
  return existsSync(file) ? requireLocal(file) : null;
})();
// Stage 3: the resolver selects the model, the hook validates and applies it to
// a native dispatch. Loaded from the same installed surface as the resolver.
const agentSelection: any = (() => {
  const file = existsSync(resolve(pluginDir, "../scripts/lib/agent-config/selection.js"))
    ? resolve(pluginDir, "../scripts/lib/agent-config/selection.js")
    : resolve(pluginDir, "../../scripts/lib/agent-config/selection.js");
  return existsSync(file) ? requireLocal(file) : null;
})();

const workflowIntent: any = (() => {
  const file = existsSync(resolve(pluginDir, "../scripts/lib/workflow-intent.js"))
    ? resolve(pluginDir, "../scripts/lib/workflow-intent.js")
    : resolve(pluginDir, "../../scripts/lib/workflow-intent.js");
  return existsSync(file) ? requireLocal(file) : null;
})();

// Require the native confirmation helper lazily. On a Node runtime without
// node:sqlite the module must still load so RED/plan guards keep working; only
// an approved-plan authorization check fails closed.
let nativeConfirmationModule: any;
function nativeConfirmation(): any {
  if (!nativeConfirmationModule) {
    nativeConfirmationModule = requireLocal(existsSync(resolve(pluginDir, "../scripts/lib/native-confirmation.js"))
      ? resolve(pluginDir, "../scripts/lib/native-confirmation.js")
      : resolve(pluginDir, "../../scripts/lib/native-confirmation.js"));
  }
  return nativeConfirmationModule;
}

/**
 * workflow-gate — keeps a gated command's step sequence alive across
 * dcp-compress, /aside, and long sessions.
 *
 *  1. experimental.chat.system.transform re-injects the on-disk state on EVERY
 *     prompt, so compression cannot erase the current step.
 *  2. tool.execute.before denies a narrow, deterministic set of violations.
 *  3. tool.execute.after flips the TDD red gate once a test run actually fails.
 *
 * State lives in <project>/.opencode/workflows/active.json and is written by the
 * command itself. Kill switch: OPENCODE_WORKFLOW_GATE_OFF=1.
 * Debug: OPENCODE_WORKFLOW_GATE_DEBUG=1.
 */

const STATE_REL = ".opencode/workflows/active.json";
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const DEBUG = process.env.OPENCODE_WORKFLOW_GATE_DEBUG === "1";

export interface PlanArtifactState {
  path: string;
  revision?: string;
  sha256: string;
  scope?: string;
  readiness?: string;
  upstream?: Record<string, unknown>;
}

export interface ReviewArtifactState {
  verdict: string;
  reviewed_plan_sha256: string;
  round?: number;
  blockers_open?: number;
  evidence_ref?: string;
}

export interface ApprovalArtifactState {
  status: string;
  approved_plan_sha256: string;
  owner_confirmation_ref?: string;
  confirmation_source?: string;
  confirmation_session_id?: string;
  confirmation_message_id?: string;
  confirmation_at?: string;
  approved_at?: string;
}

export interface PlanRefBinding {
  path: string;
  revision?: string;
  sha256: string;
  scope?: string;
  review?: {
    verdict: string;
    reviewed_plan_sha256: string;
    blockers_open: number;
  };
  approval?: {
    status: string;
    approved_plan_sha256: string;
  };
  upstream?: string | Record<string, unknown> | null;
}

export interface TestEvidence {
  task_id?: string;
  outcome?: TestOutcome;
  command?: string;
  runner?: string;
  cwd?: string;
  exit_code?: number | null;
  test_ids?: string[];
  counts?: { passed?: number | null; failed?: number | null; skipped?: number | null; total?: number | null };
  signature?: string | null;
  /** The host session that recorded the run (AR2-01 host identity). */
  session_id?: string | null;
  at?: string;
}

export interface WorkflowState {
  workflow: string;
  phase: string;
  steps?: string[];
  current?: number;
  plan?: PlanArtifactState;
  plan_ref?: PlanRefBinding;
  review?: ReviewArtifactState;
  approval?: ApprovalArtifactState;
  gates?: Record<string, boolean>;
  updatedAt?: string;
  note?: string;
  // TDD task lifecycle (Patch 2). Evidence is bound to `current_task` so it can never be
  // inherited by a different task (R04/R05); completion requires verified ACs (G02/F02).
  current_task?: string;
  red_evidence?: TestEvidence;
  green_evidence?: TestEvidence;
  ac_status?: Record<string, "VERIFIED" | "NOT_VERIFIED" | "NOT_APPLICABLE">;
  pending_tasks?: string[];
  completed_tasks?: string[];
  coverage?: { status?: "MEASURED" | "NOT_MEASURED"; percent?: number | null; command?: string; note?: string };
  last_test_run?: Record<string, unknown>;
  mode?: "FEATURE_OR_BUG" | "CHARACTERIZATION_REFACTOR";
  // Patch 3 (F01): a behaviour-preserving refactor has no legitimate RED, so it is authorised by an
  // owner-confirmed mode plus a task-bound PASS baseline instead. Unknown modes fail closed to
  // FEATURE_OR_BUG, and the baseline is only honoured in phase "refactor".
  mode_authorization?: { mode?: string; confirmed_by?: string; confirmed_at?: string; scope?: string[] };
  baseline_evidence?: TestEvidence;
  provenance?: Record<string, unknown> | null;
  // D5: the work item this state belongs to. camelCase is what the writer emits;
  // snake_case accepted only as a legacy spelling.
  workItem?: string;
  work_item?: string;
  workItemId?: string;
  // Runtime identity. The OpenCode state path must declare target "opencode";
  // conversationId binds the state to the session that owns it.
  target?: string;
  conversationId?: string;
  // HT-08: an explicit declaration that the current task is Material. Never
  // inferred from the diff; shadow-only until the catalog's control evidence
  // exists and the owner promotes it.
  material_declared?: boolean;
}

function log(msg: string): void {
  if (DEBUG) console.error(`[workflow-gate] ${msg}`);
}

function off(): boolean {
  return process.env.OPENCODE_WORKFLOW_GATE_OFF === "1";
}

function statePath(root: string): string {
  return join(root, STATE_REL);
}

export type StateReason = "missing" | "malformed" | "stale" | "done" | "foreign";

export interface InspectResult {
  /** Injection-relevant state: null when the payload is not usable as prompt context. */
  state: WorkflowState | null;
  reason?: StateReason;
  file: string;
  /** Work-item id declared by the state payload ("" when it declares none). */
  bound?: string;
  /** Work-item id in <project>/.ecc-opl/active ("" when the pointer is absent). */
  active?: string;
  /**
   * D5-A: the parsed payload, retained even when it is stale or foreign. Prompt
   * relevance (B) must not be the same decision as mechanical gate applicability (D).
   */
  payload?: WorkflowState | null;
  /** D5-B: whether the payload timestamp is inside the freshness window. */
  fresh?: boolean;
  /** D5-C: bound is set, the project tracks work items, and bound differs from the pointer. */
  foreign?: boolean;
}

// A timestamp is usable only when it is a string, carries an explicit timezone (a naive
// string is parsed in local time), and is not implausibly in the future — otherwise
// `Date.now() - updated` goes negative and the state never expires.
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const TIMESTAMP_WITH_TZ = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function parseTimestamp(value: unknown, now: number): number | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!TIMESTAMP_WITH_TZ.test(raw)) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  if (parsed - now > MAX_CLOCK_SKEW_MS) return null;
  return parsed;
}

/** The declared work item. camelCase is what the writer emits; snake_case is legacy. */
function boundOf(state: WorkflowState): string {
  const raw = state.workItem ?? state.work_item;
  return typeof raw === "string" ? raw.trim() : "";
}

/** Work-item ownership only means something when the project keeps a .ecc-opl root. */
function tracksWorkItems(root: string): boolean {
  return existsSync(join(root, ".ecc-opl"));
}

/** Read a regular file that stays inside `root`; symlinks and special files are refused. */
function readContainedText(file: string, root: string): string | null {
  try {
    if (!lstatSync(file).isFile()) return null;
    const base = realpathSync(root);
    const real = realpathSync(file);
    if (!real.startsWith(`${base}${sep}`)) return null;
    return readFileSync(real, "utf8");
  } catch {
    return null;
  }
}

/**
 * D5-A (parsing/validation) plus the metadata used to split B/C/D/E.
 *
 * `state` keeps its historical meaning: the payload may be used as *prompt context*.
 * Stale and foreign payloads therefore return `state: null`. But `payload` still carries
 * the parsed state, because prompt-injection suppression must not disable a mechanical
 * gate (see `gateState`). Freshness comes from the payload timestamp only — a git-restored
 * file with a fresh mtime is stale, not current, so the mtime fallback is deliberately gone.
 */
export function inspectState(root: string): InspectResult {
  const file = statePath(root);
  if (!existsSync(file)) return { state: null, reason: "missing", file, payload: null };
  const text = readContainedText(file, root);
  if (text === null) {
    log("state file is not a regular file inside the project root; ignoring");
    return { state: null, reason: "malformed", file, payload: null };
  }
  let state: WorkflowState | null = null;
  try {
    state = JSON.parse(text.replace(/^\uFEFF/, "")) as WorkflowState;
  } catch (error) {
    log(`could not read state: ${String(error)}`);
    return { state: null, reason: "malformed", file, payload: null };
  }
  if (
    !state ||
    typeof state !== "object" ||
    typeof state.workflow !== "string" ||
    typeof state.phase !== "string"
  ) {
    return { state: null, reason: "malformed", file, payload: null };
  }
  if (state.phase === "done") return { state: null, reason: "done", file, payload: null };

  const bound = boundOf(state);
  const active = activeItem(root);
  // A state that names another work item is not this project's *prompt* workflow.
  // Whether it is also not this session's mechanical gate is decided by `gateState`.
  const foreign = !!bound && bound !== active && tracksWorkItems(root);

  const now = Date.now();
  const updated = parseTimestamp(state.updatedAt, now);
  const fresh = updated !== null && now - updated <= MAX_AGE_MS;

  if (!fresh) {
    log("state is stale (updatedAt missing, unparseable, timezone-naive, in the future, or too old); not injected");
    return { state: null, reason: "stale", file, bound, active, payload: state, fresh: false, foreign };
  }
  if (foreign) {
    log(`state belongs to ${bound} but the active work item is ${active || "(none)"}; not injected`);
    return { state: null, reason: "foreign", file, bound, active, payload: state, fresh: true, foreign: true };
  }
  return { state, file, bound, active, payload: state, fresh: true, foreign: false };
}

/** Prompt-relevant state only (D5-B). Kept as-is for injection callers and compatibility. */
export function readState(root: string): WorkflowState | null {
  return inspectState(root).state;
}

export type GateReason = StateReason | "foreign-session";

export interface GateResult {
  /** The state whose mechanical guards apply to this session, or null. */
  state: WorkflowState | null;
  bound: string;
  active: string;
  reason?: GateReason;
}

/**
 * D5-D — operation-level gate applicability.
 *
 * This is deliberately independent of prompt relevance (B):
 *  - a stale state still enforces its guards (staleness is a hint problem, not an authorization);
 *  - a changed or missing global pointer still enforces (a pointer move is not an approval);
 *  - only positive evidence that the state belongs to a different work item disables the gate.
 *
 * `sessionWorkItem` is an explicit session/work-item identity when the harness supplies
 * one. It is never fabricated: an absent identity falls back to the project semantics above.
 */
export function gateState(root: string, opts: SessionScope = {}): GateResult {
  const info = inspectState(root);
  const bound = info.bound ?? "";
  const active = info.active ?? "";
  const payload = info.payload ?? null;
  if (!payload) return { state: null, bound, active, reason: info.reason ?? "missing" };
  const sessionItem = typeof opts.sessionWorkItem === "string" ? opts.sessionWorkItem.trim() : "";
  if (sessionItem && bound && sessionItem !== bound) {
    return { state: null, bound, active, reason: "foreign-session" };
  }
  return { state: payload, bound, active };
}

/**
 * Explicit identity supplied by the harness for this run. `sessionId` is the
 * runtime session id (OpenCode exposes it on its tool events); it is never
 * fabricated when absent.
 */
export interface SessionScope {
  sessionWorkItem?: string;
  sessionId?: string;
  suppressIntakeGuidance?: boolean;
}

function liveSessionId(opts: SessionScope): string {
  return typeof opts.sessionId === "string" ? opts.sessionId.trim() : "";
}

/** The session a state declares as its owner, or "" for an unbound legacy state. */
function ownerSessionId(state: WorkflowState | null | undefined): string {
  return typeof state?.conversationId === "string" ? state.conversationId.trim() : "";
}

/**
 * D5-E — evidence mutation authority.
 *
 * Evidence may be written only to the project's own state. A payload bound to a different
 * work item than the project pointer is preserved untouched: an unrelated workflow must not
 * receive this session's evidence. Freshness does not gate this — a matching, old state is
 * recoverable by recording a new run.
 */
export function evidenceState(root: string, opts: SessionScope = {}): GateResult {
  const g = gateState(root, opts);
  if (!g.state) return g;
  // HT-11/12: a state that names its owning runtime session accepts evidence
  // only from that exact session. Without a live identity ownership cannot be
  // proven, so a bound state refuses rather than trusting an anonymous writer.
  const sessionOwner = ownerSessionId(g.state);
  if (sessionOwner && liveSessionId(opts) !== sessionOwner) {
    return { state: null, bound: g.bound, active: g.active, reason: "foreign-session" };
  }
  if (g.bound && tracksWorkItems(root)) {
    // F02: an explicit identity that already passed gateState is authoritative for this
    // session. The global pointer may lag behind (or point at a sibling work item) without
    // invalidating evidence for the workflow this session is actually running. When no
    // explicit identity exists the pointer remains the only owner signal, so ambiguous
    // ownership keeps the conservative reject.
    const sessionItem = typeof opts.sessionWorkItem === "string" ? opts.sessionWorkItem.trim() : "";
    const owner = sessionItem || g.active;
    if (g.bound !== owner) {
      return { state: null, bound: g.bound, active: g.active, reason: "foreign" };
    }
  }
  return g;
}

function activeItem(root: string): string {
  const file = join(root, ".ecc-opl", "active");
  if (!existsSync(file)) return "";
  const text = readContainedText(file, root);
  if (text === null) return "";
  return text
    .replace(/^\uFEFF/, "")
    .replace(/[\u200B-\u200D]/g, "")
    .trim()
    .split(/\r\n|\r|\n/)[0]
    .trim();
}

// One report per (file, reason[, binding]) per process — a stale pointer must not spam
// every prompt. The registry lives on globalThis so a hot-reload does not re-emit, and the
// keys for a file are dropped as soon as valid state renders again, so a later regression
// in the same process is still reported.
const REPORT_KEY = "__workflowGateReported";
const reported: Set<string> = ((globalThis as any)[REPORT_KEY] ??= new Set<string>());
const REPORT_CAP = 256;

function rememberReport(key: string): void {
  if (reported.size >= REPORT_CAP) reported.clear();
  reported.add(key);
}

function forgetReports(file: string): void {
  for (const key of reported) if (key.startsWith(`${file}:`)) reported.delete(key);
}

/** Decide what the injection hook may push. A malformed payload never escapes as a throw. */
export function stateForInjection(
  root: string,
  opts: SessionScope = {},
): { text: string | null; diagnostic: string | null } {
  try {
    return computeInjection(root, opts);
  } catch (error) {
    log(`injection suppressed after an internal error: ${String(error)}`);
    return { text: null, diagnostic: null };
  }
}

// HT-03: the class-A advisory shown when no workflow state exists. It only
// describes the lifecycle; no guard reads it.
const NO_STATE_LIFECYCLE_REMINDER =
  "Lifecycle: no active workflow. Classify the request before acting: Direct tasks proceed directly; " +
  "Material tasks attach a work item before substantive work, reusing an existing plan instead of creating a duplicate.";

// P6: an ignored state is also guidance. These hints are advisory text only.
const STATE_RECOVERY_HINT: Record<string, string> = {
  stale:
    "Recovery: resume or re-record the workflow so updatedAt is refreshed before relying on this state.",
  malformed:
    "Recovery: repair the state file or re-arm the workflow; unreadable JSON cannot gate anything.",
  foreign:
    "Recovery: run the workflow from the session or work item that owns the state, or bind this session to it.",
};

function computeInjection(
  root: string,
  opts: SessionScope = {},
): { text: string | null; diagnostic: string | null } {
  const info = inspectState(root);
  const { reason, file, bound = "", active = "", payload = null, fresh = false, foreign = false } = info;
  const sessionItem = typeof opts.sessionWorkItem === "string" ? opts.sessionWorkItem.trim() : "";
  const ownerSession = ownerSessionId(payload);
  const liveSession = liveSessionId(opts);

  if (!payload) {
    if (!reason) return { text: null, diagnostic: null };
    if (reason === "missing") {
      if (opts.suppressIntakeGuidance) return { text: null, diagnostic: null };
      const loadedSessions = (globalThis as { __eccWorkflowLoadedSessions?: Set<string> })
        .__eccWorkflowLoadedSessions;
      if (liveSession && loadedSessions?.has(liveSession)) {
        return { text: null, diagnostic: null };
      }
      const guidanceEnabled = workflowIntent?.isIntentGuidanceEnabled?.(process.env) ?? false;
      const dynamic = guidanceEnabled
        ? workflowIntent?.buildIntakeGuidance?.({ root, reason: "missing" })
        : null;
      return { text: dynamic || NO_STATE_LIFECYCLE_REMINDER, diagnostic: null };
    }
    if (reason === "done") {
      if (opts.suppressIntakeGuidance) return { text: null, diagnostic: null };
      const guidanceEnabled = workflowIntent?.isIntentGuidanceEnabled?.(process.env) ?? false;
      const dynamic = guidanceEnabled
        ? workflowIntent?.buildIntakeGuidance?.({ root, reason: "done" })
        : null;
      return { text: dynamic || null, diagnostic: null };
    }
    const key = reason === "foreign" ? `${file}:${reason}:${bound}:${active}` : `${file}:${reason}`;
    if (reported.has(key)) return { text: null, diagnostic: null };
    rememberReport(key);
    const where = `file=${relative(root, file) || file}`;
    const detail = reason === "foreign" ? ` bound=${bound} active=${active || "(none)"}` : "";
    const hint = STATE_RECOVERY_HINT[reason] ? ` ${STATE_RECOVERY_HINT[reason]}` : "";
    return { text: null, diagnostic: `workflow-state ignored: reason=${reason} ${where}${detail}${hint}` };
  }

  // F01: prompt relevance must honour the same explicit identity the gate uses. A payload
  // positively bound to a different work item is not relevant to this session even when the
  // global pointer still names it. Conversely, a matching explicit identity must not be
  // rejected solely because the pointer drifted. Freshness keeps its own policy: stale
  // context is suppressed, while an unbound legacy payload carries no positive foreign
  // evidence and stays injectable under the existing ambiguity rule.
  // HT-11/12: the same rule applies to the runtime session id the state declares. A
  // positively foreign session never receives the owner's lifecycle reminder.
  const foreignBySession = !!sessionItem && !!bound && sessionItem !== bound;
  const foreignByRuntimeSession = !!ownerSession && !!liveSession && ownerSession !== liveSession;
  const foreignByPointer = foreign && !sessionItem;
  if (!fresh || foreignBySession || foreignByPointer || foreignByRuntimeSession) {
    const why = !fresh
      ? "stale"
      : foreignByRuntimeSession || foreignBySession
        ? "foreign-session"
        : "foreign";
    const key =
      why === "foreign-session"
        ? `${file}:${why}:${bound}:${sessionItem}:${ownerSession}:${liveSession}`
        : why === "foreign"
          ? `${file}:${why}:${bound}:${active}`
          : `${file}:${why}`;
    if (reported.has(key)) return { text: null, diagnostic: null };
    rememberReport(key);
    const where = `file=${relative(root, file) || file}`;
    const detail =
      why === "foreign-session"
        ? ` bound=${bound} session=${sessionItem || "(none)"} owner=${ownerSession || "(none)"} live=${liveSession || "(none)"}`
        : why === "foreign"
          ? ` bound=${bound} active=${active || "(none)"}`
          : "";
    const hint =
      why === "foreign-session"
        ? " Recovery: continue in the owning session or bind this session to the workflow."
        : STATE_RECOVERY_HINT[why]
          ? ` ${STATE_RECOVERY_HINT[why]}`
          : "";
    return { text: null, diagnostic: `workflow-state ignored: reason=${why} ${where}${detail}${hint}` };
  }

  forgetReports(file);
  // Never stamp the project's active id onto a state that does not declare one.
  return { text: renderState(payload, bound || undefined), diagnostic: null };
}

export function writeState(root: string, state: WorkflowState): void {
  const lock = workflowWriter.resolveWorkflowLockPath(statePath(root));
  workflowWriter.acquireWorkflowLock(lock);
  try {
    const file = statePath(root);
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(file)) {
      const current = JSON.parse(readFileSync(file, "utf8"));
      for (const key of ["workflow", "conversationId", "workItem", "workItemId", "worktreeId", "plan_ref", "approval", "review"]) {
        if (JSON.stringify(current[key]) !== JSON.stringify((state as any)[key])) throw new Error(`Concurrent workflow authorization changed: ${key}`);
      }
      // F1.5: optimistic concurrency. A snapshot taken before another writer
      // advanced the state must not overwrite that newer state, even when the
      // authorization keys are unchanged (evidence, phase and note are not).
      if (
        typeof current.updatedAt === "string" &&
        typeof state.updatedAt === "string" &&
        current.updatedAt !== state.updatedAt
      ) {
        throw new Error(
          `Concurrent workflow state changed: updatedAt "${state.updatedAt}" -> "${current.updatedAt}"`,
        );
      }
    }
    state = { ...state, updatedAt: new Date().toISOString() };
    // Write then rename so a concurrent read never sees half a file.
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    renameSync(tmp, file);
    // Fresh state is authoritative again: allow a future regression to be reported.
    forgetReports(file);
  } catch (error) {
    log(`could not write state: ${String(error)}`);
    throw error;
  } finally {
    workflowWriter.releaseWorkflowLock(lock);
  }
}

function argPath(args: Record<string, unknown> | undefined): string {
  if (!args) return "";
  const value = args.filePath ?? args.file_path ?? args.path ?? args.targetPath ?? args.file;
  return typeof value === "string" ? value : "";
}

const WRITE_TOOLS = new Set(["write", "edit", "patch", "multi_edit", "multiedit"]);

// Native dispatch of a role the configuration delegates externally is refused:
// the external runtime (Herdr / the Antigravity CLI) is the only place that role
// may run. The role vocabulary and the runtimes come from the canonical agent
// configuration; nothing is hardcoded here.
const DISPATCH_TOOLS = new Set(["task", "subagent"]);

function dispatchRole(args: Record<string, unknown> | undefined): string {
  if (!args) return "";
  const value = args.agent ?? args.subagent_type ?? args.category;
  return typeof value === "string" ? value.trim() : "";
}
/**
 * Stage 3: validate and prepare the selected model for a native dispatch. The
 * configuration is the only source; an unknown role keeps the builtin native
 * default, exactly like the delegation guard.
 */
function dispatchModelPlan(
  role: string | null | undefined,
  args: Record<string, unknown> | undefined,
  projectRoot: string,
): any {
  const id = typeof role === "string" ? role.trim() : "";
  if (!id || !agentSelection || typeof agentSelection.planNativeApplication !== "function") return null;
  try {
    return agentSelection.planNativeApplication({
      role: id,
      args: args || {},
      currentRuntime: "opencode",
      projectRoot,
    });
  } catch (error: any) {
    if (error?.code === "ROLE_UNKNOWN") return null;
    return { ok: false, code: error?.code ?? "ROUTING_CONFIG_ERROR", message: "Model configuration could not be validated." };
  }
}

export function externalRoleRefusal(
  role: string | null | undefined,
  opts: { projectRoot?: string } = {},
): string | null {
  const id = typeof role === "string" ? role.trim() : "";
  if (!id || !agentConfigResolver) return null;
  // An empty roles table means the unified config is missing/unreadable; never
  // let that become a silent native fallback for an external role.
  try {
    const loaded = agentConfigResolver.loadAgentConfig({
      homeDir: process.env.HOME,
      projectRoot: opts.projectRoot,
      env: process.env,
    });
    const roles = loaded?.config?.roles;
    if (!roles || typeof roles !== "object" || Object.keys(roles).length === 0) {
      return "Role configuration could not be validated; dispatch refused.";
    }
  } catch (error: any) {
    return `Role configuration could not be validated; dispatch refused (${error?.message || error}).`;
  }
  let resolved: any;
  try {
    resolved = agentConfigResolver.resolveAgentConfig({
      role: id,
      currentRuntime: "opencode",
      projectRoot: opts.projectRoot,
    });
  } catch (error: any) {
    if (error?.code !== "ROLE_UNKNOWN") return "Role configuration could not be validated; dispatch refused.";
    // An unknown role keeps the builtin native default: nothing to refuse.
    return null;
  }
  // Any configured runtime other than OpenCode itself must not run as a native
  // OpenCode subagent. The delegation class alone is not enough: CodeBuddy roles
  // resolve with `delegation: "none"` and were silently falling back to a native
  // dispatch. The runtime is the authoritative field.
  const runtime = typeof resolved?.runtime === "string" ? resolved.runtime : "";
  if (!runtime || runtime === "opencode") return null;
  if (typeof workflowIntent?.formatExternalRefusalMessage === "function") {
    return workflowIntent.formatExternalRefusalMessage({
      role: id,
      runtime,
      model: resolved?.model,
      variant: resolved?.variant,
    });
  }
  const agyHint = runtime === "antigravity-cli" ? " (Antigravity CLI / AGY external route)" : "";
  return (
    `Role "${id}" is configured for ECC runtime "${runtime}"` +
    `${resolved?.model ? ` (model ${resolved.model}${resolved?.variant ? ` / ${resolved.variant}` : ""})` : ""}${agyHint}. ` +
    "Native OpenCode dispatch is refused: a configured external runtime never " +
    `silently falls back to a native subagent. Use ecc_delegate with role="${id}" ` +
    `(or an explicit owner-authorized command contract where required); do not substitute another runtime.`
  );
}


// A05-B: narrow shell guard for the workflow state file.
// The before-hook DOES receive bash/shell commands (args.command), so shell mutation of
// active.json is interceptable. This is a deliberate pattern match, NOT a sandbox:
// encoded payloads, indirection through scripts, and env expansion are not covered.
// See docs/ACCEPTED_LIMITATION.md for the residual bypass list.
const STATE_PATH_MENTION = /\.opencode\/workflows\/active\.json|(?<![\w./-])active\.json/;
const STATE_MUTATION =
  /(>>?|\btee\b|\bcp\b|\bmv\b|\brm\b|\btruncate\b|\bdd\b|\bsed\s+-i|\bperl\s+-i|\bnode\s+-e|\bpython[0-9.]*\s+-c)/;

// Test locations are decided by DIRECTORY (tests/, __tests__/, spec/) or by an explicit
// language suffix. A bare `.*Test\.php$` rule is deliberately NOT used: it classified
// production files such as `app/Test.php`, `app/Models/Contest.php` and `latest.php`
// as tests, exempting them from the RED gate (R06).
const TEST_PATH = new RegExp(
  [
    "(^|[\\\\/])(tests?|__tests__|spec)([\\\\/]|$)",
    "\\.(test|spec)\\.[cm]?[jt]sx?$",
    "(^|[\\\\/])test_[^\\\\/]*\\.py$",
    "(^|[\\\\/])[^\\\\/]*_test\\.py$",
    "(^|[\\\\/])[^\\\\/]*_(test|spec)\\.rb$",
    "(^|[\\\\/])[^\\\\/]*_test\\.go$",
    "(^|[\\\\/])[^\\\\/]*_(test|spec)\\.(java|kt|cs)$",
    "(^|[\\\\/])tests?([\\\\/]|$)",
  ].join("|"),
  "i",
);

// Runner recognition covers JS/TS package scripts, direct runner binaries, Python/Go/Rust,
// and the Laravel/PHP and container wrappers that real projects actually use (R02).
const TEST_COMMAND = new RegExp(
  [
    "\\b(npm|pnpm|yarn|bun)\\s+(run\\s+)?tests?\\b",
    "\\bnode\\s+(?:--[\\w-]+(?:=[^\\s]+)?\\s+)*--test\\b",
    "\\bvitest\\b", "\\bjest\\b", "\\bmocha\\b",
    "\\bpytest\\b", "\\bpython\\S*\\s+-m\\s+(unittest|pytest)\\b",
    "\\bgo\\s+test\\b", "\\bcargo\\s+test\\b", "\\brspec\\b",
    "\\bphpunit\\b", "\\bpest\\b",
    "\\bphp\\s+artisan\\s+test\\b",
    "\\bartisan\\s+test\\b",
    "\\bcomposer\\s+(run\\s+)?test\\b",
    "\\bsail\\s+(artisan\\s+)?test\\b",
    "\\bdocker(-)?compose\\s+exec\\b[^|;&]*\\b(php\\s+artisan\\s+test|pest|phpunit|(npm|pnpm|yarn|bun)\\s+(run\\s+)?test)\\b",
    "\\bmvn\\b[^|;&]*\\btest\\b", "\\bgradlew?\\b[^|;&]*\\btest\\b", "\\bdotnet\\s+test\\b",
  ].join("|"),
  "i",
);

// "0 failed" is a pass, so only a non-zero count counts as a failure.
const FAILURE_SIGNAL = /(\bFAIL(ED|URE)?\b|\bfailing\b|\b[1-9]\d*\s+failed\b|✗|✖|AssertionError|\bERR_ASSERTION\b|\bnot ok\s+\d+)/;

export function isTestPath(p: string): boolean {
  return TEST_PATH.test(p);
}

export function isTestCommand(command: string): boolean {
  return TEST_COMMAND.test(command);
}

/** Extract the test runner name, skipping leading `cd`, `export`, `set`, env vars, and `php -d ...`. */
export function detectRunnerName(command: string): string {
  const segments = String(command ?? "")
    .split(/&&|\|\||;|\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const testSeg = segments.find((s) => TEST_COMMAND.test(s)) ?? segments[segments.length - 1] ?? "";
  // Drop trailing pipe/redirection only for token inspection.
  const head = testSeg.split("|")[0]?.trim() ?? testSeg;
  const cleaned = head
    .replace(/^(?:\s*[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)\s+)+/, "")
    .trim();
  const patterns: Array<[RegExp, string]> = [
    [/\bphpunit\b/i, "phpunit"],
    [/\bpest\b/i, "pest"],
    [/\bartisan\s+test\b/i, "artisan"],
    [/\bsail\b[^|;&]*\btest\b/i, "sail"],
    [/\bcomposer\s+(?:run\s+)?test\b/i, "composer"],
    [/\bvitest\b/i, "vitest"],
    [/\bjest\b/i, "jest"],
    [/\bmocha\b/i, "mocha"],
    [/\bpytest\b/i, "pytest"],
    [/\bpython\S*\s+-m\s+unittest\b/i, "unittest"],
    [/\bgo\s+test\b/i, "go"],
    [/\bcargo\s+test\b/i, "cargo"],
    [/\brspec\b/i, "rspec"],
    [/\bdotnet\s+test\b/i, "dotnet"],
    [/\bmvn\b[^|;&]*\btest\b/i, "mvn"],
    [/\bgradlew?\b[^|;&]*\btest\b/i, "gradle"],
    [/\bnode\s+(?:--[\w-]+(?:=[^\s]+)?\s+)*--test\b/i, "node"],
    [/\b(bun|npm|pnpm|yarn)\s+(?:run\s+)?tests?\b/i, "$1"],
  ];
  for (const [re, label] of patterns) {
    const m = re.exec(cleaned);
    if (m) return label === "$1" ? m[1]!.toLowerCase() : label;
  }
  const first = cleaned.split(/\s+/)[0] ?? "";
  return first.replace(/^.*[\\/]/, "") || String(command ?? "").trim().split(/\s+/)[0] || "";
}

/** Target test ids, trimmed and de-duplicated; blank ids never count as identity. */
export function targetIdSet(evidence?: TestEvidence): Set<string> {
  const ids = Array.isArray(evidence?.test_ids) ? evidence!.test_ids! : [];
  return new Set(
    ids
      .filter((id): id is string => typeof id === "string" && id.trim() !== "")
      .map((id) => id.trim()),
  );
}

/**
 * SP-02: a GREEN claim is only verifiable when the passing run executed exactly
 * the RED target set. A missing/empty side, or an id present on only one side,
 * is not the same target run.
 */
export function sameTargetSet(red?: TestEvidence, green?: TestEvidence): boolean {
  const a = targetIdSet(red);
  const b = targetIdSet(green);
  if (a.size === 0 || b.size === 0 || a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/** exitCode wins when available; text is only a fallback heuristic. */
export function isFailureOutput(exitCode: number, text: string): boolean {
  if (Number.isFinite(exitCode)) return exitCode !== 0;
  return FAILURE_SIGNAL.test(text);
}

/**
 * R01/R03: classify a test run instead of equating "non-zero exit" with RED.
 * Exit codes are evidence, not proof. A command that never ran a test can never be RED_VALID.
 */
export type TestOutcome =
  | "RED_VALID"
  | "PASS"
  // Recorded by the after-hook only: a passing run that cannot prove it executed
  // the exact RED target set. Never emitted by the classifier.
  | "UNVERIFIED"
  | "INFRA_ERROR"
  | "TEST_INVALID"
  | "UNKNOWN";

export interface TestClassification {
  outcome: TestOutcome;
  reason: string;
  testIds: string[];
  counts: { passed: number | null; failed: number | null; skipped: number | null; total: number | null };
  signature: string | null;
}

const INFRA_SIGNAL = new RegExp(
  [
    "command not found", "\\bnot found\\b", "no such file or directory",
    "permission denied", "\\bEACCES\\b", "\\bEPERM\\b",
    "timed out", "timeout", "\\bETIMEDOUT\\b",
    "connection refused", "ECONNREFUSED", "SQLSTATE", "could not connect",
    "out of memory", "\\bOOM\\b", "killed", "segmentation fault", "core dumped",
    "cannot find module", "module not found", "modulenotfounderror",
    "importerror", "no module named",
    "docker", "cannot connect to the docker daemon",
    "\\berror TS\\d+", "failed to compile", "cannot resolve",
  ].join("|"),
  "i",
);

const NO_TEST_SIGNAL =
  /no tests? (found|ran|executed|discovered)|no test files found|0 tests? (found|ran)|test suite must contain at least one test|no tests to run/i;

const PARSE_SIGNAL = /parse error|syntax error|unexpected token|unexpected end of input/i;

const ASSERTION_SIGNAL =
  /(failed asserting|assertionerror|\bERR_ASSERTION\b|expect\(|expected .* (to|not to) |toBe|toEqual|✗|✖|✕|\(\s*fail\s*\)|\bnot ok\s+\d+|\bfailed\b)/i;

const SKIP_SIGNAL = /\b(skipped|pending|todo|incomplete)\b/i;

function countMatches(text: string, re: RegExp): number | null {
  const m = re.exec(text);
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 10);
  return Number.isFinite(n) ? n : null;
}

function parseJsonHarnessSummary(text: string): {
  passed: number | null;
  failed: number | null;
  skipped: number | null;
  total: number | null;
  failedResult: boolean;
  testIds: string[];
} | null {
  const candidates = text.match(/\{[^\n]*\}/g) ?? [];
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    let parsed: Record<string, unknown>;
    try {
      const raw = JSON.parse(candidates[i]!);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      parsed = raw as Record<string, unknown>;
    } catch {
      continue;
    }
    const hasCounts =
      typeof parsed.tests === "number" ||
      typeof parsed.passed === "number" ||
      typeof parsed.failed === "number" ||
      typeof parsed.total === "number";
    const hasTool = typeof parsed.tool === "string" && parsed.tool.trim() !== "";
    if (!hasCounts || (!hasTool && typeof parsed.result !== "string")) continue;
    const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
    const passed = num(parsed.passed);
    const failed = num(parsed.failed);
    const skipped = num(parsed.skipped) ?? num(parsed.pending);
    let total = num(parsed.tests) ?? num(parsed.total);
    if (total === null) {
      const sum = (passed ?? 0) + (failed ?? 0) + (skipped ?? 0);
      total = sum > 0 ? sum : null;
    }
    const ids: string[] = [];
    for (const key of ["test_ids", "testIds", "failed_tests", "failures"]) {
      const list = parsed[key];
      if (!Array.isArray(list)) continue;
      for (const entry of list) {
        const s = typeof entry === "string"
          ? entry.trim()
          : (entry && typeof entry === "object" && typeof (entry as Record<string, unknown>).test === "string"
              ? String((entry as Record<string, unknown>).test).trim()
              : "");
        if (s && ids.length < 50) ids.push(s);
      }
    }
    const failedResult = String(parsed.result ?? "").toLowerCase() === "failed" || (failed !== null && failed > 0);
    return { passed, failed, skipped, total, failedResult, testIds: ids };
  }
  return null;
}

function parseCommandTestFiles(command: string): string[] {
  const matches = String(command ?? "").match(/\b[\w./-]+(?:Test\.php|\.test\.[cm]?[jt]sx?|\.spec\.[cm]?[jt]sx?|test_[\w]+\.py)\b/g) ?? [];
  return [...new Set(matches)].slice(0, 20);
}

function parsePhpUnitCounts(text: string): {
  passed: number | null;
  failed: number | null;
  skipped: number | null;
  total: number | null;
} | null {
  // Match PHPUnit standard summary: `OK (125 tests, 1772 assertions)`
  const okMatch = /(?:^|\n)\s*OK\s*\((\d+)\s+tests?,\s*\d+\s+assertions?\)/i.exec(text);
  if (okMatch) {
    const n = Number.parseInt(okMatch[1]!, 10);
    if (Number.isFinite(n)) {
      return { passed: n, failed: 0, skipped: 0, total: n };
    }
  }
  // Match PHPUnit summary line: `Tests: 10, Assertions: 25, Errors: 1, Failures: 2, Skipped: 1.`
  const summaryMatch = /(?:^|\n)\s*Tests:\s*(\d+)\s*,\s*Assertions:\s*\d+([^\n]*)/i.exec(text);
  if (summaryMatch) {
    const total = Number.parseInt(summaryMatch[1]!, 10);
    const tail = summaryMatch[2] ?? "";
    const pick = (label: string): number => {
      const m = new RegExp(`\\b${label}:\\s*(\\d+)`, "i").exec(tail);
      return m ? Number.parseInt(m[1]!, 10) : 0;
    };
    const failures = pick("Failures");
    const errors = pick("Errors");
    const skipped = pick("Skipped") + pick("Incomplete");
    const failed = failures + errors;
    if (Number.isFinite(total)) {
      return {
        passed: Math.max(0, total - failed - skipped),
        failed,
        skipped,
        total,
      };
    }
  }
  return null;
}

function parseNodeTestCounts(text: string): {
  passed: number | null;
  failed: number | null;
  skipped: number | null;
  total: number | null;
} | null {
  const pick = (label: string): number | null => {
    const m = new RegExp(`(?:^|\\n)\\s*[ℹ#]\\s+${label}\\s+(\\d+)\\b`, "i").exec(text);
    if (!m) return null;
    const n = Number.parseInt(m[1]!, 10);
    return Number.isFinite(n) ? n : null;
  };
  const total = pick("tests");
  const passed = pick("pass");
  const failed = pick("fail");
  if (total === null && passed === null && failed === null) return null;
  const skippedRaw = pick("skipped");
  const todoRaw = pick("todo");
  const skipped = skippedRaw === null && todoRaw === null ? null : (skippedRaw ?? 0) + (todoRaw ?? 0);
  const resolvedTotal = total ?? ((passed ?? 0) + (failed ?? 0) + (skipped ?? 0));
  return { passed, failed, skipped, total: resolvedTotal };
}

function parseCounts(text: string, jsonSummary: ReturnType<typeof parseJsonHarnessSummary> = null) {
  const phpUnit = jsonSummary ? null : parsePhpUnitCounts(text);
  const nodeTest = jsonSummary || phpUnit ? null : parseNodeTestCounts(text);
  const passed =
    jsonSummary?.passed ??
    phpUnit?.passed ??
    nodeTest?.passed ??
    countMatches(text, /(\d+)\s+passed/i) ??
    countMatches(text, /(\d+)\s+passing/i) ??
    countMatches(text, /(\d+)\s+pass\b/i);
  const failed =
    jsonSummary?.failed ??
    phpUnit?.failed ??
    nodeTest?.failed ??
    countMatches(text, /(\d+)\s+failed/i) ??
    countMatches(text, /(\d+)\s+failing/i) ??
    countMatches(text, /(\d+)\s+fail\b/i);
  const skipped = jsonSummary?.skipped ?? phpUnit?.skipped ?? nodeTest?.skipped ?? countMatches(text, /(\d+)\s+(skipped|pending)/i);
  let total = jsonSummary?.total ?? phpUnit?.total ?? nodeTest?.total ?? countMatches(text, /(\d+)\s+(?:tests?|total)\b/i);
  if (total === null) {
    const sum = (passed ?? 0) + (failed ?? 0) + (skipped ?? 0);
    total = sum > 0 ? sum : null;
  }
  return { passed, failed, skipped, total };
}

/** Test identifiers: `FAIL path::name`, `1) Class::method`, `Tests\Feature\X > it does`, `✗ name`, `--testdox`, `node --test` spec/TAP, or JSON harness summary. */
function parseTestIds(text: string, jsonSummary: ReturnType<typeof parseJsonHarnessSummary> = null, command = ""): string[] {
  const ids = new Set<string>(jsonSummary?.testIds ?? []);
  const patterns = [
    /(?:^|\n)\s*(?:FAIL|✗|✕|×)\s+([^\n]+)/g,
    // PHPUnit numbered failure header: `1) Tests\Feature\FooTest::test_bar`
    /(?:^|\n)\s*\d+\)\s+([\w\\]+::\w+)/g,
    // Bun/Jest style per-test markers: "(fail) name [0.03ms]" / "(pass) name"
    /(?:^|\n)\s*\((?:fail|pass)\)\s+(.+?)(?:\s+\[\d+(?:\.\d+)?m?s\])?\s*$/gm,
    /(?:^|\n)\s*([\w.\\/-]+::[\w ]+)/g,
    /(?:^|\n)\s*([\w\\]+ > [^\n]+)/g,
  ];
  // PHPUnit/Pest `--testdox` pass lines (scoped to PHP runners or testdox output to avoid false matches)
  const runner = detectRunnerName(command);
  if (runner === "phpunit" || runner === "pest" || runner === "artisan" || /(?:^|\n)\s*Time:\s+\d+:\d+/i.test(text)) {
    patterns.push(/(?:^|\n)\s*[✔✓]\s+([^\n]+)/g);
  }
  // Node.js built-in test runner (`node --test`): spec lines with duration + TAP lines
  if (runner === "node" || /(?:^|\n)\s*[ℹ#]\s+tests\s+\d+\b/i.test(text)) {
    patterns.push(/(?:^|\n)\s*[✔✖]\s+(.+?)\s+\(\d+(?:\.\d+)?m?s\)\s*$/gm);
    patterns.push(/(?:^|\n)\s*(?:not ok|ok)\s+\d+\s*-\s*([^\n]+?)(?:\s+#\s*(?:SKIP|TODO)\b.*)?$/gm);
  }
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const id = m[1]!.trim();
      if (id && ids.size < 50) ids.add(id);
    }
  }
  if (ids.size === 0 && jsonSummary && ((jsonSummary.total ?? 0) > 0 || (jsonSummary.failed ?? 0) > 0)) {
    for (const file of parseCommandTestFiles(command)) {
      if (ids.size < 50) ids.add(file);
    }
  }
  return [...ids];
}

export function classifyTestOutcome(args: {
  command: string;
  exitCode: number | null | undefined;
  output: string;
}): TestClassification {
  const text = String(args.output ?? "");
  const jsonSummary = parseJsonHarnessSummary(text);
  const counts = parseCounts(text, jsonSummary);
  const testIds = parseTestIds(text, jsonSummary, args.command);
  const base = { testIds, counts };

  const code = args.exitCode;
  if (code === null || code === undefined || Number.isNaN(Number(code))) {
    return { ...base, outcome: "UNKNOWN", reason: "No exit code was reported; the command may not have completed.", signature: null };
  }
  const exitCode = Number(code);

  // Runnable command that never existed / could not start.
  if (exitCode === 127) {
    return { ...base, outcome: "INFRA_ERROR", reason: "Command not found (exit 127).", signature: null };
  }
  if (exitCode === 126) {
    return { ...base, outcome: "INFRA_ERROR", reason: "Command not executable or permission denied (exit 126).", signature: null };
  }
  if (exitCode === 124) {
    return { ...base, outcome: "INFRA_ERROR", reason: "Command timed out (exit 124).", signature: null };
  }

  if (INFRA_SIGNAL.test(text) && !ASSERTION_SIGNAL.test(text)) {
    return { ...base, outcome: "INFRA_ERROR", reason: "Runner, dependency, service or container failure.", signature: null };
  }
  if (PARSE_SIGNAL.test(text)) {
    return { ...base, outcome: "TEST_INVALID", reason: "Parse or compile error rather than a behavioural failure.", signature: null };
  }
  if (NO_TEST_SIGNAL.test(text)) {
    return { ...base, outcome: "TEST_INVALID", reason: "No tests were discovered or executed.", signature: null };
  }

  if (exitCode === 0) {
    const executed = (counts.passed ?? 0) + (counts.failed ?? 0);
    if (counts.passed === 0 && executed === 0 && (counts.skipped ?? 0) > 0) {
      return { ...base, outcome: "TEST_INVALID", reason: "Suite passed only because every test was skipped or pending.", signature: null };
    }
    if (counts.total === 0) {
      return { ...base, outcome: "TEST_INVALID", reason: "Runner reported zero tests.", signature: null };
    }
    return { ...base, outcome: "PASS", reason: "Command exited 0.", signature: null };
  }

  // Non-zero: only a behavioural failure with evidence that a test actually ran counts as RED.
  const behavioural = ASSERTION_SIGNAL.test(text) || jsonSummary?.failedResult === true;
  const ranSomething = (counts.failed ?? 0) > 0 || (counts.total ?? 0) > 0 || testIds.length > 0
    || /failed asserting|assertionerror/i.test(text);
  if (behavioural && ranSomething) {
    const sigMatch = /(failed asserting[^\n]*|assertionerror[^\n]*|expected [^\n]*)/i.exec(text);
    const sig = sigMatch ? sigMatch[1]!.trim().slice(0, 300) : (jsonSummary ? `harness_json: tests=${counts.total ?? "?"} failed=${counts.failed ?? "?"}` : null);
    return { ...base, outcome: "RED_VALID", reason: "A test executed and failed on an assertion.", signature: sig };
  }
  if (SKIP_SIGNAL.test(text) && !behavioural) {
    return { ...base, outcome: "TEST_INVALID", reason: "Failure came from a skipped/incomplete suite, not a behavioural assertion.", signature: null };
  }
  return { ...base, outcome: "UNKNOWN", reason: "Non-zero exit with no reliable evidence that a target test failed.", signature: null };
}

export function relTo(root: string, p: string): string {
  const abs = resolve(root, p);
  const rel = relative(root, abs);
  return rel.startsWith("..") ? abs : rel.split(sep).join("/");
}

/** Section files look like docs/design/sections/03-proof.html */
export function sectionNumber(p: string): number | null {
  const match = /(?:^|[\\/])sections[\\/](\d+)[-_]/.exec(p);
  if (!match) return null;
  const n = Number.parseInt(match[1]!, 10);
  return Number.isFinite(n) ? n : null;
}

export interface Denial {
  reason: string;
}

// HT-08 (class C, shadow only): a declared-Material task with no lifecycle
// attachment is a would-deny, recorded and never enforced. The declaration is
// explicit state, never inferred from the diff or the session.
const MATERIAL_SHADOW_LOG = join(".opencode", "workflows", "material-shadow.jsonl");
const MATERIAL_SHADOW_MAX_BYTES = 256 * 1024;

function hasLifecycleAttachment(state: WorkflowState): boolean {
  return Boolean(state.workItemId || state.workItem || state.work_item || state.plan_ref);
}

function recordMaterialShadow(
  root: string,
  state: WorkflowState,
  sessionId: string,
  tool: string,
  target: string,
): void {
  const attached = hasLifecycleAttachment(state);
  // HP-03: one record per evaluated write, deny or not, so the predicate has an
  // observation denominator. Attribution is honest: this shadow never enforced
  // anything, and an unknown runtime identity stays null.
  const record = {
    at: new Date().toISOString(),
    decision: "allow",
    declaration: "explicit",
    enforced: false,
    kind: "material-shadow",
    predicate: "declared-material-without-lifecycle",
    label: attached ? "negative" : "would-deny-candidate",
    reason: attached
      ? "declared Material with lifecycle attachment"
      : "declared Material without lifecycle attachment",
    session_id: sessionId || null,
    target,
    tool,
    would_deny: !attached,
  };
  try {
    const file = join(root, MATERIAL_SHADOW_LOG);
    mkdirSync(dirname(file), { recursive: true });
    // HP-04: the log is bounded. At the cap the previous generation is rotated
    // aside once, so the total stays under two generations.
    try {
      if (statSync(file).size >= MATERIAL_SHADOW_MAX_BYTES) renameSync(file, `${file}.1`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    appendFileSync(file, `${JSON.stringify(record)}\n`, "utf8");
  } catch (error) {
    // Shadow observation may never change execution.
    log(`material shadow not recorded: ${String(error)}`);
  }
}

export function checkGuards(
  state: WorkflowState,
  root: string,
  tool: string,
  args: Record<string, unknown> | undefined,
  sessionId?: string,
): Denial | null {
  const name = String(tool ?? "").toLowerCase();
  const target = relTo(root, argPath(args));

  // Tooling state must always stay writable, but narrow to safe state paths:
  // workflows, plans, and temp files.
  if (
    target === STATE_REL ||
    target.startsWith(".opencode/workflows/") ||
    target.includes("/.opencode/workflows/") ||
    target.startsWith(".opencode/plans/") ||
    target.includes("/.opencode/plans/") ||
    target.endsWith(".tmp")
  ) {
    if (target === STATE_REL) {
      // A prompt-authored write must never arm TDD from an active plan workflow (A04/A05-A).
      // Presence of a plausible plan_ref + digest is NOT a substitute for the canonical
      // transition, which validates the full authorization snapshot.
      const content = String(args?.content ?? args?.newString ?? "");
      if (state.workflow === "plan" && /"workflow"\s*:\s*"tdd"/.test(content)) {
        return {
          reason:
            "Direct write to active.json cannot arm TDD from a plan workflow. " +
            `Use 'node "$HOME/.config/opencode/scripts/preflight-plan.js" --transition --plan <path>' ` +
            "to continue the approved plan, or '--standalone --confirm-cancel-plan <plan sha256|CANCEL>' " +
            "after the owner agrees to abandon it.",
        };
      }

      // L4 fix: reject agent-authored evidence synthesis (trace9).
      // TestEvidence is an object. Writing a string means the agent synthesized it.
      const parsed: Record<string, unknown> | null = (() => {
        try { return JSON.parse(content) as Record<string, unknown>; }
        catch { return null; }
      })();
      if (parsed) {
        const redRaw = (parsed as any).red_evidence;
        const greenRaw = (parsed as any).green_evidence;
        if (typeof redRaw === "string" || typeof greenRaw === "string") {
          return {
            reason:
              "Cannot write red_evidence or green_evidence as strings. " +
              "Evidence must be recorded by the after-hook from actual test runs. " +
              "Use 'bun test' to trigger the classifier; do not synthesize evidence manually.",
          };
        }
      }

      // TDD completion (F02/G01/G02/AF-01/AR2-01/AR2-F01). Completion is exactly one
      // transition: the managed writer (scripts/lib/workflow-state.js) validates the
      // merged state under the workflow lock. A raw prompt-authored write or edit can
      // only approximate the resulting state (a fragment, a partial file), so it is
      // never allowed to complete the run, even with a valid-looking payload.
      if (state.workflow === "tdd" && /"phase"\s*:\s*"done"/.test(content)) {
        return {
          reason:
            "Cannot mark the workflow done by writing the state file. Completion goes through the managed writer: " +
            "run it with the closing payload (it validates the merged state under the workflow lock). " +
            "See the /tdd 'Close the Workflow State' step.",
        };
      }
    }
    return null;
  }

  // HT-08 shadow: record only, never deny. Read-only tools never reach this
  // point (they are not write tools), and lifecycle-admin state paths returned
  // above, so both always pass untouched.
  if (WRITE_TOOLS.has(name) && state.material_declared === true) {
    recordMaterialShadow(root, state, sessionId ?? "", name, target);
  }

  // A05-B: narrow shell guard (see STATE_MUTATION comment). Runs before the write-tool check
  // because bash is not in WRITE_TOOLS.
  if (name === "bash" || name === "shell") {
    const cmd = String(args?.command ?? "");
    if (cmd && STATE_PATH_MENTION.test(cmd) && STATE_MUTATION.test(cmd)) {
      return {
        reason:
          "Shell command appears to mutate the workflow state file (active.json). " +
          `Use the canonical transition helper instead: 'node "$HOME/.config/opencode/scripts/preflight-plan.js" ` +
          "--transition --plan <path>' or '--standalone --confirm-cancel-plan <plan sha256|CANCEL>'.",
      };
    }
    return null;
  }

  if (!WRITE_TOOLS.has(name)) return null;

  // TDD: linked-plan integrity AND authorization binding (A04).
  // Digest-only validation is insufficient: a revoked, wrong-type or missing approval must not
  // authorize production edits when a run is resumed.
  if (state.workflow === "tdd" && state.plan_ref) {
    const pr: any = state.plan_ref;
    const prodOnly = (reason: string) =>
      target && !isTestPath(target) ? { reason } : null;

    if (!pr.path || !pr.sha256) {
      const d = prodOnly(
        "Linked plan reference in active state is incomplete (missing path or sha256). " +
          "Implementation cannot proceed without a valid plan binding.",
      );
      if (d) return d;
    } else if (
      !pr.review ||
      pr.review.verdict !== "APPROVE" ||
      typeof pr.review.blockers_open !== "number" ||
      pr.review.blockers_open !== 0 ||
      pr.review.reviewed_plan_sha256 !== pr.sha256
    ) {
      const d = prodOnly(
        "Linked plan review authorization is not valid on resume: an APPROVE verdict with zero " +
          "material blockers bound to the current plan digest is required. Re-run review and obtain owner approval.",
      );
      if (d) return d;
    } else if (approvalReader.approvalBindingProblems(pr.approval, pr.sha256).length > 0) {
      const d = prodOnly(
        "Linked plan owner approval is missing, revoked, or of the wrong record type. " +
          "An IMPLEMENTATION_PLAN approval bound to the current plan digest is required. " +
          approvalReader.approvalBindingProblems(pr.approval, pr.sha256).join("; "),
      );
      if (d) return d;
    } else {
      // New linked handoffs retain evidence hashes; bound paths cannot become legacy
      // merely by deleting integrity fields from the state.
      const boundPath = /^\.ecc-opl\/work-items\/[^/]+\/plan\//.test(String(pr.path).replace(/\\/g, "/"));
      const hashBound = boundPath || (state as any).evidence_integrity !== undefined || pr.review?.evidence_sha256 !== undefined || pr.approval?.evidence_sha256 !== undefined;
      if (hashBound) {
        for (const [label, record] of [["review", pr.review], ["approval", pr.approval]] as const) {
          try {
            if (typeof record?.evidence_ref !== "string" || !/^[a-f0-9]{64}$/.test(record?.evidence_sha256 ?? "")) throw new Error("missing evidence binding");
            const file = resolve(root, record.evidence_ref);
            const rel = relative(realpathSync(root), realpathSync(file));
            if (rel === ".." || rel.startsWith(`..${sep}`) || resolve(root, rel) !== file) throw new Error("evidence outside project or symlinked");
            const item = /^\.ecc-opl\/work-items\/([^/]+)\/plan\//.exec(String(pr.path).replace(/\\/g, "/"));
            if (item && !rel.split(sep).join("/").startsWith(`.ecc-opl/work-items/${item[1]}/`)) throw new Error("evidence outside work item");
            if (createHash("sha256").update(readFileSync(file)).digest("hex") !== record.evidence_sha256) throw new Error("evidence digest mismatch");
          } catch (err) {
            const d = prodOnly(`Linked plan ${label} evidence failed integrity on resume: ${String(err)}`);
            if (d) return d;
          }
        }
      }
      const planFile = resolve(root, pr.path);
      if (!existsSync(planFile)) {
        const d = prodOnly(
          `Linked plan file "${pr.path}" does not exist on disk. ` +
            `Implementation cannot continue without the verified plan.`,
        );
        if (d) return d;
      } else {
        try {
          const currentHash = createHash("sha256").update(readFileSync(planFile)).digest("hex");
          if (currentHash !== pr.sha256) {
            const d = prodOnly(
              `Linked plan file "${pr.path}" has been modified post-approval (digest mismatch). ` +
                `Re-run review and obtain explicit owner approval before continuing implementation.`,
            );
            if (d) return d;
          }
        } catch (err) {
          const d = prodOnly(
            `Failed to read linked plan file "${pr.path}": ${String(err)}`,
          );
          if (d) return d;
        }
      }
    }
  }

  // TDD: RED gate. Production code may not change before a *task-bound* valid RED exists.
  // A global `gates.redVerified` boolean no longer authorises anything: it could be set by a
  // command-not-found exit (R01/R03) or carried over from a previous task (R05).
  // Patch 3 (F01): behaviour-preserving refactors have no legitimate RED, so an owner-confirmed
  // CHARACTERIZATION_REFACTOR mode with a task-bound PASS baseline authorises edits in phase
  // "refactor" only. Anything else — including an unknown `mode` value — still demands RED_VALID.
  if (state.workflow === "tdd" && !isTestPath(target)) {
    const taskId = typeof state.current_task === "string" && state.current_task.trim() !== "" ? state.current_task : null;
    const red = state.red_evidence;
    const redOk =
      !!red &&
      taskId !== null &&
      red.task_id === taskId &&
      red.outcome === "RED_VALID";

    const legacyRed = state.gates?.redVerified === true;

    const mode = state.mode === "CHARACTERIZATION_REFACTOR" ? "CHARACTERIZATION_REFACTOR" : "FEATURE_OR_BUG";
    const auth = state.mode_authorization;
    const baseline = state.baseline_evidence;
    const modeAuthorised =
      mode === "CHARACTERIZATION_REFACTOR" &&
      !!auth &&
      auth.mode === "CHARACTERIZATION_REFACTOR" &&
      typeof auth.confirmed_by === "string" &&
      auth.confirmed_by.trim() !== "" &&
      typeof auth.confirmed_at === "string" &&
      !Number.isNaN(Date.parse(auth.confirmed_at));
    const baselineOk =
      modeAuthorised &&
      state.phase === "refactor" &&
      !!baseline &&
      taskId !== null &&
      baseline.task_id === taskId &&
      baseline.outcome === "PASS";

    if ((state.phase === "red" || state.phase === "green" || state.phase === "refactor") && !redOk && !baselineOk) {
      const why = !red
        ? "no red_evidence record exists"
        : red.outcome !== "RED_VALID"
          ? `the recorded run outcome was "${red.outcome}" — only RED_VALID counts`
          : red.task_id !== taskId
            ? `red_evidence belongs to "${red.task_id}" but the current task is "${taskId ?? "unset"}"`
            : "the record is incomplete";
      const modeHint =
        state.mode === "CHARACTERIZATION_REFACTOR" && !modeAuthorised
          ? ` Characterization refactor requires a recorded owner authorization: set mode_authorization {mode:"CHARACTERIZATION_REFACTOR", confirmed_by, confirmed_at} after the owner approves.`
          : state.mode === "CHARACTERIZATION_REFACTOR" && state.phase !== "refactor"
            ? ` A behaviour-preserving baseline only authorises edits in phase "refactor" (current: "${state.phase}").`
            : "";
      return {
        reason:
          `RED gate not satisfied: ${why}. ` +
          `Run the target test for the current task and record a RED_VALID result bound to task_id. ` +
          `A non-zero exit alone is not RED (command-not-found, timeouts, parse/DB errors and unrelated suites do not count). ` +
          `Test files are always allowed.` +
          modeHint +
          (legacyRed && taskId === null ? " Set \"current_task\" to bind evidence to a task." : ""),
      };
    }
  }

  // design-build: no advancing past an unapproved section.
  if (state.workflow === "design-build" && state.phase === "section-loop") {
    const targetSection = sectionNumber(target);
    const current = typeof state.current === "number" ? state.current : null;
    if (targetSection !== null && current !== null && targetSection > current + 1 && !state.gates?.sectionApproved) {
      return {
        reason:
          `Section ${current} has no canvas verdict yet. ` +
          `Do not build section ${targetSection} before section ${current} is approved. ` +
          `Get kind:"verdict", verdict:"approve" for section ${current} first.`,
      };
    }
  }

  // plan: no product implementation while in planning workflow
  if (state.workflow === "plan") {
    if (target && !/\.(md|mdx|markdown)$/i.test(target)) {
      // 1. If marked approved, but plan artifact digest was tampered or modified post-approval:
      if (state.phase === "approved" && state.approval?.approved_plan_sha256 && state.plan?.path) {
        try {
          const planFile = resolve(root, state.plan.path);
          if (existsSync(planFile)) {
            const currentHash = createHash("sha256").update(readFileSync(planFile)).digest("hex");
            if (currentHash !== state.approval.approved_plan_sha256) {
              return {
                reason:
                  `Plan file "${state.plan.path}" has been modified post-approval (digest mismatch). ` +
                  `Re-run review and obtain explicit owner approval for the new revision before editing code.`,
              };
            }
          }
        } catch (err) {
          log(`failed to verify plan hash: ${String(err)}`);
        }
      }

      // 1b. An approved OpenCode plan must carry a verified native user-role
      // confirmation, not only a cooperative evidence file. The OpenCode state
      // path must also declare its runtime target, and the live session must
      // match the session that recorded the confirmation.
      if (state.phase === "approved") {
        if (state.target !== "opencode") {
          return {
            reason:
              `Approved plan state is missing its OpenCode runtime target (found: ${JSON.stringify(state.target)}). ` +
              `Re-run /plan and record approval through the native recorder; a foreign or absent target cannot authorize implementation.`,
          };
        }
        if (sessionId && state.conversationId !== sessionId) {
          return {
            reason:
              `Owner confirmation belongs to session ${state.conversationId ?? "(missing)"}, not the live session ${sessionId}. ` +
              `Obtain the exact CONFIRM IMPLEMENTATION token in this session before writing code.`,
          };
        }
        // Freshness is enforced by preflight's plan/review `notBefore` cutoff.
        // This gate re-verifies message identity, session binding and target
        // without an mtime read, preserving the gate's no-stat invariant.
        try {
          nativeConfirmation().verifyRecordedConfirmation({ root, state });
        } catch (err) {
          return {
            reason:
              `Owner confirmation is not a verified native user message (${String((err as Error).message || err)}). ` +
              `Re-run /plan and obtain the exact CONFIRM IMPLEMENTATION token as a separate owner message before writing code.`,
          };
        }
      }

      // 2. Unapproved phases strictly reject production code edits
      const unapprovedPhases = new Set(["drafting", "draft", "review", "awaiting-approval"]);
      const isApproved = state.approval?.status === "APPROVED";

      if (unapprovedPhases.has(state.phase) || !isApproved) {
        const planArtifact = state.plan?.path ? `plan "${state.plan.path}"` : "no plan artifact recorded";
        const reviewState = state.review?.verdict ? `review verdict "${state.review.verdict}"` : "no review recorded";
        const approvalState = state.approval?.status ? `approval "${state.approval.status}"` : "no approval recorded";
        return {
          reason:
            `Plan has not been approved yet: phase "${state.phase}", ${planArtifact}, ${reviewState}, ${approvalState}. ` +
            `Freeze an executable plan, obtain an independent APPROVE with zero blockers, then record owner approval ` +
            `in the workflow state before writing code ("${target}" is not a plan or doc file).`,
        };
      }

      // 3. Even if approved, planning approval authorizes starting /tdd, not editing code directly in planning workflow
      if (state.phase === "approved") {
        return {
          reason:
            `Active workflow is "plan" (phase: "approved"). Planning approval authorizes starting /tdd with preflight verification, ` +
            `not editing implementation code directly while in planning workflow. Run /tdd with preflight verification first ("${target}" is not a plan or doc file).`,
        };
      }
    }
  }

  return null;
}

// HT-03: advisory lifecycle reminder. Class A by construction: this text is only
// ever rendered into context; no guard reads it.
const TDD_LIFECYCLE_REMINDER: Record<string, string> = {
  red: "RED - write the failing target test first; production edits stay blocked until a task-bound RED_VALID run is recorded.",
  green: "GREEN - make the smallest change that passes the recorded target test; keep the target set unchanged.",
  refactor: "REFACTOR - keep the recorded tests green; no behaviour change.",
};

export function renderState(state: WorkflowState, workItem?: string): string {
  const steps = Array.isArray(state.steps) ? state.steps : [];
  const current = typeof state.current === "number" ? state.current : null;
  const remaining = current === null ? steps : steps.slice(current);
  const lines = [
    "<workflow-state>",
    `Active workflow: ${state.workflow} (phase: ${state.phase}${current === null ? "" : `, step ${current + 1}/${steps.length}`})`,
    "Do not skip steps. The command's steps stay authoritative even after context compression.",
  ];
  if (workItem) lines.push(`Work item: ${workItem}`);
  if (remaining.length > 0) {
    lines.push(`Remaining steps: ${remaining.join(" -> ")}`);
  }
  if (state.note) lines.push(`Note: ${state.note}`);
  if (state.workflow === "tdd") {
    const taskId = state.current_task ?? "(unset)";
    const red = state.red_evidence;
    const green = state.green_evidence;
    const acs = Object.entries(state.ac_status ?? {});
    lines.push(
      `TDD task: ${taskId} | RED: ${red ? `${red.outcome} (${red.task_id ?? "unbound"})` : "none"} | ` +
        `GREEN: ${green ? `${green.outcome} (${green.task_id ?? "unbound"})` : "none"}`,
    );
    const lifecycle = TDD_LIFECYCLE_REMINDER[state.phase];
    if (lifecycle) lines.push(`Lifecycle: ${lifecycle}`);
    if (acs.length > 0) {
      const pending = acs.filter(([, s]) => s !== "VERIFIED").map(([k]) => k);
      lines.push(`Acceptance criteria: ${acs.length} recorded${pending.length ? `, unresolved: ${pending.join(", ")}` : ", all verified"}`);
    } else {
      lines.push("Acceptance criteria: none recorded — completion will be refused.");
    }
    if (state.coverage?.status) lines.push(`Coverage: ${state.coverage.status}`);
    if (Array.isArray(state.pending_tasks) && state.pending_tasks.length > 0) {
      lines.push(`Pending tasks: ${state.pending_tasks.join(", ")}`);
    }
    if (state.mode === "CHARACTERIZATION_REFACTOR") {
      const auth = state.mode_authorization;
      const ok =
        auth?.mode === "CHARACTERIZATION_REFACTOR" &&
        typeof auth.confirmed_by === "string" &&
        auth.confirmed_by.trim() !== "";
      const base = state.baseline_evidence;
      lines.push(
        `Mode: CHARACTERIZATION_REFACTOR (${ok ? "owner-confirmed" : "NOT AUTHORISED — owner confirmation missing"}) | ` +
          `baseline: ${base ? `${base.outcome} (${base.task_id ?? "unbound"})` : "none"}`,
      );
    } else if (state.mode && state.mode !== "FEATURE_OR_BUG") {
      lines.push(`Mode: "${state.mode}" is not recognised — treated as FEATURE_OR_BUG (RED_VALID required).`);
    }
  }
  lines.push("</workflow-state>");
  return lines.join("\n");
}

export const WorkflowGatePlugin: Plugin = async (ctx: any) => {
  const root: string = ctx?.worktree || process.cwd();
  // D5-C: explicit relevant work-item identity, when a harness supplies it. The OpenCode
  // v2.4.2 event surface exposes sessionID but no session→work-item mapping, so this stays
  // empty at runtime and gateState falls back to the project pointer (never fabricated).
  const sessionWorkItem = typeof ctx?.workItem === "string" ? ctx.workItem : "";
  log(`root=${root}${sessionWorkItem ? ` workItem=${sessionWorkItem}` : ""}`);

  return {
    "experimental.chat.system.transform": async (input: any, output: any) => {
      if (off()) return;
      if (!Array.isArray(output?.system)) return;
      const sessionId = input?.sessionID ?? input?.sessionId;
      const { text, diagnostic } = stateForInjection(root, { sessionWorkItem, sessionId });
      if (text) {
        output.system.push(text);
        log("injected workflow state");
      } else if (diagnostic) {
        output.system.push(diagnostic);
        log(diagnostic);
      }
    },

    "tool.execute.before": async (input: any, output: any) => {
      if (off()) return;
      const args = (output?.args ?? input?.args ?? {}) as Record<string, unknown>;
      const tool = String(input?.tool ?? "").toLowerCase();
      // Routing guard: an externally delegated role never runs natively here.
      // It is independent of the workflow state, so it runs before the gate.
      if (DISPATCH_TOOLS.has(tool)) {
        const refusal = externalRoleRefusal(dispatchRole(args), { projectRoot: root });
        if (refusal) {
          log(`refused native dispatch of ${dispatchRole(args)}`);
          throw new Error(`[workflow-gate] ${refusal}`);
        }
        const modelPlan = dispatchModelPlan(dispatchRole(args), args, root);
        if (modelPlan && modelPlan.ok === false) {
          log(`refused native dispatch model for ${dispatchRole(args)}`);
          throw new Error(`[workflow-gate] ${modelPlan.message}`);
        }
        if (modelPlan && modelPlan.ok === true && modelPlan.args && modelPlan.args !== args) {
          Object.assign(args, modelPlan.args);
        }
      }
      // D5-D: apply the mechanical gate on the parsed payload, not on prompt relevance.
      const { state } = gateState(root, { sessionWorkItem });
      if (!state) return;
      const denial = checkGuards(state, root, input?.tool, args, input?.sessionID);
      if (denial) {
        log(`denied ${input?.tool}`);
        throw new Error(`[workflow-gate] ${denial.reason}`);
      }
    },

    "tool.execute.after": async (input: any, output: any) => {
      if (off()) return;
      const tool = String(input?.tool ?? "").toLowerCase();
      if (tool !== "bash" && tool !== "shell") return;
      const command = String(input?.args?.command ?? output?.args?.command ?? "") || "";
      if (!isTestCommand(command)) return;

      const rawExit = output?.metadata?.exitCode ?? output?.metadata?.exit_code ?? null;
      const exitCode = rawExit === null || rawExit === undefined || rawExit === "" ? null : Number(rawExit);
      const text = String(output?.output ?? "");

      // D5-E: evidence may only be written to this project's own state, never to a
      // foreign work item's state. HT-11/12 adds the runtime session binding.
      const sessionId = input?.sessionID ?? input?.sessionId;
      const { state } = evidenceState(root, { sessionWorkItem, sessionId });
      if (!state) return;
      if (state.workflow !== "tdd") return;

      const taskId = typeof state.current_task === "string" && state.current_task.trim() !== "" ? state.current_task : null;
      const cwd = String(input?.args?.cwd ?? output?.args?.cwd ?? ".") || ".";
      const classification = classifyTestOutcome({ command, exitCode, output: text });

      const evidence: TestEvidence = {
        task_id: taskId ?? undefined,
        outcome: classification.outcome,
        command,
        runner: detectRunnerName(command),
        cwd,
        exit_code: Number.isFinite(exitCode as number) ? (exitCode as number) : null,
        test_ids: classification.testIds,
        counts: classification.counts,
        signature: classification.signature,
        at: new Date().toISOString(),
        ...(typeof sessionId === "string" && sessionId ? { session_id: sessionId } : {}),
      };

      // A run can never authorise production edits for a different task.
      if (taskId !== null && classification.outcome === "RED_VALID") {
        // A new RED supersedes the previous cycle: the phase returns to red and
        // an older GREEN claim is removed so it can never pair with this RED.
        const next: WorkflowState = {
          ...state,
          phase: "red",
          red_evidence: evidence,
        };
        delete next.green_evidence;
        writeState(root, next);
        log(`red evidence recorded (${classification.testIds.length} test id(s)); stale GREEN invalidated`);
        return;
      }

      if (taskId !== null && classification.outcome === "PASS") {
        // GREEN must be the SAME target test as RED. A run that silently dropped or skipped the
        // recorded targets is not GREEN, otherwise deleting/`.skip()`-ing a required test would
        // manufacture a pass (G01).
        const redOk = state.red_evidence?.outcome === "RED_VALID" && state.red_evidence.task_id === taskId;
        if (redOk) {
          const passedSome = (classification.counts.passed ?? 0) > 0;
          // SP-02: set equality, not "RED is a subset of GREEN". A target that never
          // ran in RED, or an unrelated extra test, is not the same target run.
          const targetsPreserved = passedSome && sameTargetSet(state.red_evidence, evidence);

          if (targetsPreserved) {
            writeState(root, {
              ...state,
              phase: state.phase === "red" ? "green" : state.phase,
              green_evidence: { ...evidence, outcome: "PASS" },
            });
            log("green evidence recorded");
          } else {
            // UNVERIFIED overwrites any earlier PASS: a stale claim must not survive
            // a run that cannot prove it executed the RED targets.
            writeState(root, {
              ...state,
              green_evidence: { ...evidence, outcome: "UNVERIFIED" },
              last_test_run: evidence as unknown as Record<string, unknown>,
              note:
                `GREEN unverified: the passing run did not execute the exact RED target test(s) ` +
                `for this task (matching non-empty test ids required).` +
                (evidence.runner === "phpunit" && classification.testIds.length === 0
                  ? ` PHPUnit default dot output omits test IDs; re-run with --testdox (or Pest) without hiding stdout via > file / | tail.`
                  : ""),
            });
            log("green unverified: target tests not preserved");
          }
          return;
        }

        // Patch 3 (F01): in an owner-authorised characterization refactor there is no legitimate
        // RED. The first task-bound PASS is the baseline that authorises behaviour-preserving edits;
        // a later PASS against the same task is the post-refactor verification (GREEN).
        const modeAuth =
          state.mode === "CHARACTERIZATION_REFACTOR" &&
          state.mode_authorization?.mode === "CHARACTERIZATION_REFACTOR" &&
          typeof state.mode_authorization?.confirmed_by === "string" &&
          state.mode_authorization.confirmed_by.trim() !== "";
        if (modeAuth && !redOk) {
          const base = state.baseline_evidence;
          const baselineForTask =
            !!base && base.task_id === taskId && base.outcome === "PASS";
          const passedSome = (classification.counts.passed ?? 0) > 0;

          // A baseline captured for another task authorises nothing here, and it must
          // not be overwritten by this run: refuse and drop any stale green claim.
          if (base && base.task_id !== taskId) {
            writeState(root, {
              ...state,
              green_evidence: { ...evidence, outcome: "UNVERIFIED" },
              last_test_run: evidence as unknown as Record<string, unknown>,
              note: `GREEN refused: the recorded baseline belongs to "${base.task_id}", not "${taskId ?? "(no current task)"}".`,
            });
            log("characterization green refused: baseline belongs to another task");
            return;
          }

          if (baselineForTask) {
            // SP-02 set equality: an unrelated green run, an extra target, a dropped
            // target, or an identityless baseline must never be recorded as the
            // post-refactor GREEN. A skip is only an explanatory signal, never a
            // substitute for target identity.
            const targetsPreserved = passedSome && sameTargetSet(base as TestEvidence, evidence);
            if (targetsPreserved) {
              writeState(root, {
                ...state,
                green_evidence: { ...evidence, outcome: "PASS" },
                });
              log("characterization post-refactor green recorded");
            } else {
              // A refused run must not leave an earlier PASS standing: downgrade the
              // stored green evidence so completion cannot cite a stale claim.
              writeState(root, {
                ...state,
                green_evidence: { ...evidence, outcome: "UNVERIFIED" },
                last_test_run: evidence as unknown as Record<string, unknown>,
                  note: `GREEN refused: the post-refactor run did not preserve the baseline target test(s).`,
              });
              log("characterization green refused");
            }
            return;
          }

          writeState(root, {
            ...state,
            baseline_evidence: { ...evidence, outcome: "PASS" },
            });
          log("characterization baseline recorded");
          return;
        }

        // SP-02: a task-bound PASS with no task-bound RED_VALID run can never be
        // verified, and must not leave an earlier PASS standing.
        writeState(root, {
          ...state,
          green_evidence: { ...evidence, outcome: "UNVERIFIED" },
          last_test_run: evidence as unknown as Record<string, unknown>,
          note:
            "GREEN unverified: no task-bound RED_VALID execution exists for the current task." +
            (evidence.runner === "phpunit" && classification.testIds.length === 0
              ? " PHPUnit default dot output omits test IDs; re-run with --testdox (or Pest) without hiding stdout via > file / | tail."
              : ""),
        });
        log("green unverified: no matching RED execution");
        return;
      }

      // Non-RED outcomes are recorded for auditability but never unlock anything.
      writeState(root, {
        ...state,
        last_test_run: evidence as unknown as Record<string, unknown>,
      });
      log(`test outcome ${classification.outcome}: ${classification.reason}`);
    },
  };
};

// ---------------------------------------------------------------------------
// V2 registration (OpenCode v2). The binary loads the default export and calls
// `setup(ctx)`; it ignores the V1 `server()` shape. We keep the V1 hook function
// `WorkflowGatePlugin` intact for the test suites and delegate to it from the
// V2 hooks after normalising the event shapes.
// ---------------------------------------------------------------------------

/** Extract { command, exitCode, output } from whichever event shape arrived. */
function normalizeShellEvent(input: any, result: any) {
  const command =
    String(input?.args?.command ?? input?.input?.command ?? input?.command ?? "") || "";
  const cwd = String(input?.args?.cwd ?? input?.input?.cwd ?? "") || ".";
  let exitCode: number | null = null;
  let output = "";

  // The SDK event can arrive in several shapes across versions:
  //   A. { status:"completed", result:{ metadata:{ metadata:{ exit }, content:[{type:"text",text}] } } }
  //   B. { status:"completed", result:{ output:"...", metadata:{ exitCode } } }
  //   C. flat: { status:"completed", output:"...", metadata:{ metadata:{ status, exit } } }
  // Read defensively from all of them; later sources win over empty.
  const shells: any[] = [];
  if (result && typeof result === "object") shells.push(result);
  if (input && typeof input === "object") shells.push(input);

  for (const s of shells) {
    if (s.status === "completed") {
      const inner = s.result ?? {};
      const meta = inner.metadata?.metadata ?? inner.metadata ?? {};
      const rawExit =
        meta.exit ?? inner.metadata?.exitCode ?? inner.metadata?.exit_code ?? null;
      if (rawExit !== null && rawExit !== undefined && rawExit !== "") {
        exitCode = Number(rawExit);
      }
      const content = Array.isArray(inner.content) ? inner.content : [];
      const text = content
        .map((c: any) => (c && typeof c.text === "string" ? c.text : ""))
        .join("\n");
      if (text) output = text;
      else if (inner.output) output = String(inner.output);
      if (!output && s.output) output = String(s.output);
    } else if (s.status === "error" && s.error) {
      exitCode = 1;
      if (!output) output = String(s.error.message ?? s.error.error ?? "") || "";
    }
    // Fallbacks for flat metadata / output that appeared on the event itself.
    if (exitCode === null && s.metadata != null) {
      const flat =
        s.metadata.exit ?? s.metadata.exitCode ?? s.metadata.exit_code ??
        s.metadata.metadata?.exit ?? s.metadata.metadata?.exitCode ?? null;
      if (flat !== null && flat !== undefined && flat !== "") exitCode = Number(flat);
    }
    if (!output && s.output) output = String(s.output);
  }

  return { command, exitCode, output, cwd };
}

const V2_PLUGIN = {
  id: "workflow-gate",
  async setup(ctx: any) {
    let hooks: Record<string, any> | null = null;
    const root: string =
      (ctx as any)?.location?.directory ?? (ctx as any)?.worktree ?? process.cwd();

    // PluginOptions is a supported static surface. A per-session work-item identity is not
    // exposed by the v2.4.2 context/execute events, so this is only an explicit opt-in seam.
    const configuredItem = (ctx as any)?.options?.workItem;
    const sessionWorkItem = typeof configuredItem === "string" ? configuredItem.trim() : "";

    const getHooks = async () => {
      if (hooks) return hooks;
      hooks = await (WorkflowGatePlugin as any)({
        worktree: root,
        ...(typeof configuredItem === "string" ? { workItem: configuredItem } : {}),
      }) as Record<string, any>;
      return hooks;
    };

    const G = globalThis as any;
    const key = `__workflowGateCleanups_${import.meta.url}`;
    for (const dispose of G[key] || []) await dispose?.();
    const disposers: Array<() => unknown> = [];
    G[key] = disposers;
    // Register in the existing plugin so fallback shares the dispatch gate's lifecycle.
    const fallbackFile = existsSync(resolve(pluginDir, "../scripts/lib/agent-config/runtime-fallback.js"))
      ? resolve(pluginDir, "../scripts/lib/agent-config/runtime-fallback.js")
      : resolve(pluginDir, "../../scripts/lib/agent-config/runtime-fallback.js");
    if (existsSync(fallbackFile) && ctx.session?.switchModel && ctx.model?.list) {
      const { registerRuntimeFallback } = requireLocal(fallbackFile);
      const cleanup = await registerRuntimeFallback(ctx, { projectRoot: root, enabled: !off() });
      disposers.push(cleanup);
    }

    // tool.execute.before — delegating to the V1 hook so checkGuards/denial logic
    // stays in exactly one place. Only this hook may reject (throw = denial).
    const before = await ctx.tool.hook("execute.before", async (event: any) => {
      if (off()) return;
      const h = await getHooks();
      if (!h) return;
      const args = event?.input ?? event?.args ?? {};
      await h["tool.execute.before"]?.(event, { args });
    });
    disposers.push(() => before?.dispose?.());

    // tool.execute.after — normalise V2 result, delegate; never throws.
    const after = await ctx.tool.hook("execute.after", async (event: any) => {
      if (off()) return;
      const tool = String(event?.tool ?? "").toLowerCase();
      if (tool !== "bash" && tool !== "shell") return;
      const { command, exitCode, output, cwd } = normalizeShellEvent(event, event?.result);
      if (!isTestCommand(command)) return;
      const h = await getHooks();
      if (!h) return;
      await h["tool.execute.after"]?.(event, { output, metadata: { exitCode }, args: { command, cwd } });
    });
    disposers.push(() => after?.dispose?.());

    // session context — replaces the V1 experimental.chat.system.transform.
    if (ctx.session?.hook) {
      const sess = await ctx.session.hook("context", async (event: any) => {
        if (off()) return;
        if (!Array.isArray(event?.system)) return;
        const sessionId = event?.sessionID ?? event?.sessionId;
        let isChild = Boolean(event?.parentID || event?.parent_id);
        if (!isChild && sessionId && typeof ctx?.session?.get === "function") {
          try {
            const info = await ctx.session.get({ sessionID: sessionId });
            isChild = Boolean(info?.parentID || info?.parent_id);
          } catch {
            // Keep injection conservative if child-session lookup fails.
          }
        }
        const { text, diagnostic } = stateForInjection(root, {
          sessionWorkItem,
          sessionId,
          suppressIntakeGuidance: isChild,
        });
        const existingText = event.system
          .map((item: any) => (typeof item === "string" ? item : item?.text || ""))
          .join("\n");
        if (text) {
          const alreadyPresent =
            existingText.includes(text) ||
            (text.startsWith("Lifecycle:") &&
              (existingText.includes("Lifecycle: no active workflow.") ||
                existingText.includes("Lifecycle: previous workflow is done")));
          if (!alreadyPresent) {
            event.system.push({ type: "text", text });
            if (text.startsWith("Lifecycle:") && process.env.ECC_SHADOW_OBSERVE_OFF !== "1") {
              const logged = ((globalThis as { __eccIntakeLoggedSessions?: Set<string> })
                .__eccIntakeLoggedSessions ??= new Set<string>());
              const logKey = `${root}::${typeof sessionId === "string" && sessionId ? sessionId : "anon"}::${text.includes("previous workflow is done") ? "done" : "missing"}`;
              if (!logged.has(logKey)) {
                logged.add(logKey);
                if (logged.size > 500) {
                  const first = logged.values().next().value;
                  if (first) logged.delete(first);
                }
                workflowIntent?.recordRoutingShadow?.(root, {
                  event: "intake_guidance_applied",
                  sourceLabel: "AUDIT_DERIVED",
                  mainRuntime: "opencode",
                  intakeType: existingText.includes("Lifecycle:") ? "repeat" : "initial",
                  guidanceChars: text.length,
                  sessionId: typeof sessionId === "string" ? sessionId : null,
                });
              }
            }
          }
        } else if (diagnostic && !existingText.includes(diagnostic)) {
          event.system.push({ type: "text", text: diagnostic });
          log(diagnostic);
        }
      });
      disposers.push(() => sess?.dispose?.());
    }

    // Hot-reload: dispose the previous registrations this plugin made.
    // Key is per-file (import.meta.url) because installed (~/.config) and canonical
    // (ECC/.opencode) copies of this plugin both load and share one globalThis;
    // a single shared key let each copy dispose the other's hooks (observed live).
    return async () => {
      for (const dispose of disposers.splice(0)) await dispose?.();
    };
  },
};

export default V2_PLUGIN;
