# Completion report template

Use at the end of a task. Keep the sections; delete no section, write `none` instead.

```markdown
# Completion report: <task>

## Original requirement
<verbatim owner requirement + source path/hash/line>

## Route
<chosen workflow command/skill> because <reason>. Reroutes: <old -> new, reason, time>.

## Acceptance (original)
<the acceptance as stated by the owner>

## Completed scope
- <item> - evidence: <command/file:line/output ref>

## Evidence
| Check | Status | Command / method | Result | Qualification |
|---|---|---|---|---|
| <check> | PASS/FAIL/BLOCKED/NOT_RUN/NOT_APPLICABLE | <cmd or file:line> | <actual> | <scope> |

Aggregate: VERIFIED / PARTIALLY VERIFIED / FAILED / BLOCKED
(If any applicable required check is FAIL, the aggregate IS FAILED - never rounded to PARTIALLY VERIFIED or BLOCKED.
PARTIALLY VERIFIED is only for NOT_RUN/BLOCKED checks with no failure. BLOCKED is an environment/dependency verdict.)

Applicable checks: <which checks apply; NOT_APPLICABLE needs a reason>

## Residual
<known remaining work, or none - say whether it is REQUIRED for acceptance or a FOLLOW-UP outside the accepted scope>

## Blocker
<what blocks, or none - BLOCKED is not a euphemism for FAILED>

## Not run
<check + exact reason>

## Not verified
<claim + why no determination>

## Unknown outcome
<action whose result is unknown: reconciled? how / still open. Never "safe to retry" without reconciliation.>

## Follow-up offered (owner decides)
- Scope: <...>
- Proposed route: <existing command>
- Owner decision needed: yes/no

## Owner gates (not crossed)
push / merge / deploy / production / submission / npm: <crossed? never by this report>

## Limits of this report
<static vs live evidence, candidate identity/freshness, enforcement scope>
```

## Rules

- A report with any residual, blocker, NOT RUN or NOT VERIFIED is not a clean completion. Say
  `PARTIALLY VERIFIED` or `BLOCKED`; never round up.
- A **known material failure is FAILED**, however much else passed. It is never downgraded to
  PARTIALLY VERIFIED or BLOCKED.
- A task is **not** a failure because an out-of-scope improvement exists. Offer that as a separate
  follow-up; do not fold it into acceptance.
- `NOT_APPLICABLE` is a justified verdict, not a way to skip a required check.
- All templates use the same status semantics as `evidence-status-definitions.md`.
- Do not hide a residual behind the word "done".
- Do not present a followed instruction as a runtime guarantee.
- A green test is evidence for what it asserts, not for the owner requirement.
- The maximum-2 subagent requirement stays recorded even where enforcement is unproven.
