#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { readItem, readBytes, readText, readRecord, acceptanceFrom, ITEM_ID, digest, text } = require('./lib/workflow-explorer');
const { approvalMismatch, decisionFacts } = require('./lib/decision-facts');

const PHASES = new Set(['plan', 'plan-prd', 'implementation', 'implement', 'tdd', 'verify', 'e2e', 'code-review',
  'code-review-quick', 'update-docs', 'design-build', 'refactor-clean', 'deep-research', 'security-audit',
  'performance-audit', 'typography']);
const ITEM_DIRS = /^(?:research|prd|plan|implementation|review|design|e2e|audit|documentation|evidence|canvas)\//u;
const terminal = new Set(['closed', 'abandoned', 'deferred']);
const fixture = data => data?.syntheticEvidence === true || data?.acceptance?.syntheticEvidence === true;
const normalizedDigest = value => digest(value)?.toLowerCase() ?? null;

function activeItem(root, issues) {
  const source = '.ecc-opl/active';
  try {
    const id = readText(root, source, 1024).trim();
    if (!ITEM_ID.test(id)) throw new Error('Invalid pointer');
    const manifest = readRecord(root, `.ecc-opl/work-items/${id}/manifest.json`, issues, true);
    return { id: manifest?.id === id && manifest.status === 'active' ? id : null, recordedId: id, source };
  } catch (error) {
    if (error.code !== 'ENOENT') issues.push(`${source}: unavailable or invalid`);
    return { id: null, recordedId: null, source };
  }
}

function evidencePath(root, prefix, recorded) {
  if (/[\\:\p{Cc}]/u.test(recorded) || recorded.split('/').some(part => part === '..' || part === '.')) return null;
  // macOS sometimes records the public /var alias for the same private temp root.
  const absolute = process.platform === 'darwin' && recorded.startsWith('/var/') ? `/private${recorded}` : recorded;
  const relative = path.isAbsolute(recorded) ? path.relative(root, absolute).split(path.sep).join('/') : recorded;
  if (relative.startsWith(`${prefix}/`) || relative.startsWith('.ecc-opl/reports/')) return relative;
  if (!path.isAbsolute(recorded) && (ITEM_DIRS.test(relative) || !relative.includes('/'))) return `${prefix}/${relative}`;
  return null;
}

function evidenceReader(root, prefix) {
  const cache = new Map();
  return (recorded, expected, source, field) => {
    const relative = evidencePath(root, prefix, recorded);
    const base = { source, field, path: recorded, file: relative, expectedSha256: expected ?? null };
    if (!relative) return { ...base, exists: null, integrity: 'outside_workspace', valid: false, fixture: false };
    if (!cache.has(relative)) {
      try {
        const bytes = readBytes(root, relative);
        let data;
        if (relative.endsWith('.json')) {
          try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
          catch { /* The file is hashable even when it is not a structured record. */ }
        }
        cache.set(relative, { exists: true, actualSha256: createHash('sha256').update(bytes).digest('hex'), fixture: fixture(data) });
      } catch (error) {
        cache.set(relative, { exists: error.code === 'ENOENT' ? false : null, fixture: false });
      }
    }
    const file = cache.get(relative);
    const integrity = file.exists === null ? 'unavailable' : !file.exists ? 'missing' : expected == null ? 'not_recorded'
      : !normalizedDigest(expected) ? 'invalid_digest' : normalizedDigest(expected) === file.actualSha256 ? 'match' : 'mismatch';
    return { ...base, ...file, integrity, valid: integrity === 'not_recorded' ? null : integrity === 'match' };
  };
}

function eventEvidence(data, source, inspect) {
  const legacyHash = normalizedDigest(data.evidence);
  const expected = data.artifact_sha256 ?? (data.artifact === 'plan' ? data.plan_sha256 ?? legacyHash : legacyHash);
  return [text(data.path) && inspect(data.path, expected, source, 'path'),
    text(data.evidence) && !legacyHash && inspect(data.evidence, data.evidence_sha256, source, 'evidence')].filter(Boolean);
}

function residualOutcome(rows) {
  const latest = rows.slice().reverse().find(({ data, synthetic, refs }) => !synthetic
    && ['partial', 'blocked', 'fail', 'incomplete'].includes(text(data.outcome)) && refs.some(ref => ref.exists));
  return latest ? { outcome: latest.data.outcome, source: latest.source, note: text(latest.data.note),
    artifact: latest.refs.find(ref => ref.exists).file } : null;
}

function currentPhase(item, rows, manifest) {
  if (terminal.has(item.status)) return { name: item.status, workflow: null, outcome: null, source: item.manifestSource, note: null };
  const latest = rows.slice().reverse().find(({ data, synthetic }) => !synthetic
    && !['manifest', 'lifecycle', 'question'].includes(data.artifact) && (text(data.phase) || PHASES.has(data.workflow)));
  if (latest) return { name: text(latest.data.phase) ?? latest.data.workflow, workflow: text(latest.data.workflow),
    outcome: text(latest.data.outcome), source: latest.source, note: text(latest.data.note) };
  return { name: fixture(manifest) ? null : text(manifest?.phase), workflow: null, outcome: null,
    source: !fixture(manifest) && text(manifest?.phase) ? item.manifestSource : null, note: null };
}

const sameScope = (left, right) => (left.scope ?? null) === (right.scope ?? null);

function recordedPlans(rows, manifest, source, inspect) {
  const history = rows.filter(row => !row.synthetic && row.data.artifact === 'plan');
  const fallback = manifest?.plan;
  if (!history.length && !fixture(manifest) && fallback && !fixture(fallback)) {
    history.push({ data: fallback, source: `${source}#plan`, refs: eventEvidence({ ...fallback, artifact: 'plan',
      plan_sha256: fallback.plan_sha256 ?? fallback.sha256 }, `${source}#plan`, inspect) });
  }
  return history.map((row, index) => {
    const hash = normalizedDigest(row.data.plan_sha256 ?? row.data.sha256);
    const successor = history.slice(index + 1).find(candidate => candidate.data.supersedes && candidate.data.supersedes === row.data.event_id
      || candidate.data.amends && normalizedDigest(candidate.data.amends) === hash
      || sameScope(row.data, candidate.data));
    const file = row.refs.find(ref => ref.field === 'path');
    return { ...row, hash, retiredBy: successor?.source ?? null,
      verified: Boolean(hash && !file?.fixture && file?.actualSha256 === hash && file.integrity === 'match') };
  });
}

function recordedApprovals(rows, plans, manifest, source, damaged) {
  const records = rows.filter(row => row.data.artifact === 'approval');
  if (manifest?.approval && typeof manifest.approval === 'object') {
    const data = manifest.approval;
    records.unshift({ data: { ...data, plan_sha256: data.approved_plan_sha256 ?? data.plan_sha256,
      outcome: data.status === 'APPROVED' ? 'pass' : null }, source: `${source}#approval`, synthetic: fixture(manifest) || fixture(data) });
  }
  const valid = [];
  const other = [];
  for (const record of records) {
    const { data } = record;
    const hash = normalizedDigest(data.plan_sha256 ?? data.amends);
    const conflicting = data.plan_sha256 != null && data.amends != null && hash !== normalizedDigest(data.amends);
    const before = rows.indexOf(record);
    const targets = !hash || conflicting ? [] : plans.filter(plan => plan.hash === hash && sameScope(data, plan.data)
      && (before === -1 || rows.findIndex(row => row.source === plan.source) < before));
    // A manifest approval is a digest-scoped record, not evidence of native owner identity.
    const target = targets.length === 1 ? targets[0] : null;
    const later = records.slice(records.indexOf(record) + 1).find(row => !row.synthetic && sameScope(data, row.data)
      && normalizedDigest(row.data.plan_sha256 ?? row.data.amends) === hash);
    // A withdrawal of the same scope stands on its own: it does not need to repeat the plan digest to
    // retire an approval that would otherwise still be reported as in force.
    const withdrawn = records.slice(records.indexOf(record) + 1).find(row => !row.synthetic && sameScope(data, row.data)
      && ['revoked', 'expired'].includes(text(row.data.status)?.toLowerCase()));
    const status = text(data.status)?.toLowerCase();
    const expiration = data.expires_at == null ? null : Date.parse(data.expires_at);
    let state = 'valid';
    let reason = 'Recorded approval matches the current plan digest and bytes.';
    if (record.synthetic) [state, reason] = ['fixture', 'Fixture does not approve real work.'];
    else if (status === 'expired' || (Number.isFinite(expiration) && expiration <= Date.now())) {
      [state, reason] = ['expired', 'Recorded approval expired.'];
    } else if (status === 'revoked') [state, reason] = ['revoked', 'Recorded approval was revoked.'];
    else if (damaged || !target || data.outcome !== 'pass' || (status && status !== 'approved')
        || (expiration !== null && !Number.isFinite(expiration))) {
      [state, reason] = ['unlinked', 'No unique current, readable plan matches a complete passing approval record.'];
    } else if (target.retiredBy || later) [state, reason] = ['superseded', 'A later record supersedes this approval.'];
    else if (!target.verified || record.refs?.some(ref => ref.valid === false)) {
      [state, reason] = ['unlinked', 'Plan bytes or referenced approval evidence could not be verified.'];
    } else if (withdrawn) {
      // A withdrawal of the same scope stands on its own: it does not need to repeat the plan digest
      // to retire an approval that would otherwise still be reported as in force.
      [state, reason] = ['superseded', 'A later record withdraws this approval for the same scope.'];
    } else if (before >= 0) {
      // AR2-F04: the shared match decides whether the approval still governs.
      // A typed manifest approval (not a timeline record) has no governing event.
      const mismatch = approvalMismatch({
        approval: data,
        plan: target.data,
        planDigest: hash,
        events: rows,
        approvalIndex: before,
      });
      if (mismatch) {
        [state, reason] = ['superseded', 'withdrawn'].includes(mismatch)
          ? ['superseded', `A later record retires this approval (${mismatch}).`]
          : ['unlinked', `The approval does not govern this plan (${mismatch}).`];
      }
    }
    const successor = later?.source ?? withdrawn?.source ?? null;
    const facts = decisionFacts({
      ...data,
      plan_sha256: hash,
      ...(successor ? { supersededBy: successor } : {}),
      source: record.source,
    }, null, state);
    // AR2-04: the bucket follows the resolved applicability, never the raw state.
    // A record that declares itself superseded (or otherwise out of force) is not
    // a valid approval even when its digest and bytes match the current plan.
    const effective = state === 'valid' && facts.applicability !== 'applicable'
      ? facts.applicability
      : state;
    if (effective !== state) {
      reason = `Recorded applicability "${facts.applicability}" keeps this approval out of force.`;
    }
    (effective === 'valid' ? valid : other).push({
      source: record.source,
      digest: hash,
      planSource: target?.source ?? null,
      state: effective,
      reason,
      facts,
    });
  }
  return { valid, other };
}

/**
 * FINAL-02: an approval recorded by the runtime (the host workflow state) is
 * reported, never silently trusted. When the timeline has no decision for it,
 * its history is missing: native authorization is not established and nothing
 * is inherited from the runtime record. The reader never writes a timeline
 * decision to close the gap.
 */
const RUNTIME_SOURCES = ['.opencode/workflows/active.json', '.agents/ecc-opl/workflows/active.json'];

function runtimeApprovalRecords(root, id) {
  const records = [];
  for (const source of RUNTIME_SOURCES) {
    let state;
    try {
      state = JSON.parse(fs.readFileSync(path.join(root, source), 'utf8'));
    } catch {
      continue;
    }
    if (!state || typeof state !== 'object' || !state.approval || typeof state.approval !== 'object') continue;
    // FINAL-R01: only an explicit, non-conflicting work-item identity that
    // matches the selected item enters reconciliation. A missing identity or
    // conflicting aliases are ambiguous and reconcile nothing; an exact valid
    // alias (including the legacy `work_item`) still counts.
    const identities = [...new Set([
      text(state.workItem), text(state.workItemId), text(state.work_item),
    ].filter(value => value !== null))];
    if (identities.length !== 1 || identities[0] !== id) continue;
    const approval = state.approval;
    const plan = state.plan && typeof state.plan === 'object' ? state.plan : {};
    const status = text(approval.status)?.toUpperCase() ?? null;
    records.push({
      source: `${source}#approval`,
      data: {
        ...approval,
        artifact: 'approval',
        workflow: text(state.workflow) ?? text(plan.workflow),
        scope: approval.scope ?? plan.scope ?? null,
        revision: approval.revision ?? plan.revision ?? null,
        plan_sha256: approval.approved_plan_sha256 ?? approval.plan_sha256 ?? plan.sha256 ?? null,
        outcome: status === 'APPROVED' ? 'pass' : null,
      },
    });
  }
  return records;
}

function attachRuntimeApprovals(approvals, rows, root, id) {
  for (const record of runtimeApprovalRecords(root, id)) {
    const hash = normalizedDigest(record.data.plan_sha256);
    // FINAL-R01: corroborating history is an exact identity, never a near match.
    // Scope and digest alone are ambiguous: the decision must also name the same
    // governing workflow and the same revision, and both must be recorded.
    const decided = hash !== null && rows.some(row => {
      if (row.synthetic || row.data.artifact !== 'approval') return false;
      if (!sameScope(row.data, record.data)) return false;
      if (normalizedDigest(row.data.plan_sha256 ?? row.data.amends) !== hash) return false;
      const workflow = text(row.data.workflow);
      if (!workflow || !record.data.workflow || workflow !== record.data.workflow) return false;
      const revision = text(row.data.revision);
      return Boolean(revision) && Boolean(record.data.revision) && revision === record.data.revision;
    });
    if (decided) continue;
    const status = text(record.data.status)?.toLowerCase() ?? null;
    const state = status === 'revoked' ? 'revoked' : status === 'expired' ? 'expired' : 'history-missing';
    approvals.other.push({
      source: record.source,
      digest: hash,
      planSource: null,
      state,
      reason: state === 'history-missing'
        ? 'HISTORY MISSING: the runtime records an approval but the timeline has no decision for it. Native authorization is NOT ESTABLISHED and no authorization is inherited.'
        : `The runtime approval is recorded as ${state}; it authorizes nothing.`,
      facts: decisionFacts({ ...record.data, source: record.source }, null, state),
    });
  }
  return approvals;
}

function nextAction(item, phase, residual, rows, plans, approvals, stateIssues) {
  const decision = (kind, reason, source = phase.source, fields = {}) => ({ kind, reason, source, ...fields });
  if (terminal.has(item.status)) return decision('none', `Item is recorded as ${item.status}; no continuation is authorized.`);
  if (stateIssues.length || item.status !== 'active') {
    return decision('none', 'Item state is incomplete or unreadable.', stateIssues[0]?.split(': ')[0] ?? item.manifestSource);
  }
  const current = rows.find(row => row.source === phase.source);
  if (current?.refs.some(ref => ref.valid === false)) return decision('none', 'A referenced artifact is missing, invalid, or outside the read boundary.');
  // An unresolved residual stays actionable even when a later phase records a pass; a pass does not
  // close a residual it never addressed.
  if (residual) {
    return decision('review_residual', 'Review the recorded residual with the owner; this does not authorize retry or implementation.',
      residual.source, { artifact: residual.artifact, residual: { outcome: residual.outcome, source: residual.source, note: residual.note } });
  }
  if (['partial', 'blocked', 'fail', 'incomplete'].includes(phase.outcome) && current?.refs.some(ref => ref.exists)) {
    return decision('review_residual', 'Review the recorded residual with the owner; this does not authorize retry or implementation.',
      phase.source, { artifact: current.refs.find(ref => ref.exists).file, residual: null });
  }
  const live = plans.filter(plan => !plan.retiredBy);
  if (approvals.other.some(row => row.state === 'revoked' && live.some(plan => plan.source === row.planSource))) {
    return decision('none', 'A current plan approval was revoked; reconcile with the owner before proceeding.');
  }
  if (phase.workflow === 'plan' && live.length === 1 && live[0].verified && live[0].data.outcome === 'pending_approval'
      && !approvals.valid.length && current?.data.artifact !== 'approval'
      && normalizedDigest(current?.data.plan_sha256) === live[0].hash && sameScope(current.data, live[0].data)
      && ['pending_approval', 'pass'].includes(phase.outcome)) {
    return decision('review_plan_gate', 'Check the bound independent review in the governing plan workflow; do not request owner approval until that gate is ready.',
      live[0].source, { planSha256: live[0].hash });
  }
  return decision('none', phase.source ? 'No safe next action is recorded; a pass, receipt or approval record alone does not authorize a transition.'
    : 'No non-fixture phase or actionable gate is recorded in the manifest or timeline.', phase.source ?? item.manifestSource);
}

function reusableEvidence(rows, plans) {
  const current = rows.filter(row => !row.synthetic);
  const activePlans = plans.filter(plan => !plan.retiredBy);
  return current.flatMap((row, index) => {
    const { data } = row;
    if (data.outcome !== 'pass' || ['approval', 'acceptance', 'plan'].includes(data.artifact) || !row.refs.length
        || row.refs.some(ref => !ref.valid) || data.requirement_sha256 || data.test_sha256 || data.implementation_sha256
        || (data.plan_sha256 && !activePlans.some(plan => plan.verified && sameScope(data, plan.data)
          && plan.hash === normalizedDigest(data.plan_sha256)))) return [];
    const replaced = current.slice(index + 1).some(later => later.parent === row.key && later.data.supersedes
      || later.data.workflow === data.workflow && later.data.artifact === data.artifact && sameScope(data, later.data)
        && (later.data.path === data.path || later.refs.some(ref => row.refs.some(previous => previous.file === ref.file))));
    return replaced ? [] : [{ source: row.source, workflow: text(data.workflow), artifact: data.artifact,
      files: row.refs.map(ref => ref.file) }];
  });
}

function readResume(root, id) {
  const item = readItem(root, id);
  if (!item) return null;
  const issues = [...item.issues];
  const prefix = path.posix.dirname(item.manifestSource);
  const manifest = item.rows.find(row => row.key === 'manifest')?.data;
  const progress = item.rows.find(row => row.key === 'progress');
  const inspect = evidenceReader(root, prefix);
  const fixtureResults = item.rows.filter(row => row.kind === 'Fixture evidence').map(({ data, source }) => ({ source,
    verificationStatus: text(data.checks?.acceptance?.matching), deliveryVerdict: text(data.checks?.delivery) }));
  const rows = item.rows.filter(row => row.key.startsWith('event-')).map(row => {
    const refs = ['manifest', 'lifecycle'].includes(row.data.artifact) ? [] : eventEvidence(row.data, row.source, inspect);
    // A-8's stored, marked fixture result is the companion to this historical report.
    const fixtureReport = refs.some(ref => ref.file === `${prefix}/integrated-acceptance.md`)
      && fixtureResults.some(result => result.source === `${prefix}/evidence/integrated-acceptance/result.json`);
    const synthetic = fixture(row.data) || fixtureReport || refs.some(ref => ref.fixture);
    if (synthetic) fixtureResults.push({ source: row.source, verificationStatus: text(row.data.verificationStatus), deliveryVerdict: null });
    return { ...row, synthetic, refs: refs.map(ref => ({ ...ref, fixture: synthetic })) };
  });
  const stateIssues = issues.filter(issue => !issue.startsWith(item.receiptSource));
  const plans = recordedPlans(rows, manifest, item.manifestSource, inspect);
  const approvals = attachRuntimeApprovals(
    recordedApprovals(rows, plans, manifest, item.manifestSource, stateIssues.length > 0), rows, root, id);
  const phase = currentPhase(item, rows, manifest);
  const residual = ['partial', 'blocked', 'fail', 'incomplete'].includes(phase.outcome) ? null : residualOutcome(rows);
  const acceptance = [...item.rows.filter(row => row.key === 'manifest' || row === progress),
    ...rows.filter(row => row.data.artifact === 'acceptance' && !row.synthetic)].flatMap(row => {
    const claim = acceptanceFrom(row.data);
    return claim ? [{ ...claim, source: row.source }] : [];
  }).at(-1);
  const active = activeItem(root, issues);
  const evidence = rows.flatMap(row => row.refs);
  return { readOnly: true, activeItem: active, item: { id, status: item.status, disposition: item.disposition, source: item.manifestSource },
    phase, residual, approvals, evidence, fixtureEvidence: fixtureResults,
    // A recorded approval is a digest-scoped record, not native owner identity:
    // nothing here inherits an authorization from an earlier session or record.
    authorization: { native: false, inherited: false },
    acceptance: { acceptance: null, verificationStatus: null, source: null, ...acceptance,
      state: acceptance?.verificationStatus ? 'recorded' : 'legacy' },
    delivery: { presence: item.delivery, source: item.receiptSource, receipts: item.rows.filter(row => row.kind === 'Delivery receipt')
      .map(row => ({ entry: row.entry, disposition: row.data.disposition, resultCommit: text(row.data.result_commit), verdict: text(row.data.verdict) })) },
    nextAction: nextAction(item, phase, residual, rows, plans, approvals, stateIssues),
    doNotRepeat: stateIssues.length ? [] : reusableEvidence(rows, plans), issues };
}

// Exported so the Explorer (Ronde F continue-from-here) reuses this exact A-9
// logic — state, approvals, evidence, and the next valid action — rather than
// re-deriving any of it.
module.exports = { readResume };

if (require.main === module) {
  const args = process.argv.slice(2);
  const result = args.length === 1 && ITEM_ID.test(args[0]) ? readResume(fs.realpathSync(process.cwd()), args[0]) : null;
  if (result) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    process.stderr.write(args.length === 1 && ITEM_ID.test(args[0]) ? 'Work item not found in .ecc-opl/work-items/\n'
      : 'Usage: node scripts/workflow-resume.js WI-YYYYMMDD-NNN-slug\n');
    process.exitCode = 1;
  }
}
