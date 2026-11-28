'use strict';

const fs = require('fs');
const path = require('path');

const { stripPluginNamespace } = require('./plugin-namespace');
const { adaptAntigravityAgent, adaptAntigravityCommandToSkill, adaptAntigravityPromptToAgent, rewriteAntigravityStatePaths } = require('./antigravity-agent');
const { adaptAntigravityRule } = require('./antigravity-rule');
const { adaptCopilotAgent } = require('./copilot-agent');
const { adaptCopilotRule } = require('./copilot-rule');
const { disableOpenCodeHookPluginRegistration, getDisabledOpenCodePluginContent, parseJsoncConfig } = require('./hook-consent');

// Retired ECC agent registrations reference prompt files that install no longer
// ships; keeping them in a merged config leaves a dangling {file:...} entry.
const RETIRED_INTENT_GATE_PROMPT = 'prompts/agents/intent-gate.txt';

function rewriteCopilotWorkflowPaths(content, sourceRelativePath) {
  if (!/\.md$/i.test(sourceRelativePath)) return content;
  // Commands run from the installed project root. Rewrite only the supported
  // helper entrypoint, leaving unrelated project scripts and URLs untouched.
  const isTddWorkflow = /(?:^|\/)skills\/tdd-workflow\/SKILL\.md$/i.test(sourceRelativePath.replace(/\\/g, '/'));
  let projectedDetector = false;
  let projected = content.replace(/(^[ \t]*```bash\r?\n)([\s\S]*?)(^[ \t]*```)/gm,
    (block, opening, body, closing) => {
      if (!isTddWorkflow || !/^\s*ECC_ROOT=/m.test(body)
        || !/^\s*node "\$ECC_ROOT\/scripts\/setup-package-manager\.js" --detect\s*$/m.test(body)) {
        return block;
      }
      projectedDetector = true;
      const indent = opening.match(/^[ \t]*/)[0];
      const newline = opening.endsWith('\r\n') ? '\r\n' : '\n';
      return `${opening}${indent}node .github/ecc/scripts/setup-package-manager.js --detect${newline}${closing}`;
    });
  if (projectedDetector) {
    projected = projected.replace(/^([ \t]*)The resolution lines (?:locate|use)[^\r\n]*$/gm,
      '$1This Copilot projection runs the detector from the managed .github/ecc/scripts/ closure in the project root. It preserves the project working directory and does not use Claude plugin or home-directory resolution.');
  }
  return projected.replace(/(^|[\s`"'(])scripts\/setup-package-manager\.js\b/g,
    '$1.github/ecc/scripts/setup-package-manager.js');
}

function transformInstallContent(operation, content) {
  if (!operation.contentTransform) {
    return content;
  }
  if (operation.contentTransform === 'claude-manual-plugin-namespace') {
    return stripPluginNamespace(content);
  }
  if (operation.contentTransform === 'qwen-agent-frontmatter') {
    return require('../../qwen-adapt-agents').adaptFrontmatter(content).text;
  }
  if (operation.contentTransform === 'antigravity-agent-frontmatter') {
    return adaptAntigravityAgent(content, operation.sourceRelativePath);
  }
  if (operation.contentTransform === 'antigravity-agent-frontmatter-cli') {
    return adaptAntigravityAgent(content, operation.sourceRelativePath, { runtime: 'cli' });
  }
  if (operation.contentTransform === 'antigravity-command-to-skill') {
    return adaptAntigravityCommandToSkill(content, operation.destinationPath);
  }
  if (operation.contentTransform === 'antigravity-state-path-rewrite') {
    return rewriteAntigravityStatePaths(content, operation.destinationPath);
  }
  if (operation.contentTransform === 'antigravity-prompt-to-agent') {
    return adaptAntigravityPromptToAgent(content, operation.destinationPath);
  }
  if (operation.contentTransform === 'antigravity-rule-frontmatter') {
    return adaptAntigravityRule(content, operation.sourceRelativePath);
  }
  if (operation.contentTransform === 'copilot-agent-frontmatter') {
    return rewriteCopilotWorkflowPaths(adaptCopilotAgent(content, operation.sourceRelativePath), operation.sourceRelativePath);
  }
  if (operation.contentTransform === 'copilot-workflow-paths') {
    return rewriteCopilotWorkflowPaths(content, operation.sourceRelativePath);
  }
  if (operation.contentTransform === 'copilot-rule-frontmatter') {
    return adaptCopilotRule(content, operation.sourceRelativePath);
  }
  if (operation.contentTransform === 'opencode-disable-ecc-hooks') {
    // Compose with the home config merge so a hook-disabled install still keeps
    // owner-managed keys and only rewrites the ECC registration surfaces.
    return transformInstallContent({ ...operation, contentTransform: 'opencode-home-config-merge' },
      disableOpenCodeHookPluginRegistration(content, operation.sourceRelativePath));
  }
  if (operation.contentTransform === 'opencode-disable-plugin-entrypoint') {
    return getDisabledOpenCodePluginContent();
  }
  if (operation.contentTransform === 'opencode-home-skills-path') {
    const config = JSON.parse(content);
    if (!Array.isArray(config?.skills?.paths) || !config.skills.paths.includes('../skills')) {
      return content;
    }
    const installedConfig = {
      ...config,
      skills: {
        ...config.skills,
        paths: config.skills.paths.map(skillPath => skillPath === '../skills' ? './skills' : skillPath),
      },
    };
    return `${JSON.stringify(installedConfig, null, 2)}\n`;
  }
  if (operation.contentTransform === 'opencode-home-config-merge') {
    return mergeOpenCodeHomeConfig(content, operation.destinationPath);
  }
  throw new Error(`Unknown install content transform: ${operation.contentTransform}`);
}

/**
 * Home install of the OpenCode config: the repository file is the canonical
 * template, but the destination may carry owner-managed keys (providers, models,
 * permissions, plugins, MCP servers, extra agents or commands). Overwrite only
 * the ECC-managed registration surfaces and keep everything else byte-stable.
 * Keys present in the destination but absent from the template are never deleted,
 * so retired definitions are not resurrected either.
 */
function mergeOpenCodeHomeConfig(content, destinationPath) {
  const source = JSON.parse(content);
  const hasManagedSurface = source && typeof source === 'object'
    && (source.agent || source.command || source.skills);
  if (!hasManagedSurface) {
    return content;
  }

  let installed = null;
  let existing = null;
  if (destinationPath && fs.existsSync(destinationPath)) {
    existing = fs.readFileSync(destinationPath, 'utf8');
    try {
      installed = JSON.parse(existing);
    } catch (error) {
      // Comments and owner formatting cannot survive a rewrite, so a JSONC
      // destination is left byte-identical instead of being merged.
      parseJsoncConfig(existing, path.basename(destinationPath));
      return existing;
    }
    if (!installed || typeof installed !== 'object' || Array.isArray(installed)) {
      installed = null;
    }
  }

  const sourceSkillPaths = Array.isArray(source?.skills?.paths)
    ? source.skills.paths.map(skillPath => skillPath === '../skills' ? './skills' : skillPath)
    : [];
  if (!installed) {
    if (existing !== null) return existing;
    const fresh = { ...source };
    if (sourceSkillPaths.length > 0) {
      fresh.skills = { ...source.skills, paths: sourceSkillPaths };
    }
    return `${JSON.stringify(fresh, null, 2)}\n`;
  }

  const merged = { ...installed };
  for (const key of ['agent', 'command']) {
    const sourceEntries = source[key];
    if (!sourceEntries || typeof sourceEntries !== 'object' || Array.isArray(sourceEntries)) continue;
    const installedEntries = installed[key] && typeof installed[key] === 'object' && !Array.isArray(installed[key])
      ? installed[key]
      : {};
    const nextEntries = { ...installedEntries, ...sourceEntries };
    // A retired ECC registration left in the destination would point at a
    // prompt file that stale-operation reconciliation deletes.
    if (key === 'agent') {
      for (const [name, entry] of Object.entries(nextEntries)) {
        const referenced = entry && entry.prompt;
        if (typeof referenced === 'string' && referenced.includes(RETIRED_INTENT_GATE_PROMPT)) {
          delete nextEntries[name];
        }
      }
    }
    merged[key] = nextEntries;
  }

  const installedSkillPaths = Array.isArray(installed?.skills?.paths) ? installed.skills.paths : [];
  // Only the destination's own paths are rewritten. A config that names no
  // skills path gets none added: the owner chose what to load.
  const nextSkillPaths = installedSkillPaths.map(skillPath => (
    skillPath === '../skills' ? './skills' : skillPath
  ));
  if (nextSkillPaths.length > 0) {
    merged.skills = { ...(installed.skills || {}), paths: nextSkillPaths };
  }

  return `${JSON.stringify(merged, null, 2)}\n`;
}

module.exports = { transformInstallContent };
