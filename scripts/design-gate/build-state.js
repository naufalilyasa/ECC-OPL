'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const STATE_REL = path.join('.ecc-opl', 'design-gate', 'build-state.json');

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

function sha256String(str) {
  return sha256Buffer(Buffer.from(String(str), 'utf8'));
}

function resolveBuildStatePath(projectRoot) {
  return path.join(path.resolve(projectRoot), STATE_REL);
}

function createEmptyBuildState(projectRoot) {
  return {
    schemaVersion: 1,
    projectRoot: path.resolve(projectRoot),
    storagePolicy: {
      tracked: ['DESIGN.md', 'docs/design/', 'AMENDMENTS.md', 'docs/design/component-registry.json', 'docs/design/baselines/'],
      gitignoredEvidence: ['.ecc-opl/design-gate/', '.ecc-opl/amendments/'],
    },
    contract: null,
    patternMapping: null,
    sections: {},
    amendments: [],
    baselines: {},
    updatedAt: new Date().toISOString(),
  };
}

function loadBuildState(projectRoot) {
  const filePath = resolveBuildStatePath(projectRoot);
  if (!fs.existsSync(filePath)) {
    return createEmptyBuildState(projectRoot);
  }
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return {
    ...createEmptyBuildState(projectRoot),
    ...parsed,
    sections: { ...(parsed.sections || {}) },
    amendments: Array.isArray(parsed.amendments) ? [...parsed.amendments] : [],
    baselines: { ...(parsed.baselines || {}) },
  };
}

function saveBuildState(projectRoot, nextState) {
  const filePath = resolveBuildStatePath(projectRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const payload = {
    ...nextState,
    projectRoot: path.resolve(projectRoot),
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return { filePath, state: payload };
}

module.exports = {
  STATE_REL,
  sha256Buffer,
  sha256File,
  sha256String,
  resolveBuildStatePath,
  createEmptyBuildState,
  loadBuildState,
  saveBuildState,
};
