'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

test('doctor invalid canonical config fails read-only without printing native credentials', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc doctor 空 '));
  try {
    const configHome = path.join(root, '.config');
    fs.mkdirSync(path.join(configHome, 'ecc-opl'), { recursive: true });
    fs.mkdirSync(path.join(configHome, 'opencode'), { recursive: true });
    const file = path.join(configHome, 'ecc-opl/config.jsonc');
    const native = path.join(configHome, 'opencode/opencode.json');
    const nativeBytes = '{"provider":{"private":{"apiKey":"fixture-private-value"}}}';
    fs.writeFileSync(native, nativeBytes);
    fs.writeFileSync(file, '{"version":2}');
    const run = () => spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/doctor.js'), '--json'], {
      cwd: root, env: { ...process.env, HOME: root, XDG_CONFIG_HOME: configHome,
        OPENCODE_CONFIG_DIR: path.join(configHome, 'opencode') }, encoding: 'utf8',
    });
    let result = run();
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).configuration.diagnostics[0].code, 'CONFIG_VERSION_UNSUPPORTED');
    assert.equal(result.stdout.includes('fixture-private-value'), false);
    assert.equal(fs.readFileSync(file, 'utf8'), '{"version":2}');
    assert.equal(fs.readFileSync(native, 'utf8'), nativeBytes);
    fs.writeFileSync(file, '{"version":1,"defaults":{"model":"custom/unverified"}}');
    result = run();
    assert.equal(result.status, 0, 'unavailable catalogue is a warning, not false invalidity');
    assert.equal(JSON.parse(result.stdout).configuration.diagnostics[0].code, 'CONFIG_CATALOGUE_MISSING');
    fs.writeFileSync(file, JSON.stringify({ version: 1, ['\u001b[31munsafe']: true }));
    result = spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/doctor.js')], {
      cwd: root, env: { ...process.env, HOME: root, XDG_CONFIG_HOME: configHome,
        OPENCODE_CONFIG_DIR: path.join(configHome, 'opencode') }, encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout.includes('\u001b'), false, 'human diagnostic must sanitize terminal controls');
    result = spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/install-apply.js'),
      '--target', 'antigravity-cli', '--modules', 'agent-routing-core'], {
      cwd: root, env: { ...process.env, HOME: root, XDG_CONFIG_HOME: configHome }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.includes('CONFIG_SCHEMA_INVALID'), true);
    assert.equal(result.stdout.includes('\u001b'), false, 'installer config warnings must sanitize terminal controls');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
