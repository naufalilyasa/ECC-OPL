'use strict';

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createNativeSession, nativeSupported } = require('../fixtures/native-session');
const {
  NATIVE_CONFIRMATION_SOURCE,
  confirmationToken,
  resolveSessionDatabase,
  readUserConfirmation,
  verifyRecordedConfirmation,
} = require('../../scripts/lib/native-confirmation');

// Node 18/20 hosts can load the module and run every non-native flow, but they
// have no node:sqlite store. Skip the native-specific cases there rather than
// failing the supported CI lanes.
const test = nativeSupported ? nodeTest : nodeTest.skip;

const sha = 'a'.repeat(64);
const item = 'WI-20260101-001-example';

function root(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-native-root-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function native(t, options = {}) {
  const store = createNativeSession({ ...options, bindHome: false });
  t.after(() => store.close());
  return store;
}

function approve(state, store, message, overrides = {}) {
  return {
    conversationId: store.sessionId,
    target: 'opencode',
    workItemId: item,
    ...state,
    approval: {
      confirmation_source: NATIVE_CONFIRMATION_SOURCE,
      confirmation_session_id: store.sessionId,
      confirmation_message_id: message.id,
      confirmation_at: new Date(message.createdAt).toISOString(),
      approved_at: new Date(message.createdAt).toISOString(),
      approved_plan_sha256: sha,
      ...overrides,
    },
  };
}

test('token formats are exact and bound/unbound', () => {
  assert.equal(confirmationToken(sha), `CONFIRM IMPLEMENTATION ${sha}`);
  assert.equal(confirmationToken(sha, item), `CONFIRM IMPLEMENTATION ${sha} FOR ${item}`);
  assert.throws(() => confirmationToken('not-a-digest'), /sha256/i);
  assert.throws(() => confirmationToken(sha, 'not-an-item'), /work item/i);
});

test('accepts an exact bound user token after the cutoff', t => {
  const r = root(t);
  const store = native(t, { root: r });
  const cutoff = Date.now() - 1000;
  const message = store.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`);
  const result = readUserConfirmation({ root: r, sessionId: store.sessionId, sha256: sha, workItemId: item, after: cutoff, dbPath: store.dbPath });
  assert.equal(result.ok, true);
  assert.equal(result.messageId, message.id);
  assert.equal(result.createdAt, message.createdAt);
  assert.equal(result.digest, sha);
});

test('accepts an exact unbound user token', t => {
  const r = root(t);
  const store = native(t, { root: r });
  store.addUser(`CONFIRM IMPLEMENTATION ${sha}`);
  const result = readUserConfirmation({ root: r, sessionId: store.sessionId, sha256: sha, after: 0, dbPath: store.dbPath });
  assert.equal(result.ok, true);
});

test('accepts surrounding whitespace but not extra prose', t => {
  const r = root(t);
  const store = native(t, { root: r });
  store.addUser(`\n  CONFIRM IMPLEMENTATION ${sha} FOR ${item}\n`);
  assert.equal(readUserConfirmation({ root: r, sessionId: store.sessionId, sha256: sha, workItemId: item, after: 0, dbPath: store.dbPath }).ok, true);

  const store2 = native(t, { root: r, sessionId: 's2' });
  store2.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}\nplease proceed`);
  assert.throws(() => readUserConfirmation({ root: r, sessionId: 's2', sha256: sha, workItemId: item, after: 0, dbPath: store2.dbPath }), /missing|digest/i);
});

test('rejects an assistant message containing the token', t => {
  const r = root(t);
  const store = native(t, { root: r });
  store.addAssistant(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`);
  assert.throws(() => readUserConfirmation({ root: r, sessionId: store.sessionId, sha256: sha, workItemId: item, after: 0, dbPath: store.dbPath }), /missing/i);
});

test('rejects a synthetic message containing the token', t => {
  const r = root(t);
  const store = native(t, { root: r });
  store.addSynthetic(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`);
  assert.throws(() => readUserConfirmation({ root: r, sessionId: store.sessionId, sha256: sha, workItemId: item, after: 0, dbPath: store.dbPath }), /missing/i);
});

test('rejects a subagent child session and a forked session', t => {
  const r = root(t);
  const store = native(t, { root: r });
  store.addSession('child', r, { parentId: 'parent-session' });
  store.addSession('fork', r, { forkSessionId: 'parent-session' });
  for (const sessionId of ['child', 'fork']) {
    // The token exists as a user-role row in each session, but the session is
    // not a top-level owner session.
    store.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`);
    assert.throws(
      () => readUserConfirmation({ root: r, sessionId, sha256: sha, workItemId: item, after: 0, dbPath: store.dbPath }),
      /subagent or forked/i,
    );
  }
});

test('skips a malformed unrelated row and still finds the valid token', t => {
  const r = root(t);
  const store = native(t, { root: r });
  store.insertRaw({ data: '{not-json' });
  store.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`);
  const result = readUserConfirmation({ root: r, sessionId: store.sessionId, sha256: sha, workItemId: item, after: 0, dbPath: store.dbPath });
  assert.equal(result.ok, true);
});

test('rejects a stale token before the cutoff', t => {
  const r = root(t);
  const store = native(t, { root: r });
  store.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`, { createdAt: Date.now() - 60000 });
  assert.throws(() => readUserConfirmation({ root: r, sessionId: store.sessionId, sha256: sha, workItemId: item, after: Date.now() - 1000, dbPath: store.dbPath }), /missing/i);
});

test('rejects a different digest and a different work item', t => {
  const r = root(t);
  const store = native(t, { root: r });
  store.addUser(`CONFIRM IMPLEMENTATION ${'b'.repeat(64)} FOR ${item}`);
  assert.throws(() => readUserConfirmation({ root: r, sessionId: store.sessionId, sha256: sha, workItemId: item, after: 0, dbPath: store.dbPath }), /digest/i);

  const store2 = native(t, { root: r, sessionId: 's2' });
  store2.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR WI-20260101-002-other`);
  assert.throws(() => readUserConfirmation({ root: r, sessionId: 's2', sha256: sha, workItemId: item, after: 0, dbPath: store2.dbPath }), /work item/i);
});

test('rejects a different session id', t => {
  const r = root(t);
  const store = native(t, { root: r });
  store.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`);
  assert.throws(() => readUserConfirmation({ root: r, sessionId: 'missing-session', sha256: sha, workItemId: item, after: 0, dbPath: store.dbPath }), /session not found/i);
});

test('rejects a session bound to a different repository', t => {
  const r = root(t);
  const other = root(t);
  const store = native(t, { root: r });
  store.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`);
  assert.throws(() => readUserConfirmation({ root: other, sessionId: store.sessionId, sha256: sha, workItemId: item, after: 0, dbPath: store.dbPath }), /different repository/i);
});

test('accepts a plan root inside a repository whose root is the session directory', t => {
  const repository = root(t);
  fs.mkdirSync(path.join(repository, '.git'));
  const planRoot = path.join(repository, 'packages', 'fixture');
  fs.mkdirSync(planRoot, { recursive: true });
  const store = native(t, { root: planRoot, directory: repository });
  store.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`);
  assert.equal(readUserConfirmation({ root: planRoot, sessionId: store.sessionId, sha256: sha, workItemId: item, after: 0, dbPath: store.dbPath }).ok, true);
});

test('fails closed when the native store is unavailable', t => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-native-empty-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  assert.throws(
    () => resolveSessionDatabase({ env: { XDG_DATA_HOME: empty }, homeDir: empty }),
    /unavailable/i,
  );
});

test('prefers the real user store over an XDG override', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-native-home-'));
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-native-fake-'));
  t.after(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(fake, { recursive: true, force: true });
  });
  const real = path.join(home, '.local', 'share', 'opencode', 'opencode.db');
  fs.mkdirSync(path.dirname(real), { recursive: true });
  fs.writeFileSync(real, '');
  assert.equal(resolveSessionDatabase({ env: { XDG_DATA_HOME: fake }, homeDir: home }), real);
});

test('verifyRecordedConfirmation accepts the exact recorded message and detects tampering', t => {
  const r = root(t);
  const store = native(t, { root: r });
  const message = store.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`);
  const state = approve({}, store, message);
  assert.equal(verifyRecordedConfirmation({ root: r, state, dbPath: store.dbPath }).ok, true);

  assert.throws(() => verifyRecordedConfirmation({ root: r, state: { ...state, target: undefined }, dbPath: store.dbPath }), /runtime target/i);
  assert.throws(() => verifyRecordedConfirmation({ root: r, state: { ...state, conversationId: 's2' }, dbPath: store.dbPath }), /session mismatch/i);
  assert.throws(() => verifyRecordedConfirmation({ root: r, state: { ...state, approval: { ...state.approval, confirmation_source: 'cooperative' } }, dbPath: store.dbPath }), /source missing/i);
  assert.throws(() => verifyRecordedConfirmation({ root: r, state: { ...state, approval: { ...state.approval, confirmation_message_id: 'missing' } }, dbPath: store.dbPath }), /no longer exists/i);
  assert.throws(() => verifyRecordedConfirmation({ root: r, state: { ...state, approval: { ...state.approval, confirmation_at: new Date(message.createdAt + 1000).toISOString() } }, dbPath: store.dbPath }), /timestamp mismatch/i);
  assert.throws(() => verifyRecordedConfirmation({ root: r, state: { ...state, workItemId: 'WI-20260101-002-other', approval: { ...state.approval } }, dbPath: store.dbPath }), /text mismatch/i);
});

test('verifyRecordedConfirmation rejects a message older than the plan/review cutoff', t => {
  const r = root(t);
  const store = native(t, { root: r });
  const old = store.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`, { createdAt: Date.now() - 3600000 });
  const state = approve({}, store, old);
  assert.throws(
    () => verifyRecordedConfirmation({ root: r, state, notBefore: Date.now() - 1000, dbPath: store.dbPath }),
    /predates/i,
  );
});

test('verifyRecordedConfirmation rejects ambiguous ownership fields', t => {
  const r = root(t);
  const store = native(t, { root: r });
  const message = store.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`);
  const state = { ...approve({}, store, message), workItem: 'WI-20260101-002-other' };
  assert.throws(() => verifyRecordedConfirmation({ root: r, state, dbPath: store.dbPath }), /ambiguous/i);
});

test('verifyRecordedConfirmation rejects a future timestamp', t => {
  const r = root(t);
  const store = native(t, { root: r });
  const future = Date.now() + 10 * 60 * 1000;
  const message = store.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`, { createdAt: future });
  const state = approve({}, store, message);
  assert.throws(() => verifyRecordedConfirmation({ root: r, state, dbPath: store.dbPath }), /future/i);
});
