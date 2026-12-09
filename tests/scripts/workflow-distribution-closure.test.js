'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const installer = path.resolve(__dirname, '../../scripts/install-apply.js');
const resolver = 'scripts/lib/resolve-ecc-root.js';
const detect = 'scripts/design-build-v2/detect-project.mjs';
const gate = 'scripts/design-build-v2/section-gate.mjs';
const finish = 'skills/frontend-design-direction/scripts/check-evidence.js';
const refactor = 'scripts/refactor-clean-evidence.cjs';
const agyRefactor = [refactor, 'scripts/refactor-clean-assertions.cjs'];
const designFiles = [detect, gate, 'scripts/design-build-v2/state-machine.mjs',
  'scripts/design-build-v2/rendered-authority.mjs', finish];
const agyFinish = 'skills/opl-frontend-design-direction/scripts/check-evidence.js';
const agyFiles = [...agyRefactor, agyFinish];

function probe(t, root, document, expected, options) {
  const markdown = fs.readFileSync(path.join(root, document), 'utf8');
  const blocks = [...markdown.matchAll(/^[ \t]*# ecc-discovery: (\w+) ([\w./-]+)\r?\n([ \t]*[^\r\n]+)$/gm)];
  for (const [capability, installed] of expected) {
    const matches = blocks.filter(([, , marker]) => marker === capability);
    assert.equal(matches.length, 1, `${document}: ${capability}`);
    const [, variable, , assignment] = matches[0];
    const resolved = execFileSync('bash', ['-ec', `${assignment.trim()}\nprintf '%s' "$${variable}"`], options);
    assert.equal(resolved, path.join(root, installed), `${document}: ${variable}`);
    t.diagnostic(`discovery ${document} ${variable} -> ${resolved}`);
  }
}

// Use actual build output (`node scripts/build-opencode.js`), not plugin stubs or validation exemptions.
for (const [target, selection, expected] of [
  ['opencode', ['--profile', 'opencode'], designFiles],
  ['opencode', ['--profile', 'full', '--enable-hooks'], designFiles],
  ['antigravity-cli', ['--profile', 'full', '--enable-hooks'], agyFiles],
  ['antigravity-cli', ['--modules', 'antigravity-cli-workflows-full'], agyFiles],
  ['antigravity-cli', ['--modules', 'antigravity-cli-refactor-helpers'], agyRefactor],
]) {
  test(`clean ${target} ${selection[1]} closes workflow helper distribution`, { skip: process.platform === 'win32' }, t => {
    const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-workflow-install-')));
    t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
    const home = path.join(scratch, 'home');
    const project = path.join(scratch, 'project');
    fs.mkdirSync(home);
    fs.mkdirSync(project);
    const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config') };
    const options = { cwd: project, env, encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024 };
    const agy = target === 'antigravity-cli';
    const root = agy ? path.join(project, '.agents') : path.join(env.XDG_CONFIG_HOME, 'opencode');
    assert.ok(!fs.existsSync(root));

    const { result } = JSON.parse(execFileSync(process.execPath, [installer, '--target', target, ...selection, '--json'], {
      ...options, env: { ...env, NODE_PATH: process.env.NODE_PATH },
    }));
    assert.equal(result.installRoot, root);
    t.diagnostic(`installer exit 0; root=${root}; operations=${result.operations.length}`);
    const required = [resolver, ...expected];
    assert.deepEqual(required.filter(file => !fs.lstatSync(path.join(root, file), { throwIfNoEntry: false })?.isFile()), [],
      'missing required files after clean install');
    for (const file of required) {
      const installed = path.join(root, file);
      assert.equal(result.operations.filter(op => op.destinationPath === installed).length, 1, `installer ownership: ${file}`);
      t.diagnostic(`installed ${installed}`);
    }
    if (agy && expected.includes(agyFinish)) {
      probe(t, root, 'skills/opl-refactor-clean/SKILL.md', [[refactor, refactor]], options);
      probe(t, root, 'skills/opl-design-build/SKILL.md', [[finish, agyFinish]], options);
    } else if (!agy) {
      probe(t, root, 'commands/design-build.md', [[detect, detect], [gate, gate], [finish, finish]], options);
      assert.equal(result.operations.filter(op => op.moduleId === 'antigravity-cli-refactor-helpers').length, 0,
        'AGY-only refactor module must not install on OpenCode');
      for (const file of agyRefactor) {
        const nested = path.join(root, '.opencode', file);
        assert.equal(result.operations.filter(op => op.destinationPath === nested).length, 0,
          `OpenCode must not receive a nested AGY-only copy: ${file}`);
        assert.ok(!fs.existsSync(nested), `nested AGY-only copy exists: ${nested}`);
        assert.equal(result.operations.filter(op => op.destinationPath === path.join(root, file)).length, 1,
          `OpenCode keeps exactly one canonical copy: ${file}`);
      }
    }
  });
}
