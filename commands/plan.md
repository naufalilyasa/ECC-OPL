---
description: Restate requirements, assess risks, and create step-by-step implementation plan. WAIT for user CONFIRM before touching any code. Use for a single-model inline or PRD-driven implementation plan; for a dual-model (Codex/Antigravity) plan use /multi-plan, and for visual annotate-and-approve review of the resulting plan use /plan-canvas.
argument-hint: "[feature description | path/to/*.prd.md]"
---

# Plan Command

This command creates a comprehensive implementation plan before writing any code. It accepts either free-form requirements or a PRD markdown file.

Run inline by default. Do not call the Task tool or any subagent by default. This keeps `/plan` usable from plugin installs that ship commands without agent files.

When a harness-specific override such as `.opencode/commands/plan.md` is installed, that override governs; this file is the generic inline surface.

## Binding (work-item routing)

Resolve the workspace helper, then decide bound vs standalone. Precedence:
`--standalone` > `$ECC_OPL_STANDALONE=1` > `--work-item <id>` > exact `TASK_SLUG` match > new work item.
A missing pointer is not an opt-out: the helper binds the item whose slug matches this task and creates
one when none matches. If you cannot name this task in one slug, ask the owner instead of reusing the
node that happens to be active. Legacy paths survive only through the two explicit opt-outs above.
`bind` refuses a `closed` or `deferred` exact match; use the explicit owner-directed `reopen --id <id>`
before rebinding, and never infer a reopen from a slug match.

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

Standalone mode is byte-identical to the pre-workspace behavior: no `.ecc-opl/` writes of any kind.

### 0a. Applicable PRD (bound only)
Read `.ecc-opl/work-items/$ITEM/prd/*.prd.md` and consume the newest one whose last status line is
`Status: APPROVED` (or a draft the owner names explicitly). Never consume another item's PRD, and
never an unapproved draft. If none qualifies, plan from session context and say so in one line.

## What This Command Does

1. **Restate Requirements** - Clarify what needs to be built
2. **Identify Risks** - Surface potential issues and blockers
3. **Create Step Plan** - Break down implementation into phases
4. **Wait for Confirmation** - MUST receive user approval before proceeding

## When to Use

Use `/plan` when:
- Starting a new feature
- Making significant architectural changes
- Working on complex refactoring
- Multiple files/components will be affected
- Requirements are unclear or ambiguous

## How It Works

The assistant will:

1. **Analyze the request** and restate requirements in clear terms
2. **Name the affected user and ideal state**, recording IS-n / GAP-n rows; every task must close a GAP row
3. **Ground the plan** in relevant codebase patterns when the repo is available
4. **Break down into phases** with specific, actionable steps
5. **Run the gap pass** (contradictions, ambiguity, missing constraints, execution risks, topology, brownfield) and resolve findings before writing
6. **Identify dependencies** between components
7. **Assess risks** and potential blockers
8. **Estimate complexity** (High/Medium/Low)
9. **Present the plan** and WAIT for your explicit confirmation

## Input Modes

| Input | Mode | Behavior |
|---|---|---|
| `path/to/name.prd.md` | PRD artifact mode | Read the PRD, pick the next pending delivery milestone or implementation phase, and write `.claude/plans/{name}.plan.md` |
| Any other markdown path | Reference mode | Read the file as context and produce an inline plan |
| Free-form text | Conversational mode | Produce an inline plan |
| Empty input | Clarification mode | Ask what should be planned |

In PRD artifact mode, create `.claude/plans/` if needed. If the PRD contains a `Delivery Milestones` table, update only the selected row from `pending` to `in-progress` and set its `Plan` cell to the generated plan path. If the PRD uses the legacy `.claude/PRPs/prds/` format with `Implementation Phases`, read it without migrating paths.

## Pattern Grounding

Before writing the plan, search the codebase for conventions the implementation should mirror. Capture the top example for each relevant category with file references:

| Category | What to capture |
|---|---|
| Naming | File, function, type, command, or script naming in the affected area |
| Error handling | How failures are raised, returned, logged, or handled gracefully |
| Logging | Levels, format, and what gets logged |
| Data access | Repository, service, query, or filesystem patterns |
| Tests | Test file location, framework, fixtures, and assertion style |

If no similar code exists, state that explicitly. Do not invent a pattern.

## PRD Artifact Output

When called with a `.prd.md` file, write the plan to `.claude/plans/{kebab-case-name}.plan.md` using this structure:

````markdown
# Plan: {Feature Name}

**Status**: DRAFT
**Revision**: r1
**Readiness**: NOT_READY
**Scope**: {one exact sentence: what changes, and what deliberately does not}
**Upstream**: {none | the plan or decision this depends on}
**Prerequisites**: {none | explicit conditions that must hold before execution}

> Keep this header in the first 50 lines. `parsePlanHeader` reads `Status`,
> `Revision`, `Readiness`, `Scope`, and open blocker tags there. At freeze time
> `Readiness` must be `READY_FOR_EXECUTION`; a plan that is not executable is
> not frozen for review.

**Source PRD**: {path}
**Selected Milestone**: {milestone or phase name}
**Complexity**: {Small | Medium | Large}

## Summary
{2-3 sentences}

## Affected User and Ideal State
**Affected user**: {who, and how they use it today and after}

| Row | Statement | Reason |
|---|---|---|
| IS-1 | {what the user does, sees, or never has break} | {why} |
| GAP-1 | {how today differs from IS-1} | {why it matters} |

## Scope
### Must have
- {requirement}

### Must NOT have
- {what this plan deliberately does not do}

## Patterns to Mirror
| Category | Source | Pattern |
|---|---|---|
| Naming | `path:line` | {short description} |
| Errors | `path:line` | {short description} |
| Tests | `path:line` | {short description} |

## Files to Change
| File | Action | Why |
|---|---|---|
| `path` | CREATE / UPDATE / DELETE | {reason} |

## Tasks

Every task must be executable as written: a concrete file, an exact change, a runnable
command (or an explicit `none` plus the exact check), an observable expected result, an
acceptance check, and a stop condition. "Investigate", "improve", and "handle errors" are
not tasks until they name the file, command, and expected result. A task missing any field
below is not executable and must not be frozen.

### Task 1: {verb + object} [REQ:<id>]
- **Files**: `path:line` — exact files this task owns
- **Change**: {exact edit, creation, or deletion}
- **Command**: `{exact command to run}` — or `none` for docs/config plus the exact check that proves it
- **Expected**: {observable result: exit code, output line, digest, or file state}
- **Acceptance**: {pass/fail check that proves the task closes its GAP row}
- **Stop if**: {condition that returns to planning instead of improvising}
- **Closes**: GAP-n
- **Mirror**: {pattern to follow}
- **References**: {paths the executor must read first}
- **QA**: happy - {tool + steps + expected result + evidence path}; failure - {same for the failure path} (two scenarios, both required)

## Validation
Every line must be runnable exactly as written at freeze time; a placeholder is not a validation.
```bash
node --test tests/<path>.test.js    # expected: exit 0; evidence: .ecc-opl/reports/<name>.txt; green: task=<task_id> tests=<test_ids> at=<ISO-8601> sha256=<64-hex>
```
Record the command, the exit code, and the evidence path for each line.
Each validation line pins its GREEN event identity: the `task_id` it closes, the exact
`test_ids` it ran, `at` (ISO timestamp), and the evidence digest (`sha256`). A line whose
GREEN identity is not pinned cannot prove which task it completed.

Every requirement row and every Acceptance/QA bullet carries a stable `[REQ:<id>]` marker.
The id must survive unrelated prose edits, so downstream identity is never re-derived from
drifting text; an explicit marker wins over the derived `T<n>-A<m>` / `T<n>-Q<m>` id.

## Risks
| Risk | Likelihood | Mitigation |
|---|---|---|

## Decisions I made for you
| Decision | Default chosen | Reversible? |
|---|---|---|
| {fork} | {choice} | yes/no |

## Acceptance
- [ ] All tasks complete
- [ ] Validation passes
- [ ] Patterns mirrored, not reinvented
- [ ] Every IS row proven by a success criterion with QA evidence
- [ ] Every task closes a GAP row

## Handoff Checklist
- [ ] Workflow state armed (`workflow: plan`, phase, conversationId, workItemId when bound)
- [ ] Plan path and SHA-256 recorded; the digest matches the bytes being handed off
- [ ] Header parses: Status, Revision, Scope, Readiness = READY_FOR_EXECUTION (Upstream/Prerequisites are informational prose, not parser input)
- [ ] Open blocker tags reconciled (zero open)
- [ ] Requirement identity generated from the exact bytes and the count reported (bound work)
- [ ] Every task executable: Files, Change, Command (or none-check), Expected, Acceptance, Stop if
- [ ] Review route resolved; independent APPROVE is pending, not claimed
- [ ] Owner implementation token is separate; plan completion is not approval
- [ ] Handoff names the next command (/tdd or direct), plan digest, work item, and session
````

Before freezing, run `node "$HOME/.config/opencode/scripts/preflight-plan.js" --validate-header --validate-validation --plan <plan path>` and report every listed field; do not freeze a plan that fails. After writing the artifact, report its path and WAIT for confirmation before writing code.

> **Visual review:** the Plan Canvas (`/plan-canvas`, or the `plan-canvas` skill) is a
> review aid: the user annotates the plan in place and clicks **Approve plan** or
> **Request changes**. A canvas approval is a review signal only; it is **not**
> implementation confirmation. The owner must still send the exact native
> `CONFIRM IMPLEMENTATION <sha256> [FOR <work-item>]` token before any approval record is
> written.

## Example Usage

```
User: /plan I need to add real-time notifications when markets resolve

Assistant:
# Implementation Plan: Real-Time Market Resolution Notifications

## Requirements Restatement
- Send notifications to users when markets they're watching resolve
- Support multiple notification channels (in-app, email, webhook)
- Ensure notifications are delivered reliably
- Include market outcome and user's position result

## Implementation Phases

### Phase 1: Database Schema
- Add notifications table with columns: id, user_id, market_id, type, status, created_at
- Add user_notification_preferences table for channel preferences
- Create indexes on user_id and market_id for performance

### Phase 2: Notification Service
- Create notification service in lib/notifications.ts
- Implement notification queue using BullMQ/Redis
- Add retry logic for failed deliveries
- Create notification templates

### Phase 3: Integration Points
- Hook into market resolution logic (when status changes to "resolved")
- Query all users with positions in market
- Enqueue notifications for each user

### Phase 4: Frontend Components
- Create NotificationBell component in header
- Add NotificationList modal
- Implement real-time updates via Supabase subscriptions
- Add notification preferences page

## Dependencies
- Redis (for queue)
- Email service (SendGrid/Resend)
- Supabase real-time subscriptions

## Risks
- HIGH: Email deliverability (SPF/DKIM required)
- MEDIUM: Performance with 1000+ users per market
- MEDIUM: Notification spam if markets resolve frequently
- LOW: Real-time subscription overhead

## Estimated Complexity: MEDIUM
- Backend: 4-6 hours
- Frontend: 3-4 hours
- Testing: 2-3 hours
- Total: 9-13 hours

**WAITING FOR CONFIRMATION**: Approve this plan for implementation? (yes/no/modify)
```

## Important Notes

**CRITICAL**: This command writes no code while it is planning. It will **NOT** write any code until you explicitly confirm the plan; that chat confirmation approves the **plan review**, not implementation. For an executable OpenCode handoff, the owner must additionally send the separate exact native message `CONFIRM IMPLEMENTATION <plan sha256> [FOR <work-item>]`. A question-tool selection, Plan Canvas approval, assistant text, tool output, and an agent-written evidence file are not implementation confirmation; the recorder fails closed without the native message.

If you want changes, respond with:
- "modify: [your changes]"
- "different approach: [alternative]"
- "skip phase 2 and do phase 3 first"

## Integration with Other Commands

After planning:
- For executable plan-linked implementation, the coordinator must use the maintained
  recorder and preflight handoff described in `.opencode/commands/plan.md` and
  `.opencode/commands/tdd.md`; neither a review verdict nor a canvas/tool permission
  substitutes for separate owner implementation confirmation. The OpenCode recorder
  requires an actual native user-role `CONFIRM IMPLEMENTATION <sha256> [FOR <work-item>]`
  message; without it the handoff fails closed. The token must be the owner's own message: a
  subagent child or forked session is rejected, and an agent-created top-level `opencode run`
  session is indistinguishable from an owner-run CLI (a cooperative residual, not owner proof).
  Preserve evidence and digests;
  `gates.approved` alone never authorizes implementation.
- Verify the written plan with the `plan-reviewer` subagent. It runs two passes - executability (references exist, tasks startable, no critical blocker, QA scenarios executable) and adversarial (ideal-state fidelity, scope creep, contradictions, unvalidated assumptions, undefined success) - then returns one verdict, and treats APPROVE with notes as approval. Cap automatic review convergence at 3 rounds; later rounds verify accepted blockers and regressions from fixes, never a fresh full review. On cap exhaustion stop. Each explicit owner recovery authorization permits one bounded corrective attempt and one independent review of its exact digest. Preserve cumulative review history, counters, artifact identities, digests, and verdicts. Renaming a plan or work item grants no eligibility; further recovery is never automatic. Recovery authorization is not implementation approval: independent APPROVE and separate owner implementation approval bound to the corrected digest, plus applicable TDD preflight, remain mandatory.
- Use `/plan-canvas` to run the plan-review confirmation gate visually (annotate + approve). Canvas
  approval is plan review, not the native implementation confirmation required by the recorder.
- Use the `tdd-workflow` skill to implement with test-driven development
- Fix build errors as they appear
- Run a review pass (the `code-reviewer` subagent, or the code-review-quick command where installed)
- Open a pull request with the project's own git workflow

> **Need requirements first?** Use `/plan-prd` for a lean PRD at `.claude/prds/{name}.prd.md`.

## Optional Planner Agent

ECC also provides a `planner` agent for manual installs that include agent files. Use it only when the local runtime already exposes that subagent and the user explicitly asks you to delegate planning.

If the `planner` subagent is unavailable, continue planning inline instead of surfacing an "Agent type 'planner' not found" error.

For manual installs, the source file lives at:
`agents/planner.md`
