'use strict';

const path = require('path');

/**
 * Registrations retired by the Main Agent consolidation (WI-20261128-005).
 *
 * These names were ECC-owned entries in the installed OpenCode config. The
 * consolidation removed them because their command/agent files no longer ship.
 * A destination config that still carries them points at a missing file, so a
 * reinstall removes them -- but only when the entry still looks like the ECC
 * registration it was (see isRetiredEccRegistration). Anything else is left
 * alone and reported instead.
 *
 * Regenerate from the pre-consolidation config:
 *   git show 8fb91735:.opencode/opencode.json   # agents
 *   ~/.config/opencode/opencode.json.bak-2026-11-28-m5   # commands (117 -> 17)
 */
const RETIRED_AGENT_REGISTRATIONS = Object.freeze(['intent-gate']);

const RETIRED_COMMAND_REGISTRATIONS = Object.freeze([
  'rules-map', 'rules-add', 'security', 'build-fix', 'e2e-map', 'build-dashboard',
  'database-review', 'test-coverage', 'init-deep', 'security-scan', 'aside', 'astra-review',
  'auto-update', 'checkpoint', 'code-review', 'cost-report', 'cpp-build', 'cpp-review',
  'cpp-test', 'ecc-guide', 'epic-claim', 'epic-decompose', 'epic-publish', 'epic-review',
  'epic-sync', 'epic-unblock', 'epic-validate', 'evolve', 'fastapi-review', 'feature-dev',
  'flutter-build', 'flutter-review', 'flutter-test', 'gan-build', 'gan-design', 'go-build',
  'go-review', 'go-test', 'gradle-build', 'harness-audit', 'hookify', 'hookify-configure',
  'hookify-help', 'hookify-list', 'instinct-export', 'instinct-import', 'instinct-status',
  'issue-review', 'jira', 'kotlin-build', 'kotlin-review', 'kotlin-test', 'learn', 'learn-eval',
  'loop-start', 'loop-status', 'marketing-campaign', 'model-route', 'multi-backend',
  'multi-execute', 'multi-frontend', 'multi-plan', 'multi-workflow', 'orch-add-feature',
  'orch-build-mvp', 'orch-change-feature', 'orch-fix-defect', 'orch-refine-code', 'orch-review',
  'pm2', 'pr', 'project-init', 'projects', 'promote', 'prp-commit', 'prp-implement', 'prp-plan',
  'prp-pr', 'prp-prd', 'prune', 'python-review', 'quality-gate', 'react-build', 'react-review',
  'react-test', 'resume-session', 'review-pr', 'rust-build', 'rust-review', 'rust-test',
  'santa-loop', 'save-session', 'sessions', 'setup-pm', 'skill-create', 'skill-health',
  'skill-host-compat', 'token-card', 'update-codemaps', 'vue-review',
]);

const RETIRED_BY_KIND = Object.freeze({
  agent: RETIRED_AGENT_REGISTRATIONS,
  command: RETIRED_COMMAND_REGISTRATIONS,
});

function retiredNames(kind) {
  return RETIRED_BY_KIND[kind] || [];
}

const ECC_REGISTRATION_FILE = Object.freeze({
  agent: name => `prompts/agents/${name}.txt`,
  command: name => `commands/${name}.md`,
});

const FILE_REFERENCE = /^\{file:([^}]+)\}(?:\s*\$ARGUMENTS)?$/;

/**
 * True only when the entry still carries the ECC-owned file reference for a
 * retired registration: the exact template reference, or that same file
 * resolved inside the managed config root. A same-named entry pointing anywhere
 * else (for example `{file:/owner/commands/aside.md}`) belongs to the owner and
 * is preserved. `destinationPath` is the config file being merged; its
 * directory is the managed root.
 */
function isRetiredEccRegistration(kind, name, entry, destinationPath) {
  if (!retiredNames(kind).includes(name)) return false;
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const reference = kind === 'agent' ? entry.prompt : entry.template;
  if (typeof reference !== 'string') return false;
  const match = reference.match(FILE_REFERENCE);
  if (!match) return false;
  const configured = match[1];
  const managed = ECC_REGISTRATION_FILE[kind];
  if (!managed) return false;
  if (configured === managed(name)) return true;
  if (!destinationPath || !path.isAbsolute(configured)) return false;
  return path.resolve(configured) === path.resolve(path.dirname(destinationPath), managed(name));
}

/**
 * True when the entry's file reference resolves inside the managed
 * `prompts/agents` or `commands` directory of the config being merged. Used to
 * report ECC-shaped registrations ECC cannot prove it owns; it never authorizes
 * a delete on its own.
 */
function resolvesInsideManagedRoot(kind, entry, destinationPath) {
  if (!destinationPath || !entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const reference = kind === 'agent' ? entry.prompt : entry.template;
  if (typeof reference !== 'string') return false;
  const match = reference.match(FILE_REFERENCE);
  if (!match) return false;
  const folder = kind === 'agent' ? 'prompts/agents/' : 'commands/';
  const extension = kind === 'agent' ? '.txt' : '.md';
  const configRoot = path.dirname(destinationPath);
  const candidate = path.isAbsolute(match[1])
    ? path.resolve(match[1])
    : path.resolve(configRoot, match[1]);
  const relative = path.relative(configRoot, candidate).split(path.sep).join('/');
  if (!relative.startsWith(folder)) return false;
  const base = relative.slice(folder.length);
  return base.endsWith(extension) && !base.includes('/');
}

module.exports = {
  RETIRED_AGENT_REGISTRATIONS,
  RETIRED_COMMAND_REGISTRATIONS,
  isRetiredEccRegistration,
  resolvesInsideManagedRoot,
  retiredNames,
};
