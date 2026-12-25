'use strict';

const fs = require('node:fs');
const path = require('node:path');

const REUSE_HIERARCHY = Object.freeze([
  'reuse-as-is',
  'extend-variant',
  'compose',
  'create-new-with-justification',
]);

const KNOWN_STATES = ['loading', 'empty', 'error', 'disabled', 'selected', 'hover', 'focus', 'active', 'sorted', 'offline'];

function walkComponentFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkComponentFiles(full, out);
    else if (/\.(jsx|tsx|js|ts|html|vue)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

function jaccard(setA, setB) {
  const a = new Set(setA || []);
  const b = new Set(setB || []);
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

function parseComponentFile(absFile, projectRoot) {
  const rel = path.relative(projectRoot, absFile);
  const src = fs.readFileSync(absFile, 'utf8');
  const ext = path.extname(absFile).toLowerCase();

  // Imports (ESM + CJS)
  const imports = [];
  for (const m of src.matchAll(/import\s+(?:[\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g)) {
    imports.push(m[1]);
  }
  for (const m of src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    imports.push(m[1]);
  }

  // Component name & props
  let name = path.basename(absFile, ext);
  let props = [];
  let isComponent = false;

  const fnComp = src.match(/(?:export\s+(?:default\s+)?)?function\s+([A-Z][A-Za-z0-9_]*)\s*\(\s*\{([^}]*)\}/);
  const arrowComp = src.match(/(?:export\s+)?const\s+([A-Z][A-Za-z0-9_]*)\s*=\s*\(\s*\{([^}]*)\}\s*\)\s*=>/);
  const plainFnComp = src.match(/(?:export\s+(?:default\s+)?)?function\s+([A-Z][A-Za-z0-9_]*)\s*\(/);

  if (fnComp) {
    isComponent = true;
    name = fnComp[1];
    props = fnComp[2].split(',').map(p => p.split('=')[0].split(':')[0].trim()).filter(Boolean);
  } else if (arrowComp) {
    isComponent = true;
    name = arrowComp[1];
    props = arrowComp[2].split(',').map(p => p.split('=')[0].split(':')[0].trim()).filter(Boolean);
  } else if (plainFnComp && /<[a-zA-Z]/.test(src)) {
    isComponent = true;
    name = plainFnComp[1];
  } else if (ext === '.html' && /data-component\s*=\s*["']([^"']+)["']/.test(src)) {
    isComponent = true;
    name = src.match(/data-component\s*=\s*["']([^"']+)["']/)[1];
  }

  if (!isComponent) return null;

  // Variants: variant === 'x', data-variant="x", variant = 'x'
  const variants = new Set();
  for (const m of src.matchAll(/variant\s*(?:===|==|=)\s*['"]([a-zA-Z0-9_-]+)['"]/g)) variants.add(m[1]);
  for (const m of src.matchAll(/data-variant\s*=\s*['"]([a-zA-Z0-9_-]+)['"]/g)) variants.add(m[1]);
  for (const m of src.matchAll(/density\s*(?:===|==|=)\s*['"]([a-zA-Z0-9_-]+)['"]/g)) variants.add(`density:${m[1]}`);

  // States referenced
  const states = new Set();
  for (const st of KNOWN_STATES) {
    if (new RegExp(`\\b(is${st[0].toUpperCase()}${st.slice(1)}|${st}|:${st})\\b`, 'i').test(src)) {
      states.add(st);
    }
  }

  // CSS classes used in className / class
  const cssClasses = new Set();
  for (const m of src.matchAll(/(?:className|class)\s*=\s*["']([^"']+)["']/g)) {
    for (const cls of m[1].split(/\s+/).filter(Boolean)) cssClasses.add(cls);
  }

  // Structural HTML/JSX tag skeleton (ordered unique tag transitions + tag set)
  const structuralTags = [];
  for (const m of src.matchAll(/<([a-z][a-z0-9-]*)\b/g)) {
    structuralTags.push(m[1].toLowerCase());
  }

  return {
    name,
    path: rel,
    props: [...new Set(props)].sort(),
    variants: [...variants].sort(),
    states: [...states].sort(),
    cssClasses: [...cssClasses].sort(),
    imports: [...new Set(imports)].sort(),
    structuralTags,
    usedBy: [],
    screenshot: null,
  };
}

function detectDuplicates(components, thresholds = {}) {
  const {
    structureMin = 0.8,
    propsMin = 0.75,
    cssMin = 0.75,
    importsMin = 0.8,
  } = thresholds;

  const warnings = [];
  for (let i = 0; i < components.length; i++) {
    for (let j = i + 1; j < components.length; j++) {
      const a = components[i];
      const b = components[j];

      const structScore = jaccard(a.structuralTags, b.structuralTags);
      const propsScore = (a.props.length >= 2 && b.props.length >= 2) ? jaccard(a.props, b.props) : 0;
      const cssScore = (a.cssClasses.length >= 2 && b.cssClasses.length >= 2) ? jaccard(a.cssClasses, b.cssClasses) : 0;
      const impScore = (a.imports.length >= 1 && b.imports.length >= 1) ? jaccard(a.imports, b.imports) : 0;

      const matchedSignals = [];
      if (structScore >= structureMin && a.structuralTags.length >= 3) {
        matchedSignals.push({ signal: 'structure', similarity: Number(structScore.toFixed(2)) });
      }
      if (propsScore >= propsMin) {
        matchedSignals.push({ signal: 'props', similarity: Number(propsScore.toFixed(2)) });
      }
      if (cssScore >= cssMin) {
        matchedSignals.push({ signal: 'css', similarity: Number(cssScore.toFixed(2)) });
      }
      if (impScore >= importsMin) {
        matchedSignals.push({ signal: 'imports', similarity: Number(impScore.toFixed(2)) });
      }

      if (matchedSignals.length >= 2 || (structScore >= 0.92 && a.structuralTags.length >= 4)) {
        const avgScore = Number(
          (matchedSignals.reduce((s, x) => s + x.similarity, 0) / Math.max(matchedSignals.length, 1)).toFixed(2)
        );
        warnings.push({
          severity: 'warn',
          pair: [a.name, b.name],
          paths: [a.path, b.path],
          score: avgScore,
          signals: matchedSignals,
          recommendation: avgScore >= 0.9 ? 'reuse-as-is' : 'extend-variant',
          message: `Potential duplicate component "${b.name}" (${b.path}) overlaps with "${a.name}" (${a.path}) on ${matchedSignals.map(s => `${s.signal}=${s.similarity}`).join(', ')}. Follow reuse hierarchy before keeping a second component.`,
        });
      }
    }
  }
  return warnings;
}

function generateComponentRegistry(options) {
  const {
    projectRoot,
    sourceDir = 'src',
    outputPath = null,
    write = true,
  } = options;

  const absProject = path.resolve(projectRoot);
  const absSource = path.resolve(absProject, sourceDir);
  const allFiles = walkComponentFiles(absSource);

  const components = [];
  for (const f of allFiles) {
    const parsed = parseComponentFile(f, absProject);
    if (parsed) components.push(parsed);
  }
  components.sort((a, b) => a.name.localeCompare(b.name));

  // Resolve reverse usedBy references across all source files
  const fileContents = allFiles.map(f => ({
    rel: path.relative(absProject, f),
    src: fs.readFileSync(f, 'utf8'),
  }));
  for (const comp of components) {
    const usedBy = new Set();
    const tagRe = new RegExp(`<${comp.name}\\b`);
    const impRe = new RegExp(`\\b${comp.name}\\b`);
    for (const fc of fileContents) {
      if (fc.rel === comp.path) continue;
      if (tagRe.test(fc.src) || (fc.src.includes('import') && impRe.test(fc.src))) {
        usedBy.add(fc.rel);
      }
    }
    comp.usedBy = [...usedBy].sort();
  }

  const duplicates = detectDuplicates(components);

  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    sourceDir: path.relative(absProject, absSource) || '.',
    reuseHierarchy: [...REUSE_HIERARCHY],
    componentCount: components.length,
    duplicateWarningCount: duplicates.length,
    components: components.map(c => ({
      name: c.name,
      path: c.path,
      props: c.props,
      variants: c.variants,
      states: c.states,
      cssClasses: c.cssClasses,
      imports: c.imports,
      usedBy: c.usedBy,
      screenshot: c.screenshot,
    })),
    duplicates,
  };

  let writtenPath = null;
  if (write) {
    writtenPath = outputPath
      ? path.resolve(absProject, outputPath)
      : path.join(absProject, 'docs', 'design', 'component-registry.json');
    fs.mkdirSync(path.dirname(writtenPath), { recursive: true });
    fs.writeFileSync(writtenPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  }

  return {
    ok: true,
    outputPath: writtenPath,
    manifest,
  };
}

module.exports = {
  REUSE_HIERARCHY,
  jaccard,
  detectDuplicates,
  generateComponentRegistry,
};
