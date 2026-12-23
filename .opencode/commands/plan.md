---
description: Create a detailed implementation plan by gathering session context and delegating to the planner subagent
argument-hint: "[optional feature or task description]"
---

# Plan Orchestration Command

You are the Lead Orchestrator handling the `/plan` command. Your job is to bridge conversation context to the specialized `planner` subagent so planning never runs blind.

This OpenCode surface is the macro delegated planner; the generic `commands/plan.md` remains the inline surface for harnesses without this override, and neither file changes the other's contract.

**User Arguments**: $ARGUMENTS

## Binding (work-item routing)

Resolve the workspace helper, then decide bound vs standalone. Precedence:
`--standalone` > `$ECC_OPL_STANDALONE=1` > `--work-item <id>` > exact `TASK_SLUG` match > new work item.
A missing pointer is not an opt-out: the helper binds the item whose slug matches this task and creates
one when none matches. If you cannot name this task in one slug, ask the owner instead of reusing the
node that happens to be active. Legacy paths survive only through the two explicit opt-outs above.
`bind` refuses a `closed` or `deferred` exact match; the helper returns an advisory and the explicit
owner-directed `reopen --id <id>` is required. For substantial work the default `summary` is a
bounded, read-only workspace view; use `summary --id <id>` for the chosen item.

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

Standalone mode makes no `.ecc-opl/` writes. Executable unbound plans still require
the same independent review and separate owner confirmation; use docs/plans/ and
project-relative evidence outside work-item directories, omitting item binding.

### 0a. Applicable PRD (bound only)
Read `.ecc-opl/work-items/$ITEM/prd/*.prd.md` and consume the newest one whose last status line is
`Status: APPROVED` (or a draft the owner names explicitly). Never consume another item's PRD, and
never an unapproved draft. If none qualifies, plan from session context and say so in one line.

## Orchestration Workflow

### 0. Resolve managed routing (canonical configuration; availability before arming)

Resolve the managed root, then the route for the `planner` role before dispatching:

```bash
# ecc-discovery: AR scripts/agent-routing/workflow-bridge.js
AR=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/agent-routing/workflow-bridge.js)
node "$AR" resolve --command plan --role planner --current-runtime <runtime> --repository "$PWD" --json
```

`<runtime>` is `opencode` for OpenCode and `antigravity-cli` for Antigravity CLI.

Check both `mode` and the effective configured `runtime` of `planner` (from Universal Delegation / `~/.config/ecc-opl/config.jsonc`):

- `mode: "native"` (or `mode: "none"` with `runtime === "opencode"`) → continue with native `subagent(agent="planner")` in section 2.
- `mode: "external"` OR `runtime !== "opencode"` (e.g., `antigravity-cli`, `codebuddy-cli`, `freepi-cli`; note `workflow-bridge.js` on non-mandatory `planner` may return `ROUTING_MODEL_CATALOGUE_MISSING` / `ROUTING_EXTERNAL_ROLE_MISMATCH` because P4a/P4b only governs advisory/mandatory reviewers) → verify `planner` role config is valid, then delegate `planner` through Universal Delegation **`ecc_delegate`** (`{ role: "planner", task, acceptance, context, sessionId? }`) backed by `delegate-role.js`. Never run `planner` natively via `subagent()` when `runtime !== "opencode"`.
- Config/validation errors (`ok: false` with `CONFIG_*`, `ROLE_UNKNOWN`, or `ROUTING_RUNTIME_UNKNOWN`) → print `code: reason` and stop. Never silently substitute another runtime.

Independent `plan-reviewer` review in section 2a/2b keeps its governing mandatory-review contract intact (never weakened or replaced by generic `ecc_delegate`).

### 0.5 Arm the Workflow State (required)
Write `.opencode/workflows/active.json` so the approval gate survives context
compression and `/aside`:

```bash
# ecc-discovery: STATE scripts/lib/workflow-state.js
STATE=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/lib/workflow-state.js)
node "$STATE" < <coordinator-input.json>
```

While `phase` is `awaiting-approval`, the `workflow-gate` plugin cooperatively blocks
write/edit/patch tool calls to non-markdown files. Shell redirection is only narrowly
guarded and is not a sandbox. Schema and rules: `workflow-state` skill.
The JSON input is `{ "projectRoot": "<project>", "target": "opencode", "state":
{ "workflow": "plan", "phase": "awaiting-approval", "conversationId": "<current-session>",
"gates": { "approved": false } } }`. Include workItemId/workItem for bound work,
and worktreeId when present. Do not use force, handoff, skipLock or direct shell
state writes. Once the exact plan is ready, update this owned state through the
same writer with plan path, digest, revision, scope, readiness, explicit upstream
and prerequisites. Unbound executable plans use docs/plans/ and omit item binding;
they still require independent review and separate owner implementation approval.

### 1. Context Synthesis
Gather the working context from the active session:
- **Core Subject**: If `$ARGUMENTS` is provided, that is your primary target. If `$ARGUMENTS` is empty, extract the active topic, feature, or bug being discussed in this session.
- **Key Decisions & Agreements**: Summarize recent architectural choices, tech stack decisions, or constraints agreed upon with the user.
- **Relevant Files & Paths**: List specific files modified, inspected, or referenced in recent turns.

### 2. Dispatch Planner Subagent
Check resolved `runtime` for `planner` from section 0:
- If `runtime !== "opencode"` (Universal Delegation route), call `ecc_delegate` (`role: "planner"`, bounded `task`, explicit `acceptance` including IS/GAP, inline gap pass, template `2.1` + `[REQ:<id>]` + `Status: FROZEN`, `context`, and exact verified `sessionId` if resuming). Do not pass runtime/model/variant overrides. Evaluate returned plan text against template `2.1`; if external runtime is read-only/sandboxed and returned plan text rather than writing disk, Main validates and writes the frozen plan artifact at the authorized path before section 2a/2b. If dispatch fails or returns `UNKNOWN_OUTCOME`, reconcile before retrying and never fall back silently to native.
- If `runtime === "opencode"`, invoke native `subagent`:

```
subagent(agent="planner", description="Plan: <feature-or-task-slug>")
"Create an implementation plan for: <target feature/task>

## Session Context & Requirements
<concise summary of conversation context, user preferences, and agreed architecture>

## Target Files & Codebase Areas
<list of relevant paths in the repo>

## Planning Directives
1. Follow your system prompt: announce Intent (CLEAR vs UNCLEAR).
2. If outcome is CLEAR, ask only surviving owner-decision forks. If UNCLEAR, research and adopt best-practice defaults.
3. Before writing, name the affected user and record IS-n / GAP-n rows. Every task closes a GAP row.
4. Run the inline gap pass (contradictions, ambiguity, missing constraints, execution risks, topology, brownfield) and resolve findings before writing.
5. Write the finalized plan to docs/plans/<slug>.plan.md. When the session is bound to a work item (MODE=bound), write to .ecc-opl/work-items/<ITEM>/plan/<slug>.plan.md instead and keep the legacy path untouched.
6. Include: Affected User and Ideal State (IS/GAP table), Requirements with Must have / Must NOT have, Architecture Changes, Implementation Phases with file paths and per-step References + Acceptance + happy/failure QA, Testing Strategy, Risks & Mitigations, Decisions I made for you, and Success Criteria mapped to IS rows. Use the executable plan template in section 2.1 verbatim: the header comes first, and every task names Files, Change, Command (or an explicit none-check), Expected, Acceptance, and Stop if. Give every requirement row and every Acceptance/QA bullet a stable `[REQ:<id>]` marker: the id must survive unrelated prose edits, so downstream identity is not re-derived from drifting text. Each QA bullet names both scenarios (happy and failure), and every validation line pins its GREEN event identity (task_id, exact test_ids, at, evidence sha256).
7. Do NOT execute or implement any code."
```

### 2.1 Executable plan template (required)

The plan file must open with this header inside the first 50 lines, because
`parsePlanHeader` reads `Status`, `Revision`, `Readiness`, `Scope`, and open blocker tags
there. At freeze time `Readiness` must be `READY_FOR_EXECUTION`.

```markdown
# Plan: <title>

**Status**: DRAFT
**Revision**: r1
**Readiness**: NOT_READY
**Scope**: {one exact sentence: what changes, and what deliberately does not}
**Upstream**: {none | the plan or decision this depends on}
**Prerequisites**: {none | explicit conditions that must hold before execution}
```

Every task must be executable as written: a concrete file, an exact change, a runnable
command (or an explicit `none` plus the exact check), an observable expected result, an
acceptance check, and a stop condition. A task missing any field is not executable and
must not be frozen.

```markdown
### Task <n>: <verb + object> [REQ:<id>]
- **Files**: `path:line` — exact files this task owns
- **Change**: <exact edit, creation, or deletion>
- **Command**: `<exact command>` — or `none` plus the exact check
- **Expected**: <exit code, output line, digest, or file state>
- **Acceptance**: <pass/fail check that closes its GAP row>
- **Stop if**: <condition that returns to planning instead of improvising>
- **Closes**: GAP-<n>
- **References**: <paths to read first>
- **QA**: happy — <tool + steps + expected result + evidence path>; failure — <same> (two scenarios, both required)
```

### 2.2 Validation contract (required)

Every validation line is runnable exactly as written at freeze time and pins its GREEN event
identity: the `task_id` it closes, the exact `test_ids` it ran, `at` (ISO timestamp), and the
evidence digest (`sha256`). A line whose GREEN identity is not pinned cannot prove which task
it completed. Record the command, the exit code, and the evidence path for each line.

````markdown
## Validation
```bash
node --test tests/<path>.test.js    # expected: exit 0; evidence: .ecc-opl/reports/<name>.txt; green: task=<task_id> tests=<test_ids> at=<ISO-8601> sha256=<64-hex>
```
````

### 3. Present & Gate
Once the `planner` subagent returns:
0. Pre-freeze header validation (required): run
   `node "$HOME/.config/opencode/scripts/preflight-plan.js" --validate-header --validate-validation --plan <plan path>`.
   If it fails, report every listed field and stop; do not freeze, append, or present an
   unfreezable plan. A passing check is completeness evidence, not approval.
0b. Handoff checklist (all must hold before freeze): workflow state armed (`workflow: plan`,
   phase, conversationId, workItemId when bound); plan path and SHA-256 recorded and matching
   the handed-off bytes; header Status/Revision/Scope/Readiness=READY_FOR_EXECUTION plus
   explicit Upstream and Prerequisites; zero open blocker tags; requirement identity generated
   and counted; every task executable (Files, Change, Command or none-check, Expected,
   Acceptance, Stop if); review route resolved with APPROVE still pending; owner implementation
   token separate and not inferred; next command, plan digest, work item, and session named.
0c. If bound: append the artifact to the record layer and point execution state at it —
   `node "$WI" append --id "$ITEM" --workflow plan --artifact plan --path <plan path> --revision <plan revision> --plan-sha256 <sha256 of the plan file>` and add
   `"plan_ref": { "path": "<plan path>" }` to `.opencode/workflows/active.json`
   through the workflow-state writer (additive; preserve ownership metadata).
   If binding or append fails, stop executable handoff and report the failure;
   do not silently reclassify a bound plan as legacy/unbound.
   Then generate the requirement identity from the exact plan bytes in the same step —
   `node "$WI" requirements --id "$ITEM" --plan <plan path> --write` — and report the requirement id count.
   Identity is produced at plan finalization; it is never deferred to the implementation approval,
   and a plan with zero parsed requirements is reported, not silently accepted.
1. Present the plan overview, intent announcement, and the path to the written `.plan.md` file to the user.
2. Obtain independent `plan-reviewer` review for executable plan-linked work. Cap automatic review convergence at 3 rounds, then stop. Each explicit owner recovery authorization permits one bounded corrective attempt and one independent review of its exact digest; preserve cumulative history, counters, artifact identities, digests, and previous verdicts. A rename or new work item grants no eligibility; further recovery is never automatic. Recovery authorization is not implementation approval: a fresh independent APPROVE bound to the corrected digest, separate owner implementation approval, and applicable TDD preflight remain mandatory.
2.1 Resolve managed routing for the review role before choosing a mechanism. Resolve `$AR` as in
    2a, then run
    `node "$AR" resolve --command plan --role plan-reviewer --capability mandatory-review
    --current-runtime <runtime> --repository "$PWD" --json`.
    - `mode: "native"` → use the native `plan-reviewer` subagent.
    - `mode: "external"` → run 2b; pass `--opt-in-external-mandatory` because the configured route
      is the owner's standing opt-in. The per-run binding-digest confirmation, the independence
      attestation and every existing authorization check remain mandatory. Route selection is not
      authorization.
    - `mode: "none"` → `none` means no external delegation, not a ban on reviewing: use the native
      `plan-reviewer` subagent. The review still runs; it is not skipped.
    - `ok: false` → print `code: reason` and stop; the owner may explicitly choose native.
2a. Optional supplemental external review (advisory evidence only) — only when the governing command
    permits it, this run's owner explicitly opts in, and Herdr is available with `HERDR_ENV=1`.
    Resolve the managed root and the bridge once, then use the one executable procedure below. Do
    not restate the R4 transport rules here.

    Reuse `$AR` from routing above.

    Set `--current-runtime` to the runtime this command is executing in: `opencode` for OpenCode,
    `antigravity-cli` for Antigravity CLI. Use one run id for the whole attempt.

    Worker step (before `prepare`): when `$AR` is non-empty, set
    `AW="${AR%/*}/worker-provisioning.js"` and run
    `node "$AW" ensure --command plan --role advisory-review --current-runtime <runtime>
    --repository "$PWD" --json`, adding `--provision-worker` only when `$ARGUMENTS` contains the
    literal `--external-provision-worker`. Print any `code: message`.
    - `HERDR_PEER_AMBIGUOUS`: show `details.panes` and ask the owner; never choose.
    - `HERDR_BLOCKED`: show the pane and stop; never answer the dialog.
    - `ROUTING_PROVISIONING_REQUIRED`, or any other unavailable code: continue with the mandatory
      native workflow. This path is supplemental.
    - `ok: true`: remember `action`, `worker.paneId`, `worker.agent`, `worker.session.value`, and
      `worker.taskOwned`.
    - If a task-owned worker disappears before any dispatch, one bounded replacement is allowed only
      when `$ARGUMENTS` contains `--external-provision-worker`: re-run `ensure` with `--replace
      <prior paneId> --prior-submission none` (and `--provision-worker` only under that token).
      After a dispatch where `submitted` is `true` or `null`, never call `ensure --replace` and never
      re-dispatch; report the uncertainty and leave the task-owned pane for the owner.

    1. Prepare:
       `node "$AR" prepare --command plan --role advisory-review --current-runtime <runtime>
       --repository "$PWD" --run-id "<run-id>" --assignment-id "<assignment-id>"
       --objective "<one-line objective>" --artifact "<plan path>" --json`.
       If `available` is false, print its one-line `code: reason` and continue with the mandatory
       workflow. An unavailable supplemental review never blocks the mandatory review.
    2. Present the returned `scopeText` exactly — command, role, peer runtime, repository,
       assignment, objective, artifact path and digest, model/variant, and
       `CONFIRM: <bindingSha256>` — and ask the owner once to confirm that exact `bindingSha256`.
    3. On explicit approval, dispatch exactly once:
       `node "$AR" dispatch --run-id "<run-id>" --confirm "<bindingSha256>"
       --repository "$PWD" --json`.
       Never resubmit after `submitted: null`, `HERDR_TIMEOUT`, `HERDR_PROMPT_STALLED`,
       `HERDR_BLOCKED`, or a session/identity change. Never substitute another peer.
    4. On a verified result (`ok: true`), when `MODE=bound`, record it:
       `node "$AR" record --run-id "<run-id>" --item "$ITEM" --command plan
       --repository "$PWD" --helper "$WI" --json`.
       In standalone mode write nothing under `.ecc-opl/`.
    5. If `action` was `provisioned`, run
       `node "$AW" cleanup --pane <worker.paneId> --agent <worker.agent>
       --session <worker.session.value> --json` after the verified result and any record. Never
       clean up a reused worker. If `submitted` was `null` or any delivery uncertainty remains, do
       not close the pane; report the uncertainty and leave the task-owned pane for the owner.
    6. Report the verdict as supplemental evidence only. It never replaces or reorders the mandatory
       `plan-reviewer` review, never changes the three-round cap or the recovery rules, never flips
       `gates.*`, and never answers the owner confirmation prompt. Steps 3–6 below are unchanged.
2b. Mandatory external review (P4b) — run when 2.1 resolved `mode: external`, or when
    `$ARGUMENTS` contains the literal token `--external-mandatory-review`. Strip the token from the
    planning objective before planning. On a native route without the token, the native
    `plan-reviewer` remains the review; a typo or a bare configuration role is not consent.

    Resolve `$AR` exactly as item 2a. Set `--current-runtime` to the runtime this command is
    executing in. Determine the evidence mode from the binding: `bound` when `MODE=bound`,
    `standalone` under the explicit opt-outs. Use one run id for the whole attempt.

    Worker step (before `prepare`): set `AW="${AR%/*}/worker-provisioning.js"` and run
    `node "$AW" ensure --command plan --capability mandatory-review --role plan-reviewer
    --current-runtime <runtime> --repository "$PWD" --json`, adding `--provision-worker` only when
    `$ARGUMENTS` contains the literal `--external-provision-worker` in addition to
    `--external-mandatory-review`. Print any `code: message`.
    - `HERDR_PEER_AMBIGUOUS`: show `details.panes` and ask the owner; never choose.
    - `HERDR_BLOCKED`: show the pane and stop; never answer the dialog.
    - `ROUTING_PROVISIONING_REQUIRED` or any other unavailable code: print `code: reason` and stop
      the external path. Do not fall back to native unless the owner explicitly chooses it.
    - `ok: true`: remember `action`, `worker.paneId`, `worker.agent`, `worker.session.value`, and
      `worker.taskOwned`.
    - If a task-owned worker disappears before any dispatch, one bounded replacement is allowed only
      when `$ARGUMENTS` contains `--external-provision-worker`: re-run `ensure` with `--replace
      <prior paneId> --prior-submission none` (and `--provision-worker` only under that token).
      After a dispatch where `submitted` is `true` or `null`, never call `ensure --replace` and never
      re-dispatch; report the uncertainty and leave the task-owned pane for the owner.

    1. Prepare:
       `node "$AR" prepare --command plan --mode mandatory --role plan-reviewer
       --opt-in-external-mandatory --evidence-mode <bound|standalone> [--item "$ITEM"]
       --current-runtime <runtime> --repository "$PWD" --run-id "<run-id>"
       --assignment-id "<assignment-id>" --objective "<one-line objective>"
       --artifact "<plan path>" --json`.
       If `available` is false, print `code: reason` and stop the external path; use native only
       after the owner explicitly chooses it. This is not an automatic fallback.
    2. Present the returned `scopeText` exactly, including `ROLE: plan-reviewer`,
       `CAPABILITY: mandatory-review`, `REVIEWED SNAPSHOT SHA-256`, the evidence mode, and
       `CONFIRM: <bindingSha256>`. Ask the owner once to confirm that exact digest and to attest
       that the peer did not author the plan. If the owner does not confirm, stop the external path.
    3. On explicit confirmation, dispatch exactly once:
       `node "$AR" dispatch --run-id "<run-id>" --confirm "<bindingSha256>"
       --repository "$PWD" --independence-attested --json`. Never resubmit after `submitted: null`, a timeout, a stall, a
       block, or a session/identity change. Never substitute another peer.
    4. On `ok: true`, record the mandatory evidence:
       `node "$AR" record --run-id "<run-id>" --command plan --mode mandatory
       --evidence-mode <bound|standalone> [--item "$ITEM"] --repository "$PWD" [--helper "$WI"]
       --json`. Bound mode appends the full report under the work item's `review/`; standalone mode
       writes the full report and strict evidence under `docs/plans/` and writes nothing under
       `.ecc-opl/`. On a failed or incomplete attempt, record nothing and stop.
    4a. If `action` was `provisioned` and the mandatory result was verified and recorded, run
        `node "$AW" cleanup --pane <worker.paneId> --agent <worker.agent>
        --session <worker.session.value> --json`. If `submitted` was `null` or the attempt failed
        after a possible submission, do not close the pane; report the uncertainty and leave the
        task-owned pane for the owner. Never clean up a reused worker.
    5. On the owner's separate implementation approval, pass the strict evidence path and digest to
       `approval-handoff.js` as `review` (`verdict`, `blockers_open`, `reviewed_plan_sha256`,
       `evidence_ref`, `evidence_sha256`). The review must be `APPROVE` with `blockers_open: 0` and
       `reviewed_plan_sha256` equal to the plan digest; the owner confirmation remains separate.
       The mandatory result never answers `Proceed with this plan?`, never flips `gates.*`, and
       never replaces the owner's confirmation.
    6. Treat the attempt as one review round. On `REQUEST_CHANGES`, run the normal correction loop;
       on `BLOCKED` or a failed delivery, stop and ask the owner. No silent fallback or
       resubmission.

3. Owner implementation confirmation is a separate native interaction, not a chat acknowledgement. When bound, first generate the requirement identity from the exact plan bytes being approved:
   `node "$WI" requirements --id "$ITEM" --plan <plan path> --write`
   Require its `planSha256` to equal the plan digest in the token below; if it differs, stop and report the stale plan. Present the requirement ids with their `contentSha256` so the owner sees which executable criteria the approval covers. After the independent review is `APPROVE` with zero blockers bound to the exact plan digest, print exactly:
   - bound: `CONFIRM IMPLEMENTATION <plan sha256> FOR <workItemId>`
   - unbound: `CONFIRM IMPLEMENTATION <plan sha256>`

   Ask the owner to send that line as a separate message. A question-tool selection, chat "yes",
   Plan Canvas approval, review verdict, external assignment confirmation or agent-written evidence
   file is not implementation confirmation. Do not start implementation until the recorder accepts
   the native token. A subagent child session or a forked session is rejected as an owner source.
   The token must come from the owner's own message in this session; a top-level session created by
   the agent with `opencode run "CONFIRM IMPLEMENTATION ..."` produces a user-role row that the store
   cannot distinguish from an owner-run CLI. That same-user CLI path is a cooperative-boundary
   residual, not owner proof — never create such a session.
   Do not modify the plan or review evidence after the token: the recorder and preflight derive the
   freshness cutoff from those files' mtimes.
4. Do NOT write a confirmation evidence file before the owner's message. After the owner sends the
   exact token, create the confirmation evidence file from that native message (`record_type`,
   `status`, `approved_plan_sha256`, optional `approved_at` equal to the native message time) and
   resolve the approval helper and pass the JSON handoff on stdin:

   ```bash
   # ecc-discovery: HANDOFF scripts/lib/approval-handoff.js
   HANDOFF=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/lib/approval-handoff.js)
   node "$HANDOFF" < handoff.json
   ```

   Supply
   `root`, bound `item` (omit for unbound), `plan`, `sha`, `revision`, `scope`, `conversationId`
   (the actual native session id, for example `$OPENCODE_SESSION_ID`), independent `review`
   (`verdict`, `blockers_open`, `reviewed_plan_sha256`, `evidence_ref`, `evidence_sha256`) and
   separate `confirmation` (`kind: IMPLEMENTATION_PLAN`, `approved_plan_sha256`, `evidence_ref`,
   `evidence_sha256`). Evidence must be separate owned work-item files when bound, or
   project-relative non-work-item files when unbound. Use exact structured evidence fields: review
   has `verdict: APPROVE` and `reviewed_plan_sha256: <digest>`; confirmation has
   `record_type: IMPLEMENTATION_PLAN`, `status: APPROVED`, `approved_plan_sha256: <digest>`, and
   optional `approved_at`. The recorder reads the OpenCode native session store and fails closed
   unless an actual user-role message contains the exact token for this session, repository, work
   item, plan digest and time. If it fails, stop at `awaiting-approval` and report the reason; do
   not retry with another evidence file, do not re-ask with reworded options, and do not implement.
   On an explicit owner decline, close the workflow through the supported `workflow-state` done
   transition and record no approval. The coordinator records the handoff, never the reviewer.
   Initialize the existing owned plan state and explicit readiness/upstream/prerequisites metadata
   before invoking. If the helper or native store is unavailable, stop; `gates.approved` alone is
   insufficient.
