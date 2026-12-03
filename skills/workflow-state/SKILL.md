---
name: workflow-state
description: Durable on-disk state for gated command workflows so dcp-compress, /aside, and long sessions cannot erase the current step. Use when a command has gated steps (plan approval, TDD RED gate, design-build section verdicts) or when a workflow step was skipped after context compression.
metadata:
  origin: ECC
---

# Workflow State

## Executable plan handoff

Use the maintained `scripts/lib/workflow-state.js` stdin JSON CLI for coordinator
initialization, `scripts/lib/approval-handoff.js` for independently reviewed and
separately owner-confirmed plan recording, and `scripts/preflight-plan.js --transition
--plan <path>` for linked TDD. These share `<state>.lock`; never overwrite the
transition with a prompt-authored TDD template. `gates.approved` alone is not
implementation approval. Reviewers do not create owner confirmation. For an OpenCode
plan, implementation approval requires an actual user-role message in the native
session store with the exact `CONFIRM IMPLEMENTATION <sha256> [FOR <work-item>]`
token; an assistant message, a question-tool answer, a Plan Canvas approval, an
agent-written evidence file and a review verdict are not substitutes. The recorder
fails closed without it. A subagent child session and a forked session are rejected as owner
sources. The token must be the owner's own message; an agent-created top-level `opencode run`
session is indistinguishable from an owner-run CLI and is a cooperative-boundary residual, not
owner proof. Do not modify the plan or review evidence after the token: freshness is bounded by
those files' mtimes. Where no supported native store exists, preserve a hard
cooperative stop and use an owner-operated confirmation procedure; do not invent
provenance. New handoffs retain evidence hashes through TDD; the candidate workflow
gate rechecks them on production write enforcement. Cooperative provenance is not
authenticated identity. See `.opencode/commands/plan.md` and
`.opencode/commands/tdd.md` for coordinator input.

Command instructions live in the prompt. Context compression, `/aside`, and long
sessions can summarize them away, and the agent then skips a gate that was
already defined. This skill keeps the step sequence in a file on disk, where
compression cannot reach it.

## When to Activate

- Running a command that has gated steps: `/plan`, `/tdd`, `/design-build`, `/rules-add`, `/humanizer`
- Resuming work after compression, `/aside`, or a session restart
- A gate was skipped and the cause needs to be found

## State File

One active workflow per project:

```
<project>/.opencode/workflows/active.json
```

```json
{
  "workflow": "plan",
  "phase": "approved",
  "target": "opencode",
  "conversationId": "ses_owner_session",
  "steps": ["context", "plan", "review", "approval"],
  "current": 3,
  "plan": {
    "path": "docs/plans/feature.plan.md",
    "revision": "r1",
    "sha256": "d41d8cd98f00b204e9800998ecf8427e...",
    "scope": "Milestone 1"
  },
  "review": {
    "verdict": "APPROVE",
    "reviewed_plan_sha256": "d41d8cd98f00b204e9800998ecf8427e...",
    "round": 1,
    "blockers_open": 0,
    "evidence_ref": ".ecc-opl/work-items/WI-.../review/review.md",
    "evidence_sha256": "…"
  },
  "approval": {
    "status": "APPROVED",
    "record_type": "IMPLEMENTATION_PLAN",
    "approved_plan_sha256": "d41d8cd98f00b204e9800998ecf8427e...",
    "confirmation_source": "opencode-session-user-message",
    "confirmation_session_id": "ses_owner_session",
    "confirmation_message_id": "msg_...",
    "confirmation_at": "2026-11-16T15:00:00.000Z",
    "approved_at": "2026-11-16T15:00:00.000Z"
  },
  "gates": { "approved": true },
  "updatedAt": "2026-11-16T15:00:00.000Z"
}
```

Rules:

- `workflow` and `phase` are required; `phase: "done"` deactivates the file.
- `updatedAt` is refreshed on every write. State older than 12 hours is ignored.
- `current` is the zero-based index of the step in progress.
- `plan`, `review`, and `approval` bind the workflow state to exact plan bytes, review verdicts, and owner approvals.
- `gates` holds the booleans the command's gates read and write.

## Protocol

1. **Start** — write the file with `steps` and `current: 0` before doing any work.
2. **Each phase change** — rewrite the file with the new `phase`, `current`, and gate flags. Do it immediately, not at the end.
3. **Each gate pass** — set its flag (`redVerified`, `approved`, `sectionApproved`) in the same write.
4. **Finish or abandon** — set `phase: "done"`, or delete the file. Never leave a stale gate armed.

Writes go through the maintained helpers, never a prompt-authored `cat > .opencode/workflows/active.json`:

```bash
node scripts/lib/workflow-state.js < coordinator.json
node scripts/lib/approval-handoff.js < confirmation-input.json
node scripts/preflight-plan.js --transition --plan <path>
```

The first two take their JSON payloads from the coordinator contract in
`.opencode/commands/plan.md` and `.opencode/commands/tdd.md`. The recorder checks the
native session store before writing; a missing or denied confirmation leaves state
byte-identical. Native confirmation requires Node.js >= 22.5 because it reads the
OpenCode v2 store through `node:sqlite`; on an older runtime the recorder and
preflight fail closed with a "source unavailable" error.

## Command step models

| Workflow | `steps` | Gates |
|---|---|---|
| `plan` | `["context", "plan", "review", "approval"]` | `approved` |
| `tdd` | `["write failing test", "RED", "implement", "GREEN", "report"]` | `redVerified` |
| `update-docs` | `["baseline", "impact", "edit", "validate", "finalize"]` | none |
| `performance-audit` | `["scope", "discover", "measure", "validate", "report"]` | none |

`update-docs` has no gate. It borrows this file only when nothing else owns it: if `active.json` is
younger than 12 hours and its `workflow` is neither `update-docs` nor `done`, another workflow owns the
pointer and `/update-docs` resumes from the work item's own timeline and delta artifacts instead of
writing. `edit` is skipped for `NO_DOC_CHANGES_NEEDED`, `finalize` for standalone work. No marker, and
no second state store.

## What the Runtime Enforces

The `workflow-gate` plugin re-injects this file into every prompt, so the current
step survives compression. It also denies three deterministic violations:

| Workflow | Phase | Denied | Unlock |
|----------|-------|--------|--------|
| `tdd` | `red` | write/edit to a non-test file | run a test command that fails (`redVerified` auto-set) |
| `design-build` | `section-loop` | writing section `n > current + 1` | `sectionApproved: true` for the current section |
| `plan` | `drafting`, `draft`, `review`, `awaiting-approval`, `approved` | write/edit to a non-markdown file | planning approval authorizes starting `/tdd` with verified preflight, not editing code directly in plan workflow |
| `tdd` | `red` (plan-linked) | write/edit to production code if plan hash is tampered | re-verify plan hash and obtain approval |

Guard rails that keep the gate from trapping you:

- Safe state paths stay writable: `.opencode/workflows/active.json`, `.opencode/plans/`, explicit markdown plan files, and `.tmp`. Wide `.opencode/` exemptions are eliminated.
- Read-only tools are never blocked; only write, edit, patch, and multiedit are. Direct shell execution (`bash`, `shell`) is a documented runtime boundary limitation.
- A test run only counts as failing when the exit code is non-zero. Text is a fallback, and `0 failed` is never treated as a failure.
- State older than 12 hours is ignored. There is no modification-time fallback.
- Any state file under `.opencode/workflows/` is on the OpenCode authorization path; it must declare `"target": "opencode"` when approved, regardless of the state filename.
- In plan-linked TDD, `plan_ref` durably preserves the verified plan path, revision, SHA-256 digest, scope milestone, review verdict, and approval metadata across session compression and restarts.
- An approved OpenCode plan is additionally re-verified against the native user-role message named in `approval.confirmation_message_id`. A subagent child session, a forked session, a stale message older than the plan/review, and a session other than the live one are rejected. This is a cooperative check, not authenticated identity.

## Escape Hatch

- Skip the gate for one file: record why in `note`, set the gate flag explicitly, and continue.
- Disable enforcement entirely: `OPENCODE_WORKFLOW_GATE_OFF=1`.
- Debug injection and denials: `OPENCODE_WORKFLOW_GATE_DEBUG=1`.

Never leave a gate flag set to bypass a check you did not actually run.

## Anti-Patterns

- Keeping the current step only in the conversation. Compression erases it.
- Writing the state file at the end of the workflow instead of at each transition.
- Setting a gate flag to `true` to unblock a tool call without running the check.
- Creating a second state file per command instead of updating the active one.

## Related

- `tdd-workflow` — the RED/GREEN/REFACTOR sequence this file tracks
- `design-build` — section loop with canvas verdicts
- `verification-loop` — the checks a gate should run before it is marked passed
