'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createStore } = require('../fixtures/semantic-evidence/expired-owner-fencing/implementation');

function scenario(guard = true) {
  let now = 0;
  const store = createStore(() => now, { guard });
  const a = store.acquire('A', 10);
  now = 11;
  const b = store.acquire('B', 10);
  return { store, a, b };
}

function protectedWriteProof(guard) {
  const { store, a, b } = scenario(guard);
  const before = store.snapshot();
  assert.throws(() => store.write(a, 'unauthorized'), { code: 'STALE_OWNER' });
  assert.deepEqual(store.snapshot(), before, 'rejected write must have no side effect');
  store.write(b, 'authorized');
  assert.deepEqual(store.snapshot(), { value: 'authorized', version: 1, outbox: ['authorized'] });
}

test('expiry-only assertion is green even with broken protected-write guard', () => {
  for (const guard of [true, false]) {
    const { store, a } = scenario(guard);
    assert.equal(store.expired(a), true);
  }
});

test('stale A mutation is rejected without side effects and current B writes', () => {
  protectedWriteProof(true);
});

test('isolated negative control fails specifically at missing stale-write rejection', () => {
  assert.throws(() => protectedWriteProof(false), error =>
    error.code === 'ERR_ASSERTION' && /Missing expected exception/.test(error.message));
  protectedWriteProof(true);
});

test('new fence rejects superseded A even while A lease is unexpired', () => {
  const store = createStore(() => 0);
  const a = store.acquire('A', 10);
  const b = store.acquire('B', 10);
  assert.equal(store.expired(a), false);
  const before = store.snapshot();
  assert.throws(() => store.write(a, 'unauthorized'), { code: 'STALE_OWNER' });
  assert.deepEqual(store.snapshot(), before);
  store.write(b, 'authorized');
  assert.equal(store.snapshot().version, 1);
});
