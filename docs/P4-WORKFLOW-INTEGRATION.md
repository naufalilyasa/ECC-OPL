# P4a workflow integration — supplemental external review

P4a wires the closed P3 routing adapter into exactly two commands. The only external purpose is an
**optional supplemental review** that runs alongside the mandatory native specialist. P4a does not
route mandatory specialists, does not spawn workers, and does not change any gate.

- Mandatory specialists: `plan-reviewer` (`/plan`) and `code-reviewer` (`/code-review-quick`).
- External role: `advisory-review`, through Herdr, when configured and explicitly authorized.
- External verdicts are evidence only: `advisory: true`, `decisionEligible: false`,
  `authority: 'advisory-evidence-only'`.

## Executable bridge

`scripts/agent-routing/workflow-bridge.js` is both a module and a CLI. Consumers use the CLI; tests
and other modules use the exported functions.

```bash
AR=""
for R in "$CLAUDE_PLUGIN_ROOT" \
         "${OPENCODE_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/opencode}" \
         "./.agents" "." "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"; do
  [ -n "$R" ] && [ -f "$R/scripts/agent-routing/workflow-bridge.js" ] && { AR="$R/scripts/agent-routing/workflow-bridge.js"; break; }
done
```

### 1. Prepare

```bash
node "$AR" prepare \
  --command plan \
  --role advisory-review \
  --current-runtime opencode \
  --repository "$PWD" \
  --run-id "P4A-REVIEW-01" \
  --assignment-id "P4A-PLAN-REVIEW-01" \
  --objective "Independent supplemental review of the P4a plan" \
  --artifact ".ecc-opl/work-items/WI-.../plan/p4a-workflow-integration.plan.md" \
  --json
```

`--current-runtime` is the runtime executing the command: `opencode` or `antigravity-cli`. The
artifact must be a regular file inside the repository; symlinks are resolved first, `.git` internals
and credential-like names are refused. The command computes the artifact digest and returns
`bindingSha256`. The credential guard is name-based; a hardlink alias with an innocent name inside
the repository is not distinguishable by path and is documented as a cooperative limitation.

`available: false` is a typed, one-line `code` and `reason`. It is reported and the mandatory
workflow continues. Configuration errors are reported, never silently treated as "no external".

### 2. Owner confirmation

Present the returned `scopeText` without summarizing away the digest:

```text
Supplemental external review (advisory evidence only)
COMMAND: plan
ROLE: advisory-review
PEER RUNTIME: antigravity-cli (agy)
REPOSITORY: /abs/repository
ASSIGNMENT: P4A-PLAN-REVIEW-01
OBJECTIVE: Independent supplemental review of the P4a plan
ARTIFACT: /abs/repository/.ecc-opl/work-items/.../plan/....md
ARTIFACT SHA-256: <64-hex>
MODEL: inherited
VARIANT: inherited
SCOPE: supplemental-advisory-review
CONFIRM: <bindingSha256>
```

The owner confirms the exact `bindingSha256`. A denial sends nothing.

### 3. Dispatch once

```bash
node "$AR" dispatch \
  --run-id "P4A-REVIEW-01" \
  --confirm "<bindingSha256>" \
  --repository "$PWD" \
  --json
```

The dispatch:

1. reloads the prepared record and rejects a consumed, missing, stale (2-hour TTL) or mismatched run;
2. rebuilds the prompt and binding from the stored assignment and compares them to the confirmed
   bytes;
3. recomputes the artifact digest and refuses a change;
4. atomically consumes the record, then performs exactly one `agent prompt`;
5. revalidates the peer identity and `agent_session` before accepting an answer;
6. revalidates the artifact again after a structurally verified result.

Exit `0` means a verified advisory outcome. Exit `2` is a typed refusal or incomplete outcome.
`submitted: null` means delivery is unprovable; it is never resubmitted.

### 4. Record advisory evidence

```bash
node "$AR" record \
  --run-id "P4A-REVIEW-01" \
  --item "WI-..." \
  --command plan \
  --repository "$PWD" \
  --helper "$WI" \
  --json
```

`record` writes a clearly labelled supplemental review file under the bound work item's `review/`
directory and appends it with an explicit `--id`. It never writes workflow state, never imports the
approval recorder or preflight, and never flips a gate. Unbound runs write no `.ecc-opl/` evidence.

## Runtime consumption

| Runtime | `/plan` source | `/code-review-quick` source |
|---|---|---|
| OpenCode | `.opencode/commands/plan.md` | `.opencode/commands/code-review-quick.md` |
| Antigravity CLI | `.opencode/commands/plan.md` → `skills/opl-plan/SKILL.md` | `.opencode/commands/code-review-quick.md` → `skills/opl-code-review-quick/SKILL.md` |

The AGY installer maps both `commands/` and `.opencode/commands/` into `skills/opl-*/SKILL.md`. The
dedupe rank prefers `.opencode/commands/` and drops a losing command entrypoint, so the AGY
entrypoint is the same file OpenCode reads. The top-level `commands/plan.md` is the legacy
Claude/Codex inline plan command and is not an AGY or OpenCode entrypoint for this slice.

## Model and catalogue limits

`buildRuntimeCatalog` derives OpenCode model ids from `provider.*.models` keys and per-agent
`model`/`variant` fields in `.opencode/opencode.json` and the home OpenCode config. It copies
identifiers only — never provider options, tokens or authentication data.

Verified against Herdr 0.9.5 (2026-12-03):

- `herdr agent list` / `get` expose `agent_session`, not `model` or `variant`.
- `herdr agent prompt` has no model or variant option.
- The rendered status line is unsupported text and is never parsed.

Consequences:

- `null` model and variant inherit the peer's native setting and are never replaced.
- An explicit external model or variant fails closed: `ROUTING_MODEL_UNVERIFIABLE` /
  `ROUTING_VARIANT_UNVERIFIABLE`, or an earlier catalogue error.
- Antigravity CLI has no structured configured model list, so an explicit AGY model fails as
  `ROUTING_MODEL_CATALOGUE_MISSING`; inherited routing remains available.
- A configured model name is a known-model check only, never proof of the peer's active model.

## Preserved workflow boundaries

`/plan` keeps the mandatory `plan-reviewer`, the three-round automatic convergence cap, bounded owner
recovery, exact-digest review, separate owner implementation approval, the approval recorder,
`MODE=bound` evidence rules and the TDD preflight. `/code-review-quick` keeps the mandatory
`code-reviewer` dispatch, the `CRITICAL`/`HIGH` disposition rules, the marker file and the bound
review report.

An unavailable, denied, incomplete or failed supplemental review never blocks the mandatory native
workflow and never answers an owner prompt.

## Worker reuse and spawn direction

P4a reuses an already eligible peer in the same repository. It never spawns, splits, or starts a
worker. The intended later direction is a separately authorized spawn request that creates a sibling
pane with the caller's `cwd`, starts the configured kind, waits for readiness, and then reuses the
same assignment and result contracts. That direction is documented, not implemented.

## P4b boundary

Using an external reviewer to satisfy a **mandatory** specialist role is a separate policy change
(P4b). Its plan and implementation were separately authorized and reviewed; the contract is in
`docs/P4B-MANDATORY-EXTERNAL-REVIEW.md`. P4a itself does not alter R4 classes, the common policy,
mandatory-specialist routing, or the approval system. P4b's mandatory result satisfies only the
selected `plan-reviewer` or `code-reviewer` review step and never approves or writes workflow state.
