// ECC subagent cap for OpenCode v2.6.6 (unified native + external admission).
//
// Enforces the owner's hard maximum of 2 active subagent executions across
// BOTH native OpenCode child sessions and external ECC dispatches in the same
// canonical repository state directory:
//  - Uses `external-admission.js` mutex + canonical stateDir so native `task`/
//    `subagent` calls count external reservations, and external dispatches
//    count live OpenCode children + in-flight native reservations.
//  - Clamps ECC_MAX_ACTIVE_SUBAGENTS strictly <= 2 (environment overrides can
//    only tighten the cap, never raise it above 2).
//  - Rebinds pending native reservations to `child:<sessionID>` in
//    `execute.after` so pending and child never double-count the same launch.
import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(PLUGIN_DIR, "../..");

function loadAdmission() {
  for (const candidate of [
    resolve(PLUGIN_DIR, "..", "scripts/agent-routing/external-admission.js"),
    resolve(REPO_ROOT, "scripts/agent-routing/external-admission.js"),
  ]) {
    try {
      statSync(candidate);
      return require(candidate);
    } catch {
      continue;
    }
  }
  return null;
}

const admission = loadAdmission();

const DISPATCH_TOOLS = new Set(["task", "subagent"]);
const SHADOW_REL = join(".opencode", "workflows", "routing-shadow.jsonl");
const SHADOW_MAX_BYTES = 256 * 1024;
const HARD_CAP = 2;

export function effectiveCapLimit(env = process.env) {
  if (admission && typeof admission.clampConcurrencyLimit === "function") {
    return admission.clampConcurrencyLimit(env?.ECC_MAX_ACTIVE_SUBAGENTS ?? HARD_CAP);
  }
  const raw = Number.parseInt(env?.ECC_MAX_ACTIVE_SUBAGENTS || String(HARD_CAP), 10);
  return Number.isFinite(raw) && raw > 0 ? Math.min(HARD_CAP, raw) : HARD_CAP;
}

function recordShadow(root, entry) {
  try {
    const canonical = admission ? admission.resolveCanonicalRepository(root) : resolve(root);
    const file = join(canonical, SHADOW_REL);
    mkdirSync(dirname(file), { recursive: true });
    try {
      if (statSync(file).size >= SHADOW_MAX_BYTES) renameSync(file, `${file}.1`);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, "utf8");
  } catch {
    // Observation may never change execution.
  }
}

export function createSubagentCapHandlers(ctx, deps = {}) {
  const root = deps.projectRoot || (ctx?.location && ctx.location.directory) || ctx?.worktree || process.cwd();
  const env = deps.env || process.env;
  const homeDir = deps.homeDir || homedir();
  const maxActive = effectiveCapLimit(env);
  const stateDir = deps.stateDir
    || (admission ? admission.resolveRoutingStateDir({ repository: root, env, homeDir }) : null);

  // parent sessionID -> Set of active child sessionIDs
  const children = new Map();
  // parent sessionID -> in-flight reservation metadata by callID
  const pendingByCall = new Map();
  // Fallback FIFO per parent when callID is omitted by older hooks
  const pendingQueue = new Map();

  const dropChild = (sessionID) => {
    if (!sessionID) return;
    for (const set of children.values()) set.delete(sessionID);
    if (admission && stateDir) {
      admission.releaseMatchingReservation({
        stateDir,
        allocationId: `child:${sessionID}`,
        disposition: "child-settled",
      });
    }
  };

  const handleEvent = (event) => {
    const type = String(event?.type || "");
    const data = event?.data || {};
    if (type === "session.created" && data.parentID && data.sessionID) {
      const set = children.get(data.parentID) || new Set();
      set.add(data.sessionID);
      children.set(data.parentID, set);
    } else if (type === "session.deleted" || type === "session.execution.succeeded" || type === "session.execution.failed") {
      dropChild(data.sessionID);
    }
  };

  const liveChildren = async (sessionID) => {
    const found = new Set();
    if (typeof ctx?.session?.list !== "function") return found;
    let cursor;
    const seenCursors = new Set();
    do {
      if (cursor) {
        if (seenCursors.has(cursor)) break;
        seenCursors.add(cursor);
      }
      const listed = await ctx.session.list(cursor ? { cursor } : {});
      const rows = Array.isArray(listed) ? listed : listed?.data;
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (row?.parentID === sessionID) {
            if (!row.outcome) found.add(row.id);
            else dropChild(row.id);
          }
        }
      }
      cursor = listed && !Array.isArray(listed) ? listed.cursor : null;
    } while (cursor);
    return found;
  };

  async function onToolExecuteBefore(event) {
    const tool = String(event?.tool || "").toLowerCase();
    if (!DISPATCH_TOOLS.has(tool)) return;
    const sessionID = event?.sessionID || "";
    if (!sessionID) return;
    const role = String(event?.input?.agent ?? event?.input?.subagent_type ?? event?.input?.category ?? "").trim() || null;

    let listedChildren;
    try {
      listedChildren = await liveChildren(sessionID);
    } catch (error) {
      const detail = String(error?.message || error || "unknown error").slice(0, 200);
      recordShadow(root, {
        kind: "subagent-cap",
        predicate: "inspect-children-error",
        decision: "deny",
        enforced: true,
        would_deny: true,
        limit: maxActive,
        session_id: sessionID,
        role,
        error: detail,
      });
      throw new Error(
        `[ecc-subagent-cap] Refused ${tool} dispatch: could not inspect active child sessions cleanly (${detail}).`,
      );
    }
    const activeSet = new Set([...(children.get(sessionID) || new Set()), ...listedChildren]);
    const callKey = event?.callID ? `${sessionID}:${event.callID}` : `${sessionID}:anon-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

    if (admission && stateDir) {
      const nativeOccupants = [...activeSet].map(childID => ({
        sessionId: childID,
        allocationId: `child:${childID}`,
        parentSessionId: sessionID,
      }));
      const runId = `opencode-native-${callKey}`;
      const admitted = admission.acquireAdmission({
        stateDir,
        runId,
        executionId: runId,
        allocationId: `pending:${callKey}`,
        transport: "opencode-native",
        parentSessionId: sessionID,
        limit: maxActive,
        collectOccupants: () => ({ managed: [], herdr: [], native: nativeOccupants }),
      });
      if (!admitted.ok) {
        const cap = admitted.capacity || {};
        recordShadow(root, {
          kind: "subagent-cap",
          predicate: "max-active-subagents",
          decision: "deny",
          enforced: true,
          would_deny: true,
          limit: maxActive,
          occupied: cap.occupied ?? maxActive,
          active: activeSet.size,
          nativeActive: cap.nativeActive ?? activeSet.size,
          session_id: sessionID,
          role,
        });
        throw new Error(
          `[ecc-subagent-cap] Refused ${tool} dispatch: ${cap.occupied ?? maxActive} subagent executions are already active or starting ` +
            `(hard cap ${maxActive}, unified across native OpenCode and external runtimes). ` +
            "Wait for one to finish or do the work in this session.",
        );
      }
      pendingByCall.set(callKey, admitted.reservation);
      const q = pendingQueue.get(sessionID) || [];
      q.push(callKey);
      pendingQueue.set(sessionID, q);
      recordShadow(root, {
        kind: "subagent-cap",
        predicate: "max-active-subagents",
        decision: "allow",
        enforced: false,
        would_deny: false,
        limit: maxActive,
        occupied: admitted.capacity?.occupied ?? activeSet.size + 1,
        active: activeSet.size,
        session_id: sessionID,
        role,
      });
      return;
    }

    // In-memory fallback if external-admission module failed to load
    const inFlight = (pendingQueue.get(sessionID) || []).length;
    const total = activeSet.size + inFlight;
    if (total >= maxActive) {
      throw new Error(
        `[ecc-subagent-cap] Refused ${tool} dispatch: ${total} subagent sessions are already active or starting (hard cap ${maxActive}).`,
      );
    }
    const q = pendingQueue.get(sessionID) || [];
    q.push(callKey);
    pendingQueue.set(sessionID, q);
  }

  async function onToolExecuteAfter(event) {
    const tool = String(event?.tool || "").toLowerCase();
    if (!DISPATCH_TOOLS.has(tool)) return;
    const sessionID = event?.sessionID || "";
    if (!sessionID) return;

    let callKey = event?.callID ? `${sessionID}:${event.callID}` : null;
    if (!callKey || !pendingByCall.has(callKey)) {
      const q = pendingQueue.get(sessionID);
      if (q && q.length > 0) callKey = q.shift();
    } else {
      const q = pendingQueue.get(sessionID);
      if (q) {
        const idx = q.indexOf(callKey);
        if (idx !== -1) q.splice(idx, 1);
      }
    }

    const reservation = callKey ? pendingByCall.get(callKey) : null;
    if (callKey) pendingByCall.delete(callKey);

    const errored = event?.status === "error" || Boolean(event?.error);
    const result = event?.result?.output;
    const childID = typeof result?.sessionID === "string" ? result.sessionID : "";

    if (errored || !childID) {
      if (admission && stateDir && reservation) {
        admission.releaseAdmission({
          stateDir,
          reservation,
          disposition: errored ? "native-dispatch-failed" : "native-no-child",
        });
      }
      return;
    }

    const set = children.get(sessionID) || new Set();
    set.add(childID);
    children.set(sessionID, set);

    // Rebind the pending reservation to child:<childID> inside the admission lock
    // so pending and child share one identity and never double-count.
    if (admission && stateDir && reservation) {
      admission.rebindReservation({
        stateDir,
        reservation,
        executionId: childID,
        allocationId: `child:${childID}`,
      });
    }
  }

  return {
    handleEvent,
    onToolExecuteBefore,
    onToolExecuteAfter,
    dropChild,
    maxActive,
    stateDir,
  };
}

export default {
  id: "ecc-subagent-cap",
  async setup(ctx) {
    const handlers = createSubagentCapHandlers(ctx);

    if (ctx?.event?.subscribe) {
      try {
        const stream = ctx.event.subscribe({});
        (async () => {
          try {
            for await (const event of stream) {
              handlers.handleEvent(event);
            }
          } catch (error) {
            console.error(`[ecc-subagent-cap] event stream ended: ${error?.message || error}`);
          }
        })();
      } catch (error) {
        console.error(`[ecc-subagent-cap] event subscription failed: ${error?.message || error}`);
      }
    }

    if (!ctx?.tool?.hook) return;
    await ctx.tool.hook("execute.before", handlers.onToolExecuteBefore);
    await ctx.tool.hook("execute.after", handlers.onToolExecuteAfter);
  },
};
