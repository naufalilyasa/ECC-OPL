'use strict';

const fs = require('node:fs');
const path = require('node:path');

function loadYaml(raw) {
  try {
    return require('js-yaml').load(raw);
  } catch (err) {
    if (err && err.code !== 'MODULE_NOT_FOUND') throw err;
  }
  const yamlMod = require('yaml');
  return yamlMod.parse(raw);
}

const MANDATORY_STATES = [
  'loading',
  'empty',
  'noSearchResult',
  'error',
  'offline',
  'slowNetwork',
  'permissionDenied',
  'sessionExpired',
  'formValidation',
  'success',
];

const CSS_COLOR_RE = /^(#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(rgb|rgba|hsl|hsla|oklch)\([^)]+\)|transparent|currentColor)$/i;
const CSS_LENGTH_RE = /^(-?\d+(\.\d+)?(px|rem|em|%|vh|vw)|0)$/;
const TOKEN_REF_RE = /^\$([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_-]+)*)$/;
const SEMVER_RE = /^\d+\.\d+(\.\d+)?(-[a-z0-9.-]+)?$/i;

function extractFrontmatter(markdown) {
  const clean = String(markdown || '').replace(/^\uFEFF/, '');
  const match = clean.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { present: false, raw: null, body: clean };
  }
  return {
    present: true,
    raw: match[1],
    body: clean.slice(match[0].length),
  };
}

function getByPath(root, dottedPath) {
  const parts = dottedPath.split('.');
  let cur = root;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, part)) {
      return { found: false, value: undefined };
    }
    cur = cur[part];
  }
  return { found: true, value: cur };
}

function resolveTokenRef(root, refString, seen = new Set()) {
  const match = typeof refString === 'string' ? refString.match(TOKEN_REF_RE) : null;
  if (!match) {
    return { ok: true, value: refString };
  }
  const targetPath = match[1];
  if (seen.has(targetPath)) {
    return {
      ok: false,
      code: 'CIRCULAR_TOKEN_REF',
      message: `Circular token reference detected: $${[...seen, targetPath].join(' -> $')}`,
    };
  }
  const lookup = getByPath(root, targetPath);
  if (!lookup.found) {
    return {
      ok: false,
      code: 'BROKEN_TOKEN_REF',
      message: `Unresolved token reference "$${targetPath}"`,
    };
  }
  if (typeof lookup.value === 'string' && TOKEN_REF_RE.test(lookup.value)) {
    const nextSeen = new Set(seen);
    nextSeen.add(targetPath);
    return resolveTokenRef(root, lookup.value, nextSeen);
  }
  return { ok: true, value: lookup.value, resolvedPath: targetPath };
}

function walkRefs(node, currentPath, root, errors) {
  if (typeof node === 'string') {
    if (node.startsWith('$')) {
      if (!TOKEN_REF_RE.test(node)) {
        errors.push({
          code: 'INVALID_TOKEN_REF_SYNTAX',
          path: currentPath,
          message: `Malformed token reference "${node}" at ${currentPath}`,
        });
        return;
      }
      const res = resolveTokenRef(root, node);
      if (!res.ok) {
        errors.push({
          code: res.code,
          path: currentPath,
          message: `${res.message} (referenced at ${currentPath})`,
        });
      }
    }
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, index) => walkRefs(item, `${currentPath}[${index}]`, root, errors));
    return;
  }
  if (node && typeof node === 'object') {
    for (const [key, val] of Object.entries(node)) {
      const nextPath = currentPath ? `${currentPath}.${key}` : key;
      walkRefs(val, nextPath, root, errors);
    }
  }
}

function validateColorValue(val, keyPath, errors) {
  if (typeof val === 'string') {
    if (TOKEN_REF_RE.test(val)) return;
    if (!CSS_COLOR_RE.test(val.trim())) {
      errors.push({
        code: 'INVALID_COLOR_VALUE',
        path: keyPath,
        message: `Invalid CSS color value "${val}" at ${keyPath}`,
      });
    }
    return;
  }
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    if (typeof val.light !== 'string' || typeof val.dark !== 'string') {
      errors.push({
        code: 'INVALID_COLOR_MODE_OBJECT',
        path: keyPath,
        message: `Color token "${keyPath}" object must declare string "light" and "dark" values`,
      });
      return;
    }
    validateColorValue(val.light, `${keyPath}.light`, errors);
    validateColorValue(val.dark, `${keyPath}.dark`, errors);
    return;
  }
  errors.push({
    code: 'INVALID_COLOR_TYPE',
    path: keyPath,
    message: `Color token "${keyPath}" must be a CSS color string, $token reference, or { light, dark } object`,
  });
}

function parsePx(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(-?\d+(?:\.\d+)?)px$/);
  return match ? Number(match[1]) : null;
}

function extractDesignTokens(frontmatter) {
  const densityPx = {};
  if (frontmatter?.spacing?.density && typeof frontmatter.spacing.density === 'object') {
    for (const [name, rawVal] of Object.entries(frontmatter.spacing.density)) {
      const resolved = resolveTokenRef(frontmatter, rawVal);
      const px = parsePx(resolved.ok ? resolved.value : rawVal);
      if (px !== null) densityPx[name] = px;
    }
  }
  const typo = frontmatter?.typography || {};
  const surfaceProfile = typeof typo.surfaceProfile === 'string' ? typo.surfaceProfile : null;
  const minFontSizePx = typeof typo.minFontSizePx === 'number' && Number.isFinite(typo.minFontSizePx)
    ? typo.minFontSizePx
    : null;
  const bodyMinPx = typeof typo.bodyMinPx === 'number' && Number.isFinite(typo.bodyMinPx)
    ? typo.bodyMinPx
    : null;
  return {
    version: frontmatter?.version || null,
    contractId: frontmatter?.contractId || null,
    name: frontmatter?.name || null,
    gridBasePx: frontmatter?.spacing?.gridBasePx ?? 4,
    densityRowHeightsPx: Object.values(densityPx),
    densityMapPx: densityPx,
    tableCellMinPx: typo.tableCellMinPx ?? 13,
    tabularNumbers: typo.tabularNumbers ?? true,
    surfaceProfile,
    minFontSizePx,
    bodyMinPx,
    typographyRoles: typo.roles && typeof typo.roles === 'object' && !Array.isArray(typo.roles)
      ? typo.roles
      : null,
    rounded: frontmatter?.rounded || {},
    colors: frontmatter?.colors || {},
  };
}

function validateDesignContractContent(markdown, sourcePath = '<memory>') {
  const errors = [];
  const warnings = [];
  const fm = extractFrontmatter(markdown);

  if (!fm.present) {
    return {
      valid: false,
      sourcePath,
      errors: [{ code: 'MISSING_FRONTMATTER', path: '$', message: 'DESIGN.md must begin with YAML frontmatter delimited by ---' }],
      warnings,
      frontmatter: null,
      tokens: null,
    };
  }

  let data;
  try {
    data = loadYaml(fm.raw);
  } catch (err) {
    return {
      valid: false,
      sourcePath,
      errors: [{ code: 'MALFORMED_YAML', path: '$', message: `YAML frontmatter parse error: ${err.message}` }],
      warnings,
      frontmatter: null,
      tokens: null,
    };
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {
      valid: false,
      sourcePath,
      errors: [{ code: 'INVALID_FRONTMATTER_ROOT', path: '$', message: 'Frontmatter root must be a YAML mapping/object' }],
      warnings,
      frontmatter: null,
      tokens: null,
    };
  }

  // Required top-level sections
  for (const field of ['version', 'name', 'colors', 'typography', 'rounded', 'spacing', 'components', 'states']) {
    if (data[field] === undefined || data[field] === null) {
      errors.push({ code: 'MISSING_REQUIRED_FIELD', path: field, message: `Missing required frontmatter section "${field}"` });
    }
  }

  if (data.version !== undefined && (typeof data.version !== 'string' || !SEMVER_RE.test(data.version))) {
    errors.push({ code: 'INVALID_VERSION', path: 'version', message: `Field "version" must be a semver-like string (got "${data.version}")` });
  }

  if (data.name !== undefined && (typeof data.name !== 'string' || data.name.trim().length === 0)) {
    errors.push({ code: 'INVALID_NAME', path: 'name', message: 'Field "name" must be a non-empty string' });
  }

  // Colors
  if (data.colors && typeof data.colors === 'object' && !Array.isArray(data.colors)) {
    if (Object.keys(data.colors).length === 0) {
      errors.push({ code: 'EMPTY_COLORS', path: 'colors', message: 'Section "colors" must define at least one token' });
    }
    for (const [key, val] of Object.entries(data.colors)) {
      validateColorValue(val, `colors.${key}`, errors);
    }
  } else if (data.colors !== undefined) {
    errors.push({ code: 'INVALID_COLORS', path: 'colors', message: 'Section "colors" must be an object' });
  }

  // Typography
  if (data.typography && typeof data.typography === 'object') {
    if (!data.typography.families || typeof data.typography.families.sans !== 'string' || typeof data.typography.families.mono !== 'string') {
      errors.push({ code: 'INVALID_TYPOGRAPHY_FAMILIES', path: 'typography.families', message: 'typography.families must declare string "sans" and "mono"' });
    }
    if (!data.typography.scale || typeof data.typography.scale !== 'object' || Object.keys(data.typography.scale).length === 0) {
      errors.push({ code: 'INVALID_TYPOGRAPHY_SCALE', path: 'typography.scale', message: 'typography.scale must define at least one scale entry' });
    } else {
      for (const [k, entry] of Object.entries(data.typography.scale)) {
        if (!entry || typeof entry !== 'object') {
          errors.push({ code: 'INVALID_TYPE_SCALE_ENTRY', path: `typography.scale.${k}`, message: `typography.scale.${k} must be an object` });
          continue;
        }
        if (typeof entry.size !== 'string' || !CSS_LENGTH_RE.test(entry.size.trim())) {
          errors.push({ code: 'INVALID_TYPE_SIZE', path: `typography.scale.${k}.size`, message: `Invalid font size "${entry.size}"` });
        }
        if (typeof entry.weight !== 'number' || entry.weight < 100 || entry.weight > 900) {
          errors.push({ code: 'INVALID_TYPE_WEIGHT', path: `typography.scale.${k}.weight`, message: `Invalid font weight "${entry.weight}" (expected 100..900)` });
        }
      }
    }
    if (data.typography.surfaceProfile !== undefined && !['app-dashboard', 'landing-editorial'].includes(data.typography.surfaceProfile)) {
      errors.push({
        code: 'INVALID_SURFACE_PROFILE',
        path: 'typography.surfaceProfile',
        message: `typography.surfaceProfile must be "app-dashboard" or "landing-editorial" (got "${data.typography.surfaceProfile}")`,
      });
    }
    if (data.typography.minFontSizePx !== undefined && (!Number.isInteger(data.typography.minFontSizePx) || data.typography.minFontSizePx < 10)) {
      errors.push({
        code: 'INVALID_MIN_FONT_SIZE',
        path: 'typography.minFontSizePx',
        message: `typography.minFontSizePx must be an integer >= 10 (got ${JSON.stringify(data.typography.minFontSizePx)})`,
      });
    }
    if (data.typography.bodyMinPx !== undefined && (!Number.isInteger(data.typography.bodyMinPx) || data.typography.bodyMinPx < 12)) {
      errors.push({
        code: 'INVALID_BODY_MIN_SIZE',
        path: 'typography.bodyMinPx',
        message: `typography.bodyMinPx must be an integer >= 12 (got ${JSON.stringify(data.typography.bodyMinPx)})`,
      });
    }
    if (data.typography.roles !== undefined) {
      if (!data.typography.roles || typeof data.typography.roles !== 'object' || Array.isArray(data.typography.roles)) {
        errors.push({
          code: 'INVALID_TYPOGRAPHY_ROLES',
          path: 'typography.roles',
          message: 'typography.roles must be an object mapping role names to non-empty token strings',
        });
      } else {
        for (const [roleName, roleVal] of Object.entries(data.typography.roles)) {
          if (typeof roleVal !== 'string' || !roleVal.trim()) {
            errors.push({
              code: 'INVALID_TYPOGRAPHY_ROLE_VALUE',
              path: `typography.roles.${roleName}`,
              message: `typography.roles.${roleName} must be a non-empty string`,
            });
          }
        }
      }
    }
  }

  // Rounded
  if (data.rounded && typeof data.rounded === 'object' && !Array.isArray(data.rounded)) {
    for (const [k, val] of Object.entries(data.rounded)) {
      if (typeof val !== 'string' || (!TOKEN_REF_RE.test(val) && !CSS_LENGTH_RE.test(val.trim()))) {
        errors.push({ code: 'INVALID_RADIUS_VALUE', path: `rounded.${k}`, message: `Invalid border-radius "${val}" at rounded.${k}` });
      }
    }
  }

  // Spacing
  if (data.spacing && typeof data.spacing === 'object') {
    if (typeof data.spacing.gridBasePx !== 'number' || data.spacing.gridBasePx <= 0) {
      errors.push({ code: 'INVALID_GRID_BASE', path: 'spacing.gridBasePx', message: 'spacing.gridBasePx must be a positive number' });
    }
    if (!data.spacing.scale || typeof data.spacing.scale !== 'object' || Object.keys(data.spacing.scale).length === 0) {
      errors.push({ code: 'INVALID_SPACING_SCALE', path: 'spacing.scale', message: 'spacing.scale must define at least one step' });
    } else {
      for (const [k, val] of Object.entries(data.spacing.scale)) {
        if (typeof val !== 'string' || (!TOKEN_REF_RE.test(val) && !CSS_LENGTH_RE.test(val.trim()))) {
          errors.push({ code: 'INVALID_SPACING_VALUE', path: `spacing.scale.${k}`, message: `Invalid spacing value "${val}" at spacing.scale.${k}` });
        }
      }
    }
    if (data.spacing.density && typeof data.spacing.density === 'object') {
      for (const [k, val] of Object.entries(data.spacing.density)) {
        if (typeof val !== 'string' || (!TOKEN_REF_RE.test(val) && !CSS_LENGTH_RE.test(val.trim()))) {
          errors.push({ code: 'INVALID_DENSITY_VALUE', path: `spacing.density.${k}`, message: `Invalid density height "${val}" at spacing.density.${k}` });
        }
      }
    }
  }

  // States (10 mandatory ECC system states)
  if (data.states && typeof data.states === 'object' && !Array.isArray(data.states)) {
    for (const reqState of MANDATORY_STATES) {
      const entry = data.states[reqState];
      if (!entry || typeof entry !== 'object' || typeof entry.pattern !== 'string' || !entry.pattern.trim()) {
        errors.push({
          code: 'MISSING_MANDATORY_STATE',
          path: `states.${reqState}`,
          message: `Mandatory ECC system state "states.${reqState}" must define a non-empty "pattern"`,
        });
      }
    }
  } else if (data.states !== undefined) {
    errors.push({ code: 'INVALID_STATES', path: 'states', message: 'Section "states" must be an object' });
  }

  // Optional dataViz namespace separation check
  if (data.dataViz !== undefined) {
    if (!data.dataViz || typeof data.dataViz !== 'object') {
      errors.push({ code: 'INVALID_DATAVIZ', path: 'dataViz', message: 'dataViz must be an object' });
    } else {
      const cat = data.dataViz.categorical || {};
      const sev = data.dataViz.severity || {};
      const str = data.dataViz.structural || {};
      for (const reqKey of ['grid', 'axis', 'axisLabel', 'track']) {
        if (typeof str[reqKey] !== 'string' || !str[reqKey].trim()) {
          errors.push({
            code: 'MISSING_DATAVIZ_STRUCTURAL',
            path: `dataViz.structural.${reqKey}`,
            message: `dataViz.structural must declare neutral token "${reqKey}"`,
          });
        }
      }
      const catKeys = new Set(Object.keys(cat));
      for (const sevKey of Object.keys(sev)) {
        if (catKeys.has(sevKey)) {
          errors.push({
            code: 'DATAVIZ_NAMESPACE_COLLISION',
            path: `dataViz.severity.${sevKey}`,
            message: `dataViz key "${sevKey}" collides between categorical and severity namespaces`,
          });
        }
      }
    }
  }

  // Optional pageContract component binding check
  if (data.pageContract?.sections && Array.isArray(data.pageContract.sections)) {
    const declaredComponents = new Set(Object.keys(data.components || {}));
    data.pageContract.sections.forEach((sec, idx) => {
      if (!sec || typeof sec.id !== 'string' || !sec.id.trim()) {
        errors.push({ code: 'INVALID_PAGE_SECTION', path: `pageContract.sections[${idx}]`, message: 'Page section must declare non-empty id' });
        return;
      }
      if (Array.isArray(sec.components)) {
        for (const comp of sec.components) {
          if (!declaredComponents.has(comp)) {
            errors.push({
              code: 'UNDECLARED_SECTION_COMPONENT',
              path: `pageContract.sections[${idx}].components`,
              message: `Section "${sec.id}" references undeclared component "${comp}"`,
            });
          }
        }
      }
    });
  }

  // Recursive $token reference integrity check across entire frontmatter
  walkRefs(data, '', data, errors);

  // Prose section presence check (advisory warnings)
  const headings = [...fm.body.matchAll(/^##\s+(.+)$/gm)].map(m => m[1].trim().toLowerCase());
  for (const expectedHeading of ['overview', 'states matrix']) {
    if (!headings.some(h => h.includes(expectedHeading))) {
      warnings.push({
        code: 'MISSING_RECOMMENDED_HEADING',
        path: 'body',
        message: `Recommended prose heading matching "${expectedHeading}" not found`,
      });
    }
  }

  return {
    valid: errors.length === 0,
    sourcePath,
    errors,
    warnings,
    frontmatter: data,
    tokens: errors.length === 0 ? extractDesignTokens(data) : null,
  };
}

function validateDesignContract(filePath) {
  const absPath = path.resolve(filePath);
  if (!fs.existsSync(absPath)) {
    return {
      valid: false,
      sourcePath: absPath,
      errors: [{ code: 'FILE_NOT_FOUND', path: '$', message: `Design contract file not found: ${absPath}` }],
      warnings: [],
      frontmatter: null,
      tokens: null,
    };
  }
  const markdown = fs.readFileSync(absPath, 'utf8');
  return validateDesignContractContent(markdown, absPath);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const fileArg = args.find(a => !a.startsWith('--'));
  if (!fileArg) {
    console.error('Usage: node validate-design-contract.js <path-to-DESIGN.md> [--json]');
    process.exit(2);
  }
  const res = validateDesignContract(fileArg);
  if (asJson) {
    console.log(JSON.stringify({
      valid: res.valid,
      sourcePath: res.sourcePath,
      errors: res.errors,
      warnings: res.warnings,
      tokens: res.tokens,
    }, null, 2));
  } else {
    console.log(`${res.valid ? 'VALID' : 'INVALID'}: ${res.sourcePath} (${res.errors.length} errors, ${res.warnings.length} warnings)`);
    for (const e of res.errors) console.log(`  [ERROR] ${e.code} (${e.path}): ${e.message}`);
    for (const w of res.warnings) console.log(`  [WARN]  ${w.code} (${w.path}): ${w.message}`);
  }
  process.exit(res.valid ? 0 : 1);
}

module.exports = {
  MANDATORY_STATES,
  extractFrontmatter,
  resolveTokenRef,
  extractDesignTokens,
  validateDesignContractContent,
  validateDesignContract,
};
