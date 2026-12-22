#!/usr/bin/env node
'use strict';

/**
 * Lightweight, privacy-safe AGY native subagent observability hook.
 *
 * Designed for AGY `hooks.json` (`PreToolUse` / `PostToolUse` with matcher
 * `invoke_subagent`). Emits empty JSON `{}` on stdout so AGY's fail-open
 * protojson parser is never disrupted, and appends metadata-only records
 * (`DISPATCH_OBSERVED` / `EXECUTION_OBSERVED`) without prompt, response, file
 * contents, or secrets.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

function sha256Short(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex').slice(0, 12);
}

function defaultLogPath(env = process.env, homeDir = os.homedir()) {
  if (env && env.ECC_AGY_OBSERVE_LOG) return env.ECC_AGY_OBSERVE_LOG;
  const cfg = env && env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME
    : path.join(homeDir, '.config');
  return path.join(cfg, 'ecc-opl', 'agy-native-observe.log');
}

function buildObserveRecord(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const event = String(payload.hookEventName || '');
  const toolName = String(payload.toolCall?.name || '');
  if (!toolName) return null;
  const roleRaw = payload.toolCall?.args?.Role || payload.toolCall?.args?.role || payload.toolCall?.args?.TypeName || null;
  const provenance = event === 'PreToolUse'
    ? 'DISPATCH_OBSERVED'
    : (event === 'PostToolUse' ? 'EXECUTION_OBSERVED' : 'EXECUTOR_REPORTED');
  return {
    at: new Date().toISOString(),
    event,
    provenance,
    toolName,
    role: typeof roleRaw === 'string' && roleRaw.trim() !== '' ? roleRaw.trim().slice(0, 64) : null,
    stepIdx: Number.isInteger(payload.stepIdx) ? payload.stepIdx : null,
    conversationRef: payload.conversationId ? sha256Short(payload.conversationId) : null,
    repositoryRef: payload.cwd ? `${path.basename(payload.cwd)}:${sha256Short(payload.cwd)}` : null,
    hasError: typeof payload.error === 'string' && payload.error.trim() !== '',
  };
}

function recordHookPayload(stdinText, deps = {}) {
  let payload;
  try {
    payload = JSON.parse(String(stdinText || ''));
  } catch {
    return null;
  }
  const record = buildObserveRecord(payload);
  if (!record) return null;
  const logFile = deps.logPath || defaultLogPath(deps.env, deps.homeDir);
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
    fs.appendFileSync(logFile, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  } catch {
    // Non-blocking fail-open observability.
  }
  return record;
}

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { raw += chunk; });
  process.stdin.on('end', () => {
    recordHookPayload(raw);
    process.stdout.write('{}\n');
  });
}

module.exports = {
  buildObserveRecord,
  defaultLogPath,
  recordHookPayload,
};
