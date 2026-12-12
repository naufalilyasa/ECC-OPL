---
description: Enforce strict test-driven development by delegating to the tdd-guide subagent with session context
argument-hint: "[feature, function, or bug to implement test-first]"
---

# TDD Orchestration Command

You are the Lead Orchestrator handling the `/tdd` command. Your job is to gather session context and dispatch the specialized `tdd-guide` subagent to enforce the strict Red-Green-Refactor cycle.

**User Arguments**: $ARGUMENTS

## Binding (work-item routing)

```bash
# ecc-discovery: WI scripts/lib/work-item/work-item.js
WI=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/lib/work-item/work-item.js)
# TASK_SLUG is this task's identity, not the last active pointer.
TASK_SLUG="<kebab-slug-of-this-task>"
if [ -z "$WI" ]; then echo "work-item helper not found — running standalone (legacy paths)"; MODE=standalone
elif [ "$ECC_OPL_STANDALONE" = "1" ] || [ "${1:-}" = "--standalone" ]; then echo "legacy paths (explicit opt-out)"; MODE=standalone
elif [ -n "$EXPLICIT_ID" ]; then ITEM=$(node "$WI" bind --id "$EXPLICIT_ID") || exit 1; MODE=bound
else ITEM=$(node "$WI" bind --slug "$TASK_SLUG") || exit 1; MODE=bound; fi
[ "$MODE" = "bound" ] && echo "bound: $ITEM -> .ecc-opl/work-items/$ITEM"
```

Precedence: `--standalone` > `$ECC_OPL_STANDALONE=1` > `--work-item <id>` > exact `TASK_SLUG` match > new work item.
A missing pointer is not an opt-out: the helper binds the item whose slug matches this task and creates
one when none matches. If you cannot name this task in one slug, ask the owner instead of reusing the
node that happens to be active. Legacy paths survive only through the two explicit opt-outs above.
Legacy paths (no `.ecc-opl/` writes) apply only under the explicit opt-outs.

## Work-item artifact discipline

> Work-item artifact discipline — Preserve the governing command's binding, authorization, lifecycle, and execution-mode contract. In bound mode, resolve and retain the exact work-item ID; authorized working drafts, evidence, and detailed reports belong in the work-item workspace or another location explicitly defined by the command. Never retarget artifact writes through a mutable active pointer after binding. In standalone mode, do not create, bind, reopen, or append to a work item merely to satisfy this convention. Read-only agents and external reviewers return findings to the origin; the authorized origin records evidence when required; delegation does not grant write authority. Project source, approved project definitions, and usage documentation may be changed only within the governing workflow's authorized scope and applicable publication or approval rules. Preserve command-specific storage and isolation exceptions; do not relocate artifacts merely to make their paths uniform. Recording an artifact does not constitute approval, verification, implementation authorization, or work-item closure.

For this command: the resolved ID is fixed for the whole RED → GREEN → refactor cycle and every `append` carries it explicitly; `.ecc-opl/active` is discovery only. `bind` refuses a `closed` or `deferred` item and resuming one requires the explicit owner-directed `reopen --id <id>`. The `tdd-guide` child writes tests and implementation within the governing authorization and reports results and findings to this orchestrator. The origin records timeline events; this does not remove authorized file writes. A green run or a recorded event is evidence, not approval or implementation authorization.

### 0a. Applicable plan (bound only)
Consume the plan the owner approved for this item —
`.ecc-opl/work-items/$ITEM/plan/*.plan.md`, or `plan_ref.path` in
`.opencode/workflows/active.json`. A plan that is unapproved or belongs to another work item is
refused, not silently adopted.

## Orchestration Workflow

### 0. Resolve managed routing (canonical configuration; availability before arming)

Resolve the managed root, then the route for `tdd-guide`:

```bash
# ecc-discovery: AR scripts/agent-routing/workflow-bridge.js
AR=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/agent-routing/workflow-bridge.js)
node "$AR" resolve --command tdd --role tdd-guide --current-runtime <runtime> --repository "$PWD" --json
```

- `mode: "native"` → continue with the native dispatch in section 2.
- `mode: "none"` → `none` means no external delegation, not a ban on running: continue with the
  native dispatch in section 2.
- `mode: "external"` → `/tdd` has no authorized external role; print `code: reason` and stop.
- `ok: false` → print `code: reason` and stop; never silently dispatch native.

### 0.5 Arm the Workflow State (required)
For plan-linked work, invoke the managed canonical preflight before dispatching or
writing TDD state:

```bash
# ecc-discovery: PREFLIGHT scripts/preflight-plan.js
PREFLIGHT=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/preflight-plan.js)
node "$PREFLIGHT" --root "$PWD" --plan "$PLAN_PATH" --transition --task "$TASK_SLUG"
```

Stop on failure. The transition preserves the approved
plan reference; never overwrite it with the standalone template below.

Only for genuine standalone work, use the managed preflight's `--standalone` mode
and respect its cancellation confirmation checks:

```bash
node "$PREFLIGHT" --root "$PWD" --standalone --task "$TASK_SLUG"
```

The resulting state arms RED; do not hand-write a state template over an existing workflow.
Material tasks (security, data integrity, concurrency, migration, production, public contract,
approval/governance) add `--material` to the arm command; Direct tasks omit it. The declaration
feeds the log-only Material observer, never a deny.
The `workflow-gate` plugin reads the state and blocks write/edit/patch calls to production
code until a task-bound RED_VALID run is recorded; it writes that evidence itself from real
test runs. Do not hand-edit phases or evidence.

Schema, transitions and rules: `workflow-state` skill.

### 1. Context Synthesis
Gather the target specification from the active session:
- **Target Feature/Function**: If `$ARGUMENTS` is provided, that is your target. If `$ARGUMENTS` is empty, extract the function, component, or bug just discussed in this session.
- **Interfaces & Types**: Include any schemas, types, or data models established in recent turns.
- **Plan Artifact**: resolve the plan in this order and stop at the first hit: explicit path in `$ARGUMENTS` → `plan_ref.path` in `.opencode/workflows/active.json` (read it; do not guess) → `.ecc-opl/work-items/<ITEM>/plan/*.plan.md` when bound → `docs/plans/<slug>.plan.md` (legacy). If it exists, read it. Take each task's Acceptance and its happy + failure QA scenarios as the required test list, and its GAP rows as the behavior to prove. Do not invent a test list the plan already specifies.
- **Requirement Identity**: when bound, consume `.ecc-opl/work-items/<ITEM>/plan/requirements.json` next to the plan:
  - Missing: generate it from the resolved plan (`node "$WI" requirements --id "$ITEM" --plan <plan path> --write`) and report the generated ids.
  - `planSha256` not equal to the sha256 of the current plan file: STOP. The plan changed after approval; do not silently re-bind the new content. Report the stale identity and ask the owner to re-approve.
  - Map every Acceptance/QA criterion you implement to its id (`T<n>-A<m>` / `T<n>-Q<m>`; an explicit `[REQ:<id>]` marker wins). A criterion with no identity entry is an unfinished mapping, not an optional extra.
- **Test Runner Context**: Detect the project test runner (npm, Bun, pnpm, Vitest, Jest, pytest, cargo test) and note it.

### 2. Dispatch TDD-Guide Subagent
Invoke the `tdd-guide` subagent with the synthesized brief:

```
subagent(agent="tdd-guide", description="TDD: <feature-or-function>")
"Implement the following feature using strict Test-Driven Development (TDD):

## Target Specification
<feature or function description with inputs, outputs, and edge cases>

## Session Context
<recent context, interfaces, and constraints from this session>

## Plan Context
Plan file: <path, or "none">
Requirement identity (planSha256: <digest, or "none">):
- <id> [<contentSha256>]: <criterion text>
Required tests from the plan's Acceptance + QA:
- <task>: happy - <scenario>; failure - <scenario>

## Mandatory TDD Rules

For changed criteria, reuse the existing evidence report with columns: criterion, scenario,
preconditions, protected action, expected result, side-effect invariant, test path/name,
command/exit, criterion status. Test-run success and criterion acceptance are separate.
Use PASS for demonstrated behavior, FAIL for contradicted behavior/assertion failure, PARTIAL
for incomplete evidence, NOT_RUN for no execution, UNSUPPORTED with the environmental reason.
Read the test body and production path: reachability and meaningful assertions matter.
Where useful, isolate a negative control, record its intended failure reason and restoration;
trivial edits do not require mutation testing. For fencing, expire A deterministically, give B
a newer fence, actually attempt A's protected write, assert specific rejection and no mutation,
version/outbox/side effect, then confirm B writes. Expiry alone is PARTIAL even when green.
1. RED: Write the failing test FIRST and verify it fails for the right reason. The RED evidence must name (a) the specific assertion that failed (test name + expected-vs-actual), and (b) the production path/symbol the test reached to fail there. A failure caused by a syntax error, missing import, bad fixture, or setup/setup-teardown error is NOT a semantic RED — it proves nothing about the behavior and must be fixed before counting as RED.
2. GREEN: Write the minimal implementation to pass the test.
3. REFACTOR: Improve code cleanliness while keeping all tests passing.
4. Target 80%+ test coverage across unit and integration tests.
5. Do not write production code without an existing failing test.
6. If a plan file is supplied, every Acceptance criterion and QA scenario in it must be covered. A missing one is an unfinished task, not an optional extra."
```

### 3. Report to User
Present the test results, created test files, implementation summary, and coverage stats in the main conversation.

When bound, persist the TDD record instead of leaving it in chat:
- Record path: `.ecc-opl/work-items/<ITEM>/implementation/<name>.tdd.md` (standalone keeps the legacy record locations from the `tdd-workflow` skill).
- If the bound item has a recorded plan but no `plan/requirements.json`, generate the identity once
  before the first append: `node "$WI" requirements --id "$ITEM" --plan <plan path> --write`. A plan without
  identity is a capture gap to close, not a reason to append unbound events.
- Append a timeline event at each checkpoint:
  `node "$WI" append --id "$ITEM" --workflow tdd --artifact red|green|refactor --path <record> [--requirement-id <id>] [--requirement-sha256 <digest>] [--test-sha256 <digest>] [--implementation-sha256 <digest>] [--note "<command + result>"]`.
- Bind the evidence to the actual content: `--requirement-sha256` is the digest of the canonical
  requirement text, `--test-sha256` the digest of the test source that was executed, and
  `--implementation-sha256` the digest of the changed implementation files. A changed requirement
  or test digest is a new identity and never inherits the earlier execution result; an unchanged
  digest keeps the evidence applicable across unrelated plan revisions.
- When a later corrective run deliberately retires an earlier recorded red/green key on the same
  scope, it may add `--event-id <id> --supersedes <earlier-event-id>`. That is advisory lineage, not
  an approval transfer; never use it to clear a pending approval.
- When `requirements.json` exists, `--requirement-id` and `--requirement-sha256` are required on
  every red/green/refactor event, with `--test-sha256` and `--implementation-sha256` on green. Omit
  them only when the criterion genuinely has no identity entry, and say so in one line.
- Before closing, re-validate the final green event against the current bytes:
  `node "$WI" validate --event-id <green event id> --requirement <requirements.json> --test <test file> --implementation <implementation file>`.
  `verificationStatus: PASS_VERIFIED` is required to report verified completion;
  legacy `acceptance: PASS` alone is not verification. `PASS_REPORTED` and
  `EXECUTION_ONLY` retain reported execution only; `STALE` keeps the historical
  execution result but forbids inheritance, and `UNVERIFIABLE` must be reported, not worked around.
- If the helper or the work item is unavailable, continue with the legacy paths and say so in one line — never block the chain.

### 4. Close the Workflow State
Set `phase: "done"` through the managed writer before reporting completion — never by writing
the state file directly:

```bash
# ecc-discovery: STATE scripts/lib/workflow-state.js
STATE=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/lib/workflow-state.js)
node "$STATE" --merge --target opencode <<'JSON'
{ "phase": "done" }
JSON
```

`--merge` preserves the recorded RED/GREEN evidence, acceptance criteria and coverage;
an incomplete `done` payload is refused. A stale `red` phase keeps denying production edits
in later unrelated work. The writer shares `<state>.lock` with the other maintained helpers
and refreshes `updatedAt`; do not hand-edit the file.
