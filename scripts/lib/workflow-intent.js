'use strict';

/**
 * Lightweight, fail-safe intent-gate catalog loader, dynamic intake guidance
 * builder, consistent recovery message helper, and privacy-safe routing shadow
 * observer.
 *
 * Non-executing by design:
 *  - Never dispatches subagents or runs shell commands
 *  - Never writes workflow state or weakens authorization gates
 *  - Never emits `@role` tokens so text cannot trigger mention parsers
 */

const fs = require('node:fs');
const path = require('node:path');

const CATALOG_REL = path.join('rules', 'workflow-routing-catalog.json');
const DEFAULT_MAX_GUIDANCE_CHARS = 2400;
const SHADOW_REL = path.join('.opencode', 'workflows', 'routing-shadow.jsonl');
const SHADOW_MAX_BYTES = 256 * 1024;

const REQUIRED_COMMANDS = Object.freeze([
  '/plan-prd',
  '/plan',
  '/tdd',
  '/verify',
  '/code-review-quick',
  '/security-audit',
  '/performance-audit',
  '/e2e',
  '/deep-research',
  '/design-build',
  '/refactor-clean',
  '/update-docs',
  '/typography',
  '/design-contract',
  '/ui-ux-gate',
]);

const VALID_POLICIES = new Set(['REQUIRED', 'CONDITIONAL', 'OPTIONAL', 'PROHIBITED']);

function isIntentGuidanceEnabled(env = process.env) {
  if (!env || typeof env !== 'object') return true;
  if (env.OPENCODE_WORKFLOW_GATE_OFF === '1') return false;
  if (env.ECC_INTENT_GUIDANCE_OFF === '1') return false;
  return true;
}

function validateCatalog(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'CATALOG_NOT_OBJECT' };
  }
  if (!Array.isArray(raw.workflows) || raw.workflows.length !== REQUIRED_COMMANDS.length) {
    return { ok: false, reason: 'CATALOG_WORKFLOW_COUNT_INVALID' };
  }
  const seenIds = new Set();
  const seenCommands = new Set();
  for (const wf of raw.workflows) {
    if (!wf || typeof wf !== 'object') return { ok: false, reason: 'CATALOG_ENTRY_INVALID' };
    if (typeof wf.id !== 'string' || !wf.id.trim() || seenIds.has(wf.id)) {
      return { ok: false, reason: 'CATALOG_DUPLICATE_OR_MISSING_ID' };
    }
    if (typeof wf.command !== 'string' || !wf.command.startsWith('/') || seenCommands.has(wf.command)) {
      return { ok: false, reason: 'CATALOG_DUPLICATE_OR_MISSING_COMMAND' };
    }
    if (typeof wf.purpose !== 'string' || !wf.purpose.trim()) {
      return { ok: false, reason: 'CATALOG_MISSING_PURPOSE' };
    }
    if (!Array.isArray(wf.useWhen) || wf.useWhen.length === 0 || !Array.isArray(wf.avoidWhen) || wf.avoidWhen.length === 0) {
      return { ok: false, reason: 'CATALOG_MISSING_TRIGGERS' };
    }
    if (!Array.isArray(wf.requiredInput) || !Array.isArray(wf.outputs) || !Array.isArray(wf.ownerGates)) {
      return { ok: false, reason: 'CATALOG_MISSING_CONTRACT_ARRAYS' };
    }
    if (!wf.delegation || !VALID_POLICIES.has(wf.delegation.policy) || !Array.isArray(wf.delegation.roles)) {
      return { ok: false, reason: 'CATALOG_INVALID_DELEGATION' };
    }
    if (typeof wf.entrypoint !== 'string' || typeof wf.canonicalSource !== 'string') {
      return { ok: false, reason: 'CATALOG_MISSING_SOURCE_REFS' };
    }
    seenIds.add(wf.id);
    seenCommands.add(wf.command);
  }
  for (const cmd of REQUIRED_COMMANDS) {
    if (!seenCommands.has(cmd)) return { ok: false, reason: `CATALOG_MISSING_COMMAND:${cmd}` };
  }
  return { ok: true, catalog: raw };
}

function resolveCatalogPath(root, customPath) {
  if (customPath) return path.resolve(customPath);
  const candidates = [
    root ? path.join(path.resolve(root), CATALOG_REL) : null,
    path.resolve(__dirname, '..', '..', CATALOG_REL),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Ignore unreadable probe path and keep checking.
    }
  }
  return candidates[0] || path.resolve(__dirname, '..', '..', CATALOG_REL);
}

function loadWorkflowCatalog(opts = {}) {
  const file = resolveCatalogPath(opts.root, opts.catalogPath);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const checked = validateCatalog(parsed);
    if (!checked.ok) return { ok: false, path: file, reason: checked.reason, catalog: null };
    return { ok: true, path: file, reason: null, catalog: checked.catalog };
  } catch (error) {
    return {
      ok: false,
      path: file,
      reason: error && error.code === 'ENOENT' ? 'CATALOG_MISSING' : 'CATALOG_UNREADABLE',
      error: error?.message || String(error),
      catalog: null,
    };
  }
}

function summarizeWorkflowLine(wf) {
  const cue = typeof wf.shortCue === 'string' && wf.shortCue.trim()
    ? wf.shortCue.trim()
    : wf.purpose.slice(0, 60);
  const roles = wf.delegation?.roles?.length ? ` [${wf.delegation.policy}:${wf.delegation.roles.join('/')}]` : ` [${wf.delegation?.policy || 'OPTIONAL'}]`;
  return `${wf.command}: ${cue}${roles}`;
}

/**
 * Render bounded intake guidance directly from the canonical catalog without
 * injecting `@role` tokens or oversized command bodies.
 */
function buildIntakeGuidance(opts = {}) {
  const reason = opts.reason === 'done' ? 'done' : 'missing';
  const maxChars = Number.isFinite(opts.maxChars) && opts.maxChars >= 400
    ? Math.floor(opts.maxChars)
    : DEFAULT_MAX_GUIDANCE_CHARS;

  const header = reason === 'done'
    ? 'Lifecycle: previous workflow is done (done does not authorize new consequential work). Assess the new request fresh before acting:'
    : 'Lifecycle: no active workflow. Classify the request before acting: Direct tasks proceed directly; Material tasks attach a work item before substantive work, reusing an existing plan instead of creating a duplicate.';

  const loaded = opts.catalog
    ? validateCatalog(opts.catalog)
    : loadWorkflowCatalog({ root: opts.root, catalogPath: opts.catalogPath });

  if (!loaded.ok || !loaded.catalog) {
    return reason === 'done' ? null : header;
  }

  const lines = [
    header,
    'Rules: small/clear fixes & plain Qs stay direct; reuse approved briefs/plans/TDD; honor negations/HOLD; /security-audit manual-only.',
    'Before first edit/audit, state `Rute: <route> karena ...` & call `ecc_workflow({command, reason})` (use for review/perf/e2e/refactor too: code-review-quick for diff audit read-only, performance-audit for latency/query bottlenecks, e2e for Playwright flows, refactor-clean for dead-code cleanup).',
    'Delegate external roles via ecc_delegate (max 2 active); native subagent for tdd-guide/e2e-runner/doc-updater/code-simplifier/general. Selection is not completion.',
    `Workflows (${loaded.catalog.workflows.length}, v${loaded.catalog.catalogVersion || '1'}):`,
  ];
  for (const wf of loaded.catalog.workflows) {
    lines.push(`- ${summarizeWorkflowLine(wf)}`);
  }

  const full = lines.join('\n');
  if (full.length <= maxChars) return full;

  // Compact fallback if a strict tighter budget is requested.
  const compactList = loaded.catalog.workflows.map(wf => wf.command).join(', ');
  const compact = [
    header,
    'Rules: keep small/clear tasks & plain questions direct; reuse valid approved briefs/plans/TDD; respect owner HOLD/negations; /security-audit explicit only.',
    'Material: state `Rute: <route> karena ...`, use ecc_delegate (`role`, `task`, `acceptance`, `context`, no model/runtime override) where permitted, or record `Direct-work reason: ...`. Verification proves completion, not routing.',
    `Catalog (${loaded.catalog.workflows.length}): ${compactList}.`,
  ].join('\n');
  return compact.length <= maxChars ? compact : `${compact.slice(0, maxChars - 3)}...`;
}

function formatExternalRefusalMessage({ role, runtime, model, variant }) {
  const id = typeof role === 'string' ? role.trim() : '';
  const rt = typeof runtime === 'string' && runtime.trim() ? runtime.trim() : 'external';
  const modelInfo = model ? ` (model ${model}${variant ? ` / ${variant}` : ''})` : '';
  const agyHint = rt === 'antigravity-cli' ? ' (Antigravity CLI / AGY external route)' : '';
  return (
    `Role "${id}" is configured for ECC runtime "${rt}"${modelInfo}${agyHint}. ` +
    `Native OpenCode dispatch is refused: a configured external runtime never silently falls back to a native subagent. ` +
    `Use ecc_delegate with role="${id}" (or an explicit owner-authorized command contract where required); do not substitute another runtime.`
  );
}

const SENSITIVE_KEY_RE = /^(prompt|rawPrompt|response|text|output|stdout|stderr|secret|token|apiKey|authorization|fileBody|content|reasoning|chainOfThought)$/i;

function sanitizeShadowEntry(entry) {
  const safe = {};
  for (const [key, value] of Object.entries(entry || {})) {
    if (SENSITIVE_KEY_RE.test(key)) continue;
    if (typeof value === 'string') {
      safe[key] = value.slice(0, 160);
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      safe[key] = value;
    } else if (Array.isArray(value)) {
      safe[key] = value.slice(0, 12).map(v => (typeof v === 'string' ? v.slice(0, 80) : v));
    }
  }
  return safe;
}

function recordRoutingShadow(root, entry, opts = {}) {
  try {
    const file = opts.logPath ? path.resolve(opts.logPath) : path.join(path.resolve(root), SHADOW_REL);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    try {
      const size = fs.lstatSync(file).size;
      if (size >= SHADOW_MAX_BYTES) fs.renameSync(file, `${file}.1`);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    const payload = {
      schemaVersion: 1,
      at: new Date().toISOString(),
      enforced: false,
      decision: 'observe',
      ...sanitizeShadowEntry(entry),
    };
    fs.appendFileSync(file, `${JSON.stringify(payload)}\n`, { encoding: 'utf8', mode: 0o600 });
    return { ok: true, file, payload };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

module.exports = {
  CATALOG_REL,
  DEFAULT_MAX_GUIDANCE_CHARS,
  REQUIRED_COMMANDS,
  buildIntakeGuidance,
  formatExternalRefusalMessage,
  isIntentGuidanceEnabled,
  loadWorkflowCatalog,
  recordRoutingShadow,
  sanitizeShadowEntry,
  validateCatalog,
};
