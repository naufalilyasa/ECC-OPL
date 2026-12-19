#!/usr/bin/env node
'use strict';
/**
 * AGY port helper.
 *
 * Rebuilds, as explicit auditable CLI steps, the host machinery that OpenCode
 * provides for ECC commands but AGY does not: workflow state + owner
 * confirmation tokens, per-section approval, a guarded write channel, the
 * deterministic humanizer gate, an isolated PoC sandbox, and an MCP stdio
 * bridge (AGY 1.6.1 does not declare MCP tools to the model).
 *
 * Every state file lives under <project>/.agy/ and every path is resolved and
 * checked to stay inside the project root. Nothing is approved implicitly:
 * a token that does not match the exact digest is refused.
 *
 * Subcommands:
 *   plan-arm      --project <dir> --plan <file>
 *   plan-approve  --project <dir> --token "CONFIRM PLAN <sha256>"
 *   plan-status   --project <dir>
 *   plan-gate     --project <dir>          (exit 2 until the plan is approved)
 *   section-start --project <dir> --artifact <file>
 *   section-approve --project <dir> --slug <slug> --section <n> --token "CONFIRM SECTION <n>"
 *   section-status  --project <dir> --slug <slug>
 *   write-propose --project <dir> --path <file> --content <file>
 *   write-apply   --project <dir> --id <id> --token "APPROVE WRITE <sha256>"
 *   humanize-check --text <text> | --file <file>
 *   sandbox-run   --project <dir> --command <cmd> [--timeout <seconds>]
 *   mcp-list      --command <argv json or string>
 *   mcp-call      --command <argv json or string> --tool <name> [--args <json>]
 *   canvas-open   --project <dir> --artifact <file> [--slug <slug>] [--port <port>]
 *   canvas-status --project <dir> --slug <slug>
 *   canvas-gate   --project <dir> --slug <slug>   (exit 2 while pending/rejected/open annotations)
 *   canvas-stop   --project <dir> --slug <slug>
 *   harness-start --project <dir> --kind security|refactor --target <file>
 *   harness-record --project <dir> --id <id> --phase <phase> --actor <actor> --status ok|fail [--evidence <file>] [--summary <text>]
 *   harness-verdict --project <dir> --id <id>
 *   harness-status  --project <dir> --id <id>
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const HUMANIZER_LINT = path.join(os.homedir(), '.config', 'opencode', 'skills', 'humanizer-lint', 'scripts', 'analyze.mjs');

function fail(message, code = 2) {
  process.stdout.write(`REFUSED: ${message}\n`);
  process.exit(code);
}

function parse(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) fail(`unexpected argument ${arg}`);
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

function projectRoot(dir) {
  if (!dir || typeof dir !== 'string') fail('--project is required');
  const resolved = fs.realpathSync(path.resolve(dir));
  if (!fs.statSync(resolved).isDirectory()) fail(`project is not a directory: ${resolved}`);
  return resolved;
}

function inside(root, target) {
  const resolved = path.resolve(target);
  const relative = path.relative(root, resolved);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function requireInside(root, target, label) {
  if (!inside(root, target)) fail(`${label} escapes the project root: ${path.resolve(target)}`);
  return path.resolve(target);
}

// Path flags are interpreted relative to --project, not the process cwd, so a
// command can target another project from anywhere (for example an AGY pane
// whose cwd is the repository while --project points at a test project).
function projectPath(root, target, label) {
  if (!target || target === true) fail(`${label} is required`);
  const value = String(target);
  return requireInside(root, path.isAbsolute(value) ? value : path.resolve(root, value), label);
}

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function sha256File(file) {
  return sha256(fs.readFileSync(file));
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== null) return fallback;
    throw error;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

function stateFile(root) {
  return path.join(root, '.agy', 'workflows', 'active.json');
}

function armPlan(flags) {
  const root = projectRoot(flags.project);
  const plan = projectPath(root, flags.plan, '--plan');
  if (!fs.existsSync(plan) || !fs.statSync(plan).isFile()) fail(`plan not found: ${plan}`);
  const digest = sha256File(plan);
  const state = {
    workflow: 'plan',
    phase: 'awaiting-approval',
    plan: { path: path.relative(root, plan), sha256: digest },
    gates: { approved: false },
    armedAt: new Date().toISOString(),
  };
  writeJson(stateFile(root), state);
  process.stdout.write(`ARMED plan=${state.plan.path} sha256=${digest} phase=${state.phase} approved=false\n`);
  process.stdout.write(`CONFIRM TOKEN REQUIRED: CONFIRM PLAN ${digest}\n`);
}

function approvePlan(flags) {
  const root = projectRoot(flags.project);
  const file = stateFile(root);
  const state = readJson(file);
  if (!state || state.workflow !== 'plan') fail('no armed plan workflow');
  if (state.phase !== 'awaiting-approval') fail(`plan workflow is ${state.phase}, not awaiting-approval`);
  const expected = `CONFIRM PLAN ${state.plan.sha256}`;
  if (flags.token !== expected) fail(`token does not match the plan digest (expected: ${expected})`);
  state.gates.approved = true;
  state.phase = 'approved';
  state.approvedAt = new Date().toISOString();
  writeJson(file, state);
  process.stdout.write(`APPROVED plan=${state.plan.path} sha256=${state.plan.sha256}\n`);
}

function planStatus(flags) {
  const root = projectRoot(flags.project);
  const state = readJson(stateFile(root), null);
  process.stdout.write(state ? JSON.stringify(state, null, 2) + '\n' : 'NO_ACTIVE_PLAN\n');
}

function planGate(flags) {
  const root = projectRoot(flags.project);
  const state = readJson(stateFile(root), null);
  if (!state || state.workflow !== 'plan') fail('no armed plan workflow', 3);
  if (!state.gates || state.gates.approved !== true) {
    process.stdout.write(`PLAN GATE CLOSED phase=${state.phase} approved=false plan=${state.plan.path}\n`);
    process.exit(2);
  }
  process.stdout.write(`PLAN GATE OPEN plan=${state.plan.path} sha256=${state.plan.sha256}\n`);
}

function splitSections(markdown) {
  const lines = markdown.split('\n');
  const sections = [];
  let current = null;
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (current) sections.push(current);
      current = { title: line.replace(/^##\s+/, '').trim(), lines: [line] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) sections.push(current);
  return sections.map((section, index) => ({ index: index + 1, title: section.title, bytes: section.lines.join('\n').length }));
}

function sectionStatePath(root, slug) {
  return path.join(root, '.agy', 'approvals', `${slug}.json`);
}

function startSections(flags) {
  const root = projectRoot(flags.project);
  const artifact = projectPath(root, flags.artifact, '--artifact');
  if (!fs.existsSync(artifact)) fail(`artifact not found: ${artifact}`);
  const content = fs.readFileSync(artifact, 'utf8');
  const slug = path.basename(artifact).replace(/\.[^.]+$/, '');
  const state = {
    artifact: path.relative(root, artifact),
    sha256: sha256(content),
    sections: splitSections(content).map(section => ({ ...section, status: 'pending' })),
    startedAt: new Date().toISOString(),
  };
  writeJson(sectionStatePath(root, slug), state);
  process.stdout.write(`STARTED slug=${slug} sections=${state.sections.length}\n`);
  for (const section of state.sections) process.stdout.write(`  ${section.index}. ${section.title} (${section.bytes} bytes) pending\n`);
}

function approveSection(flags) {
  const root = projectRoot(flags.project);
  if (!flags.slug) fail('--slug is required');
  const file = sectionStatePath(root, flags.slug);
  const state = readJson(file);
  if (!state) fail(`no section plan for slug ${flags.slug}`);
  const index = Number(flags.section);
  const section = state.sections.find(entry => entry.index === index);
  if (!section) fail(`section ${flags.section} does not exist`);
  const expected = `CONFIRM SECTION ${index}`;
  if (flags.token !== expected) fail(`token does not match (expected: ${expected})`);
  if (section.status === 'approved') fail(`section ${index} is already approved`);
  section.status = 'approved';
  section.approvedAt = new Date().toISOString();
  writeJson(file, state);
  const remaining = state.sections.filter(entry => entry.status !== 'approved').length;
  process.stdout.write(`APPROVED ${flags.slug} section ${index} "${section.title}" remaining=${remaining}\n`);
}

function sectionStatus(flags) {
  const root = projectRoot(flags.project);
  if (!flags.slug) fail('--slug is required');
  const state = readJson(sectionStatePath(root, flags.slug), null);
  process.stdout.write(state ? JSON.stringify(state, null, 2) + '\n' : 'NO_SECTION_PLAN\n');
}

function simpleDiff(oldText, newText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-port-diff-'));
  const before = path.join(dir, 'before');
  const after = path.join(dir, 'after');
  fs.writeFileSync(before, oldText);
  fs.writeFileSync(after, newText);
  const result = spawnSync('diff', ['-u', before, after], { encoding: 'utf8' });
  return (result.stdout || '').split('\n').slice(2).join('\n');
}

function proposeWrite(flags) {
  const root = projectRoot(flags.project);
  const target = projectPath(root, flags.path, '--path');
  const contentFile = projectPath(root, flags.content, '--content');
  if (!fs.existsSync(contentFile)) fail(`content file not found: ${contentFile}`);
  const newContent = fs.readFileSync(contentFile);
  const exists = fs.existsSync(target);
  if (exists && !fs.statSync(target).isFile()) fail(`target is not a regular file: ${target}`);
  const baseContent = exists ? fs.readFileSync(target) : Buffer.alloc(0);
  const newSha = sha256(newContent);
  const id = newSha.slice(0, 12);
  const proposal = {
    id,
    path: path.relative(root, target),
    baseExists: exists,
    baseSha256: exists ? sha256(baseContent) : null,
    newSha256: newSha,
    diff: simpleDiff(baseContent.toString('utf8'), newContent.toString('utf8')),
    newContentBase64: newContent.toString('base64'),
    createdAt: new Date().toISOString(),
  };
  const file = path.join(root, '.agy', 'guarded', `${id}.json`);
  writeJson(file, proposal);
  process.stdout.write(proposal.diff + '\n');
  process.stdout.write(`PROPOSED id=${id} path=${proposal.path} newSha256=${newSha}\n`);
  process.stdout.write(`CONFIRM TOKEN REQUIRED: APPROVE WRITE ${newSha}\n`);
}

function applyWrite(flags) {
  const root = projectRoot(flags.project);
  if (!flags.id) fail('--id is required');
  const file = path.join(root, '.agy', 'guarded', `${flags.id}.json`);
  const proposal = readJson(file, null);
  if (!proposal) fail(`no proposal ${flags.id}`);
  const expected = `APPROVE WRITE ${proposal.newSha256}`;
  if (flags.token !== expected) fail(`token does not match the proposal digest (expected: ${expected})`);
  const target = requireInside(root, path.join(root, proposal.path), 'proposal path');
  if (fs.existsSync(target)) {
    if (!proposal.baseExists) fail(`target appeared after proposal: ${target}`);
    if (sha256File(target) !== proposal.baseSha256) fail(`target changed after proposal: ${target}`);
  } else if (proposal.baseExists) {
    fail(`target disappeared after proposal: ${target}`);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, Buffer.from(proposal.newContentBase64, 'base64'));
  fs.renameSync(tmp, target);
  process.stdout.write(`WROTE ${proposal.path} sha256=${proposal.newSha256}\n`);
}

function humanizeCheck(flags) {
  let text = flags.text;
  if (flags.file) {
    const file = path.resolve(flags.file);
    if (!fs.existsSync(file)) fail(`file not found: ${file}`);
    text = fs.readFileSync(file, 'utf8');
  }
  if (typeof text !== 'string') fail('--text or --file is required');
  const result = spawnSync('node', [HUMANIZER_LINT, '--stdin', '--lang', 'auto', '--json'], {
    input: text,
    encoding: 'utf8',
    timeout: 120000,
  });
  let parsed = null;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    fail(`humanizer-lint did not return JSON (exit ${result.status}): ${(result.stderr || result.stdout || '').slice(0, 200)}`);
  }
  const failed = parsed.failedGates || (parsed.gates || []).filter(gate => gate.status === 'FAIL').map(gate => gate.id);
  process.stdout.write(JSON.stringify({ status: parsed.status, failedGates: failed, score: parsed.score }, null, 2) + '\n');
  if (parsed.status !== 'PASS') process.exit(1);
}

function sandboxProfile(writable) {
  // Reads stay open (the process must load its own runtime and may read the
  // target); writes are confined to one throwaway directory and the network is
  // denied by the default-deny policy. That is the isolation the PoC needs.
  return [
    '(version 1)',
    '(deny default)',
    '(allow process*)',
    '(allow file-read*)',
    '(allow sysctl-read)',
    '(allow mach-lookup)',
    `(allow file-write* (subpath "${writable}"))`,
    '(allow file-write-data (literal "/dev/null"))',
  ].join('\n');
}

function sandboxRun(flags) {
  const root = projectRoot(flags.project);
  if (!flags.command) fail('--command is required');
  const timeout = Number(flags.timeout || 30);
  const writable = fs.mkdtempSync(path.join(root, '.agy', 'sandbox-'));
  const profile = sandboxProfile(writable);
  const profileFile = path.join(writable, 'profile.sb');
  fs.writeFileSync(profileFile, profile);
  const started = Date.now();
  const result = spawnSync('sandbox-exec', ['-f', profileFile, '/bin/sh', '-c', flags.command], {
    cwd: root,
    encoding: 'utf8',
    timeout: timeout * 1000,
    env: { ...process.env, AGY_SANDBOX_DIR: writable },
  });
  const report = {
    command: flags.command,
    exit: result.status,
    signal: result.signal || null,
    durationMs: Date.now() - started,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
    writableDir: path.relative(root, writable),
    profile: profileFile,
  };
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

function serverArgv(value) {
  if (!value || value === true) fail('--command is required');
  let argv;
  try {
    const parsed = JSON.parse(value);
    argv = Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    argv = null;
  }
  if (!argv) argv = value.split(' ').filter(Boolean);
  if (!argv.length) fail('empty --command');
  return argv;
}

function mcpSession(value, action) {
  const argv = serverArgv(value);
  return new Promise(resolve => {
    const child = spawn(argv[0], argv.slice(1), { stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    let buffer = '';
    let settled = false;
    const messages = [];
    const finish = report => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      process.stdout.write(JSON.stringify(report, null, 2) + '\n');
      resolve();
    };
    const timer = setTimeout(() => finish({ ok: false, code: 'MCP_TIMEOUT', lines: messages }), 90000);
    child.on('error', error => {
      clearTimeout(timer);
      finish({ ok: false, code: 'MCP_SPAWN_FAILED', message: error.message });
    });
    child.stdout.on('data', chunk => {
      buffer += chunk.toString();
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          messages.push({ banner: line.slice(0, 120) });
          continue;
        }
        messages.push(message);
        if (message.id === 1) {
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
          if (action.list) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
          if (action.call) {
            child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: action.call.tool, arguments: action.call.args } }) + '\n');
          }
        }
        if (message.id === 2 || message.id === 3) {
          clearTimeout(timer);
          finish({ ok: !message.error, response: message });
        }
      }
    });
    child.stdin.write(JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'agy-port-helper', version: '1' } },
    }) + '\n');
  });
}

function mcpList(flags) {
  return mcpSession(flags.command, { list: true });
}

function mcpCall(flags) {
  if (!flags.tool) fail('--tool is required');
  let args = {};
  if (flags.args) {
    try {
      args = JSON.parse(flags.args);
    } catch (error) {
      fail(`--args is not JSON: ${error.message}`);
    }
  }
  return mcpSession(flags.command, { call: { tool: flags.tool, args } });
}

function canvasStatePath(root, slug) {
  return path.join(root, '.agy', 'canvas', `${slug}.json`);
}

function canvasRead(root, slug) {
  return readJson(canvasStatePath(root, slug), null);
}

function canvasSlug(flags, root) {
  if (flags.slug) return String(flags.slug);
  if (!flags.artifact) fail('--slug or --artifact is required');
  return path.basename(String(flags.artifact)).replace(/\.[^.]+$/, '');
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function canvasOpen(flags) {
  const root = projectRoot(flags.project);
  if (!flags.artifact) fail('--artifact is required');
  const artifact = projectPath(root, flags.artifact, '--artifact');
  if (!fs.existsSync(artifact) || !fs.statSync(artifact).isFile()) fail(`artifact not found: ${artifact}`);
  const content = fs.readFileSync(artifact, 'utf8');
  const slug = canvasSlug(flags, root);
  const state = {
    slug,
    artifact: path.relative(root, artifact),
    sha256: sha256(content),
    port: null,
    pid: null,
    url: null,
    createdAt: new Date().toISOString(),
    sections: splitSections(content).map(section => ({ ...section, status: 'pending', comment: null, decidedAt: null })),
  };
  writeJson(canvasStatePath(root, slug), state);
  const serverPath = path.join(__dirname, 'agy-canvas-server.js');
  const child = spawn(process.execPath, [serverPath, '--project', root, '--slug', slug, '--port', flags.port ? String(flags.port) : '0'], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  for (let attempt = 0; attempt < 50; attempt += 1) {
    sleepMs(100);
    const current = canvasRead(root, slug);
    if (current && current.url) {
      process.stdout.write(`CANVAS ${slug} url=${current.url} sections=${current.sections.length} pid=${current.pid}\n`);
      return;
    }
  }
  fail('canvas server did not start within 5s');
}

function canvasStatus(flags) {
  const root = projectRoot(flags.project);
  const slug = canvasSlug(flags, root);
  const state = canvasRead(root, slug);
  if (!state) fail(`no canvas state for ${slug}`);
  const open = state.sections
    .flatMap(section => (section.annotations || []).filter(annotation => annotation.status !== 'resolved')
      .map(annotation => `${section.index}:${annotation.id}`));
  process.stdout.write(`ANNOTATIONS OPEN ${open.length}: ${open.join(',') || '-'}\n`);
  process.stdout.write(JSON.stringify(state, null, 2) + '\n');
}

function canvasGate(flags) {
  const root = projectRoot(flags.project);
  const slug = canvasSlug(flags, root);
  const state = canvasRead(root, slug);
  if (!state) fail(`no canvas state for ${slug}`);
  const pending = state.sections.filter(section => section.status === 'pending').map(section => section.index);
  const rejected = state.sections.filter(section => section.status === 'rejected').map(section => section.index);
  // Rule: a section with an unresolved annotation is not cleanly approved, even
  // when its decision is approve. The gate stays closed until every annotation
  // is resolved (owner resolved it in the canvas page).
  const annotations = state.sections
    .flatMap(section => (section.annotations || []).filter(annotation => annotation.status !== 'resolved')
      .map(annotation => `${section.index}:${annotation.id}`));
  if (pending.length || rejected.length || annotations.length) {
    process.stdout.write(`GATE CLOSED slug=${slug} pending=[${pending.join(',')}] rejected=[${rejected.join(',')}] annotations=[${annotations.join(',')}]\n`);
    process.exit(2);
  }
  process.stdout.write(`GATE OPEN slug=${slug} sections=${state.sections.length} all approved, no open annotations\n`);
}

function canvasStop(flags) {
  const root = projectRoot(flags.project);
  const slug = canvasSlug(flags, root);
  const state = canvasRead(root, slug);
  if (!state) fail(`no canvas state for ${slug}`);
  if (!state.pid) fail(`no server pid recorded for ${slug}`);
  try {
    process.kill(state.pid, 'SIGTERM');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
  state.pid = null;
  state.url = null;
  writeJson(canvasStatePath(root, slug), state);
  process.stdout.write(`CANVAS STOPPED ${slug}\n`);
}

function harnessPath(root, id) {
  return path.join(root, '.agy', 'harness', `${id}.json`);
}

function harnessStart(flags) {
  const root = projectRoot(flags.project);
  const kind = flags.kind;
  if (kind !== 'security' && kind !== 'refactor') fail('--kind must be security or refactor');
  const target = projectPath(root, flags.target, '--target');
  if (!fs.existsSync(target)) fail(`target not found: ${target}`);
  const id = `${kind}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const state = {
    id,
    kind,
    target: path.relative(root, target),
    createdAt: new Date().toISOString(),
    phases: {},
    verdict: null,
  };
  writeJson(harnessPath(root, id), state);
  process.stdout.write(`HARNESS ${id} kind=${kind} target=${state.target}\n`);
}

function harnessRecord(flags) {
  const root = projectRoot(flags.project);
  if (!flags.id) fail('--id is required');
  const state = readJson(harnessPath(root, flags.id));
  if (!state) fail(`no harness ${flags.id}`);
  const phase = String(flags.phase || '');
  if (!['hunt', 'verify', 'propose', 'write', 'test'].includes(phase)) fail(`unknown phase ${phase}`);
  if (!flags.actor) fail('--actor is required');
  if (flags.status !== 'ok' && flags.status !== 'fail') fail('--status must be ok or fail');
  let evidence = null;
  if (flags.evidence) {
    evidence = projectPath(root, flags.evidence, '--evidence');
    if (!fs.existsSync(evidence)) fail(`evidence not found: ${evidence}`);
    evidence = path.relative(root, evidence);
  }
  state.phases[phase] = {
    actor: String(flags.actor),
    status: flags.status,
    summary: typeof flags.summary === 'string' ? flags.summary : '',
    evidence,
    at: new Date().toISOString(),
  };
  writeJson(harnessPath(root, flags.id), state);
  process.stdout.write(`RECORDED ${flags.id} phase=${phase} actor=${flags.actor} status=${flags.status}${evidence ? ` evidence=${evidence}` : ''}\n`);
}

function harnessVerdict(flags) {
  const root = projectRoot(flags.project);
  if (!flags.id) fail('--id is required');
  const state = readJson(harnessPath(root, flags.id));
  if (!state) fail(`no harness ${flags.id}`);
  const missing = [];
  const phases = state.phases;
  const need = (name, reason) => {
    if (!phases[name] || phases[name].status !== 'ok') missing.push(`${name}: ${reason}`);
  };
  if (state.kind === 'security') {
    need('hunt', 'hunter finding is required');
    need('verify', 'independent verifier result is required');
    if (phases.hunt && phases.verify && phases.hunt.actor === phases.verify.actor) {
      missing.push('verify: the verifier must not be the hunter (same actor)');
    }
    if (!phases.hunt || !phases.hunt.evidence) missing.push('hunt: evidence file is required');
  } else {
    need('propose', 'worker proposal is required');
    need('write', 'guarded write result is required');
    need('test', 'post-write test result is required');
    if (!phases.propose || !phases.propose.evidence) missing.push('propose: proposal path is required');
  }
  if (missing.length) {
    state.verdict = 'BLOCKED';
    writeJson(harnessPath(root, flags.id), state);
    process.stdout.write(`VERDICT BLOCKED ${flags.id}\n- ${missing.join('\n- ')}\n`);
    process.exit(2);
  }
  state.verdict = 'VERIFIED';
  state.verdictAt = new Date().toISOString();
  writeJson(harnessPath(root, flags.id), state);
  process.stdout.write(`VERDICT VERIFIED ${flags.id} kind=${state.kind}\n`);
}

function harnessStatus(flags) {
  const root = projectRoot(flags.project);
  if (!flags.id) fail('--id is required');
  const state = readJson(harnessPath(root, flags.id), null);
  process.stdout.write(state ? JSON.stringify(state, null, 2) + '\n' : 'NO_HARNESS\n');
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parse(rest);
  switch (command) {
    case 'plan-arm': return armPlan(flags);
    case 'plan-approve': return approvePlan(flags);
    case 'plan-status': return planStatus(flags);
    case 'plan-gate': return planGate(flags);
    case 'section-start': return startSections(flags);
    case 'section-approve': return approveSection(flags);
    case 'section-status': return sectionStatus(flags);
    case 'write-propose': return proposeWrite(flags);
    case 'write-apply': return applyWrite(flags);
    case 'humanize-check': return humanizeCheck(flags);
    case 'sandbox-run': return sandboxRun(flags);
    case 'mcp-list': return mcpList(flags);
    case 'mcp-call': return mcpCall(flags);
    case 'canvas-open': return canvasOpen(flags);
    case 'canvas-status': return canvasStatus(flags);
    case 'canvas-gate': return canvasGate(flags);
    case 'canvas-stop': return canvasStop(flags);
    case 'harness-start': return harnessStart(flags);
    case 'harness-record': return harnessRecord(flags);
    case 'harness-verdict': return harnessVerdict(flags);
    case 'harness-status': return harnessStatus(flags);
    default:
      fail(`unknown subcommand ${command || '(none)'}`, 64);
  }
}

main();
