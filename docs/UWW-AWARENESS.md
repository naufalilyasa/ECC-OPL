# UWW awareness

The Unified Workflow Workspace (UWW) records unfinished work in the project-local `.ecc-opl/`
workspace. Awareness is advisory: it helps a main agent avoid asking the owner to repeat context, but
it never grants execution authority and never creates a mandatory gate.

## Read the smallest thing that answers the question

| Situation | Read |
|---|---|
| Simple or clearly scoped unrelated task | Nothing. Proceed directly. |
| Substantial engineering work | The installed helper's `summary` — one bounded, read-only workspace view |
| Resume, amend, or inspect one item | `summary --id <id>`, then the timeline and exact artifacts it names |
| Explicit project-health or release request | Broader coverage, compatibility and delivery evidence |

Resolve the helper from the **installed** ECC root, not from an ECC source checkout. For OpenCode the
managed path is `<config-root>/scripts/lib/work-item/work-item.js`; for a project-local AGY CLI
install it is `<project>/.agents/scripts/lib/work-item/work-item.js`. Run it with the consumer
repository as the working directory, because `.ecc-opl/` is resolved from that root. If no helper is
installed, say so and report `NOT_RECORDED`; do not invent a path or create a second store.

After compaction, reload the summary, not the full history. The summary is read-only: it does not
write `progress.json`, mutate a manifest, approve, execute, reopen, close, or delete anything.

## Workspace summary

`summary` with no `--id` is workspace-wide and needs no active pointer:

- pointer validity and the currently bound item;
- counts of active, deferred, closed, abandoned, archived, malformed and no-evidence items;
- a bounded item list with the relevant current item, current decisions and lifecycle status;
- short prioritized decisions across items, so an unbound pending approval is not hidden;
- `workspace.present` and `workspace.state` distinguish a real empty workspace from a wrong working
  directory (`NOT_FOUND`); `counts.ignored` and an `unknown` entry report a nonconforming `WI-*`
  directory name instead of silently hiding it;
- `truncated` with omitted counts, and `unknown` with the damaged item and reason.

`summary --id <id>` is the existing item drill-down and validates the id before reading. `--limit`
and `--decision-limit` bound the workspace output (defaults 8 and 12, maximum 50); per-item rows show
at most five decisions, while the top-level `decisions` array is aggregated before slicing and is
therefore not silently capped. Workspace item rows use counts for `current`; `summary --id` returns
the full arrays. Malformed legacy evidence is reported per item; one
damaged item never hides the rest. A missing pointer, a closed item, or an empty workspace is a
valid result, not an error. Reading the summary never binds, creates, repairs or writes anything.

## Compatibility (advisory)

`summary` also reports a read-only `compatibility` object. It is advisory context, not a gate and
not approval evidence:

- `runtime.sources` lists the known host state files — OpenCode
  (`.opencode/workflows/active.json`) and AGY (`.agents/ecc-opl/workflows/active.json`) — separately;
  `runtime.state` is `RECORDED`, `AMBIGUOUS`, `MALFORMED` or `NOT_RECORDED`. `AMBIGUOUS` means two
  usable sources report different work items or workflows; `MALFORMED` means no source is usable and
  at least one is damaged. A usable source plus a damaged other host stays `RECORDED`, with the
  damaged source carrying its error. The top-level runtime fields keep the OpenCode-first view for
  compatibility.
- `compatibility.install` reads `ecc-install-state.json` beside the installed helper. It reports the
  target, ECC version, manifest version and install time, then re-hashes only the identity-critical
  managed files (helper, state-store lock, OpenCode policy, AGY policy, `scripts/package.json`).
  `drift` is true when a recorded digest does not match, a file is missing, a path is a symlink, or
  the file cannot be read. A matched managed operation with no recorded digest is `NOT_RECORDED`,
  not drift.
- `compatibility.version.node` compares a plain `>=N` `engines.node` from the installed root's
  `package.json` with the running Node major; `null` means the root has no such requirement or the
  range is compound (for example `>=18 <21`).
- `compatibility.hostBehavior` is always `NOT_RECORDED`; no host-verification receipt is read.
  Projection or install evidence is not live host consumption.
- A missing receipt is `NOT_RECORDED`; damaged or unreadable evidence is `UNREADABLE`. Neither
  changes lifecycle state. Runtime `gates` are never read as approval and never clear a pending
  approval.

## Lifecycle statuses

Status is derived from recorded events, the manifest and validated lineage — never from the mere
presence of an artifact:

- plan — `NOT_RECORDED`, `UNREVIEWED`, `PENDING_APPROVAL`, `REVIEWED`, `APPROVED`, `FAILED`,
  `BLOCKED`, `SUPERSEDED`;
- implementation / TDD / review / verify / e2e — `NOT_RECORDED`, `RECORDED`, `PASSED`, `FAILED`,
  `BLOCKED`, `INCOMPLETE`, `PENDING_APPROVAL`;
- documentation — `NOT_RECORDED`, `CURRENT`, `STALE`;
- audits — `security`, `performance`, `database` and `accessibility`, each with `state` and the
  latest `{at, outcome, path, revision, scope, planSha256}` when available;
- item — `active`, `deferred`, `closed`, `abandoned`.

A state with a verified resolution is `PASSED` in the lifecycle even when its historical current
outcome was `fail`; `resolved` and `resolutionKind` remain available in the item detail.

`REVIEWED` means the plan itself passed but no matching owner approval is recorded. `APPROVED`
requires actual approval evidence: an `approval` artifact with `outcome: pass` and the plan's
`plan_sha256` (or a matching `amends` digest). A generic `pass` on a plan key is a review result, not
owner approval, and never clears a pending approval.

`coverage` lists workflows whose predecessors are recorded but whose own evidence is absent. They are
`NOT_RECORDED` with an `applicableBecause` explanation. Absent evidence is never `NOT_RUN`: no event
is `NOT_RECORDED` or `UNKNOWN` unless positive evidence says otherwise. A host's
`.opencode/workflows/active.json` may be reported as session-only context; it is not approval
evidence and never overrides the recorded lifecycle.

`nextActions` and `decisions` include more than approvals: pending approvals, blockers, failures,
incomplete work, unreviewed or reviewed-awaiting-approval plans, approved-not-started work,
interrupted TDD, reconciliation needs, `NOT_RECORDED` applicable workflows, stale docs, and deferred
items. Closed and abandoned items do not create open decisions.

## Lineage, amendment and resolution

New events may carry `event_id`, `plan_sha256`, `supersedes`, `amends`, `resolved_by` and `scope`.

- An `event_id` is unique within the item; a duplicate is rejected before the event is written.
- `supersedes` names an earlier event id. `amends` must match a recorded earlier plan digest. An
  unknown or ambiguous link is rejected; lineage only points backwards, so a cycle is impossible.
- A non-empty `scope` on the successor must match the predecessor's non-empty scope.
- A declared successor may retire an older key as an advisory lifecycle fact. The old pending
  approval moves to `historicalPending` (reason `superseded`) and the successor must earn its own
  approval. It never inherits the old approval.
- A failure, blocker or incomplete state is resolved only by a verified declared successor, an
  explicit passing `resolved_by` reference, or an existing same-key pass; a pending approval
  additionally requires an approval artifact. A non-pass event with `--resolved-by` is rejected at
  append time. An unrelated pass stays `needsReconciliation`; it is not a resolution.
- Amendment impact is scope-aware. `amendments[]` lists the amended baseline, the events linked by
  digest or scope, and the events whose impact is unknown because they carry no link. It never
  invalidates a whole item by default.

Historical events are never deleted or rewritten. An old timeline that already contains an invalid
link is reported in `lineageIssues`, not "repaired" by guessing.

## Owner-controlled lifecycle and parallel work

`bind` never reopens a closed or deferred item. Rebinding by id or by the same slug is refused with
an advisory message and exit 1; the explicit `reopen --id <id>` choice is required. A different slug creates
or resumes unrelated work normally. `defer` records a deliberate pause; `close --abandon` records an
abandoned outcome. Deferred and abandoned items are not successful completion.

The `.ecc-opl/active` pointer is a cooperative discovery hint, not a session identity. Parallel
sessions should pass explicit `--id` values (the command surfaces already do). The workspace summary
is safe to read while writers append; there is no lock stealing, TTL guess or background process.

## When a choice is genuinely needed

Offer real owner decisions: resume, review/approve through the existing workflow, amend, defer,
close/abandon, or start unrelated work. Use a supported native question tool when available;
otherwise ask one concise question. Never force a choice for a clear unrelated task.

If a question is recorded, store only option ids/labels and the selected id in a small JSON record;
never free-form private text, secrets, or an agent-created signature.

## Negative and positive acceptance

A project may have an unapproved plan, incomplete TDD, a missing performance audit and stale docs.
When the owner asks for an unrelated permitted task, the agent proceeds without a new gate or a
forced continuation choice. Existing plan-approval and security safeguards still apply to the
specific operation they govern.

When a task genuinely resumes existing work, the summary identifies the item and the next decision,
the owner makes an actual choice, and no approval is inferred from the agent's own record.

## Runtime notes

- OpenCode may run the installed `summary` at session start or before substantial work and may record
  a native question/answer through the existing `append` interface.
- AGY CLI reads the same installed files; project-local AGY delivery uses the policy/`AGENTS.md`
  instruction and has no native question-tool mapping or AGY-native confirmation implementation.
- The source document, the installer projection, the installed file, and live runtime consumption are
  different surfaces. A passing projection test is not evidence that a live host consumed it.
- No background process, daemon, scheduler, MCP server or heartbeat is involved.
