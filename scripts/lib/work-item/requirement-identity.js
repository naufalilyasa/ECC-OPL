'use strict';

/**
 * R5.1 requirement identity primitives.
 *
 * Shared by the work-item CLI (generation) and semantic acceptance
 * (verification) so both canonicalize and digest exactly the same bytes.
 * This module has no side effects and no dependency on either consumer.
 */

const crypto = require('node:crypto');

const REQUIREMENT_MARKER_RE = /\[REQ:([A-Za-z0-9][A-Za-z0-9_.:-]{0,63})\]/;
const ROW_RE = /^\|\s*(IS|GAP)-(\d+)\s*\|([^|]*)\|/;
const TASK_RE = /^#{2,4}\s+Task\s+(\d+)\b/i;
const CRITERION_RE = /^\s*[-*]\s*\*\*(Acceptance|QA)\*\*\s*:\s*(.*)$/i;
const QA_SCENARIO_RE = /^(happy|failure)\s*(?:-|:)\s*([\s\S]*)$/i;

function canonicalRequirementText(value) {
  return String(value)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/\s+$/u, ''))
    .join('\n')
    .replace(/[ \t]+/gu, ' ')
    .trim();
}

function requirementDigest(content) {
  return crypto.createHash('sha256').update(canonicalRequirementText(content), 'utf8').digest('hex');
}

function parsePlanRequirements(planText) {
  const requirements = [];
  let taskNumber = 0;
  let counters = {};
  const add = (derivedId, kind, rawContent, extra = {}) => {
    const marker = REQUIREMENT_MARKER_RE.exec(rawContent);
    const content = canonicalRequirementText(marker ? rawContent.replace(marker[0], '') : rawContent);
    if (!content) return;
    const id = marker ? marker[1] : derivedId;
    requirements.push({
      id,
      kind,
      content,
      contentSha256: requirementDigest(content),
      scenarios: extra.scenarios || null,
    });
  };
  for (const line of String(planText).split(/\r?\n/)) {
    const row = ROW_RE.exec(line);
    if (row) {
      add(`${row[1]}-${row[2]}`, row[1] === 'IS' ? 'ideal-state' : 'gap', row[3]);
      continue;
    }
    const task = TASK_RE.exec(line);
    if (task) {
      taskNumber = Number(task[1]);
      counters = {};
      continue;
    }
    const criterion = CRITERION_RE.exec(line);
    if (!criterion || taskNumber === 0) continue;
    const label = criterion[1].toLowerCase() === 'qa' ? 'Q' : 'A';
    counters[label] = (counters[label] || 0) + 1;
    const id = `T${taskNumber}-${label}${counters[label]}`;
    const scenario = label === 'Q' ? QA_SCENARIO_RE.exec(criterion[2].trim()) : null;
    add(id, label === 'Q' ? 'qa' : 'acceptance', criterion[2], scenario
      ? { scenarios: { [scenario[1].toLowerCase()]: canonicalRequirementText(scenario[2]) } }
      : {});
  }
  return requirements;
}

module.exports = { canonicalRequirementText, requirementDigest, parsePlanRequirements };
