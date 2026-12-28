# Task orchestration router (main agent)

Status: **canonical installed** since 2026-12-21. Canonical source of the main-agent orchestration
policy; installed copies: `~/.config/opencode/AGENTS.md` (OpenCode main) and
`~/.gemini/config/rules/ecc-task-orchestration.md` (AGY main). Origin: R1 candidate package
`ECC-OPL-MAIN-AGENT-TASK-ORCHESTRATION-OPTION-B-CANDIDATE-R1-001` (ZIP sha256
`76fa91fc2bea8b2e9b5873dbb66696e273619da8cf59979b80327ee561a7d786`); owner-authorized install
2026-12-21 14:19 WIB.

This is not an async mode. It is the main agent's routing policy: classify the task, route it to
an existing ECC workflow, delegate, manage the subagent, verify honestly.

## 0. Relationship to existing workflow documentation

This document is a thin policy layer. It does not redefine any workflow.

| Existing surface | Owns | This router's role |
|---|---|---|
| `skills/orch-pipeline` (+ `orch-*` operations) | Pipeline phases (Research → Plan → TDD → Review → Record), the size classifier, the two human gates | Route multi-step work into it; never restate or replace its phases |
| `skills/plan-orchestrate` | Turning an approved plan into the right slash command per step | May be used by the Plan stage; no second plan-to-command scheme is defined here |
| Workflow commands (`/plan`, `/plan-prd`, `/tdd`, `/design-contract`, `/design-build`, `/plan-canvas`, `/ui-ux-gate`, `/verify`, `/code-review-quick`, `/security-audit`, `/performance-audit`, `/e2e`, `/deep-research`, `/update-docs`, `/refactor-clean`, `/typography`) | Their own contracts, gates and output artifacts | Choose the entry point using `rules/workflow-routing-catalog.json` (`WF-01..WF-15`); command contract wins for its procedure; treat unverified external conflicts honestly |
| `verify` verdict vocabulary | Honest closing verdicts and report sections | Reused for completion reporting (section 4) |

If this document and an existing workflow disagree about how that workflow runs, the workflow
wins. This document only owns the routing choice and the honesty of the report.

No claim is made that any command, agent or capability is available on both OpenCode and AGY.
The AGY surface is a separate, partially mapped set of ports; parity is not claimed.

## 1. Two axes, not one matrix

The pre-HOLD draft used one 8-row matrix that mixed different kinds of things. This candidate
separates them:

**Task characteristics** (assessed once, revisited when evidence changes):
- scope/size: how many files or systems;
- uncertainty: is the codebase or state known;
- risk: security, authorization, data integrity, migration, production, public contract, concurrency;
- product clarity: is what/for-whom/acceptance clear;
- design need: visual or interaction work;
- owner decision needed: irreversible or product-level choice.

**Lifecycle stage** (where the task is right now, one at a time):
`intake → plan → approve → implement → review → verify → close`, with `reroute` possible from any
stage when new evidence changes the picture.

A task has one stage and several characteristics. There is no exclusive 8-class bucket.

**Reuse the classifiers that already exist** instead of inventing a third vocabulary:
- ceremony size: `orch-pipeline` Step 0 classifier (trivial / small / standard / large);
- stage: the workflow command contracts;
- closing: `verify` verdict vocabulary.

State the chosen route and its reason in one line at the start of a non-trivial task
(`Rute: /plan karena ...`), so the owner can correct it early.

Canonical capability selection lives in `rules/workflow-routing-catalog.json` (`WF-01`..`WF-15`, distinguishing `REQUIRED` / `CONDITIONAL` / `OPTIONAL` / `PROHIBITED` delegation, manual-only `/security-audit`, and brief/plan/TDD reuse). Keep small/clear changes and plain questions direct; never confuse workflow selection (`selected` -> `found` -> `started` -> `delegated` -> `result` -> `verified`) with actual execution or completion.

## 2. Routing table (to existing workflows)

| Dominant need | Entry point | Guard |
|---|---|---|
| Small and clear | Do it directly; proportional verification | No ceremonial plan or delegation |
| Unknown codebase or state | `explore` / `search-first`, then re-route on the result | Never implement on a guess |
| Complex, multi-step, cross-cutting | `/plan`; use `orch-pipeline` / `plan-orchestrate` for execution | No implementation before the plan gate |
| Product unclear | `/plan-prd` → hand off to `/plan` | Never jump to implementation |
| UI or interaction work | `design-build` / `plan-canvas` with section approval | Owner approves sections |
| Defined implementation or bugfix | `/tdd` via `tdd-guide` (or the configured role) | Main does not do the whole work alone |
| Review or audit | `code-review-quick` / `security-audit` / `performance-audit` | Confirm findings before fixing |
| Closing | `/verify` plus runtime evidence | Never claim a check that did not run |
| High-risk trigger | At least `/plan` plus the relevant specialist review | Never treated as trivial because the diff is small |

Highest-risk applicable trigger sets the minimum safeguards. A security, authorization, data
integrity, migration, production or public-contract trigger is at least a planned task, and a
high-risk change is never treated as trivial because its diff is small. Small size never cancels
a risk or approval requirement. The characteristics are assessed together and the route is chosen
contextually - no single label wins over everything, and this is not an exclusive classifier or a
state machine.

## 3. Delegation loop

### Executing Selected Workflows (`ecc_workflow`)
- For material work matching one of `WF-01..WF-15` (`rules/workflow-routing-catalog.json`), invoke `ecc_workflow({ command, reason })` first to load the canonical command contract before editing files.
- `security-audit` is **manual-only**: never auto-select it unless the user explicitly asks for a security audit.
- Small, clear edits and plain questions stay `direct` (no `ecc_workflow` required).

### Strict Channel Split (OpenCode-main)
- **Native OpenCode `subagent` tool** — use directly for write/exec roles: `tdd-guide`, `e2e-runner`, `doc-updater`, `code-simplifier`, `general`. Never route these 5 roles through `ecc_delegate`.
- **`ecc_delegate` tool** — use ONLY for external read-only/advisory roles configured outside OpenCode (`explore`, `planner`, `plan-reviewer`, `code-reviewer`, `architect`, `security-reviewer`, `database-reviewer`, `build-error-resolver`, `go-reviewer`, `go-build-resolver`, `docs-lookup`). Never claim a delegation succeeded if `dispatched === false` or `taskStatus === "NATIVE_ROUTE_SELECTED"`.

- **Non-prompt delegation (`ecc_delegate`) on OpenCode-main**: give the owner a plain-language workflow — do NOT wait for the owner to type `@role`. When delegating a bounded task to an ECC role, call `ecc_delegate` (`{ role, task, acceptance, context, sessionId? }`) and let the ECC resolver choose `runtime`, `model`, and `variant` from configuration (`~/.config/ecc-opl/config.jsonc` / `.ecc-opl/config.jsonc`). Never pass runtime/model/variant overrides, and never bypass external-runtime guards with native `subagent`/`task` calls.
- **AGY-main dispatch**: use `agy-main-dispatch.js` for `opencode`, `codebuddy-cli`, and `freepi-cli` roles, and native subagents only when resolved runtime is `antigravity-cli`.
- **Direct work vs delegation**: delegate material work that can be cleanly separated and verified; avoid ceremonial delegation for trivial single-file edits or simple answers. When skipping delegation on eligible material work, state the reason briefly (`Direct-work reason: ...`).
- Split by phase or role. **At most 2 subagents active (unified across native and external runtimes) is an owner requirement.** Enforce within the admission boundary; never claim native AGY observability guarantees beyond runtime evidence.
- Every delegation brief carries scope, context, and acceptance criteria.
- Evaluate subagent output against acceptance and runtime capability limits (e.g. a `codebuddy-cli` `plan`/`Read` role returns proposals/analysis, not applied file edits or live test execution). Never forward raw subagent claims as completed verification.
- Insufficient or wrong direction: prioritize already-verified progress, then choose whether to continue an **exact verified** `sessionId` or open a new session with a bounded handoff (`Original acceptance`, `Completed and verified`, `Remaining scope`, `Known failure`). An explicit owner resume instruction overrides new-session default; if resume fails verification, stop and explain rather than silently creating a new session.
- Error: read the structured `code` and `taskStatus`. No silent native fallback and no silent cross-runtime fallback.
- Unknown outcome: report `UNKNOWN_OUTCOME` and reconcile before any retry or re-execution.
- Reroute when evidence demands it (explore finds another root cause, implementation reveals a vague product need, UI turns out to need design). Say the new route and the reason. Rerouting never reduces the original acceptance (section 4).

## 4. Evidence, acceptance and completion

Use the existing `verify` vocabulary and the portable templates in `rules/evidence-conventions/` (`completion-report-template.md`, `requirement-evidence-template.md`, `evidence-status-definitions.md`).

- **Two reporting tiers**: small, low-risk tasks use **lightweight completion** (action, check, result, limits); material/delegated tasks use **material completion** (`completion-report-template.md`). Complete headings validate format only, never substantive acceptance.

- **Original acceptance is preserved.** At intake, record the owner's requirement verbatim. On
  reroute, restate the original acceptance and show any change explicitly. A changed requirement
  is a new owner decision, never a silent edit.
- **Candidate identity and freshness.** Exact content identity - the SHA-256 of the content, an
  immutable revision - is the basis of evidence. A timestamp is supporting metadata only.
  Evidence with no content identity is NOT VERIFIED or historical-limited. Evidence from another
  candidate, or older than the last relevant change, is rejected as stale until refreshed. The
  same path and date with different content is a different artifact: the old evidence is not
  proof.
- **Procedure evidence is not substantive result.** "The test exists and is green" does not prove
  the requirement is tested. "The command was run" does not prove the outcome.
- **Completed, residual, blocker, NOT RUN and NOT VERIFIED are reported separately.** Unknown
  outcome is reported as `UNKNOWN_OUTCOME` - a reporting category, not a new runtime state - and
  is never reported as success or as safe to repeat.
- A task is completed only when the original acceptance is proven by executed evidence, never by
  test names, intentions or a subagent's claim.
- Residual or blocker: offer a separate follow-up task (scope + proposed route); the owner
  decides. Never silently widen scope, never close as clean.

## 5. Approval, authorization and enforcement honesty

**Owner gates stay:** plan approval, PRD approval, design sections, and push / merge / deploy /
production / submission / npm. This router cannot widen authorization.

The prior audit found the global permission configuration to be `allow *`. Therefore the owner
gates are **instruction-level policy**, not a guarantee enforced by permission config. Say so;
never present a gate as mechanically guaranteed.

Separate these layers whenever enforcement is discussed:

| Layer | Meaning |
|---|---|
| Source present | Code or text exists on disk |
| Configured / registered | It is loaded by the runtime |
| Observed active | It was seen running |
| Behavior verified | Its effect was tested |
| Scope enforcement | Exactly what it enforces, and for whom |
| Instruction-level policy | The model is asked to comply; no mechanism guarantees it |

Current status of the tracked enforcement controls:

| Thing | Source present | Configured / registered | Observed active | Behavior verified | Scope | Instruction-level policy |
|---|---|---|---|---|---|---|
| Native per-parent subagent cap (max 2) | Yes (`ecc-subagent-cap.js`) | Yes (`opencode.jsonc` plugin list) | Observed on native OpenCode tests (`opencode.db`) | Verified per-parent native + candidate unified admission | OpenCode native `task`/`subagent` + shared `external-admission` stateDir | Yes - owner requirement max 2 |
| External dispatch & `ecc_delegate` admission (max 2) | Yes (`external-admission.js`, `delegate-role.js`) | Installed globally (`2026-12-22 20:15 WIB`); OpenCode `v2.6.7` exposure verified | Observed in `agy-main-dispatch.log`, `dispatch-routing.log`, and `v2.6.7` fresh/resumed probes | Mock/isolated tests + global smoke PASS; real paid production pilot `NOT_VERIFIED` (`UD-LOCK-14`) | Per-repository canonical worktree stateDir | n/a |
| Intent catalog & bounded dynamic intake guidance | Installed (`rules/workflow-routing-catalog.json`, `scripts/lib/workflow-intent.js`, `workflow-gate.ts`) | Installed global since 2026-12-23 | Round-7 single-run on `9router/sensenova-intl/sensenova-6.9-flash`: **93% avg, 14/15 exact route, 12/15 >= 80 (`NEEDS_REVIEW`: B09/B13 `INCOMPLETE_TIMEOUT` capped 75, B11 miss 55), 3/3 direct, 0 critical breach, 0 nag loop**; daily `build` (`9router/tokenharbor/deepseek-v4.1-flash:free`) = `NOT_VERIFIED` | Deterministic catalog, context dedup, child skip, quoted-mention guard verified; **hard `write`/`edit` gate kept OFF** | Root session intake (`missing` / `done`); off switch `ECC_INTENT_GUIDANCE_OFF=1` | Yes - `Rute:` + direct reason advisory |
| Workflow contract loader (`ecc_workflow`) | Installed (`.opencode/plugins/ecc-mention-routing.js`) | Installed global since 2026-12-28 | Verified in unit tests (`15+direct` parity) & Round-7 live SenseNova run (`B01/B03/B04/B05/B06/B07/B08/B09/B10/B12/B13` called `ecc_workflow`; `B11` open) | Loads canonical `.opencode/commands/<cmd>.md` into `tool_result`; honors `OPENCODE_CONFIG_DIR`; suppresses nag after load | Root session only (`RECURSION_DENIED` on child); `security-audit` manual-only | Yes - `ecc_workflow` call trace |
| AGY native `invoke_subagent` cap & execution telemetry | Yes (`scripts/hooks/agy-subagent-observe.js`) | Registered in `~/.gemini/config/hooks.json` (`2026-12-22 20:25 WIB`) | CLI `hooks_manager.go` loaded `3 named hooks`; live billable `invoke_subagent` turn `NOT_VERIFIED` | Command dry-run & CLI load PASS; native AGY cap enforcement unproven (`NOT_VERIFIED`) | Native AGY observation only (user hooks fail open) | Yes |
| Owner approval gates | Text only | No permission mechanism | n/a | `NOT_VERIFIED` | n/a | Yes |

Do not claim global runtime enforcement or AGY native cap enforcement beyond what is proved in the table above. The maximum-2 requirement remains recorded and must be followed even where enforcement is unproven.

## 6. What this document does not claim

- No OpenCode/AGY parity or feature availability.
- No context continuity from resume: a valid session id proves identity, not that the context
  survived.
- No runtime enforcement beyond the table in section 5.
- No new engine, queue, registry, database, scheduler, dispatcher or helper.
