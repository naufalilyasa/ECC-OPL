# Agent routing — native and Herdr contract (P3 + P4a)

`scripts/agent-routing/` is the reusable routing and transport capability that consumes the closed
P1 unified-configuration resolver. P3 delivered the capability. P4a adds one executable workflow
bridge and integrates it into `/plan` and `/code-review-quick`; see
`docs/P4-WORKFLOW-INTEGRATION.md`.

Public entry point: `scripts/agent-routing/index.js`.

```js
const {
  resolveRoutingDecision,
  dispatchExternalAssignment,
  createHerdrTransport,
  verifyAssignmentResult,
  planSupplementalReview,
  prepareRun,
  dispatchConfirmedAssignment,
  recordAdvisoryEvidence,
  RoutingError,
} = require('./scripts/agent-routing');
```

## What this layer does not do

- No live dispatch in any test or verification run; every default test path injects a fake transport.
- No automatic worker spawn. The default routing and test paths never split panes, create
  workspaces, address machines, or send keys. The separately authorized one-shot
  `worker-provisioning.js` helper may split one pane and start one task-owned worker only with the
  explicit `--external-provision-worker` permission; it reuses an eligible worker first and cleans
  up only the worker it created.
- No provider or authentication access, and no model-switching instructions.
- No workflow-state write, no approval recording, no gate mutation.
- No mandatory-specialist replacement on the advisory/P4a path, and no second resolver. The
  separately authorized P4b mandatory external review is defined in
  `docs/P4B-MANDATORY-EXTERNAL-REVIEW.md`; it satisfies only the selected review step and never
  approves or writes workflow state.

## Three distinct layers: discovery, binding, dispatch

The layers are separate, and none of them is proof of the next:

1. **Discovery** — an `# ecc-discovery:` block or `resolveCommandCapability` proves only that a
   helper file is findable in the selected root. It does not bind a run and does not dispatch.
2. **Work-item binding** — `work-item.js bind` records the run identity. A requested binding that
   fails exits non-zero; it never downgrades to a standalone success, and a later pointer move does
   not retarget evidence that is already bound to an item.
3. **Runtime dispatch** — the owner-authorized routing step in `scripts/agent-routing/`. Discovery
   or binding success is never recorded as dispatch evidence; dispatch requires its own record.

## Separation of concerns

Six decisions stay separate:

1. **Resolved preference** — `resolveRoutingDecision` calls `resolveAgentConfig` and nothing else
   reads configuration.
2. **Runtime and role eligibility** — checked against caller-supplied catalogues.
3. **Model and variant compatibility** — requested vs known-supported vs actual peer value.
4. **Existing workflow permission** — the R4 command class.
5. **Owner authorization** — a separate record, validated at dispatch.
6. **Transport execution** — the only layer that writes to a peer.

The P1 contract is preserved verbatim: `decision.resolver.authorizedToDispatch` is always `false`.
A routing decision is not an authorization, and the decision object carries no dispatch boolean.

## Runtime and backend compatibility

| `delegation` | resolved runtime | outcome |
|---|---|---|
| `native` | equals the current runtime | `mode: native`, `transport: caller`, no authorization record |
| `native` | differs from the current runtime | `ROUTING_RUNTIME_MISMATCH` |
| `none` | any | `mode: none`, `transport: none`; no peer lookup, no prompt |
| `herdr` | either runtime, command class A or B | `mode: external`, `transport: herdr`, authorization required |
| `herdr` | any, command class C or D | `ROUTING_COMMAND_NOT_PERMITTED` |

`runtime: "current"` is resolved by P1 before P3 sees it. An explicit `runtime`, `model`, or
`variant` is never replaced, defaulted, or dropped. `model: null` and `variant: null` preserve the
documented native-inheritance semantics and are never verified.

Same-runtime `herdr` is one path, not a second routing mode: it is an external one-hop assignment to
a verified same-kind peer pane. A caller that wants an in-process subagent uses `delegation: native`;
`herdr` always means a separate pane.

### Command classes

| Class | Commands | Permitted external role |
|---|---|---|
| A | `/plan`, `/code-review-quick`, `/verify`, `/update-docs`, `/deep-research` | `advisory-review` |
| B | `/e2e`, `/performance-audit`, `/design-build`, `/plan-prd` | `evidence-only` |
| C | `/tdd`, `/refactor-clean`, `/security-audit` | none — refused |
| D | `/typography` | none — refused |

The resolved role must equal the role the class permits, and the peer runtime's role catalogue must
declare that role. On the advisory/P4a path, **every external result is supplemental evidence**:
`advisory: true`, `decisionEligible: false`, `authority: 'advisory-evidence-only'`. A class A or
class B advisory result never becomes a mandatory-specialist decision or an approval. The separately
authorized P4b mandatory external review is the one exception: a verified mandatory result is
`advisory: false`, `decisionEligible: true`, `authority: 'mandatory-specialist-review'`, and it
satisfies only the selected `plan-reviewer` or `code-reviewer` review step; it never approves
implementation or writes workflow state.

## P4b mandatory external review

P4b is a separate, owner-authorized path for `/plan` and `/code-review-quick` only. The user
configures `plan-reviewer` or `code-reviewer` through the P1 resolver; `mandatory-review` is the
internal capability and authority role, never a configurable role. The per-run
`--external-mandatory-review` token, the exact binding confirmation, and the independence
attestation are required. `/plan` binds the plan digest; `/code-review-quick` binds a canonical
review-scope manifest and the `scopeSha256` of the actual code snapshot. A mandatory result must
carry `AUTHORITY: MANDATORY_SPECIALIST_REVIEW`; it is decision-eligible for the review step only and
never an approval. See `docs/P4B-MANDATORY-EXTERNAL-REVIEW.md`.

## Model and variant contract

| Value | Source |
|---|---|
| `requested` | Resolver output. `null` means inherited. |
| `known` | Caller-supplied `runtimeCatalog[runtime].models` / `.variants`. |
| `actual` | A supported peer field (`peer.model`, `peer.variant`, or the same keys under `peer.agent_session`). |

- An explicit value must appear in the selected runtime's catalogue. A missing catalogue is
  `ROUTING_MODEL_CATALOGUE_MISSING` / `ROUTING_VARIANT_CATALOGUE_MISSING`; an absent entry is
  `ROUTING_MODEL_UNKNOWN` / `ROUTING_VARIANT_UNKNOWN`. No model identifier is hardcoded.
- For an external assignment, an explicit value must also be proven against the selected peer. The
  installed Herdr CLI exposes no structured model or variant field — `herdr agent list` and
  `herdr agent get` return `agent`, `pane_id`, `cwd`, `agent_status`, `agent_session`, and
  sometimes `interactive_ready`, never a model. The transport therefore fails closed with
  `ROUTING_MODEL_UNVERIFIABLE` / `ROUTING_VARIANT_UNVERIFIABLE` unless the peer object actually
  carries the value; a difference is `ROUTING_MODEL_MISMATCH` / `ROUTING_VARIANT_MISMATCH`.
- The rendered terminal status line is not a supported structured source and is never parsed.
- `agent_session` is a **session identity**, not a model source: Herdr 0.9.5 reports
  `{ agent, kind, source, value }`, where `value` is an opaque session id. It is used by the peer
  identity contract below and never interpreted as a model or variant.

## Owner authorization

`dispatchExternalAssignment` requires one record and validates every field:

```js
{
  authorized: true,
  command: 'code-review-quick',
  role: 'advisory-review',
  peerRuntime: 'antigravity-cli',
  repository: '/abs/repository/path',
  assignmentId: 'P3-REVIEW-20261203-01',
  scope: 'supplemental-advisory-review'
}
```

A missing or `false` record is `ROUTING_OWNER_AUTHORIZATION_REQUIRED`. Any field that does not match
the decision, the resolved repository, or the assignment is `ROUTING_AUTHORIZATION_MISMATCH`.

**This is a cooperative boundary, not authentication.** A record supplied by the calling process is
not cryptographically authenticated owner permission. `HERDR_ENV=1`, a valid configuration, and a
live peer are preconditions, never permission. P3 introduces no authentication framework and makes
no claim of mechanical read-only enforcement; read-only is cooperative, exactly as the R4 prompt
states.

### P4a binding and single-use confirmation

The lower-level `dispatchExternalAssignment` validates the record above. The workflow bridge adds a
binding layer on top:

- `planSupplementalReview` finalizes the complete assignment and computes `bindingSha256` over the
  command, role, peer runtime, repository, assignment id, exact objective, artifact path and digest,
  scope, requested model/variant, command class, and the exact prompt bytes.
- `prepareRun` writes one prepared record under
  `${XDG_STATE_HOME:-$HOME/.local/state}/ecc-agent-routing/<repository-digest>/`, with a 2-hour TTL.
- The owner confirms `bindingSha256`. `dispatchConfirmedAssignment` recomputes the binding and the
  artifact digest, renames the record to a single-use `consuming` state, dispatches once, then
  revalidates the artifact before accepting the result.
- A replay is `ROUTING_CONFIRMATION_CONSUMED`; a mutation is
  `ROUTING_CONFIRMATION_MISMATCH`; an artifact changed during the run is
  `RESULT_ARTIFACT_CHANGED` and the result is incomplete.
- Bound evidence resolves the trusted work-item helper from the managed install tree
  (`<root>/scripts/lib/work-item/work-item.js`) and verifies its `state-store/file-lock.js` dependency;
  a consumer project does not need ECC-OPL source. An explicit override must resolve inside the
  managed root or the repository, never by filename alone.
- The independence attestation is dispatch-time only. `prepare` rejects it instead of accepting an
  inert flag before the owner has seen the exact binding digest.

The prepared record is not signed. Another same-user process can forge or delete it, and the TTL is
the only automatic cleanup. This prevents ordinary coordinator replay and post-confirmation mutation;
it does not authenticate a human identity.

## Peer discovery and identity

1. `HERDR_ENV` must be `1` (`ROUTING_HERDR_ENV_MISSING`) and `HERDR_PANE_ID` non-empty
   (`ROUTING_HERDR_PANE_MISSING`).
2. `herdr agent list`, filtered by exact `cwd`, intended agent kind (`opencode` or `agy`), and
   `pane_id != $HERDR_PANE_ID`.
3. Exactly one match. Zero is `HERDR_PEER_NOT_FOUND`; two or more is `HERDR_PEER_AMBIGUOUS`.
4. Revalidate with `herdr agent get <pane_id>` immediately before input: same `pane_id`, same
   `agent`, same `cwd`, same structured `agent_session`, `agent_status` in `idle`/`done`, and
   `interactive_ready !== false`. Otherwise `HERDR_PEER_IDENTITY_MISMATCH`,
   `HERDR_PEER_SESSION_CHANGED` or `HERDR_PEER_NOT_READY`; a blocked peer is `HERDR_BLOCKED` and
   receives no input.
5. `agent_session` is required. Absence at selection or revalidation is
   `HERDR_PEER_SESSION_UNVERIFIABLE` with zero prompts; a `null`-versus-`null` comparison is never
   treated as identity proof. The same session is rechecked after a confirmed submission and at
   every reconciliation `get`; a change means the answer cannot be attributed to the assignment.
6. Peer and worker `cwd` identity is exact path equality, so a parent repository never matches a
   linked worktree. A session export may record a subdirectory of the same worktree; that broader
   match is used only for session-directory attribution, never for peer selection.

## Worker provisioning

`worker-provisioning.js` is a separate one-shot helper over the same resolver, transport and bridge.
It reuses one eligible idle/done worker whose `cwd` is exactly the repository, or provisions one
task-owned pane only with explicit `--external-provision-worker` permission. It never answers a
dialog, never selects among ambiguous peers, and never closes a reused or owner worker. A blocked
pane is left for the owner.

## Transport lifecycle

- `createHerdrTransport()` uses argument arrays and `shell: false`. No shell string is built from
  configuration or peer output, and peer output is never executed. A missing binary is
  `HERDR_CLI_UNAVAILABLE`; a killed submission is reported as a timeout so it is reconciled rather
  than reported as an infrastructure error that invites a resend.
- Exactly one `prompt` call per dispatch. Completion is never inferred from a settled status: the
  rendered answer is read until a complete structured result verifies, a single bounded
  reconciliation budget expires, or the transcript stops changing.
- `outcome.submitted` is tri-state: `true` means Herdr confirmed submission, `false` means the peer
  rejected it before input, and `null` means delivery is unprovable (timeout, stall, unknown status,
  or a transport error after invocation). A `null` submission must never be re-dispatched, and is
  reported as `incomplete` rather than "not sent".
- On the advisory path, every outcome is advisory: `advisory: true`, `decisionEligible: false`,
  `authority: 'advisory-evidence-only'`. A verified mandatory outcome is `advisory: false`,
  `decisionEligible: true`, `authority: 'mandatory-specialist-review'`; it is decision-eligible for
  the selected review step only. There is no approval field.
- `agent_blocked` → `HERDR_BLOCKED`, no input, one read for the dialog text, no answer.
- `timeout` / `agent_prompt_stalled` → no resubmission. Reconcile with `get`, at most one `wait` while
  still `working` (bounded by the caller's `timeoutMs`), then the same bounded answer reconciliation.
  If the peer is not `idle`/`done` after that wait — still working, unknown, or gone — the outcome is
  `incomplete` with `HERDR_TIMEOUT` / `HERDR_PROMPT_STALLED` and nothing is read or accepted.
- A confirmed submission revalidates pane, session, cwd, readiness and an explicit model on every
  reconciliation attempt; a replacement or drift means the answer cannot be attributed.
- The answer reconciliation uses one overall budget (`reconciliationTimeoutMs`, default 15s) and a
  fixed read interval, with an early exit when the transcript stops changing. It never resets the
  full prompt timeout per read and never polls without sleeping.
- The bridge revalidates the artifact digest through a pre-submit hook after peer and model checks
  and immediately before `transport.prompt`, and again before accepting a returned result; a change
  sends no input or discards the result.
- No dialog answer, no recursion, no spawn.

## Result verification

The R4 prompt renders the template as quoted `> ` lines and asks the peer to reply with the same
lines at column zero, without the markers. A renderer that indents its whole content area (AGY
rendered every answer line with two leading spaces) is supported through a narrowly scoped,
block-wide indentation of zero to four spaces: the `ASSIGNMENT:` header and every contract field must
carry exactly the same prefix. A field with a different indentation cannot join the block, and
arbitrary prose is never trimmed into a field.

The peer answers with:

```text
ASSIGNMENT: <id>
VERDICT: <APPROVE|REQUEST_CHANGES|BLOCKED>
REVIEWED_SHA256: <64-hex|n/a>
BLOCKERS_OPEN: <n>
FINDINGS: <bullets with file:line, or "none">
RESULT: COMPLETE
```

`verifyAssignmentResult` parses the transcript as assignment-scoped blocks. Only a block carrying the
terminal `RESULT: COMPLETE` marker is a candidate. A completed block for a *distinct* assignment in
scrollback is ignored; a second completed block for the *current* assignment is refused rather than
choosing the latest. When the transcript still contains the submitted prompt echo, only a block below
the last echo is attributable to this submission, and an answer that has been superseded by a newer
completed assignment is refused. A prompt echo is ignored because it has no completion marker.
Within the completed block it rejects a missing assignment, a stale assignment, a missing or
duplicated field, an invalid verdict, a malformed digest, a digest that differs from the expected
artifact, a non-safe-integer blocker count, an empty `FINDINGS`, a no-findings marker on a
non-APPROVE verdict, and an inconsistent verdict/blocker combination. `APPROVE` requires zero
blockers and allows `none`; `REQUEST_CHANGES` requires at least one substantive finding;
`REQUEST_CHANGES` and `BLOCKED` are preserved and never reinterpreted.

The returned object is advisory (`advisory: true`) unless a mandatory result was verified, in which
case it is `advisory: false`, `mandatory: true`, `authority: 'mandatory-specialist-review'`. It has
no approval field, and the module never imports workflow state, the approval recorder, or the
preflight helper. A composed test proves a workflow-state fixture is byte-identical after a full
dispatch.

## Installed layout

| Installed path | Content |
|---|---|
| `<root>/scripts/agent-routing/decision.js` | pure decision layer |
| `<root>/scripts/agent-routing/herdr.js` | bounded transport |
| `<root>/scripts/agent-routing/verdict.js` | completion-bound result verifier |
| `<root>/scripts/agent-routing/workflow-bridge.js` | P4a prepare/dispatch/record bridge + CLI |
| `<root>/scripts/agent-routing/worker-provisioning.js` | one-shot reuse/provisioning helper |
| `<root>/scripts/agent-routing/index.js` | public surface |
| `<root>/scripts/lib/agent-config/resolver.js` | closed P1 resolver, unchanged |
| `<root>/scripts/lib/jsonc.js` | P1 JSONC parser, unchanged |
| `<root>/scripts/lib/work-item/work-item.js` | trusted bound-evidence helper |
| `<root>/scripts/lib/state-store/file-lock.js` | helper dependency, installed with it |
| `<root>/schemas/agent-config.schema.json` | P1 configuration schema |
| `<root>/scripts/node_modules/<package>/…` | pruned Ajv runtime closure |
| `<root>/scripts/package.json` | `{"type":"commonjs"}` boundary |

`<root>` is `~/.config/opencode` for the OpenCode home target and `<project>/.agents` for the
Antigravity CLI project target. `vendor/agent-routing/NOTICE.md` records the vendored versions and
licences. The distribution test loads the installed copy and proves `ajv` resolves inside the
install root.

`scripts/agent-routing/` is deliberately outside `scripts/lib/`: `hooks-runtime` claims that tree for
`claude`, `claude-project`, `cursor`, and `opencode`, so an adapter placed there would
leak to four targets that cannot load it. When `hooks-runtime` and `agent-routing-core` are both
selected, the shared resolver and JSONC destinations collapse to one operation in favour of
`agent-routing-core` with byte-identical content.
