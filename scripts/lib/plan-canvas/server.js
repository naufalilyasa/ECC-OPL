'use strict';

/**
 * Plan Canvas loopback server.
 *
 * One detached process serves every open review session: the browser chrome,
 * the rendered artifact, an SSE stream for live updates, and the long-poll
 * endpoint agents block on. Sessions are keyed by canonical artifact path
 * (see sessions.js).
 */

const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const { buildAllowedHostnames, isAllowedHostHeader, isAllowedOrigin } = require('../loopback-guard');
const {
  ALLOWED_ATTACHMENT_MIMES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  persistAttachments
} = require('./verdict-binding');
const { escapeHtml, renderMarkdown } = require('./markdown');
const { artifactSdkJs } = require('./sdk');
const {
  MAX_BATCH,
  VIEWPORTS,
  captureBatch,
  captureOne,
  draftItemsFromPending,
  isValidManifestEntry,
  readManifest,
  resolveEvidenceRoot,
  urlWithReviewContext
} = require('./capture');
const {
  canvasCss,
  canvasClientJs,
  liveBridgeJs,
  renderCanvasHtml,
  renderMarkdownArtifactHtml,
  renderSessionListHtml
} = require('./ui');

const DEFAULT_PORT = 4517;
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_BODY_BYTES = 1024 * 1024;
// How long the "agent is thinking" indicator survives without the agent
// checking back in, before presence decays to the honest queued/waiting.
const DEFAULT_THINKING_STALE_MS = 90 * 1000;
// An explicit typing signal expires faster: it means "a reply is seconds away".
const DEFAULT_TYPING_EXPIRY_MS = 30 * 1000;
// Presence is push-based, so expiring states need a tick to re-broadcast on.
const DEFAULT_PRESENCE_SWEEP_MS = 5 * 1000;
const TYPING_STATES = new Set(['thinking', 'typing', 'idle']);

const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function resolvePort(env = process.env) {
  const value = Number.parseInt(env.ECC_PLAN_CANVAS_PORT || '', 10);
  return Number.isInteger(value) && value >= 0 && value <= 65535 ? value : DEFAULT_PORT;
}

function resolveIdleTimeoutMs(env = process.env) {
  const raw = String(env.ECC_PLAN_CANVAS_IDLE_MS || '').trim().toLowerCase();
  if (raw === '0' || raw === 'off') return 0;
  const value = Number.parseInt(raw, 10);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_IDLE_TIMEOUT_MS;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

// Canvas V2 attachment batches are base64 JSON; allow the 5x10MiB payload
// plus framing overhead, still strictly bounded.
const MAX_ATTACHMENT_BODY_BYTES = MAX_ATTACHMENTS * MAX_ATTACHMENT_BYTES * 2 + 1024 * 1024;

function readAttachmentBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_ATTACHMENT_BODY_BYTES) {
        reject(new Error('attachment batch too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

// Artifact pages render inside a sandboxed iframe (no allow-same-origin) and
// legitimately run CDN scripts (Mermaid) plus inline loaders, so the default
// restrictive CSP cannot apply. A sandbox-only CSP mirrors the iframe
// attribute instead: scripts keep working, but the document gets an opaque
// origin, which neuters direct-navigation abuse of the loopback API (no CORS
// reads, JSON POSTs are preflight-blocked) without changing in-iframe
// behavior. A hostile <meta> CSP in a raw HTML artifact can only narrow this
// further, never loosen it.
const ARTIFACT_CSP = 'sandbox allow-scripts allow-forms allow-popups';

function sendHtml(res, statusCode, html, { csp = true } = {}) {
  const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };
  if (csp === 'artifact') {
    headers['content-security-policy'] = ARTIFACT_CSP;
  } else if (typeof csp === 'string') {
    headers['content-security-policy'] = csp;
  } else if (csp) {
    headers['content-security-policy'] =
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src 'self'";
  }
  res.writeHead(statusCode, headers);
  res.end(html);
}

// Sibling assets have an explicit 64 MiB resource limit (413 above it), separate
// from request-body limits. Reads use at most the sampled size plus one sentinel.
const MAX_ARTIFACT_ASSET_BYTES = 64 * 1024 * 1024;
// Any bytes served as a capture must start like a PNG; the manifest hash alone
// would still let a symlink swap in an arbitrary same-length file.
const CAPTURE_PNG_MAGIC = Buffer.from('89504e470d0a1a0a', 'hex');

function assetReadError(code = 'EARTIFACT_UNSAFE') {
  return Object.assign(new Error('Artifact sibling read refused'), { code });
}

function sameAssetIdentity(before, after) {
  return before.dev === after.dev && before.ino === after.ino && before.mode === after.mode;
}

function sameAssetFile(before, after) {
  return after.isFile() && sameAssetIdentity(before, after) && before.size === after.size
    && (before.mtimeNs ?? before.mtimeMs) === (after.mtimeNs ?? after.mtimeMs)
    && (before.ctimeNs ?? before.ctimeMs) === (after.ctimeNs ?? after.ctimeMs);
}

function assetByteLength(stats) {
  if (typeof stats.size !== 'bigint' && !Number.isSafeInteger(stats.size)) throw assetReadError();
  const size = BigInt(stats.size);
  if (size < 0n) throw assetReadError();
  if (size > BigInt(MAX_ARTIFACT_ASSET_BYTES)) throw assetReadError('EARTIFACT_TOO_LARGE');
  return Number(size);
}

function snapshotAssetChain(realTarget) {
  const root = path.parse(realTarget).root;
  const parts = path.relative(root, realTarget).split(path.sep).filter(Boolean);
  const paths = [root];
  for (const part of parts) paths.push(path.join(paths[paths.length - 1], part));
  return paths.map((entryPath, index) => {
    const stats = fs.lstatSync(entryPath, { bigint: true });
    const leaf = index === paths.length - 1;
    if (stats.isSymbolicLink() || !(leaf ? stats.isFile() : stats.isDirectory())) throw assetReadError();
    return { path: entryPath, stats, leaf };
  });
}

function revalidateAssetPath({ baseDir, resolved, realBase, realTarget, chain }) {
  if (fs.realpathSync(baseDir) !== realBase || fs.realpathSync(resolved) !== realTarget) throw assetReadError();
  for (const entry of chain) {
    const current = fs.lstatSync(entry.path, { bigint: true });
    if (current.isSymbolicLink() || !(entry.leaf ? sameAssetFile(entry.stats, current)
      : current.isDirectory() && sameAssetIdentity(entry.stats, current))) throw assetReadError();
  }
}

function readAssetDescriptor(fd, size) {
  const buffer = Buffer.alloc(size + 1);
  let bytes = 0;
  while (bytes < buffer.length) {
    const requested = buffer.length - bytes;
    const count = fs.readSync(fd, buffer, bytes, requested, bytes);
    if (!Number.isInteger(count) || count < 0 || count > requested) throw assetReadError();
    if (count === 0) break;
    bytes += count;
  }
  if (bytes !== size) throw assetReadError();
  return buffer.subarray(0, bytes);
}

// Canonical ancestors are sampled from the filesystem root, not just realBase.
// Revalidation detects observed replacements, but portable pathname operations
// are not atomic openat confinement: repeated swap/restore or same-inode content
// races can evade observations. This helper covers siblings only, not the direct
// session.file read. O_NOFOLLOW protects the leaf only where the flag exists.
function readSiblingAsset(baseDir, resolved) {
  const realBase = fs.realpathSync(baseDir);
  const realTarget = fs.realpathSync(resolved);
  const relative = path.relative(realBase, realTarget);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw assetReadError();
  const chain = snapshotAssetChain(realTarget);
  const expected = chain[chain.length - 1].stats;
  const size = assetByteLength(expected);
  const snapshot = { baseDir, resolved, realBase, realTarget, chain };
  revalidateAssetPath(snapshot);
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
  let fd;
  try {
    fd = fs.openSync(realTarget, flags);
  } catch (error) {
    if (error.code === 'ELOOP' || error.code === 'ENOTDIR') throw assetReadError();
    throw error;
  }
  let primaryError;
  let data;
  try {
    if (!sameAssetFile(expected, fs.fstatSync(fd, { bigint: true }))) throw assetReadError();
    revalidateAssetPath(snapshot);
    data = readAssetDescriptor(fd, size);
    if (!sameAssetFile(expected, fs.fstatSync(fd, { bigint: true }))) throw assetReadError();
    revalidateAssetPath(snapshot);
  } catch (error) {
    primaryError = error;
  } finally {
    try { fs.closeSync(fd); } catch (error) {
      // A close error may mean the fd is already released; never retry it or
      // replace the primary read/validation failure. Close-only failure refuses.
      if (!primaryError) primaryError = error;
    }
  }
  if (primaryError) throw primaryError;
  return { data, realTarget };
}

function createPlanCanvasServer({
  store,
  host = DEFAULT_HOST,
  version = '0.0.0',
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  heartbeatMs = 15000,
  thinkingStaleMs = DEFAULT_THINKING_STALE_MS,
  typingExpiryMs = DEFAULT_TYPING_EXPIRY_MS,
  presenceSweepMs = DEFAULT_PRESENCE_SWEEP_MS,
  onIdleShutdown = null,
  log = () => {}
} = {}) {
  if (!store) throw new Error('createPlanCanvasServer requires a session store');

  const allowedHostnames = buildAllowedHostnames(host);
  const wake = new EventEmitter();
  wake.setMaxListeners(0);
  const sseClients = new Map(); // key -> Set<res>
  const awaitCounts = new Map(); // key -> active long-poll count
  const workingKeys = new Map(); // key -> ms timestamp the agent took feedback
  const typingKeys = new Map(); // key -> ms timestamp the agent signalled composing
  const watchers = new Map(); // key -> fs.FSWatcher
  const lastPresence = new Map(); // key -> last broadcast state, for sweep diffing
  let idleTimer = null;
  let presenceSweep = null;
  let closed = false;

  // --- presence + SSE ---------------------------------------------------

  /**
   * Presence never claims more than the server actually knows:
   *
   *   ended     session is closed
   *   typing    agent signalled it is composing a reply (self-expiring)
   *   thinking  agent took the feedback and is working on it (self-expiring)
   *   listening an `await` long poll is parked on this session right now
   *   queued    feedback is sitting undelivered with nobody listening
   *   waiting   nothing queued, nobody listening
   *
   * `thinking` and `typing` expire on their own so a crashed or distracted
   * agent decays to an honest `queued`/`waiting` instead of spinning forever.
   * The old `working` pill had no expiry and no re-broadcast, so it stuck at
   * "agent working" while nothing at all was listening.
   */
  // The revision the session currently previews. A tab that booted on an older
  // one is told so instead of silently approving a draft it never rendered.
  function currentRevision(key) {
    const session = store.get(key);
    const meta = session && session.previewMeta;
    return meta && typeof meta.revision === 'string' ? meta.revision : null;
  }

  function presenceFor(key, now = Date.now()) {
    const session = store.get(key);
    if (!session || session.status === 'ended') return 'ended';
    const typingAt = typingKeys.get(key);
    if (typingAt !== undefined && now - typingAt < typingExpiryMs) return 'typing';
    const workingAt = workingKeys.get(key);
    if (workingAt !== undefined && now - workingAt < thinkingStaleMs) return 'thinking';
    if ((awaitCounts.get(key) || 0) > 0) return 'listening';
    return session.pendingFeedback && session.pendingFeedback.length > 0 ? 'queued' : 'waiting';
  }

  // Lifecycle of the submitted visual change set, in the inspector's words.
  // `applying` is derived: the agent is thinking after draining the change set.
  function visualEditFor(key) {
    const session = store.get(key);
    const visual = session && session.visualEdits;
    if (!visual) return null;
    const state = visual.state === 'submitted' && presenceFor(key) === 'thinking' ? 'applying' : visual.state;
    return { state, changeSetId: visual.changeSetId || null };
  }

  function broadcast(key, event, payload) {
    const clients = sseClients.get(key);
    if (!clients) return;
    const frameText = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of clients) client.write(frameText);
  }

  function broadcastPresence(key) {
    const state = presenceFor(key);
    lastPresence.set(key, state);
    // The revision travels with presence so a tab that booted on an older
    // preview can raise its stale banner without a reload.
    broadcast(key, 'presence', { state, revision: currentRevision(key), visualEdit: visualEditFor(key) });
  }

  // Re-broadcast only where an expiry actually changed the answer, so an
  // untouched canvas sees the thinking bubble clear itself.
  function sweepPresence() {
    for (const key of sseClients.keys()) {
      const state = presenceFor(key);
      if (lastPresence.get(key) !== state) broadcastPresence(key);
    }
  }

  function startPresenceSweep() {
    if (presenceSweep || !presenceSweepMs) return;
    presenceSweep = setInterval(sweepPresence, presenceSweepMs);
    if (presenceSweep.unref) presenceSweep.unref();
  }

  // The agent is off working on this feedback batch; start the thinking clock.
  function markThinking(key) {
    workingKeys.set(key, Date.now());
    typingKeys.delete(key);
  }

  // A reply landed (or the agent picked the session back up): stop pretending.
  function clearAgentActivity(key) {
    workingKeys.delete(key);
    typingKeys.delete(key);
  }

  function connectionCount() {
    let total = 0;
    for (const clients of sseClients.values()) total += clients.size;
    for (const count of awaitCounts.values()) total += count;
    return total;
  }

  function armIdleTimer() {
    if (!idleTimeoutMs || closed) return;
    if (connectionCount() > 0) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (connectionCount() === 0 && !closed) {
        log('[plan-canvas] idle timeout reached, shutting down');
        if (onIdleShutdown) onIdleShutdown();
      }
    }, idleTimeoutMs);
    if (idleTimer.unref) idleTimer.unref();
  }

  function noteConnectionOpened() {
    clearTimeout(idleTimer);
  }

  function noteConnectionClosed() {
    armIdleTimer();
  }

  // --- artifact watching --------------------------------------------------

  function watchSession(session) {
    if (watchers.has(session.key)) return;
    const dir = path.dirname(session.file);
    const base = path.basename(session.file);
    let debounce = null;
    try {
      const watcher = fs.watch(dir, (eventType, filename) => {
        if (filename && filename !== base) return;
        clearTimeout(debounce);
        debounce = setTimeout(() => broadcast(session.key, 'reload', {}), 150);
      });
      watcher.on('error', () => watchers.delete(session.key));
      watchers.set(session.key, watcher);
    } catch {
      // Watching is best-effort; manual reload still works.
    }
  }

  function unwatchSession(key) {
    const watcher = watchers.get(key);
    if (watcher) {
      watcher.close();
      watchers.delete(key);
    }
  }

  // --- session actions ------------------------------------------------------

  function endSession(key, endedBy) {
    const session = store.end(key, endedBy);
    if (!session) return null;
    clearAgentActivity(key);
    // An in-flight batch for an ended session has nowhere to write: stop it
    // rather than letting it finish against a dead capture root.
    const holder = captureCancels.get(key);
    if (holder) { holder.stop = true; captureCancels.delete(key); }
    wake.emit(`wake:${key}`);
    broadcast(key, 'ended', { endedBy: session.endedBy });
    broadcastPresence(key);
    unwatchSession(key);
    return session;
  }

  // --- request handlers -------------------------------------------------------

  // --- capture helpers -----------------------------------------------------

  // Only a framework-native preview has an addressable URL. A legacy HTML
  // artifact is rendered from the file itself and is already screenshottable by
  // the browser, so the host capture path deliberately refuses it.
  function captureSessionGuard(session) {
    if (!session || session.status === 'ended') return { status: 404, error: 'session not found or ended' };
    if (session.previewMode !== 'framework-native' || !session.previewUrl) {
      return { status: 409, error: 'capture requires a framework-native preview with a live URL' };
    }
    return null;
  }

  // In-flight batch cancellation, keyed by session. A batch is owner-triggered,
  // so one slot per session is enough.
  const captureCancels = new Map();

  function captureRootFor(session) {
    return resolveEvidenceRoot({ planFile: session.file, workspace: session.workspace });
  }

  // Capture bytes are read through the same confined sibling-asset reader the
  // artifact attachments use. A manifest entry is data, never a path grant, so
  // `file` is ignored and the bytes are re-hashed before they are served.
  function readCaptureBytes(root, entry) {
    if (!isValidManifestEntry(entry)) return { status: 404, error: 'capture not found' };
    let data;
    try {
      ({ data } = readSiblingAsset(root, path.resolve(root, entry.relPath)));
    } catch (error) {
      return error.code === 'EARTIFACT_TOO_LARGE'
        ? { status: 413, error: 'capture exceeds the asset size limit' }
        : { status: 404, error: 'capture file missing' };
    }
    if (data.length < CAPTURE_PNG_MAGIC.length || !data.subarray(0, CAPTURE_PNG_MAGIC.length).equals(CAPTURE_PNG_MAGIC)) {
      return { status: 409, error: 'capture file is not a PNG' };
    }
    if (crypto.createHash('sha256').update(data).digest('hex') !== entry.sha256) {
      return { status: 409, error: 'capture file no longer matches its manifest entry' };
    }
    return { ok: true, data };
  }

  function jsonObject(body) {
    return Boolean(body) && typeof body === 'object' && !Array.isArray(body);
  }

  // Both the byte route and the attach route address a capture the same way.
  function findCapture(root, id) {
    const entry = readManifest(root).captures.find(c => c.id === id);
    return entry ? { root, entry } : null;
  }

  function preparedUrl(session, state, theme) {
    const meta = session.previewMeta || {};
    return urlWithReviewContext(session.previewUrl, {
      state,
      theme,
      stateParam: meta.stateParam || 'state',
      themeParam: meta.themeParam || 'theme'
    });
  }

  // A state the adapter did not declare is not a state this session can show.
  // Declaring it with a null value means the same thing: unavailable, not
  // silently replaced with the default render.
  function stateAvailability(session, state) {
    if (!state) return { ok: true, value: null };
    const declared = (session.previewMeta && session.previewMeta.states) || null;
    if (!declared) {
      return { ok: false, error: `preview did not declare content states; cannot render "${state}"` };
    }
    const entry = declared.find(s => s.id === state);
    if (!entry) return { ok: false, error: `state "${state}" is not declared by this preview` };
    if (entry.value === null) return { ok: false, error: `state "${state}" is declared unavailable for this section` };
    return { ok: true, value: entry.value || entry.id };
  }

  function prepareCapture(session, body) {
    const mode = ['viewport', 'full', 'element'].includes(body.mode) ? body.mode : 'viewport';
    const source = body.source === 'visual-draft' ? 'visual-draft' : 'source-rendered';
    const viewport = body.viewport || 'desktop-1440';
    if (!VIEWPORTS.some(v => v.id === viewport)) {
      return { status: 400, error: `unknown viewport: ${viewport}` };
    }
    const stateCheck = stateAvailability(session, body.state || null);
    if (!stateCheck.ok) return { status: 409, error: stateCheck.error };
    // A theme the preview never declared would silently render the default one,
    // which is exactly the substitution this capture path must not do.
    const themes = (session.previewMeta && session.previewMeta.themes) || null;
    if (body.theme) {
      if (!themes) return { status: 409, error: `preview did not declare themes; cannot render "${body.theme}"` };
      if (!themes.includes(body.theme)) return { status: 409, error: `theme "${body.theme}" is not declared by this preview` };
    }
    if (mode === 'element' && !(typeof body.selector === 'string' && body.selector)) {
      return { status: 400, error: 'element capture requires a selector' };
    }
    const meta = session.previewMeta || {};
    return {
      options: {
        url: preparedUrl(session, stateCheck.value, body.theme || null),
        mode,
        viewport,
        state: body.state || null,
        theme: body.theme || null,
        selector: typeof body.selector === 'string' ? body.selector : null,
        source,
        draftOverrides: source === 'visual-draft' ? draftItemsFromPending(body.draftOverrides) : [],
        evidenceRoot: captureRootFor(session),
        section: meta.section || null,
        revision: meta.revision || null
      }
    };
  }

  // Batch is owner-triggered only: every combination is explicit in the body,
  // bounded, and the original preview is re-selected afterwards by the client.
  function expandBatch(session, body) {
    const axis = value => (Array.isArray(value) ? value.filter(v => typeof v === 'string') : []);
    const pick = (value, fallback) => { const list = axis(value); return list.length ? list : fallback; };
    // Bound each axis before iterating it: the product check below comes too
    // late for a request that sends a hundred thousand entries per axis.
    for (const list of [body.viewports, body.states, body.themes, body.modes]) {
      if (Array.isArray(list) && list.length > MAX_BATCH) {
        return { status: 400, error: `batch list exceeds the ${MAX_BATCH} capture limit` };
      }
    }
    const viewports = pick(body.viewports, ['desktop-1440']);
    const states = pick(body.states, [null]);
    const themes = pick(body.themes, [null]);
    const modes = pick(body.modes, ['viewport']);
    for (const v of viewports) {
      if (!VIEWPORTS.some(p => p.id === v)) return { status: 400, error: `unknown viewport: ${v}` };
    }
    for (const m of modes) {
      if (!['viewport', 'full', 'element'].includes(m)) return { status: 400, error: `unknown capture mode: ${m}` };
    }
    // Theme and element preconditions are checked once for the whole grid.
    // Checking them per item and dropping the failures silently is how a batch
    // came back "complete" while most of the requested combinations were gone.
    const declaredThemes = (session.previewMeta && session.previewMeta.themes) || null;
    for (const theme of themes) {
      if (!theme) continue;
      if (!declaredThemes) return { status: 409, error: `preview did not declare themes; cannot render "${theme}"` };
      if (!declaredThemes.includes(theme)) return { status: 409, error: `theme "${theme}" is not declared by this preview` };
    }
    for (const s of states) {
      const check = stateAvailability(session, s);
      if (!check.ok) return { status: 409, error: check.error };
    }
    const total = viewports.length * states.length * themes.length * modes.length;
    if (total > MAX_BATCH) {
      return { status: 400, error: `batch of ${total} exceeds the ${MAX_BATCH} capture limit` };
    }
    if (modes.includes('element') && !(typeof body.selector === 'string' && body.selector)) {
      return { status: 400, error: 'element capture requires a selector' };
    }
    const items = [];
    for (const viewport of viewports) {
      for (const state of states) {
        for (const theme of themes) {
          for (const mode of modes) {
            const prepared = prepareCapture(session, {
              mode, viewport, state, theme, source: body.source,
              draftOverrides: body.draftOverrides,
              selector: body.selector
            });
            if (prepared.error) return { status: prepared.status || 400, error: prepared.error };
            items.push(Object.assign({ combo: { viewport, state, theme, mode } }, prepared.options));
          }
        }
      }
    }
    return { items };
  }

  async function handleApi(req, res, url) {
    const { pathname } = url;

    if (req.method === 'POST' && pathname === '/api/sessions') {
      const body = await readJsonBody(req);
      if (!body.file || typeof body.file !== 'string') {
        return sendJson(res, 400, { error: 'file is required' });
      }
      if (!fs.existsSync(path.resolve(body.file))) {
        return sendJson(res, 404, { error: `artifact not found: ${body.file}` });
      }
      // Reject an unknown mode here rather than letting the store ignore it and
      // silently open a session nobody can approve.
      if (body.previewMode !== undefined && body.previewMode !== null
        && !store.previewModes.has(body.previewMode)) {
        return sendJson(res, 400, { error: `unknown previewMode: ${body.previewMode}` });
      }
      if (body.previewMode === 'framework-native') {
        const meta = body.previewMeta;
        const HEX64 = /^[0-9a-f]{64}$/;
        const complete = meta && typeof meta.section === 'string' && meta.section
          && typeof meta.revision === 'string' && meta.revision
          // typeof first: HEX64.test() would stringify a 1-element array and pass.
          && typeof meta.revisionDigest === 'string' && HEX64.test(meta.revisionDigest)
          && typeof meta.designDigest === 'string' && HEX64.test(meta.designDigest);
        if (!complete) {
          return sendJson(res, 400, { error: 'framework-native requires previewMeta.section, .revision and 64-hex revisionDigest/designDigest' });
        }
      }
      const { session, refused, reused, ownedByOther } = store.open(body.file, {
        reopen: Boolean(body.reopen),
        target: typeof body.target === 'string' ? body.target : null,
        sessionDir: typeof body.sessionDir === 'string' ? body.sessionDir : null,
        workspace: typeof body.workspace === 'string' ? body.workspace : null,
        previewMode: typeof body.previewMode === 'string' ? body.previewMode : null,
        previewUrl: typeof body.previewUrl === 'string' ? body.previewUrl : null,
        previewMeta: body.previewMeta && typeof body.previewMeta === 'object' ? body.previewMeta : null,
        editMode: body.editMode === true,
        owner: body.owner && typeof body.owner === 'object' ? body.owner : null
      });
      if (ownedByOther) {
        return sendJson(res, 409, {
          status: 'owned-by-other',
          key: session.key,
          owner: session.owner,
          next_step: 'Another design-build run owns this Canvas. Do not take it over; use --reopen only if the owner asks.',
        });
      }
      if (refused) {
        return sendJson(res, 409, {
          status: 'user-ended',
          key: session.key,
          next_step: 'The user ended this review from the browser. Do not reopen it unless they ask; pass reopen:true when they do.'
        });
      }
      watchSession(session);
      broadcastPresence(session.key);
      return sendJson(res, 200, {
        status: 'open',
        key: session.key,
        file: session.file,
        url: `/canvas/${session.key}`,
        reused: Boolean(reused)
      });
    }

    if (req.method === 'GET' && pathname === '/api/sessions') {
      return sendJson(res, 200, { sessions: store.list() });
    }

    // --- screenshot capture -------------------------------------------------
    // The canvas never rasterises the preview in the browser: it is a
    // cross-origin iframe. Capture therefore replays the reviewed URL in the
    // host-side Playwright browser the design-build evidence scripts already
    // use, and stores bytes beside the work item's other evidence.
    const captureMatch = pathname.match(/^\/api\/session\/([a-f0-9]{12})\/capture$/);
    if (req.method === 'POST' && captureMatch) {
      const session = store.get(captureMatch[1]);
      const guard = captureSessionGuard(session);
      if (guard) return sendJson(res, guard.status, { error: guard.error });
      const body = await readJsonBody(req);
      if (!jsonObject(body)) return sendJson(res, 400, { error: 'request body must be a JSON object' });
      const prepared = prepareCapture(session, body);
      if (prepared.error) return sendJson(res, prepared.status, { error: prepared.error });
      const result = await captureOne(prepared.options);
      return sendJson(res, result.ok ? 200 : 422, result);
    }

    const batchMatch = pathname.match(/^\/api\/session\/([a-f0-9]{12})\/capture-batch$/);
    if (req.method === 'POST' && batchMatch) {
      const key = batchMatch[1];
      const session = store.get(key);
      const guard = captureSessionGuard(session);
      if (guard) return sendJson(res, guard.status, { error: guard.error });
      // One owner-triggered batch per session: two concurrent batches would
      // write the same manifest from two processes and interleave their
      // cancellation holders.
      if (captureCancels.has(session.key)) {
        return sendJson(res, 409, { error: 'a capture batch is already running for this session' });
      }
      const body = await readJsonBody(req);
      if (!jsonObject(body)) return sendJson(res, 400, { error: 'request body must be a JSON object' });
      const combos = expandBatch(session, body);
      if (combos.error) return sendJson(res, combos.status, { error: combos.error });
      const holder = { stop: false };
      captureCancels.set(session.key, holder);
      try {
        const result = await captureBatch(combos.items, () => holder.stop);
        return sendJson(res, 200, result);
      } finally {
        if (captureCancels.get(session.key) === holder) captureCancels.delete(session.key);
      }
    }

    // Cancellation is per session: a batch is owner-triggered and one at a time.
    const cancelMatch = pathname.match(/^\/api\/session\/([a-f0-9]{12})\/capture-cancel$/);
    if (req.method === 'POST' && cancelMatch) {
      const holder = captureCancels.get(cancelMatch[1]);
      if (holder) holder.stop = true;
      return sendJson(res, 200, { ok: true, cancelling: Boolean(holder) });
    }

    const listMatch = pathname.match(/^\/api\/session\/([a-f0-9]{12})\/captures$/);
    if (req.method === 'GET' && listMatch) {
      const session = store.get(listMatch[1]);
      const guard = captureSessionGuard(session);
      if (guard) return sendJson(res, guard.status, { error: guard.error });
      const root = captureRootFor(session);
      const manifest = readManifest(root);
      return sendJson(res, 200, {
        root,
        captures: manifest.captures.map(c => ({
          ...c,
          href: `/api/session/${session.key}/captures/${c.id}`,
          // An absolute path is only useful to the agent, which already knows
          // the work item; the browser never needs it.
          file: undefined
        }))
      });
    }

    const fileMatch = pathname.match(/^\/api\/session\/([a-f0-9]{12})\/captures\/(cap-[a-f0-9]{12})$/);
    if (req.method === 'GET' && fileMatch) {
      const session = store.get(fileMatch[1]);
      const guard = captureSessionGuard(session);
      if (guard) return sendJson(res, guard.status, { error: guard.error });
      const found = findCapture(captureRootFor(session), fileMatch[2]);
      if (!found) return sendJson(res, 404, { error: 'capture not found' });
      const read = readCaptureBytes(found.root, found.entry);
      if (!read.ok) return sendJson(res, read.status, { error: read.error });
      res.writeHead(200, {
        'content-type': 'image/png',
        'content-length': String(read.data.length),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      });
      return res.end(read.data);
    }

    const attachMatch = pathname.match(/^\/api\/session\/([a-f0-9]{12})\/captures\/(cap-[a-f0-9]{12})\/attach$/);
    if (req.method === 'POST' && attachMatch) {
      const session = store.get(attachMatch[1]);
      const guard = captureSessionGuard(session);
      if (guard) return sendJson(res, guard.status, { error: guard.error });
      const found = findCapture(captureRootFor(session), attachMatch[2]);
      if (!found) return sendJson(res, 404, { error: 'capture not found' });
      const read = readCaptureBytes(found.root, found.entry);
      if (!read.ok) return sendJson(res, read.status, { error: read.error });
      // Honour the workspace-relative attachment directory the agent chose for
      // this session, the way POST /api/attachments does.
      const workspace = path.resolve(session.workspace || path.dirname(session.file));
      const target = session.sessionDir ? path.resolve(session.sessionDir) : path.dirname(session.file);
      if (target !== workspace && !target.startsWith(workspace + path.sep)) {
        return sendJson(res, 403, { error: 'sessionDir must be within workspace' });
      }
      // Reuse the Canvas V2 attachment transport so the agent picks the file up
      // from the same place every other conversation attachment lands.
      try {
        const files = persistAttachments(target, [{ mime: 'image/png', data: read.data }]);
        return sendJson(res, 200, { ok: true, files });
      } catch (error) {
        return sendJson(res, 400, { error: error.code || error.message });
      }
    }

    if (req.method === 'GET' && pathname === '/api/await') {
      const keyParam = url.searchParams.get('key');
      const file = url.searchParams.get('file');
      if (keyParam && !/^[a-f0-9]{12}$/.test(keyParam)) return sendJson(res, 400, { error: 'invalid session key' });
      if (!keyParam && !file) return sendJson(res, 400, { error: 'key or file query parameter is required' });
      const session = keyParam ? store.get(keyParam) : store.findByFile(file);
      if (!session) return sendJson(res, 200, { status: 'missing' });
      const key = session.key;
      const timeoutRaw = url.searchParams.get('timeoutMs');
      const timeoutMs = timeoutRaw === null ? null : Math.max(0, Number.parseInt(timeoutRaw, 10) || 0);

      const first = store.takeFeedback(key);
      if (first.status !== 'waiting') {
        if (first.status === 'feedback') markThinking(key);
        broadcastPresence(key);
        return sendJson(res, 200, first);
      }

      // Long poll: hold the request open until feedback or session end.
      noteConnectionOpened();
      awaitCounts.set(key, (awaitCounts.get(key) || 0) + 1);
      clearAgentActivity(key);
      broadcastPresence(key);

      let settled = false;
      let heartbeat = null;
      let waitTimer = null;
      const finish = payload => {
        if (settled) return;
        settled = true;
        cleanup();
        if (payload) {
          if (payload.status === 'feedback') markThinking(key);
          res.end(JSON.stringify(payload));
        }
        broadcastPresence(key);
        noteConnectionClosed();
      };
      const onWake = () => {
        const result = store.takeFeedback(key);
        if (result.status !== 'waiting') finish(result);
      };
      // Settle held polls on shutdown so server.close() can complete; the
      // CLI tells agents to simply re-run await.
      const onServerClose = () =>
        finish({ status: 'waiting', note: 'canvas server is shutting down; re-run await' });
      const cleanup = () => {
        wake.removeListener(`wake:${key}`, onWake);
        wake.removeListener('server-close', onServerClose);
        clearInterval(heartbeat);
        clearTimeout(waitTimer);
        awaitCounts.set(key, Math.max(0, (awaitCounts.get(key) || 1) - 1));
      };

      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      // Leading whitespace keeps the connection visibly alive without
      // corrupting the JSON payload written at the end.
      res.write(' ');
      heartbeat = setInterval(() => {
        if (!settled) res.write(' ');
      }, heartbeatMs);
      if (timeoutMs !== null) {
        waitTimer = setTimeout(() => finish({ status: 'waiting' }), timeoutMs);
      }
      wake.on(`wake:${key}`, onWake);
      wake.once('server-close', onServerClose);
      req.on('close', () => finish(null));
      return undefined;
    }

    if (req.method === 'POST' && pathname === '/api/end') {
      const body = await readJsonBody(req);
      if (!body.file || typeof body.file !== 'string') {
        return sendJson(res, 400, { error: 'file is required' });
      }
      const session = store.findByFile(body.file);
      if (!session) return sendJson(res, 404, { error: 'no session for that file' });
      endSession(session.key, 'agent');
      return sendJson(res, 200, { status: 'ended', endedBy: 'agent' });
    }

    if (req.method === 'POST' && pathname === '/api/attachments') {
      const body = await readAttachmentBody(req);
      // Bind every attachment write to a live session and confine sessionDir
      // to that session's workspace. An unauthenticated client must not be able
      // to create arbitrary directories on the host.
      if (!body.sessionKey || typeof body.sessionKey !== 'string') {
        return sendJson(res, 400, { error: 'sessionKey is required' });
      }
      const session = store.get(body.sessionKey);
      if (!session || session.status === 'ended') {
        return sendJson(res, 404, { error: 'session not found or ended' });
      }
      if (!body.sessionDir || typeof body.sessionDir !== 'string') {
        return sendJson(res, 400, { error: 'sessionDir is required' });
      }
      const resolvedWorkspace = path.resolve(session.workspace || path.dirname(session.file));
      const resolvedSessionDir = path.resolve(body.sessionDir);
      if (resolvedSessionDir !== resolvedWorkspace
        && !resolvedSessionDir.startsWith(resolvedWorkspace + path.sep)) {
        return sendJson(res, 403, { error: 'sessionDir must be within workspace' });
      }
      const items = Array.isArray(body.items)
        ? body.items.map(item => item && typeof item.data === 'string' && Object.hasOwn(ALLOWED_ATTACHMENT_MIMES, item.mime)
          ? { mime: item.mime, data: Buffer.from(item.data, 'base64') }
          : null)
        : [];
      if (items.some(item => item === null)) {
        return sendJson(res, 400, { error: 'invalid attachment item' });
      }
      try {
        const stored = persistAttachments(resolvedSessionDir, items);
        return sendJson(res, 200, { status: 'stored', files: stored });
      } catch (error) {
        return sendJson(res, 400, { error: error.code || error.message });
      }
    }

    const sessionMatch = pathname.match(/^\/api\/session\/([a-f0-9]{12})\/(feedback|end|reply|typing|sdk-ready)$/);
    if (sessionMatch && req.method === 'POST') {
      const [, key, action] = sessionMatch;
      const session = store.get(key);
      if (!session) return sendJson(res, 404, { error: 'unknown session' });

      if (action === 'sdk-ready') {
        // Reported by the chrome after the framed app's SDK handshake. It is
        // observability of a real connection, never an approval. The chrome
        // names the preview generation it observed; a stale acknowledgment is
        // refused instead of marking the current document ready.
        const body = await readJsonBody(req);
        const marked = store.markSdkReady(key, {
          generation: body && typeof body.generation === 'string' ? body.generation : null
        });
        if (marked.stale) {
          return sendJson(res, 409, { error: 'stale sdk handshake', sdkReady: false, generation: marked.generation });
        }
        broadcast(key, 'sdk-ready', { at: marked.at, generation: marked.generation });
        return sendJson(res, 200, { status: 'ok', sdkReady: true, at: marked.at, generation: marked.generation });
      }

      if (action === 'feedback') {
        const body = await readJsonBody(req);
        const result = store.queueFeedback(key, body.items, { endSession: Boolean(body.endSession) });
        if (!result) return sendJson(res, 409, { error: 'session already ended' });
        wake.emit(`wake:${key}`);
        broadcast(key, 'chat-sync', { chat: store.get(key).chat });
        if (body.endSession) broadcast(key, 'ended', { endedBy: 'user' });
        // A parked `await` takes the batch synchronously on the wake above, so
        // presence is already `thinking` by now; with nobody listening it
        // reports `queued`. Either way the browser must be told, which the
        // original handler never did, leaving a stale pill on screen.
        broadcastPresence(key);
        return sendJson(res, 200, {
          status: 'queued',
          accepted: result.accepted.length,
          // Additive: lets the chrome know exactly which change sets landed so
          // it can clear only those overrides. `accepted` stays a number.
          acceptedIds: result.accepted.map(item =>
            item.clientId || (item.changeSet && item.changeSet.id) || item.id),
          rejected: result.rejected,
          pending: result.pending,
          presence: presenceFor(key),
          visualEdit: visualEditFor(key)
        });
      }

      if (action === 'end') {
        endSession(key, 'user');
        return sendJson(res, 200, { status: 'ended', endedBy: 'user' });
      }

      if (action === 'reply') {
        const body = await readJsonBody(req);
        if (!body.text || typeof body.text !== 'string') {
          return sendJson(res, 400, { error: 'text is required' });
        }
        const entry = store.addAgentReply(key, body.text);
        clearAgentActivity(key);
        broadcast(key, 'chat-sync', { chat: store.get(key).chat });
        broadcastPresence(key);
        return sendJson(res, 200, { status: 'sent', at: entry.at });
      }

      // Agents drive the chat indicator explicitly: `thinking` while they work,
      // `typing` right before a reply lands, `idle` to take the bubble down.
      if (action === 'typing') {
        const body = await readJsonBody(req);
        const state = typeof body.state === 'string' ? body.state : 'typing';
        if (!TYPING_STATES.has(state)) {
          return sendJson(res, 400, { error: `state must be one of: ${[...TYPING_STATES].join(', ')}` });
        }
        if (state === 'idle') clearAgentActivity(key);
        else if (state === 'typing') typingKeys.set(key, Date.now());
        else markThinking(key);
        broadcastPresence(key);
        return sendJson(res, 200, { status: 'ok', presence: presenceFor(key) });
      }
    }

    return sendJson(res, 404, { error: 'not found' });
  }

  function handleEvents(req, res, key) {
    const session = store.get(key);
    if (!session) return sendJson(res, 404, { error: 'unknown session' });
    noteConnectionOpened();
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive'
    });
    res.write(`event: chat-sync\ndata: ${JSON.stringify({ chat: session.chat })}\n\n`);
    res.write(`event: presence\ndata: ${JSON.stringify({ state: presenceFor(key), revision: currentRevision(key), visualEdit: visualEditFor(key) })}\n\n`);
    if (!sseClients.has(key)) sseClients.set(key, new Set());
    sseClients.get(key).add(res);
    lastPresence.set(key, presenceFor(key));
    startPresenceSweep();
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    if (ping.unref) ping.unref();
    req.on('close', () => {
      clearInterval(ping);
      const clients = sseClients.get(key);
      if (clients) {
        clients.delete(res);
        if (clients.size === 0) {
          sseClients.delete(key);
          lastPresence.delete(key);
        }
      }
      noteConnectionClosed();
    });
  }

  // Framework-native sessions render the project's own dev server: the wrapper
  // only frames it (no proxying, so assets/HMR keep their real origin). All
  // preview metadata lives in the canvas top bar; this document stays a bare
  // frame so it never rebuilds the chrome above it. The hint stays visible
  // instead of guessing reachability: a blank frame means the dev server is down.
  function renderLivePreviewHtml(session) {
    const meta = session.previewMeta && typeof session.previewMeta === 'object' ? session.previewMeta : {};
    const label = [meta.section, meta.revision].filter(Boolean).map(String).join(' · ');
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(label || 'Live preview')}</title>
<style>
  html,body{margin:0;height:100%;font-family:ui-sans-serif,system-ui,sans-serif;background:#0f1115;color:#c9ced8}
  body{display:flex;flex-direction:column}
  iframe{flex:1;width:100%;border:0;background:#fff}
  .hint{padding:5px 12px;font-size:11px;color:#6f7a8d;border-top:1px solid #262b36}
</style></head><body>
<iframe id="app-frame" src="${escapeHtml(session.previewUrl)}" title="Live project preview" data-state-param="${escapeHtml(meta.stateParam || 'state')}"
  sandbox="allow-scripts allow-forms allow-popups allow-same-origin"></iframe>
<div class="hint">Blank frame? The project dev server is not running — start it, then reload.</div>
<script src="/live-bridge.js"></script>
</body></html>`;
  }

  function serveArtifact(res, key, assetPath) {
    const session = store.get(key);
    if (!session) return sendHtml(res, 404, '<h1>Unknown session</h1>');

    if (session.previewMode === 'framework-native' && session.previewUrl) {
      // A hand-edited state file can carry a URL that no longer parses. Fall
      // through to the artifact file instead of failing the whole request.
      let origin = null;
      try { origin = new URL(session.previewUrl).origin; } catch { origin = null; }
      if (origin) {
        if (assetPath) return sendHtml(res, 404, '<h1>No sibling assets in live preview mode</h1>');
        return sendHtml(res, 200, renderLivePreviewHtml(session), {
          csp: `default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; frame-src ${origin}`
        });
      }
    }

    if (!assetPath) {
      let content;
      try {
        content = fs.readFileSync(session.file, 'utf8');
      } catch {
        return sendHtml(res, 404, `<h1>Artifact missing</h1><p>${escapeHtml(session.file)} no longer exists.</p>`);
      }
      const ext = path.extname(session.file).toLowerCase();
      if (ext === '.md' || ext === '.markdown') {
        const html = renderMarkdownArtifactHtml(renderMarkdown(content), {
          title: path.basename(session.file),
          sdkSrc: '/sdk.js'
        });
        return sendHtml(res, 200, html, { csp: 'artifact' });
      }
      const sdkTag = '<script src="/sdk.js"></script>';
      const injected = content.includes('</body>')
        ? content.replace('</body>', `${sdkTag}\n</body>`)
        : `${content}\n${sdkTag}`;
      return sendHtml(res, 200, injected, { csp: 'artifact' });
    }

    // Sibling assets resolve relative to the artifact's directory and must
    // stay confined to it. The prefix check alone is insufficient: a symlink
    // inside the directory can point outside it, so the check is repeated
    // against the real paths and fails closed when they cannot be resolved.
    const baseDir = path.dirname(session.file);
    const resolved = path.resolve(baseDir, assetPath);
    if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
      return sendJson(res, 403, { error: 'asset path escapes artifact directory' });
    }
    let realTarget;
    let data;
    try {
      ({ data, realTarget } = readSiblingAsset(baseDir, resolved));
    } catch (error) {
      if (error.code === 'EARTIFACT_TOO_LARGE') return sendJson(res, 413, { error: 'asset too large' });
      if (error.code === 'EARTIFACT_UNSAFE') return sendJson(res, 403, { error: 'asset changed or unsafe' });
      return sendJson(res, 404, { error: 'asset not found' });
    }
    // MIME comes from the link/request name first so a symlinked asset keeps
    // the type the page asked for; the target extension is the fallback.
    const type = CONTENT_TYPES[path.extname(resolved).toLowerCase()]
      || CONTENT_TYPES[path.extname(realTarget).toLowerCase()]
      || 'application/octet-stream';
    const headers = { 'content-type': type, 'cache-control': 'no-store' };
    if (type.startsWith('text/html') || type === 'image/svg+xml') {
      headers['content-security-policy'] = ARTIFACT_CSP;
    }
    res.writeHead(200, headers);
    return res.end(data);
  }

  const server = http.createServer((req, res) => {
    if (!isAllowedHostHeader(req.headers.host, allowedHostnames)) {
      return sendJson(res, 403, { error: 'forbidden host header' });
    }
    if (!isAllowedOrigin(req.headers.origin, allowedHostnames)) {
      return sendJson(res, 403, { error: 'forbidden origin' });
    }
    const url = new URL(req.url, `http://${req.headers.host}`);
    const { pathname } = url;

    Promise.resolve()
      .then(() => {
        if (req.method === 'GET' && pathname === '/health') {
          return sendJson(res, 200, { ok: true, app: 'ecc-plan-canvas', version });
        }
        if (req.method === 'POST' && pathname === '/shutdown') {
          sendJson(res, 200, { status: 'stopping' });
          setImmediate(() => {
            if (onIdleShutdown) onIdleShutdown();
          });
          return undefined;
        }
        if (req.method === 'GET' && pathname === '/') {
          return sendHtml(res, 200, renderSessionListHtml(store.list()));
        }
        if (req.method === 'GET' && pathname === '/canvas.css') {
          res.writeHead(200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-store' });
          return res.end(canvasCss());
        }
        if (req.method === 'GET' && pathname === '/client.js') {
          res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
          return res.end(canvasClientJs());
        }
        if (req.method === 'GET' && pathname === '/sdk.js') {
          res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
          return res.end(artifactSdkJs());
        }
        if (req.method === 'GET' && pathname === '/live-bridge.js') {
          res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
          return res.end(liveBridgeJs());
        }
        const canvasMatch = pathname.match(/^\/canvas\/([a-f0-9]{12})$/);
        if (req.method === 'GET' && canvasMatch) {
          const session = store.get(canvasMatch[1]);
          if (!session) return sendHtml(res, 404, '<h1>Unknown session</h1>');
          return sendHtml(res, 200, renderCanvasHtml(session));
        }
        const eventsMatch = pathname.match(/^\/events\/([a-f0-9]{12})$/);
        if (req.method === 'GET' && eventsMatch) {
          return handleEvents(req, res, eventsMatch[1]);
        }
        const artifactMatch = pathname.match(/^\/artifact\/([a-f0-9]{12})\/(.*)$/);
        if (req.method === 'GET' && artifactMatch) {
          const assetPath = decodeURIComponent(artifactMatch[2]);
          return serveArtifact(res, artifactMatch[1], assetPath || null);
        }
        if (pathname.startsWith('/api/')) {
          return handleApi(req, res, url);
        }
        return sendJson(res, 404, { error: 'not found' });
      })
      .catch(error => {
        if (!res.headersSent) sendJson(res, 400, { error: error.message });
        else res.end();
      });
  });

  function close() {
    closed = true;
    clearTimeout(idleTimer);
    clearInterval(presenceSweep);
    presenceSweep = null;
    lastPresence.clear();
    for (const key of watchers.keys()) unwatchSession(key);
    for (const holder of captureCancels.values()) holder.stop = true;
    captureCancels.clear();
    for (const clients of sseClients.values()) {
      for (const client of clients) client.end();
    }
    sseClients.clear();
    wake.emit('server-close');
    return new Promise((resolve, reject) => {
      server.close(error => (error ? reject(error) : resolve()));
      // Browser keep-alive sockets would otherwise hold close() open.
      if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    });
  }

  function listen(port = resolvePort()) {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        armIdleTimer();
        resolve({ port: server.address().port, host });
      });
    });
  }

  return { server, listen, close, presenceFor, sweepPresence, watchSession };
}

module.exports = {
  DEFAULT_HOST,
  DEFAULT_PORT,
  DEFAULT_THINKING_STALE_MS,
  DEFAULT_TYPING_EXPIRY_MS,
  createPlanCanvasServer,
  resolveIdleTimeoutMs,
  resolvePort
};
