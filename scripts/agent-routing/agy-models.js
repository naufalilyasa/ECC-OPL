'use strict';

/**
 * AGY model catalogue helper for ECC-owned managed dispatch.
 *
 * The frozen agy-bridge validates explicit models against `agy models`; the ECC
 * side needs the same fact before it authorizes a model in the execution
 * record. No model ids are hardcoded: the list comes from the bound AGY binary.
 */

const { spawnSync } = require('node:child_process');

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_BUFFER = 1024 * 1024;

function parseAgyModels(output) {
  const models = [];
  for (const raw of String(output || '').split('\n')) {
    const line = raw.trim().replace(/\s*\(current\)$/, '');
    if (!line || line.startsWith('Fetching')) continue;
    if (line.includes('\t')) {
      const [id, name] = line.split('\t').map(part => part.trim());
      if (id && !models.includes(id)) models.push(id);
      if (name && !models.includes(name)) models.push(name);
    } else if (!models.includes(line)) {
      models.push(line);
    }
  }
  return models;
}

function defaultRun(agyPath, timeoutMs) {
  return spawnSync(agyPath, ['models'], {
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: MAX_BUFFER,
    shell: false,
  });
}

function listAgyModels({ agyPath, run, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof agyPath !== 'string' || agyPath.trim() === '') {
    return {
      ok: false,
      code: 'ROUTING_MODEL_CATALOGUE_MISSING',
      message: 'The AGY binary path is required to list models.',
    };
  }
  let result;
  try {
    result = (run || defaultRun)(agyPath, timeoutMs);
  } catch (error) {
    return {
      ok: false,
      code: 'ROUTING_MODEL_CATALOGUE_MISSING',
      message: `agy models could not be executed: ${error.message}`,
    };
  }
  const status = result && (result.status !== undefined ? result.status : result.code);
  if (status !== 0) {
    return {
      ok: false,
      code: 'ROUTING_MODEL_CATALOGUE_MISSING',
      message: 'agy models did not complete successfully.',
    };
  }
  const models = parseAgyModels(result.stdout);
  if (models.length === 0) {
    return {
      ok: false,
      code: 'ROUTING_MODEL_CATALOGUE_MISSING',
      message: 'agy models returned no available models.',
    };
  }
  return { ok: true, models };
}

function validateAgyModel({ agyPath, model, run, timeoutMs } = {}) {
  if (model === null || model === undefined) {
    return { ok: true, requested: null, selected: null, models: null };
  }
  if (typeof model !== 'string' || model.trim() === '') {
    return {
      ok: false,
      code: 'ROUTING_MODEL_UNKNOWN',
      message: 'An explicit AGY model must be a non-empty string.',
      requested: model ?? null,
      selected: null,
    };
  }
  const listed = listAgyModels({ agyPath, run, timeoutMs });
  if (!listed.ok) return { ...listed, requested: model, selected: null };
  if (!listed.models.includes(model)) {
    return {
      ok: false,
      code: 'ROUTING_MODEL_UNKNOWN',
      message: `Model "${model}" is absent from agy models; refusing to spawn with an invalid --model.`,
      requested: model,
      selected: null,
      models: listed.models,
    };
  }
  return { ok: true, requested: model, selected: model, models: listed.models };
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  listAgyModels,
  parseAgyModels,
  validateAgyModel,
};
