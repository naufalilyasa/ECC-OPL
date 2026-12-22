'use strict';

/**
 * AGY-main dispatch helper.
 *
 * Antigravity CLI (AGY) as the main agent has no ECC prompt hook or external
 * dispatcher: this helper is the single CLI path it calls through its
 * run_command tool. It delegates resolution, admission, capability checks,
 * exact session verification, and privacy-safe logging to delegate-role.js.
 */

const fs = require('node:fs');
const path = require('node:path');
const { loadAgentConfig, resolveAgentConfig, AgentConfigError } = require('../lib/agent-config/resolver');
const {
  OPENCODE_TIMEOUT_MS,
  CODEBUDDY_TIMEOUT_MS,
  composeOpenCodeModel,
  parseOpenCodeStream,
  exportOpenCodeSession,
  delegateRole,
} = require('./delegate-role');

const CURRENT_RUNTIME = 'antigravity-cli';
const ROLE_RE = /^[a-z][a-z0-9-]*$/;

function parseFlags(argv) {
  const flags = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        index += 1;
      }
    } else {
      flags._.push(arg);
    }
  }
  return flags;
}

function resolveRoleForMain({ role, repository, env = process.env }) {
  const loaded = loadAgentConfig({ projectRoot: repository, env });
  const knownRoles = Object.keys(loaded.config.roles || {});
  return resolveAgentConfig({ role, currentRuntime: CURRENT_RUNTIME, knownRoles, projectRoot: repository, env });
}

function main(argv = process.argv.slice(2), deps = {}) {
  const flags = parseFlags(argv);
  let role = typeof flags.role === 'string' ? flags.role.trim() : '';
  let task = typeof flags.task === 'string' ? flags.task.trim() : '';
  if (!role && task) {
    const mention = /^@([a-z][a-z0-9-]*)\s+([\s\S]+)$/.exec(task);
    if (mention) {
      role = mention[1];
      task = mention[2].trim();
    }
  }
  const repository = path.resolve(typeof flags.repository === 'string' ? flags.repository : process.cwd());
  const session = typeof flags.session === 'string' ? flags.session.trim() : '';
  const trigger = typeof flags.trigger === 'string' ? flags.trigger.trim() : 'manual_helper';
  const emit = (result) => {
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return result.ok ? 0 : 1;
  };
  if (!role || !ROLE_RE.test(role)) return emit({ ok: false, code: 'CLI_USAGE', message: '--role (or a leading @role in --task) is required.' });
  if (!task) return emit({ ok: false, code: 'CLI_USAGE', message: '--task is required.' });
  if (!fs.existsSync(repository) || !fs.statSync(repository).isDirectory()) {
    return emit({ ok: false, code: 'REPOSITORY_INVALID', message: `Repository path "${repository}" is not a directory.` });
  }

  let precheck;
  try {
    precheck = resolveRoleForMain({ role, repository, env: deps.env });
  } catch (error) {
    if (error instanceof AgentConfigError) return emit({ ok: false, code: error.code, message: error.message });
    return emit({ ok: false, code: 'CONFIG_UNREADABLE', message: error.message });
  }

  const result = delegateRole(
    {
      role,
      task,
      repository,
      ...(session ? { sessionId: session } : {}),
      trigger,
      ...(typeof flags['work-item'] === 'string' ? { workItemId: flags['work-item'] } : {}),
    },
    {
      mainRuntime: CURRENT_RUNTIME,
      stateDir: deps.stateDir,
      run: deps.run,
      opencodeRun: deps.opencodeRun,
      codebuddyRun: deps.codebuddyRun,
      agyRun: deps.agyRun,
      herdrRun: deps.herdrRun,
      env: deps.env,
      logPath: deps.logPath,
      collectOccupants: deps.collectOccupants,
      resolveReservation: deps.resolveReservation,
    },
  );
  // Preserve historical helper check if resolver differed cleanly.
  if (!result.runtime && precheck) result.runtime = precheck.runtime;
  return emit(result);
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  CURRENT_RUNTIME,
  OPENCODE_TIMEOUT_MS,
  CODEBUDDY_TIMEOUT_MS,
  parseFlags,
  composeOpenCodeModel,
  parseOpenCodeStream,
  resolveRoleForMain,
  exportOpenCodeSession,
  main,
};
