'use strict';

/**
 * ECC-ASTRA-FIX-001 / F2: routing and the doctor share one runtime vocabulary.
 * The "resolve before arm" half could not be reproduced from the available
 * review summary; it is recorded as not reproduced instead of guessed.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const decision = require('../../scripts/agent-routing/decision');

nodeTest('F2.1 routing owns the runtime vocabulary', () => {
  assert.deepEqual([...decision.RUNTIMES], ['opencode', 'antigravity-cli']);
  for (const runtime of decision.RUNTIMES) assert.equal(decision.isKnownRuntime(runtime), true);
  assert.equal(decision.isKnownRuntime('unknown-runtime'), false);
  assert.equal(decision.isKnownRuntime(''), false);
});

nodeTest('F2.2 the doctor reads that definition instead of a second literal list', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'lib', 'doctor-capability.js'), 'utf8');
  assert.match(source, /isKnownRuntime\(runtime\)/);
  assert.doesNotMatch(source, /runtime === 'opencode' \|\| runtime === 'antigravity-cli'/);
});
