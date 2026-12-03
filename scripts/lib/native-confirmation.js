'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

// Provenance label written into the workflow approval record. This is a
// cooperative identity label, not authenticated identity: it records that the
// approval was derived from a native user-role message in the OpenCode session
// store, not from assistant text, tool output, or an agent-written file.
const NATIVE_CONFIRMATION_SOURCE = 'opencode-session-user-message';
const HEX64 = /^[a-f0-9]{64}$/;
const WORK_ITEM = /^WI-\d{8}-\d{3}-[a-z0-9-]+$/;
const TOKEN_RE = /^CONFIRM IMPLEMENTATION ([a-f0-9]{64})(?: FOR (WI-\d{8}-\d{3}-[a-z0-9-]+))?$/;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

// `node:sqlite` first shipped in Node.js 22.5. Resolve it lazily so Node 18/20
// hosts can still load this module and run every non-native workflow; a native
// approval on such a host fails closed with a controlled "source unavailable"
// error instead of a module-load crash. The package still supports Node >= 18.
let databaseSync;
function loadDatabaseSync() {
  if (databaseSync) return databaseSync;
  try {
    databaseSync = require('node:sqlite').DatabaseSync;
    return databaseSync;
  } catch {
    throw new Error(
      `Native confirmation source unavailable: node:sqlite is not available on Node ${process.version} (requires Node >= 22.5)`,
    );
  }
}

function confirmationToken(sha256, workItemId) {
  if (!HEX64.test(sha256 || '')) throw new Error('Native confirmation requires a plan sha256');
  if (workItemId === undefined || workItemId === null) {
    return `CONFIRM IMPLEMENTATION ${sha256}`;
  }
  if (!WORK_ITEM.test(workItemId)) throw new Error('Native confirmation requires a valid work item id');
  return `CONFIRM IMPLEMENTATION ${sha256} FOR ${workItemId}`;
}

// Resolve the runtime-owned session store. The real user store is preferred;
// XDG_DATA_HOME is only a fallback for users whose store actually lives there.
// This keeps an invoking process from pointing the check at a fabricated
// database when the real store exists. `dbPath` is an explicit test/embedding
// seam and is never supplied by the CLI commands. Source substitution by the
// same OS user remains outside a cooperative identity model.
function resolveSessionDatabase({ env = process.env, homeDir = os.homedir(), dbPath } = {}) {
  if (dbPath !== undefined) {
    if (typeof dbPath !== 'string' || !dbPath) throw new Error('Native confirmation source unavailable: invalid database path');
    try {
      if (fs.statSync(dbPath).isFile()) return dbPath;
    } catch {
      // handled below
    }
    throw new Error('Native confirmation source unavailable: OpenCode session database not found');
  }
  const candidates = [path.join(homeDir, '.local', 'share', 'opencode', 'opencode.db')];
  if (env.XDG_DATA_HOME) {
    const xdgCandidate = path.join(env.XDG_DATA_HOME, 'opencode', 'opencode.db');
    if (!candidates.includes(xdgCandidate)) candidates.push(xdgCandidate);
  }
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // try the next standard location
    }
  }
  throw new Error('Native confirmation source unavailable: OpenCode session database not found');
}

// A plan root may be the session directory itself, or a subdirectory of a
// repository whose root is the session directory. A session started inside a
// nested directory cannot confirm a plan in a sibling/ancestor path, and a
// session from a different repository never matches.
function isRepositoryBinding(root, sessionDirectory) {
  let canonicalRoot;
  let canonicalSession;
  try {
    canonicalRoot = fs.realpathSync(root);
    canonicalSession = fs.realpathSync(sessionDirectory);
  } catch {
    return false;
  }
  if (canonicalRoot === canonicalSession) return true;
  if (!canonicalRoot.startsWith(canonicalSession + path.sep)) return false;
  try {
    return fs.existsSync(path.join(canonicalSession, '.git'));
  } catch {
    return false;
  }
}

function parseUserText(data) {
  let parsed;
  try {
    parsed = JSON.parse(data);
  } catch {
    throw new Error('Native confirmation message is malformed');
  }
  if (!parsed || typeof parsed.text !== 'string') throw new Error('Native confirmation message is malformed');
  return parsed.text.trim();
}

function openStore(dbPath) {
  const DatabaseSync = loadDatabaseSync();
  try {
    return new DatabaseSync(dbPath, { readOnly: true });
  } catch (error) {
    throw new Error(`Native confirmation source unavailable: ${error.message}`);
  }
}

function assertSchema(db) {
  try {
    db.prepare('SELECT id, directory, parent_id, fork_session_id FROM session_v2 LIMIT 0').get();
    db.prepare('SELECT id, session_id, type, seq, time_created, data FROM session_message LIMIT 0').get();
  } catch (error) {
    throw new Error(`Native confirmation source unavailable: unsupported OpenCode session schema (${error.message})`);
  }
}

// A subagent task prompt is persisted as a `type = 'user'` row in a child
// session. Forked sessions copy user rows from their parent. Neither is an
// owner message, so the session itself must be a top-level owner session.
function findSession(db, sessionId) {
  let session;
  try {
    session = db.prepare('SELECT id, directory, parent_id, fork_session_id FROM session_v2 WHERE id = ?').get(sessionId);
  } catch (error) {
    throw new Error(`Native confirmation source unavailable: ${error.message}`);
  }
  if (!session) throw new Error('Native confirmation session not found');
  if (session.parent_id || session.fork_session_id) {
    throw new Error('Native confirmation session is a subagent or forked session, not an owner session');
  }
  return session;
}

function readRows(db, sessionId, afterMs) {
  try {
    return db.prepare(
      "SELECT id, time_created, data FROM session_message WHERE session_id = ? AND type = 'user' AND time_created >= ? ORDER BY seq ASC",
    ).all(sessionId, afterMs);
  } catch (error) {
    throw new Error(`Native confirmation source unavailable: ${error.message}`);
  }
}

// Return the exact user-role message that matches the bound token. The token
// is a single line: no surrounding prose, no assistant text, no tool output.
function readUserConfirmation({ root, sessionId, sha256, workItemId, after, env, homeDir, dbPath } = {}) {
  if (typeof root !== 'string' || !root) throw new Error('Native confirmation requires a project root');
  if (typeof sessionId !== 'string' || !sessionId) throw new Error('Native confirmation requires a session id');
  if (!HEX64.test(sha256 || '')) throw new Error('Native confirmation requires a plan sha256');
  if (workItemId !== undefined && workItemId !== null && !WORK_ITEM.test(workItemId)) {
    throw new Error('Native confirmation requires a valid work item id');
  }
  const afterMs = Number.isFinite(after) ? after : 0;
  const expected = confirmationToken(sha256, workItemId);
  const resolvedDbPath = resolveSessionDatabase({ env, homeDir, dbPath });
  const db = openStore(resolvedDbPath);
  try {
    assertSchema(db);
    const session = findSession(db, sessionId);
    if (!isRepositoryBinding(root, session.directory)) throw new Error('Native confirmation session belongs to a different repository');
    const rows = readRows(db, sessionId, afterMs);
    let wrongDigest = false;
    let wrongItem = false;
    for (const row of rows) {
      let text;
      try {
        text = parseUserText(row.data);
      } catch {
        // One malformed or foreign row must not deny every other message in the
        // session. It simply cannot count as a confirmation.
        continue;
      }
      if (text === expected) {
        return {
          ok: true,
          messageId: row.id,
          createdAt: row.time_created,
          sessionId,
          digest: sha256,
          textSha256: crypto.createHash('sha256').update(text).digest('hex'),
        };
      }
      const match = TOKEN_RE.exec(text);
      if (match) {
        if (match[1] !== sha256) wrongDigest = true;
        else if ((match[2] || null) !== (workItemId || null)) wrongItem = true;
        else wrongDigest = true;
      }
    }
    if (wrongItem) throw new Error('Native confirmation work item mismatch');
    if (wrongDigest) throw new Error('Native confirmation digest mismatch');
    throw new Error('Native confirmation message missing: the owner must send the exact CONFIRM IMPLEMENTATION token');
  } finally {
    db.close();
  }
}

// The state may carry the item under any legacy spelling, but disagreement is
// ambiguity, not precedence: refuse rather than silently trusting one field.
function resolveWorkItemId(state) {
  const values = [state.workItemId, state.workItem, state.work_item]
    .filter(value => value !== undefined && value !== null && value !== '');
  if (values.length === 0) return undefined;
  if (values.some(value => typeof value !== 'string' || !WORK_ITEM.test(value))) {
    throw new Error('Native confirmation work item binding is invalid');
  }
  if (new Set(values).size !== 1) throw new Error('Native confirmation work item binding is ambiguous');
  return values[0];
}

// Re-read the recorded message by id. This catches a state that was written
// directly, a message that was edited/deleted after recording, a session that
// was detached from the repository, and a message that predates the plan or
// review it claims to approve. `notBefore` is the newest of the plan and review
// evidence mtimes, so a stale token cannot be replayed by rewriting state.
function verifyRecordedConfirmation({ root, state, notBefore, dbPath } = {}) {
  if (!state || typeof state !== 'object' || !state.approval || typeof state.approval !== 'object') {
    throw new Error('Native confirmation record missing');
  }
  if (state.target !== 'opencode') {
    throw new Error('Native confirmation requires the OpenCode runtime target');
  }
  const approval = state.approval;
  if (approval.confirmation_source !== NATIVE_CONFIRMATION_SOURCE) {
    throw new Error('Native confirmation source missing');
  }
  if (typeof state.conversationId !== 'string' || !state.conversationId) {
    throw new Error('Native confirmation session binding missing');
  }
  if (approval.confirmation_session_id !== state.conversationId) {
    throw new Error('Native confirmation session mismatch');
  }
  if (typeof approval.confirmation_message_id !== 'string' || !approval.confirmation_message_id) {
    throw new Error('Native confirmation message id missing');
  }
  if (!HEX64.test(approval.approved_plan_sha256 || '')) {
    throw new Error('Native confirmation plan digest missing');
  }
  const approvedAt = Date.parse(approval.confirmation_at || approval.approved_at);
  if (!Number.isFinite(approvedAt)) throw new Error('Native confirmation timestamp missing');
  if (approval.approved_at !== undefined && Date.parse(approval.approved_at) !== approvedAt) {
    throw new Error('Native confirmation timestamp mismatch');
  }
  const cutoff = Number.isFinite(notBefore) ? notBefore : 0;
  if (approvedAt < cutoff) throw new Error('Native confirmation predates the plan or review');
  if (approvedAt - Date.now() > MAX_CLOCK_SKEW_MS) throw new Error('Native confirmation timestamp is in the future');
  const item = resolveWorkItemId(state);
  const expected = confirmationToken(approval.approved_plan_sha256, item);
  const dbPathResolved = resolveSessionDatabase({ dbPath });
  const db = openStore(dbPathResolved);
  try {
    assertSchema(db);
    const session = findSession(db, approval.confirmation_session_id);
    if (!isRepositoryBinding(root, session.directory)) throw new Error('Native confirmation session belongs to a different repository');
    let row;
    try {
      row = db.prepare(
        "SELECT id, session_id, type, time_created, data FROM session_message WHERE id = ? AND session_id = ?",
      ).get(approval.confirmation_message_id, approval.confirmation_session_id);
    } catch (error) {
      throw new Error(`Native confirmation source unavailable: ${error.message}`);
    }
    if (!row) throw new Error('Native confirmation message no longer exists');
    if (row.type !== 'user') throw new Error('Native confirmation is not a user-role message');
    if (row.time_created !== approvedAt) throw new Error('Native confirmation timestamp mismatch');
    if (row.time_created < cutoff) throw new Error('Native confirmation predates the plan or review');
    const text = parseUserText(row.data);
    if (text !== expected) throw new Error('Native confirmation text mismatch');
    return { ok: true, messageId: row.id, createdAt: row.time_created, sessionId: row.session_id };
  } finally {
    db.close();
  }
}

module.exports = {
  NATIVE_CONFIRMATION_SOURCE,
  confirmationToken,
  resolveSessionDatabase,
  readUserConfirmation,
  verifyRecordedConfirmation,
};
