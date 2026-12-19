'use strict';

/**
 * One runtime vocabulary for the routing decision layer, the canonical agent
 * configuration resolver, and the doctor capability probe.
 *
 * This module is intentionally dependency-free: the doctor must be able to
 * report a capability even when the heavier configuration closure (Ajv, the
 * schema validator) cannot load.
 */

const RUNTIMES = Object.freeze(['opencode', 'antigravity-cli', 'codebuddy-cli', 'freepi-cli']);

function isKnownRuntime(value) {
  return RUNTIMES.includes(value);
}

module.exports = { RUNTIMES, isKnownRuntime };
