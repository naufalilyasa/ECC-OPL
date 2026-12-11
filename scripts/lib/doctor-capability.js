'use strict';

/**
 * Capability section for `ecc doctor` (P4 minimum, WI-20261210-002).
 *
 * Answers one question per key capability: "what can actually be USED in this
 * installation?" — reported as four ordered statuses:
 *
 *   installed            — the component/file was found
 *   compatible           — hash matches the repo source AND it is recorded correctly
 *                          in install-state (an unrecorded-but-matching file is NOT
 *                          compatible: the ownership guard will not update it)
 *   available            — prerequisites to USE it are met (entry point dispatches the
 *                          capability / the route resolves to a configured runtime)
 *   operationally_verified — a bounded READ-ONLY probe actually ran the core function
 *                          non-mutating, OR recorded on-disk smoke evidence was found.
 *                          With no evidence the status STOPS at `available` — this
 *                          module never fabricates `operationally_verified`.
 *
 * Hard rules (WI-20261210-002 fences):
 *   - This module is dependency-light (Node builtins + scripts/lib/jsonc). It must NOT
 *     require `ajv`, so the capability section still emits when the legacy drift-report
 *     (which needs ajv via the agent-config resolver) cannot run.
 *   - Probes are read-only and non-mutating. No workflow (/plan, /tdd, ...) is executed.
 *   - Statuses are honest: a capability that cannot be probed stops at its highest
 *     PROVEN tier and says why.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const { parseJsoncConfig } = require('./jsonc');

const STATUS_ORDER = Object.freeze([
  'installed',
  'compatible',
  'available',
  'operationally_verified',
]);

const STATUS_LABEL = Object.freeze({
  absent: 'Not installed',
  installed: 'Installed',
  compatible: 'Compatible',
  available: 'Available',
  operationally_verified: 'Operationally verified',
});

// Files that make up the work-item helper + delivery capability on a surface,
// relative to the surface root. `work-item.js` is the CLI entry point that
// dispatches the `delivery` subcommand; without the new build the delivery
// modules are inert.
const WORK_ITEM_SURFACE_FILES = Object.freeze([
  'scripts/lib/work-item/work-item.js',
  'scripts/lib/work-item/delivery.js',
  'scripts/lib/work-item/delivery-verify.js',
]);

const DELIVERY_LOOKUP_TIMEOUT_MS = 8000;
const NPM_HOLD_GUARD_NAME = 'Enforce npm publish hold (default deny)';

class CapabilityError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CapabilityError';
  }
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Highest attained tier for an ordered set of {attained} flags. 'absent' when nothing is installed. */
function highestAttained(tiers) {
  let current = null;
  for (const tier of STATUS_ORDER) {
    const entry = tiers.find(candidate => candidate.status === tier);
    if (entry && entry.attained) {
      current = tier;
    } else {
      break;
    }
  }
  return current || 'absent';
}

/** Rank a status for min/max comparison; 'absent' ranks below every tier. */
function statusRank(status) {
  if (status === 'absent') return -1;
  const index = STATUS_ORDER.indexOf(status);
  return index;
}

/**
 * Read the canonical agent-config roles, ajv-free. Two layers, in the documented
 * precedence order: the global `<XDG_CONFIG_HOME or ~/.config>/ecc-opl/config.jsonc`
 * first, then the project override `<projectRoot>/.ecc-opl/config.jsonc`. Precedence
 * is fieldwise per role, so a project role resolution wins field-by-field over the
 * global one instead of replacing the whole map.
 *
 * An absent layer is not an error (a project may configure roles the global layer
 * never declares). A layer that exists but cannot be parsed is an error: reporting
 * `compatible` from a partially-readable config would overstate the routing surface.
 */
function readCanonicalRoles({ homeDir, env, projectRoot }) {
  const configRoot = env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
  const globalPath = path.join(configRoot, 'ecc-opl', 'config.jsonc');
  const projectPath = projectRoot
    ? path.join(path.resolve(projectRoot), '.ecc-opl', 'config.jsonc')
    : null;

  const readLayer = (filePath, label) => {
    if (!fs.existsSync(filePath)) return { present: false, roles: {} };
    const config = parseJsoncConfig(fs.readFileSync(filePath, 'utf8'), label);
    return { present: true, roles: isPlainObject(config.roles) ? config.roles : {} };
  };

  let globalLayer;
  let projectLayer;
  try {
    globalLayer = readLayer(globalPath, 'config.jsonc');
    projectLayer = projectPath
      ? readLayer(projectPath, 'project config.jsonc')
      : { present: false, roles: {} };
  } catch (error) {
    return {
      path: globalPath,
      projectPath,
      roles: null,
      error: error.message,
      layers: { global: fs.existsSync(globalPath), project: Boolean(projectPath && fs.existsSync(projectPath)) },
    };
  }

  if (!globalLayer.present && !projectLayer.present) {
    return {
      path: globalPath,
      projectPath,
      roles: null,
      error: 'config not found',
      layers: { global: false, project: false },
    };
  }

  const roles = {};
  for (const [role, resolution] of Object.entries(globalLayer.roles)) {
    roles[role] = isPlainObject(resolution) ? { ...resolution } : resolution;
  }
  for (const [role, resolution] of Object.entries(projectLayer.roles)) {
    roles[role] = isPlainObject(resolution) && isPlainObject(roles[role])
      ? { ...roles[role], ...resolution }
      : resolution;
  }

  return {
    path: globalPath,
    projectPath,
    roles,
    error: null,
    layers: { global: globalLayer.present, project: projectLayer.present },
  };
}

/**
 * Discover installed AGY (antigravity-cli) surfaces to probe for the delivery
 * capability. The stock install-state discovery only resolves the CURRENT
 * project/home context, so AGY project surfaces that are siblings of the repo
 * are discovered here by scanning `<projectRoot>/../<sibling>/.agents/` for an
 * `ecc-install-state.json` whose target is `antigravity-cli`. Read-only.
 */
function discoverAgySurfaces(projectRoot) {
  const surfaces = [];
  const parent = path.dirname(path.resolve(projectRoot));
  let entries = [];
  try {
    entries = fs.readdirSync(parent, { withFileTypes: true });
  } catch (error) {
    return surfaces;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const siblingRoot = path.join(parent, entry.name);
    if (path.resolve(siblingRoot) === path.resolve(projectRoot)) continue;
    const agentsRoot = path.join(siblingRoot, '.agents');
    const statePath = path.join(agentsRoot, 'ecc-install-state.json');
    if (!fs.existsSync(statePath)) continue;
    let state = null;
    try {
      state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    } catch (error) {
      continue;
    }
    const target = state && state.target;
    if (!isPlainObject(target) || target.target !== 'antigravity-cli') continue;
    surfaces.push({
      id: entry.name,
      kind: 'antigravity-cli-project',
      root: agentsRoot,
      installStatePath: statePath,
      installState: state,
    });
  }
  surfaces.sort((left, right) => left.id.localeCompare(right.id));
  return surfaces;
}

/** Read install-state operations for a surface: destinationPath -> {ownership, contentSha256}. */
function recordedOperations(installState) {
  const recorded = new Map();
  const operations = (isPlainObject(installState) && Array.isArray(installState.operations))
    ? installState.operations
    : [];
  for (const operation of operations) {
    if (!isPlainObject(operation) || typeof operation.destinationPath !== 'string') continue;
    recorded.set(path.resolve(operation.destinationPath), {
      ownership: operation.ownership || null,
      contentSha256: operation.contentSha256 || null,
    });
  }
  return recorded;
}

/**
 * Read-only receipt lookup: find one receipt's result_commit under
 * `<projectRoot>/.ecc-opl/{work-items,archive}/**` to use as a probe query.
 * Returns { commit, workItem } or { commit: null, reason }.
 */
function findReceiptForProbe(projectRoot) {
  const workspace = path.join(projectRoot, '.ecc-opl');
  const searchRoots = [path.join(workspace, 'work-items'), path.join(workspace, 'archive')];
  const receipts = [];
  const visit = directory => {
    let entries = [];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath);
      } else if (entry.name === 'deliveries.json') {
        try {
          const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
          if (isPlainObject(data) && Array.isArray(data.receipts)) {
            receipts.push(...data.receipts.filter(isPlainObject));
          }
        } catch (error) {
          // A damaged receipt never hides the rest.
        }
      }
    }
  };
  for (const root of searchRoots) visit(root);
  const usable = receipts.find(receipt => typeof receipt.result_commit === 'string'
    && /^[a-f0-9]{40}$/.test(receipt.result_commit)
    && typeof receipt.work_item === 'string');
  if (!usable) {
    return { commit: null, workItem: null, reason: 'no usable delivery receipt under .ecc-opl to probe against' };
  }
  return { commit: usable.result_commit, workItem: usable.work_item, reason: null };
}

/**
 * Read-only, non-mutating delivery probe: run the surface's own `work-item.js`
 * `delivery --result-commit <commit>` with cwd = projectRoot (where the receipt
 * lives) and confirm the receipt's work_item comes back. This exercises the real
 * dispatch (entry point -> ./delivery -> deliveries.json read) without mutating
 * anything. Never runs a workflow; never writes.
 */
function probeDeliveryLookup({ helperPath, projectRoot, receipt }) {
  if (!receipt.commit) {
    return { verified: false, reason: receipt.reason, evidence: null };
  }
  let result;
  try {
    result = spawnSync(process.execPath, [helperPath, 'delivery', '--result-commit', receipt.commit], {
      cwd: projectRoot,
      encoding: 'utf8',
      timeout: DELIVERY_LOOKUP_TIMEOUT_MS,
    });
  } catch (error) {
    return { verified: false, reason: `probe could not run: ${error.message}`, evidence: null };
  }
  if (result.error) {
    return { verified: false, reason: `probe failed to start: ${result.error.message}`, evidence: null };
  }
  const stdout = typeof result.stdout === 'string' ? result.stdout : '';
  const matched = receipt.workItem && stdout.includes(receipt.workItem);
  if (result.status === 0 && matched) {
    return {
      verified: true,
      reason: `read-only delivery lookup found ${receipt.workItem}`,
      evidence: { probe: 'delivery --result-commit', receipt: receipt.workItem, exitCode: result.status },
    };
  }
  const stderr = (typeof result.stderr === 'string' ? result.stderr : '').trim().split('\n')[0];
  return {
    verified: false,
    reason: `probe did not confirm the receipt (exit ${result.status})${stderr ? `: ${stderr}` : ''}`,
    evidence: { probe: 'delivery --result-commit', exitCode: result.status },
  };
}

/** Probe the work-item helper + delivery capability on ONE surface. */
function probeWorkItemSurface(surface) {
  const files = WORK_ITEM_SURFACE_FILES.map(relative => {
    const absolute = path.join(surface.root, relative);
    const exists = fs.existsSync(absolute);
    return {
      relative,
      absolute,
      exists,
      sha256: exists ? sha256File(absolute) : null,
      sourceSha256: (surface.sourceFiles && surface.sourceFiles.get(relative)) || null,
      recorded: surface.recorded.get(path.resolve(absolute)) || null,
    };
  });

  const missing = files.filter(file => !file.exists).map(file => file.relative);
  const installed = missing.length === 0;

  // Compatible: every present file hash-matches the repo source. A file that is
  // present but NOT recorded as a managed install-state operation is flagged as
  // an incompatible entry point (the ownership guard will never update it).
  const hashDrift = [];
  const unrecorded = [];
  for (const file of files) {
    if (!file.exists) continue;
    if (file.sha256 !== file.sourceSha256) {
      hashDrift.push(file.relative);
    }
    if (!file.recorded || file.recorded.ownership !== 'managed') {
      unrecorded.push(file.relative);
    }
  }
  const compatible = installed && hashDrift.length === 0 && unrecorded.length === 0;

  // Available: the entry point dispatches `delivery`. The stale (pre-delivery)
  // helper neither lazily requires ./delivery nor registers the subcommand.
  let dispatchesDelivery = false;
  let entryPointNote = null;
  const entryPoint = files.find(file => file.relative === 'scripts/lib/work-item/work-item.js');
  if (entryPoint && entryPoint.exists) {
    let source = '';
    try {
      source = fs.readFileSync(entryPoint.absolute, 'utf8');
    } catch (error) {
      entryPointNote = `entry point unreadable: ${error.message}`;
    }
    dispatchesDelivery = source.includes("require('./delivery')")
      && /['"]delivery['"]\s*:/.test(source);
    if (!dispatchesDelivery && !entryPointNote) {
      entryPointNote = 'entry point is a pre-delivery build (does not dispatch the delivery subcommand)';
    }
  } else if (!entryPoint) {
    entryPointNote = 'entry point work-item.js not found on this surface';
  }
  const available = compatible && dispatchesDelivery;

  const reasons = [];
  if (!installed) reasons.push(`missing files: ${missing.join(', ')}`);
  if (hashDrift.length) reasons.push(`hash drift vs repo source: ${hashDrift.join(', ')}`);
  if (unrecorded.length) {
    reasons.push(`present but not recorded as managed in install-state (ownership guard preserves them): ${unrecorded.join(', ')}`);
  }
  if (entryPointNote && installed) reasons.push(entryPointNote);

  const tiers = [
    { status: 'installed', attained: installed, reason: installed
      ? `work-item helper + delivery modules present (${files.length} files)`
      : `missing: ${missing.join(', ')}` },
    { status: 'compatible', attained: compatible, reason: compatible
      ? 'all files hash-match repo source and are recorded managed'
      : (hashDrift.length || unrecorded.length)
        ? `not fully compatible${hashDrift.length ? `; hash drift: ${hashDrift.join(', ')}` : ''}${unrecorded.length ? `; unrecorded: ${unrecorded.join(', ')}` : ''}`
        : 'not installed' },
    { status: 'available', attained: available, reason: available
      ? 'entry point dispatches the delivery subcommand'
      : (entryPointNote || 'entry point cannot dispatch delivery') },
  ];

  return { files, tiers, reasons, available, dispatchesDelivery, receiptProbe: null };
}

/** Probe the npm publication capability (CL-05 hold). Read-only; never probes a publish. */
function probeNpmPublication(repoRoot, env) {
  const workflowsDir = path.join(repoRoot, '.github', 'workflows');
  const guarded = [];
  let guardPresent = false;
  try {
    for (const entry of fs.readdirSync(workflowsDir)) {
      if (!entry.endsWith('.yml') && !entry.endsWith('.yaml')) continue;
      const raw = fs.readFileSync(path.join(workflowsDir, entry), 'utf8');
      if (raw.includes(NPM_HOLD_GUARD_NAME)) {
        guardPresent = true;
        guarded.push(`.github/workflows/${entry}`);
      }
    }
  } catch (error) {
    return {
      status: 'installed',
      hold: true,
      holdReason: `could not read release workflows (${error.message}) — publication stays HOLD by default`,
      tiers: [{ status: 'installed', attained: false, reason: 'release workflows unreadable' }],
    };
  }

  // The CL-05 guard is default-deny: publication is released ONLY when the
  // repository variable NPM_PUBLISH_HOLD is exactly the string "false". The
  // local environment cannot see the GitHub repository variable, so absent
  // explicit evidence that the hold is released, publication is HOLD.
  const holdReleased = env.NPM_PUBLISH_HOLD === 'false';
  const hold = !(guardPresent && holdReleased);

  const tiers = [
    { status: 'installed', attained: guardPresent, reason: guardPresent
      ? `npm publish hold guard present in: ${guarded.join(', ')}`
      : 'npm publish hold guard NOT found in release workflows' },
    { status: 'compatible', attained: guardPresent, reason: guardPresent
      ? 'guard is the default-deny CL-05 gate'
      : 'no guard to be compatible with' },
  ];

  if (hold) {
    return {
      status: 'installed',
      hold: true,
      holdReason: guardPresent
        ? 'CL-05 npm publish hold is ACTIVE (default deny; NPM_PUBLISH_HOLD is not "false")'
        : 'no npm publish hold guard found — treating publication as HOLD (fail-safe)',
      tiers,
    };
  }

  tiers.push({ status: 'available', attained: true, reason: 'hold released (NPM_PUBLISH_HOLD=false)' });
  return {
    status: 'available',
    hold: false,
    holdReason: null,
    tiers,
  };
}

/** Routing capability (plan workflow / TDD gate / external AGY review). */
function probeRoutingCapability(capability) {
  const tiers = [];
  const missingComponents = capability.components.filter(component => !component.present);
  const installed = missingComponents.length === 0;
  tiers.push({
    status: 'installed',
    attained: installed,
    reason: installed
      ? `components present: ${capability.components.map(component => component.name).join(', ')}`
      : `missing components: ${missingComponents.map(component => component.name).join(', ')}`,
  });

  const configError = capability.config && capability.config.error;
  const rolesRegistered = capability.requiredRoles.every(role => Boolean(capability.roles && capability.roles[role]));
  const compatible = installed && rolesRegistered && !configError;
  tiers.push({
    status: 'compatible',
    attained: compatible,
    reason: compatible
      ? `route roles registered in canonical config: ${capability.requiredRoles.join(', ')}`
      : (configError
        ? `canonical config unavailable: ${configError}`
        : `roles not all registered: ${capability.requiredRoles.filter(role => !capability.roles || !capability.roles[role]).join(', ') || 'none'}`),
  });

  // Available: each route resolves to a configured runtime. For external AGY
  // review routes the delegation must be `herdr` on a known runtime.
  const routeResolutions = [];
  let available = compatible;
  if (compatible) {
    for (const role of capability.requiredRoles) {
      const resolution = capability.roles[role] || {};
      const runtime = resolution.runtime || 'current';
      const delegation = resolution.delegation || 'native';
      const external = capability.external ? delegation === 'herdr' : true;
      const resolves = runtime === 'opencode' || runtime === 'antigravity-cli' || runtime === 'current';
      routeResolutions.push({ role, runtime, delegation, valid: resolves && external });
      if (!resolves || !external) available = false;
    }
  }
  tiers.push({
    status: 'available',
    attained: available,
    reason: available
      ? `route resolves: ${routeResolutions.map(route => `${route.role}=${route.runtime}/${route.delegation}`).join(', ')}`
      : 'route does not resolve to a configured runtime',
  });

  // These routing capabilities are NOT operationally probed: running them would
  // execute a workflow, which the doctor must not do. Ceiling is `available`.
  tiers.push({
    status: 'operationally_verified',
    attained: false,
    reason: capability.operationalNote
      || 'not operationally probed (proving it would run a workflow; doctor probes are read-only)',
  });

  return { tiers };
}

// Design-build ships across three modules. The command is a shim whose declared
// policy lives in the skill, so a profile that ships the command without the skill
// is an incomplete capability. This is a static projection of the manifests, not a
// live install probe, and it never installs or mutates anything.
const DESIGN_BUILD_SURFACES = Object.freeze([
  { key: 'entrypoint', label: 'command entrypoint', moduleId: 'commands-core', source: 'commands/design-build.md' },
  { key: 'helper', label: 'helper scripts', moduleId: 'workflow-quality', source: 'scripts/design-build-v2/state-machine.mjs' },
  { key: 'skill', label: 'policy skill', moduleId: 'framework-language', source: 'skills/design-build/SKILL.md' },
]);

function probeDesignBuildProfiles(repoRoot) {
  const result = {
    disposition: 'skill-authoritative: commands/design-build.md is a shim whose declared policy is the design-build skill, so where the command ships the skill is a required dependency.',
    source: 'manifests/install-profiles.json + manifests/install-modules.json (static projection; no live install probe)',
    surfaces: DESIGN_BUILD_SURFACES.map(({ key, label, moduleId, source }) => ({
      key, label, moduleId, source, sourcePresent: fs.existsSync(path.join(repoRoot, source)),
    })),
    profiles: [],
    error: null,
  };
  try {
    const profiles = JSON.parse(fs.readFileSync(path.join(repoRoot, 'manifests/install-profiles.json'), 'utf8'));
    const modules = JSON.parse(fs.readFileSync(path.join(repoRoot, 'manifests/install-modules.json'), 'utf8')).modules;
    const known = new Set(modules.map(module => module.id));
    for (const [name, definition] of Object.entries(profiles.profiles || {})) {
      const selected = new Set(definition.modules || []);
      const availability = {};
      const missing = [];
      for (const surface of result.surfaces) {
        const present = known.has(surface.moduleId) && selected.has(surface.moduleId) && surface.sourcePresent;
        availability[surface.key] = present;
        if (!present) missing.push(surface.label);
      }
      result.profiles.push({ profile: name, ...availability, complete: missing.length === 0, missing });
    }
  } catch (error) {
    result.error = `profile projection unavailable: ${error.message}`;
  }
  return result;
}

/**
 * Build the capability section. Dependency-light and ajv-free by contract.
 * Returns the capability report object (see STATUS_ORDER for tier semantics).
 */
function buildCapabilityReport(options = {}) {
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : path.join(__dirname, '..');
  const homeDir = options.homeDir || process.env.HOME || os.homedir();
  const projectRoot = options.projectRoot ? path.resolve(options.projectRoot) : process.cwd();
  const env = options.env || process.env;

  const capabilities = [];

  // 1. Work-item helper + delivery — across the three surfaces.
  const configRoles = readCanonicalRoles({ homeDir, env, projectRoot });
  const globalRoot = path.join(homeDir, '.config', 'opencode');
  const globalStatePath = path.join(globalRoot, 'ecc-install-state.json');
  const surfaces = [
    {
      id: 'global',
      label: 'global (~/.config/opencode)',
      root: globalRoot,
      installStatePath: globalStatePath,
      installState: safeReadJson(globalStatePath),
    },
  ];
  for (const agy of discoverAgySurfaces(projectRoot)) {
    surfaces.push({
      id: agy.id,
      label: `AGY ${agy.id} (.agents)`,
      root: agy.root,
      installStatePath: agy.installStatePath,
      installState: agy.installState,
    });
  }

  const receipt = findReceiptForProbe(projectRoot);
  const surfaceResults = surfaces.map(surface => {
    const recorded = recordedOperations(surface.installState);
    const sourceFiles = new Map();
    for (const relative of WORK_ITEM_SURFACE_FILES) {
      const absolute = path.join(repoRoot, relative);
      sourceFiles.set(relative, fs.existsSync(absolute) ? sha256File(absolute) : null);
    }
    const probed = probeWorkItemSurface({
      root: surface.root,
      recorded,
      sourceFiles,
    });
    // Operational verification: the read-only lookup probe. Only a surface whose
    // entry point dispatches delivery can pass; a stale entry point stops lower.
    let probeResult = { verified: false, reason: 'not probed (prerequisites unmet)', evidence: null };
    if (options.probeDelivery === true && probed.available
        && probed.files.every(file => file.recorded.contentSha256 === file.sha256
          && fs.lstatSync(file.absolute).isFile()
          && fs.realpathSync(file.absolute) === path.join(fs.realpathSync(surface.root), file.relative))) {
      probeResult = probeDeliveryLookup({
        helperPath: path.join(surface.root, 'scripts/lib/work-item/work-item.js'),
        projectRoot,
        receipt,
      });
    } else {
      probeResult = {
        verified: false,
        reason: options.probeDelivery !== true
          ? 'delivery probe not authorized in this context — passive inspection only'
          : 'ownership, provenance or compatibility unmet — lookup not attempted',
        evidence: null,
      };
    }
    const tiers = probed.tiers.concat([{
      status: 'operationally_verified',
      attained: probeResult.verified,
      reason: probeResult.verified ? probeResult.reason : probeResult.reason,
    }]);
    const status = highestAttained(tiers);
    return {
      surface: surface.label,
      root: surface.root,
      status,
      operationalEvidence: probeResult.verified ? probeResult.evidence : null,
      receiptProbeQuery: receipt.commit,
      files: probed.files.map(file => ({
        path: file.relative,
        present: file.exists,
        sha256: file.sha256,
        recordedManaged: Boolean(file.recorded && file.recorded.ownership === 'managed'),
        matchesRepoSource: file.exists ? file.sha256 === file.sourceSha256 : false,
      })),
      tiers,
    };
  });

  const surfaceStatuses = surfaceResults.map(result => result.status);
  const deliveryOverall = surfaceStatuses.length
    ? surfaceStatuses.reduce((left, right) => (statusRank(left) <= statusRank(right) ? left : right))
    : 'absent';
  capabilities.push({
    id: 'work-item-delivery',
    label: 'Work-item helper + delivery modules',
    status: deliveryOverall,
    operationalEvidence: surfaceResults.some(result => result.operationalEvidence)
      ? surfaceResults.filter(result => result.operationalEvidence).map(result => result.operationalEvidence)
      : null,
    surfaces: surfaceResults,
  });

  // 2. Plan workflow (planner + plan-reviewer route).
  capabilities.push(buildRoutingCapability({
    id: 'plan-workflow',
    label: 'Plan workflow (planner + plan-reviewer route)',
    repoRoot,
    config: configRoles,
    requiredRoles: ['planner', 'plan-reviewer'],
    external: false,
    components: [
      { name: 'commands/plan.md', path: 'commands/plan.md' },
      { name: 'agents/planner.md', path: 'agents/planner.md' },
    ],
  }));

  // 3. TDD gate (tdd-guide + semantic evidence route).
  capabilities.push(buildRoutingCapability({
    id: 'tdd-gate',
    label: 'TDD gate (tdd-guide + semantic evidence route)',
    repoRoot,
    config: configRoles,
    requiredRoles: ['tdd-guide'],
    external: false,
    components: [
      { name: 'agents/tdd-guide.md', path: 'agents/tdd-guide.md' },
      { name: 'skills/tdd-workflow/SKILL.md', path: 'skills/tdd-workflow/SKILL.md' },
    ],
    operationalNote: 'not operationally probed (proving the gate would run a TDD cycle; doctor probes are read-only)',
  }));

  // 4. External AGY review route (herdr/antigravity-cli delegation).
  capabilities.push(buildRoutingCapability({
    id: 'external-agy-review-route',
    label: 'External AGY review route (herdr on antigravity-cli)',
    repoRoot,
    config: configRoles,
    requiredRoles: ['code-reviewer', 'plan-reviewer'],
    external: true,
    components: [
      { name: 'agents/code-reviewer.md', path: 'agents/code-reviewer.md' },
    ],
    operationalNote: 'route valid; actual external dispatch is verified only with recorded dispatch evidence',
  }));

  // 5. npm publication — always HOLD unless the CL-05 guard is released.
  const npmProbe = probeNpmPublication(repoRoot, env);
  capabilities.push(toCapability(npmProbe, {
    id: 'npm-publication',
    label: 'npm publication (CL-05 hold)',
  }));

  return {
    statusModel: {
      ordered: STATUS_ORDER,
      labels: STATUS_LABEL,
      note: 'Status is the highest PROVEN tier. operationally_verified requires a read-only probe or recorded evidence; it is never fabricated.',
    },
    capabilities,
    profileSurfaces: probeDesignBuildProfiles(repoRoot),
  };
}

function safeReadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    return null;
  }
}

function buildRoutingCapability(spec) {
  const components = spec.components.map(component => ({
    name: component.name,
    path: component.path,
    present: fs.existsSync(path.join(spec.repoRoot, component.path)),
  }));
  const probed = probeRoutingCapability({
    components,
    config: spec.config,
    roles: spec.config && spec.config.roles,
    requiredRoles: spec.requiredRoles,
    external: spec.external,
    operationalNote: spec.operationalNote,
  });
  return {
    id: spec.id,
    label: spec.label,
    status: highestAttained(probed.tiers),
    operationalEvidence: null,
    tiers: probed.tiers,
  };
}

function toCapability(probe, identity) {
  return {
    id: identity.id,
    label: identity.label,
    status: probe.status,
    hold: probe.hold,
    holdReason: probe.holdReason,
    operationalEvidence: null,
    tiers: probe.tiers,
  };
}

module.exports = {
  STATUS_ORDER,
  STATUS_LABEL,
  buildCapabilityReport,
  discoverAgySurfaces,
  findReceiptForProbe,
  probeDeliveryLookup,
  probeDesignBuildProfiles,
  CapabilityError,
};
