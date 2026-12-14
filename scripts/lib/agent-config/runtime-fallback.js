'use strict';

const { selectRoleModel } = require('./selection');

function isAvailabilityFailure(error) {
  if (!error || error.type !== 'provider.internal' || ![502, 503, 504].includes(error.status)
      || typeof error.message !== 'string') return false;
  if (/auth|api.?key|billing|funds|quota|rate.?limit|permission|TCC|workflow|safety|reject|cancel|abort|invalid|context.length/i.test(error.message)) return false;
  return /service unavailable|provider unavailable|temporarily unavailable|bad gateway|gateway timeout/i.test(error.message);
}

function ref(value) {
  if (!value || typeof value.model !== 'string') return null;
  const match = /^([^/#\s]+)\/([^#\s]+)$/.exec(value.model);
  if (!match) return null;
  return { providerID: match[1], id: match[2], ...(value.variant ? { variant: value.variant } : {}) };
}
function equal(a, b) {
  return a && b && a.providerID === b.providerID && a.id === b.id
    && (a.variant ?? 'default') === (b.variant ?? 'default');
}
function turn(history) {
  if (!Array.isArray(history) || history.some(m => !m || typeof m.id !== 'string' || typeof m.type !== 'string')) return null;
  const boundary = history.findLastIndex(m => m.type === 'idle');
  const first = history.slice(boundary + 1).find(m => m.type === 'user');
  return first ? `${boundary < 0 ? 'start' : history[boundary].id}:${first.id}` : null;
}
function unsafeTools(history) {
  const boundary = history.findLastIndex(m => m.type === 'idle');
  return history.slice(boundary + 1).some(m => m.type === 'assistant'
    && (!Array.isArray(m.content) || m.content.some(part => !part || typeof part.type !== 'string'
      || (part.type === 'tool' && part.state?.status !== 'completed'))));
}
function eligible(selection) {
  return selection?.runtime === 'opencode' && selection.delegation === 'native'
    && selection.policy === 'fallback' && selection.fallback?.configured === true;
}

/** Native retry only. History binding is bounded evidence, not an atomic host turn token. */
async function registerRuntimeFallback(ctx, options = {}) {
  if (options.enabled === false) return async () => {};
  const resolveSelection = options.resolveSelection || (event => selectRoleModel({
    role: event.agent, currentRuntime: 'opencode', projectRoot: options.projectRoot,
  }));
  const states = new Map();
  const registrations = [];
  let disposed = false;
  const history = sessionID => ctx.session.context({ sessionID });
  const current = async (event, state) => {
    const messages = await history(event.sessionID);
    const token = turn(messages);
    return !disposed && states.get(event.sessionID) === state && token === state.turn
      && !unsafeTools(messages);
  };
  const report = (state, status, extra = {}) => {
    state.status = status;
    if (options.record) options.record({ sessionID: state.sessionID, turn: state.turn, status,
      requested: state.primary, selected: state.selected, accountChange: 'unknown', billingImpact: 'unknown', ...extra });
  };
  const prepare = async event => {
    if (disposed) throw new Error('Stage4 controller disposed');
    const token = turn(await history(event.sessionID));
    const previous = states.get(event.sessionID);
    if (!token) {
      if (previous) throw new Error('Stage4 turn evidence unavailable');
      return;
    }
    if (previous?.turn === token) {
      if (previous.agent !== event.agent || previous.status === 'failed' || previous.status === 'attempted') throw new Error('Stage4 dispatch ownership refused');
      return previous;
    }
    let selection;
    try { selection = await resolveSelection(event); } catch (error) {
      if (error.code === 'ROLE_UNKNOWN' && !previous) return;
      throw error;
    }
    if (!eligible(selection) && !previous) return;
    if (selection.requested?.model == null && !previous) return;
    const primary = ref(selection.requested);
    if (!primary) throw new Error('Stage4 primary model unavailable');
    if (!previous && !equal(event.model, primary)) throw new Error('Stage4 untracked model; dispatch refused');
    const state = { sessionID: event.sessionID, agent: event.agent, turn: token, primary,
      selected: primary, selection, claimed: false, status: 'primary' };
    states.set(event.sessionID, state);
    if (previous && !equal(event.model, primary)) {
      try {
        if (!await current(event, state)) throw new Error('Stage4 stale restore');
        await ctx.session.switchModel({ sessionID: event.sessionID, model: primary });
        if (!await current(event, state)) throw new Error('Stage4 restore crossed turn boundary');
      } catch (error) { report(state, 'failed'); throw error; }
    }
    return state;
  };
  const retry = async event => {
    const state = states.get(event.sessionID);
    if (disposed) { event.decision = { retry: false }; return; }
    if (!state) return;
    event.decision = { retry: false };
    if (state.agent !== event.agent || !equal(event.model, state.selected)) return;
    // Reject stale ownership before touching the current turn's budget or status.
    const messages = await history(event.sessionID);
    if (disposed || states.get(event.sessionID) !== state || turn(messages) !== state.turn) return;
    if (!equal(event.model, state.selected)) return;
    if (state.status === 'failed') return;
    if (unsafeTools(messages)) { report(state, 'failed'); return; }
    if (state.claimed) {
      if (state.status !== 'attempted') report(state, 'failed');
      return;
    }
    if (!eligible(state.selection) || !isAvailabilityFailure(event.error)) { report(state, 'failed'); return; }
    // Claim before catalogue/switch awaits; concurrent callbacks cannot switch twice.
    state.claimed = true;
    report(state, 'attempted');
    try {
      const target = ref(state.selection.fallback.preference);
      if (!target || target.providerID !== state.primary.providerID || equal(target, state.primary)) { report(state, 'failed'); return; }
      const listed = await ctx.model.list();
      const catalogue = Array.isArray(listed) ? listed : listed?.data;
      const model = Array.isArray(catalogue) && catalogue.find(m => m.providerID === target.providerID && m.id === target.id);
      if (!model || model.enabled === false || (target.variant && !model.variants?.some(v => v.id === target.variant))) { report(state, 'failed'); return; }
      if (!await current(event, state)) { report(state, 'failed'); return; }
      await ctx.session.switchModel({ sessionID: event.sessionID, model: target });
      state.selected = target;
      if (!await current(event, state)) {
        report(state, 'failed', { lateMutation: true });
        // Best-effort compensation is not an atomic cancellation fence.
        await ctx.session.switchModel({ sessionID: event.sessionID, model: state.primary });
        return;
      }
      report(state, 'switched');
      event.decision = { retry: true, delay: 0 };
    } catch (error) {
      report(state, 'failed', { reason: String(error.message || error) });
      event.decision = { retry: false };
    }
  };
  try {
    registrations.push(await ctx.session.hook('experimental.model.resolve', async event => {
      if (event.kind !== 'primary') return;
      const state = await prepare(event);
      if (state) event.model = state.selected;
    }));
    registrations.push(await ctx.session.hook('context', async event => {
      const state = await prepare(event);
      if (state && !equal(event.model, state.selected)) throw new Error('Stage4 dispatch model mismatch');
    }));
    registrations.push(await ctx.session.hook('retry', retry));
  } catch (error) {
    disposed = true;
    for (const registration of registrations) await registration.dispose();
    throw error;
  }
  return async () => {
    disposed = true;
    for (const registration of registrations.splice(0)) await registration.dispose();
  };
}

module.exports = { isAvailabilityFailure, registerRuntimeFallback };
