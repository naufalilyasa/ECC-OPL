/**
 * Tests for scripts/lib/plan-canvas/sessions.js
 *
 * Run with: node tests/lib/plan-canvas-sessions.test.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  canonicalizeArtifactPath,
  createSessionStore,
  normalizeFeedbackItem,
  sessionKeyFor
} = require('../../scripts/lib/plan-canvas/sessions');

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    return true;
  } catch (err) {
    console.log(`  ✗ ${name}`);
    console.log(`    Error: ${err.message}`);
    return false;
  }
}

function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-canvas-test-'));
  const artifact = path.join(dir, 'demo.plan.md');
  fs.writeFileSync(artifact, '# Plan\n');
  const store = createSessionStore({ stateDir: path.join(dir, 'state') });
  return { dir, artifact, store };
}

function runTests() {
  console.log('\n=== Testing plan-canvas sessions.js ===\n');

  let passed = 0;
  let failed = 0;
  const fixtures = [];

  console.log('Keys and normalization:');

  if (test('sessionKeyFor is a stable 12-char hex key', () => {
    const key = sessionKeyFor('/tmp/x.md');
    assert.match(key, /^[a-f0-9]{12}$/);
    assert.strictEqual(key, sessionKeyFor('/tmp/x.md'));
    assert.notStrictEqual(key, sessionKeyFor('/tmp/y.md'));
  })) passed++; else failed++;

  if (test('canonicalizeArtifactPath resolves relative paths', () => {
    const abs = canonicalizeArtifactPath('some-file.md');
    assert.ok(path.isAbsolute(abs));
  })) passed++; else failed++;

  if (test('normalizeFeedbackItem accepts chat, annotation, verdict', () => {
    assert.strictEqual(normalizeFeedbackItem({ kind: 'chat', text: 'hi' }, 1).kind, 'chat');
    const ann = normalizeFeedbackItem(
      { kind: 'annotation', text: 'fix', anchor: { selector: 'h2', tag: 'h2', snippet: 'Phase 2' } },
      2
    );
    assert.strictEqual(ann.anchor.selector, 'h2');
    const verdict = normalizeFeedbackItem({ kind: 'verdict', verdict: 'approve' }, 3);
    assert.strictEqual(verdict.verdict, 'approve');
  })) passed++; else failed++;

  if (test('normalizeFeedbackItem rejects malformed input', () => {
    assert.strictEqual(normalizeFeedbackItem(null, 1), null);
    assert.strictEqual(normalizeFeedbackItem({ kind: 'nope', text: 'x' }, 1), null);
    assert.strictEqual(normalizeFeedbackItem({ kind: 'chat', text: '' }, 1), null);
    assert.strictEqual(normalizeFeedbackItem({ kind: 'verdict', verdict: 'maybe' }, 1), null);
    assert.strictEqual(normalizeFeedbackItem({ kind: 'annotation', text: 'x' }, 1), null);
    assert.strictEqual(normalizeFeedbackItem({ kind: 'annotation', text: '', anchor: { selector: 'p' } }, 1), null);
  })) passed++; else failed++;

  console.log('\nOpen / reopen semantics:');

  if (test('open creates a session keyed by canonical path', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const { session, refused } = fx.store.open(fx.artifact);
    assert.strictEqual(refused, false);
    assert.strictEqual(session.status, 'open');
    assert.strictEqual(session.file, canonicalizeArtifactPath(fx.artifact));
    assert.strictEqual(fx.store.findByFile(fx.artifact).key, session.key);
  })) passed++; else failed++;

  if (test('user-ended sessions refuse a plain reopen but allow --reopen', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const { session } = fx.store.open(fx.artifact);
    fx.store.end(session.key, 'user');
    assert.strictEqual(fx.store.open(fx.artifact).refused, true);
    const forced = fx.store.open(fx.artifact, { reopen: true });
    assert.strictEqual(forced.refused, false);
    assert.strictEqual(forced.session.status, 'open');
  })) passed++; else failed++;

  if (test('agent-ended sessions reopen without a flag', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const { session } = fx.store.open(fx.artifact);
    fx.store.end(session.key, 'agent');
    assert.strictEqual(fx.store.open(fx.artifact).refused, false);
  })) passed++; else failed++;

  if (test('a plain reopen clears a stale native preview identity', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const { session } = fx.store.open(fx.artifact, {
      previewMode: 'framework-native',
      previewUrl: 'http://127.0.0.1:8000/login',
      previewMeta: {
        section: 'login',
        revision: 'r1',
        revisionDigest: 'a'.repeat(64),
        designDigest: 'b'.repeat(64)
      }
    });
    assert.strictEqual(session.previewMode, 'framework-native');
    const reopened = fx.store.open(fx.artifact);
    assert.strictEqual(reopened.reused, true);
    assert.strictEqual(reopened.session.previewMode, undefined);
    assert.strictEqual(reopened.session.previewUrl, undefined);
    assert.strictEqual(reopened.session.previewMeta, undefined);
  })) passed++; else failed++;

  if (test('a design-build run binds one Canvas across its section artifacts', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const sections = ['01-hero.html', '02-features.html', '03-footer.html'].map(name => {
      const file = path.join(fx.dir, name);
      fs.writeFileSync(file, `# ${name}\n`);
      return file;
    });
    const owner = { runId: 'run-20261206-a', workItemId: 'WI-20261206-001-x', workspace: fx.dir };
    const opened = sections.map(file => fx.store.open(file, { owner }));
    assert.strictEqual(opened[0].session.key, opened[1].session.key);
    assert.strictEqual(opened[1].session.key, opened[2].session.key, 'one Canvas for the whole run');
    assert.strictEqual(opened[2].session.file, canonicalizeArtifactPath(sections[2]), 'the active section follows the run');
    assert.strictEqual(opened[2].reused, true);
    assert.strictEqual(opened[2].session.owner.runId, owner.runId);
    assert.strictEqual(opened[2].session.owner.workItemId, owner.workItemId);
  })) passed++; else failed++;

  if (test('a second run is isolated from a live Canvas instead of taking it over', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const first = fx.store.open(fx.artifact, { owner: { runId: 'run-a', workspace: fx.dir } });
    fx.store.queueFeedback(first.session.key, [{ kind: 'chat', text: 'for run a' }]);
    const second = fx.store.open(fx.artifact, { owner: { runId: 'run-b', workspace: fx.dir } });
    assert.notStrictEqual(second.session.key, first.session.key, 'each run keeps its own Canvas');
    assert.strictEqual(fx.store.get(first.session.key).pendingFeedback.length, 1, 'run a keeps its queue');
    const forced = fx.store.open(fx.artifact, { owner: { runId: 'run-a', workspace: fx.dir }, reopen: true });
    assert.strictEqual(forced.session.key, first.session.key);
    assert.strictEqual(forced.session.owner.runId, 'run-a');
  })) passed++; else failed++;

  if (test('the same run id in another workspace is isolated', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const other = fs.mkdtempSync(path.join(fx.dir, 'other-workspace-'));
    const a = fx.store.open(fx.artifact, { owner: { runId: 'run-a', workspace: fx.dir } });
    const b = fx.store.open(path.join(other, 'x.html'), { owner: { runId: 'run-a', workspace: other } });
    assert.notStrictEqual(a.session.key, b.session.key);
  })) passed++; else failed++;

  if (test('the browser-observed SDK handshake is recorded durably', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const { session } = fx.store.open(fx.artifact);
    assert.strictEqual(session.sdkReady, undefined);
    const marked = fx.store.markSdkReady(session.key);
    assert.strictEqual(marked.sdkReady, true);
    assert.ok(marked.at);
    const reopened = fx.store.open(fx.artifact);
    assert.strictEqual(reopened.session.sdkReady, true);
    assert.strictEqual(fx.store.markSdkReady('000000000000'), null);
  })) passed++; else failed++;

  if (test('SDK readiness is bound to the active preview generation', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const metaA = { section: 'login', revision: 'r1', revisionDigest: 'a'.repeat(64), designDigest: 'b'.repeat(64) };
    const first = fx.store.open(fx.artifact, {
      previewMode: 'framework-native',
      previewUrl: 'http://127.0.0.1:8000/login',
      previewMeta: metaA
    });
    const generationA = fx.store.get(first.session.key).sdkGeneration;
    assert.match(generationA, /^[a-f0-9]{64}$/);
    assert.strictEqual(fx.store.markSdkReady(first.session.key, { generation: generationA }).sdkReady, true);

    // A different preview must not inherit the previous readiness.
    const second = fx.store.open(fx.artifact, {
      previewMode: 'framework-native',
      previewUrl: 'http://127.0.0.1:8000/returns',
      previewMeta: { ...metaA, section: 'returns', revisionDigest: 'c'.repeat(64) }
    });
    assert.strictEqual(second.session.sdkReady, undefined, 'a new preview starts unready');
    assert.strictEqual(second.session.sdkReadyAt, undefined);
    // A late acknowledgment from the old preview is rejected.
    const stale = fx.store.markSdkReady(first.session.key, { generation: generationA });
    assert.strictEqual(stale.stale, true);
    assert.strictEqual(stale.sdkReady, false);
    // A fresh handshake for the current preview restores readiness (HMR path).
    const current = fx.store.get(first.session.key).sdkGeneration;
    assert.notStrictEqual(current, generationA);
    const fresh = fx.store.markSdkReady(first.session.key, { generation: current });
    assert.strictEqual(fresh.sdkReady, true);
    assert.strictEqual(fresh.stale, undefined);
  })) passed++; else failed++;

  if (test('a re-handshake on the same document restores readiness (HMR/navigation)', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const meta = { section: 'login', revision: 'r1', revisionDigest: 'a'.repeat(64) };
    const { session } = fx.store.open(fx.artifact, { previewMode: 'framework-native', previewUrl: 'http://127.0.0.1:8000/login', previewMeta: meta });
    const generation = fx.store.get(session.key).sdkGeneration;
    assert.strictEqual(fx.store.markSdkReady(session.key, { generation }).sdkReady, true);
    // The document navigated inside the same preview: the SDK handshakes again
    // with the same generation and readiness is reaffirmed, not invalidated.
    const again = fx.store.markSdkReady(session.key, { generation });
    assert.strictEqual(again.sdkReady, true);
    assert.strictEqual(again.generation, generation);
  })) passed++; else failed++;

  if (test('a preview URL change alone invalidates SDK readiness', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const meta = { section: 'login', revision: 'r1', revisionDigest: 'a'.repeat(64) };
    const first = fx.store.open(fx.artifact, { previewMode: 'framework-native', previewUrl: 'http://127.0.0.1:8000/login', previewMeta: meta });
    const generation = fx.store.get(first.session.key).sdkGeneration;
    fx.store.markSdkReady(first.session.key, { generation });
    const moved = fx.store.open(fx.artifact, { previewMode: 'framework-native', previewUrl: 'http://127.0.0.1:8000/login?state=empty', previewMeta: meta });
    assert.strictEqual(moved.session.sdkReady, undefined, 'the URL is part of the document identity');
    assert.notStrictEqual(moved.session.sdkGeneration, generation);
  })) passed++; else failed++;

  if (test('reopening the same preview keeps the recorded SDK readiness', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const meta = { section: 'login', revision: 'r1', revisionDigest: 'a'.repeat(64) };
    const first = fx.store.open(fx.artifact, { previewMode: 'framework-native', previewUrl: 'http://127.0.0.1:8000/login', previewMeta: meta });
    const generation = fx.store.get(first.session.key).sdkGeneration;
    fx.store.markSdkReady(first.session.key, { generation });
    const reopened = fx.store.open(fx.artifact, { previewMode: 'framework-native', previewUrl: 'http://127.0.0.1:8000/login', previewMeta: meta });
    assert.strictEqual(reopened.reused, true);
    assert.strictEqual(reopened.session.sdkReady, true);
    assert.strictEqual(reopened.session.sdkGeneration, generation);
  })) passed++; else failed++;

  if (test('a drained verdict keeps its binding in the durable approval record', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const { session } = fx.store.open(fx.artifact);
    fx.store.queueFeedback(session.key, [{ kind: 'verdict', verdict: 'approve' }]);
    const drained = fx.store.takeFeedback(session.key);
    assert.strictEqual(drained.status, 'feedback');
    const stored = fx.store.get(session.key);
    assert.strictEqual(stored.approvals.length, 1);
    assert.strictEqual(stored.approvals[0].verdict, 'approve');
    assert.ok(stored.approvals[0].at);
    assert.strictEqual(stored.pendingFeedback.length, 0);
  })) passed++; else failed++;

  console.log('\nFeedback queue / deliver-and-drain:');

  if (test('queueFeedback filters bad items and mirrors chat', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const { session } = fx.store.open(fx.artifact);
    const result = fx.store.queueFeedback(session.key, [
      { kind: 'chat', text: 'hello agent' },
      { kind: 'bogus' },
      { kind: 'verdict', verdict: 'approve' }
    ]);
    assert.strictEqual(result.accepted.length, 2);
    assert.strictEqual(result.pending, 2);
    const chat = fx.store.get(session.key).chat;
    assert.strictEqual(chat.length, 2);
    assert.strictEqual(chat[0].role, 'user');
    assert.ok(chat[1].text.includes('Approved the plan'));
  })) passed++; else failed++;

  if (test('takeFeedback drains once, then returns waiting', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const { session } = fx.store.open(fx.artifact);
    fx.store.queueFeedback(session.key, [{ kind: 'chat', text: 'one' }]);
    const first = fx.store.takeFeedback(session.key);
    assert.strictEqual(first.status, 'feedback');
    assert.strictEqual(first.items.length, 1);
    assert.strictEqual(fx.store.takeFeedback(session.key).status, 'waiting');
  })) passed++; else failed++;

  if (test('takeFeedback reports missing for unknown sessions', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    assert.strictEqual(fx.store.takeFeedback('deadbeef0000').status, 'missing');
  })) passed++; else failed++;

  if (test('send-and-end delivers final batch with attribution', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const { session } = fx.store.open(fx.artifact);
    fx.store.queueFeedback(session.key, [{ kind: 'chat', text: 'last words' }], { endSession: true });
    const result = fx.store.takeFeedback(session.key);
    assert.strictEqual(result.status, 'feedback');
    assert.strictEqual(result.sessionEnded, true);
    assert.strictEqual(result.endedBy, 'user');
    const after = fx.store.takeFeedback(session.key);
    assert.strictEqual(after.status, 'ended');
    assert.strictEqual(after.endedBy, 'user');
  })) passed++; else failed++;

  if (test('queueFeedback on an ended session is refused', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const { session } = fx.store.open(fx.artifact);
    fx.store.end(session.key, 'agent');
    assert.strictEqual(fx.store.queueFeedback(session.key, [{ kind: 'chat', text: 'late' }]), null);
  })) passed++; else failed++;

  console.log('\nPersistence:');

  if (test('queued feedback survives a store reload (server restart)', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const { session } = fx.store.open(fx.artifact);
    fx.store.queueFeedback(session.key, [{ kind: 'chat', text: 'persist me' }]);
    const reloaded = createSessionStore({ stateDir: fx.store.stateDir });
    const result = reloaded.takeFeedback(session.key);
    assert.strictEqual(result.status, 'feedback');
    assert.strictEqual(result.items[0].text, 'persist me');
  })) passed++; else failed++;

  if (test('corrupt state file starts fresh instead of crashing', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    fs.mkdirSync(fx.store.stateDir, { recursive: true });
    fs.writeFileSync(fx.store.stateFile, '{not json');
    const reloaded = createSessionStore({ stateDir: fx.store.stateDir });
    assert.deepStrictEqual(reloaded.list(), []);
  })) passed++; else failed++;

  if (test('addAgentReply appends to the transcript', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    const { session } = fx.store.open(fx.artifact);
    fx.store.addAgentReply(session.key, 'done, take a look');
    const chat = fx.store.get(session.key).chat;
    assert.strictEqual(chat[chat.length - 1].role, 'agent');
  })) passed++; else failed++;

  if (test('list and hasOpenSessions reflect state', () => {
    const fx = makeFixture();
    fixtures.push(fx);
    assert.strictEqual(fx.store.hasOpenSessions(), false);
    const { session } = fx.store.open(fx.artifact);
    assert.strictEqual(fx.store.hasOpenSessions(), true);
    assert.strictEqual(fx.store.list().length, 1);
    fx.store.end(session.key, 'user');
    assert.strictEqual(fx.store.hasOpenSessions(), false);
  })) passed++; else failed++;

  for (const fx of fixtures) {
    try {
      fs.rmSync(fx.dir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  }

  console.log('\n' + '='.repeat(40));
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log('='.repeat(40));

  process.exit(failed > 0 ? 1 : 0);
}

runTests();
