'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
let runtime;
try { runtime = require('../../scripts/lib/agent-config/runtime-fallback'); } catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
}
const selection = { role: 'build', runtime: 'opencode', delegation: 'native', policy: 'fallback', requested: { model: 'p/primary', variant: 'high' }, fallback: { configured: true, preference: { model: 'p/backup', variant: 'low' } } };
const models = [{ providerID: 'p', id: 'primary', variants: [{ id: 'high' }] }, { providerID: 'p', id: 'backup', variants: [{ id: 'low' }] }];
async function fixture(extra = {}) {
  assert.ok(runtime, 'Stage4 runtime controller must exist');
  const hooks = {}, calls = [];
  let history = [{ id: 'user-1', type: 'user' }];
  let model = { providerID: 'p', id: 'primary', variant: 'high' };
  const ctx = { session: {
    hook: async (name, fn) => { hooks[name] = fn; return { dispose: async () => { delete hooks[name]; } }; },
    context: async () => history,
    get: async () => ({ id: 's', agent: 'build', model }),
    switchModel: async input => { calls.push(input); model = input.model; },
  }, model: { list: async () => models } };
  const cleanup = await runtime.registerRuntimeFallback(ctx, { resolveSelection: () => selection, ...extra });
  const dispatch = async () => hooks['context']({ sessionID: 's', agent: 'build', model });
  const retry = async (error = { type: 'provider.internal', status: 503, message: 'Service unavailable' }) => {
    const event = { sessionID: 's', agent: 'build', model, attempt: 2, error, decision: { retry: true, delay: 10 } };
    await hooks.retry(event); return event;
  };
  return { hooks, calls, dispatch, retry, cleanup, setHistory: value => { history = value; }, getModel: () => model, ctx };
}
test('S4-01 real runtime seam is registered, no prompt/create continuation', async () => {
  const f = await fixture(); assert.equal(typeof f.hooks.retry, 'function'); await f.cleanup();
});
test('S4-02 main same-session fallback is max one per turn', async () => {
  const f = await fixture(); await f.dispatch(); const first = await f.retry();
  assert.deepEqual(first.decision, { retry: true, delay: 0 }); assert.equal(f.calls.length, 1); assert.equal(f.calls[0].sessionID, 's');
  assert.deepEqual((await f.retry()).decision, { retry: false }); assert.equal(f.calls.length, 1);
});
test('S4-03 child uses event session, never creates a replacement', async () => {
  const f = await fixture(); await f.hooks.context({ sessionID: 'child', agent: 'build', model: f.getModel() });
  const e = { sessionID: 'child', agent: 'build', model: f.getModel(), attempt: 2, error: { type: 'provider.internal', status: 503, message: 'Service unavailable' }, decision: { retry: true, delay: 1 } };
  await f.hooks.retry(e); assert.equal(f.calls[0].sessionID, 'child');
});
test('S4-04 classifier rejects auth permission workflow TCC safety rejection cancellation and ambiguity', () => {
  assert.ok(runtime);
  for (const error of [null, {}, { status: 503 }, { type: 'provider.internal', status: 503, message: 'permission denied' }, ...['auth','billing','quota','TCC','workflow','safety','reviewer rejection','cancelled','invalid request'].map(message => ({ type: 'provider.internal', status: 503, message }))]) assert.equal(runtime.isAvailabilityFailure(error), false);
  assert.equal(runtime.isAvailabilityFailure({ type: 'provider.internal', status: 503, message: 'Service unavailable' }), true);
});
test('S4-05 runtime/delegation/strict policy dispatch controls refuse fallback', async () => {
  for (const patch of [{ runtime: 'antigravity-cli' }, { delegation: 'herdr' }, { policy: 'strict' }]) {
    const f = await fixture({ resolveSelection: () => ({ ...selection, ...patch }) }); await f.dispatch(); await f.retry(); assert.equal(f.calls.length, 0);
  }
});
test('S4-06 model-specific variant catalogue validation fails closed', async () => {
  const f = await fixture(); f.ctx.model.list = async () => [{ providerID: 'p', id: 'backup', variants: [{ id: 'high' }] }];
  await f.dispatch(); await f.retry(); assert.equal(f.calls.length, 0);
});
test('S4-07 missing dispatch/turn evidence refuses fallback', async () => {
  const f = await fixture(); await f.retry(); assert.equal(f.calls.length, 0);
});
test('S4-08 failed fallback STOP even when error remains retryable', async () => {
  const f = await fixture(); await f.dispatch(); await f.retry(); assert.equal((await f.retry()).decision.retry, false);
});
test('S4-09 next user turn restores primary before dispatch', async () => {
  const f = await fixture(); await f.dispatch(); await f.retry(); f.setHistory([{ id: 'user-1', type: 'user' }, { id: 'idle-1', type: 'idle' }, { id: 'user-2', type: 'user' }]);
  await assert.rejects(f.dispatch, /dispatch model mismatch/);
  assert.deepEqual(f.getModel(), { providerID: 'p', id: 'primary', variant: 'high' });
  await f.dispatch();
});
test('S4-11 cancellation inside switch compensates primary and never retries', async () => {
  const records = []; const f = await fixture({ record: value => records.push(value) }); await f.dispatch();
  const switchModel = f.ctx.session.switchModel;
  f.ctx.session.switchModel = async input => { await switchModel(input); if (input.model.id === 'backup') f.setHistory([{ id: 'user-1', type: 'user' }, { id: 'idle', type: 'idle', outcome: 'interrupted' }]); };
  assert.equal((await f.retry()).decision.retry, false);
  assert.deepEqual(f.calls.map(x => x.model.id), ['backup', 'primary']);
  assert.ok(records.some(r => r.lateMutation === true));
});
test('S4-09 failed primary restore refuses next dispatch', async () => {
  const f = await fixture(); await f.dispatch(); await f.retry();
  f.setHistory([{ id: 'idle', type: 'idle' }, { id: 'user-2', type: 'user' }]);
  f.ctx.session.switchModel = async () => { throw Error('restore failed'); };
  await assert.rejects(f.dispatch, /restore failed/); await assert.rejects(f.dispatch, /ownership refused/);
});
test('S4-10 steering in busy turn does not reset budget', async () => {
  const f = await fixture(); await f.dispatch(); await f.retry(); f.setHistory([{ id: 'user-1', type: 'user' }, { id: 'steer', type: 'user' }]);
  await f.dispatch(); assert.equal((await f.retry()).decision.retry, false); assert.equal(f.calls.length, 1);
});
test('S4-11 cancelled turn never dispatches fallback', async () => {
  const f = await fixture(); await f.dispatch(); f.setHistory([{ id: 'user-1', type: 'user' }, { id: 'idle', type: 'idle', outcome: 'interrupted' }]);
  await f.retry(); assert.equal(f.calls.length, 0);
});
test('S4-12 concurrent duplicate retry consumes budget before await', async () => {
  const f = await fixture(); await f.dispatch(); await Promise.all([f.retry(), f.retry()]); assert.equal(f.calls.length, 1);
});
test('S4-13 tool history is retained, no replay method used', async () => {
  const f = await fixture(); const history = [{ id: 'user-1', type: 'user' }, { id: 'assistant-1', type: 'assistant', content: [{ type: 'tool', name: 'counter', state: { status: 'completed' }, result: 'done' }] }];
  f.setHistory(history); await f.dispatch(); await f.retry(); assert.equal(history[1].content[0].result, 'done'); assert.equal(f.calls.length, 1);
});
test('S4-14 cross-provider change denied without explicit account/billing authorization', async () => {
  const f = await fixture({ resolveSelection: () => ({ ...selection, fallback: { configured: true, preference: { model: 'q/backup', variant: 'low' } } }) });
  await f.dispatch(); await f.retry(); assert.equal(f.calls.length, 0);
});
test('S4-15 switch failure consumes budget and STOP, no silent retry', async () => {
  const f = await fixture(); f.ctx.session.switchModel = async () => { throw Error('switch failed'); }; await f.dispatch();
  assert.equal((await f.retry()).decision.retry, false); assert.equal((await f.retry()).decision.retry, false);
});
test('S4-16 disposal disables in-flight controller and removes hooks', async () => {
  const f = await fixture(); await f.dispatch(); const retry = f.hooks.retry; await f.cleanup();
  const e = { sessionID: 's', agent: 'build', model: f.getModel(), error: { type: 'provider.internal', status: 503, message: 'Service unavailable' }, decision: { retry: true, delay: 0 } };
  await retry(e); assert.equal(f.calls.length, 0); assert.equal(e.decision.retry, false);
});
test('S4-11 cancellation during catalogue await is rechecked before switch', async () => {
  const f = await fixture(); await f.dispatch();
  f.ctx.model.list = async () => { f.setHistory([{ id: 'user-1', type: 'user' }, { id: 'idle', type: 'idle', outcome: 'interrupted' }]); return models; };
  await f.retry(); assert.equal(f.calls.length, 0);
});
test('S4-09 model resolution restores primary for first request of next turn', async () => {
  const f = await fixture(); await f.dispatch(); await f.retry();
  f.setHistory([{ id: 'user-1', type: 'user' }, { id: 'idle', type: 'idle' }, { id: 'user-2', type: 'user' }]);
  const event = { sessionID: 's', agent: 'build', kind: 'primary', model: f.getModel() };
  await f.hooks['experimental.model.resolve'](event);
  assert.deepEqual(event.model, { providerID: 'p', id: 'primary', variant: 'high' });
});
test('S4-07 changed role/model and malformed history do not inherit another dispatch proof', async () => {
  const f = await fixture(); await f.dispatch();
  const event = { sessionID: 's', agent: 'other', model: f.getModel(), error: { type: 'provider.internal', status: 503, message: 'Service unavailable' }, decision: { retry: true, delay: 0 } };
  await f.hooks.retry(event); assert.equal(f.calls.length, 0);
  f.setHistory([]); await f.retry(); assert.equal(f.calls.length, 0);
});
test('S4-04 nonavailability error cannot preserve retry after fallback was selected', async () => {
  const f = await fixture(); await f.dispatch(); await f.retry();
  assert.equal((await f.retry({ type: 'provider.auth', status: 401, message: 'Unauthorized' })).decision.retry, false);
});
test('S4-16 explicit disabled control registers no recovery hooks', async () => {
  const f = await fixture({ enabled: false }); assert.deepEqual(Object.keys(f.hooks), []); await f.cleanup();
});
test('S4-06 unknown availability, disabled fallback and invalid model never switch', async () => {
  for (const catalogue of [[], [{ providerID: 'p', id: 'backup', enabled: false, variants: [{ id: 'low' }] }], [{ providerID: 'p', id: 'backup' }]]) {
    const f = await fixture(); f.ctx.model.list = async () => catalogue;
    await f.dispatch(); await f.retry(); assert.equal(f.calls.length, 0);
  }
});
test('S4-04 positive outage classification cannot override denial indicators', () => {
  assert.ok(runtime);
  for (const message of ['Service unavailable: API key invalid', 'Service unavailable: insufficient_funds', 'Service unavailable: rate limit', 'Service unavailable: user aborted', 'Service unavailable: context length exceeded', 'Service unavailable: request rejected']) {
    assert.equal(runtime.isAvailabilityFailure({ type: 'provider.internal', status: 503, message }), false);
  }
});
test('S4-06 installed host model catalogue envelope is supported', async () => {
  const f = await fixture(); f.ctx.model.list = async () => ({ data: models });
  await f.dispatch(); assert.equal((await f.retry()).decision.retry, true);
});
test('S4-02 reload cannot reset budget while fallback remains selected', async () => {
  const f = await fixture(); await f.dispatch(); await f.retry();
  await f.cleanup();
  await runtime.registerRuntimeFallback(f.ctx, { resolveSelection: () => selection });
  await assert.rejects(f.dispatch, /untracked model/);
});
test('S4-08 later retry-policy cannot dispatch again after fallback failure', async () => {
  const f = await fixture(); await f.dispatch(); await f.retry();
  const event = await f.retry(); event.decision = { retry: true, delay: 0 };
  await assert.rejects(f.dispatch, /ownership refused/); assert.equal(f.calls.length, 1);
});
test('S4-16 disposal while catalogue awaits prevents model switch', async () => {
  const f = await fixture(); await f.dispatch();
  f.ctx.model.list = async () => { await f.cleanup(); return models; };
  assert.equal((await f.retry()).decision.retry, false); assert.equal(f.calls.length, 0);
});
test('S4-05 resolver errors fail dispatch closed, unknown unconfigured role stays native', async () => {
  const invalid = await fixture({ resolveSelection: () => { throw Object.assign(Error('config invalid'), { code: 'CONFIG_JSONC_INVALID' }); } });
  await assert.rejects(invalid.dispatch, /config invalid/);
  const unknown = await fixture({ resolveSelection: () => { throw Object.assign(Error('unknown'), { code: 'ROLE_UNKNOWN' }); } });
  await unknown.dispatch(); await unknown.retry(); assert.equal(unknown.calls.length, 0);
});
test('S4-16 partial hook registration cleans earlier registrations on failure', async () => {
  assert.ok(runtime); let disposed = 0, count = 0;
  const ctx = { session: { hook: async () => { if (++count === 2) throw Error('registration failed'); return { dispose: async () => { disposed++; } }; } } };
  await assert.rejects(() => runtime.registerRuntimeFallback(ctx), /registration failed/); assert.equal(disposed, 1);
});
test('S4-05 inherited primary with configured fallback leaves host dispatch alone', async () => {
  const f = await fixture({ resolveSelection: () => ({ ...selection, requested: { model: null } }) });
  await f.dispatch(); await f.retry(); assert.equal(f.calls.length, 0);
});
test('S4-C02 429 is not availability and stops owned primary retry', async () => {
  const f = await fixture(); await f.dispatch();
  const error = { type: 'provider.rate-limit', status: 429, message: 'rate limit' };
  assert.equal(runtime.isAvailabilityFailure(error), false);
  assert.equal((await f.retry(error)).decision.retry, false);
  assert.equal((await f.retry()).decision.retry, false);
  await assert.rejects(f.dispatch, /ownership refused/); assert.equal(f.calls.length, 0);
});
test('S4-12 stale primary retry after switch cannot poison fallback dispatch', async () => {
  const f = await fixture(); await f.dispatch(); const primary = f.getModel(); await f.retry();
  await f.hooks.retry({ sessionID: 's', agent: 'build', model: primary, error: { type: 'provider.internal', status: 503, message: 'Service unavailable' }, decision: { retry: true, delay: 0 } });
  await f.dispatch(); assert.equal(f.calls.length, 1);
});
test('S4-C01 idle plus synthetic cannot replenish a consumed fallback budget', async () => {
  const f = await fixture(); await f.dispatch(); await f.retry();
  f.setHistory([{ id: 'user-1', type: 'user' }, { id: 'idle-1', type: 'idle' }, { id: 'resume-1', type: 'synthetic' }]);
  await assert.rejects(f.dispatch, /turn evidence unavailable/);
  assert.equal((await f.retry()).decision.retry, false); assert.equal(f.calls.length, 1);
});
test('S4-C01 stale role callback cannot poison the selected fallback', async () => {
  const records = []; const f = await fixture({ record: value => records.push(value) });
  await f.dispatch(); await f.retry(); const count = records.length;
  const event = { sessionID: 's', agent: 'other', model: f.getModel(), error: { type: 'provider.internal', status: 503, message: 'Service unavailable' }, decision: { retry: true } };
  await f.hooks.retry(event); assert.equal(event.decision.retry, false);
  assert.equal(records.length, count); await f.dispatch(); assert.equal(f.calls.length, 1);
});
test('S4-C01 stale mismatched callback before fallback is vetoed without consuming budget', async () => {
  const f = await fixture(); await f.dispatch();
  const event = { sessionID: 's', agent: 'other', model: f.getModel(), error: { type: 'provider.internal', status: 503, message: 'Service unavailable' }, decision: { retry: true } };
  await f.hooks.retry(event); assert.equal(event.decision.retry, false);
  assert.equal((await f.retry()).decision.retry, true); assert.equal(f.calls.length, 1);
});
test('S4-C01 stale closed-turn callback does not mutate fallback state', async () => {
  const records = []; const f = await fixture({ record: value => records.push(value) });
  await f.dispatch(); await f.retry(); const count = records.length;
  f.setHistory([{ id: 'user-1', type: 'user' }, { id: 'idle-1', type: 'idle' }]);
  assert.equal((await f.retry()).decision.retry, false); assert.equal(records.length, count);
});
test('S4-C03 unknown or in-flight tool evidence fails fallback closed', async () => {
  for (const tool of [{ type: 'tool' }, { type: 'tool', state: {} }, ...['running', 'streaming', 'error', 'unknown'].map(status => ({ type: 'tool', state: { status } }))]) {
    const f = await fixture();
    f.setHistory([{ id: 'user-1', type: 'user' }, { id: 'a-1', type: 'assistant', content: [tool] }]);
    await f.dispatch(); assert.equal((await f.retry()).decision.retry, false); assert.equal(f.calls.length, 0);
    await assert.rejects(f.dispatch, /ownership refused/);
  }
});
test('S4-C01 synthetic-only history never arms a new fallback budget', async () => {
  const f = await fixture(); f.setHistory([{ id: 'resume-1', type: 'synthetic' }]);
  await f.dispatch(); await f.retry(); assert.equal(f.calls.length, 0);
});
test('S4-C03 incomplete tool in an earlier turn does not block the current user turn', async () => {
  const f = await fixture();
  f.setHistory([{ id: 'old-user', type: 'user' }, { id: 'old-assistant', type: 'assistant', content: [{ type: 'tool' }] }, { id: 'old-idle', type: 'idle' }, { id: 'user-2', type: 'user' }]);
  await f.dispatch(); assert.equal((await f.retry()).decision.retry, true);
});
test('S4-C03 tool evidence is rechecked after catalogue await', async () => {
  const f = await fixture(); await f.dispatch();
  f.ctx.model.list = async () => {
    f.setHistory([{ id: 'user-1', type: 'user' }, { id: 'a-1', type: 'assistant', content: [{ type: 'tool' }] }]);
    return models;
  };
  assert.equal((await f.retry()).decision.retry, false); assert.equal(f.calls.length, 0);
});
test('S4-C03 tool becoming unsafe inside switch compensates and STOPs', async () => {
  const f = await fixture(); await f.dispatch(); const switchModel = f.ctx.session.switchModel;
  f.ctx.session.switchModel = async input => {
    await switchModel(input);
    if (input.model.id === 'backup') f.setHistory([{ id: 'user-1', type: 'user' }, { id: 'a-1', type: 'assistant', content: [{ type: 'tool', state: { status: 'running' } }] }]);
  };
  assert.equal((await f.retry()).decision.retry, false);
  assert.deepEqual(f.calls.map(call => call.model.id), ['backup', 'primary']);
  await assert.rejects(f.dispatch, /ownership refused/);
});
test('S4-C02 excluded and ambiguous failures STOP without fallback', async () => {
  for (const error of [null, {}, { type: 'provider.internal', status: 503, message: 'Service unavailable: quota exceeded' }, { type: 'provider.auth', status: 401, message: 'Unauthorized' }]) {
    const f = await fixture(); await f.dispatch();
    assert.equal((await f.retry(error)).decision.retry, false); assert.equal(f.calls.length, 0);
    await assert.rejects(f.dispatch, /ownership refused/);
  }
});
test('S4-C02 session without owned dispatch retains native 429 backoff', async () => {
  const f = await fixture();
  assert.deepEqual((await f.retry({ type: 'provider.rate-limit', status: 429, message: 'rate limit' })).decision, { retry: true, delay: 10 });
  assert.equal(f.calls.length, 0);
});
test('S4-C01 callback awaiting history cannot poison a concurrently switched model', async () => {
  const f = await fixture(); await f.dispatch();
  let release;
  const original = f.ctx.session.context;
  f.ctx.session.context = () => new Promise(resolve => { release = async () => resolve(await original()); });
  const stale = f.retry();
  f.ctx.session.context = original;
  assert.equal((await f.retry()).decision.retry, true);
  await release(); assert.equal((await stale).decision.retry, false);
  await f.dispatch(); assert.equal(f.calls.length, 1);
});
