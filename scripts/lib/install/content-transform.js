'use strict';

const fs = require('fs');
const path = require('path');

const { stripPluginNamespace } = require('./plugin-namespace');
const { adaptAntigravityAgent, adaptAntigravityCommandToSkill, adaptAntigravityPromptToAgent, rewriteAntigravityStatePaths } = require('./antigravity-agent');
const { adaptAntigravityRule } = require('./antigravity-rule');
const { adaptCopilotAgent } = require('./copilot-agent');
const { adaptCopilotRule } = require('./copilot-rule');
const { disableOpenCodeHookPluginRegistration, getDisabledOpenCodePluginContent, parseJsoncConfig } = require('./hook-consent');
const { isRetiredEccRegistration, resolvesInsideManagedRoot, retiredNames } = require('./retired-registrations');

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
 * the ECC-managed registration fields and keep everything else.
 *
 * A matching registration name does not imply ownership of every nested
 * property: `model`, `variant`, `permission`, `temperature` and any other key
 * the template does not ship stay as the owner set them. A command whose
 * template was customized is left untouched entirely.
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
      // destination is left byte-identical instead of being merged. Preflight
      // skips it with a warning; this branch is the defensive backstop.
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
    fresh.instructions = mergePortableInstructionPaths(
      fresh.instructions,
      destinationPath ? path.dirname(destinationPath) : null,
    );
    return `${JSON.stringify(fresh, null, 2)}\n`;
  }

  const merged = { ...installed };
  for (const key of ['agent', 'command']) {
    const sourceEntries = source[key];
    if (!sourceEntries || typeof sourceEntries !== 'object' || Array.isArray(sourceEntries)) continue;
    const installedEntries = installed[key] && typeof installed[key] === 'object' && !Array.isArray(installed[key])
      ? installed[key]
      : {};
    const nextEntries = { ...installedEntries };
    for (const [name, sourceEntry] of Object.entries(sourceEntries)) {
      nextEntries[name] = mergeRegistration(key, name, sourceEntry, installedEntries[name], destinationPath);
    }
    for (const [name, entry] of Object.entries(nextEntries)) {
      // Only a registration that still carries the retired ECC file reference is
      // removed; a same-named owner entry pointing elsewhere stays.
      if (isRetiredEccRegistration(key, name, entry, destinationPath)) delete nextEntries[name];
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
  merged.instructions = mergePortableInstructionPaths(
    installed.instructions,
    path.dirname(destinationPath),
  );

  return `${JSON.stringify(merged, null, 2)}\n`;
}

/**
 * Owner-controlled runtime overrides. The registration name never implies
 * ownership of these, so they survive even when the template also defines them.
 * Preserving them cannot widen access: a value the owner set stays in force.
 */
const OWNER_RUNTIME_FIELDS = Object.freeze([
  'model', 'variant', 'temperature', 'topP', 'permission', 'tools',
]);

/** The field that carries the ECC-owned body of a registration. */
function managedBodyField(kind) {
  return kind === 'agent' ? 'prompt' : 'template';
}

/**
 * Merge one registration: ECC re-synchronizes only the fields it ships, while
 * owner runtime overrides and owner-authored bodies are kept.
 *
 * A body/prompt the owner wrote is not distinguishable from an ECC reference by
 * name, so it is kept unless it resolves inside the ECC-managed directory of
 * this config. That is the only ownership evidence available here; anything
 * ambiguous is preserved and reported by the preflight inspection.
 */
function mergeRegistration(kind, name, sourceEntry, installedEntry, destinationPath) {
  if (!isPlainObject(installedEntry)) return sourceEntry;
  const bodyField = managedBodyField(kind);
  const installedBody = installedEntry[bodyField];
  if (typeof installedBody === 'string'
    && installedBody !== sourceEntry[bodyField]
    && !resolvesInsideManagedRoot(kind, installedEntry, destinationPath)) {
    return installedEntry;
  }
  const merged = { ...sourceEntry };
  for (const [field, value] of Object.entries(installedEntry)) {
    if (OWNER_RUNTIME_FIELDS.includes(field) || !Object.hasOwn(sourceEntry, field)) {
      merged[field] = value;
    }
  }
  return merged;
}

const PORTABLE_INSTRUCTION_PATH = path.join('instructions', 'ECC-COMMON.md');

/**
 * Add the portable rule file to the supported `instructions` array, once.
 *
 * The entry is written as an absolute path: OpenCode v2.4.2 resolves only
 * absolute entries (and silently ignores relative ones), and a home config is
 * read regardless of which project is open.
 *
 * Only the managed reference is deduplicated -- the exact installed path, or the
 * relative form an earlier v1.3 build wrote. An owner file that happens to share
 * the basename (for example `/owner/rules/ECC-COMMON.md`) stays in the array.
 */
function mergePortableInstructionPaths(instructions, configRoot) {
  const portable = configRoot
    ? path.join(configRoot, PORTABLE_INSTRUCTION_PATH)
    : PORTABLE_INSTRUCTION_PATH;
  const normalized = entry => String(entry).split(path.sep).join('/');
  const managed = new Set([normalized(portable), normalized(PORTABLE_INSTRUCTION_PATH)]);
  const kept = Array.isArray(instructions)
    ? instructions.filter(entry => !managed.has(normalized(entry)))
    : [];
  return [...kept, portable];
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Preflight view of the merge, so ownership questions are answered before any
 * write: whether the destination can be merged at all, which retired
 * registrations will be removed, and which ECC-shaped entries cannot be proven
 * ECC-owned and are therefore preserved and reported.
 */
function inspectOpenCodeHomeConfigMerge(sourceContent, destinationPath) {
  const result = { skip: null, removed: [], preserved: [] };
  if (!destinationPath || !fs.existsSync(destinationPath)) return result;

  const existing = fs.readFileSync(destinationPath, 'utf8');
  let installed;
  try {
    installed = JSON.parse(existing);
  } catch (error) {
    parseJsoncConfig(existing, path.basename(destinationPath));
    result.skip = 'jsonc';
    return result;
  }
  if (!isPlainObject(installed)) {
    result.skip = 'not-an-object';
    return result;
  }

  const source = JSON.parse(sourceContent);
  for (const kind of ['agent', 'command']) {
    const sourceEntries = isPlainObject(source[kind]) ? source[kind] : {};
    const installedEntries = isPlainObject(installed[kind]) ? installed[kind] : {};
    const bodyField = managedBodyField(kind);
    for (const [name, entry] of Object.entries(installedEntries)) {
      if (isRetiredEccRegistration(kind, name, entry, destinationPath)) {
        result.removed.push(`${kind}:${name}`);
        continue;
      }
      // An ECC-shaped reference ECC cannot prove it owns, an owner-authored body
      // under a name the template also ships, or a retired name re-pointed
      // elsewhere: keep it and say so.
      const sourceEntry = sourceEntries[name];
      const installedBody = entry && entry[bodyField];
      const ownerBody = isPlainObject(sourceEntry)
        && typeof installedBody === 'string'
        && installedBody !== sourceEntry[bodyField];
      const eccShaped = resolvesInsideManagedRoot(kind, entry, destinationPath);
      const retiredButForeign = retiredNames(kind).includes(name) && !eccShaped;
      if (ownerBody || retiredButForeign || (eccShaped && !isPlainObject(sourceEntry))) {
        result.preserved.push(`${kind}:${name}`);
      }
    }
  }
  return result;
}

module.exports = { transformInstallContent, inspectOpenCodeHomeConfigMerge, PORTABLE_INSTRUCTION_PATH };
