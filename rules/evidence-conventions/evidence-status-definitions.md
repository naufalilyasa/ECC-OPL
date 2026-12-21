# Evidence status definitions (reuses the `verify` vocabulary)

Source vocabulary: `~/.config/opencode/commands/verify.md` section 3 and
`skills/verification-loop`. This file only clarifies how the candidate applies it; it does not
invent a new runtime state.

## Per-check status (exactly one)

| Status | Meaning | Required with it |
|---|---|---|
| `PASS` | The applicable check ran and its predicate was met | command, exit code, evidence path |
| `FAIL` | The check ran and the predicate was not met | command, exit code, what failed |
| `BLOCKED` | Environment or a required dependency prevented the check | what blocked it |
| `NOT_RUN` | Declared or applicable, but not executed | exact reason |
| `NOT_APPLICABLE` | The check does not apply to this task | exact reason |

## Aggregate verdict (one)

`VERIFIED` (every applicable required check ran and passed) · `PARTIALLY VERIFIED` (some did not
run) · `FAILED` (at least one failed) · `BLOCKED` (environment prevented verification).
Readiness is never a ratio of passed checks. If any applicable required check is `FAIL`, the
verdict **is** `FAILED`; it is never rounded to `PARTIALLY VERIFIED` or `BLOCKED`. `PARTIALLY
VERIFIED` requires no failures. `BLOCKED` is not a euphemism for a known failure.

## Reporting-only labels (not runtime states)

- `NOT_VERIFIED` - no determination is possible from the evidence. **Never** upgrade it to PASS
  because a file exists, a command name is known, or a test is named after the requirement.
- `UNKNOWN_OUTCOME` - the result of an action is not known. It is a **reporting category**, not a
  new runtime state. Not success. Not safe to repeat; reconcile first.
- `RESIDUAL` - known remaining work or limit, deliberately separated from completed scope.
- `BLOCKER` - something prevents completion and needs a decision or an environment change.
- `DEFERRED` - consciously postponed by the owner; not verified and not claimed.

## Rules

1. **Procedure evidence is not a substantive result.** "The command was run", "the test is green",
   "the file exists" prove a procedure happened, not that the requirement is satisfied.
2. **Green tests are not acceptance.** A passing test proves only what it asserts. If no test
   asserts the owner's requirement, the requirement is NOT VERIFIED even when the suite is green.
3. **Candidate identity and freshness.** Exact content identity - the SHA-256 of the content, an
   immutable revision - is the basis of evidence. A timestamp is supporting metadata, never
   identity. Evidence with no content identity is `NOT_VERIFIED` or historical-limited. Evidence
   from a different candidate, or older than the last relevant change, is stale and must be
   rejected until refreshed. Same path + same date with different content = different artifact;
   the old evidence is not proof.
4. **Original acceptance is preserved.** Record the owner requirement verbatim at intake. A reroute
   may change the route, never the acceptance silently; any change is an explicit owner decision.
5. **Partial work is reported partially.** Completed scope, residual and blocker are separate
   lines. A task with a blocker is not closed as clean.
6. **Missing approval is missing authorization.** No approval record means no authorization, even
   when the task "obviously" should proceed.
7. **Source present is not active.** Code on disk (`source present`) is not `configured`, not
   `observed active`, not `behavior verified`. State which layer a claim belongs to.
8. **Documentation PASS is not operational PASS.** When a control only checks that text exists,
   record `PASS (documentation)` with a qualification; never present it as proof that the behavior
   happens.
9. **The maximum-2 requirement is recorded** even where its enforcement is unproven (see B4).
10. **Residual vs follow-up.** A residual required for acceptance keeps the task incomplete. An
    optional follow-up outside the accepted scope does not turn a completed task into a failure -
    but it is offered separately, never silently folded into scope. `NOT_APPLICABLE` is justified,
    not a way to skip a required check.
