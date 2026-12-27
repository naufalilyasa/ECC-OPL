'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { validateDesignContract } = require('./validate-design-contract');
const { validateRulesFile } = require('./validate-rules');
const { KNOWN_CHECKS } = require('./checks');
const { loadBuildState, saveBuildState, sha256File, sha256String } = require('./build-state');

const REPO_ROOT = path.resolve(__dirname, '../..');
const DEFAULT_SKILLS_ROOT = [
  path.join(REPO_ROOT, 'resources', 'design-patterns'),
  path.join(REPO_ROOT, 'design-patterns'),
  path.join(REPO_ROOT, 'skills'),
].find(p => fs.existsSync(p)) || path.join(REPO_ROOT, 'resources', 'design-patterns');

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
      scope: validation.data.scope || 'component',
      component: validation.data.appliesTo.component,
      selectors: validation.data.appliesTo.selectors,
      keywords: Array.isArray(validation.data.appliesTo.keywords) ? validation.data.appliesTo.keywords : [],
      excludePatterns: Array.isArray(validation.data.appliesTo.excludePatterns) ? validation.data.appliesTo.excludePatterns : [],
      notFor: validation.data.appliesTo.notFor || null,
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
  'item', 'list', 'view', 'panel', 'group', 'wrapper', 'container', 'content',
  'primitive', 'trigger', 'portal', 'overlay', 'header', 'footer', 'title',
  'description', 'close', 'action', 'label', 'root', 'inner', 'base', 'main',
]);

function lemmatizeWord(word) {
  const w = String(word || '').toLowerCase();
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y';
  if (w.endsWith('ches') || w.endsWith('shes') || w.endsWith('xes') || w.endsWith('zes')) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) return w.slice(0, -1);
  return w;
}

function splitWords(name) {
  return String(name || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function normalizeCompact(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function matchesExcludePattern(componentName, pattern) {
  const p = String(pattern || '').trim();
  if (!p) return false;
  if (p === '*') return true;
  const nameLower = String(componentName || '').toLowerCase();
  const patLower = p.toLowerCase();
  if (patLower.startsWith('*') && patLower.endsWith('*') && patLower.length > 2) {
    return nameLower.includes(patLower.slice(1, -1));
  }
  if (patLower.startsWith('*')) {
    return nameLower.endsWith(patLower.slice(1));
  }
  if (patLower.endsWith('*')) {
    return nameLower.startsWith(patLower.slice(0, -1));
  }
  return nameLower === patLower;
}

function isLeafIconComponent(componentName, signal) {
  if (!String(signal || '').startsWith('jsx:')) return false;
  return /^[A-Z][A-Za-z0-9_]*Icon$/.test(componentName) && componentName !== 'Icon' && componentName !== 'AppIcon';
}

function isReactContextOrProvider(componentName, signal) {
  if (!String(signal || '').startsWith('jsx:')) return false;
  return /Context$/.test(componentName) || (/Provider$/.test(componentName) && !/TooltipProvider/i.test(componentName));
}

function matchComponentToSkills(item, skills, options = {}) {
  const { minConfidence = 0.7 } = options;
  const compName = String(item.component || '');
  const nameLower = compName.toLowerCase();
  const compactName = normalizeCompact(compName);
  const rawWords = splitWords(compName);
  const compWords = new Set(rawWords);
  const compLemmas = new Set(rawWords.map(lemmatizeWord));
  const signal = String(item.signal || '');
  const markupTag = signal.startsWith('markup:') ? signal.slice('markup:'.length).toLowerCase() : null;
  const leafIcon = isLeafIconComponent(compName, signal);
  const reactCtx = isReactContextOrProvider(compName, signal);
  const hits = [];

  for (const sk of skills) {
    // 1. Explicit declaration in DESIGN.md always wins with confidence 1.0
    if (Array.isArray(item.declaredSkills) && item.declaredSkills.includes(sk.skill)) {
      hits.push({
        skill: sk,
        confidence: 1.0,
        reason: `declared in DESIGN.md pageContract (${sk.skill})`,
      });
      continue;
    }

    // 2. Scope discipline: global-foundation & style-preset never auto-match individual components
    if (sk.scope === 'global-foundation' || sk.scope === 'style-preset') {
      continue;
    }

    // 3. Exclude patterns (including opt-in '*' wildcard)
    if (Array.isArray(sk.excludePatterns) && sk.excludePatterns.some(pat => matchesExcludePattern(compName, pat))) {
      continue;
    }

    // 4. Structural anti-noise guards for leaf icons and React Context/Provider wrappers
    if (leafIcon && sk.skill !== 'icon-set-selection') continue;
    if (reactCtx && !sk.keywords.some(k => normalizeCompact(k) === compactName)) continue;

    let bestConfidence = 0;
    const reasons = [];

    if (markupTag) {
      if (sk.selectors.some(sel => sel.toLowerCase() === markupTag)) {
        bestConfidence = Math.max(bestConfidence, 0.9);
        reasons.push(`exact markup selector match (${markupTag})`);
      }
    } else {
      const compactComp = normalizeCompact(sk.component);
      if (compactName === compactComp || compactName === normalizeCompact(sk.skill)) {
        bestConfidence = Math.max(bestConfidence, 0.95);
        reasons.push(`exact component match "${sk.component}"`);
      }

      const keywords = Array.isArray(sk.keywords) && sk.keywords.length > 0
        ? sk.keywords
        : splitWords(sk.component).filter(w => w.length >= 4 && !GENERIC_STOPWORDS.has(w));

      for (const kw of keywords) {
        const kwCompact = normalizeCompact(kw);
        const kwWords = splitWords(kw);
        const kwLemma = lemmatizeWord(kw);
        if (!kwCompact) continue;

        if (compactName === kwCompact) {
          bestConfidence = Math.max(bestConfidence, 0.95);
          reasons.push(`exact keyword match "${kw}"`);
        } else if (kwCompact.length >= 6 && compactName.includes(kwCompact)) {
          // Compound high-specificity keyword (e.g. "alertdialog", "sharedialog", "datepicker", "kpicard", "datatable")
          bestConfidence = Math.max(bestConfidence, 0.92);
          reasons.push(`compound keyword "${kw}" matches "${compName}"`);
        } else if (kwWords.length === 1 && (compWords.has(kw.toLowerCase()) || compLemmas.has(kwLemma))) {
          if (!GENERIC_STOPWORDS.has(kwLemma)) {
            bestConfidence = Math.max(bestConfidence, 0.78);
            reasons.push(`token "${kw}" matches "${compName}"`);
          }
        }
      }
    }

    if (bestConfidence >= minConfidence && reasons.length > 0) {
      hits.push({
        skill: sk,
        confidence: Number(bestConfidence.toFixed(2)),
        reason: reasons[0],
      });
    }
  }

  return hits.sort((a, b) => b.confidence - a.confidence || a.skill.skill.localeCompare(b.skill.skill));
}

function mapComponentsToPatterns(options) {
  const {
    projectRoot,
    designPath = null,
    scanPaths = [],
    skillsRoot = DEFAULT_SKILLS_ROOT,
    persist = true,
    minConfidence = 0.7,
  } = options;

  const absProject = path.resolve(projectRoot);
  const discoveredSkills = discoverPatternSkills(skillsRoot);
  const inventory = [];
  let hasValidDesignContract = false;
  const topLevelDeclaredSkills = new Set();

  const resolvedDesign = designPath ? path.resolve(designPath) : path.join(absProject, 'DESIGN.md');
  if (fs.existsSync(resolvedDesign)) {
    const dv = validateDesignContract(resolvedDesign);
    if (dv.valid) {
      hasValidDesignContract = true;
      if (Array.isArray(dv.frontmatter?.patternSkills)) {
        for (const s of dv.frontmatter.patternSkills) topLevelDeclaredSkills.add(String(s));
      }
      if (Array.isArray(dv.frontmatter?.pageContract?.sections)) {
        for (const sec of dv.frontmatter.pageContract.sections) {
          for (const comp of sec.components || []) {
            inventory.push({
              sectionId: sec.id,
              component: comp,
              source: path.relative(absProject, resolvedDesign),
              signal: `contract:section:${sec.id}`,
              declaredSkills: [...new Set([...(sec.patternSkills || []), ...topLevelDeclaredSkills])],
            });
          }
        }
      }
    }
  }

  for (const item of inventoryComponentsFromFiles(absProject, scanPaths)) {
    inventory.push(item);
  }

  const matched = [];
  const unmatched = [];
  const selectedSkillStats = new Map();

  for (const item of inventory) {
    const hits = matchComponentToSkills(item, discoveredSkills, { minConfidence });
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
          scope: h.skill.scope,
          confidence: h.confidence,
          rulesPath: h.skill.rulesPath,
          rulesSha256: h.skill.rulesSha256,
          reason: h.reason,
        });
        const prev = selectedSkillStats.get(h.skill.skill) || { skill: h.skill, maxConfidence: 0, hitCount: 0 };
        prev.maxConfidence = Math.max(prev.maxConfidence, h.confidence);
        prev.hitCount += 1;
        selectedSkillStats.set(h.skill.skill, prev);
      }
    }
  }

  // Include explicitly declared top-level DESIGN.md patternSkills even if no JSX tag matched
  for (const decl of topLevelDeclaredSkills) {
    const sk = discoveredSkills.find(s => s.skill === decl);
    if (sk && !selectedSkillStats.has(sk.skill)) {
      selectedSkillStats.set(sk.skill, { skill: sk, maxConfidence: 1.0, hitCount: 1 });
    }
  }

  const selectedRuleSets = [...selectedSkillStats.values()]
    .sort((a, b) => b.maxConfidence - a.maxConfidence || b.hitCount - a.hitCount || a.skill.skill.localeCompare(b.skill.skill))
    .map(entry => ({
      skill: entry.skill.skill,
      version: entry.skill.version,
      scope: entry.skill.scope,
      confidence: entry.maxConfidence,
      hitCount: entry.hitCount,
      rulesPath: entry.skill.rulesPath,
      rulesSha256: entry.skill.rulesSha256,
      deterministicCount: entry.skill.ruleCounts?.deterministic || 0,
    }));

  // Global foundation skills are tracked separately when a valid DESIGN.md contract is active
  const foundationRuleSets = hasValidDesignContract
    ? discoveredSkills
        .filter(s => s.scope === 'global-foundation')
        .map(s => ({
          skill: s.skill,
          version: s.version,
          scope: s.scope,
          rulesPath: s.rulesPath,
          rulesSha256: s.rulesSha256,
          deterministicCount: s.ruleCounts?.deterministic || 0,
        }))
    : [];

  const ruleSetHash = sha256String(
    [...selectedRuleSets]
      .sort((a, b) => a.skill.localeCompare(b.skill))
      .map(r => `${r.skill}@${r.version}:${r.rulesSha256}`)
      .join('\n')
  );

  const result = {
    projectRoot: absProject,
    discoveredPatternSkills: discoveredSkills.map(s => ({
      skill: s.skill,
      version: s.version,
      scope: s.scope,
      rulesSha256: s.rulesSha256,
    })),
    selectedRuleSets,
    foundationRuleSets,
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
        foundationRuleSets,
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
  lines.push(`Selected:     ${mapping.selectedRuleSets.map(r => `${r.skill}@${r.version} (conf=${r.confidence}, hits=${r.hitCount})`).join(', ') || 'none'}`);
  if (Array.isArray(mapping.foundationRuleSets) && mapping.foundationRuleSets.length > 0) {
    lines.push(`Foundation:   ${mapping.foundationRuleSets.map(r => r.skill).join(', ')}`);
  }
  lines.push('');
  lines.push(`Matched (${mapping.matched.length}):`);
  for (const m of mapping.matched) {
    lines.push(`  - [${m.sectionId || 'page'}] ${m.component} (${m.source}) -> ${m.skill} [conf=${m.confidence}] | reason: ${m.reason}`);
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
  lemmatizeWord,
  matchesExcludePattern,
};
