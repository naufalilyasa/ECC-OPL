'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..', '..');
const commandPath = path.join(repoRoot, '.opencode', 'commands', 'performance-audit.md');
const opencodeConfigPath = path.join(repoRoot, '.opencode', 'opencode.json');
const skillPath = path.join(repoRoot, 'skills', 'performance-audit', 'SKILL.md');
const referencePaths = [
  path.join(repoRoot, 'skills', 'performance-audit', 'references', 'measurement-domains.md'),
  path.join(repoRoot, 'skills', 'performance-audit', 'references', 'browser-and-load.md'),
];
const manifestPath = path.join(repoRoot, 'manifests', 'install-modules.json');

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

function read(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return match ? match[1] : null;
}

function frontmatterValue(frontmatter, key) {
  const match = frontmatter.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
  return match ? match[1].trim() : null;
}

const command = read(commandPath);
const commandFrontmatter = parseFrontmatter(command);
const skill = read(skillPath);
const skillFrontmatter = parseFrontmatter(skill);
const manifestModules = JSON.parse(read(manifestPath)).modules;
const FINDING_FIELDS = [
  'finding_id', 'domain', 'execution_path', 'source_location', 'observed_behavior',
  'root_cause', 'hypothesis', 'evidence_level', 'confidence', 'severity',
  'workload_relevance', 'evidence_refs', 'remediation', 'trade_offs',
  'verification_strategy', 'remediation_status',
];
const MEASUREMENT_FIELDS = [
  'tool', 'command_or_script_ref', 'source_identity', 'environment', 'dataset',
  'workload_config', 'cache_warmup_state', 'sample_count', 'duration', 'metric',
  'result', 'error_and_correctness_results', 'limitations',
];

console.log('\n=== performance-audit command and skill ===\n');

test('command file exists with frontmatter', () => {
  assert.ok(commandFrontmatter, 'command frontmatter missing');
});

test('command frontmatter description is non-empty', () => {
  const description = frontmatterValue(commandFrontmatter, 'description');
  assert.ok(description && description.length > 40, 'description missing or too short');
});

test('command argument-hint is quoted when it opens with a bracket', () => {
  const hint = frontmatterValue(commandFrontmatter, 'argument-hint');
  assert.ok(hint, 'argument-hint missing');
  assert.ok(hint.startsWith('"') || hint.startsWith("'"), 'argument-hint starting with [ must be quoted');
});

test('command is registered with the standard template form', () => {
  const config = JSON.parse(read(opencodeConfigPath));
  const entry = config.command && config.command['performance-audit'];
  assert.ok(entry, 'command["performance-audit"] missing from opencode.json');
  assert.strictEqual(entry.template, '{file:commands/performance-audit.md}\n\n$ARGUMENTS');
  assert.ok(entry.description && entry.description.length > 20, 'registration description missing');
});

test('skill file and both reference files exist', () => {
  assert.ok(fs.existsSync(skillPath), 'SKILL.md missing');
  for (const referencePath of referencePaths) {
    assert.ok(fs.existsSync(referencePath), `${path.basename(referencePath)} missing`);
  }
});

test('skill frontmatter has name and an inline description', () => {
  assert.strictEqual(frontmatterValue(skillFrontmatter, 'name'), 'performance-audit');
  const description = frontmatterValue(skillFrontmatter, 'description');
  assert.ok(description && description.length > 40, 'skill description missing');
  assert.ok(!description.startsWith('|') && !description.startsWith('>'), 'description must be an inline scalar');
});

// Scenario A: a static audit cannot carry invented runtime impact.
test('skill states the L1 no-number rule', () => {
  assert.ok(/L1/.test(skill) && /Any latency, throughput, memory figure/.test(skill),
    'L1 no-number rule missing');
});

// Scenario I: budget verdict is independent of the comparison verdict.
test('three verdict dimensions are separate and complete', () => {
  for (const token of ['COMPLETE', 'PARTIAL', 'BLOCKED', 'PASS', 'FAIL', 'NOT_DEFINED', 'INCONCLUSIVE',
    'IMPROVED', 'REGRESSED', 'NO_MEANINGFUL_CHANGE', 'NOT_RUN']) {
    assert.ok(skill.includes(token), `skill missing verdict token ${token}`);
    assert.ok(command.includes(token), `command missing verdict token ${token}`);
  }
  assert.ok(/never collapse/i.test(skill), 'skill must forbid collapsing verdicts');
});

test('skill forbids fabricated zeros and absent-metric invention', () => {
  assert.ok(/absent metric stays absent/i.test(skill), 'absent-metric rule missing');
  assert.ok(/fabricated/i.test(skill), 'fabrication prohibition missing');
});

test('skill classifies estimated plans against executing plans', () => {
  assert.ok(/EXPLAIN ANALYZE/.test(skill), 'EXPLAIN ANALYZE missing');
  assert.ok(/estimated/i.test(skill), 'estimated-plan distinction missing');
});

test('skill forbids auto-install and npx for k6', () => {
  assert.ok(/Never\s+auto-install/.test(skill.replace(/\s+/g, ' ')), 'k6 never-auto-install rule missing');
  assert.ok(/npx/.test(skill), 'npx prohibition missing');
});

test('finding template carries every required field', () => {
  for (const field of FINDING_FIELDS) {
    assert.ok(skill.includes(`${field}:`), `finding field missing: ${field}`);
  }
});

test('measurement template carries every required field', () => {
  for (const field of MEASUREMENT_FIELDS) {
    assert.ok(skill.includes(`${field}:`), `measurement field missing: ${field}`);
  }
});

// Scenario E: missing optional tools degrade honestly.
test('command degrades on missing optional tools instead of installing them', () => {
  assert.ok(/NOT_RUN/.test(command) && /blocker/i.test(command), 'NOT_RUN + blocker rule missing');
  assert.ok(/never auto-install|Never\s+auto-install/i.test(command), 'no-install rule missing from command');
});

// Scenario J: UWW run/revision separation and baseline retention.
test('command records artifacts under the existing helper kinds only', () => {
  assert.ok(command.includes('--artifact audit'), '--artifact audit missing');
  assert.ok(command.includes('--artifact evidence'), '--artifact evidence missing');
  assert.ok(!command.includes('--artifact performance'), '--artifact performance must not be used');
  assert.ok(/audit\/performance/.test(command) && /evidence\/performance/.test(command),
    'nested performance artifact directories missing');
  assert.ok(/--run/.test(command) && /--revision/.test(command), 'run/revision separation missing');
  assert.ok(/never overwrite/i.test(command), 'baseline retention rule missing');
});

// Scenario K: a live foreign workflow is never overwritten.
test('command preserves a foreign-owned workflow state', () => {
  assert.ok(/single-owner/i.test(command), 'single-owner rule missing');
  assert.ok(/Do not write it, do not set it to\s+`done`, do not delete it/.test(command.replace(/\s+/g, ' ')),
    'foreign-workflow preservation wording missing');
});

test('command states the stop boundary and the remediation lifecycle', () => {
  assert.ok(/Stop at findings/.test(command), 'stop boundary missing');
  assert.ok(/\/code-review-quick/.test(command) && /\/update-docs/.test(command),
    'remediation hand-off lifecycle missing');
  assert.ok(/Do not auto-fix/.test(command), 'auto-fix prohibition missing');
});

test('command requires the methodology skill before emitting records', () => {
  assert.ok(command.includes('skills/performance-audit/'), 'skill reference missing from command');
  for (const ref of ['references/measurement-domains.md', 'references/browser-and-load.md']) {
    assert.ok(command.includes(ref), `reference pointer missing from command: ${ref}`);
  }
});

test('command declares the five modes', () => {
  for (const mode of ['auto', 'static', 'profile', 'benchmark', 'compare']) {
    assert.ok(command.includes(`\`${mode}\``), `mode missing: ${mode}`);
  }
});

// Scenario M: no repo-absolute paths, portable binding probe via scripts/ecc-cap.js.
test('command carries the portable work-item probe instead of an absolute path', () => {
  const expected = 'WI=$(node "${ECC_CAP:-$HOME/.config/opencode/scripts/ecc-cap.js}" opencode scripts/lib/work-item/work-item.js)';
  assert.ok(command.includes(expected), 'canonical ecc-cap discovery missing');
  assert.ok(!command.includes('/Users/'), 'absolute home path must not appear');
});

// PA-P3: binding must resolve a project-local install and must never turn a requested
// work-item operation into a silent standalone success.
function runBindingProbe(cwd, extraEnv) {
  const block = command.match(/# ecc-discovery: WI [^\n]+\n[\s\S]*?\[ "\$MODE" = "bound" \][^\n]*\n/);
  assert.ok(block, 'binding block not found in command');
  const script = `${block[0]}echo "MODE=\${MODE} WI=[\${WI}] ITEM=[\${ITEM}]"\n`;
  return execFileSync('bash', ['-c', script], {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: path.join(cwd, 'home'),
      ECC_CAP: path.join(repoRoot, 'scripts', 'ecc-cap.js'),
      ...extraEnv,
    },
    encoding: 'utf8',
  });
}

function makeWorkspace(helperRoots) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-p3-'));
  for (const rel of helperRoots) {
    const dir = path.join(tmp, rel, 'scripts', 'lib', 'work-item');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'work-item.js'), '');
    fs.copyFileSync(path.join(repoRoot, 'scripts/lib/resolve-ecc-root.js'), path.join(dir, '../resolve-ecc-root.js'));
  }
  return tmp;
}

test('binding probe resolves a project-local .opencode helper', () => {
  const tmp = makeWorkspace(['.opencode']);
  try {
    const out = runBindingProbe(tmp, { ECC_COMMAND_ROOT: path.join(tmp, '.opencode') });
    assert.ok(out.includes('MODE=bound'), `expected bound, got: ${out.trim()}`);
    assert.ok(out.includes('.opencode/scripts/lib/work-item/work-item.js'),
      `project-local .opencode helper was not resolved: ${out.trim()}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('explicit project-local .opencode wins over the generic working directory', () => {
  const tmp = makeWorkspace(['.opencode', '.']);
  try {
    const out = runBindingProbe(tmp, { ECC_COMMAND_ROOT: path.join(tmp, '.opencode') });
    assert.ok(out.includes('/.opencode/scripts/lib/work-item/work-item.js'),
      `expected .opencode to win over cwd, got: ${out.trim()}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('configured runtime root still resolves', () => {
  const tmp = makeWorkspace([]);
  const configDir = makeWorkspace(['root']);
  try {
    const out = runBindingProbe(tmp, { OPENCODE_CONFIG_DIR: path.join(configDir, 'root') });
    assert.ok(out.includes(path.join(configDir, 'root', 'scripts', 'lib', 'work-item', 'work-item.js')),
      `configured root was not resolved: ${out.trim()}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test('missing helper with a requested work item is unavailable, never standalone', () => {
  const tmp = makeWorkspace([]);
  try {
    const explicit = runBindingProbe(tmp, { EXPLICIT_ID: 'WI-20260101-001-some-item' });
    assert.ok(explicit.includes('MODE=unavailable'),
      `explicit --work-item must not degrade to standalone: ${explicit.trim()}`);
    const record = runBindingProbe(tmp, { RECORD: '1' });
    assert.ok(record.includes('MODE=unavailable'),
      `a requested recording must not degrade to standalone: ${record.trim()}`);
    const quiet = runBindingProbe(tmp, {});
    assert.ok(quiet.includes('MODE=standalone'),
      `an unrecorded audit with no helper may still run standalone: ${quiet.trim()}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('explicit opt-out still wins over a present helper', () => {
  const tmp = makeWorkspace(['.opencode']);
  try {
    const out = runBindingProbe(tmp, { ECC_OPL_STANDALONE: '1', ECC_COMMAND_ROOT: path.join(tmp, '.opencode') });
    assert.ok(out.includes('MODE=standalone'),
      `ECC_OPL_STANDALONE must force standalone: ${out.trim()}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('command prohibits an agent dispatch to performance-optimizer', () => {
  assert.ok(!command.includes('performance-optimizer'), 'command must not dispatch performance-optimizer');
  assert.ok(!skill.includes('performance-optimizer'), 'skill must not depend on performance-optimizer');
});

test('command body has no unported model override or foreign tool surface', () => {
  assert.ok(!/^model:/m.test(commandFrontmatter || ''), 'command frontmatter must not set model:');
  assert.ok(!/\bnpx\s+/.test(command), 'command must not instruct an npx invocation');
  assert.ok(!/\bMCP\b/.test(command), 'command must not reference an MCP tool surface');
});

test('installer closure adds the skill to an already-selected module only', () => {
  const workflowQuality = manifestModules.find(module => module.id === 'workflow-quality');
  const optimization = manifestModules.find(module => module.id === 'optimization-workflows');
  assert.ok(workflowQuality.paths.includes('skills/performance-audit'),
    'workflow-quality.paths must carry skills/performance-audit');
  assert.ok(workflowQuality.targets.includes('opencode') && workflowQuality.targets.includes('antigravity'),
    'workflow-quality must reach both inspected targets');
  assert.ok(!optimization.paths.includes('skills/performance-audit'),
    'optimization-workflows must not be enabled for this skill');
});

if (failed > 0) {
  console.log(`\nFailed: ${failed}`);
  process.exit(1);
}

console.log(`\nPassed: ${passed}`);
