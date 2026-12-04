'use strict';

const { loadAgentConfig, validateEffectiveConfig } = require('./resolver');

function diagnoseAgentConfig(options = {}) {
  try {
    const loaded = loadAgentConfig(options);
    const validation = validateEffectiveConfig({ ...loaded,
      currentRuntime: options.currentRuntime || 'opencode', runtimeCatalog: options.runtimeCatalog });
    return { ...validation, sources: loaded.sources, warnings: loaded.warnings };
  } catch (error) {
    return { valid: false, authorizedToDispatch: false, diagnostics: [{
      severity: 'error', code: error.code || 'CONFIG_IO_ERROR', file: error.file || null,
      path: error.path || '', message: error.message,
    }], sources: [], warnings: [] };
  }
}

module.exports = { diagnoseAgentConfig };
