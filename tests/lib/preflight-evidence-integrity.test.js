'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { authorizationFingerprint } = require('../../scripts/preflight-plan');

test('authorization fingerprint binds evidence digests', () => {
  const state = { review: { evidence_sha256: 'a'.repeat(64) }, approval: { evidence_sha256: 'b'.repeat(64) } };
  const modified = { ...state, review: { evidence_sha256: 'c'.repeat(64) } };
  assert.notEqual(authorizationFingerprint(state), authorizationFingerprint(modified));
});
