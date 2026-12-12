#!/usr/bin/env node
'use strict';

/**
 * Work-item routing for the project-local `.ecc-opl/` engineering workspace.
 *
 * Plain files only. Every path resolves from `process.cwd()` or an explicit
 * `--root`, so this runs inside an application project, not just the ECC repo.
 *
 * Not to be confused with `scripts/work-items.js` (SQLite roadmap CLI).
 *
 *   bind --slug <slug> [--run <id>]  resolve, resume or create, then bind the pointer
 *   bind --id <id>                   bind an existing active item (never reopens)
 *   resolve [--id <id>]              print the bound id or "none"
 *   ensure --slug <slug> [--id <id>] alias of bind (kept for existing callers)
 *   append --workflow <n> --artifact <k> --path <p>
 *          [--run <id>] [--revision <rev>] [--outcome <state>] [--evidence <p>] [--note <n>]
 *          [--event-id <id>] [--plan-sha256 <hex64>] [--supersedes <id>] [--amends <digest>]
 *          [--requirement-id <id>] [--requirement-sha256 <hex64>] [--test-sha256 <hex64>]
 *          [--implementation-sha256 <hex64>]
 *          [--resolved-by <id>] [--scope <label>]
 *   progress [--id <id>]             rebuild progress.json from timeline.jsonl
 *   requirements --plan <p> [--write]  deterministic requirement identity for a plan
 *   validate --event-id <id> [--requirement <p>] [--test <p>] [--implementation <p>]
 *                                    re-validate recorded evidence against current bytes
 *   summary [--id <id>] [--limit <n>] [--decision-limit <n>]
 *                                    read-only workspace summary, or one item with --id
 *   close [--id <id>] [--abandon]    mark closed, clear the pointer, keep the directory
 *   defer [--id <id>]                mark deferred, clear the pointer
 *   reopen [--id <id>]               explicit owner-directed closed/deferred -> active
 *   archive <id> [--force]           move a closed item under archive/
 *   delivery --id <id> --file <json> record provenance only (never acceptance)
 *   delivery --result-commit <sha>   find receipts in work-items and archive
 *
 * Resolution never guesses. `bind --slug` reuses an item only when the slug
 * matches exactly; a different objective always creates a new item. An unknown
 * explicit id is an error, not "none" — a preamble must never treat a failed
 * resolution as a successful binding.
 *
 * Exit: 0 success (including resolve -> "none"), 1 usage/resolution error,
 * 2 filesystem error.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { withStateStoreLock } = require(path.join(__dirname, '..', 'state-store', 'file-lock.js'));
const { approvalMismatch, decisionFacts } = require('../decision-facts');

const WS = '.ecc-opl';
const ITEM_ID_RE = /^WI-\d{8}-\d{3}-[a-z0-9-]+$/;
const MAX_WORKSPACE_ITEMS = 8;
const MAX_WORKSPACE_DECISIONS = 12;
const ARTIFACT_DIRS = [
  'research', 'prd', 'plan', 'implementation', 'review',
  'design', 'e2e', 'audit', 'documentation', 'evidence', 'canvas',
];
const OUTCOMES = ['pass', 'fail', 'blocked', 'pending_approval', 'skipped', 'incomplete', 'partial', 'not_run', 'unsupported'];
const CANONICAL_WORKFLOWS = [
  'plan', 'plan-prd', 'tdd', 'code-review-quick', 'verify', 'e2e', 'security-audit',
  'performance-audit', 'refactor-clean', 'update-docs', 'design-build', 'typography',
  'deep-research', 'work-item', 'question', 'implementation',
];
const WORKFLOW_ALIASES = Object.freeze({
  implement: 'implementation',
  'code-review': 'code-review-quick',
});
const ARTIFACT_KINDS = [
  'plan', 'prd', 'research', 'review', 'report', 'evidence', 'test', 'implementation',
  'approval', 'audit', 'acceptance', 'red', 'green', 'refactor', 'manifest', 'lifecycle',
  'question', 'documentation', 'design', 'e2e',
];
const COMPAT_RUNTIME_SOURCES = Object.freeze([
  { host: 'opencode', source: '.opencode/workflows/active.json' },
  { host: 'antigravity', source: '.agents/ecc-opl/workflows/active.json' },
]);
const COMPAT_CHECK_ROLES = Object.freeze([
  { role: 'helper', files: ['scripts/lib/work-item/work-item.js'] },
  { role: 'lock', files: ['scripts/lib/state-store/file-lock.js'] },
  { role: 'policy', files: ['instructions/ECC-COMMON.md'] },
  { role: 'policy-rules', files: ['rules/ECC-COMMON.md'] },
  { role: 'package', files: ['scripts/package.json'] },
]);

function canonicalWorkflow(name) {
  return Object.prototype.hasOwnProperty.call(WORKFLOW_ALIASES, name) ? WORKFLOW_ALIASES[name] : name;
}

function warn(message) {
  process.stderr.write(`warning: ${message}\n`);
}

class UsageError extends Error {}
class FileError extends Error {}

function root() {
  const flag = argv().root;
  if (!flag) return process.cwd();
  if (!fs.existsSync(flag)) throw new UsageError(`--root does not exist: ${flag}`);
  return path.resolve(flag);
}

function ws(...parts) {
  return path.join(root(), WS, ...parts);
}

function argv() {
  const out = { _: [] };
  const args = process.argv.slice(3);
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i += 1; }
    } else out._.push(a);
  }
  return out;
}

function value(flag, key) {
  const v = flag[key];
  return v && v !== true ? String(v) : null;
}

function itemDir(id) { return ws('work-items', id); }
function archivedDir(id) { return ws('archive', id); }

function assertInsideWorkspace(target, label) {
  const base = ws();
  let realBase;
  let realTarget;
  try {
    realBase = fs.realpathSync(base);
    realTarget = fs.realpathSync(target);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw new FileError(`cannot resolve ${label}: ${error.message}`);
  }
  if (realTarget !== realBase && !realTarget.startsWith(`${realBase}${path.sep}`)) {
    throw new FileError(`${label} escapes the workspace: ${target}`);
  }
}

/** Every read/write path goes through this containment and symlink check. */
function safeItemDir(id) {
  const dir = itemDir(id);
  let stat;
  try { stat = fs.lstatSync(dir); }
  catch (error) {
    if (error.code === 'ENOENT') throw new UsageError(`unknown work item: ${id}`);
    throw new FileError(`cannot stat ${dir}: ${error.message}`);
  }
  if (stat.isSymbolicLink()) throw new FileError(`symlinked item directory rejected: ${id}`);
  assertInsideWorkspace(dir, 'item directory');
  return dir;
}

function assertRealFile(file) {
  try {
    if (fs.lstatSync(file).isSymbolicLink()) {
      throw new FileError(`symlinked work-item file rejected: ${file}`);
    }
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
}

function lockTarget() { return ws('.state'); }

/** The lock file lives inside `.ecc-opl/`; create it before the first bind. */
function ensureWorkspaceDirs() {
  fs.mkdirSync(ws(), { recursive: true });
  fs.mkdirSync(ws('work-items'), { recursive: true });
  assertInsideWorkspace(ws('work-items'), 'work-items directory');
}

function withWorkspaceLock(callback) {
  ensureWorkspaceDirs();
  return withStateStoreLock(lockTarget(), callback);
}

/** A pointer to an archived item is not a binding. */
function readPointer() {
  try {
    const id = fs.readFileSync(ws('active'), 'utf8').trim();
    if (!ITEM_ID_RE.test(id)) return null;
    if (!id || !fs.existsSync(itemDir(id))) return null;
    try { safeItemDir(id); } catch (_unsafe) { return null; }
    return id;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new FileError(`cannot read ${ws('active')}: ${error.message}`);
  }
}

function writePointerRaw(id) {
  try {
    fs.mkdirSync(ws(), { recursive: true });
    for (const sub of ['reports', 'runtime']) fs.mkdirSync(ws(sub), { recursive: true });
    const tmp = `${ws('active')}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${id}\n`);
    fs.renameSync(tmp, ws('active'));
  } catch (error) {
    throw new FileError(`cannot write ${ws('active')}: ${error.message}`);
  }
}

function clearPointerRaw(id) {
  if (readPointer() === id) fs.rmSync(ws('active'), { force: true });
}

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

function rawListIds(dir) {
  try { return fs.readdirSync(dir).filter((n) => n.startsWith('WI-')); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw new FileError(`cannot scan ${dir}: ${error.message}`);
  }
}

function listIds(dir) {
  return rawListIds(dir).filter((n) => ITEM_ID_RE.test(n));
}

/** Ids are unique across active, closed and archived items. */
function nextId(slug) {
  const date = today();
  const taken = new Set([...listIds(ws('work-items')), ...listIds(ws('archive'))]);
  let max = 0;
  for (const name of taken) {
    const m = name.match(/^WI-(\d{8})-(\d{3})-/);
    if (m && `WI-${date}` === `WI-${m[1]}`) max = Math.max(max, Number(m[2]));
  }
  let n = max + 1;
  let id = `WI-${date}-${String(n).padStart(3, '0')}-${slug}`;
  while (taken.has(id)) { n += 1; id = `WI-${date}-${String(n).padStart(3, '0')}-${slug}`; }
  return id;
}

function readManifest(id) {
  const file = path.join(safeItemDir(id), 'manifest.json');
  assertRealFile(file);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new FileError(`manifest is not a JSON object: ${file}`);
    }
    return parsed;
  } catch (error) {
    if (error instanceof FileError) throw error;
    if (error.code === 'ENOENT') throw new UsageError(`unknown work item: ${id}`);
    throw new FileError(`cannot read ${file}: ${error.message}`);
  }
}

/** Workspace scans must report one damaged item without losing the rest. */
function readManifestSafe(id) {
  try {
    return { manifest: readManifest(id), error: null };
  } catch (error) {
    return { manifest: null, error: error.message };
  }
}

function readTimelineSafe(id) {
  try { return { events: readTimeline(id), error: null }; }
  catch (error) { return { events: [], error: `malformed timeline: ${error.message}` }; }
}

/**
 * Execution state is host-owned and session-scoped. It is reported as context,
 * never merged into the UWW lifecycle or treated as approval evidence.
 *
 * Only the known runtime state files are read. A second host's state is shown
 * beside OpenCode's rather than merged, and a disagreement is reported as
 * ambiguous instead of being resolved by preference.
 */
function readRuntimeSource(spec) {
  const file = path.join(root(), spec.source);
  try {
    assertRealFile(file);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      host: spec.host,
      source: spec.source,
      present: true,
      authoritative: false,
      workflow: data.workflow || null,
      phase: data.phase || null,
      workItem: data.workItem || data.workItemId || null,
      updatedAt: data.updatedAt || data.timestamp || null,
      gates: data.gates && typeof data.gates === 'object' ? data.gates : null,
    };
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { host: spec.host, source: spec.source, present: false, authoritative: false };
    }
    return {
      host: spec.host,
      source: spec.source,
      present: true,
      authoritative: false,
      error: `malformed: ${error.message}`,
    };
  }
}

function readRuntimeState() {
  const sources = COMPAT_RUNTIME_SOURCES.map(readRuntimeSource);
  const valid = sources.filter((source) => source.present && !source.error);
  const errored = sources.filter((source) => source.error);
  const primary = sources.find((source) => source.host === 'opencode' && source.present && !source.error)
    || sources.find((source) => source.present && !source.error)
    || sources.find((source) => source.host === 'opencode' && source.present)
    || sources.find((source) => source.present)
    || null;
  const identities = new Set(valid.map((source) => [
    source.workItem || '', source.workflow || '',
  ].join('\u0000')));
  const ambiguous = valid.length > 1 && identities.size > 1;
  let state = 'NOT_RECORDED';
  if (ambiguous) state = 'AMBIGUOUS';
  else if (valid.length) state = 'RECORDED';
  else if (errored.length) state = 'MALFORMED';
  return {
    present: Boolean(primary),
    kind: 'session-only',
    authoritative: false,
    source: primary ? primary.source : COMPAT_RUNTIME_SOURCES[0].source,
    workflow: primary ? primary.workflow : null,
    phase: primary ? primary.phase : null,
    workItem: primary ? primary.workItem : null,
    updatedAt: primary ? primary.updatedAt : null,
    gates: primary ? primary.gates : null,
    ...(primary && primary.error ? { error: primary.error } : {}),
    state,
    ambiguous,
    sources: sources.map(({ gates: _gates, ...source }) => source),
  };
}

/** Hash one installed file without following a symlink or reading a directory. */
function describeInstalledFile(file) {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) return { state: 'unmanaged', actual: null };
    if (!stat.isFile()) return { state: 'unmanaged', actual: null };
    return {
      state: 'file',
      actual: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
    };
  } catch (error) {
    if (error.code === 'ENOENT') return { state: 'missing', actual: null };
    return { state: 'unreadable', actual: null, error: error.message };
  }
}

function readRootPackage() {
  const file = path.join(path.resolve(__dirname, '..', '..', '..'), 'package.json');
  try {
    assertRealFile(file);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_error) {
    return null;
  }
}

/**
 * Read the installer receipt that sits beside the installed helper. A missing
 * receipt is NOT_RECORDED; a damaged one is UNREADABLE. Neither is a failure.
 * Only identity-critical managed files are re-hashed, so the summary stays
 * bounded and never walks arbitrary home content.
 */
function readInstallReceipt(eccRoot) {
  const receipt = 'ecc-install-state.json';
  const receiptPath = path.join(eccRoot, receipt);
  let receiptStat;
  try {
    receiptStat = fs.lstatSync(receiptPath);
  } catch (error) {
    if (error.code === 'ENOENT') return { state: 'NOT_RECORDED', receipt };
    return { state: 'UNREADABLE', receipt, error: error.message };
  }
  if (receiptStat.isSymbolicLink() || !receiptStat.isFile()) {
    return { state: 'UNREADABLE', receipt, error: 'receipt is not a regular file' };
  }
  try {
    const data = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { state: 'UNREADABLE', receipt, error: 'receipt is not a JSON object' };
    }
    return { state: 'RECORDED', receipt, data };
  } catch (error) {
    return { state: 'UNREADABLE', receipt, error: error.message };
  }
}

function compatibilityCheck(spec, operations, targetRoot, eccRoot) {
  const match = operations.find((operation) => {
    if (!operation || typeof operation !== 'object') return false;
    const destination = operation.destinationPath || operation.destination || operation.path;
    if (typeof destination !== 'string' || !destination) return false;
    const relative = path.relative(targetRoot, destination).split(path.sep).join('/');
    return spec.files.includes(relative);
  });
  if (!match) return { role: spec.role, state: 'NOT_RECORDED' };
  const destination = match.destinationPath || match.destination || match.path;
  const relative = path.relative(targetRoot, destination).split(path.sep).join('/');
  const recorded = [match.contentSha256, match.sha256, match.digest]
    .find((value) => typeof value === 'string' && value) || null;
  const described = describeInstalledFile(path.join(eccRoot, relative));
  let checkState = described.state;
  if (described.state === 'file') {
    if (!recorded) checkState = 'NOT_RECORDED';
    else checkState = described.actual === recorded ? 'match' : 'drift';
  }
  return {
    role: spec.role,
    path: relative,
    recorded,
    actual: described.actual,
    state: checkState,
    ...(described.error ? { error: described.error } : {}),
  };
}

function compatibilityTarget(state) {
  const target = state.target && typeof state.target === 'object' && !Array.isArray(state.target)
    ? state.target : {};
  const targetRoot = [target.root, state.targetRoot]
    .find((value) => typeof value === 'string' && value.trim()) || null;
  const source = state.source && typeof state.source === 'object' && !Array.isArray(state.source)
    ? state.source : {};
  return { target, targetRoot, source };
}

function compatibilityReport(base, state, context) {
  const { target, targetRoot, source, operations, eccRoot } = context;
  const checks = COMPAT_CHECK_ROLES
    .map((spec) => compatibilityCheck(spec, operations, targetRoot, eccRoot));
  return {
    ...base,
    state: 'RECORDED',
    target: [target.target, target.id, state.targetId]
      .find((value) => typeof value === 'string' && value) || null,
    eccVersion: (typeof source.repoVersion === 'string' && source.repoVersion) || base.eccVersion,
    manifestVersion: typeof source.manifestVersion === 'number' ? source.manifestVersion : null,
    repoCommit: (typeof source.repoCommit === 'string' && source.repoCommit) || null,
    installedAt: (typeof state.installedAt === 'string' && state.installedAt) || null,
    checks,
    checked: checks.filter((check) => check.state !== 'NOT_RECORDED').length,
    drift: checks.some((check) => ['drift', 'missing', 'unmanaged', 'unreadable'].includes(check.state)),
  };
}

function readInstallCompatibility(pkg = readRootPackage()) {
  const eccRoot = path.resolve(__dirname, '..', '..', '..');
  const receipt = readInstallReceipt(eccRoot);
  const base = {
    state: receipt.state,
    receipt: receipt.receipt,
    target: null,
    eccVersion: pkg && pkg.version ? String(pkg.version) : null,
    manifestVersion: null,
    repoCommit: null,
    installedAt: null,
    checks: [],
    checked: 0,
    drift: false,
    ...(receipt.error ? { error: receipt.error } : {}),
  };
  if (receipt.state !== 'RECORDED') return base;
  try {
    const state = receipt.data;
    const { target, targetRoot, source } = compatibilityTarget(state);
    const operations = Array.isArray(state.operations) ? state.operations : [];
    return compatibilityReport(base, state, {
      target,
      targetRoot: targetRoot || eccRoot,
      source,
      operations,
      eccRoot,
    });
  } catch (error) {
    return { ...base, state: 'UNREADABLE', error: error.message };
  }
}

function nodeVersionSatisfies(required, actual) {
  const match = /^>=\s*(\d+)(?:\.\d+)*$/.exec(String(required || '').trim());
  if (!match) return null;
  return Number(String(actual).split('.')[0]) >= Number(match[1]);
}

/** Advisory compatibility view: installer identity, drift, version, host history. */
function readCompatibility(runtime) {
  const pkg = readRootPackage();
  const install = readInstallCompatibility(pkg);
  const required = pkg && pkg.engines && typeof pkg.engines.node === 'string' && pkg.engines.node
    ? pkg.engines.node : null;
  const actual = process.versions.node;
  return {
    advisory: true,
    readOnly: true,
    runtimeHosts: runtime.sources.filter((source) => source.present).map((source) => source.host),
    ambiguousRuntime: runtime.ambiguous,
    install,
    version: {
      ecc: install.eccVersion || (pkg && pkg.version ? String(pkg.version) : null),
      manifest: install.manifestVersion || null,
      node: {
        required,
        actual,
        satisfied: required ? nodeVersionSatisfies(required, actual) : null,
      },
    },
    hostBehavior: { state: 'NOT_RECORDED' },
  };
}

function writeManifestRaw(id, data) {
  const file = path.join(safeItemDir(id), 'manifest.json');
  assertRealFile(file);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }); } catch (_cleanup) { /* best effort */ }
    throw new FileError(`cannot write ${file}: ${error.message}`);
  }
}

function readTimeline(id) {
  const dir = itemDir(id);
  if (!fs.existsSync(dir)) return [];
  safeItemDir(id);
  const file = path.join(dir, 'timeline.jsonl');
  assertRealFile(file);
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => {
        const parsed = JSON.parse(line);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new SyntaxError('timeline line is not a JSON object');
        }
        return parsed;
      });
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      if (!(error instanceof SyntaxError) || attempt === 2) {
        throw new FileError(`cannot read ${file}: ${error.message}`);
      }
      Atomics.wait(wait, 0, 0, 10);
    }
  }
  return [];
}

function appendEventRaw(id, event) {
  const file = path.join(safeItemDir(id), 'timeline.jsonl');
  assertRealFile(file);
  const line = `${JSON.stringify(event)}\n`;
  try {
    fs.appendFileSync(file, line);
  } catch (error) {
    throw new FileError(`cannot append to ${file}: ${error.message}`);
  }
}

/** Derived, sorted index of observed raw workflow keys. */
function manifestWithWorkflows(id, events) {
  const manifest = readManifest(id);
  const workflows = [...new Set(events.map((event) => event.workflow).filter(Boolean))].sort();
  manifest.workflows = workflows;
  return manifest;
}

function updateManifestWorkflowsRaw(id, additional) {
  const manifest = readManifest(id);
  const existing = Array.isArray(manifest.workflows) ? manifest.workflows : [];
  if (additional && existing.length > 0 && existing.includes('work-item')) {
    const workflows = new Set(existing);
    workflows.add(additional);
    manifest.workflows = [...workflows].sort();
    writeManifestRaw(id, manifest);
    return;
  }
  writeManifestRaw(id, manifestWithWorkflows(id, readTimeline(id)));
}

function assertItemId(id) {
  if (!ITEM_ID_RE.test(String(id))) {
    throw new UsageError(`invalid work item id: ${id}`);
  }
  return id;
}

function requireActiveId(flag) {
  const id = requireId(flag);
  const manifest = readManifest(id);
  if (manifest.status !== 'active') {
    throw new UsageError(`${id} is ${manifest.status}; run reopen --id ${id} before recording work`);
  }
  return id;
}

function requireId(flag) {
  const explicit = value(flag, 'id');
  if (explicit) {
    assertItemId(explicit);
    safeItemDir(explicit);
    return explicit;
  }
  const bound = readPointer();
  if (!bound) throw new UsageError('no active work item (pass --id or run bind first)');
  return bound;
}

/**
 * Writers must never re-resolve identity from the ambient pointer: the pointer
 * is discovery-only, and another session can move it between a `bind` and the
 * write. Readers keep the pointer fallback through `requireId`.
 *
 * Pinning identity does NOT replace the lifecycle guard for SUBSTANTIVE evidence
 * writers (`append`, `requirements --write`): a closed or deferred item must still
 * refuse to record new evidence until an explicit `reopen`, otherwise naming the
 * id explicitly would be a way around the lifecycle rather than a way to target
 * it. Lifecycle transitions themselves (`close`, `defer`, `reopen`, `progress`)
 * take `requirePinnedIdUnchecked`: closing or deferring is the transition, so it
 * must be reachable while the item is not active.
 */
function requirePinnedId(flag, command) {
  const id = requirePinnedIdUnchecked(flag, command);
  const manifest = readManifest(id);
  if (manifest.status !== 'active') {
    throw new UsageError(`${id} is ${manifest.status}; run reopen --id ${id} before recording work`);
  }
  return id;
}

/**
 * Explicit identity without the active-only guard. Lifecycle transitions must be
 * able to name a non-active item: `reopen` un-closes it, `close` retires it (a
 * deferred item must be closable with `--id --abandon` without a forced reopen),
 * `defer` enforces active-only through its own check, and the derived `progress`
 * cache may be rebuilt for a non-active item. Substantive evidence writers
 * (`append`, `requirements --write`) take the guarded `requirePinnedId` above.
 */
function requirePinnedIdUnchecked(flag, command) {
  const explicit = value(flag, 'id');
  if (!explicit) {
    throw new UsageError(
      `${command} requires an explicit --id once a work item is bound; the active pointer is `
      + 'discovery-only and must not retarget a writer.'
    );
  }
  assertItemId(explicit);
  safeItemDir(explicit);
  return explicit;
}

/**
 * Minimal consumer ignore setup. The whole `.ecc-opl/` workspace stays out of
 * Git — every working artifact, manifest, timeline, approval, evidence, archived
 * item and report is local-only.
 * `--ignore-mode local` writes the same rule to `.git/info/exclude` instead,
 * `--ignore-mode none` writes nothing. Never touches an existing .gitignore.
 */
function ensureIgnore() {
  const mode = value(argv(), 'ignore-mode') || 'project';
  if (mode === 'none') return;
  const projectRoot = root();
  const isGit = fs.existsSync(path.join(projectRoot, '.git'));
  if (!isGit) return; // never initialise Git in a non-Git project
  const header = '# Generated by the ECC-OPL work-item helper. Do not edit by hand.';
  // Inside `.ecc-opl/` the rules are already relative; in the repo-wide exclude
  // they must be prefixed or a bare `*` would ignore the whole project. Nothing
  // under `.ecc-opl/` — reports included — is re-exposed to Git.
  const rule = (prefix) => [header, `${prefix}*`, ''].join('\n');
  try {
    if (mode === 'local') {
      const exclude = path.join(projectRoot, '.git', 'info', 'exclude');
      const current = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
      if (!current.includes('.ecc-opl')) {
        fs.mkdirSync(path.dirname(exclude), { recursive: true });
        fs.appendFileSync(exclude, `\n${rule(`${WS}/`)}`);
      }
      return;
    }
    const file = path.join(projectRoot, WS, '.gitignore');
    if (!fs.existsSync(file)) fs.writeFileSync(file, rule(''));
  } catch (error) {
    // Ignore setup is convenience, never a reason to fail a bind.
    process.stderr.write(`warning: could not write ignore rules: ${error.message}\n`);
  }
}

function cmdResolve(flag) {
  const explicit = value(flag, 'id');
  if (explicit) {
    assertItemId(explicit);
    safeItemDir(explicit);
    return explicit;
  }
  return readPointer() || 'none';
}

/** Create the item layout and, for a fresh item, its manifest. */
function materialise(id, slug, options = {}) {
  const dir = itemDir(id);
  try {
    fs.mkdirSync(dir);
    for (const sub of ARTIFACT_DIRS) fs.mkdirSync(path.join(dir, sub), { recursive: true });
    writeManifestRaw(id, {
      id, slug, created: new Date().toISOString(), status: 'active', workflows: [],
      // Only an explicitly declared fixture carries the field; absence means
      // "real item", never a guessed or defaulted false.
      ...(options.fixture ? { fixture: true } : {}),
    });
    appendEventRaw(id, {
      ts: new Date().toISOString(), workflow: 'work-item', artifact: 'manifest',
      path: path.join(dir, 'manifest.json'), note: 'created',
    });
    updateManifestWorkflowsRaw(id, 'work-item');
  } catch (error) {
    if (error.code === 'EEXIST') throw error;
    if (error instanceof FileError) throw error;
    throw new FileError(`cannot create ${dir}: ${error.message}`);
  }
  return id;
}

function reopenRaw(id, note) {
  const manifest = readManifest(id);
  if (manifest.status === 'active') return id;
  const at = new Date().toISOString();
  manifest.status = 'active';
  manifest.reopenedAt = at;
  delete manifest.deferredAt;
  delete manifest.closedAt;
  delete manifest.disposition;
  writeManifestRaw(id, manifest);
  appendEventRaw(id, {
    ts: at, workflow: 'work-item', artifact: 'lifecycle',
    path: itemDir(id), note: note || 'reopened',
  });
  return id;
}

function assertBindable(id) {
  const manifest = readManifest(id);
  if (manifest.status !== 'active') {
    throw new UsageError(
      `${id} is ${manifest.status}; use reopen --id ${id} to resume it deliberately, `
      + 'or bind a different slug for unrelated work',
    );
  }
  return manifest;
}

function cmdBind(flag) {
  const explicit = value(flag, 'id');
  if (explicit) {
    return withWorkspaceLock(() => {
      assertItemId(explicit);
      safeItemDir(explicit);
      assertBindable(explicit);
      updateManifestWorkflowsRaw(explicit);
      writePointerRaw(explicit);
      ensureIgnore();
      return explicit;
    });
  }
  const raw = value(flag, 'slug');
  if (!raw) throw new UsageError('bind requires --slug or --id');
  const slug = raw.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
  if (!slug) throw new UsageError('--slug produced an empty slug');

  return withWorkspaceLock(() => {
    // Exact slug match, including the bound item. A different objective creates
    // a new item rather than attaching to whatever was active last.
    const match = [...listIds(ws('work-items')), ...listIds(ws('archive'))]
      .filter((n) => n.replace(/^WI-\d{8}-\d{3}-/, '') === slug)
      .sort()
      .pop();
    if (match && fs.existsSync(itemDir(match))) {
      safeItemDir(match);
      assertBindable(match);
      updateManifestWorkflowsRaw(match);
      writePointerRaw(match);
      ensureIgnore();
      return match;
    }
    if (match && fs.existsSync(archivedDir(match))) {
      throw new UsageError(`slug "${slug}" belongs to archived item ${match} — archived items are not bindable; start a new item or restore it deliberately`);
    }

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const id = nextId(slug);
      try {
        materialise(id, slug, { fixture: flag.fixture === true });
        writePointerRaw(id);
        ensureIgnore();
        return id;
      } catch (error) {
        if (error.code === 'EEXIST') continue;
        throw error;
      }
    }
    throw new FileError('could not allocate a unique work-item id after 8 attempts');
  });
}

function validateAdditive(flag) {
  const fields = {};
  const eventId = flag['event-id'];
  if (eventId !== undefined) {
    if (eventId === true || !String(eventId).trim()) throw new UsageError('--event-id must not be empty');
    fields.event_id = String(eventId);
  }
  const planSha = flag['plan-sha256'];
  if (planSha !== undefined) {
    if (planSha === true || !/^[0-9a-fA-F]{64}$/.test(String(planSha))) {
      throw new UsageError('--plan-sha256 must be 64 hex characters');
    }
    fields.plan_sha256 = String(planSha);
  }
  const requirementId = flag['requirement-id'];
  if (requirementId !== undefined) {
    if (requirementId === true || !String(requirementId).trim()) {
      throw new UsageError('--requirement-id must not be empty');
    }
    if (/[\r\n]/.test(String(requirementId)) || String(requirementId).length > 128) {
      throw new UsageError('--requirement-id must be one line of at most 128 characters');
    }
    fields.requirement_id = String(requirementId).trim();
  }
  for (const [flagName, fieldName] of [
    ['requirement-sha256', 'requirement_sha256'],
    ['test-sha256', 'test_sha256'],
    ['implementation-sha256', 'implementation_sha256'],
  ]) {
    const digest = flag[flagName];
    if (digest === undefined) continue;
    if (digest === true || !/^[0-9a-fA-F]{64}$/.test(String(digest))) {
      throw new UsageError(`--${flagName} must be 64 hex characters`);
    }
    fields[fieldName] = String(digest).toLowerCase();
  }
  for (const [flagName, fieldName] of [
    ['supersedes', 'supersedes'],
    ['amends', 'amends'],
    ['resolved-by', 'resolved_by'],
    ['scope', 'scope'],
  ]) {
    const v = flag[flagName];
    if (v !== undefined) {
      if (v === true || !String(v).trim()) throw new UsageError(`--${flagName} must not be empty`);
      fields[fieldName] = String(v);
    }
  }
  return fields;
}

function findEventIndexById(events, eventId) {
  return events.findIndex((event) => event.event_id === eventId);
}

/**
 * Reject an unknown, ambiguous or unsafe declared link before the event is
 * written. Lineage only ever points backwards, so a cycle is impossible.
 */
function validateLineage(events, fields, outcome, workflow, artifact) {
  if (fields.event_id && findEventIndexById(events, fields.event_id) >= 0) {
    throw new UsageError(`--event-id "${fields.event_id}" already exists in this item`);
  }
  let targetIndex = -1;
  if (fields.supersedes) {
    targetIndex = findEventIndexById(events, fields.supersedes);
    if (targetIndex < 0) {
      throw new UsageError(`--supersedes references unknown event id: ${fields.supersedes}`);
    }
  }
  if (fields.amends) {
    const matches = [];
    events.forEach((event, index) => {
      if (event.plan_sha256 === fields.amends) matches.push(index);
    });
    if (matches.length === 0) {
      throw new UsageError(`--amends does not match a recorded plan digest: ${fields.amends}`);
    }
    if (targetIndex >= 0) {
      if (events[targetIndex].plan_sha256 !== fields.amends) {
        throw new UsageError('--amends does not match the superseded event plan digest');
      }
    } else if (matches.length === 1) {
      targetIndex = matches[0];
    } else {
      throw new UsageError(`--amends matches ${matches.length} events; add --supersedes to name one`);
    }
  }
  if (targetIndex >= 0) {
    const target = events[targetIndex];
    if (target.outcome === 'pending_approval'
      && (workflow !== target.workflow || artifact !== target.artifact)) {
      throw new UsageError(
        `cannot supersede a pending ${target.workflow}/${target.artifact} approval from `
        + `${workflow}/${artifact}; use the same workflow/artifact or resolve it explicitly`,
      );
    }
    if (fields.scope && target.scope && fields.scope !== target.scope) {
      throw new UsageError(
        `--scope "${fields.scope}" does not match the superseded event scope "${target.scope}"`,
      );
    }
  }
  if (fields.resolved_by) {
    if (outcome !== 'pass') {
      throw new UsageError('--resolved-by requires --outcome pass');
    }
    if (findEventIndexById(events, fields.resolved_by) < 0) {
      throw new UsageError(`--resolved-by references unknown event id: ${fields.resolved_by}`);
    }
  }
  return targetIndex;
}

function cmdAppend(flag) {
  if (!value(flag, 'workflow') || !value(flag, 'artifact') || !value(flag, 'path')) {
    throw new UsageError('append requires --workflow, --artifact and --path');
  }
  const outcome = value(flag, 'outcome');
  if (outcome && !OUTCOMES.includes(outcome)) {
    throw new UsageError(`unknown --outcome "${outcome}" — expected ${OUTCOMES.join('|')}`);
  }
  const workflow = value(flag, 'workflow');
  const artifact = value(flag, 'artifact');
  if (!CANONICAL_WORKFLOWS.includes(workflow) && !Object.prototype.hasOwnProperty.call(WORKFLOW_ALIASES, workflow)) {
    warn(`unknown workflow "${workflow}" — recorded as supplied`);
  }
  if (!ARTIFACT_KINDS.includes(artifact)) {
    warn(`unknown artifact kind "${artifact}" — recorded as supplied`);
  }
  const extra = validateAdditive(flag);
  return withWorkspaceLock(() => {
    const id = requirePinnedId(flag, 'append');
    validateLineage(readTimeline(id), extra, outcome, workflow, artifact);
    appendEventRaw(id, {
      ts: new Date().toISOString(),
      workflow,
      artifact,
      path: value(flag, 'path'),
      ...(value(flag, 'run') ? { run: value(flag, 'run') } : {}),
      ...(value(flag, 'revision') ? { revision: value(flag, 'revision') } : {}),
      ...(outcome ? { outcome } : {}),
      ...(value(flag, 'evidence') ? { evidence: value(flag, 'evidence') } : {}),
      ...(value(flag, 'note') ? { note: value(flag, 'note') } : {}),
      ...extra,
    });
    updateManifestWorkflowsRaw(id, workflow);
    return id;
  });
}

/**
 * Pure rebuild: identical bytes for an unchanged timeline (no wall-clock reads).
 * Outcomes are only ever what an event states; nothing is inferred from the
 * presence of an artifact or the number of events.
 */
function eventKey(event) {
  return [
    event.workflow, event.artifact, event.path || '',
    event.run || '', event.revision || '', event.scope || '', event.plan_sha256 || '',
    // Requirement content and test source are part of the identity: a changed
    // requirement or test cannot silently inherit an earlier execution result.
    event.requirement_sha256 || '', event.test_sha256 || '',
  ].join('\u0000');
}

function newEventState(event) {
  return {
    workflow: event.workflow, artifact: event.artifact, path: event.path,
    ...(event.run ? { run: event.run } : {}),
    ...(event.revision ? { revision: event.revision } : {}),
    ...(event.scope ? { scope: event.scope } : {}),
    ...(event.plan_sha256 ? { planSha256: event.plan_sha256 } : {}),
    ...(event.requirement_id ? { requirementId: event.requirement_id } : {}),
    ...(event.requirement_sha256 ? { requirementSha256: event.requirement_sha256 } : {}),
    ...(event.test_sha256 ? { testSha256: event.test_sha256 } : {}),
    history: [], current: null, resolvedAt: null, resolvedBy: null,
  };
}

function historyEntry(event, index) {
  return {
    index, ts: event.ts, outcome: event.outcome || null, path: event.path,
    ...(event.note ? { note: event.note } : {}),
    ...(event.run ? { run: event.run } : {}),
    ...(event.revision ? { revision: event.revision } : {}),
    ...(event.scope ? { scope: event.scope } : {}),
    ...(event.event_id ? { eventId: event.event_id } : {}),
    ...(event.plan_sha256 ? { planSha256: event.plan_sha256 } : {}),
    ...(event.requirement_id ? { requirementId: event.requirement_id } : {}),
    ...(event.requirement_sha256 ? { requirementSha256: event.requirement_sha256 } : {}),
    ...(event.test_sha256 ? { testSha256: event.test_sha256 } : {}),
  };
}

function applyOutcome(state, event, index) {
  if (!event.outcome) return;
  const prior = state.current;
  state.current = {
    index, outcome: event.outcome, at: event.ts, path: event.path,
    ...(event.note ? { note: event.note } : {}),
    ...(event.run ? { run: event.run } : {}),
    ...(event.revision ? { revision: event.revision } : {}),
    ...(event.scope ? { scope: event.scope } : {}),
    ...(event.plan_sha256 ? { planSha256: event.plan_sha256 } : {}),
    ...(event.event_id ? { eventId: event.event_id } : {}),
  };
  if (event.outcome === 'pass' && prior && prior.outcome !== 'pass') {
    // A generic pass may show that a plan was reviewed, but it is not owner
    // approval. Only an approval artifact can resolve a pending approval.
    if (prior.outcome === 'pending_approval' && event.artifact !== 'approval') {
      state.reviewedAfterPending = {
        index, at: event.ts, by: event.event_id || `event:${index}`,
      };
      state.resolvedAt = null;
      state.resolvedBy = null;
      state.resolutionKind = null;
    } else {
      state.resolvedAt = event.ts;
      state.resolvedBy = event.event_id || `event:${index}`;
      state.resolutionKind = prior.outcome === 'pending_approval' ? 'approval' : 'same-key';
    }
  } else if (event.outcome !== 'pass') {
    state.resolvedAt = null;
    state.resolvedBy = null;
    state.resolutionKind = null;
    state.reviewedAfterPending = null;
  }
}

function collectEventState(events) {
  const workflows = Object.create(null);
  const runs = [];
  const outcomes = Object.create(null);
  const states = new Map();
  const byEventId = new Map();
  const byPlanDigest = new Map();
  const duplicateEventIds = [];

  for (const [index, e] of events.entries()) {
    const wf = workflows[e.workflow]
      || (workflows[e.workflow] = { artifacts: Object.create(null), firstAt: e.ts, lastAt: e.ts, count: 0 });
    (wf.artifacts[e.artifact] || (wf.artifacts[e.artifact] = [])).push(e.path);
    wf.firstAt = e.ts < wf.firstAt ? e.ts : wf.firstAt;
    wf.lastAt = e.ts > wf.lastAt ? e.ts : wf.lastAt;
    wf.count += 1;
    if (e.outcome) outcomes[e.outcome] = (outcomes[e.outcome] || 0) + 1;
    if (e.run) {
      runs.push({
        run: e.run,
        workflow: e.workflow,
        artifact: e.artifact,
        ...(e.revision ? { revision: e.revision } : {}),
        ...(e.outcome ? { outcome: e.outcome } : {}),
        ...(e.evidence ? { evidence: e.evidence } : {}),
        at: e.ts,
      });
    }
    if (e.event_id) {
      if (byEventId.has(e.event_id)) duplicateEventIds.push(e.event_id);
      else byEventId.set(e.event_id, { index, event: e });
    }
    if (e.plan_sha256) {
      if (!byPlanDigest.has(e.plan_sha256)) byPlanDigest.set(e.plan_sha256, []);
      byPlanDigest.get(e.plan_sha256).push({ index, event: e });
    }

    const key = eventKey(e);
    let state = states.get(key);
    if (!state) {
      state = newEventState(e);
      states.set(key, state);
    }
    state.history.push(historyEntry(e, index));
    applyOutcome(state, e, index);
  }
  return { workflows, runs, outcomes, states, byEventId, byPlanDigest, duplicateEventIds };
}

function findLineageTarget(events, collected, index, event, issues) {
  const amends = event.amends || null;
  const supersedes = event.supersedes || null;
  let targetIndex = -1;
  if (supersedes) {
    const hit = collected.byEventId.get(supersedes);
    if (!hit) {
      issues.push({ index, issue: 'unknown supersedes target', eventId: supersedes });
      return null;
    }
    targetIndex = hit.index;
  }
  if (amends) {
    const matches = (collected.byPlanDigest.get(amends) || [])
      .map((hit) => hit.index)
      .filter((i) => i < index);
    if (matches.length === 0) {
      issues.push({ index, issue: 'amends digest has no earlier recorded event', digest: amends });
      return null;
    }
    if (targetIndex >= 0) {
      if (events[targetIndex].plan_sha256 !== amends) {
        issues.push({ index, issue: 'amends digest does not match the superseded event', digest: amends });
        return null;
      }
    } else if (matches.length === 1) {
      targetIndex = matches[0];
    } else {
      issues.push({ index, issue: 'amends digest is ambiguous; name an event id', digest: amends, matches: matches.length });
      return null;
    }
  }
  if (targetIndex < 0 || targetIndex >= index) {
    issues.push({ index, issue: 'lineage must point to an earlier event' });
    return null;
  }
  const target = events[targetIndex];
  if (event.scope && target.scope && event.scope !== target.scope) {
    issues.push({ index, issue: 'lineage scope mismatch', scope: event.scope, targetScope: target.scope });
    return null;
  }
  return { index: targetIndex, event: target };
}

/**
 * A declared successor may retire an older key and, when the digest is
 * verified and the successor passed, resolve a failure. It never inherits a
 * pending approval: the successor has to earn its own approval evidence.
 */
function applyLineage(events, collected) {
  const issues = collected.duplicateEventIds.map((eventId) => ({
    issue: 'duplicate event id', eventId,
  }));
  for (const [index, event] of events.entries()) {
    if (!event.supersedes && !event.amends) continue;
    const target = findLineageTarget(events, collected, index, event, issues);
    if (!target) continue;
    const state = collected.states.get(eventKey(target.event));
    if (!state) continue;
    const digestVerified = !target.event.plan_sha256 || event.amends === target.event.plan_sha256;
    state.supersededAt = event.ts;
    state.supersededBy = {
      index, eventId: event.event_id || null, ts: event.ts, path: event.path,
      outcome: event.outcome || null, digestVerified,
    };
    if (event.outcome === 'pass' && digestVerified
      && state.current && state.current.outcome !== 'pass'
      && state.current.outcome !== 'pending_approval') {
      state.resolvedAt = event.ts;
      state.resolvedBy = event.event_id || `lineage:${index}`;
      state.resolutionKind = 'lineage';
    }
  }
  return issues;
}

/** A declared `resolved_by` retires a failure only; approval still needs an approval artifact. */
function applyResolvedBy(events, collected) {
  for (const [index, event] of events.entries()) {
    if (!event.resolved_by || event.outcome !== 'pass') continue;
    const target = collected.byEventId.get(event.resolved_by);
    if (!target || target.index >= index) continue;
    const state = collected.states.get(eventKey(target.event));
    if (!state || !state.current || state.current.outcome === 'pass') continue;
    if (state.current.outcome === 'pending_approval') {
      if (!(event.artifact === 'approval' && event.outcome === 'pass')) continue;
      const digest = state.planSha256 || state.current.planSha256;
      if (digest && !(event.plan_sha256 === digest || event.amends === digest)) continue;
    }
    state.resolvedAt = event.ts;
    state.resolvedBy = event.event_id || `event:${index}`;
    state.resolutionKind = 'declared';
  }
}

/** A pending approval is cleared only by an approval artifact with the digest. */
function applyApprovals(events, collected) {
  for (const state of collected.states.values()) {
    if (!state.current || state.current.outcome !== 'pending_approval') continue;
    const digest = state.planSha256 || state.current.planSha256;
    if (!digest) continue;
    // AR2-F04: the one approval match, shared with the Explorer and resume.
    const approvalIndex = events.findIndex((event, index) => index > state.current.index
      && !approvalMismatch({
        approval: event,
        plan: { workflow: state.workflow, artifact: state.artifact, scope: state.scope, revision: state.revision },
        planDigest: digest,
        events,
        approvalIndex: index,
      }));
    if (approvalIndex < 0) continue;
    state.resolvedAt = events[approvalIndex].ts;
    state.resolvedBy = events[approvalIndex].event_id || `event:${approvalIndex}`;
    state.resolutionKind = 'approval';
  }
}

function annotateReconciliation(states, events) {
  const passIndex = new Map();
  events.forEach((event, index) => {
    if (event.outcome !== 'pass') return;
    const key = `${event.workflow}\u0000${event.artifact}`;
    if (!passIndex.has(key)) passIndex.set(key, []);
    passIndex.get(key).push(index);
  });
  for (const state of states.values()) {
    if (!state.current || state.current.outcome === 'pass') continue;
    if (state.supersededAt || state.resolvedAt) continue;
    const lastOutcome = [...state.history].reverse().find((h) => h.outcome);
    const candidates = passIndex.get(`${state.workflow}\u0000${state.artifact}`) || [];
    const relatedIndex = candidates.find((i) => i > lastOutcome.index);
    if (relatedIndex === undefined) continue;
    const related = events[relatedIndex];
    state.needsReconciliation = true;
    state.relatedPass = {
      index: relatedIndex, ts: related.ts, path: related.path,
      ...(related.run ? { run: related.run } : {}),
      ...(related.revision ? { revision: related.revision } : {}),
      ...(related.scope ? { scope: related.scope } : {}),
      ...(related.plan_sha256 ? { planSha256: related.plan_sha256 } : {}),
      ...(related.event_id ? { eventId: related.event_id } : {}),
    };
  }
}

function stateLastIndex(state) {
  if (state.current) return state.current.index;
  if (state.history.length) return state.history[state.history.length - 1].index;
  return -1;
}

function latestState(states, predicate) {
  let best = null;
  for (const state of states) {
    if (!predicate(state)) continue;
    if (!best || stateLastIndex(state) > stateLastIndex(best)) best = state;
  }
  return best;
}

function summarizeStates(states) {
  if (!states.length) return 'NOT_RECORDED';
  const active = states.filter((state) => !state.supersededAt);
  const pool = active.length ? active : states;
  const unresolved = pool.filter((state) => state.current && state.current.outcome !== 'pass'
    && !state.resolvedAt && !state.supersededAt);
  const current = unresolved.map((state) => state.current.outcome);
  if (current.includes('blocked')) return 'BLOCKED';
  if (current.includes('fail')) return 'FAILED';
  if (current.includes('incomplete')) return 'INCOMPLETE';
  if (current.includes('pending_approval')) return 'PENDING_APPROVAL';
  if (current.includes('partial')) return 'PARTIAL';
  if (current.includes('not_run')) return 'NOT_RUN';
  if (current.includes('unsupported')) return 'UNSUPPORTED';
  if (pool.some((state) => (state.current && state.current.outcome === 'pass') || state.resolvedAt)) return 'PASSED';
  return 'RECORDED';
}

function planStateName(state, hasApproval) {
  if (state.supersededAt) return 'SUPERSEDED';
  if (hasApproval) return 'APPROVED';
  const outcome = state.current && state.current.outcome;
  if (outcome === 'pending_approval') return 'PENDING_APPROVAL';
  if (outcome === 'fail') return 'FAILED';
  if (outcome === 'blocked') return 'BLOCKED';
  if (outcome === 'pass') return 'REVIEWED';
  return 'UNREVIEWED';
}

function planSummary(states, events) {
  const isPlan = (state) => ['plan', 'plan-prd'].includes(canonicalWorkflow(state.workflow))
    && ['plan', 'prd'].includes(state.artifact);
  const state = latestState(states, (candidate) => isPlan(candidate) && !candidate.supersededAt)
    || latestState(states, isPlan);
  if (!state) return { state: 'NOT_RECORDED', path: null, planSha256: null, approvalEventId: null };
  const digest = state.planSha256
    || (state.current && state.current.planSha256)
    || null;
  const planIndex = state.current ? state.current.index : stateLastIndex(state);
  // AR2-F04: an approval governs only through the shared match - same workflow,
  // scope and plan identity, still in force - not merely a later pass on a digest.
  const approvalIndex = digest ? events.findIndex((event, index) => index > planIndex
    && !approvalMismatch({
      approval: event,
      plan: { workflow: state.workflow, artifact: state.artifact, scope: state.scope, revision: state.revision },
      planDigest: digest,
      events,
      approvalIndex: index,
    })) : -1;
  const approval = approvalIndex >= 0 ? events[approvalIndex] : null;
  const name = planStateName(state, Boolean(approval));
  return {
    state: name,
    path: state.path,
    planSha256: digest,
    approvalEventId: approval ? (approval.event_id || null) : null,
  };
}

function docsSummary(docsStates, changeStates) {
  if (!docsStates.length) return { state: 'NOT_RECORDED' };
  const docsIndex = Math.max(...docsStates.map(stateLastIndex));
  const changeIndex = changeStates.length ? Math.max(...changeStates.map(stateLastIndex)) : -1;
  return docsIndex < changeIndex
    ? { state: 'STALE', lastDocsIndex: docsIndex, lastChangeIndex: changeIndex }
    : { state: 'CURRENT', lastDocsIndex: docsIndex };
}

function auditSummary(states, workflowNames) {
  const names = new Set(workflowNames.map(canonicalWorkflow));
  const matched = states.filter((state) => names.has(canonicalWorkflow(state.workflow)));
  if (!matched.length) return { state: 'NOT_RECORDED', latest: null };
  const state = latestState(matched, () => true);
  return {
    state: summarizeStates(matched),
    latest: {
      at: state.current ? state.current.at : state.history[state.history.length - 1].ts,
      outcome: state.current ? state.current.outcome : null,
      path: state.path,
      ...(state.revision ? { revision: state.revision } : {}),
      ...(state.scope ? { scope: state.scope } : {}),
      ...(state.current && state.current.planSha256 ? { planSha256: state.current.planSha256 } : {}),
    },
  };
}

function deriveLifecycle(manifest, events, collected) {
  const states = [...collected.states.values()];
  const plan = planSummary(states, events);
  const implStates = states.filter((state) => canonicalWorkflow(state.workflow) === 'implementation'
    || state.artifact === 'implementation');
  const tddStates = states.filter((state) => canonicalWorkflow(state.workflow) === 'tdd'
    || ['red', 'green', 'test'].includes(state.artifact));
  const reviewStates = states.filter((state) => ['code-review-quick', 'code-review'].includes(canonicalWorkflow(state.workflow)));
  const verifyStates = states.filter((state) => canonicalWorkflow(state.workflow) === 'verify');
  const e2eStates = states.filter((state) => canonicalWorkflow(state.workflow) === 'e2e');
  const docsStates = states.filter((state) => canonicalWorkflow(state.workflow) === 'update-docs'
    || state.artifact === 'documentation');
  const planStates = states.filter((state) => ['plan', 'plan-prd'].includes(canonicalWorkflow(state.workflow)));
  const implementation = summarizeStates(implStates);
  const tdd = summarizeStates(tddStates);
  const review = summarizeStates(reviewStates);
  const verify = summarizeStates(verifyStates);
  const e2e = summarizeStates(e2eStates);
  const docs = docsSummary(docsStates, [...implStates, ...tddStates, ...planStates]);
  const audits = {
    security: auditSummary(states, ['security-audit']),
    performance: auditSummary(states, ['performance-audit']),
    database: auditSummary(states, ['database', 'database-review', 'database-reviewer']),
    accessibility: auditSummary(states, ['a11y', 'accessibility']),
  };
  const coverage = [];
  const recorded = (value) => value !== 'NOT_RECORDED';
  if (recorded(plan.state) && !recorded(implementation) && !recorded(tdd)) {
    coverage.push({ workflow: 'implementation', state: 'NOT_RECORDED', applicableBecause: 'plan recorded; applicability unconfirmed' });
  }
  if ((recorded(implementation) || recorded(tdd)) && !recorded(review)) {
    coverage.push({ workflow: 'code-review-quick', state: 'NOT_RECORDED', applicableBecause: 'implementation or TDD recorded' });
  }
  if ((recorded(implementation) || recorded(tdd)) && !recorded(verify)) {
    coverage.push({ workflow: 'verify', state: 'NOT_RECORDED', applicableBecause: 'implementation or TDD recorded' });
  }
  if ((recorded(implementation) || recorded(tdd)) && !recorded(docs.state)) {
    coverage.push({ workflow: 'update-docs', state: 'NOT_RECORDED', applicableBecause: 'implementation recorded; user-facing applicability unknown' });
  }
  const lastLifecycle = [...events].reverse()
    .find((event) => event.workflow === 'work-item' && event.artifact === 'lifecycle') || null;
  const status = manifest.status === 'closed' && manifest.disposition === 'abandoned'
    ? 'abandoned' : (manifest.status || 'unknown');
  return {
    status,
    plan,
    implementation,
    tdd,
    review,
    verify,
    e2e,
    docs,
    audits,
    coverage,
    lastCheckpoint: lastLifecycle ? {
      at: lastLifecycle.ts, note: lastLifecycle.note || null, path: lastLifecycle.path || null,
    } : null,
  };
}

function deriveAmendments(events) {
  const amendments = [];
  events.forEach((event, index) => {
    if (!event.amends) return;
    const targetIndex = events.findIndex((candidate, candidateIndex) => (
      candidateIndex < index && candidate.plan_sha256 === event.amends
    ));
    if (targetIndex < 0) return;
    const impacted = [];
    const unknown = [];
    for (let otherIndex = targetIndex + 1; otherIndex < events.length; otherIndex += 1) {
      if (otherIndex === index) continue;
      const other = events[otherIndex];
      const sameScope = !event.scope || !other.scope || event.scope === other.scope;
      if (!sameScope) continue;
      const linked = other.plan_sha256 === event.amends || other.amends === event.amends;
      if (linked) {
        impacted.push({
          index: otherIndex, workflow: other.workflow, artifact: other.artifact,
          path: other.path, outcome: other.outcome || null,
        });
      } else if (!other.scope) {
        unknown.push({
          index: otherIndex, workflow: other.workflow, artifact: other.artifact,
          path: other.path, reason: 'no scope or digest link',
        });
      }
    }
    amendments.push({
      index,
      amends: event.amends,
      scope: event.scope || null,
      at: event.ts,
      targetIndex,
      targetPath: events[targetIndex].path,
      impacted: impacted.slice(0, 20),
      unknown: unknown.slice(0, 20),
      truncated: impacted.length > 20 || unknown.length > 20,
    });
  });
  return amendments;
}

function terminalDecisions(lifecycle, unresolved) {
  if (lifecycle.status === 'closed' || lifecycle.status === 'abandoned') {
    return unresolved > 0
      ? [{ kind: 'closed_with_unresolved', priority: 7, text: `${lifecycle.status} with ${unresolved} unresolved historical record(s)` }]
      : [];
  }
  if (lifecycle.status === 'deferred') {
    return [{ kind: 'deferred', priority: 2, text: 'work item is deferred; owner decision to resume or close' }];
  }
  return null;
}

function planLifecycleDecisions(lifecycle, add) {
  if (lifecycle.plan.state === 'UNREVIEWED') {
    add('unreviewed_plan', 3, `review plan ${lifecycle.plan.path}`, { path: lifecycle.plan.path });
  }
  if (lifecycle.plan.state === 'REVIEWED') {
    add('plan_reviewed_awaiting_approval', 3, `owner approval required for reviewed plan ${lifecycle.plan.path}`, {
      path: lifecycle.plan.path, planSha256: lifecycle.plan.planSha256,
    });
  }
  if (lifecycle.plan.state === 'APPROVED'
    && lifecycle.implementation === 'NOT_RECORDED' && lifecycle.tdd === 'NOT_RECORDED') {
    add('approved_not_started', 4, `start implementation for approved plan ${lifecycle.plan.path}`, {
      path: lifecycle.plan.path, planSha256: lifecycle.plan.planSha256,
    });
  }
  if (lifecycle.tdd === 'INCOMPLETE') {
    add('interrupted_tdd', 3, 'resume or close interrupted TDD');
  }
  if (lifecycle.docs.state === 'STALE') {
    add('stale_docs', 6, 'documentation is older than the recorded change');
  }
}

function deriveDecisions({ pendingApprovals, failures, blockers, incomplete, needsReconciliation, lifecycle }) {
  const unresolved = pendingApprovals.length + failures.length + blockers.length + incomplete.length;
  const terminal = terminalDecisions(lifecycle, unresolved);
  if (terminal) return terminal;
  const decisions = [];
  const add = (kind, priority, text, extra = {}) => decisions.push({ kind, priority, text, ...extra });
  for (const item of pendingApprovals) {
    add('pending_approval', 1, `owner approval required for ${item.workflow}${item.run ? ` run ${item.run}` : ''} (${item.path})`, {
      workflow: item.workflow, path: item.path, planSha256: item.planSha256 || null,
    });
  }
  for (const item of blockers) {
    add('blocker', 2, `resolve blocker: ${item.workflow} ${item.path}`, { workflow: item.workflow, path: item.path });
  }
  for (const item of failures) {
    add('failure', 2, `resolve failure: ${item.workflow} ${item.path}`, { workflow: item.workflow, path: item.path });
  }
  for (const item of incomplete) {
    add('incomplete', 2, `complete interrupted work: ${item.workflow} ${item.path}`, { workflow: item.workflow, path: item.path });
  }
  planLifecycleDecisions(lifecycle, add);
  for (const item of needsReconciliation) {
    add('needs_reconciliation', 3, `reconcile ${item.workflow} ${item.path} with a later pass`, {
      workflow: item.workflow, path: item.path,
    });
  }
  for (const item of lifecycle.coverage) {
    add('workflow_not_recorded', 5, `${item.workflow} NOT_RECORDED (${item.applicableBecause})`, {
      workflow: item.workflow,
    });
  }
  decisions.sort((a, b) => a.priority - b.priority || a.text.localeCompare(b.text));
  return decisions;
}

// AR2-04: a derived summary decision states its own applicability. A terminal
// item's unresolved history is reported, every live decision is pending.
const DECISION_APPLICABILITY = Object.freeze({ closed_with_unresolved: 'reported' });

function summaryDecisionFacts(entry) {
  return decisionFacts(entry, null, DECISION_APPLICABILITY[entry.kind] ?? 'pending');
}

function projectProgress(id, events, collected, manifest) {
  const { workflows, runs, outcomes, states } = collected;
  const allStates = [...states.values()];
  for (const [name, wf] of Object.entries(workflows)) {
    wf.states = allStates.filter((state) => state.workflow === name);
  }
  const current = allStates.filter((state) => state.current).map((state) => state.current);
  const needsReconciliation = allStates
    .filter((state) => state.needsReconciliation)
    .map((state) => ({
      workflow: state.workflow, artifact: state.artifact, path: state.path,
      ...(state.run ? { run: state.run } : {}),
      ...(state.revision ? { revision: state.revision } : {}),
      ...(state.scope ? { scope: state.scope } : {}),
      ...(state.current.planSha256 ? { planSha256: state.current.planSha256 } : {}),
      outcome: state.current.outcome, at: state.current.at, relatedPass: state.relatedPass,
    }));
  const currentOutcomes = Object.create(null);
  for (const c of current) currentOutcomes[c.outcome] = (currentOutcomes[c.outcome] || 0) + 1;
  const currentOnly = (outcome) => allStates
    .filter((state) => state.current && state.current.outcome === outcome
      && !state.supersededAt && !state.resolvedAt)
    .map((state) => ({
      workflow: state.workflow, artifact: state.artifact, path: state.path,
      ...(state.run ? { run: state.run } : {}),
      ...(state.revision ? { revision: state.revision } : {}),
      ...(state.scope ? { scope: state.scope } : {}),
      ...(state.current.planSha256 ? { planSha256: state.current.planSha256 } : {}),
      at: state.current.at,
      ...(state.current.note ? { note: state.current.note } : {}),
      ...(state.needsReconciliation ? { needsReconciliation: true } : {}),
    }));
  const pendingApprovals = currentOnly('pending_approval');
  const blockers = currentOnly('blocked');
  const failures = currentOnly('fail');
  const incomplete = currentOnly('incomplete');
  const historicalPending = allStates
    .filter((state) => state.reviewedAfterPending
      || (state.current && state.current.outcome === 'pending_approval' && state.supersededAt))
    .map((state) => ({
      workflow: state.workflow, artifact: state.artifact, path: state.path,
      ...(state.run ? { run: state.run } : {}),
      ...(state.current && state.current.planSha256 ? { planSha256: state.current.planSha256 } : {}),
      at: state.current ? state.current.at : null,
      reason: state.reviewedAfterPending ? 'reviewed' : 'superseded',
      ...(state.supersededBy ? { supersededBy: state.supersededBy } : {}),
      ...(state.reviewedAfterPending ? { reviewedAfter: state.reviewedAfterPending } : {}),
    }));
  const superseded = allStates
    .filter((state) => state.supersededAt)
    .map((state) => ({
      workflow: state.workflow, artifact: state.artifact, path: state.path,
      ...(state.run ? { run: state.run } : {}),
      outcome: state.current ? state.current.outcome : null,
      supersededAt: state.supersededAt,
      supersededBy: state.supersededBy,
      ...(state.resolvedAt ? { resolvedAt: state.resolvedAt } : {}),
    }));
  const reviewedAwaitingApproval = allStates
    .filter((state) => state.current && state.current.outcome === 'pass' && state.reviewedAfterPending
      && !state.supersededAt)
    .map((state) => ({
      workflow: state.workflow, artifact: state.artifact, path: state.path,
      ...(state.current.planSha256 ? { planSha256: state.current.planSha256 } : {}),
      at: state.current.at,
      reviewedAfter: state.reviewedAfterPending,
    }));
  const canonicalWorkflowCounts = Object.create(null);
  for (const [name, wf] of Object.entries(workflows)) {
    const canonical = canonicalWorkflow(name);
    canonicalWorkflowCounts[canonical] = (canonicalWorkflowCounts[canonical] || 0) + wf.count;
  }
  const lifecycle = deriveLifecycle(manifest, events, collected);
  const decisions = deriveDecisions({
    pendingApprovals, failures, blockers, incomplete, needsReconciliation, lifecycle,
  });

  return {
    workItem: id,
    derivedFrom: 'timeline.jsonl',
    eventCount: events.length,
    updatedAt: events.length ? events[events.length - 1].ts : null,
    outcomes,
    currentOutcomes,
    resolved: allStates.filter((state) => state.resolvedAt).length,
    pendingApprovals,
    blockers,
    failures,
    incomplete,
    needsReconciliation,
    historicalPending,
    reviewedAwaitingApproval,
    superseded,
    decisions,
    nextActions: decisions.map((decision) => decision.text),
    runs,
    workflows,
    lifecycle,
    amendments: deriveAmendments(events),
    lineageIssues: collected.lineageIssues || [],
    canonicalWorkflows: { ...WORKFLOW_ALIASES },
    canonicalWorkflowCounts,
  };
}

function buildProgress(id, events, manifestArg) {
  const manifest = manifestArg || readManifest(id);
  const collected = collectEventState(events);
  collected.lineageIssues = applyLineage(events, collected);
  applyResolvedBy(events, collected);
  applyApprovals(events, collected);
  annotateReconciliation(collected.states, events);
  return projectProgress(id, events, collected, manifest);
}

function cmdProgress(flag) {
  return withWorkspaceLock(() => {
    const id = requirePinnedIdUnchecked(flag, 'progress');
    const manifest = readManifest(id);
    const events = readTimeline(id);
    const progress = buildProgress(id, events, manifest);
    const file = path.join(itemDir(id), 'progress.json');
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, `${JSON.stringify(progress, null, 2)}\n`);
      fs.renameSync(tmp, file);
      updateManifestWorkflowsRaw(id);
    } catch (error) {
      try { fs.rmSync(tmp, { force: true }); } catch (_cleanup) { /* best effort */ }
      throw new FileError(`cannot write ${file}: ${error.message}`);
    }
    return id;
  });
}

/**
 * A single-file installed helper has no sibling delivery module, so the summary
 * must still render. Only a missing module degrades; a real read error stays
 * visible. Delivery is never checked here, so no verdict can be claimed.
 */
function deliverySummary(dir) {
  try {
    return require('./delivery').receiptClaim(dir);
  } catch (error) {
    if (error && error.code === 'MODULE_NOT_FOUND') {
      return { state: 'NOT_AVAILABLE', verified: 'NOT_CHECKED' };
    }
    throw error;
  }
}

function buildItemSummary(id) {
  const manifest = readManifest(id);
  const events = readTimeline(id);
  const progress = buildProgress(id, events, manifest);
  const last = events.length ? events[events.length - 1] : null;
  const runtime = readRuntimeState();
  runtime.relevant = Boolean(runtime.present && runtime.workItem === id);
  const compatibility = readCompatibility(runtime);
  return {
    workItem: id,
    slug: manifest.slug,
    status: progress.lifecycle.status,
    disposition: manifest.disposition || null,
    bound: readPointer() === id,
    readOnly: true,
    delivery: deliverySummary(itemDir(id)),
    counts: { events: events.length, workflows: Object.keys(progress.workflows).length },
    // No source inputs in summary: reported outcomes cannot become verified.
    acceptance: events.filter(event => event.outcome).slice(-20).map(event => ({
      eventId: event.event_id || null,
      execution: event.outcome,
      verificationStatus: event.outcome === 'pass' ? 'PASS_REPORTED' : 'NOT_APPLICABLE',
    })),
    current: {
      pendingApprovals: progress.pendingApprovals,
      blockers: progress.blockers,
      failures: progress.failures,
      incomplete: progress.incomplete,
      needsReconciliation: progress.needsReconciliation,
      historicalPending: progress.historicalPending,
      reviewedAwaitingApproval: progress.reviewedAwaitingApproval,
      superseded: progress.superseded,
    },
    resolved: progress.resolved,
    lifecycle: progress.lifecycle,
    workflows: Object.keys(progress.workflows).sort(),
    canonicalWorkflows: progress.canonicalWorkflows,
    canonicalWorkflowCounts: progress.canonicalWorkflowCounts,
    lastEvent: last || null,
    decisions: progress.decisions.map(entry => ({ ...entry, facts: summaryDecisionFacts(entry) })),
    nextActions: progress.nextActions,
    amendments: progress.amendments,
    lineageIssues: progress.lineageIssues,
    runtime,
    compatibility,
  };
}

/** Read-only workspace scan: one damaged item never hides the rest. */
function loadItemForScan(id) {
  try {
    safeItemDir(id);
  } catch (error) {
    return { id, manifest: null, events: [], progress: null, error: error.message };
  }
  const safeManifest = readManifestSafe(id);
  if (safeManifest.error) {
    return { id, manifest: null, events: [], progress: null, error: safeManifest.error };
  }
  const safeTimeline = readTimelineSafe(id);
  if (safeTimeline.error) {
    return { id, manifest: safeManifest.manifest, events: [], progress: null, error: safeTimeline.error };
  }
  const manifest = safeManifest.manifest;
  const events = safeTimeline.events;
  const collected = collectEventState(events);
  collected.lineageIssues = applyLineage(events, collected);
  applyResolvedBy(events, collected);
  applyApprovals(events, collected);
  annotateReconciliation(collected.states, events);
  return {
    id,
    manifest,
    events,
    progress: projectProgress(id, events, collected, manifest),
    error: null,
  };
}

function itemScanSummary(loaded, pointer) {
  const progress = loaded.progress;
  const lastEvent = loaded.events.length ? loaded.events[loaded.events.length - 1] : null;
  return {
    id: loaded.id,
    slug: loaded.manifest.slug || null,
    status: progress.lifecycle.status,
    disposition: loaded.manifest.disposition || null,
    bound: pointer === loaded.id,
    lastEventAt: lastEvent ? lastEvent.ts : null,
    counts: { events: loaded.events.length, workflows: Object.keys(progress.workflows).length },
    current: {
      pendingApprovals: progress.pendingApprovals.length,
      blockers: progress.blockers.length,
      failures: progress.failures.length,
      incomplete: progress.incomplete.length,
      needsReconciliation: progress.needsReconciliation.length,
      historicalPending: progress.historicalPending.length,
    },
    lifecycle: {
      plan: progress.lifecycle.plan.state,
      implementation: progress.lifecycle.implementation,
      tdd: progress.lifecycle.tdd,
      review: progress.lifecycle.review,
      verify: progress.lifecycle.verify,
      docs: progress.lifecycle.docs.state,
      audits: {
        security: progress.lifecycle.audits.security.state,
        performance: progress.lifecycle.audits.performance.state,
        database: progress.lifecycle.audits.database.state,
        accessibility: progress.lifecycle.audits.accessibility.state,
      },
      coverageNotRecorded: progress.lifecycle.coverage.length,
    },
    decisions: progress.decisions.map(entry => ({ ...entry, facts: summaryDecisionFacts(entry) })),
    nextActions: progress.nextActions,
  };
}

function itemRank(item) {
  if (item.bound) return -1;
  const urgent = item.current.pendingApprovals + item.current.blockers
    + item.current.failures + item.current.incomplete;
  if (item.status === 'active' && urgent > 0) return 0;
  if (item.status === 'active') return 1;
  if (item.status === 'deferred') return 2;
  if (item.status === 'closed' || item.status === 'abandoned') return 3;
  return 4;
}

function boundedLimit(raw, fallback) {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(50, Math.max(1, Math.floor(parsed)));
}

function compareText(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  return left < right ? -1 : (left > right ? 1 : 0);
}

function workspaceSummary(flag) {
  const pointer = readPointer();
  const limit = boundedLimit(value(flag, 'limit'), MAX_WORKSPACE_ITEMS);
  const decisionLimit = boundedLimit(value(flag, 'decision-limit'), MAX_WORKSPACE_DECISIONS);
  const workspacePresent = fs.existsSync(ws());
  const rawIds = rawListIds(ws('work-items'));
  const ignoredIds = rawIds.filter((name) => !ITEM_ID_RE.test(name));
  const ids = rawIds.filter((name) => ITEM_ID_RE.test(name)).sort();
  const loaded = ids.map(loadItemForScan);
  const malformed = loaded.filter((item) => item.error);
  const scanned = loaded.filter((item) => !item.error).map((item) => itemScanSummary(item, pointer));
  scanned.sort((a, b) => itemRank(a) - itemRank(b)
    || compareText(b.lastEventAt, a.lastEventAt)
    || compareText(a.id, b.id));

  const allDecisions = [];
  for (const item of scanned) {
    for (const decision of item.decisions) {
      allDecisions.push({ workItem: item.id, bound: item.bound, ...decision });
    }
  }
  allDecisions.sort((a, b) => (b.bound ? 1 : 0) - (a.bound ? 1 : 0)
    || a.priority - b.priority || compareText(a.text, b.text));

  const counts = {
    items: scanned.length,
    active: scanned.filter((item) => item.status === 'active').length,
    deferred: scanned.filter((item) => item.status === 'deferred').length,
    closed: scanned.filter((item) => item.status === 'closed').length,
    abandoned: scanned.filter((item) => item.status === 'abandoned').length,
    malformed: malformed.length,
    ignored: ignoredIds.length,
    withPendingDecisions: scanned.filter((item) => item.decisions.length > 0).length,
    noRecordedEvidence: scanned.filter((item) => item.counts.events === 0).length,
    archived: listIds(ws('archive')).length,
  };
  const currentItem = scanned.find((item) => item.bound) || scanned[0] || null;
  const visibleItems = scanned.slice(0, limit).map((item) => ({
    ...item,
    decisions: item.decisions.slice(0, 5),
    nextActions: item.nextActions.slice(0, 5),
  }));
  const visibleDecisions = allDecisions.slice(0, decisionLimit);
  const runtime = readRuntimeState();
  const compatibility = readCompatibility(runtime);

  return {
    scope: 'workspace',
    readOnly: true,
    derivedFrom: WS,
    workspace: {
      present: workspacePresent,
      state: workspacePresent ? 'RECORDED' : 'NOT_FOUND',
      root: root(),
    },
    pointer: { id: pointer, valid: Boolean(pointer), boundItem: pointer },
    counts,
    currentItem,
    runtime: {
      present: runtime.present,
      kind: runtime.kind,
      authoritative: false,
      source: runtime.source,
      workItem: runtime.workItem || null,
      workflow: runtime.workflow || null,
      phase: runtime.phase || null,
      relevantToCurrent: Boolean(currentItem && runtime.workItem === currentItem.id),
      ...(runtime.error ? { error: runtime.error } : {}),
      state: runtime.state,
      ambiguous: runtime.ambiguous,
      sources: runtime.sources,
    },
    compatibility,
    items: visibleItems,
    decisions: visibleDecisions,
    nextActions: visibleDecisions.map((decision) => `${decision.workItem}: ${decision.text}`),
    unknown: [
      ...malformed.map((item) => ({ id: item.id, reason: item.error })),
      ...ignoredIds.map((id) => ({ id, reason: 'invalid work item directory name' })),
    ],
    truncated: {
      items: scanned.length > limit,
      decisions: allDecisions.length > decisionLimit,
      omittedItems: Math.max(0, scanned.length - limit),
      omittedDecisions: Math.max(0, allDecisions.length - decisionLimit),
    },
  };
}

/** Read-only bounded summary. No lock, no progress write, no lifecycle change. */
function cmdSummary(flag) {
  if (flag.id !== undefined && !value(flag, 'id')) {
    throw new UsageError('--id requires a value');
  }
  const explicit = value(flag, 'id');
  if (explicit) {
    const id = requireId(flag);
    return JSON.stringify(buildItemSummary(id), null, 2);
  }
  return JSON.stringify(workspaceSummary(flag), null, 2);
}

function cmdClose(flag) {
  return withWorkspaceLock(() => {
    // close is a lifecycle transition, not a substantive write: a deferred (or
    // closed) item must be closable with `--id --abandon` without a forced reopen.
    const id = requirePinnedIdUnchecked(flag, 'close');
    const manifest = readManifest(id);
    const abandon = flag.abandon === true;
    const disposition = abandon ? 'abandoned' : 'closed';
    if (manifest.status !== 'closed' || (abandon && manifest.disposition !== 'abandoned')) {
      manifest.status = 'closed';
      manifest.closedAt = new Date().toISOString();
      manifest.disposition = disposition;
      writeManifestRaw(id, manifest);
      appendEventRaw(id, {
        ts: manifest.closedAt, workflow: 'work-item', artifact: 'lifecycle',
        path: itemDir(id), note: disposition,
      });
    }
    clearPointerRaw(id);
    return id;
  });
}

function cmdDefer(flag) {
  return withWorkspaceLock(() => {
    // defer is a lifecycle transition: identity is pinned explicitly, but the
    // active-only rule is enforced by the explicit check below (a deferred item
    // cannot be deferred again) rather than by the writer guard.
    const id = requirePinnedIdUnchecked(flag, 'defer');
    const manifest = readManifest(id);
    if (manifest.status !== 'active') {
      throw new UsageError(`${id} is ${manifest.status}; only an active work item can be deferred`);
    }
    const at = new Date().toISOString();
    manifest.status = 'deferred';
    manifest.deferredAt = at;
    writeManifestRaw(id, manifest);
    appendEventRaw(id, {
      ts: at, workflow: 'work-item', artifact: 'lifecycle',
      path: itemDir(id), note: 'deferred',
    });
    clearPointerRaw(id);
    return id;
  });
}

function cmdReopen(flag) {
  return withWorkspaceLock(() => {
    const id = requirePinnedIdUnchecked(flag, 'reopen');
    reopenRaw(id, 'reopened');
    writePointerRaw(id);
    return id;
  });
}

/**
 * Archiving is manual and only applies to a closed item. The index keeps the
 * report reference and the external references the item depends on, so a later
 * reader can still find what the item pointed at after the directory moves.
 */
function cmdArchive(flag) {
  const id = flag._[0];
  if (!id) throw new UsageError('archive requires a work item id');
  assertItemId(id);
  return withWorkspaceLock(() => {
    const from = itemDir(id);
    const to = archivedDir(id);
    if (!fs.existsSync(from)) {
      if (fs.existsSync(to)) throw new UsageError(`already archived: ${id}`);
      throw new UsageError(`unknown work item: ${id}`);
    }
    safeItemDir(id);
    const manifest = readManifest(id);
    if (manifest.status !== 'closed' && !flag.force) {
      throw new UsageError(`${id} is ${manifest.status}, not closed — close it first or pass --force`);
    }
    const workspace = ws();
    const externals = readTimeline(id)
      .filter((e) => e.path && (e.path.startsWith('/') || e.path.startsWith('~')))
      .filter((e) => !e.path.startsWith(workspace))
      .map((e) => ({ workflow: e.workflow, artifact: e.artifact, path: e.path }));
    try {
      fs.mkdirSync(ws('archive'), { recursive: true });
      assertInsideWorkspace(ws('archive'), 'archive directory');
      clearPointerRaw(id);
      fs.renameSync(from, to);
      const indexFile = ws('archive', 'index.json');
      const index = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : [];
      index.push({
        id,
        archivedAt: new Date().toISOString(),
        status: manifest.status,
        report: `${WS}/reports/${id}.md`,
        archivedPath: `${WS}/archive/${id}`,
        externalReferences: externals,
        note: externals.length ? 'external references are owned outside this workspace' : 'no external references',
      });
      fs.writeFileSync(indexFile, `${JSON.stringify(index, null, 2)}\n`);
    } catch (error) {
      throw new FileError(`cannot archive ${id}: ${error.message}`);
    }
    return id;
  });
}

/**
 * R5.1 requirement generation.
 *
 * Decompose a plan into requirement identities that are bound to content, not
 * just to a marker: each executable criterion carries a stable id, the digest
 * of its canonical text, and the source artifact identity and digest. The same
 * bytes always produce the same identity; changed content under the same id
 * produces a different digest, so no consumer can silently inherit the earlier
 * acceptance.
 *
 * Recognised rows: IS-<n> / GAP-<n> table rows, and per-task `Acceptance:` /
 * `QA:` bullets (T<n>-A<m>, T<n>-Q<m>). `[REQ:<id>]` overrides the derived id.
 */
const REQUIREMENT_MARKER_RE = /\[REQ:([A-Za-z0-9][A-Za-z0-9_.:-]{0,63})\]/;
const ROW_RE = /^\|\s*(IS|GAP)-(\d+)\s*\|([^|]*)\|/;
const TASK_RE = /^#{2,4}\s+Task\s+(\d+)\b/i;
const CRITERION_RE = /^\s*[-*]\s*\*\*(Acceptance|QA)\*\*\s*:\s*(.*)$/i;
const QA_SCENARIO_RE = /(happy|failure)\s*(?:-|–|—|:)\s*/gi;

/**
 * Both QA scenarios are identified from one bullet. The documented template
 * writes `happy - ...; failure - ...`, so a single-scenario match would fold the
 * failure text into the happy text and lose the distinction.
 */
function parseQaScenarios(value) {
  const text = String(value);
  const matches = [...text.matchAll(QA_SCENARIO_RE)];
  if (matches.length === 0) return null;
  const scenarios = {};
  matches.forEach((match, index) => {
    const start = match.index + match[0].length;
    const end = index + 1 < matches.length ? matches[index + 1].index : text.length;
    const scenario = canonicalRequirementText(text.slice(start, end).replace(/[;\s]+$/u, ''));
    if (scenario) scenarios[match[1].toLowerCase()] = scenario;
  });
  return Object.keys(scenarios).length > 0 ? scenarios : null;
}

function canonicalRequirementText(value) {
  return String(value)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/\s+$/u, ''))
    .join('\n')
    .replace(/[ \t]+/gu, ' ')
    .trim();
}

function requirementDigest(content) {
  return crypto.createHash('sha256').update(canonicalRequirementText(content), 'utf8').digest('hex');
}

function parsePlanRequirements(planText) {
  const requirements = [];
  let taskNumber = 0;
  let counters = {};
  const add = (derivedId, kind, rawContent, extra = {}) => {
    const marker = REQUIREMENT_MARKER_RE.exec(rawContent);
    const content = canonicalRequirementText(marker ? rawContent.replace(marker[0], '') : rawContent);
    if (!content) return;
    const id = marker ? marker[1] : derivedId;
    requirements.push({
      id,
      kind,
      content,
      contentSha256: requirementDigest(content),
      scenarios: extra.scenarios || null,
    });
  };
  for (const line of String(planText).split(/\r?\n/)) {
    const row = ROW_RE.exec(line);
    if (row) {
      add(`${row[1]}-${row[2]}`, row[1] === 'IS' ? 'ideal-state' : 'gap', row[3]);
      continue;
    }
    const task = TASK_RE.exec(line);
    if (task) {
      taskNumber = Number(task[1]);
      counters = {};
      continue;
    }
    const criterion = CRITERION_RE.exec(line);
    if (!criterion || taskNumber === 0) continue;
    const label = criterion[1].toLowerCase() === 'qa' ? 'Q' : 'A';
    counters[label] = (counters[label] || 0) + 1;
    const id = `T${taskNumber}-${label}${counters[label]}`;
    const scenarios = label === 'Q' ? parseQaScenarios(criterion[2].trim()) : null;
    add(id, label === 'Q' ? 'qa' : 'acceptance', criterion[2], scenarios ? { scenarios } : {});
  }
  return requirements;
}

function buildRequirementIdentity(planPath) {
  const absolute = path.resolve(planPath);
  let bytes;
  try {
    bytes = fs.readFileSync(absolute);
  } catch {
    throw new UsageError(`cannot read plan: ${absolute}`);
  }
  const planSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const requirements = parsePlanRequirements(bytes.toString('utf8'));
  // No wall-clock field: the identity is a pure function of the plan bytes, so
  // two runs over the same plan are byte-identical and comparable.
  return {
    version: 1,
    planSha256,
    source: { path: absolute, sha256: planSha256 },
    canonicalization: 'CRLF/CR -> LF; trailing whitespace removed; runs of spaces/tabs collapsed; trimmed',
    requirements: requirements.map(requirement => ({
      ...requirement,
      source: { path: absolute, sha256: planSha256 },
    })),
  };
}

function cmdRequirements(flag) {
  const plan = value(flag, 'plan');
  if (!plan) throw new UsageError('requirements requires --plan <path>');
  const identity = buildRequirementIdentity(plan);
  if (flag.write) {
    const id = requirePinnedId(flag, 'requirements');
    const dir = path.join(itemDir(id), 'plan');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'requirements.json');
    fs.writeFileSync(file, `${JSON.stringify(identity, null, 2)}\n`);
    identity.storedAt = file;
    identity.workItem = id;
  }
  return JSON.stringify(identity, null, 2);
}

function cmdValidate(flag) {
  // Loaded on demand: every other subcommand stays usable when only the
  // work-item helper is present.
  const { validateAcceptance } = require('./acceptance');
  // Findings only: validation never reopens or writes a closed item.
  const id = requireId(flag);
  const eventId = value(flag, 'event-id');
  if (!eventId) throw new UsageError('validate requires --event-id <id>');
  const events = readTimeline(id);
  const event = events.find(entry => entry.event_id === eventId);
  if (!event) throw new UsageError(`unknown event id: ${eventId}`);
  const sources = {};
  for (const kind of ['requirement', 'test', 'implementation']) {
    const file = value(flag, kind);
    if (file) sources[kind] = path.resolve(file);
  }
  // Containment is against the project root, not the caller's cwd: evidence
  // recorded for one project can never be accepted from another directory.
  return JSON.stringify(validateAcceptance({ event, sources, root: root() }), null, 2);
}

function main() {
  const command = process.argv[2];
  const flag = argv();
  try {
    switch (command) {
      case 'resolve': console.log(cmdResolve(flag)); break;
      case 'bind':
      case 'ensure': console.log(cmdBind(flag)); break;
      case 'append': console.log(cmdAppend(flag)); break;
      case 'progress': console.log(cmdProgress(flag)); break;
      case 'requirements': console.log(cmdRequirements(flag)); break;
      case 'validate': console.log(cmdValidate(flag)); break;
      case 'summary': console.log(cmdSummary(flag)); break;
      case 'close': console.log(cmdClose(flag)); break;
      case 'defer': console.log(cmdDefer(flag)); break;
      case 'reopen': console.log(cmdReopen(flag)); break;
      case 'archive': console.log(cmdArchive(flag)); break;
      case 'delivery': console.log(JSON.stringify(require('./delivery').delivery({
        flag, workspace: ws(), withLock: withWorkspaceLock,
      }), null, 2)); break;
      default:
        throw new UsageError(`unknown subcommand: ${command || '(none)'} — expected bind|resolve|append|progress|requirements|validate|summary|close|defer|reopen|archive|delivery`);
    }
    return 0;
  } catch (error) {
    const code = error instanceof FileError || (command === 'delivery' &&
      ['EACCES', 'EIO', 'EISDIR', 'ENOENT', 'ENOSPC', 'EROFS', 'ENOTDIR'].includes(error.code)) ? 2 : 1;
    process.stderr.write(`${error.message}\n`);
    return code;
  }
}

// Exports are assigned before the CLI entry runs: a caller that requires this
// file from inside main() (semantic acceptance) must see the identity helpers
// already defined instead of a half-populated module.
module.exports = { main, canonicalRequirementText, requirementDigest, parsePlanRequirements };

if (require.main === module) process.exitCode = main();
