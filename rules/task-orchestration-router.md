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
| Workflow commands (`/plan`, `/plan-prd`, `/tdd`, `/design-build`, `/plan-canvas`, `/verify`, `/code-review-quick`, `/security-audit`, `/performance-audit`, `/e2e`, `/deep-research`, `/update-docs`, `/refactor-clean`, …) | Their own contracts, gates and output artifacts | Choose the entry point; the command's contract wins for its procedure |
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

- Split by phase or role. **At most 2 subagents active is an owner requirement.** Its enforcement
  status is stated honestly in section 5; do not describe it as runtime-enforced.
- Every delegation brief carries scope, context and acceptance criteria.
- Read the result against acceptance. Never forward a raw subagent claim to the owner.
- Insufficient or wrong direction: the main agent chooses whether to continue the same subagent
  session or start a new one, and states the reason. An owner instruction in the prompt overrides
  that choice and is recorded. A session id proves identity, not that its context is valid: do not
  continue an unknown-context session unconditionally. This adds no automatic re-dispatch, retry
  or session-control expansion.
- Error: read the structured code. Transient: retry or continue the same session. Re-dispatch to
  another route or role only with a stated reason. No silent fallback.
- Unknown outcome: reconcile before any retry. Already-proven work is not repeated blindly.
- Reroute when evidence demands it (explore finds another root cause, implementation reveals a
  vague product need, UI turns out to need design). Say the new route and the reason. Rerouting
  never reduces the original acceptance (section 4).

## 4. Evidence, acceptance and completion

Use the existing `verify` vocabulary and the templates in `/Users/ctp-itdev2/Documents/my-project/ecc-opl/rules/evidence-conventions/`.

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

Current status of the three things most often overstated:

| Thing | Source present | Configured / registered | Observed active | Behavior verified | Scope | Instruction-level policy |
|---|---|---|---|---|---|---|
| Native per-parent subagent cap (max 2) | Yes (`ecc-subagent-cap.js`) | **Not established** in the loaded config | NOT VERIFIED | NOT VERIFIED | NOT VERIFIED | Yes - owner requirement max 2 |
| External-review admission limit 2 | Yes (`external-admission.js`) | Yes, as a loaded component | Code-level evidence only | Code-level only, no live trial | External review admission only | n/a |
| Owner approval gates | Text only | No permission mechanism | n/a | NOT VERIFIED | n/a | Yes |

Do not claim a native or global cap is enforced. Do not claim an approval gate is guaranteed by
permission config. The maximum-2 requirement remains recorded and must be followed even where
enforcement is unproven.

## 6. What this document does not claim

- No OpenCode/AGY parity or feature availability.
- No context continuity from resume: a valid session id proves identity, not that the context
  survived.
- No runtime enforcement beyond the table in section 5.
- No new engine, queue, registry, database, scheduler, dispatcher or helper.
