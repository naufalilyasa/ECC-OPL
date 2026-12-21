# Requirement-evidence template

Copy this for every owner requirement. Every field is mandatory unless marked optional.

```yaml
requirement:
  id: ORCH-REQNN
  original_text: "<owner's words, verbatim>"
  source:                       # where the words come from
    path: "<file>"
    sha256: "<64 hex>"
    line_range: "<a-b>"
  paraphrase: "<one line; never replaces original_text>"

candidate:
  id: ECC-OPL-MAIN-AGENT-TASK-ORCHESTRATION-OPTION-B-CANDIDATE-001
  path: "<path to the candidate or the artifact under test>"
  sha256: "<64 hex>"
  captured_at: "YYYY-MM-DD HH:MM zone"   # metadata only; never identity

freshness:
  baseline: "<repo HEAD or source identity the evidence belongs to>"
  valid_if: "<condition; e.g. candidate hash unchanged>"
  stale_if: "<condition>"

evidence:                       # one entry per claim
  - claim: "<what this proves>"
    method: "<command | file:line | fixture>"
    output_ref: "<path in package or external historical reference>"
    content_sha256: "<64 hex of the exact evidence content | n/a for external historical>"
    provenance: OBSERVED | HISTORICAL | EXECUTOR_REPORTED | BRIEF_ASSERTED
    status: PASS | FAIL | BLOCKED | NOT_RUN | NOT_APPLICABLE
    qualification: "<scope limit, or null>"

completed_scope: "<what is actually done, with evidence ids>"
residual: "<known remaining work, or none>"
blocker: "<what prevents progress, or none>"
not_run: "<checks that did not run + exact reason>"
not_verified: "<claims with no determination + why>"
unknown_outcome: "<actions whose result is unknown; reconcile before retry, or none>"

further_work:
  needs_owner_decision: true | false
  proposed_scope: "<scope>"
  proposed_route: "<existing workflow command>"

acceptance:
  original: "<the acceptance as the owner stated it>"
  reroute_changes:               # empty unless the owner changed it
    - change: "<exact change>"
      authorized_by: "<owner message + time>"
```

## Rules

- `original_text` is quoted, never rewritten. If only a paraphrase exists, say so in the source
  field and mark the original NOT VERIFIED.
- **Identity is content**: the SHA-256 of the exact content. A timestamp is supporting metadata,
  never identity. The same path and date with different content is a different artifact.
- Every `PASS` entry needs a method and an output reference. No path, no PASS.
- `procedure` evidence (a command ran) and `substantive` evidence (the requirement is met) are
  separate claims.
- A stale or foreign candidate's evidence is rejected, not merged.
- Unknown outcome is reported as `UNKNOWN_OUTCOME`; it is never summarized as success and the
  action is not repeated before reconciliation.
- If the requirement is missing or unreadable, completion is uncertain: report
  `PARTIALLY VERIFIED` at best.
