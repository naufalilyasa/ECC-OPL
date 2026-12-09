'use strict';

/**
 * Guards the /update-docs v2 consolidation: one behavioral authority, one agent body,
 * no marker machinery, no fabricated stack tooling, a collision-free delta filename,
 * explicit work-item identity, single-owner workflow state, and a registry that says
 * "documentation".
 *
 * Assertions target directives, not mentions: a negative rule that names a forbidden path is
 * legitimate, so the checks below look for creation/edit instructions, not raw substrings.
 * The delta-filename rule is executed, not merely pattern-matched.
 */

const assert = require('assert');
const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..', '..');
const AUTHORITY = path.join(repoRoot, '.opencode/commands/update-docs.md');
const MIRROR = path.join(repoRoot, 'commands/update-docs.md');
const AGENT_MD = path.join(repoRoot, 'agents/doc-updater.md');
const AGENT_TXT = path.join(repoRoot, '.opencode/prompts/agents/doc-updater.txt');
const REGISTRY = path.join(repoRoot, 'docs/COMMAND-REGISTRY.json');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  PASS ${name}`);
    passed++;
  } catch (error) {
    console.log(`  FAIL ${name}`);
    console.log(`    Error: ${error.message}`);
    failed++;
  }
}

const read = (file) => fs.readFileSync(file, 'utf8');

function frontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return match ? match[1] : null;
}

function body(content) {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
}

function argumentHint(content) {
  const fm = frontmatter(content) || '';
  const match = fm.match(/^argument-hint:\s*(.+)$/m);
  return match ? match[1].trim() : null;
}

const COMMANDS = [
  ['authority', AUTHORITY],
  ['mirror', MIRROR],
];

// Directives that manufacture documentation trees nothing asked for. Matched per line: a bare
// mention is legitimate, an unnegated instruction is not.
const DOC_TREE = /docs\/(?:CODEMAPS|GUIDES)\/|docs\/(?:RUNBOOK|CONTRIBUTING)\.md/i;
const TREE_ACTION = /\b(mkdir|create|generate|write|scaffold)\b/i;
const NEGATION = /\b(never|not|no|don't|do not|must not)\b/i;

const REQUIRED_TERMS = [
  'git status --porcelain',
  'git ls-files --others --exclude-standard',
  'NO_DOC_CHANGES_NEEDED',
  '--standalone',
  'ECC_OPL_STANDALONE',
  'docs-update-$STAMP.md',
  'docs-update-${STAMP}-$n.md',
  '--id "$ITEM"',
  'baseline → impact → edit → validate → finalize',
  '.ecc-opl/reports/',
];

console.log('\n=== /update-docs v2 consolidation ===\n');

for (const [label, file] of COMMANDS) {
  test(`${label} command exists and declares frontmatter`, () => {
    assert.ok(fs.existsSync(file), `missing ${path.relative(repoRoot, file)}`);
    const content = read(file);
    assert.ok(frontmatter(content), 'expected YAML frontmatter');
    assert.ok(
      /^description:\s*\S/m.test(frontmatter(content)),
      'expected a non-empty description'
    );
  });

  test(`${label} description drops codemap/marker-era claims`, () => {
    const fm = frontmatter(read(file)) || '';
    const description = (fm.match(/^description:\s*(.+)$/m) || [])[1] || '';
    assert.ok(
      !/codemap|commit marker|stamp verified/i.test(description),
      `stale description: ${description}`
    );
  });

  test(`${label} does not instruct creating documentation trees`, () => {
    const content = read(file);
    const offenders = content
      .split('\n')
      .filter((line) => DOC_TREE.test(line) && TREE_ACTION.test(line) && !NEGATION.test(line));
    assert.deepStrictEqual(offenders, [], `creation directive: ${offenders[0]}`);
    assert.ok(!/mkdir\s+-p\s+docs\//i.test(content), 'mkdir under docs/ must not appear');
  });

  test(`${label} diffs the baseline against the worktree, never through HEAD`, () => {
    const content = read(file);
    assert.ok(
      /git diff --name-status <baseline> --/.test(content),
      'missing the baseline-vs-worktree diff command'
    );
    const throughHead = content.match(/git diff[^\n]*\.{2,3}HEAD/);
    assert.strictEqual(throughHead, null, `diff through HEAD hides worktree state: ${throughHead && throughHead[0]}`);
  });

  test(`${label} checks closed-item status before binding by slug`, () => {
    const content = read(file);
    assert.ok(/manifest\.json/.test(content), 'missing manifest read');
    assert.ok(/bind --id/.test(content), 'missing the deliberate bind --id path');
    const guard = content.indexOf('Before calling `bind --slug`');
    assert.ok(guard > -1, 'missing the closed-item status pre-check');
    // Any real invocation block must sit after the pre-check.
    for (const match of content.matchAll(/ITEM=\$\(node "\$WI" bind --slug/g)) {
      assert.ok(guard < match.index, 'the status pre-check must precede the bind call');
    }
  });

  test(`${label} removes marker machinery`, () => {
    const content = read(file);
    assert.ok(!content.includes('docs-sync'), 'docs-sync marker still referenced');
    assert.ok(!content.includes('markerWritten'), 'markerWritten gate still referenced');
  });

  test(`${label} forbids fabricated stack tooling`, () => {
    const content = read(file);
    for (const term of ['npx tsx', 'npx madge', 'npx jsdoc2md']) {
      assert.ok(!content.includes(term), `fabricated tooling instruction: ${term}`);
    }
  });

  test(`${label} keeps the honest-baseline and scoping contract`, () => {
    const content = read(file);
    for (const term of REQUIRED_TERMS) {
      assert.ok(content.includes(term), `missing required term: ${term}`);
    }
    // Triple-dot may appear only as an explicitly rejected form.
    const triple = content.match(/[^\n]*\.\.\.HEAD[^\n]*/g) || [];
    for (const line of triple) {
      assert.ok(
        !/git diff[^\n]*\.\.\.HEAD/.test(line),
        `unqualified "..." usage: ${line.trim()}`
      );
    }
  });

  test(`${label} keeps documentation sync distinct from completion`, () => {
    const content = read(file);
    assert.ok(
      /NO_DOC_CHANGES_NEEDED/.test(content) && /not\b[^\n]*completion|neither[^\n]*completion/i.test(content),
      'expected an explicit sync-is-not-completion rule'
    );
  });
}

// A-4 correction: the command text must match effective helper and Git behaviour.
// `assertBindable` refuses non-active items (bind never reopens), and the whole
// `.ecc-opl/` workspace is git-ignored (reports are not committable).
for (const [label, file] of COMMANDS) {
  test(`${label} states bind never reopens a non-active item`, () => {
    const content = read(file);
    assert.ok(
      /never\s+reopens\s+(?:anything|it)\s+as\s+a\s+side\s+effect/i.test(content),
      'missing the explicit "bind never reopens" contract'
    );
    assert.ok(/assertBindable/.test(content), 'missing the assertBindable fail-closed reference');
    assert.ok(
      !/reopen a closed item as a side effect/i.test(content),
      'still claims bind reopens a closed item'
    );
  });

  test(`${label} states .ecc-opl reports are local-only`, () => {
    const content = read(file);
    assert.ok(
      /git-ignored/.test(content) && /never committed or pushed/i.test(content),
      'reports must be described as git-ignored and never committed/pushed'
    );
    assert.ok(
      !/reports\/\*\*` is\s*committable/i.test(content),
      'still claims .ecc-opl/reports/** is committable'
    );
  });
}

test('both command surfaces declare the same argument-hint', () => {
  const a = argumentHint(read(AUTHORITY));
  const b = argumentHint(read(MIRROR));
  assert.ok(a, 'authority has no argument-hint');
  assert.strictEqual(a, b, `argument-hint differs: ${a} vs ${b}`);
  assert.ok(!/[<>]/.test(a), 'argument-hint must not use angle brackets');
  assert.ok(!/description/i.test(a), 'argument-hint must not contain "description"');
});

test('doc-updater agent bodies are identical across surfaces', () => {
  const md = body(read(AGENT_MD));
  const txt = body(read(AGENT_TXT));
  assert.strictEqual(md, txt, 'agent body drifted between agents/ and .opencode/prompts/');
});

test('doc-updater declares no codemap-era stack assumptions', () => {
  const bodyText = body(read(AGENT_MD));
  for (const term of ['npx tsx', 'npx madge', 'npx jsdoc2md']) {
    assert.ok(!bodyText.includes(term), `fabricated tooling: ${term}`);
  }
  assert.ok(
    !/Use PROACTIVELY for updating codemaps/i.test(read(AGENT_MD)),
    'agent description still advertises codemap generation'
  );
});

test('doc-updater keeps prompt-defense baseline and required tool list', () => {
  const content = read(AGENT_MD);
  const fm = frontmatter(content) || '';
  assert.ok(/^name:\s*doc-updater$/m.test(fm), 'agent name must stay doc-updater');
  for (const tool of ['Read', 'Write', 'Edit', 'Grep', 'Glob']) {
    assert.ok(new RegExp(`^tools:.*\\b${tool}\\b`, 'm').test(fm), `missing tool: ${tool}`);
  }
  assert.ok(/## Prompt Defense Baseline/.test(content), 'prompt-defense block removed');
});

const DELTA_NAME = /^docs-update-\d{8}T\d{6}\d{3}Z(?:-\d+)?\.md$/;

function deltaSnippet(content) {
  const blocks = [...content.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
  const block = blocks.find((b) => b.includes('STAMP=') && b.includes('while [ -e'));
  assert.ok(block, 'missing the documented delta-filename snippet');
  return block;
}

for (const [label, file] of COMMANDS) {
  test(`${label} names the delta with millisecond UTC precision`, () => {
    const content = read(file);
    assert.ok(
      content.includes('20261129T143052123Z'),
      'missing the worked example of the sortable millisecond stamp'
    );
    assert.ok(
      /new Date\(\)\.toISOString\(\)\.replace\(\/\[-:\.\]\/g,""\)/.test(content),
      'missing the ISO-to-stamp transform'
    );
    assert.ok(
      !/<YYYYMMDD-HHMMSS>/.test(content),
      'second-level YYYYMMDD-HHMMSS naming is not collision-free and must be gone'
    );
    assert.ok(
      /not\*{0,2}\s*collision-free/.test(content),
      'the command must say why second-level precision is rejected'
    );
  });

  test(`${label} resolves the delta name without overwriting an existing file`, () => {
    const snippet = deltaSnippet(read(file));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'udv2-delta-'));
    try {
      const fixed = snippet.replace(
        /^STAMP=.*$/m,
        'STAMP=20260101T000000001Z'
      );

      const run = () =>
        childProcess
          .execSync(fixed, {
            cwd: dir,
            shell: '/bin/bash',
            env: { ...process.env, ITEM: 'WI-TEST' },
            stdio: 'pipe',
          })
          .toString();

      run();
      assert.ok(
        fs.existsSync(path.join(dir, '.ecc-opl/work-items/WI-TEST/documentation/docs-update-20260101T000000001Z.md')),
        'first run did not create the expected delta'
      );
      run();
      const files = fs
        .readdirSync(path.join(dir, '.ecc-opl/work-items/WI-TEST/documentation'))
        .sort();
      assert.deepStrictEqual(files, [
        'docs-update-20260101T000000001Z-2.md',
        'docs-update-20260101T000000001Z.md',
      ], `overwrite guard did not add a unique suffix: ${files.join(', ')}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('repeated delta creation yields distinct artifacts', () => {
  const snippet = deltaSnippet(read(AUTHORITY));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'udv2-repeat-'));
  try {
    const docDir = path.join(dir, '.ecc-opl/work-items/WI-TEST/documentation');
    for (let i = 0; i < 3; i++) {
      childProcess.execSync(snippet, {
        cwd: dir,
        shell: '/bin/bash',
        env: { ...process.env, ITEM: 'WI-TEST' },
        stdio: 'pipe',
      });
    }
    const files = fs.readdirSync(docDir);
    assert.strictEqual(files.length, 3, `expected 3 artifacts, got ${files.length}: ${files.join(', ')}`);
    for (const file of files) {
      assert.ok(DELTA_NAME.test(file), `unexpected delta name: ${file}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

for (const [label, file] of COMMANDS) {
  test(`${label} passes the resolved work-item id explicitly`, () => {
    const content = read(file);
    for (const op of ['append', 'close']) {
      const real = [...content.matchAll(new RegExp(`node "\\$WI" ${op}[^\n]*`, 'g'))];
      assert.ok(real.length > 0, `no ${op} invocation found`);
      for (const match of real) {
        assert.ok(
          /--id "\$ITEM"/.test(match[0]),
          `${op} without --id resolves through the active pointer: ${match[0].trim()}`
        );
      }
    }
    assert.ok(/bind --slug/.test(content), 'missing the slug binding path');
    assert.ok(/bind --id/.test(content), 'missing the deliberate bind --id path');
    assert.ok(
      /resolve --id "\$ITEM"/.test(content),
      'binding is never validated before mutation'
    );
  });

  test(`${label} treats workflow state as single-owner`, () => {
    const content = read(file);
    assert.ok(content.includes('.opencode/workflows/active.json'), 'workflow state path missing');
    assert.ok(/Do not write it|tidak menulis/.test(content), 'missing the do-not-write rule');
    assert.ok(/phase":"done"|"phase":"done"/.test(content), 'missing the done transition');
    assert.ok(
      /baseline.*impact.*edit.*validate.*finalize/.test(content),
      'the five-step model is not declared'
    );
    assert.ok(
      /skipped for `NO_DOC_CHANGES_NEEDED`|skipped for NO_DOC_CHANGES_NEEDED/.test(content),
      'edit-skip for a no-op is not stated'
    );
  });

  test(`${label} separates baseline evidence from a modification commit`, () => {
    const content = read(file);
    assert.ok(/Hint only|hint only/i.test(content), 'the log -1 hint must be labelled as such');
    assert.ok(
      /not proof of synchronization/i.test(content),
      'a touching commit is not proof of synchronization'
    );
    assert.ok(
      /do not infer `NO_DOC_CHANGES_NEEDED`|do \*\*not\*\* infer/i.test(content),
      'an empty diff against an untrusted commit must not be a no-op'
    );
  });
}

test('command registry classifies update-docs as documentation', () => {
  const registry = JSON.parse(read(REGISTRY));
  const entry = registry.commands.find((c) => c.command === 'update-docs');
  assert.ok(entry, 'update-docs missing from the generated registry');
  assert.strictEqual(entry.type, 'documentation', `registry type is ${entry.type}`);
  assert.strictEqual(entry.path, 'commands/update-docs.md', 'registry path drifted');
});

console.log(`\n${failed ? 'FAIL' : 'PASS'}: ${passed} passed, ${failed} failed\n`);
if (failed) process.exitCode = 1;
