'use strict';

const fs = require('node:fs');
const path = require('node:path');

const VALID_EVALUATIONS = new Set(['deterministic', 'judgment']);
const VALID_SEVERITIES = new Set(['block', 'warn', 'info']);
const VALID_REVIEW_SURFACES = new Set(['canvas', 'human-review', 'e2e-interaction']);
const VALID_SCOPES = new Set(['global-foundation', 'component', 'flow-template', 'style-preset']);
const RULE_ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;

function slugifyHeading(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

function extractMarkdownSlugs(mdContent) {
  const slugs = new Set();
  for (const m of String(mdContent || '').matchAll(/^#{1,6}\s+(.+)$/gm)) {
    slugs.add(slugifyHeading(m[1]));
  }
  return slugs;
}

function validateRulesObject(data, options = {}) {
  const { baseDir = null, knownChecks = null, verifyFixtures = false } = options;
  const errors = [];
  const warnings = [];

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {
      valid: false,
      errors: [{ code: 'INVALID_ROOT', path: '$', message: 'rules.json root must be a JSON object' }],
      warnings,
      summary: null,
    };
  }

  if (data.schemaVersion !== 1) {
    errors.push({ code: 'INVALID_SCHEMA_VERSION', path: 'schemaVersion', message: `schemaVersion must be 1 (got ${JSON.stringify(data.schemaVersion)})` });
  }
  if (typeof data.skill !== 'string' || !RULE_ID_RE.test(data.skill)) {
    errors.push({ code: 'INVALID_SKILL_ID', path: 'skill', message: `Invalid skill id "${data.skill}"` });
  }
  if (typeof data.version !== 'string' || !SEMVER_RE.test(data.version)) {
    errors.push({ code: 'INVALID_VERSION', path: 'version', message: `Invalid version "${data.version}" (expected x.y.z)` });
  }
  if (typeof data.sourceSkill !== 'string' || !data.sourceSkill.trim()) {
    errors.push({ code: 'MISSING_SOURCE_SKILL', path: 'sourceSkill', message: 'sourceSkill must be a non-empty relative path (e.g. SKILL.md)' });
  }
  if (!data.appliesTo || typeof data.appliesTo.component !== 'string' || !Array.isArray(data.appliesTo.selectors) || data.appliesTo.selectors.length === 0) {
    errors.push({ code: 'INVALID_APPLIES_TO', path: 'appliesTo', message: 'appliesTo must declare component string and non-empty selectors array' });
  } else {
    if (data.appliesTo.keywords !== undefined && (!Array.isArray(data.appliesTo.keywords) || !data.appliesTo.keywords.every(k => typeof k === 'string'))) {
      errors.push({ code: 'INVALID_KEYWORDS', path: 'appliesTo.keywords', message: 'appliesTo.keywords must be an array of strings when present' });
    }
    if (data.appliesTo.excludePatterns !== undefined && (!Array.isArray(data.appliesTo.excludePatterns) || !data.appliesTo.excludePatterns.every(k => typeof k === 'string'))) {
      errors.push({ code: 'INVALID_EXCLUDE_PATTERNS', path: 'appliesTo.excludePatterns', message: 'appliesTo.excludePatterns must be an array of strings when present' });
    }
  }
  if (data.scope !== undefined && !VALID_SCOPES.has(data.scope)) {
    errors.push({ code: 'INVALID_SCOPE', path: 'scope', message: `scope must be one of ${[...VALID_SCOPES].join('|')} (got "${data.scope}")` });
  }

  let skillSlugs = null;
  if (baseDir && typeof data.sourceSkill === 'string') {
    const skillPath = path.resolve(baseDir, data.sourceSkill);
    if (!fs.existsSync(skillPath)) {
      errors.push({ code: 'MISSING_SKILL_FILE', path: 'sourceSkill', message: `Referenced sourceSkill file not found: ${skillPath}` });
    } else {
      skillSlugs = extractMarkdownSlugs(fs.readFileSync(skillPath, 'utf8'));
    }
  }

  if (!Array.isArray(data.rules) || data.rules.length === 0) {
    errors.push({ code: 'EMPTY_RULES', path: 'rules', message: 'rules must be a non-empty array' });
    return { valid: false, errors, warnings, summary: null };
  }

  const seenIds = new Set();
  let deterministicCount = 0;
  let judgmentCount = 0;
  let blockCount = 0;
  let warnCount = 0;

  data.rules.forEach((rule, idx) => {
    const prefix = `rules[${idx}]`;
    if (!rule || typeof rule !== 'object') {
      errors.push({ code: 'INVALID_RULE', path: prefix, message: 'Rule entry must be an object' });
      return;
    }

    if (typeof rule.id !== 'string' || !RULE_ID_RE.test(rule.id)) {
      errors.push({ code: 'INVALID_RULE_ID', path: `${prefix}.id`, message: `Invalid rule id "${rule.id}"` });
    } else if (seenIds.has(rule.id)) {
      errors.push({ code: 'DUPLICATE_RULE_ID', path: `${prefix}.id`, message: `Duplicate rule id "${rule.id}"` });
    } else {
      seenIds.add(rule.id);
    }

    for (const reqField of ['decision', 'appliesTo', 'message', 'skillRef']) {
      if (typeof rule[reqField] !== 'string' || !rule[reqField].trim()) {
        errors.push({ code: 'MISSING_RULE_FIELD', path: `${prefix}.${reqField}`, message: `Missing non-empty string "${reqField}"` });
      }
    }

    if (!VALID_EVALUATIONS.has(rule.evaluation)) {
      errors.push({ code: 'INVALID_EVALUATION', path: `${prefix}.evaluation`, message: `evaluation must be "deterministic" or "judgment" (got "${rule.evaluation}")` });
    }

    if (!VALID_SEVERITIES.has(rule.severity)) {
      errors.push({ code: 'INVALID_SEVERITY', path: `${prefix}.severity`, message: `severity must be block|warn|info (got "${rule.severity}")` });
    }

    if (rule.evaluation === 'deterministic') {
      deterministicCount += 1;
      if (rule.severity === 'block') blockCount += 1;
      else if (rule.severity === 'warn') warnCount += 1;

      if (typeof rule.check !== 'string' || !rule.check.trim()) {
        errors.push({ code: 'MISSING_CHECK_NAME', path: `${prefix}.check`, message: `Deterministic rule "${rule.id}" must declare a non-empty "check" identifier` });
      } else if (knownChecks && !knownChecks.has(rule.check)) {
        errors.push({ code: 'UNKNOWN_CHECK_NAME', path: `${prefix}.check`, message: `Check "${rule.check}" is not registered in gate engine` });
      }

      if (verifyFixtures && baseDir) {
        if (!rule.fixtures || typeof rule.fixtures.pass !== 'string' || typeof rule.fixtures.fail !== 'string') {
          errors.push({ code: 'MISSING_FIXTURE_PAIR', path: `${prefix}.fixtures`, message: `Deterministic rule "${rule.id}" must declare fixtures.pass and fixtures.fail` });
        } else {
          for (const kind of ['pass', 'fail']) {
            const fp = path.resolve(baseDir, rule.fixtures[kind]);
            if (!fs.existsSync(fp)) {
              errors.push({ code: 'MISSING_FIXTURE_FILE', path: `${prefix}.fixtures.${kind}`, message: `Fixture file not found: ${fp}` });
            }
          }
        }
      }
    } else if (rule.evaluation === 'judgment') {
      judgmentCount += 1;
      if (rule.severity === 'block') {
        errors.push({
          code: 'JUDGMENT_RULE_CANNOT_BLOCK',
          path: `${prefix}.severity`,
          message: `Judgment rule "${rule.id}" MUST NOT have severity "block" (use "info" or "warn" for canvas/human review)`,
        });
      }
      if (!VALID_REVIEW_SURFACES.has(rule.reviewSurface)) {
        errors.push({
          code: 'MISSING_REVIEW_SURFACE',
          path: `${prefix}.reviewSurface`,
          message: `Judgment rule "${rule.id}" must declare reviewSurface (canvas|human-review|e2e-interaction)`,
        });
      }
    }

    // Validate skillRef file + heading anchor when baseDir is known
    if (baseDir && typeof rule.skillRef === 'string' && rule.skillRef.trim()) {
      const [refFile, refAnchor] = rule.skillRef.split('#');
      const absRef = path.resolve(baseDir, refFile);
      if (!fs.existsSync(absRef)) {
        errors.push({ code: 'BROKEN_SKILL_REF_FILE', path: `${prefix}.skillRef`, message: `skillRef file not found: ${refFile}` });
      } else if (refAnchor && skillSlugs && path.resolve(baseDir, data.sourceSkill) === absRef && !skillSlugs.has(refAnchor)) {
        errors.push({
          code: 'BROKEN_SKILL_REF_ANCHOR',
          path: `${prefix}.skillRef`,
          message: `skillRef anchor "#${refAnchor}" not found in ${refFile}`,
        });
      }
    }
  });

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary: {
      skill: data.skill,
      totalRules: data.rules.length,
      deterministic: deterministicCount,
      judgment: judgmentCount,
      block: blockCount,
      warn: warnCount,
    },
  };
}

function validateRulesFile(filePath, options = {}) {
  const absPath = path.resolve(filePath);
  if (!fs.existsSync(absPath)) {
    return {
      valid: false,
      sourcePath: absPath,
      errors: [{ code: 'FILE_NOT_FOUND', path: '$', message: `Rules file not found: ${absPath}` }],
      warnings: [],
      summary: null,
      data: null,
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(absPath, 'utf8'));
  } catch (err) {
    return {
      valid: false,
      sourcePath: absPath,
      errors: [{ code: 'MALFORMED_JSON', path: '$', message: `JSON parse error: ${err.message}` }],
      warnings: [],
      summary: null,
      data: null,
    };
  }
  const result = validateRulesObject(parsed, {
    ...options,
    baseDir: options.baseDir ?? path.dirname(absPath),
  });
  return {
    ...result,
    sourcePath: absPath,
    data: parsed,
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const verifyFixtures = args.includes('--verify-fixtures');
  const fileArg = args.find(a => !a.startsWith('--'));
  if (!fileArg) {
    console.error('Usage: node validate-rules.js <path-to-rules.json> [--verify-fixtures] [--json]');
    process.exit(2);
  }
  const res = validateRulesFile(fileArg, { verifyFixtures });
  if (asJson) {
    console.log(JSON.stringify({
      valid: res.valid,
      sourcePath: res.sourcePath,
      summary: res.summary,
      errors: res.errors,
      warnings: res.warnings,
    }, null, 2));
  } else {
    console.log(`${res.valid ? 'VALID' : 'INVALID'}: ${res.sourcePath} (${res.errors.length} errors, ${res.warnings.length} warnings)`);
    if (res.summary) console.log(`  Summary: ${JSON.stringify(res.summary)}`);
    for (const e of res.errors) console.log(`  [ERROR] ${e.code} (${e.path}): ${e.message}`);
  }
  process.exit(res.valid ? 0 : 1);
}

module.exports = {
  slugifyHeading,
  validateRulesObject,
  validateRulesFile,
};
