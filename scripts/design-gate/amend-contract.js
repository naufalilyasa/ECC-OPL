'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { validateDesignContract } = require('./validate-design-contract');
const { loadBuildState, saveBuildState, sha256File } = require('./build-state');
const { aggregateGateReports } = require('./gate-engine');

function flattenTokens(obj, prefix = '', out = {}) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if (Object.prototype.hasOwnProperty.call(v, 'light') && Object.prototype.hasOwnProperty.call(v, 'dark')) {
        out[key] = JSON.stringify(v);
      } else {
        flattenTokens(v, key, out);
      }
    } else {
      out[key] = JSON.stringify(v);
    }
  }
  return out;
}

function diffContracts(oldFm, newFm) {
  const tokenSections = ['colors', 'typography', 'rounded', 'spacing', 'dataViz'];
  const oldFlat = {};
  const newFlat = {};
  for (const sec of tokenSections) {
    if (oldFm?.[sec]) flattenTokens(oldFm[sec], sec, oldFlat);
    if (newFm?.[sec]) flattenTokens(newFm[sec], sec, newFlat);
  }

  const changedTokens = [];
  const addedTokens = [];
  const removedTokens = [];
  const allKeys = new Set([...Object.keys(oldFlat), ...Object.keys(newFlat)]);
  for (const key of [...allKeys].sort()) {
    if (!(key in oldFlat)) {
      addedTokens.push({ token: `$${key}`, to: JSON.parse(newFlat[key]) });
    } else if (!(key in newFlat)) {
      removedTokens.push({ token: `$${key}`, from: JSON.parse(oldFlat[key]) });
    } else if (oldFlat[key] !== newFlat[key]) {
      changedTokens.push({
        token: `$${key}`,
        from: JSON.parse(oldFlat[key]),
        to: JSON.parse(newFlat[key]),
      });
    }
  }

  const oldComps = oldFm?.components || {};
  const newComps = newFm?.components || {};
  const changedComponents = [];
  for (const c of new Set([...Object.keys(oldComps), ...Object.keys(newComps)])) {
    if (JSON.stringify(oldComps[c]) !== JSON.stringify(newComps[c])) {
      changedComponents.push(c);
    }
  }
  // Propagate changed tokens into components that reference them
  const changedTokenSet = new Set([...changedTokens.map(t => t.token), ...removedTokens.map(t => t.token)]);
  for (const [compName, compDef] of Object.entries(newComps)) {
    const serialized = JSON.stringify(compDef || {});
    for (const tok of changedTokenSet) {
      if (serialized.includes(tok) && !changedComponents.includes(compName)) {
        changedComponents.push(compName);
      }
    }
  }

  return {
    oldVersion: oldFm?.version || null,
    newVersion: newFm?.version || null,
    changedTokens,
    addedTokens,
    removedTokens,
    changedComponents: changedComponents.sort(),
  };
}

function walkCodeFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkCodeFiles(full, out);
    else if (/\.(html|css|scss|js|jsx|ts|tsx|vue|md)$/i.test(entry.name)) {
      if (entry.name === 'DESIGN.md' || entry.name === 'AMENDMENTS.md') continue;
      out.push(full);
    }
  }
  return out;
}

function tokenSearchPatterns(tokenPath) {
  // e.g. "$spacing.density.default" -> ["$spacing.density.default", "spacing.density.default", "--spacing-density-default", "density-default", "--row-h"]
  const raw = tokenPath.replace(/^\$/, '');
  const parts = raw.split('.');
  const leaf = parts[parts.length - 1];
  const kebabFull = `--${parts.join('-').replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()}`;
  const kebabLeaf = `--${leaf.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()}`;
  const patterns = [tokenPath, raw, kebabFull, kebabLeaf];
  if (parts[0] === 'spacing' && parts[1] === 'density') {
    patterns.push('--row-h', `density-${leaf}`, `row-height-${leaf}`);
  }
  return [...new Set(patterns)];
}

function analyzeTokenImpact({ projectRoot, diff, designFrontmatter, buildState }) {
  const absProject = path.resolve(projectRoot);
  const changedTokenPaths = [
    ...diff.changedTokens.map(t => t.token),
    ...diff.removedTokens.map(t => t.token),
  ];
  const changedCompSet = new Set(diff.changedComponents || []);

  // 1. Impacted sections from DESIGN.md pageContract + buildState
  const impactedSections = new Map();
  const allSections = designFrontmatter?.pageContract?.sections || [];
  for (const sec of allSections) {
    const reasons = [];
    for (const tok of sec.tokens || []) {
      if (changedTokenPaths.includes(tok)) {
        reasons.push(`section declares token ${tok}`);
      }
    }
    for (const comp of sec.components || []) {
      if (changedCompSet.has(comp)) {
        reasons.push(`section uses impacted component "${comp}"`);
      }
    }
    if (reasons.length > 0) {
      impactedSections.set(sec.id, { sectionId: sec.id, reasons });
    }
  }

  for (const [secId, secState] of Object.entries(buildState?.sections || {})) {
    const reasons = [];
    for (const tok of secState.tokens || []) {
      if (changedTokenPaths.includes(tok)) reasons.push(`build-state section uses ${tok}`);
    }
    for (const comp of secState.components || []) {
      if (changedCompSet.has(comp)) reasons.push(`build-state section uses component "${comp}"`);
    }
    if (reasons.length > 0) {
      const existing = impactedSections.get(secId);
      if (existing) {
        for (const r of reasons) if (!existing.reasons.includes(r)) existing.reasons.push(r);
      } else {
        impactedSections.set(secId, { sectionId: secId, reasons });
      }
    }
  }

  // 2. Scan codebase files for token / component consumers
  const impactedFiles = [];
  const files = walkCodeFiles(absProject);
  const searchList = changedTokenPaths.flatMap(tp => tokenSearchPatterns(tp).map(p => ({ token: tp, needle: p })));
  for (const comp of changedCompSet) {
    searchList.push({ token: `component:${comp}`, needle: comp });
  }

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const hits = [];
    for (const { token, needle } of searchList) {
      if (content.includes(needle)) {
        hits.push({ token, matched: needle });
      }
    }
    if (hits.length > 0) {
      impactedFiles.push({
        file: path.relative(absProject, file),
        hits,
      });
    }
  }

  const allSectionIds = new Set([
    ...allSections.map(s => s.id),
    ...Object.keys(buildState?.sections || {}),
  ]);
  const unaffectedSections = [...allSectionIds].filter(id => !impactedSections.has(id)).sort();

  return {
    changedTokens: changedTokenPaths,
    changedComponents: [...changedCompSet].sort(),
    impactedSections: [...impactedSections.values()].sort((a, b) => a.sectionId.localeCompare(b.sectionId)),
    unaffectedSections,
    impactedFiles: impactedFiles.sort((a, b) => a.file.localeCompare(b.file)),
  };
}

function proposeAmend(options) {
  const {
    projectRoot,
    designPath = null,
    proposedDesignPath,
    summary = 'Contract token amendment',
    amendId = null,
  } = options;

  const absProject = path.resolve(projectRoot);
  const currentDesign = designPath ? path.resolve(designPath) : path.join(absProject, 'DESIGN.md');
  const absProposed = path.resolve(proposedDesignPath);

  const curVal = validateDesignContract(currentDesign);
  if (!curVal.valid) {
    throw new Error(`Current DESIGN.md invalid: ${JSON.stringify(curVal.errors)}`);
  }
  const propVal = validateDesignContract(absProposed);
  if (!propVal.valid) {
    throw new Error(`Proposed DESIGN.md invalid: ${JSON.stringify(propVal.errors)}`);
  }

  const currentSha256 = sha256File(currentDesign);
  const proposedSha256 = sha256File(absProposed);
  if (currentSha256 === proposedSha256) {
    throw new Error('Proposed DESIGN.md is identical to current DESIGN.md (no diff to amend)');
  }
  if (curVal.frontmatter.version === propVal.frontmatter.version) {
    throw new Error(`AMEND requires version bump in proposed DESIGN.md (both are "${curVal.frontmatter.version}")`);
  }

  const diff = diffContracts(curVal.frontmatter, propVal.frontmatter);
  const state = loadBuildState(absProject);
  const impact = analyzeTokenImpact({
    projectRoot: absProject,
    diff,
    designFrontmatter: propVal.frontmatter,
    buildState: state,
  });

  const id = amendId || `AMEND-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${proposedSha256.slice(0, 6)}`;
  const evidenceDir = path.join(absProject, '.ecc-opl', 'amendments', id);
  fs.mkdirSync(evidenceDir, { recursive: true });

  const proposedCopy = path.join(evidenceDir, 'DESIGN.proposed.md');
  fs.copyFileSync(absProposed, proposedCopy);

  const expectedToken = `APPROVE AMEND ${id} ${proposedSha256}`;
  const proposal = {
    amendId: id,
    status: 'PROPOSED',
    summary,
    designPath: path.relative(absProject, currentDesign),
    oldVersion: curVal.frontmatter.version,
    newVersion: propVal.frontmatter.version,
    oldSha256: currentSha256,
    proposedSha256,
    approvalTokenExpected: expectedToken,
    proposedCopyRel: path.relative(absProject, proposedCopy),
    proposedAt: new Date().toISOString(),
  };

  fs.writeFileSync(path.join(evidenceDir, 'proposal.json'), JSON.stringify(proposal, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(evidenceDir, 'diff.json'), JSON.stringify(diff, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(evidenceDir, 'impact.json'), JSON.stringify(impact, null, 2) + '\n', 'utf8');

  return {
    ok: true,
    amendId: id,
    evidenceDir,
    proposal,
    diff,
    impact,
    approvalTokenExpected: expectedToken,
  };
}

function applyAmend(options) {
  const { projectRoot, amendId, ownerApprovalToken } = options;
  const absProject = path.resolve(projectRoot);
  const evidenceDir = path.join(absProject, '.ecc-opl', 'amendments', amendId);
  const proposalPath = path.join(evidenceDir, 'proposal.json');
  if (!fs.existsSync(proposalPath)) {
    return { ok: false, code: 'AMEND_PROPOSAL_NOT_FOUND', message: `Proposal not found: ${proposalPath}` };
  }

  const proposal = JSON.parse(fs.readFileSync(proposalPath, 'utf8'));
  const diff = JSON.parse(fs.readFileSync(path.join(evidenceDir, 'diff.json'), 'utf8'));
  const impact = JSON.parse(fs.readFileSync(path.join(evidenceDir, 'impact.json'), 'utf8'));
  const proposedCopy = path.join(evidenceDir, 'DESIGN.proposed.md');

  const expectedToken = `APPROVE AMEND ${amendId} ${proposal.proposedSha256}`;
  if (String(ownerApprovalToken || '').trim() !== expectedToken) {
    return {
      ok: false,
      code: 'OWNER_AMEND_APPROVAL_REQUIRED',
      message: 'Applying AMEND requires exact digest-bound owner approval token',
      expectedToken,
    };
  }

  const targetDesign = path.resolve(absProject, proposal.designPath);
  const currentSha = sha256File(targetDesign);
  if (currentSha !== proposal.oldSha256) {
    return {
      ok: false,
      code: 'CONTRACT_DRIFT_SINCE_PROPOSAL',
      message: `Current DESIGN.md digest (${currentSha}) differs from proposal baseline (${proposal.oldSha256})`,
    };
  }

  // Write approved DESIGN.md
  fs.copyFileSync(proposedCopy, targetDesign);
  const appliedSha = sha256File(targetDesign);
  const appliedAt = new Date().toISOString();

  // Append concise tracked entry to AMENDMENTS.md (append-only)
  const amendmentsLogPath = path.join(absProject, 'AMENDMENTS.md');
  if (!fs.existsSync(amendmentsLogPath)) {
    fs.writeFileSync(
      amendmentsLogPath,
      '# Design Contract Amendments (Append-Only)\n\n| Amend ID | Date | Version | Old -> New SHA-256 | Changed Tokens | Impacted Sections | Evidence |\n|---|---|---|---|---|---|---|\n',
      'utf8'
    );
  }
  const tokensText = impact.changedTokens.join(', ') || 'none';
  const sectionsText = impact.impactedSections.map(s => s.sectionId).join(', ') || 'none';
  const row = `| ${amendId} | ${appliedAt.slice(0, 10)} | ${proposal.oldVersion} -> ${proposal.newVersion} | \`${proposal.oldSha256.slice(0, 10)}\` -> \`${appliedSha.slice(0, 10)}\` | ${tokensText} | ${sectionsText} | \`.ecc-opl/amendments/${amendId}/\` |\n`;
  fs.appendFileSync(amendmentsLogPath, row, 'utf8');

  // Update BUILD-STATE: bump contract version+hash, mark ONLY impacted sections STALE
  const state = loadBuildState(absProject);
  const impactedSet = new Set(impact.impactedSections.map(s => s.sectionId));
  const nextSections = { ...state.sections };
  const markedStale = [];
  const keptFresh = [];

  for (const [secId, sec] of Object.entries(nextSections)) {
    if (impactedSet.has(secId)) {
      nextSections[secId] = {
        ...sec,
        status: 'STALE',
        staleReason: amendId,
        staleAt: appliedAt,
      };
      markedStale.push(secId);
    } else {
      keptFresh.push(secId);
    }
  }
  for (const s of impact.impactedSections) {
    if (!nextSections[s.sectionId]) {
      nextSections[s.sectionId] = {
        id: s.sectionId,
        status: 'STALE',
        staleReason: amendId,
        staleAt: appliedAt,
      };
      markedStale.push(s.sectionId);
    }
  }

  const nextState = {
    ...state,
    contract: {
      ...(state.contract || {}),
      path: proposal.designPath,
      version: proposal.newVersion,
      sha256: appliedSha,
      status: 'FROZEN',
      lastAmendId: amendId,
      amendedAt: appliedAt,
    },
    sections: nextSections,
    amendments: [
      ...(state.amendments || []),
      {
        amendId,
        oldVersion: proposal.oldVersion,
        newVersion: proposal.newVersion,
        oldSha256: proposal.oldSha256,
        newSha256: appliedSha,
        markedStale,
        appliedAt,
      },
    ],
  };
  saveBuildState(absProject, nextState);

  const appliedReceipt = { ...proposal, status: 'APPLIED', appliedSha, appliedAt, markedStale, keptFresh };
  fs.writeFileSync(path.join(evidenceDir, 'applied.json'), JSON.stringify(appliedReceipt, null, 2) + '\n', 'utf8');

  return {
    ok: true,
    amendId,
    oldVersion: proposal.oldVersion,
    newVersion: proposal.newVersion,
    oldSha256: proposal.oldSha256,
    newSha256: appliedSha,
    markedStale,
    keptFresh,
    amendmentsLogPath,
    evidenceDir,
    diff,
    impact,
  };
}

async function regateStale(options) {
  const { projectRoot, evaluateGateFn, browser = null } = options;
  const absProject = path.resolve(projectRoot);
  const state = loadBuildState(absProject);
  const designPath = state.contract?.path ? path.resolve(absProject, state.contract.path) : path.join(absProject, 'DESIGN.md');
  const selectedRuleSets = state.patternMapping?.selectedRuleSets || [];

  const staleSections = [];
  const skippedFreshSections = [];
  for (const [secId, sec] of Object.entries(state.sections || {})) {
    if (sec.status === 'STALE') staleSections.push(sec);
    else skippedFreshSections.push(secId);
  }

  const results = [];
  const nextSections = { ...state.sections };

  for (const sec of staleSections) {
    if (!sec.target) {
      results.push({
        sectionId: sec.id,
        status: 'SKIPPED_NO_TARGET',
        reason: 'Section has no recorded target HTML/URL in build-state.json',
      });
      continue;
    }
    const secRuleSets = (sec.patternSkills && sec.patternSkills.length)
      ? selectedRuleSets.filter(r => sec.patternSkills.includes(r.skill))
      : selectedRuleSets;

    if (secRuleSets.length === 0) {
      const emptyCoverage = {
        deterministicTotal: 0,
        deterministicExecuted: 0,
        deterministicPassed: 0,
        skipped: 0,
        judgmentDeferred: 0,
        totalRules: 0,
        enforcedPct: 0,
        enforcedRatio: '0/0 (0%)',
      };
      nextSections[sec.id] = {
        ...sec,
        status: 'FRESH',
        staleReason: null,
        lastGateContractSha256: state.contract?.sha256 || null,
        lastGateAt: new Date().toISOString(),
        lastGateVerdict: 'UNENFORCED',
      };
      results.push({
        sectionId: sec.id,
        verdict: 'UNENFORCED',
        coverage: emptyCoverage,
        target: sec.target,
      });
      continue;
    }

    const reports = [];
    for (const rs of secRuleSets) {
      const rep = await evaluateGateFn({
        target: path.isAbsolute(sec.target) || /^https?:\/\//i.test(sec.target) ? sec.target : path.resolve(absProject, sec.target),
        rulesPath: rs.rulesPath,
        designContractPath: designPath,
        mode: sec.sectionSelector ? 'section' : 'full',
        sectionSelector: sec.sectionSelector || null,
        browser,
        waitAfterLoadMs: 60,
      });
      reports.push(rep);
    }

    const aggregated = aggregateGateReports(reports);
    const worstVerdict = aggregated.verdict;
    const updatedStatus = worstVerdict === 'BLOCK' ? 'STALE' : 'FRESH';
    nextSections[sec.id] = {
      ...sec,
      status: updatedStatus,
      staleReason: updatedStatus === 'FRESH' ? null : sec.staleReason,
      lastGateContractSha256: state.contract?.sha256 || null,
      lastGateVerdict: worstVerdict,
      lastGateAt: new Date().toISOString(),
    };
    results.push({
      sectionId: sec.id,
      target: sec.target,
      verdict: worstVerdict,
      coverage: aggregated.coverage,
      newStatus: updatedStatus,
      reports,
    });
  }

  saveBuildState(absProject, { ...state, sections: nextSections });

  return {
    ok: results.every(r => r.verdict !== 'BLOCK'),
    contractVersion: state.contract?.version || null,
    contractSha256: state.contract?.sha256 || null,
    regatedSections: results.map(r => r.sectionId),
    skippedFreshSections: skippedFreshSections.sort(),
    results,
  };
}

module.exports = {
  diffContracts,
  analyzeTokenImpact,
  proposeAmend,
  applyAmend,
  regateStale,
};
