'use strict';

/**
 * Plan Canvas session store.
 *
 * Sessions are keyed by the canonical artifact file path so agents never
 * juggle opaque ids. State is persisted as JSON in the Plan Canvas state
 * dir so queued human feedback survives a server restart.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  MAX_PROMPT_CHARS,
  computePlanDigest,
  validateBoundVerdict,
  validateNativeVerdict
} = require('./verdict-binding');
const { normalizeEditItem, summarizeEdit } = require('./change-set');

// One verdict policy for both the queue and the drain path. A native session is
// validated against its preview identity; an AGY session additionally binds the
// workspace, the session and the plan file.
function validateVerdictSubmission(raw, session, key) {
  const workspace = session.workspace || path.dirname(session.file);
  if (session.previewMode === 'framework-native') {
    const binding = validateNativeVerdict(raw, session.previewMeta);
    if (!binding.ok) return { ok: false, reason: binding.reason };
    if (session.target !== 'antigravity-cli') {
      return { ok: true, identity: binding.identity, planDigest: null };
    }
    if (raw.workspace !== workspace) return { ok: false, reason: 'WORKSPACE_MISMATCH' };
    if (raw.session !== key) return { ok: false, reason: 'SESSION_MISMATCH' };
    // The plan digest travels separately here: revisionDigest names the preview.
    if (!/^[0-9a-f]{64}$/.test(raw.planDigest || '')) {
      return { ok: false, reason: 'MISSING_BINDING' };
    }
    const planDigest = planDigestOrNull(session.file);
    if (raw.planDigest !== planDigest) return { ok: false, reason: 'STALE_PLAN' };
    return { ok: true, identity: binding.identity, planDigest };
  }
  if (session.target !== 'antigravity-cli') return { ok: true, identity: null, planDigest: null };
  const planDigest = planDigestOrNull(session.file);
  const binding = validateBoundVerdict(raw, { workspace, session: key, revisionDigest: planDigest });
  if (!binding.ok) return { ok: false, reason: binding.reason };
  return { ok: true, identity: null, planDigest };
}

// A queued verdict is re-checked at drain time, so a preview that changed
// between the click and takeFeedback cannot be approved retroactively.
function verdictStillBound(session, item) {
  if (item.planDigest && item.planDigest !== planDigestOrNull(session.file)) return false;
  if (session.previewMode === 'framework-native') {
    const raw = { ...item, kind: 'verdict', timestamp: item.timestamp || item.at };
    return validateNativeVerdict(raw, session.previewMeta).ok;
  }
  return true;
}


// Anchor locators come from the browser, not the human. Truncating one keeps
// the commentary usable; rejecting it would discard what the user typed.
// Free-form prompt text is the operator's actual message, so the ceiling is
// generous for every session: a long review brief is legitimate input, and a
// silent truncation would lose the instruction the agent is meant to follow.
const DEFAULT_MAX_TEXT_CHARS = 100000;

const FEEDBACK_KINDS = new Set(['chat', 'annotation', 'verdict', 'edits']);
const VERDICTS = new Set(['approve', 'request-changes']);
const PREVIEW_MODES = new Set(['framework-native', 'standalone-html']);

// Everything that makes an approval name one specific preview. A queued verdict
// is only valid while this tuple is unchanged.
function previewIdentity(session) {
  const meta = (session && session.previewMeta) || {};
  return [
    (session && session.previewMode) || '',
    meta.section || '',
    meta.revision || '',
    meta.revisionDigest || '',
    meta.designDigest || ''
  ].join('\u0000');
}

// The handshake generation names the framed document, not just the session:
// a ready acknowledgment is only meaningful for the preview that produced it.
// HMR reloads keep the identity (and the generation); a different preview,
// section, revision or URL gets a new one.
function sdkGenerationOf(session) {
  const identity = [previewIdentity(session), (session && session.previewUrl) || ''].join('\u0000');
  return crypto.createHash('sha256').update(identity).digest('hex');
}

function invalidateSdkReadiness(session) {
  delete session.sdkReady;
  delete session.sdkReadyAt;
}

// Where the submitted source change stands, in the same vocabulary the inspector
// shows. `preview-only` is the default: overrides exist only in the browser.
// `ready` means the preview was re-opened on a different revision, so the
// rendered output now names real source rather than a temporary override.
const VISUAL_EDIT_STATES = new Set(['preview-only', 'submitted', 'applying', 'ready', 'failed']);

function setVisualEdit(session, state, extra) {
  if (!session || !VISUAL_EDIT_STATES.has(state)) return;
  const previous = session.visualEdits || {};
  // Carry the submitted digest forward: the `failed` check compares the live
  // preview against the revision the owner submitted, so dropping it here would
  // make every agent reply look like a source change.
  session.visualEdits = Object.assign({}, previous, { state: state, at: nowIso() }, extra || {});
  if (state !== 'preview-only' && !session.visualEdits.changeSetId) {
    session.visualEdits.changeSetId = null;
  }
}

function planDigestOrNull(file) {
  try {
    return computePlanDigest(file);
  } catch {
    return null;
  }
}

// A preview URL comes from the agent, and the canvas will embed it. Only an
// absolute http(s) URL is accepted: anything else (data:, javascript:, file:)
// would be a way to smuggle content past the artifact CSP. Credentials are
// dropped because the URL is rendered as visible text as well as used as a
// frame src. `host` is the host the CLI itself talks to (loopback by default),
// so a preview can never point the framed browser at another machine.
function sanitizePreviewUrl(value, host = '127.0.0.1') {
  if (typeof value !== 'string') return null;
  const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
  const allowed = new Set([...LOOPBACK_HOSTS, String(host).toLowerCase()]);
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!allowed.has(url.hostname.toLowerCase())) return null;
    url.username = '';
    url.password = '';
    return url.href;
  } catch {
    return null;
  }
}

// Only the labels the canvas actually renders. Anything else a caller sends is
// dropped so a large object cannot bloat the session file that every broadcast
// re-reads. An invalid digest is dropped rather than stored: a session without
// a usable digest fails closed at verdict time.
function sanitizePreviewMeta(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const meta = {};
  for (const field of ['section', 'revision', 'framework']) {
    const text = value[field];
    if (typeof text === 'string' && text.length > 0) meta[field] = text.slice(0, 120);
  }
  // Phase 5: the preview is stamped with the revision it shows, so a verdict
  // can be matched against the exact reference the owner reviewed.
  if (typeof value.revisionDigest === 'string' && /^[0-9a-f]{64}$/.test(value.revisionDigest)) {
    meta.revisionDigest = value.revisionDigest;
  }
  // The design digest is what native gates bind the baseline capture to.
  if (typeof value.designDigest === 'string' && /^[0-9a-f]{64}$/.test(value.designDigest)) {
    meta.designDigest = value.designDigest;
  }
  if (value.dataMode === 'fixture' || value.dataMode === 'production') {
    meta.dataMode = value.dataMode;
  }
  // Review context. `state`/`theme` name what the open preview currently shows;
  // `stateParam`/`themeParam` say how the app already selects them, so a capture
  // reproduces the reviewed screen instead of inventing a mechanism.
  for (const field of ['state', 'theme']) {
    if (typeof value[field] === 'string' && value[field].length > 0 && value[field].length <= 60) {
      meta[field] = value[field];
    }
  }
  for (const field of ['stateParam', 'themeParam']) {
    if (typeof value[field] === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(value[field])) {
      meta[field] = value[field];
    }
  }
  // Declared states are what the explorer may offer. A state the adapter does
  // not declare stays unavailable rather than being shown as success.
  const app = value.states;
  if (Array.isArray(app)) {
    const states = app
      .filter(s => s && typeof s.id === 'string' && s.id.length > 0 && s.id.length <= 40)
      // A value must be a string, null (declared unavailable) or absent. An
      // object or number is not a query value; dropping the entry is honest,
      // coercing it to the id would claim a render the adapter never described.
      .filter(s => s.value === undefined || s.value === null || typeof s.value === 'string')
      .slice(0, 12)
      .map(s => ({
        id: s.id,
        label: typeof s.label === 'string' && s.label.trim() ? s.label.slice(0, 60) : s.id,
        // An explicit null means "this state cannot be rendered here"; an
        // omitted value means the state id is the value the app expects.
        value: s.value === null ? null
          : (typeof s.value === 'string' ? s.value.slice(0, 80) : s.id)
      }));
    if (states.length) meta.states = states;
  }
  if (Array.isArray(value.themes)) {
    const themes = value.themes
      .filter(t => typeof t === 'string' && t.length > 0 && t.length <= 40)
      .slice(0, 8);
    if (themes.length) meta.themes = themes;
  }
  return Object.keys(meta).length > 0 ? meta : null;
}

// The producer and the SessionStart/Stop hooks must land on one directory. The
// hooks resolve CLAUDE_CONFIG_DIR (they cannot require this file: managed
// installs ship scripts/ without scripts/lib/, see #3259), so writing to
// ~/.claude here regardless would hide queued feedback from them whenever a
// session runs under a second profile.
function resolveClaudeConfigDir(env = process.env) {
  const configured = env.CLAUDE_CONFIG_DIR;
  const trimmed = configured ? String(configured).trim() : '';
  if (!trimmed) return path.join(os.homedir(), '.claude');
  if (trimmed.startsWith('~')) {
    const remainder = trimmed.slice(1).replace(/^[/\\]+/, '');
    return remainder ? path.join(os.homedir(), remainder) : os.homedir();
  }
  return path.resolve(trimmed);
}

function resolveStateDir(env = process.env) {
  const override = env.ECC_PLAN_CANVAS_STATE_DIR;
  if (override && String(override).trim()) return path.resolve(String(override).trim());
  return path.join(resolveClaudeConfigDir(env), 'plan-canvas');
}

// Canonicalize so `./plan.md`, symlinks, and absolute paths all land on the
// same session.
function canonicalizeArtifactPath(filePath) {
  const absolute = path.resolve(filePath);
  try {
    return fs.realpathSync(absolute);
  } catch {
    return absolute;
  }
}

function sessionKeyFor(canonicalPath) {
  return crypto.createHash('sha256').update(canonicalPath).digest('hex').slice(0, 12);
}

// A design-build run keeps one Canvas for every section: the run identity is
// the session identity, scoped by workspace so concurrent projects never meet.
function sessionKeyForRun({ runId, workspace }) {
  const seed = ['run', String(workspace || ''), String(runId || '')].join('\u0000');
  return crypto.createHash('sha256').update(seed).digest('hex').slice(0, 12);
}

function nowIso() {
  return new Date().toISOString();
}

function sanitizeText(value, maxLength = DEFAULT_MAX_TEXT_CHARS) {
  if (typeof value !== 'string') return '';
  // Oversized input is REJECTED by the caller, never silently truncated: a
  // truncated prompt would reach the agent as a different instruction.
  if (maxLength && value.length > maxLength) {
    const error = new Error(`text exceeds ${maxLength} characters`);
    error.code = 'PROMPT_TOO_LARGE';
    throw error;
  }
  return value;
}

function truncate(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

// A clipped selector may no longer match the element it came from, so the
// anchor records that it was shortened instead of silently lying.
function clipAnchorPart(value, maxLength) {
  if (typeof value !== 'string') return { value: '', truncated: false };
  if (value.length <= maxLength) return { value, truncated: false };
  return { value: value.slice(0, maxLength), truncated: true };
}

// Numeric anchor fields are browser measurements, so a non-finite entry is
// dropped rather than turned into null or NaN on the agent side.
function numericFields(raw, keys) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const key of keys) {
    const value = Number(raw[key]);
    if (Number.isFinite(value)) out[key] = Math.round(value * 100) / 100;
  }
  return Object.keys(out).length ? out : null;
}

const STYLE_KEYS = ['display', 'color', 'backgroundColor', 'fontFamily', 'fontSize', 'fontWeight'];

// Normalize one browser-submitted feedback item into the shape delivered to
// the agent. Returns null for unusable input rather than throwing so a
// malformed item can never wedge the queue.
function normalizeFeedbackItem(raw, counter, maxTextLength = DEFAULT_MAX_TEXT_CHARS, session = null) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = FEEDBACK_KINDS.has(raw.kind) ? raw.kind : null;
  if (!kind) return null;
  const item = {
    id: `fb-${counter}`,
    kind,
    text: sanitizeText(raw.text, maxTextLength),
    at: nowIso()
  };
  if (kind === 'verdict') {
    if (!VERDICTS.has(raw.verdict)) return null;
    item.verdict = raw.verdict;
  }
  if (kind === 'edits') {
    // Structural rules live in change-set.js and throw a coded error, so the
    // batch can report which item was refused and why instead of a generic
    // failure. Text is optional here; a summary keeps the transcript readable.
    item.changeSet = normalizeEditItem(raw, session);
    if (!item.text) item.text = summarizeEdit(item.changeSet);
    return item;
  }
  if (kind === 'annotation') {
    const anchor = raw.anchor && typeof raw.anchor === 'object' ? raw.anchor : null;
    if (!anchor || typeof anchor.selector !== 'string') return null;
    // Anchor parts are browser-generated locators, not user prose. Truncate an
    // oversized one instead of dropping the item: discarding it would silently
    // throw away the commentary the human actually typed.
    const selectorPart = clipAnchorPart(anchor.selector, 500);
    const tagPart = clipAnchorPart(anchor.tag, 60);
    const snippetPart = clipAnchorPart(anchor.snippet, 400);
    item.anchor = {
      selector: selectorPart.value,
      tag: tagPart.value,
      snippet: snippetPart.value
    };
    if (selectorPart.truncated || tagPart.truncated || snippetPart.truncated) {
      item.anchor.truncated = true;
    }
    if (anchor.textRange && typeof anchor.textRange === 'object') {
      const textPart = clipAnchorPart(anchor.textRange.text, 1000);
      item.anchor.textRange = { text: textPart.value };
      if (textPart.truncated) item.anchor.truncated = true;
    }
    // Element context captured in the live document: enough to re-locate the
    // target without any data-ecc-id instrumentation in the project.
    for (const key of ['role', 'testId', 'name']) {
      const part = clipAnchorPart(anchor[key], 200);
      if (part.value) item.anchor[key] = part.value;
      if (part.truncated) item.anchor.truncated = true;
    }
    const rect = numericFields(anchor.rect, ['x', 'y', 'w', 'h']);
    if (rect) item.anchor.rect = rect;
    const viewport = numericFields(anchor.viewport, ['w', 'h', 'dpr']);
    if (viewport) item.anchor.viewport = viewport;
    if (anchor.styles && typeof anchor.styles === 'object') {
      const styles = {};
      for (const key of STYLE_KEYS) {
        const part = clipAnchorPart(anchor.styles[key], 120);
        if (part.value) styles[key] = part.value;
      }
      if (Object.keys(styles).length) item.anchor.styles = styles;
    }
    if (!item.text) return null;
  }
  if (kind === 'chat' && !item.text) return null;
  return item;
}

function createSessionStore({ stateDir = resolveStateDir() } = {}) {
  const stateFile = path.join(stateDir, 'sessions.json');
  let state = { sessions: {}, feedbackCounter: 0 };

  function load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.sessions) {
        state = {
          sessions: parsed.sessions,
          feedbackCounter: Number(parsed.feedbackCounter) || 0
        };
      }
    } catch {
      // Missing or corrupt state starts fresh; queued feedback loss on a
      // corrupt file beats refusing to start at all.
    }
  }

  function persist() {
    fs.mkdirSync(stateDir, { recursive: true });
    const tmpFile = `${stateFile}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2));
    fs.renameSync(tmpFile, stateFile);
  }

  load();

  function get(key) {
    return state.sessions[key] || null;
  }

  function findByFile(filePath) {
    const canonical = canonicalizeArtifactPath(filePath);
    return get(sessionKeyFor(canonical));
  }

  // Open (or resume) a session. A session the *user* ended from the browser
  // is sticky: it refuses a plain reopen so agents do not pop the browser
  // back up uninvited. Pass reopen:true only when the human asked.
  function open(filePath, {
    reopen = false,
    target = null,
    sessionDir = null,
    workspace = null,
    previewMode = null,
    previewUrl = null,
    previewMeta = null,
    editMode = false,
    owner = null
  } = {}) {
    const canonical = canonicalizeArtifactPath(filePath);
    const ownerRecord = owner && typeof owner === 'object'
      ? {
        ...(typeof owner.runId === 'string' && owner.runId ? { runId: owner.runId.slice(0, 200) } : {}),
        ...(typeof owner.workItemId === 'string' && owner.workItemId ? { workItemId: owner.workItemId.slice(0, 200) } : {}),
        ...(typeof owner.workspace === 'string' && owner.workspace ? { workspace: owner.workspace.slice(0, 1000) } : {}),
      }
      : null;
    // A design-build run owns one Canvas across all of its section artifacts:
    // the run identity, not the section file, is the session identity.
    const key = ownerRecord && ownerRecord.runId
      ? sessionKeyForRun({ runId: ownerRecord.runId, workspace: ownerRecord.workspace || path.dirname(canonical) })
      : sessionKeyFor(canonical);
    const existing = state.sessions[key];
    if (existing && existing.status === 'ended' && existing.endedBy === 'user' && !reopen) {
      return { session: existing, refused: true, reused: true };
    }
    if (existing && ownerRecord && existing.owner
      && existing.owner.runId && existing.owner.runId !== ownerRecord.runId
      && existing.status !== 'ended' && !reopen) {
      // Two runs must never share one Canvas: the later one is told who holds it.
      return { session: existing, refused: false, reused: true, ownedByOther: true };
    }
    const reused = Boolean(existing);
    const session = existing || {
      key,
      file: canonical,
      chat: [],
      pendingFeedback: [],
      createdAt: nowIso()
    };
    if (ownerRecord) session.owner = ownerRecord;
    // The active section follows the run, so the framed artifact moves with it.
    session.file = canonical;
    session.status = 'open';
    delete session.endedBy;
    if (target) session.target = target;
    if (sessionDir) session.sessionDir = sessionDir;
    if (workspace) session.workspace = workspace;
    // The visual editor is opt-in per session. Without the flag the chrome
    // renders exactly the legacy control set, so ordinary plan review and old
    // sessions are untouched.
    if (editMode) session.editMode = true;
    // Preview fields are opt-in: a caller that passes none gets exactly the
    // legacy session shape, so old sessions and old agents keep working.
    const mode = PREVIEW_MODES.has(previewMode) ? previewMode : null;
    const beforePreview = previewIdentity(session);
    const beforeSdkGeneration = sdkGenerationOf(session);
    if (mode) {
      // A queued verdict names exactly one preview. Any change to the mode,
      // section, revision label or either digest makes it stale, so it is
      // dropped here instead of being drained as approval of the newer draft.
      const before = previewIdentity(session);
      session.previewMode = mode;
      if (mode === 'framework-native') {
        const url = sanitizePreviewUrl(previewUrl);
        if (url) session.previewUrl = url;
        const meta = sanitizePreviewMeta(previewMeta);
        if (meta) session.previewMeta = meta;
        else delete session.previewMeta;
      } else {
        // Legacy mode carries no native identity; leftover preview fields would
        // still render a native frame and a stale-revision banner.
        delete session.previewUrl;
        delete session.previewMeta;
      }
      if (previewIdentity(session) !== before) {
        if (Array.isArray(session.pendingFeedback)) {
          session.pendingFeedback = session.pendingFeedback.filter(item => item.kind !== 'verdict');
        }
        // Reopening the preview on a different revision is how source changes
        // arrive. That is the only signal that the submitted edits rendered.
        const live = session.previewMeta || {};
        const visual = session.visualEdits;
        if (visual && (visual.state === 'submitted' || visual.state === 'applying' || visual.state === 'failed')
          && live.revisionDigest && live.revisionDigest !== (visual.submittedRevisionDigest || null)) {
          setVisualEdit(session, 'ready', { changeSetId: visual.changeSetId || null });
        }
      }
    } else {
      // A plain reopen carries no preview identity. Keeping the old native
      // fields would frame a stale live URL for a session the owner switched
      // back to a static artifact, so normalize them away.
      delete session.previewMode;
      delete session.previewUrl;
      delete session.previewMeta;
    }
    // A readiness flag belongs to the generation it acknowledged. The gate is
    // the generation itself, not just the meta identity: a URL rotation with
    // unchanged meta is still a different document.
    if (sdkGenerationOf(session) !== beforeSdkGeneration) invalidateSdkReadiness(session);
    // The generation is derived, never approved: it only says which document a
    // handshake would be about.
    session.sdkGeneration = sdkGenerationOf(session);
    session.updatedAt = nowIso();
    state.sessions[key] = session;
    persist();
    return { session, refused: false, reused };
  }

  // One item through the same policy: validate a verdict, then normalize.
  // Returns the accepted item or the rejection the batch reports.
  function acceptOneFeedback(raw, session, key, id, limit, batchHasEdits) {
    // The browser knows a change set by its own id before submission; a
    // rejected item never gets an fb-<n>. Echo clientId so the chrome can tell
    // which queued entry failed in a mixed batch.
    const clientId = raw && typeof raw.clientId === 'string' ? raw.clientId.slice(0, 128) : undefined;
    const reject = (reason, extra) => ({ rejected: { reason, ...(clientId ? { id: clientId } : {}), ...extra } });

    let binding = { ok: true, identity: null, planDigest: null };
    if (raw && raw.kind === 'verdict') {
      // A verdict must describe source output. An override that only lives in
      // the preview (in this batch or still queued) has not reached source yet.
      const undrained = (session.pendingFeedback || []).some(item => item.kind === 'edits');
      if (batchHasEdits || undrained) return reject('PENDING_EDITS', { verdict: raw.verdict });
      // Accepted edits are not source yet. A verdict stays back until the
      // preview was reopened on the revision those edits produced, so an
      // approval always names rendered source and not a temporary override.
      const visual = session.visualEdits;
      if (visual && (visual.state === 'submitted' || visual.state === 'applying' || visual.state === 'failed')) {
        return reject('VISUAL_EDIT_UNRESOLVED', { verdict: raw.verdict, state: visual.state });
      }
      binding = validateVerdictSubmission(raw, session, key);
      if (!binding.ok) return reject(binding.reason, { verdict: raw.verdict });
    }
    if (raw && raw.kind === 'edits') {
      const changeSetId = raw.changeSet && typeof raw.changeSet.id === 'string' ? raw.changeSet.id.trim() : '';
      // Retry must be safe: the same frozen set submitted twice is one change.
      if (changeSetId && (session.seenChangeSetIds || []).includes(changeSetId)) {
        return reject('DUPLICATE_CHANGE_SET');
      }
    }
    let item;
    try {
      item = normalizeFeedbackItem(raw, id, limit, session);
    } catch (error) {
      // One oversized or malformed item must not reject the whole batch: the
      // browser sent several things and the rest is still valid. The code is
      // reported verbatim so the owner sees why the value was refused.
      return reject(error.code || 'INVALID_ITEM');
    }
    // A malformed item normalizes to null instead of throwing; one bad entry
    // must not abort the batch.
    if (!item) return reject('INVALID_ITEM');
    // Echo the caller's own id on success too. The chrome clears the matching
    // overrides from this list; without it a mixed batch is uncorrelatable.
    if (clientId) item.clientId = clientId;
    if (item.kind === 'verdict' && (binding.identity || binding.planDigest)) {
      // Keep the reviewed identity on the item, so a later reader can tell which
      // revision was approved without trusting the current session meta.
      if (binding.identity) Object.assign(item, binding.identity);
      if (binding.planDigest) {
        item.planDigest = binding.planDigest;
        // No preview identity: pre-native AGY, where revisionDigest names the plan.
        if (!binding.identity) item.revisionDigest = binding.planDigest;
      }
    }
    return { item };
  }

  // Queue feedback from the browser. Chat-shaped items are mirrored into the
  // session transcript immediately so the conversation panel stays coherent
  // across reloads.
  function queueFeedback(key, rawItems, { endSession = false } = {}) {
    const session = get(key);
    if (!session || session.status === 'ended') return null;
    // Strict binding applies only to sessions opened for the agy CLI. Legacy
    // sessions keep the plain-verdict path byte-for-byte compatible.
    const limit = session.target === 'antigravity-cli' ? MAX_PROMPT_CHARS : DEFAULT_MAX_TEXT_CHARS;
    const accepted = [];
    const rejected = [];
    const rawList = Array.isArray(rawItems) ? rawItems : [];
    // A batch that carries both edits and a verdict would certify overrides
    // that only exist in the preview. The verdict is rejected below.
    const batchHasEdits = rawList.some(item => item && item.kind === 'edits');
    for (const raw of rawList) {
      state.feedbackCounter += 1;
      const result = acceptOneFeedback(raw, session, key, state.feedbackCounter, limit, batchHasEdits);
      if (result.item) {
        accepted.push(result.item);
        // Recorded now, so a duplicate inside the same batch is caught too.
        if (result.item.kind === 'edits' && result.item.changeSet) {
          session.seenChangeSetIds = session.seenChangeSetIds || [];
          session.seenChangeSetIds.push(result.item.changeSet.id);
          if (session.seenChangeSetIds.length > 1000) session.seenChangeSetIds.shift();
        }
      } else rejected.push(result.rejected);
    }
    session.pendingFeedback.push(...accepted);
    const acceptedEdits = accepted.find(item => item.kind === 'edits' && item.changeSet);
    if (acceptedEdits) {
      // The change set is queued, not source. Record which revision it was
      // drawn against so reopening on a new digest can be recognised later.
      const live = session.previewMeta || {};
      session.visualEdits = {
        state: 'submitted',
        at: nowIso(),
        changeSetId: acceptedEdits.changeSet.id,
        submittedRevisionDigest: live.revisionDigest || null
      };
    }
    for (const item of accepted) {
      session.chat.push({ role: 'user', kind: item.kind, text: chatLineFor(item), at: item.at });
    }
    if (endSession) {
      session.status = 'ended';
      session.endedBy = 'user';
    } else if (accepted.length > 0) {
      session.status = 'feedback';
    }
    session.updatedAt = nowIso();
    persist();
    return { accepted, rejected, pending: session.pendingFeedback.length, session };
  }

  function takeFeedback(key) {
    const session = get(key);
    if (!session) return { status: 'missing' };
    if (session.pendingFeedback.length > 0) {
      // Re-check every verdict against the session as it is NOW: a preview that
      // moved on between the click and this drain invalidates the queued one.
      const rejected = [];
      const items = session.pendingFeedback.filter(item => {
        if (item.kind !== 'verdict' || verdictStillBound(session, item)) return true;
        rejected.push({ reason: 'STALE_REVISION', verdict: item.verdict });
        return false;
      });
      session.pendingFeedback = [];
      // A drained verdict is the durable record of what the owner approved.
      // Chat text alone loses the binding once the queue is empty.
      for (const item of items) {
        if (item.kind !== 'verdict') continue;
        session.approvals = session.approvals || [];
        session.approvals.push({
          verdict: item.verdict,
          at: item.at || nowIso(),
          ...(item.section ? { section: item.section } : {}),
          ...(item.revision ? { revision: item.revision } : {}),
          ...(item.revisionDigest ? { revisionDigest: item.revisionDigest } : {}),
          ...(item.designDigest ? { designDigest: item.designDigest } : {}),
          ...(item.planDigest ? { planDigest: item.planDigest } : {}),
        });
        if (session.approvals.length > 200) session.approvals.shift();
      }
      if (items.some(item => item.kind === 'edits') && session.visualEdits) {
        // An agent drained the change set: it is working on source now.
        setVisualEdit(session, 'applying', { changeSetId: session.visualEdits.changeSetId || null });
      }
      // Every queued verdict was stale: nothing is waiting any more, so the
      // session must not stay in the 'feedback' state.
      if (items.length === 0 && session.status === 'feedback') session.status = 'open';
      if (items.length > 0) {
        const result = { status: 'feedback', items };
        if (rejected.length > 0) result.rejected = rejected;
        if (session.status === 'ended') {
          result.sessionEnded = true;
          result.endedBy = session.endedBy;
        } else {
          session.status = 'open';
        }
        session.updatedAt = nowIso();
        persist();
        return result;
      }
      session.updatedAt = nowIso();
      persist();
      if (session.status === 'ended') {
        return { status: 'ended', endedBy: session.endedBy, rejected };
      }
      return { status: 'waiting', rejected };
    }
    if (session.status === 'ended') {
      return { status: 'ended', endedBy: session.endedBy };
    }
    return { status: 'waiting' };
  }

  function addAgentReply(key, text) {
    const session = get(key);
    if (!session) return null;
    const entry = { role: 'agent', kind: 'chat', text: sanitizeText(text), at: nowIso() };
    session.chat.push(entry);
    // The agent spoke and the preview revision did not move: the submitted
    // visual edits did not reach source. Say so instead of leaving the state
    // stuck at `applying` and the verdict permanently blocked.
    const visual = session.visualEdits;
    if (visual && (visual.state === 'submitted' || visual.state === 'applying')) {
      const live = (session.previewMeta || {}).revisionDigest || null;
      if (live === (visual.submittedRevisionDigest || null)) {
        setVisualEdit(session, 'failed', { changeSetId: visual.changeSetId || null });
      }
    }
    session.updatedAt = nowIso();
    persist();
    return entry;
  }

  function end(key, endedBy) {
    const session = get(key);
    if (!session) return null;
    session.status = 'ended';
    session.endedBy = endedBy === 'user' ? 'user' : 'agent';
    session.updatedAt = nowIso();
    persist();
    return session;
  }

  function list() {
    return Object.values(state.sessions).map(session => ({
      key: session.key,
      file: session.file,
      status: session.status,
      endedBy: session.endedBy,
      pending: session.pendingFeedback.length,
      updatedAt: session.updatedAt,
      previewMode: session.previewMode,
      previewMeta: session.previewMeta || null,
      owner: session.owner || null,
      sdkReady: session.sdkReady === true,
      sdkReadyAt: session.sdkReadyAt || null,
      sdkGeneration: session.sdkGeneration || sdkGenerationOf(session),
      visualEdits: session.visualEdits || null,
      approvals: Array.isArray(session.approvals) ? session.approvals.length : 0
    }));
  }

  function markSdkReady(key, { generation = null } = {}) {
    const session = get(key);
    if (!session) return null;
    // The browser chrome is the only place that observes the iframe handshake,
    // so it reports the connection here. Recording it turns "the script tag is
    // present" into "the SDK actually connected".
    const current = sdkGenerationOf(session);
    // A native preview is only ready for the document that handshook. A late
    // acknowledgment from a replaced preview must not mark the new one ready;
    // legacy (non-preview) sessions keep their old unconditional behavior.
    if (session.previewMode === 'framework-native' && generation !== current) {
      return { stale: true, sdkReady: false, generation: current };
    }
    session.sdkReady = true;
    session.sdkReadyAt = nowIso();
    session.sdkGeneration = current;
    session.updatedAt = nowIso();
    persist();
    return { key, sdkReady: true, at: session.sdkReadyAt, generation: current };
  }

  function hasOpenSessions() {
    return Object.values(state.sessions).some(session => session.status !== 'ended');
  }

  return {
    stateDir,
    stateFile,
    previewModes: PREVIEW_MODES,
    open,
    get,
    findByFile,
    queueFeedback,
    takeFeedback,
    markSdkReady,
    addAgentReply,
    markVisualEdit(key, state, extra) {
      const session = get(key);
      if (!session) return null;
      setVisualEdit(session, state, extra);
      session.updatedAt = nowIso();
      persist();
      return session.visualEdits;
    },
    end,
    list,
    hasOpenSessions
  };
}

// One-line rendering of a feedback item for the conversation transcript.
function chatLineFor(item) {
  if (item.kind === 'verdict') {
    const label = item.verdict !== 'approve'
      ? 'Requested changes'
      : item.designDigest ? 'Approved the design' : 'Approved the plan';
    return item.text ? `${label}: ${item.text}` : label;
  }
  if (item.kind === 'annotation') {
    const where = item.anchor.snippet || item.anchor.selector;
    return `[${where}] ${item.text}`;
  }
  if (item.kind === 'edits') {
    // item.text already carries summarizeEdit() when the owner left no note.
    return item.text || summarizeEdit(item.changeSet);
  }
  return item.text;
}

module.exports = {
  PREVIEW_MODES,
  canonicalizeArtifactPath,
  createSessionStore,
  normalizeFeedbackItem,
  resolveStateDir,
  sessionKeyFor,
  sessionKeyForRun
};
