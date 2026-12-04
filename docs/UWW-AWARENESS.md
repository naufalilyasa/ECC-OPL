# UWW awareness

The Unified Workflow Workspace (UWW) records unfinished work in the project-local `.ecc-opl/`
workspace. Awareness is advisory: it helps a main agent avoid asking the owner to repeat context, but
it never grants execution authority and never creates a mandatory gate.

## Read the smallest thing that answers the question

| Situation | Read |
|---|---|
| Simple or clearly scoped task | Nothing. Proceed directly. |
| Substantial engineering work | `node scripts/lib/work-item/work-item.js summary` — one bounded JSON object |
| Resume, amend, or lifecycle change | The item's `timeline.jsonl` and the exact artifacts it names |
| Explicit project-health or release request | Broader coverage and compatibility evidence |

After compaction, reload the summary, not the full history. The summary is read-only: it does not
write `progress.json`, mutate a manifest, approve, execute, reopen, close, or delete anything.

## Summary contract

`summary [--id <id>]` prints:

- work item id, slug, status and whether it is the bound item;
- event and workflow counts;
- current pending approvals, blockers, failures and incomplete work;
- resolved count, workflows, the alias→canonical map, canonical counts, last event and next actions.

If `progress.json` is absent, the summary derives the same view in memory from the timeline and still
writes nothing.

## Current versus history

`progress.json` keeps historical outcome counts in `outcomes` and adds a current view:

- `currentOutcomes` counts the current state per key;
- `workflows[wf].states` carries `current`, `history`, `resolvedAt` and `resolvedBy`;
- `pendingApprovals`, `blockers`, `failures`, `incomplete` and `nextActions` are current-only.
- `needsReconciliation` lists unresolved keys that have a later pass on a different path/run/
  revision/scope/digest; they are not marked resolved. `relatedPass` names the event that needs
  owner/lineage reconciliation.
- `canonicalWorkflows` is the alias-to-canonical map; `canonicalWorkflowCounts` aggregates event
  counts by canonical name.

A key is the workflow, artifact, verbatim path, and optional run, revision, scope and plan digest.
A pass on a different path, run, revision, scope or digest does not clear a failure or pending
approval. A later non-pass clears an earlier resolution marker. Historical events are never deleted
or rewritten.

## Event fields

New events may carry `event_id`, `plan_sha256`, `supersedes`, `amends`, `resolved_by` and `scope`.
`plan_sha256` must be 64 hex characters. Unknown workflow or artifact-kind values are accepted with a
warning so legacy commands keep working; aliases such as `implement` → `implementation` and
`code-review` → `code-review-quick` are normalized only in `canonicalWorkflows`/counts.

## When a choice is genuinely needed

Offer real owner decisions: resume, review/approve through the existing workflow, amend, defer,
close/abandon, or start unrelated work. Use a supported native question tool when available;
otherwise ask one concise question. Never force a choice for a clear unrelated task.

Closing or abandoning is an owner decision distinct from completion. If a question is recorded, store
only option ids/labels and the selected id in a small JSON record; never free-form private text,
secrets, or an agent-created signature.

## Negative acceptance

A project may have an unapproved plan, incomplete TDD, a missing performance audit and stale docs.
When the owner asks for an unrelated permitted task, the agent proceeds without a new gate or a
forced continuation choice. Existing plan-approval and security safeguards still apply to the
specific operation they govern.

## Runtime notes

- OpenCode may call `summary` at session start or before substantial work and may record a native
  question/answer through the existing append interface.
- The policy expects AGY to read the same files read-only; no AGY-native question-tool mapping or
  confirmation implementation is included or evidenced by this patch.
- No background process, daemon, scheduler, MCP server or heartbeat is involved.
