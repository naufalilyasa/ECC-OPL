'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { validateDesignContract } = require('./validate-design-contract');
const { validateRulesFile } = require('./validate-rules');
const { KNOWN_CHECKS } = require('./checks/data-table-checks');
const { loadBuildState, saveBuildState, sha256File, sha256String } = require('./build-state');

const REPO_ROOT = path.resolve(__dirname, '../..');
const DEFAULT_SKILLS_ROOT = path.join(REPO_ROOT, 'skills');

function discoverPatternSkills(skillsRoot = DEFAULT_SKILLS_ROOT) {
  const absSkills = path.resolve(skillsRoot);
  if (!fs.existsSync(absSkills)) return [];
  const discovered = [];
  for (const entry of fs.readdirSync(absSkills, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const rulesPath = path.join(absSkills, entry.name, 'rules.json');
    if (!fs.existsSync(rulesPath)) continue;
    const validation = validateRulesFile(rulesPath, { knownChecks: KNOWN_CHECKS });
    if (!validation.valid) continue;
    discovered.push({
      skill: validation.data.skill,
      version: validation.data.version,
      component: validation.data.appliesTo.component,
      selectors: validation.data.appliesTo.selectors,
      rulesPath,
      rulesSha256: sha256File(rulesPath),
      ruleCounts: validation.summary,
    });
  }
  return discovered.sort((a, b) => a.skill.localeCompare(b.skill));
}

function walkSourceFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSourceFiles(full, out);
    else if (/\.(html|jsx|tsx|vue|svelte)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

function inventoryComponentsFromFiles(projectRoot, scanPaths = []) {
  const absProject = path.resolve(projectRoot);
  const files = scanPaths.length
    ? scanPaths.flatMap(p => {
        const abs = path.resolve(absProject, p);
        if (!fs.existsSync(abs)) return [];
        return fs.statSync(abs).isDirectory() ? walkSourceFiles(abs) : [abs];
      })
    : walkSourceFiles(absProject);

  const items = [];
  const seen = new Set();

  for (const file of files) {
    const rel = path.relative(absProject, file);
    const content = fs.readFileSync(file, 'utf8');

    // Semantic HTML elements with structural UI role
    const semanticPatterns = [
      { re: /<table\b/i, component: 'table', tag: 'table' },
      { re: /role\s*=\s*["'](table|grid)["']/i, component: 'aria-grid', tag: '[role="grid"]' },
      { re: /<form\b/i, component: 'form', tag: 'form' },
      { re: /<dialog\b/i, component: 'dialog', tag: 'dialog' },
      { re: /<nav\b/i, component: 'navigation', tag: 'nav' },
    ];
    for (const sp of semanticPatterns) {
      if (sp.re.test(content)) {
        const key = `${rel}::${sp.component}`;
        if (!seen.has(key)) {
          seen.add(key);
          items.push({ component: sp.component, source: rel, signal: `markup:${sp.tag}`, sectionId: null });
        }
      }
    }

    // Named PascalCase JSX components (<InvoiceTable ...>, <KpiSummaryCard ...>)
    for (const m of content.matchAll(/<([A-Z][A-Za-z0-9_]+)\b/g)) {
      const compName = m[1];
      const key = `${rel}::${compName}`;
      if (!seen.has(key)) {
        seen.add(key);
        items.push({ component: compName, source: rel, signal: `jsx:<${compName}>`, sectionId: null });
      }
    }
  }
  return items;
}

const GENERIC_STOPWORDS = new Set([
  'data', 'system', 'design', 'rules', 'states', 'state', 'ux', 'ui', 'page',
  'pattern', 'patterns', 'component', 'components', 'from', 'that', 'with',
  'only', 'without', 'seven', 'five', 'four', 'three', 'two', 'one', 'six',
  'scale', 'ratio', 'timing', 'anatomy', 'preset', 'presets', 'mode', 'first',
  'real', 'same', 'very', 'different', 'behind', 'the', 'and', 'for', 'into',
]);

function splitWords(name) {
  return String(name || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function matchComponentToSkills(item, skills) {
  const nameLower = String(item.component || '').toLowerCase();
  const compWords = new Set(splitWords(item.component));
  const signal = String(item.signal || '');
  const markupTag = signal.startsWith('markup:') ? signal.slice('markup:'.length).toLowerCase() : null;
  const hits = [];

  for (const sk of skills) {
    const reasons = [];
    if (Array.isArray(item.declaredSkills) && item.declaredSkills.includes(sk.skill)) {
      reasons.push(`declared in DESIGN.md pageContract (${sk.skill})`);
    }
    // Exact tag/selector match only for real markup:<tag> signals (never substring match on "p" or "section")
    if (markupTag && sk.selectors.some(sel => sel.toLowerCase() === markupTag)) {
      reasons.push(`exact markup selector match (${markupTag})`);
    } else if (!markupTag) {
      const skillWords = splitWords(sk.component).filter(w => w.length >= 4 && !GENERIC_STOPWORDS.has(w));
      const matchedWord = skillWords.find(kw => compWords.has(kw));
      if (matchedWord) {
        reasons.push(`component word "${matchedWord}" matches "${sk.component}"`);
      } else if (compWords.has('grid') && sk.selectors.some(s => s.includes('grid'))) {
        reasons.push(`grid component matches "${sk.component}"`);
      } else if (nameLower === sk.component.toLowerCase()) {
        reasons.push(`exact component match "${sk.component}"`);
      }
    }

    if (reasons.length > 0) {
      hits.push({ skill: sk, reason: reasons.join('; ') });
    }
  }
  return hits;
}

function mapComponentsToPatterns(options) {
  const {
    projectRoot,
    designPath = null,
    scanPaths = [],
    skillsRoot = DEFAULT_SKILLS_ROOT,
    persist = true,
  } = options;

  const absProject = path.resolve(projectRoot);
  const discoveredSkills = discoverPatternSkills(skillsRoot);
  const inventory = [];

  // 1. Collect from DESIGN.md pageContract sections if present
  const resolvedDesign = designPath ? path.resolve(designPath) : path.join(absProject, 'DESIGN.md');
  if (fs.existsSync(resolvedDesign)) {
    const dv = validateDesignContract(resolvedDesign);
    if (dv.valid && Array.isArray(dv.frontmatter?.pageContract?.sections)) {
      for (const sec of dv.frontmatter.pageContract.sections) {
        for (const comp of sec.components || []) {
          inventory.push({
            sectionId: sec.id,
            component: comp,
            source: path.relative(absProject, resolvedDesign),
            signal: `contract:section:${sec.id}`,
            declaredSkills: sec.patternSkills || [],
          });
        }
      }
    }
  }

  // 2. Collect from codebase HTML/JSX files
  for (const item of inventoryComponentsFromFiles(absProject, scanPaths)) {
    inventory.push(item);
  }

  const matched = [];
  const unmatched = [];
  const selectedSkillMap = new Map();

  for (const item of inventory) {
    const hits = matchComponentToSkills(item, discoveredSkills);
    if (hits.length === 0) {
      unmatched.push({
        sectionId: item.sectionId,
        component: item.component,
        source: item.source,
        signal: item.signal,
        reason: 'no installed pattern skill with rules.json matches this component',
      });
    } else {
      for (const h of hits) {
        matched.push({
          sectionId: item.sectionId,
          component: item.component,
          source: item.source,
          signal: item.signal,
          skill: h.skill.skill,
          rulesPath: h.skill.rulesPath,
          rulesSha256: h.skill.rulesSha256,
          reason: h.reason,
        });
        selectedSkillMap.set(h.skill.skill, h.skill);
      }
    }
  }

  const selectedRuleSets = [...selectedSkillMap.values()]
    .sort((a, b) => a.skill.localeCompare(b.skill))
    .map(s => ({
      skill: s.skill,
      version: s.version,
      rulesPath: s.rulesPath,
      rulesSha256: s.rulesSha256,
    }));

  const ruleSetHash = sha256String(
    selectedRuleSets.map(r => `${r.skill}@${r.version}:${r.rulesSha256}`).join('\n')
  );

  const result = {
    projectRoot: absProject,
    discoveredPatternSkills: discoveredSkills.map(s => ({
      skill: s.skill,
      version: s.version,
      rulesSha256: s.rulesSha256,
    })),
    selectedRuleSets,
    ruleSetHash,
    matched,
    unmatched,
    mappedAt: new Date().toISOString(),
  };

  if (persist) {
    const state = loadBuildState(absProject);
    const sections = { ...state.sections };
    for (const m of matched) {
      if (!m.sectionId) continue;
      const cur = sections[m.sectionId] || { id: m.sectionId, status: 'UNVERIFIED' };
      const existingSkills = new Set(cur.patternSkills || []);
      existingSkills.add(m.skill);
      sections[m.sectionId] = {
        ...cur,
        patternSkills: [...existingSkills],
        ruleSetHash,
      };
    }
    const saved = saveBuildState(absProject, {
      ...state,
      patternMapping: {
        ruleSetHash,
        selectedRuleSets,
        matchedCount: matched.length,
        unmatchedCount: unmatched.length,
        mappedAt: result.mappedAt,
      },
      sections,
    });
    result.buildStatePath = saved.filePath;
  }

  return result;
}

function formatMappingReport(mapping) {
  const lines = [];
  lines.push('COMPONENT -> PATTERN SKILL MAPPING REPORT');
  lines.push(`Project:      ${mapping.projectRoot}`);
  lines.push(`RuleSet Hash: ${mapping.ruleSetHash}`);
  lines.push(`Selected:     ${mapping.selectedRuleSets.map(r => `${r.skill}@${r.version}`).join(', ') || 'none'}`);
  lines.push('');
  lines.push(`Matched (${mapping.matched.length}):`);
  for (const m of mapping.matched) {
    lines.push(`  - [${m.sectionId || 'page'}] ${m.component} (${m.source}) -> ${m.skill} | reason: ${m.reason}`);
  }
  lines.push('');
  lines.push(`Unmatched — No Pattern Skill Yet (${mapping.unmatched.length}):`);
  for (const u of mapping.unmatched) {
    lines.push(`  - [${u.sectionId || 'page'}] ${u.component} (${u.source}) | ${u.reason}`);
  }
  return lines.join('\n');
}

module.exports = {
  DEFAULT_SKILLS_ROOT,
  discoverPatternSkills,
  mapComponentsToPatterns,
  formatMappingReport,
};
