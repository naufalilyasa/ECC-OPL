'use strict';

/**
 * P4a workflow bridge.
 *
 * One cohesive module that turns the closed P1 resolver and P3 routing adapter
 * into an executable, owner-confirmable supplemental review:
 *
 *   1. buildRuntimeCatalog      — runtime-native catalogue, no hardcoded models
 *   2. planSupplementalReview   — decision + complete assignment + binding digest
 *   3. prepareRun               — single-use prepared run record
 *   4. dispatchConfirmedAssignment — one dispatch, revalidated bytes, advisory result
 *   5. recordAdvisoryEvidence   — bound work-item evidence, never a gate
 *
 * A routing decision is not authorization. The binding digest is what the owner
 * confirms; the prepared record is single-use. This remains a cooperative
 * boundary: it is not signed and another same-user process can forge or delete
 * the record. It prevents ordinary replay and post-confirmation mutation, not a
 * hostile local user.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  ASSIGNMENT_ID_RE,
  EXTERNAL_ROLES,
  HEX64,
  KNOWN_ROLES,
  MANDATORY_ROLE,
  MANDATORY_SCOPE,
  MANAGED_DELEGATIONS,
  ROUTING_SCOPE,
  SPECIALIST_ROLE_BY_COMMAND,
  SPECIALIST_ROLES,
  RoutingError,
  buildAssignmentPrompt,
  resolveRoutingDecision,
  validateAssignmentRecord,
} = require('./decision');
const { dispatchExternalAssignment } = require('./herdr');
const managedAgy = require('./managed-agy');
const agyModels = require('./agy-models');
const { EFFORT_LEVELS: CODEBUDDY_EFFORT_LEVELS } = require('./codebuddy');
const { FREEPI_VARIANTS } = require('./freepi-cli');
const { stripJsonc } = require('../lib/jsonc');

const DEFAULT_TTL_SECONDS = 2 * 60 * 60;
const RUN_RECORD_VERSION = 1;
const MANAGED_AGY_TRANSPORTS = Object.freeze(['herdr', 'managed-agy']);
const MAX_ARTIFACT_BYTES = 16 * 1024 * 1024;
const CREDENTIAL_NAME_RE = /(^|[\\/])(\.env(\..*)?|id_rsa|id_ed25519|credentials|auth\.json)(\.|$)/i;
const REVIEW_SCOPE_VERSION = 1;
const REVIEW_SCOPE_STATUSES = Object.freeze(['added', 'modified', 'deleted', 'renamed', 'unchanged']);
const SAFE_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/@{}^~:-]{0,255}$/;

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function unavailable(code, reason, extra = {}) {
  return { available: false, code, reason, ...extra };
}

function readJsoncIfPresent(file) {
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(stripJsonc(fs.readFileSync(file, 'utf8')));
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function addModels(target, value) {
  if (typeof value === 'string' && value.trim() !== '') target.add(value.trim());
}

/**
 * Record one model reference in either supported OpenCode shape: the compact
 * `provider/model#variant` string or the expanded `{ providerID, model,
 * variant }` object. Only identifiers are collected.
 */
function addModelReference(target, value) {
  if (typeof value === 'string') {
    const reference = value.trim();
    if (reference === '') return;
    const separator = reference.indexOf('#');
    const model = separator === -1 ? reference : reference.slice(0, separator);
    const variant = separator === -1 ? '' : reference.slice(separator + 1);
    addModels(target.models, model);
    addModels(target.variants, variant);
    return;
  }
  if (!isPlainObject(value)) return;
  const model = typeof value.model === 'string' ? value.model.trim() : '';
  const provider = typeof value.providerID === 'string' ? value.providerID.trim() : '';
  if (model !== '') addModels(target.models, provider !== '' && !model.includes('/') ? `${provider}/${model}` : model);
  addModels(target.variants, value.variant);
}

/**
 * The OpenCode configuration files that actually apply, in the documented
 * lowest-to-highest precedence order. Both `opencode.json` and `opencode.jsonc`
 * are real config files at every location.
 */
function opencodeConfigFiles({ repositoryRoot, homeDir, env } = {}) {
  const home = path.resolve(homeDir || os.homedir());
  const project = path.resolve(repositoryRoot || process.cwd());
  const configHome = env && typeof env.XDG_CONFIG_HOME === 'string' && path.isAbsolute(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME
    : path.join(home, '.config');
  const systemDirs = process.platform === 'darwin'
    ? ['/Library/Application Support/opencode', '/etc/opencode']
    : process.platform === 'win32'
      ? [path.join(process.env.ProgramData || 'C:\\ProgramData', 'opencode')]
      : ['/etc/opencode'];
  const dirs = [
    path.join(configHome, 'opencode'),
    project,
    path.join(project, '.opencode'),
    ...systemDirs,
  ];
  return dirs.flatMap(dir => [path.join(dir, 'opencode.json'), path.join(dir, 'opencode.jsonc')]);
}

/**
 * Derive a catalogue from runtime-native configuration. Only identifiers are
 * copied: provider options, tokens and authentication data are never read into
 * the catalogue or printed.
 *
 * - OpenCode: every applying config file (JSON and JSONC), the V1 `agent` and
 *   V2 `agents` maps, compact and expanded model references, provider models
 *   and declared variants.
 * - Antigravity CLI: roles exist, but no structured configured model list does.
 *   Prompt filenames are recorded as sources only, never as proof of an agent.
 */
function buildRuntimeCatalog({ repositoryRoot, homeDir, env, agyPath, agyModels: suppliedAgyModels } = {}) {
  const project = path.resolve(repositoryRoot || process.cwd());
  const home = path.resolve(homeDir || os.homedir());
  const models = new Set();
  const variants = new Set();
  const sources = [];
  const target = { models, variants };

  for (const file of opencodeConfigFiles({ repositoryRoot: project, homeDir: home, env })) {
    const config = readJsoncIfPresent(file);
    if (!config) continue;
    sources.push(file);
    addModelReference(target, config.model);
    addModels(variants, config.variant);
    for (const agents of [config.agent, config.agents]) {
      if (!isPlainObject(agents)) continue;
      for (const agent of Object.values(agents)) {
        if (!isPlainObject(agent)) continue;
        addModelReference(target, agent.model);
        addModels(variants, agent.variant);
      }
    }
    for (const provider of [
      ...Object.values(isPlainObject(config.provider) ? config.provider : {}),
      ...Object.values(isPlainObject(config.providers) ? config.providers : {}),
    ]) {
      if (!isPlainObject(provider) || !isPlainObject(provider.models)) continue;
      for (const [id, model] of Object.entries(provider.models)) {
        addModels(models, id);
        if (!isPlainObject(model) || !Array.isArray(model.variants)) continue;
        for (const variant of model.variants) {
          addModels(variants, typeof variant === 'string' ? variant : isPlainObject(variant) ? variant.id : '');
        }
      }
    }
  }

  const opencode = { roles: [...EXTERNAL_ROLES], sources };
  if (models.size > 0) opencode.models = [...models].sort();
  if (variants.size > 0) opencode.variants = [...variants].sort();

  const agySources = [];
  const promptsDir = path.join(project, '.opencode', 'prompts', 'agents');
  if (fs.existsSync(promptsDir) && fs.statSync(promptsDir).isDirectory()) agySources.push(promptsDir);
  const antigravity = { roles: [...EXTERNAL_ROLES], sources: agySources, variants: [] };
  // Models are never hardcoded: an explicit list or the bound binary's own
  // `agy models` listing supplies them. Without one, explicit model values keep
  // failing closed (ROUTING_MODEL_CATALOGUE_MISSING).
  let availableAgyModels = Array.isArray(suppliedAgyModels)
    ? suppliedAgyModels.filter(item => typeof item === 'string' && item.trim() !== '')
    : null;
  if (availableAgyModels === null && typeof agyPath === 'string' && agyPath.trim() !== '') {
    const listed = agyModels.listAgyModels({ agyPath });
    if (listed.ok) availableAgyModels = listed.models;
  }
  if (availableAgyModels && availableAgyModels.length > 0) {
    antigravity.models = [...new Set(availableAgyModels)].sort();
  }

  // CodeBuddy: identifiers come from the local settings file only (main model,
  // subagent model pins, variant models and model context-window keys). No
  // hardcoded ids and no provider credentials are read into the catalogue.
  const codebuddyModels = new Set();
  const codebuddySources = [];
  const codebuddySettingsPath = path.join(home, '.codebuddy', 'settings.json');
  try {
    const settings = JSON.parse(fs.readFileSync(codebuddySettingsPath, 'utf8'));
    if (isPlainObject(settings)) {
      codebuddySources.push(codebuddySettingsPath);
      addModels(codebuddyModels, settings.model);
      if (isPlainObject(settings.subagents) && isPlainObject(settings.subagents.agents)) {
        for (const agent of Object.values(settings.subagents.agents)) {
          if (isPlainObject(agent)) addModels(codebuddyModels, agent.model);
        }
      }
      if (isPlainObject(settings.variantModels)) {
        for (const value of Object.values(settings.variantModels)) addModels(codebuddyModels, value);
      }
      if (isPlainObject(settings.modelContextWindows)) {
        for (const id of Object.keys(settings.modelContextWindows)) addModels(codebuddyModels, id);
      }
    }
  } catch {
    // A missing or unreadable local settings file leaves the CodeBuddy catalogue empty.
  }
  const codebuddy = {
    roles: [...EXTERNAL_ROLES],
    sources: codebuddySources,
    variants: [...CODEBUDDY_EFFORT_LEVELS],
  };
  if (codebuddyModels.size > 0) codebuddy.models = [...codebuddyModels].sort();

  // freepi-cli: identifiers come from the local freepi model cache only; the
  // variant vocabulary is the adapter's fixed thinking-level enum.
  const freepiModels = new Set();
  const freepiSources = [];
  const freepiCachePath = path.join(home, '.free-pi', 'agent', 'model-list-cache.json');
  try {
    const cache = JSON.parse(fs.readFileSync(freepiCachePath, 'utf8'));
    const listed = cache && Array.isArray(cache.models) ? cache.models : [];
    if (listed.length > 0) freepiSources.push(freepiCachePath);
    for (const model of listed) {
      if (isPlainObject(model)) addModels(freepiModels, model.id);
    }
  } catch {
    // A missing or unreadable local cache leaves the catalogue empty; explicit
    // model values then keep failing closed.
  }
  const freepi = {
    roles: [...EXTERNAL_ROLES],
    sources: freepiSources,
    variants: [...FREEPI_VARIANTS],
  };
  if (freepiModels.size > 0) freepi.models = [...freepiModels].sort();
  return {
    opencode,
    'antigravity-cli': antigravity,
    'codebuddy-cli': codebuddy,
    'freepi-cli': freepi,
  };
}

/**
 * R1 unified managed dispatch resolution.
 *
 * One read-only decision for a managed role: it reuses the single canonical
 * resolver and the runtime catalogue, and returns the resolved runtime, model,
 * variant, delegation and route. It never dispatches, authorizes, writes state,
 * or contacts a peer. Every managed workflow can call this before selecting a
 * runtime instead of hardcoding a native dispatch.
 */
function resolveManagedDispatch({
  command,
  role,
  capability = null,
  currentRuntime,
  repositoryRoot,
  homeDir,
  projectRoot,
  env,
  knownRoles,
  runtimeCatalog,
  agyPath,
  agyModels: suppliedAgyModels,
} = {}) {
  if (typeof command !== 'string' || command.trim() === '') {
    return { ok: false, ...unavailable('ROUTING_COMMAND_REQUIRED', 'A governing command is required to resolve a managed role.') };
  }
  if (typeof role !== 'string' || role.trim() === '') {
    return { ok: false, ...unavailable('ROUTING_ROLE_NOT_ELIGIBLE', 'A managed role is required.') };
  }
  if (typeof currentRuntime !== 'string' || currentRuntime.trim() === '') {
    return { ok: false, ...unavailable('ROUTING_RUNTIME_UNKNOWN', 'The current runtime is required.') };
  }
  const repository = typeof repositoryRoot === 'string' && repositoryRoot.trim() !== ''
    ? path.resolve(repositoryRoot)
    : process.cwd();
  const effectiveKnownRoles = Array.isArray(knownRoles) && knownRoles.length > 0
    ? knownRoles
    : KNOWN_ROLES;
  try {
    const decision = resolveRoutingDecision({
      role,
      capability,
      currentRuntime,
      knownRoles: effectiveKnownRoles,
      runtimeCatalog: runtimeCatalog || buildRuntimeCatalog({
        currentRuntime,
        repositoryRoot: repository,
        homeDir,
        agyPath,
        agyModels: suppliedAgyModels,
      }),
      command,
      homeDir,
      projectRoot: projectRoot || repository,
      env,
    });
    return {
      ok: true,
      available: true,
      command: decision.command,
      role: decision.role,
      mode: decision.mode,
      transport: decision.transport,
      runtime: decision.runtime,
      peerKind: decision.peerKind,
      delegation: decision.resolver.delegation,
      model: decision.requested.model,
      variant: decision.requested.variant,
      commandClass: decision.commandClass,
      externalRole: decision.externalRole,
      mandatory: decision.mandatory,
      capability: decision.capability,
      specialistRole: decision.specialistRole,
      authorizationRequired: decision.authorizationRequired,
      authorizationKind: decision.authorizationKind,
      requiresOwnerOptIn: decision.resolver.requiresOwnerOptIn,
      sources: decision.sources,
      warnings: decision.warnings,
    };
  } catch (error) {
    return {
      ok: false,
      ...unavailable(
        error && typeof error.code === 'string' ? error.code : 'ROUTING_DECISION_FAILED',
        error && error.message ? error.message : String(error),
      ),
    };
  }
}

/**
 * AR2-02: one printed argv per shared managed delegation. The doctor and the
 * CLI both read MANAGED_DELEGATIONS; this prints the exact argv a host would
 * run for each definition so the two surfaces can be compared case by case.
 */
function managedResolutions({
  currentRuntime,
  repositoryRoot,
  homeDir,
  projectRoot,
  knownRoles,
  runtimeCatalog,
} = {}) {
  const repository = typeof repositoryRoot === 'string' && repositoryRoot.trim() !== ''
    ? path.resolve(repositoryRoot)
    : process.cwd();
  return MANAGED_DELEGATIONS.map(entry => {
    const argv = [
      'resolve',
      '--command', entry.command,
      '--role', entry.role,
      ...(entry.capability ? ['--capability', entry.capability] : []),
      '--current-runtime', String(currentRuntime),
      '--repository', repository,
      ...(homeDir ? ['--home', String(homeDir)] : []),
      ...(projectRoot ? ['--project', String(projectRoot)] : []),
    ];
    return {
      command: entry.command,
      role: entry.role,
      capability: entry.capability,
      argv,
      resolution: resolveManagedDispatch({
        command: entry.command,
        role: entry.role,
        capability: entry.capability,
        currentRuntime,
        repositoryRoot: repository,
        homeDir,
        projectRoot,
        knownRoles,
        runtimeCatalog,
      }),
    };
  });
}

/**
 * Resolve the artifact to a contained regular file and prove its actual bytes.
 * A caller-supplied digest must match. Symlinks are resolved first, so a link
 * that escapes the repository is out of scope.
 */
function resolveArtifact({ artifactPath, artifactSha256, repositoryRoot } = {}) {
  const repository = fs.realpathSync(path.resolve(repositoryRoot));
  if (artifactPath === undefined || artifactPath === null) {
    if (artifactSha256 !== undefined && artifactSha256 !== null
      && String(artifactSha256).trim().toLowerCase() !== 'n/a') {
      throw new RoutingError('ROUTING_ARTIFACT_MISMATCH', 'artifactSha256 must be absent or "n/a" when no artifact is supplied.');
    }
    return { artifactPath: null, artifactSha256: 'n/a' };
  }
  if (typeof artifactPath !== 'string' || artifactPath.trim() === '') {
    throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', 'artifactPath must be a non-empty string.');
  }
  const requested = path.isAbsolute(artifactPath)
    ? artifactPath
    : path.resolve(repository, artifactPath);
  let resolved;
  try {
    resolved = fs.realpathSync(requested);
  } catch {
    throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', `Artifact does not exist: ${artifactPath}`, { artifactPath });
  }
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', `Artifact is not readable: ${artifactPath}`, { artifactPath });
  }
  if (!stat.isFile()) {
    throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', 'Artifact must be a regular file.', { artifactPath });
  }
  if (stat.size > MAX_ARTIFACT_BYTES) {
    throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', 'Artifact exceeds the 16 MiB review limit.', {
      artifactPath,
      size: stat.size,
    });
  }
  const relative = path.relative(repository, resolved);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new RoutingError('ROUTING_ARTIFACT_OUT_OF_SCOPE', 'Artifact must be inside the repository.', { artifactPath });
  }
  if (relative.split(path.sep).includes('.git')) {
    throw new RoutingError('ROUTING_ARTIFACT_OUT_OF_SCOPE', 'Artifact must not be inside .git.', { artifactPath });
  }
  if (CREDENTIAL_NAME_RE.test(relative)) {
    throw new RoutingError('ROUTING_ARTIFACT_OUT_OF_SCOPE', 'Artifact name looks like a credential file.', { artifactPath });
  }
  const bytes = (() => {
    try {
      return fs.readFileSync(resolved);
    } catch {
      throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', `Artifact is not readable: ${artifactPath}`, { artifactPath });
    }
  })();
  const actual = sha256(bytes);
  if (artifactSha256 !== undefined && artifactSha256 !== null) {
    const declared = String(artifactSha256).trim().toLowerCase();
    if (!HEX64.test(declared) || declared !== actual) {
      throw new RoutingError('ROUTING_ARTIFACT_MISMATCH', 'The supplied artifact digest does not match the file bytes.', {
        artifactPath,
        expected: declared,
        actual,
      });
    }
  }
  return { artifactPath: resolved, artifactSha256: actual };
}

/**
 * Canonical review-scope framing. The digest is over these exact bytes, never
 * over JSON whitespace, so two writers with the same scope produce the same
 * `scopeSha256`.
 */
function canonicalScopeBytes(scope) {
  const header = [
    'version', String(scope.version),
    'repository', scope.repository,
    'worktree', scope.worktree,
    'base', scope.base === null ? '-' : scope.base,
    'target', scope.target === null ? '-' : scope.target,
  ];
  let text = `${header.join('\0')}\0`;
  for (const file of scope.files) {
    text += ['file', file.path, file.status, file.sha256 === null ? '-' : file.sha256].join('\0') + '\0';
  }
  return Buffer.from(text, 'utf8');
}

function scopeDigest(scope) {
  return sha256(canonicalScopeBytes(scope));
}

function assertSafeRef(value, field) {
  if (value === null) return;
  if (typeof value !== 'string' || !SAFE_REF_RE.test(value) || value.includes('..')) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `${field} must be a safe git ref or null.`, { field });
  }
}

function assertScopePath(repository, entry) {
  if (typeof entry !== 'string' || entry.trim() === '') {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'Each scoped path must be a non-empty string.');
  }
  const normalized = entry.replace(/\\/g, '/');
  if (path.isAbsolute(normalized) || normalized.split('/').some(part => part === '..' || part === '' || part === '.')) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Scoped path "${entry}" is not a canonical repo-relative path.`);
  }
  if (normalized.split('/').includes('.git')) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Scoped path "${entry}" is inside .git.`);
  }
  if (CREDENTIAL_NAME_RE.test(normalized)) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Scoped path "${entry}" looks like a credential file.`);
  }
  const requested = path.resolve(repository, normalized);
  const relative = path.relative(repository, requested);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Scoped path "${entry}" is outside the repository.`);
  }
  return { normalized, requested };
}

/**
 * Prove a scoped path's real location is the lexical path inside the
 * repository. A symlinked intermediate component could otherwise read bytes
 * from outside the reviewed tree while the manifest path looks contained.
 */
function assertNoScopeSymlinkTraversal(repository, requested, normalized) {
  let real;
  try {
    real = fs.realpathSync(requested);
  } catch {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Scoped path "${normalized}" is missing.`);
  }
  const relative = path.relative(repository, real);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Scoped path "${normalized}" escapes the repository.`);
  }
  if (real !== requested) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Scoped path "${normalized}" must not traverse a symlink.`);
  }
}

/**
 * Validate one review-scope manifest and recompute the live code snapshot.
 * The manifest bytes are an artifact; `scopeSha256` is the actual content/diff
 * identity the verifier requires. A caller must recompute this before input and
 * again before accepting a result.
 */
function resolveReviewScope({ reviewScopePath, repositoryRoot } = {}) {
  const repository = fs.realpathSync(path.resolve(repositoryRoot));
  const manifest = resolveArtifact({ artifactPath: reviewScopePath, repositoryRoot: repository });
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(manifest.artifactPath, 'utf8'));
  } catch (error) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Review scope is not valid JSON: ${error.message}`);
  }
  if (!isPlainObject(parsed)) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'Review scope must be a JSON object.');
  }
  const allowed = new Set(['version', 'repository', 'worktree', 'base', 'target', 'files', 'scopeSha256']);
  for (const key of Object.keys(parsed)) {
    if (!allowed.has(key)) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Review scope has an unexpected field "${key}".`);
    }
  }
  if (parsed.version !== REVIEW_SCOPE_VERSION) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Review scope version must be ${REVIEW_SCOPE_VERSION}.`);
  }
  if (parsed.repository !== repository || parsed.worktree !== repository) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'Review scope repository/worktree does not match the resolved repository.');
  }
  assertSafeRef(parsed.base, 'base');
  assertSafeRef(parsed.target, 'target');
  if (!Array.isArray(parsed.files) || parsed.files.length === 0) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'Review scope must declare at least one file.');
  }

  const seen = new Set();
  let previous = null;
  const files = [];
  for (const entry of parsed.files) {
    if (!isPlainObject(entry)) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'Each review-scope file entry must be an object.');
    }
    const keys = Object.keys(entry).sort().join(',');
    if (keys !== 'path,sha256,status') {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'Each review-scope file entry must contain exactly path, status, and sha256.');
    }
    if (!REVIEW_SCOPE_STATUSES.includes(entry.status)) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Unsupported review-scope status "${entry.status}".`);
    }
    const { normalized, requested } = assertScopePath(repository, entry.path);
    if (seen.has(normalized)) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Duplicate review-scope path "${normalized}".`);
    }
    if (previous !== null && normalized <= previous) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'Review-scope files must be sorted by path and unique.');
    }
    seen.add(normalized);
    previous = normalized;

    if (entry.status === 'deleted') {
      if (entry.sha256 !== null) {
        throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Deleted path "${normalized}" must carry sha256: null.`);
      }
      if (fs.existsSync(requested)) {
        throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Deleted path "${normalized}" still exists.`);
      }
      files.push({ path: normalized, status: 'deleted', sha256: null });
      continue;
    }

    if (typeof entry.sha256 !== 'string' || !HEX64.test(entry.sha256)) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Path "${normalized}" must carry a 64-hex content digest.`);
    }
    let stat;
    try {
      stat = fs.lstatSync(requested);
    } catch {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Scoped path "${normalized}" is missing.`);
    }
    if (stat.isSymbolicLink()) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Scoped path "${normalized}" is a symlink.`);
    }
    if (!stat.isFile()) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Scoped path "${normalized}" is not a regular file.`);
    }
    assertNoScopeSymlinkTraversal(repository, requested, normalized);
    let actual;
    try {
      actual = sha256(fs.readFileSync(requested));
    } catch {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Scoped path "${normalized}" is not readable.`);
    }
    if (actual !== entry.sha256) {
      throw new RoutingError(
        'RESULT_ARTIFACT_CHANGED',
        `Scoped content changed for "${normalized}".`,
        { path: normalized, expected: entry.sha256, actual },
      );
    }
    files.push({ path: normalized, status: entry.status, sha256: actual });
  }

  const scope = {
    version: REVIEW_SCOPE_VERSION,
    repository,
    worktree: repository,
    base: parsed.base,
    target: parsed.target,
    files,
  };
  const actualScopeSha256 = scopeDigest(scope);
  if (typeof parsed.scopeSha256 !== 'string' || !HEX64.test(parsed.scopeSha256)
    || parsed.scopeSha256 !== actualScopeSha256) {
    throw new RoutingError(
      'ROUTING_REVIEW_SCOPE_INVALID',
      'The declared scopeSha256 does not match the canonical scoped content.',
      { expected: parsed.scopeSha256, actual: actualScopeSha256 },
    );
  }
  return {
    manifestPath: manifest.artifactPath,
    manifestSha256: manifest.artifactSha256,
    scopeSha256: actualScopeSha256,
    files,
    base: parsed.base,
    target: parsed.target,
    worktree: repository,
    repository,
  };
}

function verifyReviewScopeSnapshot({ reviewScopePath, repositoryRoot, expectedScopeSha256, expectedManifestSha256 } = {}) {
  const scope = resolveReviewScope({ reviewScopePath, repositoryRoot });
  if (expectedManifestSha256 !== undefined && scope.manifestSha256 !== expectedManifestSha256) {
    throw new RoutingError(
      'RESULT_ARTIFACT_CHANGED',
      'The review-scope manifest changed while the assignment ran; the result was discarded.',
      { expected: expectedManifestSha256, actual: scope.manifestSha256 },
    );
  }
  if (scope.scopeSha256 !== expectedScopeSha256) {
    throw new RoutingError(
      'RESULT_ARTIFACT_CHANGED',
      'The review-scope content changed while the assignment ran; the result was discarded.',
      { expected: expectedScopeSha256, actual: scope.scopeSha256 },
    );
  }
  return scope;
}

function containedScopeOutput(repository, output) {
  if (typeof output !== 'string' || output.trim() === '') {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'The scope output path is required.');
  }
  const requested = path.isAbsolute(output) ? output : path.resolve(repository, output);
  const lexical = path.relative(repository, requested);
  if (lexical === '' || lexical.startsWith('..') || path.isAbsolute(lexical)) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'The scope output must be inside the repository.');
  }
  const parent = path.dirname(requested);
  const relativeParent = path.relative(repository, parent);
  let parentCursor = repository;
  for (const part of relativeParent.split(path.sep)) {
    if (part === '') continue;
    parentCursor = path.join(parentCursor, part);
    let stat;
    try {
      stat = fs.lstatSync(parentCursor);
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        fs.mkdirSync(parentCursor);
        continue;
      }
      throw error;
    }
    if (stat.isSymbolicLink()) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'The scope output parent must not contain a symlink.');
    }
    if (!stat.isDirectory()) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'The scope output parent must be a directory.');
    }
  }
  const realParent = fs.realpathSync(parent);
  const relative = path.relative(repository, realParent);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'The scope output must be inside the repository.');
  }
  let current = repository;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'The scope output parent must not contain a symlink.');
    }
  }
  return path.join(realParent, path.basename(requested));
}

/**
 * Build a canonical review-scope manifest. The CLI labels every present file
 * `modified` and every absent file `deleted`; a supplied manifest may use
 * `added`/`renamed`/`unchanged` with an explicit content hash. The content
 * digest, not the label, is the binding.
 */
function buildReviewScope({ repositoryRoot, base = null, target = null, files = [], deleted = [], output } = {}) {
  const repository = fs.realpathSync(path.resolve(repositoryRoot));
  assertSafeRef(base, 'base');
  assertSafeRef(target, 'target');
  const list = [];
  const seen = new Set();
  const add = (entry, status, digest) => {
    const { normalized } = assertScopePath(repository, entry);
    if (seen.has(normalized)) return;
    seen.add(normalized);
    list.push({ path: normalized, status, sha256: digest });
  };
  for (const file of Array.isArray(files) ? files : []) {
    const { requested, normalized } = assertScopePath(repository, file);
    if (!fs.existsSync(requested)) {
      add(normalized, 'deleted', null);
      continue;
    }
    const stat = fs.lstatSync(requested);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Scoped path "${normalized}" must be a regular file.`);
    }
    assertNoScopeSymlinkTraversal(repository, requested, normalized);
    add(normalized, 'modified', sha256(fs.readFileSync(requested)));
  }
  for (const file of Array.isArray(deleted) ? deleted : []) {
    const { requested, normalized } = assertScopePath(repository, file);
    if (fs.existsSync(requested)) {
      throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', `Deleted path "${normalized}" still exists.`);
    }
    add(normalized, 'deleted', null);
  }
  if (list.length === 0) {
    throw new RoutingError('ROUTING_REVIEW_SCOPE_INVALID', 'A review scope needs at least one file.');
  }
  list.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const scope = {
    version: REVIEW_SCOPE_VERSION,
    repository,
    worktree: repository,
    base,
    target,
    files: list,
  };
  scope.scopeSha256 = scopeDigest(scope);
  const outputPath = containedScopeOutput(repository, output);
  const manifestSha256 = sha256(`${JSON.stringify(scope, null, 2)}\n`);
  try {
    fs.writeFileSync(outputPath, `${JSON.stringify(scope, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    throw new RoutingError('ROUTING_EVIDENCE_UNAVAILABLE', `Cannot write review scope: ${error.message}`);
  }
  return {
    ok: true,
    path: outputPath,
    manifestSha256,
    scopeSha256: scope.scopeSha256,
    files: list.length,
  };
}

function authorizationFor(decision, assignment, repository, bindingSha256, authorized, extra = {}) {
  const mandatory = decision.mandatory === true;
  return {
    authorized,
    command: decision.command,
    role: decision.role,
    peerRuntime: decision.runtime,
    repository,
    assignmentId: assignment.assignmentId,
    scope: mandatory ? MANDATORY_SCOPE : ROUTING_SCOPE,
    bindingSha256,
    requested: decision.requested,
    commandClass: decision.commandClass,
    ...(extra.transport ? { transport: extra.transport } : {}),
    ...(extra.ownerSessionId ? { ownerSessionId: extra.ownerSessionId } : {}),
    ...(extra.managedBinding ? { managedBinding: extra.managedBinding } : {}),
    ...(mandatory ? {
      mandatory: true,
      capability: decision.capability,
      specialistRole: decision.specialistRole,
      ownerOptIn: extra.ownerOptIn === true,
      independenceAttested: extra.independenceAttested === true,
    } : {}),
  };
}

function bindingPayload({ decision, assignment, repository, prompt, evidence = null, reviewScope = null, managed = null, runId = null }) {
  const mandatory = decision.mandatory === true;
  const binding = {
    command: decision.command,
    role: decision.role,
    peerRuntime: decision.runtime,
    repository,
    assignmentId: assignment.assignmentId,
    objective: assignment.objective,
    artifactPath: assignment.artifactPath,
    artifactSha256: assignment.artifactSha256,
    reviewedSha256: assignment.reviewedSha256 || assignment.artifactSha256,
    scope: mandatory ? MANDATORY_SCOPE : ROUTING_SCOPE,
    capability: decision.capability || null,
    specialistRole: decision.specialistRole || null,
    evidence: evidence ? { mode: evidence.mode, item: evidence.item || null } : null,
    reviewScope: reviewScope ? {
      manifestSha256: reviewScope.manifestSha256,
      scopeSha256: reviewScope.scopeSha256,
      base: reviewScope.base,
      target: reviewScope.target,
      fileCount: reviewScope.files.length,
    } : null,
    requestedModel: decision.requested.model,
    requestedVariant: decision.requested.variant,
    commandClass: decision.commandClass,
    promptSha256: sha256(prompt),
  };
  if (managed) {
    // The complete managed transport decision is bound: transport, owning
    // session, trusted state directory, accepted adapter identity and AGY
    // executable identity. A Herdr record keeps its legacy payload so an old
    // binding can never authorize a managed launch.
    binding.transport = 'managed-agy';
    binding.runId = runId;
    binding.managed = managed;
  }
  return binding;
}

function scopeTextFor({ decision, assignment, repository, bindingSha256, evidence = null, reviewScope = null }) {
  const model = decision.requested.model === null ? 'inherited' : decision.requested.model;
  const variant = decision.requested.variant === null ? 'inherited' : decision.requested.variant;
  if (decision.mandatory === true) {
    const evidenceText = evidence
      ? `${evidence.mode}${evidence.item ? ` (${evidence.item})` : ''}`
      : 'unspecified';
    const scopeText = [
      'Mandatory specialist external review (decision-eligible for this review step only; never an approval)',
      `COMMAND: ${decision.command}`,
      `ROLE: ${decision.specialistRole}`,
      `CAPABILITY: ${decision.capability}`,
      `PEER RUNTIME: ${decision.runtime} (${decision.peerKind})`,
      `REPOSITORY: ${repository}`,
      `ASSIGNMENT: ${assignment.assignmentId}`,
      `OBJECTIVE: ${assignment.objective}`,
      `ARTIFACT: ${assignment.artifactPath === null ? 'none' : assignment.artifactPath}`,
      `ARTIFACT SHA-256: ${assignment.artifactSha256}`,
      `REVIEWED SNAPSHOT SHA-256: ${assignment.reviewedSha256}`,
      `EVIDENCE MODE: ${evidenceText}`,
      `MODEL: ${model}`,
      `VARIANT: ${variant}`,
      `SCOPE: ${MANDATORY_SCOPE}`,
      `CONFIRM: ${bindingSha256}`,
    ];
    if (reviewScope) {
      scopeText.push(`FILES: ${reviewScope.files.length}`);
      scopeText.push(`BASE: ${reviewScope.base === null ? 'none' : reviewScope.base}`);
      scopeText.push(`TARGET: ${reviewScope.target === null ? 'none' : reviewScope.target}`);
    }
    scopeText.push('INDEPENDENCE: the owner must attest that the peer did not author the reviewed artifact.');
    return scopeText.join('\n');
  }
  return [
    'Supplemental external review (advisory evidence only)',
    `COMMAND: ${decision.command}`,
    `ROLE: ${decision.role}`,
    `PEER RUNTIME: ${decision.runtime} (${decision.peerKind})`,
    `REPOSITORY: ${repository}`,
    `ASSIGNMENT: ${assignment.assignmentId}`,
    `OBJECTIVE: ${assignment.objective}`,
    `ARTIFACT: ${assignment.artifactPath === null ? 'none' : assignment.artifactPath}`,
    `ARTIFACT SHA-256: ${assignment.artifactSha256}`,
    `MODEL: ${model}`,
    `VARIANT: ${variant}`,
    `SCOPE: ${ROUTING_SCOPE}`,
    `CONFIRM: ${bindingSha256}`,
  ].join('\n');
}

/**
 * Resolve configuration into a complete, confirmable assignment. Pure: no files
 * are written and no transport is contacted.
 */
const ITEM_ID_RE = /^WI-\d{8}-\d{3,}-[a-z0-9-]+$/;

function planReview(options = {}, mode = 'advisory') {
  const {
    command,
    role,
    currentRuntime,
    repositoryRoot,
    assignmentId,
    objective,
    artifactPath,
    artifactSha256,
    reviewScopePath,
    runtimeCatalog,
    homeDir,
    projectRoot,
    knownRoles,
    externalMandatory,
    evidenceMode,
    item,
    managedBinding = null,
    runId = null,
    transport = 'herdr',
    agyPath,
    agyModels: suppliedAgyModels,
  } = options;
  const mandatory = mode === 'mandatory';
  if (!mandatory && (externalMandatory === true || (role && SPECIALIST_ROLES.includes(role)))) {
    return unavailable(
      'ROUTING_MANDATORY_OPT_IN_REQUIRED',
      'A specialist role or mandatory request is not valid on the advisory path; use the explicit mandatory path and its per-run owner token.',
    );
  }
  if (mandatory) {
    if (externalMandatory !== true) {
      return unavailable('ROUTING_MANDATORY_OPT_IN_REQUIRED', 'The explicit --opt-in-external-mandatory owner token is required.');
    }
    const expectedRole = SPECIALIST_ROLE_BY_COMMAND[command];
    if (!expectedRole) {
      return unavailable('ROUTING_COMMAND_NOT_PERMITTED', `Command "${command}" has no authorized mandatory specialist role.`);
    }
    if (role !== undefined && role !== expectedRole) {
      return unavailable(
        'ROUTING_EXTERNAL_ROLE_MISMATCH',
        `Command "${command}" requires the configured "${expectedRole}" role, not "${role}".`,
      );
    }
    if (!['bound', 'standalone'].includes(evidenceMode)) {
      return unavailable('ROUTING_EVIDENCE_UNAVAILABLE', 'Mandatory evidence mode must be "bound" or "standalone".');
    }
    if (evidenceMode === 'standalone' && command === 'code-review-quick') {
      return unavailable(
        'ROUTING_STANDALONE_EVIDENCE_UNSUPPORTED',
        'Standalone mandatory external code review has no existing strict review-evidence path; re-run with a work item or use the native code-reviewer.',
      );
    }
    if (evidenceMode === 'bound') {
      if (typeof item !== 'string' || !ITEM_ID_RE.test(item)) {
        return unavailable('ROUTING_EVIDENCE_UNAVAILABLE', 'Bound mandatory evidence requires a valid --item work item id.');
      }
    } else if (item !== undefined && item !== null && item !== '') {
      return unavailable('ROUTING_EVIDENCE_UNAVAILABLE', 'Standalone mandatory evidence must not carry a work item id.');
    }
  }

  if (typeof repositoryRoot !== 'string' || repositoryRoot.trim() === '') {
    return unavailable('ROUTING_ASSIGNMENT_INVALID', 'repositoryRoot is required and never defaults.');
  }
  let repository;
  try {
    repository = fs.realpathSync(path.resolve(repositoryRoot));
  } catch {
    return unavailable('ROUTING_ASSIGNMENT_INVALID', `Repository root does not exist: ${repositoryRoot}`);
  }

  if (mandatory && evidenceMode === 'bound') {
    try {
      const itemDir = fs.realpathSync(path.join(repository, '.ecc-opl', 'work-items', item));
      const relative = path.relative(repository, itemDir);
      if (relative !== path.join('.ecc-opl', 'work-items', item)) {
        return unavailable('ROUTING_EVIDENCE_UNAVAILABLE', 'The bound work item directory escapes the repository.');
      }
    } catch {
      return unavailable('ROUTING_EVIDENCE_UNAVAILABLE', `Unknown work item: ${item}`);
    }
  }

  const effectiveRole = role || (mandatory ? SPECIALIST_ROLE_BY_COMMAND[command] : 'advisory-review');
  const effectiveAgyPath = typeof agyPath === 'string' && agyPath.trim() !== ''
    ? agyPath
    : (managedBinding && managedBinding.agy && typeof managedBinding.agy.path === 'string'
      ? managedBinding.agy.path
      : undefined);
  let decision;
  try {
    decision = resolveRoutingDecision({
      role: effectiveRole,
      capability: mandatory ? MANDATORY_ROLE : null,
      currentRuntime,
      knownRoles: knownRoles || KNOWN_ROLES,
      runtimeCatalog: runtimeCatalog || buildRuntimeCatalog({
        currentRuntime,
        repositoryRoot: repository,
        homeDir,
        agyPath: effectiveAgyPath,
        agyModels: suppliedAgyModels,
      }),
      command,
      homeDir,
      projectRoot: projectRoot || repository,
    });
  } catch (error) {
    return unavailable(
      error && typeof error.code === 'string' ? error.code : 'ROUTING_DECISION_FAILED',
      error && error.message ? error.message : String(error),
    );
  }

  if (decision.mode !== 'external') {
    return unavailable(
      'ROUTING_MODE_NOT_EXTERNAL',
      `The configuration resolves to "${decision.mode}"; only an explicit external assignment is ${mandatory ? 'mandatory' : 'supplemental'}.`,
      { decision },
    );
  }
  if (managedBinding && decision.runtime !== 'antigravity-cli') {
    return unavailable(
      'ROUTING_EXTERNAL_ROLE_MISMATCH',
      `The managed AGY transport requires the antigravity-cli peer runtime, not "${decision.runtime}".`,
      { decision },
    );
  }
  if ((decision.mandatory === true) !== mandatory) {
    return unavailable(
      'ROUTING_MANDATORY_OPT_IN_REQUIRED',
      'The resolved decision and the requested planning mode disagree.',
      { decision },
    );
  }

  let assignment;
  let reviewScope = null;
  try {
    if (mandatory && command === 'code-review-quick') {
      reviewScope = resolveReviewScope({ reviewScopePath, repositoryRoot: repository });
      const artifact = resolveArtifact({
        artifactPath: reviewScope.manifestPath,
        artifactSha256,
        repositoryRoot: repository,
      });
      assignment = validateAssignmentRecord({
        assignmentId,
        objective,
        artifactPath: artifact.artifactPath,
        artifactSha256: artifact.artifactSha256,
        reviewedSha256: reviewScope.scopeSha256,
      });
    } else {
      if (mandatory && (artifactPath === undefined || artifactPath === null || String(artifactPath).trim() === '')) {
        throw new RoutingError(
          'ROUTING_ARTIFACT_UNAVAILABLE',
          'Mandatory review requires an artifact path; a decision-eligible review cannot bind "n/a".',
        );
      }
      const artifact = resolveArtifact({ artifactPath, artifactSha256, repositoryRoot: repository });
      assignment = validateAssignmentRecord({
        assignmentId,
        objective,
        artifactPath: artifact.artifactPath,
        artifactSha256: artifact.artifactSha256,
        reviewedSha256: mandatory ? artifact.artifactSha256 : undefined,
      });
    }
  } catch (error) {
    return unavailable(
      error && typeof error.code === 'string' ? error.code : 'ROUTING_ASSIGNMENT_INVALID',
      error && error.message ? error.message : String(error),
    );
  }

  const evidence = mandatory ? { mode: evidenceMode, item: evidenceMode === 'bound' ? item : null } : null;
  let prompt;
  try {
    prompt = buildAssignmentPrompt({
      decision,
      authorization: { assignmentId: assignment.assignmentId },
      assignment,
      repositoryRoot: repository,
    });
  } catch (error) {
    return unavailable(error.code || 'ROUTING_ASSIGNMENT_INVALID', error.message);
  }

  const binding = bindingPayload({ decision, assignment, repository, prompt, evidence, reviewScope, managed: managedBinding, runId });
  const bindingSha256 = sha256(JSON.stringify(binding));
  const authorizationRequest = authorizationFor(
    decision,
    assignment,
    repository,
    bindingSha256,
    false,
    { ownerOptIn: mandatory ? true : undefined },
  );

  return {
    available: true,
    decision,
    assignment,
    binding,
    bindingSha256,
    authorizationRequest,
    prompt,
    evidence,
    reviewScope,
    scopeText: scopeTextFor({ decision, assignment, repository, bindingSha256, evidence, reviewScope }),
  };
}

function planSupplementalReview(options = {}) {
  return planReview(options, 'advisory');
}

function planMandatoryReview(options = {}) {
  return planReview(options, 'mandatory');
}

function defaultStateDir({ homeDir, repositoryRoot } = {}) {
  const home = path.resolve(homeDir || os.homedir());
  const base = process.env.XDG_STATE_HOME ? path.resolve(process.env.XDG_STATE_HOME) : path.join(home, '.local', 'state');
  return path.join(base, 'ecc-agent-routing', sha256(path.resolve(repositoryRoot)));
}

function assertRunId(runId) {
  if (typeof runId !== 'string' || !ASSIGNMENT_ID_RE.test(runId)) {
    throw new RoutingError(
      'ROUTING_ASSIGNMENT_INVALID',
      'runId must match ^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$.',
      { field: 'runId' },
    );
  }
}

function runPaths(stateDir, runId) {
  return {
    prepared: path.join(stateDir, `${runId}.json`),
    consuming: path.join(stateDir, `${runId}.consuming`),
    consumed: path.join(stateDir, `${runId}.consumed`),
    result: path.join(stateDir, `${runId}.result.json`),
  };
}

function writeJsonAtomic(file, value) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/**
 * Prepare one single-use run record outside the repository. The owner confirms
 * the bindingSha256 printed here; dispatch consumes the record exactly once.
 */
function prepareRun(options = {}) {
  const {
    runId,
    stateDir,
    homeDir,
    mode: requestedMode,
    externalMandatory,
    independenceAttested,
    transport: requestedTransport,
    agyBridge,
    agyPath,
    session,
    ...planOptions
  } = options;
  const mode = requestedMode === 'mandatory' ? 'mandatory' : 'advisory';
  const transport = requestedTransport === undefined ? 'herdr' : requestedTransport;
  if (!MANAGED_AGY_TRANSPORTS.includes(transport)) {
    return {
      ...unavailable('ROUTING_ASSIGNMENT_INVALID', `Unknown transport: ${String(transport)}`),
      runId: runId || null,
    };
  }
  let managedBinding = null;
  let preparedStateDir = stateDir;
  if (transport === 'managed-agy') {
    let repository;
    try {
      repository = fs.realpathSync(path.resolve(planOptions.repositoryRoot || ''));
    } catch {
      return { ...unavailable('ROUTING_ASSIGNMENT_INVALID', `Repository root does not exist: ${planOptions.repositoryRoot}`), runId: runId || null };
    }
    preparedStateDir = stateDir || defaultStateDir({ homeDir, repositoryRoot: repository });
    try {
      managedBinding = managedAgy.buildManagedBinding({
        bridgeRoot: agyBridge,
        agyPath,
        ownerSessionId: session || (process.env && process.env.OPENCODE_SESSION_ID),
        stateDir: preparedStateDir,
        repository,
      });
    } catch (error) {
      return { ...unavailable(error.code || 'ROUTING_ASSIGNMENT_INVALID', error.message), runId: runId || null };
    }
  }
  try {
    assertRunId(runId);
  } catch (error) {
    return { ...unavailable(error.code, error.message), runId: runId || null };
  }
  if (independenceAttested === true) {
    // Independence is a dispatch-time attestation made after the exact binding
    // is presented. Accepting it at prepare time would look like consent before
    // the owner saw the digest, so the inert flag is refused rather than ignored.
    return {
      ...unavailable(
        'ROUTING_ASSIGNMENT_INVALID',
        'The independence attestation is dispatch-time only; do not pass it while preparing an assignment.',
      ),
      runId,
    };
  }
  if (mode === 'advisory' && externalMandatory === true) {
    return {
      ...unavailable(
        'ROUTING_MANDATORY_OPT_IN_REQUIRED',
        'The mandatory owner token cannot be used on the advisory preparation path.',
      ),
      runId,
    };
  }
  const planned = mode === 'mandatory'
    ? planMandatoryReview({ ...planOptions, agyPath, homeDir, externalMandatory, managedBinding, runId, transport })
    : planSupplementalReview({ ...planOptions, agyPath, homeDir, managedBinding, runId, transport });
  if (!planned.available) return { ...planned, runId };
  if ((planned.decision.mandatory === true) !== (mode === 'mandatory')) {
    return {
      ...unavailable(
        'ROUTING_MANDATORY_OPT_IN_REQUIRED',
        'The prepared decision and the requested mode disagree.',
      ),
      runId,
    };
  }
  const dir = preparedStateDir || stateDir || defaultStateDir({
    homeDir,
    repositoryRoot: planned.authorizationRequest.repository,
  });
  const paths = runPaths(dir, runId);
  if (fs.existsSync(paths.consumed) || fs.existsSync(paths.consuming)) {
    return { ...unavailable('ROUTING_CONFIRMATION_CONSUMED', 'This run id has already been dispatched.'), runId };
  }
  if (fs.existsSync(paths.prepared)) {
    return {
      ...unavailable(
        'ROUTING_CONFIRMATION_REQUIRED',
        'This run id already has a prepared record. Dispatch it or use a new run id.',
      ),
      runId,
    };
  }
  const record = {
    recordVersion: RUN_RECORD_VERSION,
    runId,
    status: 'prepared',
    createdAt: new Date().toISOString(),
    ttlSeconds: DEFAULT_TTL_SECONDS,
    repository: planned.authorizationRequest.repository,
    binding: planned.binding,
    bindingSha256: planned.bindingSha256,
    assignment: planned.assignment,
    decision: planned.decision,
    prompt: planned.prompt,
    mode,
    transport,
    ...(managedBinding ? { managedBinding } : {}),
    mandatory: planned.decision.mandatory === true,
    capability: planned.decision.capability || null,
    specialistRole: planned.decision.specialistRole || null,
    evidenceMode: planned.evidence ? planned.evidence.mode : null,
    item: planned.evidence ? planned.evidence.item : null,
    reviewedSha256: planned.assignment.reviewedSha256,
    reviewScope: planned.reviewScope || null,
    ...(mode === 'mandatory' ? { ownerOptIn: true } : {}),
  };
  try {
    writeJsonAtomic(paths.prepared, record);
  } catch (error) {
    return {
      ...unavailable('ROUTING_CONFIRMATION_REQUIRED', `Cannot write the prepared run record: ${error.message}`),
      runId,
    };
  }
  return { ...planned, runId, stateDir: dir };
}

function baseOutcome() {
  return {
    ok: false,
    code: null,
    message: null,
    submitted: false,
    promptCalls: 0,
    promptOutcome: null,
    reconciliation: { getCalls: 0, waitCalls: 0, readCalls: 0 },
    peer: null,
    result: null,
    advisory: true,
    decisionEligible: false,
    authority: 'advisory-evidence-only',
    incomplete: false,
    bindingSha256: null,
    artifactSha256: null,
    evidenceNote: null,
  };
}

function readRunRecord(paths) {
  if (fs.existsSync(paths.consumed) || fs.existsSync(paths.consuming)) {
    return { error: 'ROUTING_CONFIRMATION_CONSUMED', message: 'This run has already been dispatched.' };
  }
  if (!fs.existsSync(paths.prepared)) {
    return { error: 'ROUTING_CONFIRMATION_REQUIRED', message: 'No prepared run exists for this id.' };
  }
  let record;
  try {
    record = JSON.parse(fs.readFileSync(paths.prepared, 'utf8'));
  } catch {
    return { error: 'ROUTING_CONFIRMATION_REQUIRED', message: 'The prepared run record is unreadable.' };
  }
  if (!isPlainObject(record) || record.recordVersion !== RUN_RECORD_VERSION || record.status !== 'prepared') {
    return { error: 'ROUTING_CONFIRMATION_REQUIRED', message: 'The prepared run record is not usable.' };
  }
  const created = Date.parse(record.createdAt);
  const ttl = typeof record.ttlSeconds === 'number' ? record.ttlSeconds : DEFAULT_TTL_SECONDS;
  if (!Number.isFinite(created) || Date.now() - created > ttl * 1000) {
    return { error: 'ROUTING_CONFIRMATION_REQUIRED', message: 'The prepared run is stale or expired.' };
  }
  return { record };
}

/**
 * Consume one prepared run and dispatch it exactly once. Bytes are revalidated
 * before input and again before a returned result is accepted.
 */
/**
 * The managed-AGY arm of the authorized dispatch seam. It launches the accepted
 * adapter, waits for its durable terminal, and hands the committed reviewer
 * output to the existing assignment verifier. The shape matches the Herdr
 * outcome so the surrounding single-use record flow is unchanged.
 */
function dispatchManagedTransport({
  runId,
  record,
  authorization,
  repository,
  stateDir,
  ownerSessionId,
  mode,
  agyBridge,
  agyPath,
  managedWaitMs,
  managedPollMs,
  managedLaunchImpl,
  managedDeps,
  signal,
  reservation,
}) {
  const outcome = {
    ok: false,
    code: null,
    message: null,
    submitted: false,
    managedExecutionId: null,
    managedRunDir: null,
    managedStages: null,
    result: null,
    advisory: true,
    decisionEligible: false,
    authority: 'advisory-evidence-only',
    incomplete: false,
  };
  const managed = managedAgy.dispatchManagedAgy({
    runId,
    assignment: record.assignment,
    authorization,
    repository,
    ownerSessionId,
    stateDir,
    bridgeRoot: agyBridge,
    agyPath,
    workspace: repository,
    prompt: record.prompt,
    model: record.decision.requested ? record.decision.requested.model : null,
    variant: record.decision.requested ? record.decision.requested.variant : null,
    command: record.decision.command,
    role: record.decision.role,
    scope: record.decision.mandatory === true ? MANDATORY_SCOPE : ROUTING_SCOPE,
    expectedBindingSha256: record.bindingSha256,
    launchImpl: managedLaunchImpl,
    deps: managedDeps,
    signal,
    reservation,
  });
  outcome.managedExecutionId = managed.managedExecutionId || null;
  outcome.managedRunDir = managed.managedRunDir || managed.runDir || null;
  outcome.managedStages = managed.stages || null;
  outcome.submitted = Boolean(managed.stages && managed.stages.launcherStarted);
  outcome.launchState = managed.launchState || (outcome.submitted ? 'launched' : 'not-launched');
  if (!managed.ok) {
    outcome.code = managed.code;
    outcome.message = managed.message;
    outcome.incomplete = true;
    return outcome;
  }
  const handoff = managedAgy.collectManagedHandoff({
    runId,
    stateDir,
    repository,
    ownerSessionId,
    assignment: record.assignment,
    mode,
    bridgeRoot: agyBridge,
    deps: managedDeps,
    waitMs: managedWaitMs === undefined ? 30 * 60 * 1000 : managedWaitMs,
    ...(managedPollMs === undefined ? {} : { pollMs: managedPollMs }),
  });
  if (outcome.managedStages) {
    outcome.managedStages.terminalObserved = Boolean(handoff.observed && handoff.observed.terminal);
    outcome.managedStages.durableTerminal = Boolean(handoff.terminal);
  }
  if (!handoff.ok) {
    outcome.code = handoff.code;
    outcome.message = handoff.message;
    outcome.details = handoff.details;
    outcome.incomplete = true;
    return outcome;
  }
  outcome.ok = true;
  outcome.result = handoff.result;
  outcome.advisory = mode !== 'mandatory';
  outcome.decisionEligible = mode === 'mandatory';
  outcome.authority = mode === 'mandatory' ? 'mandatory-specialist-review' : 'advisory-evidence-only';
  if (outcome.managedStages) outcome.managedStages.resultVerified = true;
  return outcome;
}

function dispatchConfirmedAssignment(options = {}) {
  const {
    runId,
    bindingSha256,
    stateDir,
    repositoryRoot,
    homeDir,
    env = process.env,
    transport,
    independenceAttested,
    timeoutMs,
    reconciliationTimeoutMs,
    readIntervalMs,
    maxUnchangedReads,
    sleep,
    now,
    callerPaneRun,
    agyBridge,
    agyPath,
    ownerSessionId,
    managedWaitMs,
    managedPollMs,
    managedLaunchImpl,
    managedDeps,
  } = options;
  const outcome = baseOutcome();
  let reservation = null;
  let reservationDisposition = null;
  let launchState = 'not-launched';
  let releaseStateDir = null;
  const releaseReservation = (disposition) => {
    if (!reservation || reservationDisposition) return;
    reservationDisposition = managedAgy.releaseExternalAdmission({ stateDir: releaseStateDir, reservation, disposition });
  };

  try {
    assertRunId(runId);
    if (typeof bindingSha256 !== 'string' || !HEX64.test(bindingSha256)) {
      throw new RoutingError('ROUTING_CONFIRMATION_REQUIRED', 'The confirmed binding digest is required.');
    }
    if (typeof repositoryRoot !== 'string' || repositoryRoot.trim() === '') {
      throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', 'repositoryRoot is required and never defaults.');
    }
    let repository;
    try {
      repository = fs.realpathSync(path.resolve(repositoryRoot));
    } catch {
      throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', `Repository root does not exist: ${repositoryRoot}`);
    }
    const dir = stateDir || defaultStateDir({ homeDir, repositoryRoot: repository });
    const paths = runPaths(dir, runId);
    const loaded = readRunRecord(paths);
    if (loaded.error) throw new RoutingError(loaded.error, loaded.message);
    const record = loaded.record;
    const mode = record && record.mode === 'mandatory' ? 'mandatory' : 'advisory';
    if (!isPlainObject(record.decision)
      || !isPlainObject(record.decision.requested)
      || !isPlainObject(record.assignment)
      || !isPlainObject(record.binding)
      || typeof record.prompt !== 'string'
      || typeof record.repository !== 'string'
      || typeof record.assignment.artifactSha256 !== 'string'
      || typeof record.assignment.reviewedSha256 !== 'string') {
      throw new RoutingError('ROUTING_CONFIRMATION_MISMATCH', 'The prepared run record is malformed.');
    }
    if ((record.decision.mandatory === true) !== (mode === 'mandatory')) {
      throw new RoutingError('ROUTING_MANDATORY_OPT_IN_REQUIRED', 'The prepared record mode and decision disagree.');
    }
    if (mode === 'mandatory') {
      if (independenceAttested !== true) {
        throw new RoutingError(
          'ROUTING_MANDATORY_OPT_IN_REQUIRED',
          'The owner independence attestation is required at dispatch, after the binding is presented.',
        );
      }
      if (record.ownerOptIn !== true
        || record.evidenceMode !== 'bound' && record.evidenceMode !== 'standalone'
        || (record.evidenceMode === 'bound' ? typeof record.item !== 'string' : record.item !== null)) {
        throw new RoutingError('ROUTING_MANDATORY_OPT_IN_REQUIRED', 'The mandatory prepared record is missing its owner opt-in or evidence binding.');
      }
    }
    outcome.bindingSha256 = record.bindingSha256;
    outcome.artifactSha256 = record.assignment.artifactSha256;
    outcome.reviewedSha256 = record.assignment.reviewedSha256;

    if (path.resolve(record.repository) !== repository) {
      throw new RoutingError('ROUTING_CONFIRMATION_MISMATCH', 'The prepared run belongs to another repository.');
    }
    if (record.bindingSha256 !== bindingSha256) {
      throw new RoutingError('ROUTING_CONFIRMATION_MISMATCH', 'The confirmed digest does not match the prepared assignment.');
    }

    // Transport selection is explicit in the prepared record; old records are
    // Herdr. The managed transport decision (session, state directory, adapter
    // and executable identity) is part of the confirmed binding, so it is
    // validated against actual caller facts BEFORE the single-use record is
    // consumed. A legacy Herdr binding can never authorize managed dispatch.
    const transportKind = record.transport === 'managed-agy' ? 'managed-agy' : 'herdr';
    let managedOwnerSession = ownerSessionId;
    let actualManagedBinding = null;
    if (transportKind === 'managed-agy') {
      managedOwnerSession = ownerSessionId || (env && env.OPENCODE_SESSION_ID);
      if (typeof agyBridge !== 'string' || agyBridge.trim() === '') {
        throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', '--agy-bridge is required for managed AGY dispatch.');
      }
      if (typeof agyPath !== 'string' || agyPath.trim() === '') {
        throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', '--agy-path is required for managed AGY dispatch.');
      }
      if (typeof managedOwnerSession !== 'string' || managedOwnerSession.trim() === '') {
        throw new RoutingError('ROUTING_SESSION_MISMATCH', 'The owning session identity is required for managed AGY dispatch.');
      }
      if (!isPlainObject(record.managedBinding) || record.binding.transport !== 'managed-agy') {
        throw new RoutingError('ROUTING_AUTHORIZATION_MISMATCH', 'The prepared record was not authorized for the managed transport.');
      }
      if (record.decision.runtime !== 'antigravity-cli') {
        throw new RoutingError('ROUTING_EXTERNAL_ROLE_MISMATCH', 'The managed transport requires the antigravity-cli peer runtime.');
      }
      if (record.managedBinding.ownerSessionId !== managedOwnerSession) {
        throw new RoutingError('ROUTING_SESSION_MISMATCH', 'Another owning session cannot claim this authorized managed execution.');
      }
      actualManagedBinding = managedAgy.buildManagedBinding({
        bridgeRoot: agyBridge,
        agyPath,
        ownerSessionId: managedOwnerSession,
        stateDir: dir,
        repository,
      });
      managedAgy.assertManagedBinding({ bound: record.managedBinding, actual: actualManagedBinding });
    }

    const evidence = record.evidenceMode ? { mode: record.evidenceMode, item: record.item } : null;
    // Rebuild the prompt and binding from the stored assignment; any mutation of
    // the run record or assignment is refused rather than dispatched.
    const rebuiltPrompt = buildAssignmentPrompt({
      decision: record.decision,
      authorization: { assignmentId: record.assignment.assignmentId },
      assignment: record.assignment,
      repositoryRoot: repository,
    });
    const rebuilt = bindingPayload({
      decision: record.decision,
      assignment: record.assignment,
      repository,
      prompt: rebuiltPrompt,
      evidence,
      reviewScope: record.reviewScope || null,
      managed: actualManagedBinding,
      runId,
    });
    if (rebuiltPrompt !== record.prompt || sha256(JSON.stringify(rebuilt)) !== record.bindingSha256) {
      throw new RoutingError('ROUTING_CONFIRMATION_MISMATCH', 'The prepared assignment changed after confirmation.');
    }

    const revalidateSnapshot = () => {
      const artifact = resolveArtifact({
        artifactPath: record.assignment.artifactPath,
        repositoryRoot: repository,
      });
      if (artifact.artifactSha256 !== record.assignment.artifactSha256) {
        throw new RoutingError('ROUTING_CONFIRMATION_MISMATCH', 'The artifact changed after confirmation.');
      }
      if (record.reviewScope) {
        try {
          verifyReviewScopeSnapshot({
            reviewScopePath: record.assignment.artifactPath,
            repositoryRoot: repository,
            expectedScopeSha256: record.reviewScope.scopeSha256,
            expectedManifestSha256: record.assignment.artifactSha256,
          });
        } catch (error) {
          // The scope was valid at confirmation. A missing, symlinked, or
          // malformed scope now means the reviewed snapshot changed, not that
          // the caller supplied an invalid scope.
          if (error instanceof RoutingError && error.code !== 'RESULT_ARTIFACT_CHANGED') {
            throw new RoutingError(
              'RESULT_ARTIFACT_CHANGED',
              `The reviewed code snapshot is no longer valid: ${error.message}`,
              error.details,
            );
          }
          throw error;
        }
      }
    };

    // Revalidate the artifact and, for code-review, the live code snapshot
    // immediately before consumption and again immediately before input.
    revalidateSnapshot();

    // One atomic shared admission boundary for BOTH transports. The
    // reservation exists before any reviewer launch, so a distinct execution
    // cannot pass the same check while the first launch is still pending.
    const allocationExecutionId = transportKind === 'managed-agy'
      ? managedAgy.managedExecutionId({ runId, assignmentId: record.assignment.assignmentId, repository })
      : runId;
    const admission = managedAgy.acquireExternalAdmission({
      stateDir: dir,
      runId,
      executionId: allocationExecutionId,
      transport: transportKind,
    });
    if (!admission.ok) {
      throw new RoutingError(
        admission.code,
        admission.code === 'ROUTING_CONCURRENCY_LIMIT'
          ? 'The approved external allocation limit is reached.'
          : admission.message,
        { capacity: admission.capacity },
      );
    }
    reservation = admission.reservation;
    releaseStateDir = dir;
    outcome.reservationId = reservation.reservationId;

    // Consume before the single transport call. A crash after this point cannot
    // be replayed; it is reported as consumed and requires a new preparation.
    try {
      fs.renameSync(paths.prepared, paths.consuming);
    } catch (error) {
      releaseReservation('consume-failed');
      if (error && error.code === 'ENOENT') {
        throw new RoutingError('ROUTING_CONFIRMATION_CONSUMED', 'Another dispatch consumed this run first.');
      }
      throw error;
    }

    const authorization = authorizationFor(
      record.decision,
      record.assignment,
      repository,
      record.bindingSha256,
      true,
      {
        ownerOptIn: record.ownerOptIn,
        independenceAttested: independenceAttested === true,
        ...(transportKind === 'managed-agy' ? {
          transport: 'managed-agy',
          ownerSessionId: managedOwnerSession,
          managedBinding: actualManagedBinding,
        } : {}),
      },
    );
    const dispatched = transportKind === 'managed-agy'
      ? dispatchManagedTransport({
        runId,
        record,
        authorization,
        repository,
        stateDir: dir,
        ownerSessionId: managedOwnerSession,
        mode,
        agyBridge,
        agyPath,
        managedWaitMs,
        managedPollMs,
        managedLaunchImpl,
        managedDeps,
        signal: options.signal,
        reservation,
      })
      : dispatchExternalAssignment({
        decision: record.decision,
        authorization,
        assignment: record.assignment,
        repositoryRoot: repository,
        env,
        transport,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
        ...(reconciliationTimeoutMs === undefined ? {} : { reconciliationTimeoutMs }),
        ...(readIntervalMs === undefined ? {} : { readIntervalMs }),
        ...(maxUnchangedReads === undefined ? {} : { maxUnchangedReads }),
        ...(sleep === undefined ? {} : { sleep }),
        ...(now === undefined ? {} : { now }),
        ...(callerPaneRun === undefined ? {} : { callerPaneRun }),
        preSubmit: () => {
          revalidateSnapshot();
        },
      });
    Object.assign(outcome, dispatched);
    launchState = dispatched && dispatched.launchState
      ? dispatched.launchState
      : (dispatched && (dispatched.submitted || (dispatched.managedStages && dispatched.managedStages.launcherStarted)) ? 'launched' : 'not-launched');
    outcome.bindingSha256 = record.bindingSha256;
    outcome.artifactSha256 = record.assignment.artifactSha256;
    outcome.reviewedSha256 = record.assignment.reviewedSha256;

    // Release only confirmed cleanup. A pending or uncertain launch keeps its
    // reservation; the reconciliation-only admission pass is the only later
    // release path and it never respawns a reviewer.
    if (transportKind === 'managed-agy') {
      if (launchState === 'not-launched') {
        releaseReservation('managed-not-launched');
      } else if (outcome.managedRunDir) {
        const stages = managedAgy.readExecutionStages(outcome.managedRunDir);
        if (stages.cleanupConfirmed) releaseReservation('managed-cleanup-confirmed');
      }
    } else if (!outcome.incomplete) {
      releaseReservation('herdr-settled');
    }
    outcome.reservationDisposition = reservationDisposition;

    if (outcome.ok) {
      // The answer is bound to the artifact and the live code snapshot. If
      // either changed while the peer was reviewing it, the result no longer
      // describes the confirmed bytes and is discarded.
      try {
        revalidateSnapshot();
      } catch {
        outcome.ok = false;
        outcome.code = 'RESULT_ARTIFACT_CHANGED';
        outcome.message = 'The artifact or reviewed code snapshot changed while the assignment ran; the result was discarded.';
        outcome.incomplete = true;
        outcome.result = null;
        outcome.decisionEligible = false;
        outcome.advisory = true;
        outcome.authority = 'advisory-evidence-only';
        outcome.mandatory = false;
        outcome.details = {
          expected: record.reviewScope ? record.reviewScope.scopeSha256 : record.assignment.artifactSha256,
        };
      }
    }

    if (outcome.ok) {
      outcome.evidenceNote = `${mode === 'mandatory' ? 'mandatory' : 'advisory'} external review; `
        + `assignment=${record.assignment.assignmentId} reviewed_sha256=${outcome.result.reviewedSha256} `
        + `verdict=${outcome.result.verdict}`;
    }

    try {
      writeJsonAtomic(paths.result, {
        runId,
        command: record.decision.command,
        mode,
        specialistRole: record.specialistRole || null,
        capability: record.capability || null,
        evidenceMode: record.evidenceMode || null,
        item: record.item || null,
        repository,
        bindingSha256: record.bindingSha256,
        assignment: record.assignment,
        outcome,
        recordedAt: new Date().toISOString(),
      });
      fs.renameSync(paths.consuming, paths.consumed);
    } catch (error) {
      return {
        ...outcome,
        ok: false,
        decisionEligible: false,
        code: 'ROUTING_RESULT_UNRECORDED',
        message: `The dispatch completed but its result could not be recorded: ${error.message}`,
        incomplete: true,
        result: null,
        advisory: true,
        authority: 'advisory-evidence-only',
        mandatory: false,
      };
    }
    return outcome;
  } catch (error) {
    if (launchState === 'not-launched') releaseReservation('dispatch-refused');
    if (error instanceof RoutingError) {
      outcome.ok = false;
      outcome.decisionEligible = false;
      outcome.code = error.code;
      outcome.message = error.message;
      outcome.details = error.details;
      return outcome;
    }
    throw error;
  }
}

function containedEvidencePath(directory, file) {
  const resolved = path.resolve(file);
  return path.dirname(resolved) === directory && resolved.startsWith(`${directory}${path.sep}`);
}

/**
 * Resolve the trusted work-item helper.
 *
 * The helper ships with the managed installation next to the routing modules
 * (`scripts/lib/work-item/work-item.js` in both the source tree and every
 * installed root), so a consumer repository never needs ECC-OPL source. An
 * explicit override is accepted only when it resolves inside the managed
 * installation or the repository itself, and never on its basename alone.
 */
function resolveWorkItemHelper({ repository, helperPath } = {}) {
  const managedRoot = path.resolve(__dirname, '..', '..');
  const managedHelper = path.resolve(__dirname, '..', 'lib', 'work-item', 'work-item.js');
  const requested = helperPath === undefined || helperPath === null
    ? managedHelper
    : path.resolve(String(helperPath));
  if (path.basename(requested) !== 'work-item.js') {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'The helper must resolve to work-item.js.' };
  }
  let helper;
  try {
    helper = fs.realpathSync(requested);
  } catch {
    return { ok: false, code: 'ROUTING_ARTIFACT_UNAVAILABLE', message: `work-item helper not found: ${requested}` };
  }
  let stat;
  try {
    stat = fs.statSync(helper);
  } catch {
    return { ok: false, code: 'ROUTING_ARTIFACT_UNAVAILABLE', message: `work-item helper is not readable: ${helper}` };
  }
  if (!stat.isFile()) {
    return { ok: false, code: 'ROUTING_ARTIFACT_UNAVAILABLE', message: `work-item helper is not a regular file: ${helper}` };
  }
  const within = root => helper === root || helper.startsWith(`${root}${path.sep}`);
  if (!within(managedRoot) && !within(repository)) {
    return {
      ok: false,
      code: 'ROUTING_ARTIFACT_OUT_OF_SCOPE',
      message: 'The work-item helper must resolve inside the managed installation or the repository.',
    };
  }
  if (helperPath === undefined || helperPath === null) {
    // The installed default is only useful with its single dependency closure.
    const dependency = path.join(path.dirname(helper), '..', 'state-store', 'file-lock.js');
    if (!fs.existsSync(dependency)) {
      return {
        ok: false,
        code: 'ROUTING_EVIDENCE_UNAVAILABLE',
        message: `work-item helper dependency is missing: ${dependency}`,
      };
    }
  }
  return { ok: true, helper };
}

/**
 * Write advisory evidence under the bound work item and append it through the
 * existing helper with an explicit --id. Never touches workflow state or gates.
 */
function recordAdvisoryEvidence(options = {}) {
  const { item, command, runId, stateDir, repositoryRoot, homeDir, helperPath } = options;
  if (typeof item !== 'string' || !ITEM_ID_RE.test(item)) {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'A bound work item id is required.' };
  }
  if (typeof command !== 'string' || !['plan', 'code-review-quick'].includes(command)) {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'command must be plan or code-review-quick.' };
  }
  if (typeof repositoryRoot !== 'string' || repositoryRoot.trim() === '') {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'repositoryRoot is required.' };
  }
  let repository;
  try {
    repository = fs.realpathSync(path.resolve(repositoryRoot));
  } catch {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: `Repository root does not exist: ${repositoryRoot}` };
  }
  const dir = stateDir || defaultStateDir({ homeDir, repositoryRoot: repository });
  let paths;
  try {
    assertRunId(runId);
    paths = runPaths(dir, runId);
  } catch (error) {
    return { ok: false, code: error.code, message: error.message };
  }
  if (!fs.existsSync(paths.result)) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_REQUIRED', message: 'No dispatch result exists for this run.' };
  }
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(paths.result, 'utf8'));
  } catch {
    return { ok: false, code: 'ROUTING_CONFIRMATION_REQUIRED', message: 'The dispatch result is unreadable.' };
  }
  if (!isPlainObject(payload) || !isPlainObject(payload.outcome)) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_REQUIRED', message: 'The dispatch result is malformed.' };
  }
  const outcome = payload.outcome;
  if (outcome.mandatory === true || outcome.decisionEligible === true
    || outcome.authority === 'mandatory-specialist-review'
    || payload.mode === 'mandatory') {
    return {
      ok: false,
      code: 'RESULT_AUTHORITY_MISMATCH',
      message: 'A mandatory outcome cannot be recorded as advisory evidence.',
    };
  }
  if (payload.command !== command) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_MISMATCH', message: 'The result belongs to another command.' };
  }
  if (typeof payload.repository !== 'string' || path.resolve(payload.repository) !== repository) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_MISMATCH', message: 'The result belongs to another repository.' };
  }

  // Validate the helper before creating any evidence file, so a bad helper does
  // not leave an orphan under the work item.
  const resolvedHelper = resolveWorkItemHelper({ repository, helperPath });
  if (!resolvedHelper.ok) return resolvedHelper;
  const helper = resolvedHelper.helper;

  let itemDir;
  try {
    itemDir = fs.realpathSync(path.join(repository, '.ecc-opl', 'work-items', item));
  } catch {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: `Unknown work item: ${item}` };
  }
  const itemRelative = path.relative(repository, itemDir);
  if (itemRelative !== path.join('.ecc-opl', 'work-items', item)) {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'The work item directory escapes the repository.' };
  }
  const reviewDir = path.join(itemDir, 'review');
  if (fs.existsSync(reviewDir)) {
    if (fs.lstatSync(reviewDir).isSymbolicLink()) {
      return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'A symlinked review directory is refused.' };
    }
  } else {
    fs.mkdirSync(reviewDir);
  }
  const reviewReal = fs.realpathSync(reviewDir);
  if (!reviewReal.startsWith(`${itemDir}${path.sep}`)) {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'The review directory escapes the work item.' };
  }

  const date = new Date().toISOString().slice(0, 10);
  const slug = String(runId).replace(/[^A-Za-z0-9_.-]+/g, '-');
  const assignmentId = payload.assignment && typeof payload.assignment.assignmentId === 'string'
    ? payload.assignment.assignmentId
    : 'unknown';
  const assignmentSlug = assignmentId.replace(/[^A-Za-z0-9_.-]+/g, '-');
  const file = path.join(reviewReal, `${date}-${slug}-external-${assignmentSlug}.md`);
  if (!containedEvidencePath(reviewReal, file)) {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'The evidence path escapes the work item review directory.' };
  }
  const result = outcome.result;
  const lines = [
    '# Supplemental External Review (Advisory Evidence Only)',
    '',
    `- assignment: ${assignmentId}`,
    `- command: ${command}`,
    `- binding_sha256: ${payload.bindingSha256}`,
    `- reviewed_sha256: ${result ? result.reviewedSha256 : (outcome.artifactSha256 || 'n/a')}`,
    `- verdict: ${result ? result.verdict : 'incomplete'}`,
    `- blockers_open: ${result ? result.blockersOpen : 'n/a'}`,
    `- peer: ${outcome.peer ? `${outcome.peer.paneId}/${outcome.peer.kind}/${outcome.peer.cwd}` : 'none'}`,
    `- authority: advisory-evidence-only`,
    '',
    'This is supplemental evidence only. It is not an approval, not a workflow gate, and',
    'not a mandatory-specialist decision. The mandatory native review remains authoritative.',
    '',
    '## Findings',
    '',
    result && result.findings ? result.findings : 'No verified structured result was produced.',
    '',
  ];
  try {
    fs.writeFileSync(file, lines.join('\n'));
  } catch (error) {
    return { ok: false, code: 'ROUTING_ARTIFACT_UNAVAILABLE', message: `Cannot write advisory evidence: ${error.message}` };
  }
  const note = `advisory external review; assignment=${payload.assignment ? payload.assignment.assignmentId : 'unknown'} `
    + `reviewed_sha256=${result ? result.reviewedSha256 : 'n/a'} verdict=${result ? result.verdict : 'incomplete'}`;
  const outcomeState = outcome.ok ? 'pass' : (outcome.incomplete ? 'incomplete' : 'blocked');
  const run = spawnSync(process.execPath, [
    helper,
    'append',
    '--id', item,
    '--workflow', command || 'plan',
    '--artifact', 'review',
    '--path', path.relative(repository, file),
    '--run', runId,
    '--outcome', outcomeState,
    '--note', note,
  ], { cwd: repository, encoding: 'utf8', timeout: 30000 });
  if (run.status !== 0) {
    try {
      fs.unlinkSync(file);
    } catch {
      // The evidence file is already orphaned; the typed refusal is the signal.
    }
    return {
      ok: false,
      code: 'ROUTING_ARTIFACT_UNAVAILABLE',
      message: `work-item append failed: ${(run.stderr || run.stdout || '').trim()}`,
    };
  }
  return { ok: true, path: file, appended: true, outcome: outcomeState };
}

function mandatoryEvidenceReport({ command, item, assignment, payload, outcome }) {
  const result = outcome.result;
  return [
    '# Mandatory Specialist External Review',
    '',
    `- assignment: ${assignment.assignmentId}`,
    `- command: ${command}`,
    `- specialist_role: ${payload.specialistRole || 'unknown'}`,
    `- capability: ${payload.capability || 'mandatory-review'}`,
    `- binding_sha256: ${payload.bindingSha256}`,
    `- artifact_sha256: ${assignment.artifactSha256}`,
    `- reviewed_sha256: ${result.reviewedSha256}`,
    `- evidence_mode: ${payload.evidenceMode}`,
    `- item: ${item || 'standalone'}`,
    `- peer: ${outcome.peer ? `${outcome.peer.paneId}/${outcome.peer.kind}/${outcome.peer.cwd}` : 'none'}`,
    '- authority: mandatory-specialist-review',
    `- verdict: ${result.verdict}`,
    `- blockers_open: ${result.blockersOpen}`,
    '',
    'This is decision-eligible evidence for this review step only. It is not an implementation',
    'approval, not a workflow gate, and not an approval-recorder record. The owner implementation',
    'confirmation remains separate.',
    '',
    '## Findings',
    '',
    result.findings || 'No verified structured result was produced.',
    '',
  ].join('\n');
}

/**
 * Record a verified mandatory result. Bound mode writes under the work item's
 * `review/` directory and appends through the existing helper. Standalone /plan
 * mode writes project-relative files under `docs/plans/` and never touches
 * `.ecc-opl/`. A failed or incomplete outcome writes neither file.
 */
function recordMandatoryEvidence(options = {}) {
  const { item, command, runId, stateDir, repositoryRoot, homeDir, helperPath, evidenceMode } = options;
  if (typeof command !== 'string' || !['plan', 'code-review-quick'].includes(command)) {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'command must be plan or code-review-quick.' };
  }
  if (typeof repositoryRoot !== 'string' || repositoryRoot.trim() === '') {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'repositoryRoot is required.' };
  }
  let repository;
  try {
    repository = fs.realpathSync(path.resolve(repositoryRoot));
  } catch {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: `Repository root does not exist: ${repositoryRoot}` };
  }
  const dir = stateDir || defaultStateDir({ homeDir, repositoryRoot: repository });
  let paths;
  try {
    assertRunId(runId);
    paths = runPaths(dir, runId);
  } catch (error) {
    return { ok: false, code: error.code, message: error.message };
  }
  if (!fs.existsSync(paths.result)) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_REQUIRED', message: 'No dispatch result exists for this run.' };
  }
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(paths.result, 'utf8'));
  } catch {
    return { ok: false, code: 'ROUTING_CONFIRMATION_REQUIRED', message: 'The dispatch result is unreadable.' };
  }
  if (!isPlainObject(payload) || !isPlainObject(payload.outcome) || !isPlainObject(payload.assignment)) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_REQUIRED', message: 'The dispatch result is malformed.' };
  }
  const outcome = payload.outcome;
  const result = outcome.result;
  if (payload.mode !== 'mandatory'
    || outcome.ok !== true
    || outcome.decisionEligible !== true
    || outcome.mandatory !== true
    || outcome.authority !== 'mandatory-specialist-review'
    || !isPlainObject(result)
    || !['APPROVE', 'REQUEST_CHANGES', 'BLOCKED'].includes(result.verdict)
    || result.advisory !== false
    || result.authority !== 'mandatory-specialist-review'
    || typeof result.reviewedSha256 !== 'string'
    || !HEX64.test(result.reviewedSha256)) {
    return {
      ok: false,
      code: 'RESULT_AUTHORITY_MISMATCH',
      message: 'Only a verified mandatory outcome can be recorded as mandatory evidence.',
    };
  }
  if (result.reviewedSha256 !== payload.assignment.reviewedSha256
    || (outcome.reviewedSha256 !== undefined && outcome.reviewedSha256 !== payload.assignment.reviewedSha256)) {
    return {
      ok: false,
      code: 'RESULT_AUTHORITY_MISMATCH',
      message: 'The verified result digest does not match the prepared assignment digest.',
    };
  }

  // Rebind the result to the consumed prepared record, not only to its own
  // self-asserted payload. A forged result file cannot produce strict evidence
  // unless it also matches the one-shot record that was actually dispatched.
  let consumed = null;
  try {
    consumed = JSON.parse(fs.readFileSync(paths.consumed, 'utf8'));
  } catch {
    return { ok: false, code: 'ROUTING_CONFIRMATION_REQUIRED', message: 'The consumed prepared record is unreadable.' };
  }
  if (!isPlainObject(consumed)
    || consumed.bindingSha256 !== payload.bindingSha256
    || !isPlainObject(consumed.assignment)
    || consumed.assignment.assignmentId !== payload.assignment.assignmentId
    || consumed.assignment.artifactSha256 !== payload.assignment.artifactSha256
    || consumed.assignment.reviewedSha256 !== payload.assignment.reviewedSha256
    || consumed.mode !== payload.mode
    || consumed.evidenceMode !== payload.evidenceMode
    || (consumed.item || null) !== (payload.item || null)
    || path.resolve(consumed.repository) !== repository) {
    return {
      ok: false,
      code: 'ROUTING_CONFIRMATION_MISMATCH',
      message: 'The result does not match the consumed prepared record.',
    };
  }
  if (payload.command !== command) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_MISMATCH', message: 'The result belongs to another command.' };
  }
  if (typeof payload.repository !== 'string' || path.resolve(payload.repository) !== repository) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_MISMATCH', message: 'The result belongs to another repository.' };
  }
  const storedMode = payload.evidenceMode;
  const storedItem = payload.item === undefined ? null : payload.item;
  if (evidenceMode !== undefined && evidenceMode !== storedMode) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_MISMATCH', message: 'The requested evidence mode does not match the prepared run.' };
  }
  if (storedMode === 'bound') {
    if (typeof item !== 'string' || !ITEM_ID_RE.test(item)) {
      return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'A bound work item id is required.' };
    }
    if (item !== storedItem) {
      return { ok: false, code: 'ROUTING_CONFIRMATION_MISMATCH', message: 'The result must be recorded against its bound work item.' };
    }
  } else if (storedMode === 'standalone') {
    if (item !== undefined && item !== null && item !== '') {
      return { ok: false, code: 'ROUTING_CONFIRMATION_MISMATCH', message: 'A standalone result must not be recorded against a work item.' };
    }
    if (command !== 'plan') {
      return { ok: false, code: 'ROUTING_STANDALONE_EVIDENCE_UNSUPPORTED', message: 'Standalone mandatory external code review is not supported.' };
    }
  } else {
    return { ok: false, code: 'ROUTING_CONFIRMATION_MISMATCH', message: 'The prepared run has no evidence mode.' };
  }

  let evidenceDir;
  let helper = null;
  if (storedMode === 'bound') {
    const resolvedHelper = resolveWorkItemHelper({ repository, helperPath });
    if (!resolvedHelper.ok) return resolvedHelper;
    helper = resolvedHelper.helper;
    let itemDir;
    try {
      itemDir = fs.realpathSync(path.join(repository, '.ecc-opl', 'work-items', item));
    } catch {
      return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: `Unknown work item: ${item}` };
    }
    const relative = path.relative(repository, itemDir);
    if (relative !== path.join('.ecc-opl', 'work-items', item)) {
      return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'The work item directory escapes the repository.' };
    }
    evidenceDir = path.join(itemDir, 'review');
    if (fs.existsSync(evidenceDir)) {
      if (fs.lstatSync(evidenceDir).isSymbolicLink()) {
        return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'A symlinked review directory is refused.' };
      }
    } else {
      fs.mkdirSync(evidenceDir);
    }
    const real = fs.realpathSync(evidenceDir);
    if (!real.startsWith(`${itemDir}${path.sep}`)) {
      return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'The review directory escapes the work item.' };
    }
    evidenceDir = real;
  } else {
    evidenceDir = path.join(repository, 'docs', 'plans');
    if (fs.existsSync(evidenceDir)) {
      if (fs.lstatSync(evidenceDir).isSymbolicLink()) {
        return { ok: false, code: 'ROUTING_ARTIFACT_UNAVAILABLE', message: 'A symlinked docs/plans directory is refused.' };
      }
    } else {
      fs.mkdirSync(evidenceDir, { recursive: true });
    }
    const real = fs.realpathSync(evidenceDir);
    if (!real.startsWith(`${repository}${path.sep}`)) {
      return { ok: false, code: 'ROUTING_ARTIFACT_UNAVAILABLE', message: 'The standalone evidence directory escapes the repository.' };
    }
    evidenceDir = real;
  }

  const date = new Date().toISOString().slice(0, 10);
  const slug = String(runId).replace(/[^A-Za-z0-9_.-]+/g, '-');
  const assignmentId = payload.assignment && typeof payload.assignment.assignmentId === 'string'
    ? payload.assignment.assignmentId
    : 'unknown';
  const assignmentSlug = assignmentId.replace(/[^A-Za-z0-9_.-]+/g, '-');
  const reportPath = path.join(evidenceDir, `${date}-${slug}-mandatory-${assignmentSlug}.md`);
  const evidencePath = path.join(evidenceDir, `${date}-${slug}-mandatory-${assignmentSlug}-evidence.md`);
  if (!containedEvidencePath(evidenceDir, reportPath) || !containedEvidencePath(evidenceDir, evidencePath)) {
    return { ok: false, code: 'ROUTING_EVIDENCE_UNAVAILABLE', message: 'The evidence path escapes its evidence directory.' };
  }
  const reportText = mandatoryEvidenceReport({
    command,
    item: storedMode === 'bound' ? item : null,
    assignment: payload.assignment,
    payload,
    outcome,
  });
  const strictText = `verdict: ${result.verdict}\nreviewed_plan_sha256: ${result.reviewedSha256}\n`;

  let reportCreated = false;
  let evidenceCreated = false;
  try {
    fs.writeFileSync(reportPath, reportText, { flag: 'wx' });
    reportCreated = true;
    fs.writeFileSync(evidencePath, strictText, { flag: 'wx' });
    evidenceCreated = true;
  } catch (error) {
    // Only remove files this call created. An EEXIST on a pre-existing report
    // must never delete that file.
    if (reportCreated) {
      try { fs.unlinkSync(reportPath); } catch { /* best effort */ }
    }
    if (evidenceCreated) {
      try { fs.unlinkSync(evidencePath); } catch { /* best effort */ }
    }
    return {
      ok: false,
      code: 'ROUTING_EVIDENCE_UNAVAILABLE',
      message: `Cannot write mandatory evidence: ${error.message}`,
    };
  }

  let appended = false;
  if (storedMode === 'bound') {
    const note = `mandatory external review; assignment=${assignmentId} `
      + `reviewed_sha256=${result.reviewedSha256} verdict=${result.verdict}`;
    const run = spawnSync(process.execPath, [
      helper,
      'append',
      '--id', item,
      '--workflow', command,
      '--artifact', 'review',
      '--path', path.relative(repository, reportPath),
      '--run', runId,
      '--outcome', 'pass',
      '--note', note,
    ], { cwd: repository, encoding: 'utf8', timeout: 30000 });
    if (run.status !== 0) {
      try { fs.unlinkSync(reportPath); } catch { /* best effort */ }
      try { fs.unlinkSync(evidencePath); } catch { /* best effort */ }
      return {
        ok: false,
        code: 'ROUTING_ARTIFACT_UNAVAILABLE',
        message: `work-item append failed: ${(run.stderr || run.stdout || '').trim()}`,
      };
    }
    appended = true;
  }

  return {
    ok: true,
    path: reportPath,
    evidencePath,
    evidenceRelativePath: path.relative(repository, evidencePath).split(path.sep).join('/'),
    evidenceSha256: sha256(strictText),
    appended,
    mode: storedMode,
  };
}

function recordEvidence(options = {}) {
  if (options.mode === 'mandatory') return recordMandatoryEvidence(options);
  if (options.mode === 'advisory') return recordAdvisoryEvidence(options);
  let payload = null;
  try {
    const dir = options.stateDir || defaultStateDir({ homeDir: options.homeDir, repositoryRoot: options.repositoryRoot });
    const paths = runPaths(dir, options.runId);
    payload = JSON.parse(fs.readFileSync(paths.result, 'utf8'));
  } catch {
    return { ok: false, code: 'ROUTING_CONFIRMATION_REQUIRED', message: 'No readable dispatch result exists for this run.' };
  }
  return payload && payload.mode === 'mandatory'
    ? recordMandatoryEvidence(options)
    : recordAdvisoryEvidence(options);
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseFlags(argv) {
  const flags = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true;
      } else if (Object.hasOwn(flags, key)) {
        flags[key] = Array.isArray(flags[key]) ? [...flags[key], next] : [flags[key], next];
        index += 1;
      } else {
        flags[key] = next;
        index += 1;
      }
    } else {
      flags._.push(arg);
    }
  }
  return flags;
}

function print(value, flags) {
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(value)}\n`);
  } else {
    process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}\n`);
  }
}

function resolveFromCli(flags) {
  if (flags.managed === true) {
    for (const key of ['current-runtime', 'repository']) {
      if (typeof flags[key] !== 'string' || flags[key].trim() === '') {
        print({ ok: false, code: 'CLI_USAGE', reason: `--${key} is required` }, flags);
        return 1;
      }
    }
    const entries = managedResolutions({
      currentRuntime: flags['current-runtime'],
      repositoryRoot: flags.repository,
      homeDir: flags.home,
      projectRoot: flags.project || flags.repository,
    });
    const ok = entries.every(entry => entry.resolution.ok);
    print({ ok, entries }, flags);
    return ok ? 0 : 2;
  }
  for (const key of ['command', 'role', 'current-runtime', 'repository']) {
    if (typeof flags[key] !== 'string' || flags[key].trim() === '') {
      print({ ok: false, code: 'CLI_USAGE', reason: `--${key} is required` }, flags);
      return 1;
    }
  }
  const knownRoles = flags['known-role'] === undefined
    ? undefined
    : Array.isArray(flags['known-role']) ? flags['known-role'] : [flags['known-role']];
  const result = resolveManagedDispatch({
    command: flags.command,
    role: flags.role,
    capability: flags.capability === MANDATORY_ROLE ? MANDATORY_ROLE : null,
    currentRuntime: flags['current-runtime'],
    repositoryRoot: flags.repository,
    homeDir: flags.home,
    projectRoot: flags.project,
    knownRoles,
  });
  print(result, flags);
  return result.ok ? 0 : 2;
}

function prepareFromCli(flags) {
  const required = ['command', 'current-runtime', 'repository', 'run-id', 'assignment-id', 'objective'];
  for (const key of required) {
    if (typeof flags[key] !== 'string' || flags[key].trim() === '') {
      print({ available: false, code: 'CLI_USAGE', reason: `--${key} is required` }, flags);
      return 1;
    }
  }
  if (flags['independence-attested'] !== undefined) {
    print({
      available: false,
      code: 'CLI_USAGE',
      reason: '--independence-attested is a dispatch-time flag and is not accepted while preparing',
    }, flags);
    return 1;
  }
  const mode = flags.mode === 'mandatory' ? 'mandatory' : 'advisory';
  const result = prepareRun({
    command: flags.command,
    mode,
    transport: flags.transport,
    role: flags.role || (mode === 'mandatory' ? SPECIALIST_ROLE_BY_COMMAND[flags.command] : 'advisory-review'),
    currentRuntime: flags['current-runtime'],
    repositoryRoot: flags.repository,
    assignmentId: flags['assignment-id'],
    objective: flags.objective,
    artifactPath: flags.artifact,
    artifactSha256: flags['artifact-sha256'],
    reviewScopePath: flags['review-scope'],
    externalMandatory: flags['opt-in-external-mandatory'] === true,
    evidenceMode: flags['evidence-mode'],
    item: flags.item,
    runId: flags['run-id'],
    stateDir: flags['state-dir'],
    homeDir: flags.home,
    projectRoot: flags.project || flags.repository,
    agyBridge: flags['agy-bridge'],
    agyPath: flags['agy-path'],
    session: flags.session,
  });
  if (!result.available) {
    print({ available: false, code: result.code, reason: result.reason, runId: result.runId || null }, flags);
    return 2;
  }
  print(flags.json ? result : result.scopeText, flags);
  return 0;
}

function dispatchFromCli(flags) {
  for (const key of ['run-id', 'confirm', 'repository']) {
    if (typeof flags[key] !== 'string' || flags[key].trim() === '') {
      print({ ok: false, code: 'CLI_USAGE', message: `--${key} is required` }, flags);
      return 1;
    }
  }
  let timeoutMs;
  if (flags.timeout !== undefined) {
    timeoutMs = Number(flags.timeout);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      print({ ok: false, code: 'CLI_USAGE', message: '--timeout must be a positive number of milliseconds' }, flags);
      return 1;
    }
  }
  let reconciliationTimeoutMs;
  if (flags['reconcile-timeout'] !== undefined) {
    reconciliationTimeoutMs = Number(flags['reconcile-timeout']);
    if (!Number.isFinite(reconciliationTimeoutMs) || reconciliationTimeoutMs <= 0) {
      print({ ok: false, code: 'CLI_USAGE', message: '--reconcile-timeout must be a positive number of milliseconds' }, flags);
      return 1;
    }
  }
  const outcome = dispatchConfirmedAssignment({
    runId: flags['run-id'],
    bindingSha256: flags.confirm,
    stateDir: flags['state-dir'],
    repositoryRoot: flags.repository,
    homeDir: flags.home,
    independenceAttested: flags['independence-attested'] === true,
    env: process.env,
    agyBridge: flags['agy-bridge'],
    agyPath: flags['agy-path'],
    ownerSessionId: flags.session,
    ...(flags['managed-wait'] === undefined ? {} : { managedWaitMs: Number(flags['managed-wait']) }),
    ...(flags['managed-poll'] === undefined ? {} : { managedPollMs: Number(flags['managed-poll']) }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(reconciliationTimeoutMs === undefined ? {} : { reconciliationTimeoutMs }),
  });
  print(outcome, flags);
  return outcome.ok ? 0 : 2;
}

function cancelFromCli(flags) {
  for (const key of ['run-id', 'repository', 'agy-bridge']) {
    if (typeof flags[key] !== 'string' || flags[key].trim() === '') {
      print({ ok: false, code: 'CLI_USAGE', message: `--${key} is required` }, flags);
      return 1;
    }
  }
  const operatorOverride = flags['operator-override'] === true;
  const session = flags.session || process.env.OPENCODE_SESSION_ID;
  if (!operatorOverride && (typeof session !== 'string' || session.trim() === '')) {
    print({ ok: false, code: 'ROUTING_SESSION_MISMATCH', message: '--session (or OPENCODE_SESSION_ID) is required for ordinary cancellation; use --operator-override only for explicit owner recovery.' }, flags);
    return 2;
  }
  const result = managedAgy.cancelManagedExecution({
    runId: flags['run-id'],
    stateDir: flags['state-dir'],
    repository: flags.repository,
    ownerSessionId: session,
    operatorOverride,
    bridgeRoot: flags['agy-bridge'],
  });
  print(result, flags);
  return result.ok ? 0 : 2;
}

function observeFromCli(flags) {
  for (const key of ['run-id', 'repository', 'agy-bridge']) {
    if (typeof flags[key] !== 'string' || flags[key].trim() === '') {
      print({ ok: false, code: 'CLI_USAGE', message: `--${key} is required` }, flags);
      return 1;
    }
  }
  const session = flags.session || process.env.OPENCODE_SESSION_ID;
  if (typeof session !== 'string' || session.trim() === '') {
    print({ ok: false, code: 'ROUTING_SESSION_MISMATCH', message: '--session (or OPENCODE_SESSION_ID) is required for observation.' }, flags);
    return 2;
  }
  const result = managedAgy.observeManagedExecution({
    runId: flags['run-id'],
    stateDir: flags['state-dir'],
    repository: flags.repository,
    ownerSessionId: session,
    bridgeRoot: flags['agy-bridge'],
    expectedExecutionId: flags.execution,
  });
  print(result, flags);
  return result.ok ? 0 : 2;
}

function recordFromCli(flags) {
  for (const key of ['run-id', 'repository', 'command']) {
    if (typeof flags[key] !== 'string' || flags[key].trim() === '') {
      print({ ok: false, code: 'CLI_USAGE', message: `--${key} is required` }, flags);
      return 1;
    }
  }
  const mode = flags.mode === 'mandatory' ? 'mandatory' : flags.mode === 'advisory' ? 'advisory' : undefined;
  const result = recordEvidence({
    mode,
    item: flags.item,
    evidenceMode: flags['evidence-mode'],
    command: flags.command,
    runId: flags['run-id'],
    stateDir: flags['state-dir'],
    repositoryRoot: flags.repository,
    homeDir: flags.home,
    helperPath: flags.helper,
  });
  print(result, flags);
  return result.ok ? 0 : 2;
}

function scopeFromCli(flags) {
  for (const key of ['repository', 'output']) {
    if (typeof flags[key] !== 'string' || flags[key].trim() === '') {
      print({ ok: false, code: 'CLI_USAGE', message: `--${key} is required` }, flags);
      return 1;
    }
  }
  const files = flags.files === undefined
    ? []
    : Array.isArray(flags.files) ? flags.files : [flags.files];
  const deleted = flags.deleted === undefined
    ? []
    : Array.isArray(flags.deleted) ? flags.deleted : [flags.deleted];
  try {
    const result = buildReviewScope({
      repositoryRoot: flags.repository,
      base: flags.base === undefined ? null : flags.base,
      target: flags.target === undefined ? null : flags.target,
      files,
      deleted,
      output: flags.output,
    });
    print(result, flags);
    return 0;
  } catch (error) {
    print({ ok: false, code: error.code || 'ROUTING_REVIEW_SCOPE_INVALID', message: error.message }, flags);
    return 2;
  }
}

function main(argv) {
  const flags = parseFlags(argv);
  const command = flags._[0];
  if (command === 'resolve') return resolveFromCli(flags);
  if (command === 'prepare') return prepareFromCli(flags);
  if (command === 'dispatch') return dispatchFromCli(flags);
  if (command === 'cancel') return cancelFromCli(flags);
  if (command === 'observe') return observeFromCli(flags);
  if (command === 'record') return recordFromCli(flags);
  if (command === 'scope') return scopeFromCli(flags);
  print({
    ok: false,
    code: 'CLI_USAGE',
    message: 'usage: workflow-bridge.js <resolve|prepare|dispatch|cancel|observe|record|scope> [flags]',
  }, flags);
  return 1;
}

module.exports = {
  DEFAULT_TTL_SECONDS,
  REVIEW_SCOPE_VERSION,
  buildReviewScope,
  buildRuntimeCatalog,
  dispatchConfirmedAssignment,
  planMandatoryReview,
  planSupplementalReview,
  prepareRun,
  recordAdvisoryEvidence,
  recordEvidence,
  recordMandatoryEvidence,
  managedResolutions,
  resolveArtifact,
  resolveManagedDispatch,
  resolveReviewScope,
  resolveWorkItemHelper,
  verifyReviewScopeSnapshot,
};

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
