'use strict';

const fs = require('node:fs');
const path = require('node:path');

const UI_EXTENSIONS = new Set([
  '.tsx',
  '.jsx',
  '.ts',
  '.js',
  '.vue',
  '.svelte',
  '.php',
  '.html',
  '.css',
  '.scss',
]);

const EXCLUDED_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  'out',
  'vendor',
  'storage',
  'coverage',
  '__tests__',
  'tests',
]);

const EXCLUDED_DIR_PATHS = ['public/build'];

const STYLESHEET_TOKEN_FILES = new Set(['globals.css', 'app.css', 'index.css']);

const TEST_OR_STORY_RE = /\.(test|spec|stories)\.[^.]+$/i;
const FULLY_EXEMPT_TOKEN_FILE_RE = /(?:token.*\.(?:css|scss|ts|js)|tailwind\.config\.[^.]+|theme\.[^.]+)$/i;

const TOKEN_BLOCK_HEADER_RE = /(?:^|[\s,}])(?::root|\.dark|\[data-theme[^\]]*\]|@theme\b)[^{;]*\{$/;

const TAILWIND_ARBITRARY_FONT_SIZE_RE = /\btext-\[\s*\d+(?:\.\d+)?(?:px|rem|em)\s*\]/g;
const CSS_HARDCODED_FONT_SIZE_RE = /\bfont-size\s*:\s*\d+(?:\.\d+)?(?:px|rem|em)\b/gi;
const REACT_INLINE_FONT_SIZE_RE = /\bfontSize\s*:\s*(['"]?)\d+(?:\.\d+)?(?:px|rem|em)?\1(?=\s*[,}\]])/g;

const TAILWIND_ARBITRARY_HEX_RE = /\b(?:bg|text|border|ring|fill|stroke|from|via|to)-\[#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\]/g;
const CSS_OR_INLINE_HEX_PROP_RE = /\b(?:color|background|background-color|backgroundColor|border-color|borderColor|fill|stroke)\s*:\s*(['"]?)(?:[^;\n}'"]*?)#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;

function toPosix(p) {
  return String(p || '').split(path.sep).join('/');
}

function isExcludedPath(relPosix) {
  const parts = relPosix.split('/').filter(Boolean);
  const dirs = parts.slice(0, -1);
  for (const d of dirs) {
    if (EXCLUDED_DIR_NAMES.has(d)) return true;
  }
  for (const prefix of EXCLUDED_DIR_PATHS) {
    if (relPosix.startsWith(`${prefix}/`)) return true;
  }
  const base = parts[parts.length - 1] || '';
  if (base.toLowerCase().endsWith('.svg')) return true;
  if (base.toLowerCase().endsWith('.d.ts')) return true;
  if (TEST_OR_STORY_RE.test(base)) return true;
  if (FULLY_EXEMPT_TOKEN_FILE_RE.test(base)) return true;
  return false;
}

function isUiFile(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.blade.php')) return true;
  return UI_EXTENSIONS.has(path.extname(lower));
}

function isTokenStylesheet(fileName) {
  return STYLESHEET_TOKEN_FILES.has(fileName.toLowerCase());
}

function collectUiFiles(sourceDir) {
  const root = path.resolve(sourceDir);
  if (!fs.existsSync(root)) return [];
  const stat = fs.statSync(root);
  if (stat.isFile()) {
    const base = path.basename(root);
    return isUiFile(base) && !isExcludedPath(base) ? [{ abs: root, rel: base }] : [];
  }

  const out = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      const rel = toPosix(path.relative(root, abs));
      if (entry.isDirectory()) {
        if (EXCLUDED_DIR_NAMES.has(entry.name)) continue;
        if (EXCLUDED_DIR_PATHS.some(prefix => rel === prefix || rel.startsWith(`${prefix}/`))) continue;
        walk(abs);
      } else if (entry.isFile()) {
        if (!isUiFile(entry.name)) continue;
        if (isExcludedPath(rel)) continue;
        out.push({ abs, rel });
      }
    }
  };
  walk(root);
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function blankPreservingNewlines(segment) {
  return segment.replace(/[^\n]/g, ' ');
}

function stripCommentsPreservingLines(src) {
  // Strip block comments, HTML comments, Blade comments, and line comments without changing line numbers.
  let out = src;
  out = out.replace(/\{\{--[\s\S]*?--\}\}/g, blankPreservingNewlines);
  out = out.replace(/<!--[\s\S]*?-->/g, blankPreservingNewlines);
  out = out.replace(/\/\*[\s\S]*?\*\//g, blankPreservingNewlines);
  out = out
    .split('\n')
    .map((line) => {
      // Avoid truncating http:// or https:// inside strings; strip // comments at line start or after delimiter/whitespace.
      const m = /(^|[\s;{},(])\/\//.exec(line);
      if (!m) return line;
      const cutAt = m.index + m[1].length;
      return line.slice(0, cutAt) + ' '.repeat(line.length - cutAt);
    })
    .join('\n');
  return out;
}

function stripInlineSvgPreservingLines(src) {
  return src.replace(/<svg\b[\s\S]*?<\/svg>/gi, blankPreservingNewlines);
}

/**
 * Replace lines/spans inside `:root`, `.dark`, `[data-theme...]`, or `@theme` blocks
 * with spaces (preserving newlines) so token definitions inside globals.css/app.css/index.css
 * do not trigger violations while rules outside those blocks are still checked.
 */
function maskTokenBlocksPreservingLines(src) {
  let out = '';
  let depth = 0;
  let inTokenBlock = false;
  let tokenBlockDepth = 0;
  let headerBuf = '';

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') {
      if (!inTokenBlock && TOKEN_BLOCK_HEADER_RE.test(headerBuf + '{')) {
        inTokenBlock = true;
        tokenBlockDepth = depth;
      }
      depth += 1;
      headerBuf = '';
      out += inTokenBlock ? ' ' : '{';
      continue;
    }
    if (ch === '}') {
      depth = Math.max(0, depth - 1);
      if (inTokenBlock && depth === tokenBlockDepth) {
        inTokenBlock = false;
        headerBuf = '';
        out += ' ';
        continue;
      }
      headerBuf = '';
      out += inTokenBlock ? ' ' : '}';
      continue;
    }
    if (inTokenBlock) {
      out += ch === '\n' ? '\n' : ' ';
    } else {
      out += ch;
      headerBuf = (headerBuf + ch).slice(-120);
      if (ch === ';') headerBuf = '';
    }
  }
  return out;
}

function findLineMatches(text, regexes, relPath) {
  const lines = text.split('\n');
  const seen = new Set();
  const hits = [];
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (!line.trim()) continue;
    const lineNo = idx + 1;
    for (const baseRe of regexes) {
      const re = new RegExp(baseRe.source, baseRe.flags);
      let m;
      while ((m = re.exec(line)) !== null) {
        const snippet = m[0].trim();
        const key = `${relPath}:${lineNo}:${snippet}`;
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push({
          element: `${relPath}:${lineNo}`,
          actual: snippet.slice(0, 120),
        });
      }
    }
  }
  return hits;
}

function scanSourceDir(sourceDir, { stripSvg = false, regexes, expected }) {
  if (!sourceDir) {
    return { status: 'SKIP', reason: 'No --source-dir or DESIGN.md directory provided for static token scan' };
  }
  const absRoot = path.resolve(sourceDir);
  if (!fs.existsSync(absRoot)) {
    return { status: 'SKIP', reason: `Source directory not found: ${absRoot}` };
  }
  const files = collectUiFiles(absRoot);
  if (files.length === 0) {
    return { status: 'SKIP', reason: `No eligible UI source files found in ${absRoot}` };
  }

  const violations = [];
  for (const file of files) {
    let raw;
    try {
      raw = fs.readFileSync(file.abs, 'utf8');
    } catch {
      continue;
    }
    let clean = stripCommentsPreservingLines(raw);
    if (stripSvg) clean = stripInlineSvgPreservingLines(clean);
    if (isTokenStylesheet(path.basename(file.abs))) clean = maskTokenBlocksPreservingLines(clean);
    const hits = findLineMatches(clean, regexes, file.rel);
    for (const h of hits) {
      violations.push({
        element: h.element,
        actual: h.actual,
        expected,
      });
    }
  }

  if (violations.length > 0) {
    return {
      status: 'FAIL',
      violations: violations.slice(0, 20),
      totalViolations: violations.length,
    };
  }
  return {
    status: 'PASS',
    checked: `${files.length} UI source file(s) clean`,
  };
}

const STATIC_CHECK_REGISTRY = {
  'token-no-hardcoded-font-size'(sourceDir) {
    return scanSourceDir(sourceDir, {
      stripSvg: false,
      regexes: [
        TAILWIND_ARBITRARY_FONT_SIZE_RE,
        CSS_HARDCODED_FONT_SIZE_RE,
        REACT_INLINE_FONT_SIZE_RE,
      ],
      expected: 'consume canonical role token (--text-page-title/--text-body/--text-meta/etc.) from 1-file token CSS instead of hardcoded font-size',
    });
  },

  'token-no-hardcoded-hex'(sourceDir) {
    return scanSourceDir(sourceDir, {
      stripSvg: true,
      regexes: [
        TAILWIND_ARBITRARY_HEX_RE,
        CSS_OR_INLINE_HEX_PROP_RE,
      ],
      expected: 'consume semantic --color-* token from 1-file token CSS instead of raw hex color in UI component',
    });
  },
};

module.exports = {
  STATIC_CHECK_REGISTRY,
  KNOWN_STATIC_CHECKS: new Set(Object.keys(STATIC_CHECK_REGISTRY)),
  collectUiFiles,
  stripCommentsPreservingLines,
  stripInlineSvgPreservingLines,
  maskTokenBlocksPreservingLines,
};
