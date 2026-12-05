'use strict';

// Test-only model: no claim that this reproduces an external application incident.
function createStore(clock, { guard = true } = {}) {
  let fence = 0;
  let current;
  let value = null;
  let version = 0;
  const outbox = [];
  return {
    acquire(owner, ttl) {
      current = Object.freeze({ owner, fence: ++fence, expires: clock() + ttl });
      return current;
    },
    expired(token) { return token.expires <= clock(); },
    write(token, next) {
      if (guard && (token !== current || token.expires <= clock())) {
        const error = new Error('Stale owner cannot mutate protected state');
        error.code = 'STALE_OWNER';
        throw error;
      }
      value = next;
      version += 1;
      outbox.push(next);
    },
    snapshot() { return { value, version, outbox: [...outbox] }; },
  };
}

module.exports = { createStore };
