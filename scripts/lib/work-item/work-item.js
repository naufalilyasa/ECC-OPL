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
 *   bind --id <id>                   bind an existing item (reopens it if closed)
 *   resolve [--id <id>]              print the bound id or "none"
 *   ensure --slug <slug> [--id <id>] alias of bind (kept for existing callers)
 *   append --workflow <n> --artifact <k> --path <p>
 *          [--run <id>] [--revision <rev>] [--outcome <state>] [--evidence <p>] [--note <n>]
 *          [--event-id <id>] [--plan-sha256 <hex64>] [--supersedes <id>] [--amends <digest>]
 *          [--resolved-by <id>] [--scope <label>]
 *   progress [--id <id>]             rebuild progress.json from timeline.jsonl
 *   summary [--id <id>]              read-only bounded JSON summary (no writes)
 *   close [--id <id>]                mark closed, clear the pointer, keep the directory
 *   reopen [--id <id>]               mark closed -> active and bind it
 *   archive <id> [--force]           move a closed item under archive/
 *
 * Resolution never guesses. `bind --slug` reuses an item only when the slug
 * matches exactly; a different objective always creates a new item. An unknown
 * explicit id is an error, not "none" — a preamble must never treat a failed
 * resolution as a successful binding.
 *
 * Exit: 0 success (including resolve -> "none"), 1 usage/resolution error,
 * 2 filesystem error.
 */

const fs = require('fs');
const path = require('path');
const { withStateStoreLock } = require(path.join(__dirname, '..', 'state-store', 'file-lock.js'));

const WS = '.ecc-opl';
const ARTIFACT_DIRS = [
  'research', 'prd', 'plan', 'implementation', 'review',
  'design', 'e2e', 'audit', 'documentation', 'evidence', 'canvas',
];
const OUTCOMES = ['pass', 'fail', 'blocked', 'pending_approval', 'skipped', 'incomplete'];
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

function lockTarget() { return ws('.state'); }

/** The lock file lives inside `.ecc-opl/`; create it before the first bind. */
function ensureWorkspaceDirs() {
  fs.mkdirSync(ws(), { recursive: true });
  fs.mkdirSync(ws('work-items'), { recursive: true });
}

function withWorkspaceLock(callback) {
  ensureWorkspaceDirs();
  return withStateStoreLock(lockTarget(), callback);
}

/** A pointer to an archived item is not a binding. */
function readPointer() {
  try {
    const id = fs.readFileSync(ws('active'), 'utf8').trim();
    if (!/^WI-\d{8}-\d{3}-[a-z0-9-]+$/.test(id)) return null;
    return id && fs.existsSync(itemDir(id)) ? id : null;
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

function listIds(dir) {
  try { return fs.readdirSync(dir).filter((n) => /^WI-/.test(n)); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw new FileError(`cannot scan ${dir}: ${error.message}`);
  }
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
  const file = path.join(itemDir(id), 'manifest.json');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') throw new UsageError(`unknown work item: ${id}`);
    throw new FileError(`cannot read ${file}: ${error.message}`);
  }
}

function writeManifestRaw(id, data) {
  const file = path.join(itemDir(id), 'manifest.json');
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
  const file = path.join(itemDir(id), 'timeline.jsonl');
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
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
  const file = path.join(itemDir(id), 'timeline.jsonl');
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
  if (!/^WI-\d{8}-\d{3}-[a-z0-9-]+$/.test(String(id))) {
    throw new UsageError(`invalid work item id: ${id}`);
  }
  return id;
}

function requireId(flag) {
  const explicit = value(flag, 'id');
  if (explicit) {
    assertItemId(explicit);
    if (!fs.existsSync(itemDir(explicit))) throw new UsageError(`unknown work item: ${explicit}`);
    return explicit;
  }
  const bound = readPointer();
  if (!bound) throw new UsageError('no active work item (pass --id or run bind first)');
  return bound;
}

/**
 * Minimal consumer ignore setup. Only consolidated reports stay reviewable;
 * every working artifact under `.ecc-opl/` stays out of Git.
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
  // they must be prefixed or a bare `*` would ignore the whole project.
  const rule = (prefix) => [header,
    `${prefix}*`, `!${prefix}reports`, `!${prefix}reports/**`, ''].join('\n');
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
    if (fs.existsSync(itemDir(explicit))) return explicit;
    throw new UsageError(`unknown work item: ${explicit}`);
  }
  return readPointer() || 'none';
}

/** Create the item layout and, for a fresh item, its manifest. */
function materialise(id, slug) {
  const dir = itemDir(id);
  try {
    fs.mkdirSync(dir);
    for (const sub of ARTIFACT_DIRS) fs.mkdirSync(path.join(dir, sub), { recursive: true });
    writeManifestRaw(id, {
      id, slug, created: new Date().toISOString(), status: 'active', workflows: [],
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

function reopenIfClosedRaw(id) {
  const manifest = readManifest(id);
  if (manifest.status === 'active') return id;
  manifest.status = 'active';
  manifest.reopenedAt = new Date().toISOString();
  writeManifestRaw(id, manifest);
  appendEventRaw(id, {
    ts: manifest.reopenedAt, workflow: 'work-item', artifact: 'lifecycle',
    path: itemDir(id), note: 'reopened',
  });
  return id;
}


function cmdBind(flag) {
  const explicit = value(flag, 'id');
  if (explicit) {
    return withWorkspaceLock(() => {
      assertItemId(explicit);
      if (!fs.existsSync(itemDir(explicit))) throw new UsageError(`unknown work item: ${explicit}`);
      reopenIfClosedRaw(explicit);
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
      reopenIfClosedRaw(match);
      updateManifestWorkflowsRaw(match);
      writePointerRaw(match);
      ensureIgnore();
      return match;
    }
    if (match && fs.existsSync(archivedDir(match))) {
      throw new UsageError(`slug "${slug}" belongs to archived item ${match} — pass --id to reuse it deliberately`);
    }

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const id = nextId(slug);
      try {
        materialise(id, slug);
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
    const id = requireId(flag);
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
  ].join('\u0000');
}

function collectEventState(events) {
  const workflows = Object.create(null);
  const runs = [];
  const outcomes = Object.create(null);
  const states = new Map();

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

    const key = eventKey(e);
    let state = states.get(key);
    if (!state) {
      state = {
        workflow: e.workflow, artifact: e.artifact, path: e.path,
        ...(e.run ? { run: e.run } : {}),
        ...(e.revision ? { revision: e.revision } : {}),
        ...(e.scope ? { scope: e.scope } : {}),
        ...(e.plan_sha256 ? { planSha256: e.plan_sha256 } : {}),
        history: [], current: null, resolvedAt: null, resolvedBy: null,
      };
      states.set(key, state);
    }
    state.history.push({
      index, ts: e.ts, outcome: e.outcome || null, path: e.path,
      ...(e.note ? { note: e.note } : {}),
      ...(e.run ? { run: e.run } : {}),
      ...(e.revision ? { revision: e.revision } : {}),
      ...(e.scope ? { scope: e.scope } : {}),
      ...(e.event_id ? { eventId: e.event_id } : {}),
    });
    if (!e.outcome) continue;

    const priorNonPass = state.current && state.current.outcome !== 'pass';
    state.current = {
      outcome: e.outcome, at: e.ts, path: e.path,
      ...(e.note ? { note: e.note } : {}),
      ...(e.run ? { run: e.run } : {}),
      ...(e.revision ? { revision: e.revision } : {}),
      ...(e.scope ? { scope: e.scope } : {}),
      ...(e.plan_sha256 ? { planSha256: e.plan_sha256 } : {}),
    };
    if (e.outcome === 'pass') {
      if (priorNonPass) {
        state.resolvedAt = e.ts;
        state.resolvedBy = e.event_id || `event:${index}`;
      }
    } else {
      state.resolvedAt = null;
      state.resolvedBy = null;
    }
  }
  return { workflows, runs, outcomes, states };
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
    const lastOutcome = [...state.history].reverse().find((h) => h.outcome);
    const candidates = passIndex.get(`${state.workflow}\u0000${state.artifact}`) || [];
    const relatedIndex = candidates.find((i) => i > lastOutcome.index);
    if (relatedIndex === undefined) continue;
    const related = events[relatedIndex];
    state.needsReconciliation = true;
    state.relatedPass = {
      index: relatedIndex, ts: related.ts, path: related.path,
      ...(related.run ? { run: related.run } : {}),
    };
  }
}

function projectProgress(id, events, collected) {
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
    .filter((state) => state.current && state.current.outcome === outcome)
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
  const canonicalWorkflowCounts = Object.create(null);
  for (const [name, wf] of Object.entries(workflows)) {
    const canonical = canonicalWorkflow(name);
    canonicalWorkflowCounts[canonical] = (canonicalWorkflowCounts[canonical] || 0) + wf.count;
  }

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
    nextActions: pendingApprovals.length
      ? pendingApprovals.map((p) => `await owner approval for ${p.workflow}${p.run ? ` run ${p.run}` : ''} (${p.path})`)
      : [],
    runs,
    workflows,
    canonicalWorkflows: { ...WORKFLOW_ALIASES },
    canonicalWorkflowCounts,
  };
}

function buildProgress(id, events) {
  const collected = collectEventState(events);
  annotateReconciliation(collected.states, events);
  return projectProgress(id, events, collected);
}

function cmdProgress(flag) {
  return withWorkspaceLock(() => {
    const id = requireId(flag);
    const events = readTimeline(id);
    const progress = buildProgress(id, events);
    const file = path.join(itemDir(id), 'progress.json');
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, `${JSON.stringify(progress, null, 2)}\n`);
      fs.renameSync(tmp, file);
      updateManifestWorkflowsRaw(id);
    } catch (error) {
      throw new FileError(`cannot write ${file}: ${error.message}`);
    }
    return id;
  });
}

/** Read-only bounded summary. No lock, no progress write, no lifecycle change. */
function cmdSummary(flag) {
  const id = requireId(flag);
  const manifest = readManifest(id);
  const events = readTimeline(id);
  const progress = buildProgress(id, events);
  const last = events.length ? events[events.length - 1] : null;
  const summary = {
    workItem: id,
    slug: manifest.slug,
    status: manifest.status,
    bound: readPointer() === id,
    counts: { events: events.length, workflows: Object.keys(progress.workflows).length },
    current: {
      pendingApprovals: progress.pendingApprovals,
      blockers: progress.blockers,
      failures: progress.failures,
      incomplete: progress.incomplete,
      needsReconciliation: progress.needsReconciliation,
    },
    resolved: progress.resolved,
    workflows: Object.keys(progress.workflows).sort(),
    canonicalWorkflows: progress.canonicalWorkflows,
    canonicalWorkflowCounts: progress.canonicalWorkflowCounts,
    lastEvent: last || null,
    nextActions: progress.nextActions,
  };
  return JSON.stringify(summary, null, 2);
}

function cmdClose(flag) {
  return withWorkspaceLock(() => {
    const id = requireId(flag);
    const manifest = readManifest(id);
    if (manifest.status !== 'closed') {
      manifest.status = 'closed';
      manifest.closedAt = new Date().toISOString();
      writeManifestRaw(id, manifest);
      appendEventRaw(id, {
        ts: manifest.closedAt, workflow: 'work-item', artifact: 'lifecycle',
        path: itemDir(id), note: 'closed',
      });
    }
    clearPointerRaw(id);
    return id;
  });
}

function cmdReopen(flag) {
  return withWorkspaceLock(() => {
    const id = requireId(flag);
    reopenIfClosedRaw(id);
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
      case 'summary': console.log(cmdSummary(flag)); break;
      case 'close': console.log(cmdClose(flag)); break;
      case 'reopen': console.log(cmdReopen(flag)); break;
      case 'archive': console.log(cmdArchive(flag)); break;
      default:
        throw new UsageError(`unknown subcommand: ${command || '(none)'} — expected bind|resolve|append|progress|summary|close|reopen|archive`);
    }
    return 0;
  } catch (error) {
    const code = error instanceof FileError ? 2 : 1;
    process.stderr.write(`${error.message}\n`);
    return code;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = { main };
