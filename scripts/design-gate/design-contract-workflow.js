'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { validateDesignContract } = require('./validate-design-contract');
const { loadBuildState, saveBuildState, sha256File } = require('./build-state');

const REPO_ROOT = path.resolve(__dirname, '../..');
const DEFAULT_TEMPLATE = path.join(REPO_ROOT, 'skills/design-contract-system/templates/design-contract-v2.md');

function initDesignContract(options) {
  const {
    projectRoot,
    designPath = null,
    contractId = 'project-design',
    name = 'Project Design System',
    templatePath = DEFAULT_TEMPLATE,
    overwrite = false,
  } = options;

  const absProject = path.resolve(projectRoot);
  const targetDesign = designPath ? path.resolve(designPath) : path.join(absProject, 'DESIGN.md');

  if (fs.existsSync(targetDesign) && !overwrite) {
    const existingState = loadBuildState(absProject);
    if (existingState.contract?.status === 'FROZEN') {
      throw new Error(`Contract is FROZEN (${existingState.contract.version}); use versioned AMEND instead of overwriting ${targetDesign}`);
    }
    throw new Error(`DESIGN.md already exists at ${targetDesign} (pass overwrite: true for draft regeneration)`);
  }

  let tpl = fs.readFileSync(templatePath, 'utf8');
  tpl = tpl
    .replace('contractId: "project-slug"', `contractId: "${contractId}"`)
    .replace('name: "Project Display Name"', `name: "${name}"`)
    .replace('# [Project Display Name] — Design Contract (v2)', `# ${name} — Design Contract (v2)`)
    .replace('version: "2.0.0-alpha.1"', 'version: "2.0.0"');

  fs.mkdirSync(path.dirname(targetDesign), { recursive: true });
  fs.writeFileSync(targetDesign, tpl, 'utf8');

  const validation = validateDesignContract(targetDesign);
  if (!validation.valid) {
    throw new Error(`Generated DESIGN.md failed validation: ${JSON.stringify(validation.errors)}`);
  }

  const digest = sha256File(targetDesign);
  const state = loadBuildState(absProject);
  const sections = { ...state.sections };
  for (const sec of validation.frontmatter?.pageContract?.sections || []) {
    sections[sec.id] = {
      ...(sections[sec.id] || {}),
      id: sec.id,
      status: sections[sec.id]?.status || 'UNVERIFIED',
      components: sec.components || [],
      tokens: sec.tokens || [],
      patternSkills: sec.patternSkills || [],
    };
  }

  const nextState = {
    ...state,
    contract: {
      path: path.relative(absProject, targetDesign),
      contractId: validation.frontmatter.contractId || contractId,
      name: validation.frontmatter.name,
      version: validation.frontmatter.version,
      sha256: digest,
      status: 'DRAFT',
      approvalTokenExpected: `APPROVE DESIGN-CONTRACT ${digest}`,
      frozenAt: null,
    },
    sections,
  };
  const saved = saveBuildState(absProject, nextState);

  return {
    ok: true,
    designPath: targetDesign,
    sha256: digest,
    version: validation.frontmatter.version,
    status: 'DRAFT',
    approvalTokenExpected: `APPROVE DESIGN-CONTRACT ${digest}`,
    buildStatePath: saved.filePath,
    validation,
  };
}

function freezeDesignContract(options) {
  const {
    projectRoot,
    designPath = null,
    ownerApprovalToken,
  } = options;

  const absProject = path.resolve(projectRoot);
  const targetDesign = designPath ? path.resolve(designPath) : path.join(absProject, 'DESIGN.md');
  const validation = validateDesignContract(targetDesign);
  if (!validation.valid) {
    return {
      ok: false,
      code: 'CONTRACT_VALIDATION_FAILED',
      errors: validation.errors,
    };
  }

  const digest = sha256File(targetDesign);
  const expectedToken = `APPROVE DESIGN-CONTRACT ${digest}`;
  if (String(ownerApprovalToken || '').trim() !== expectedToken) {
    return {
      ok: false,
      code: 'OWNER_APPROVAL_REQUIRED',
      message: 'Freezing DESIGN.md requires exact digest-bound owner approval token',
      expectedToken,
      sha256: digest,
    };
  }

  const state = loadBuildState(absProject);
  const sections = { ...state.sections };
  for (const sec of validation.frontmatter?.pageContract?.sections || []) {
    sections[sec.id] = {
      ...(sections[sec.id] || {}),
      id: sec.id,
      status: sections[sec.id]?.status || 'UNVERIFIED',
      components: sec.components || [],
      tokens: sec.tokens || [],
      patternSkills: sec.patternSkills || [],
    };
  }

  const frozenAt = new Date().toISOString();
  const nextState = {
    ...state,
    contract: {
      path: path.relative(absProject, targetDesign),
      contractId: validation.frontmatter.contractId || null,
      name: validation.frontmatter.name,
      version: validation.frontmatter.version,
      sha256: digest,
      status: 'FROZEN',
      frozenAt,
      approvalDigestVerified: true,
    },
    sections,
  };
  const saved = saveBuildState(absProject, nextState);

  return {
    ok: true,
    status: 'FROZEN',
    designPath: targetDesign,
    version: validation.frontmatter.version,
    sha256: digest,
    frozenAt,
    buildStatePath: saved.filePath,
  };
}

module.exports = {
  DEFAULT_TEMPLATE,
  initDesignContract,
  freezeDesignContract,
};
