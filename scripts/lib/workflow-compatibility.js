'use strict';

/**
 * Non-mutating workflow-to-UD compatibility inspector (K0/K1/K2).
 *
 * Inspects actual command definitions, legacy P4a/P4b `workflow-bridge.js`
 * resolution, Universal Delegation (`ecc_delegate` / `delegate-role.js`)
 * resolution, and runtime adapter capabilities without altering authorization
 * or 15-role configuration.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadAgentConfig, resolveAgentConfig } = require('./agent-config/resolver');
const { resolveManagedDispatch } = require('../agent-routing/workflow-bridge');
const { resolveCodeBuddyAgentProfile } = require('../agent-routing/delegate-role');

const PRIORITY_CASES = Object.freeze([
  { command: 'plan', role: 'planner', capability: undefined, requiredCapability: 'write_plan_artifact', executionModel: 'universal_delegate_for_non_mandatory' },
  { command: 'plan', role: 'plan-reviewer', capability: 'mandatory-review', requiredCapability: 'mandatory_review', executionModel: 'mandatory_p4b_bridge' },
  { command: 'tdd', role: 'tdd-guide', capability: undefined, requiredCapability: 'write_tests_and_code', executionModel: 'universal_delegate' },
  { command: 'e2e', role: 'e2e-runner', capability: undefined, requiredCapability: 'run_playwright_and_write_specs', executionModel: 'universal_delegate_conditional' },
  { command: 'code-review-quick', role: 'code-reviewer', capability: 'mandatory-review', requiredCapability: 'mandatory_review', executionModel: 'mandatory_p4b_bridge' },
  { command: 'update-docs', role: 'doc-updater', capability: undefined, requiredCapability: 'analyze_or_edit_docs', executionModel: 'universal_delegate_conditional' },
  { command: 'refactor-clean', role: 'code-simplifier', capability: undefined, requiredCapability: 'read_and_propose_cleanup', executionModel: 'universal_delegate_guarded_write' },
]);

function inspectCommandContract(docText) {
  const txt = String(docText || '');
  return {
    mentionsEccDelegate: /\becc_delegate\b/.test(txt),
    usesNativeSubagentSyntax: /\bsubagent\s*\(/.test(txt),
    stopsOnExternalMode: /has no authorized external role|permits only evidence-only roles[^.\n]{0,80}stop/i.test(txt),
    routesExternalViaEccDelegate: /ecc_delegate/.test(txt) && /runtime\s*!==\s*"opencode"/.test(txt),
    hasMandatoryReviewBinding: /mandatory-review|--opt-in-external-mandatory/i.test(txt),
  };
}

function runtimeCapabilities(runtime, env = process.env, { role = null, homeDir = os.homedir() } = {}) {
  if (runtime === 'codebuddy-cli') {
    const profile = resolveCodeBuddyAgentProfile(role, homeDir);
    const writeCapable = profile.permissionMode !== 'plan' && profile.tools.some(t => t === 'Write' || t === 'Edit');
    const execCapable = profile.permissionMode !== 'plan' && profile.tools.includes('Bash');
    return {
      availableCapability: writeCapable || execCapable
        ? `codebuddy_agent_frontmatter (--permission-mode ${profile.permissionMode} --tools ${profile.tools.join(',')})`
        : 'read_only_plan_proposal (--permission-mode plan --tools Read,Grep,Glob)',
      writeCapable,
      execCapable,
      notes: writeCapable || execCapable
        ? `Derived from ${profile.source}; never emits -y/bypassPermissions.`
        : 'Cannot edit files or execute browser/tests; returns read-only analysis/proposals.',
    };
  }
  if (runtime === 'freepi-cli') {
    const herdrReady = env.HERDR_ENV === '1';
    return {
      availableCapability: herdrReady
        ? 'herdr_managed_tui (write+exec inside Herdr; observedVariant verified)'
        : 'blocked_without_herdr (FREEPI_HERDR_REQUIRED unless HERDR_ENV=1)',
      writeCapable: herdrReady,
      execCapable: herdrReady,
      notes: 'Requires HERDR_ENV=1, trust-folder check, and exact variant+session verification on resume.',
    };
  }
  if (runtime === 'antigravity-cli') {
    return {
      availableCapability: 'agy_cli_or_herdr (read/propose/text; observedModel=null; sandbox read-only)',
      writeCapable: false,
      execCapable: false,
      notes: 'AGY --print returns text proposals; mandatory review uses Herdr P4b bridge when agyModels present.',
    };
  }
  return {
    availableCapability: 'opencode_native',
    writeCapable: true,
    execCapable: true,
    notes: 'Native OpenCode subagent.',
  };
}

function inspectPriorityCompatibility({ repositoryRoot, homeDir, env = process.env, agyModels } = {}) {
  const root = path.resolve(repositoryRoot || process.cwd());
  const loaded = loadAgentConfig({ homeDir, projectRoot: root, env });
  const rolesTable = loaded?.config?.roles || {};
  const results = [];

  for (const spec of PRIORITY_CASES) {
    const cmdFile = path.join(root, '.opencode', 'commands', `${spec.command}.md`);
    const docText = fs.existsSync(cmdFile) ? fs.readFileSync(cmdFile, 'utf8') : '';
    const contract = inspectCommandContract(docText);

    let resolvedConfig = null;
    try {
      resolvedConfig = resolveAgentConfig({
        role: spec.role,
        currentRuntime: 'opencode',
        homeDir,
        projectRoot: root,
        env,
        knownRoles: Object.keys(rolesTable),
      });
    } catch (error) {
      resolvedConfig = { error: error?.code || 'RESOLVE_ERROR', message: error?.message || String(error) };
    }

    const bridge = resolveManagedDispatch({
      command: spec.command,
      role: spec.role,
      capability: spec.capability,
      currentRuntime: 'opencode',
      repositoryRoot: root,
      homeDir,
      env,
      agyModels,
    });

    const configuredRuntime = resolvedConfig?.runtime || null;
    const cap = runtimeCapabilities(configuredRuntime, env, { role: spec.role, homeDir });
    const channel = spec.executionModel === 'mandatory_p4b_bridge'
      ? (bridge.ok && bridge.mode === 'external' ? 'mandatory_p4b_bridge' : (configuredRuntime === 'opencode' ? 'native' : 'bridge_blocked'))
      : (configuredRuntime === 'opencode' ? 'native_subagent' : 'ecc_delegate');

    let verdict = 'COMPATIBLE';
    if (spec.executionModel === 'mandatory_p4b_bridge') {
      if (!bridge.ok) {
        verdict = `BRIDGE_BLOCKED:${bridge.code}`;
      } else if (!contract.hasMandatoryReviewBinding) {
        verdict = 'CONTRACT_MISSING_MANDATORY_BINDING';
      } else {
        verdict = 'COMPATIBLE_MANDATORY_P4B';
      }
    } else if (contract.stopsOnExternalMode) {
      verdict = 'CONFLICT_CONFIRMED';
    } else if (!contract.routesExternalViaEccDelegate && spec.command !== 'refactor-clean') {
      verdict = 'CONTRACT_NOT_ALIGNED';
    } else if (spec.command === 'plan' && configuredRuntime !== 'opencode') {
      verdict = 'COMPATIBLE_VIA_ECC_DELEGATE_TEXT_TO_MAIN_FREEZE';
    } else if (spec.command === 'tdd' && configuredRuntime === 'freepi-cli') {
      verdict = env.HERDR_ENV === '1'
        ? 'COMPATIBLE_VIA_ECC_DELEGATE'
        : 'COMPATIBLE_VIA_ECC_DELEGATE_REQUIRES_HERDR_ENV';
    } else if (spec.command === 'e2e' && !cap.writeCapable) {
      verdict = 'PARTIAL_CAPABILITY_READ_ONLY';
    } else if (spec.command === 'update-docs' && !cap.writeCapable) {
      verdict = 'PARTIAL_CAPABILITY_READ_ONLY';
    } else if (spec.command === 'refactor-clean' && configuredRuntime !== 'opencode' && !cap.writeCapable) {
      verdict = 'PARTIAL_CAPABILITY_ANALYSIS_ONLY_WITHOUT_GUARDED_EXEC';
    }

    results.push({
      command: `/${spec.command}`,
      role: spec.role,
      capabilityRequested: spec.capability || null,
      configuredRuntime,
      configuredModel: resolvedConfig?.model || null,
      configuredVariant: resolvedConfig?.variant || null,
      effectiveChannel: channel,
      contract,
      bridgeResolution: {
        ok: bridge.ok === true,
        mode: bridge.mode || null,
        code: bridge.code || null,
        reason: bridge.reason || null,
      },
      requiredCapability: spec.requiredCapability,
      availableCapability: cap.availableCapability,
      writeCapable: cap.writeCapable,
      execCapable: cap.execCapable,
      verdict,
    });
  }

  return {
    repositoryRoot: root,
    configSources: loaded?.sources || [],
    roleCount: Object.keys(rolesTable).length,
    cases: results,
  };
}

module.exports = {
  PRIORITY_CASES,
  inspectCommandContract,
  inspectPriorityCompatibility,
  runtimeCapabilities,
};
