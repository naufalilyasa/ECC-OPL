'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { computePlanDigest, validateBoundVerdict } = require('../lib/plan-canvas/verdict-binding');
const { validateDesignContract } = require('./validate-design-contract');
const { loadBuildState, saveBuildState } = require('./build-state');

const REPO_ROOT = path.resolve(__dirname, '../..');
const PLAN_CANVAS_CLI = path.join(REPO_ROOT, 'scripts/plan-canvas.js');

const TOKEN_EDIT_SIGNALS = [
  /\$colors\.[a-zA-Z0-9_.-]+/g,
  /\$spacing\.[a-zA-Z0-9_.-]+/g,
  /\$typography\.[a-zA-Z0-9_.-]+/g,
  /\$rounded\.[a-zA-Z0-9_.-]+/g,
  /--(color|spacing|font|radius|density|row-h)[a-zA-Z0-9-]*/g,
  /\b(density|row height|font[- ]?size|color token|primary color|border radius|design\.md|rules\.json|tabular-nums|zebra)\b/gi,
];

function prepareCanvasSession(options) {
  const { projectRoot, artifactPath, runId = 'design-gate-run', workItem = null } = options;
  const absProject = path.resolve(projectRoot);
  const absArtifact = path.resolve(absProject, artifactPath);
  if (!fs.existsSync(absArtifact)) {
    throw new Error(`Canvas artifact not found: ${absArtifact}`);
  }
  const artifactSha256 = computePlanDigest(absArtifact);
  const state = loadBuildState(absProject);
  const args = [PLAN_CANVAS_CLI, 'open', absArtifact, '--no-open', '--run-id', runId];
  if (workItem) args.push('--work-item', workItem);
  return {
    planCanvasCli: PLAN_CANVAS_CLI,
    command: `node ${args.join(' ')}`,
    args,
    artifactPath: absArtifact,
    artifactSha256,
    contractSha256: state.contract?.sha256 || null,
    contractStatus: state.contract?.status || 'UNINITIALIZED',
  };
}

/**
 * Classify canvas annotation/feedback: edits that touch frozen DESIGN.md tokens
 * or pattern rules MUST trigger versioned AMEND (never silent edits).
 */
function classifyCanvasFeedback(options) {
  const { projectRoot, feedbackText, targetFile = null, designPath = null } = options;
  const absProject = path.resolve(projectRoot);
  const state = loadBuildState(absProject);
  const contractFrozen = state.contract?.status === 'FROZEN';
  const text = String(feedbackText || '');

  const detectedSignals = new Set();
  for (const re of TOKEN_EDIT_SIGNALS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      detectedSignals.add(m[0]);
    }
  }

  // Also check explicit token key names declared in DESIGN.md
  const resolvedDesign = designPath ? path.resolve(designPath) : path.join(absProject, 'DESIGN.md');
  if (fs.existsSync(resolvedDesign)) {
    const dv = validateDesignContract(resolvedDesign);
    if (dv.valid && dv.frontmatter) {
      const colorKeys = Object.keys(dv.frontmatter.colors || {});
      for (const ck of colorKeys) {
        if (new RegExp(`\\b${ck}\\b`).test(text)) detectedSignals.add(`colors.${ck}`);
      }
    }
  }

  const targetsDesignFile = Boolean(targetFile && /DESIGN\.md$|rules\.json$/i.test(targetFile));
  const touchesTokensOrRules = targetsDesignFile || detectedSignals.size > 0;

  if (contractFrozen && touchesTokensOrRules) {
    return {
      requiresAmend: true,
      action: 'PROPOSE_AMEND',
      contractStatus: 'FROZEN',
      detectedSignals: [...detectedSignals],
      reason: 'Canvas feedback modifies frozen DESIGN.md token/rule surface; must route through versioned AMEND (amend-propose -> owner approval -> amend-apply), never silent edit.',
    };
  }

  return {
    requiresAmend: false,
    action: 'LOCAL_SECTION_EDIT',
    contractStatus: state.contract?.status || 'DRAFT',
    detectedSignals: [...detectedSignals],
    reason: contractFrozen
      ? 'Feedback stays within frozen contract tokens/rules; safe for local section adjustment.'
      : 'Contract is not yet frozen; draft edits allowed before freeze.',
  };
}

function recordCanvasApproval(options) {
  const { projectRoot, sectionId, artifactPath, verdict, workspace = null, session = 'canvas-session' } = options;
  const absProject = path.resolve(projectRoot);
  const absArtifact = path.resolve(absProject, artifactPath);
  const revisionDigest = computePlanDigest(absArtifact);

  const check = validateBoundVerdict(verdict, {
    workspace: workspace || absProject,
    session,
    revisionDigest,
  });
  if (!check.ok) {
    return {
      ok: false,
      code: check.reason,
      expectedRevisionDigest: revisionDigest,
    };
  }

  const canvasDir = path.join(absProject, '.ecc-opl', 'design-gate', 'canvas');
  fs.mkdirSync(canvasDir, { recursive: true });
  const receiptPath = path.join(canvasDir, `${sectionId}.json`);
  const receipt = {
    sectionId,
    artifactPath: path.relative(absProject, absArtifact),
    revisionDigest,
    verdict: verdict.verdict,
    session,
    timestamp: verdict.timestamp,
    recordedAt: new Date().toISOString(),
  };
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', 'utf8');

  const state = loadBuildState(absProject);
  const curSection = state.sections[sectionId] || { id: sectionId, status: 'UNVERIFIED' };
  const nextState = {
    ...state,
    sections: {
      ...state.sections,
      [sectionId]: {
        ...curSection,
        canvasVerdict: verdict.verdict,
        canvasApproved: verdict.verdict === 'approve',
        canvasReceiptPath: path.relative(absProject, receiptPath),
        artifactPath: path.relative(absProject, absArtifact),
        artifactSha256: revisionDigest,
      },
    },
  };
  saveBuildState(absProject, nextState);

  return {
    ok: true,
    sectionId,
    verdict: verdict.verdict,
    revisionDigest,
    receiptPath,
  };
}

module.exports = {
  PLAN_CANVAS_CLI,
  prepareCanvasSession,
  classifyCanvasFeedback,
  recordCanvasApproval,
};
