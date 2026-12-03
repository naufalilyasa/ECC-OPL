# P4b mandatory specialist external review

P4b lets an explicitly owner-authorized, verified external Herdr peer satisfy the mandatory
`plan-reviewer` or `code-reviewer` review step for `/plan` and `/code-review-quick`. Native review
remains the default. The three-round review cap, bounded recovery, exact-digest review, separate
owner implementation confirmation, approval recorder, and TDD preflight are unchanged.

## Configuration

Configure the real specialist role through the existing P1 resolver. Do not configure
`mandatory-review`; it is the internal routing capability and authority role.

```jsonc
// ~/.config/ecc-opl/config.jsonc or .ecc-opl/config.jsonc
{
  "version": 1,
  "roles": {
    "plan-reviewer": { "runtime": "antigravity-cli", "delegation": "herdr" },
    "code-reviewer": { "runtime": "opencode", "delegation": "herdr" }
  }
}
```

An absent specialist role resolves native (the mandatory external path is unavailable, not a
configuration error). A configured role alone does not authorize dispatch. `model: null` and
`variant: null` inherit the peer's native settings; an explicit model or variant that Herdr cannot
verify fails closed.

## Owner flow

1. The owner passes the literal `--external-mandatory-review` token in `$ARGUMENTS`. The command
   strips it from the objective. A typo or a configuration role is not consent.
2. The bridge prepares the exact assignment: command, configured specialist role,
   `mandatory-review` capability, peer runtime, repository, assignment id, objective, artifact path
   and digest, reviewed snapshot digest, requested model/variant, evidence mode/item, command
   class, and exact prompt bytes. It returns one `bindingSha256`.
3. The owner confirms that exact binding and attests the peer did not author the reviewed artifact.
4. The bridge dispatches exactly once. It never resubmits after an uncertain submission, timeout,
   stall, block, or session/identity change, and never substitutes a peer.
5. A verified mandatory result is `advisory: false`, `decisionEligible: true`,
   `authority: 'mandatory-specialist-review'`. It is decision-eligible for the review step only. It
   never approves implementation, flips `gates.*`, answers an owner prompt, or writes workflow
   state.
6. The owner's implementation confirmation remains a separate file and decision. `/plan` passes the
   strict review evidence to `approval-handoff.js` only after that separate confirmation.

## `/plan` evidence

The assignment must carry a real plan artifact and its digest. A mandatory `/plan` review cannot bind
`n/a`: prepare refuses with `ROUTING_ARTIFACT_UNAVAILABLE`, and the recorder refuses a result whose
reviewed digest is not 64-hex.

Bound mode writes a full report and a strict evidence file under the work item's `review/`
directory. Standalone mode uses the existing unbound `docs/plans/` project-relative pattern and
never creates or mutates `.ecc-opl/`. The strict evidence file contains exactly:

```
verdict: <APPROVE|REQUEST_CHANGES|BLOCKED>
reviewed_plan_sha256: <64-hex>
```

`approval-handoff.js` accepts it only when the verdict is `APPROVE`, `blockers_open` is 0 in the
review object, and the digest equals the plan digest. Extra lines, duplicate keys, a wrong digest,
or a non-APPROVE verdict are refused.

## `/code-review-quick` evidence

The command builds a canonical review-scope manifest under the bound item's `evidence/` directory.
The manifest carries the repository/worktree identity, base/target, sorted scoped paths, statuses,
per-file content hashes, and `scopeSha256`. The peer must echo `scopeSha256` as `REVIEWED_SHA256`;
`ARTIFACT SHA-256` remains the manifest-bytes digest. The bridge recomputes the live snapshot before
input and again before accepting the result. A changed, replaced, missing, symlinked, or out-of-scope
file discards the result with `RESULT_ARTIFACT_CHANGED`, even when the manifest bytes are unchanged.

Bound mode writes a full report and the same strict evidence file under `review/`. The
`reviewed_plan_sha256` value is the review-scope digest; the field name is retained because
`approval-handoff` fixes the shared evidence contract. Standalone `/code-review-quick` mandatory
mode is refused before dispatch with `ROUTING_STANDALONE_EVIDENCE_UNSUPPORTED`: it has no existing
strict standalone review-evidence path. Native standalone review is unchanged.

## Failure and limits

- A failed, incomplete, denied, unavailable, timed-out, stalled, blocked, session-changed, or
  artifact/snapshot-changed mandatory attempt is `ok: false`, `decisionEligible: false`,
  `result: null`, and writes no evidence. It never falls back to native silently, never resubmits,
  and counts as one review round. The owner must explicitly choose the next step.
- The mandatory prompt requires `AUTHORITY: MANDATORY_SPECIALIST_REVIEW`; a missing or different
  value is refused. An advisory result carrying the marker is refused, and a mandatory result cannot
  be recorded as advisory.
- Independence is owner-attested and cooperative. The bridge selects a peer in a different pane
  than the caller and revalidates that peer's `agent_session` before input and after submission; it
  cannot prove the peer read the exact bytes or that the owner's attestation is true. Read-only is
  cooperative, not filesystem isolation.
- No external result is an approval. No external result imports the approval recorder, invokes the
  TDD preflight, writes workflow state, or answers a host prompt. The only supported mandatory
  destinations are `plan-reviewer` within `/plan` and `code-reviewer` within `/code-review-quick`.
- Successful mandatory operation uses already eligible peers. The separately authorized live canary
  may create temporary disposable test workers; that is not a product spawn path.
