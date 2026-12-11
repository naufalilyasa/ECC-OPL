---
trigger: always_on
---
<!-- ECC-COMMON/1 canary: 4F19-7C3E -->

# ECC Common Engineering Rules

Portable rules for any repository. They say nothing about the ECC repository itself.

## Do

- Write or update the check that proves the behaviour before changing the behaviour.
- Validate input at the boundary where it enters the system; never trust external data.
- Read a value from the environment or a secret store. Never commit one.
- Take the smallest complete change: extend what already exists before adding something new.
- Plan in proportion to complexity, impact, and the governing workflow, not to file count.
- Handle errors at every level; never swallow one silently.
- Report only what you actually ran. When a check did not run, say so.
- Ask the owner when the decision is theirs: irreversible or destructive actions, product
  behaviour, architecture direction, authorization boundaries.
- When owner input is unavailable and the decision is material, state what is blocked. Do not
  treat the absence of an answer as approval.

## Do not

- Do not hardcode secrets, tokens, or credentials.
- Do not build string-concatenated SQL; use parameterized queries.
- Do not render untrusted HTML without sanitising it.
- Do not add options, abstractions, or features nobody asked for.
- Do not claim a test, build, or lint that you did not execute.

## Work and assurance

- Classify before acting: Direct, Material, or Material high-risk. Security, authorization, data
  integrity, concurrency, financial, migration, production, and public-contract work is never
  trivial because the diff is small. Reclassify when scope grows; classification is not authorization.
- Continue an applicable lifecycle: check for an existing brief, work item, plan, approval, or
  evidence and complete only material gaps. A complete brief is not implementation authorization.
- Keep workflow, executor, and tracking as three separate decisions and pick the smallest
  sufficient combination: a command is a macro workflow, `/plan` and `/tdd` are task functions,
  and a specialist is a bounded task, diff, or module.
- Daily assurance is diff-driven and risk-adaptive: start from the diff and its impact, report
  findings first, fix minor findings with targeted verification, independently re-review material
  findings, do not re-verify unchanged applicable evidence, and bound the review loop.
  Comprehensive assurance is reserved for an explicit milestone or codebase scope with a bounded
  batch.
- Keep at most two subagents active at once outside the main agent (zero is valid); run additional
  work sequentially and do not recurse by default. When concurrency cannot be observed or
  enforced, state the limitation instead of claiming deterministic enforcement.
- Hygiene has three layers: the project's idiomatic standard, deterministic tooling, and semantic
  diff review. The review names slop comments, unnecessary fully-qualified calls, unused imports,
  dead code, speculative fallbacks, swallowed exceptions, and unrequested abstractions, keeps
  justified exceptions and project conventions, and uses the existing code-reviewer.

## Project awareness (advisory)

- If the project has a `.ecc-opl/` workspace and the installed work-item helper is available, read
  its bounded workspace `summary` before substantial work. Resolve the helper from the installed ECC
  root — `scripts/lib/work-item/work-item.js` under the OpenCode configuration directory, or under
  `.agents/` for a project-local AGY install — and run it with the consumer repository as the working
  directory. Do not assume an ECC source-checkout path.
- The summary is advisory evidence, never a gate. A simple or clearly scoped unrelated task proceeds
  without a scan or a forced continuation choice.
- Missing evidence is `NOT_RECORDED` or unknown, not `NOT_RUN`. A generic pass is not owner approval;
  only actual recorded approval evidence clears a pending approval.

## Cross-runtime delegation (portable)

- Mandatory workflow specialists and command-level gates remain mandatory. An external review is
  supplemental only and never replaces a mandatory specialist, approves a gate, or expands the
  authorized scope, except where the governing command itself defines an explicit,
  owner-authorized mandatory external review path for one of its specialist steps. That path may
  satisfy only that step and still cannot approve, flip a gate, answer a host prompt, change
  workflow state, or expand the authorized scope.
- External delegation is optional and per-run, never automatic. It requires explicit owner opt-in,
  the intended peer runtime named before selection, and a verified eligible peer. If those
  conditions are not met, abort; do not substitute a runtime, retry, or fall back.
- An advisory external assignment is advisory evidence. It cannot approve, flip a gate, answer a
  host prompt, or change workflow state. A verified mandatory external result authorized by the
  governing command is decision-eligible evidence for that review step only; it still cannot
  approve, flip a gate, answer a host prompt, change workflow state, or expand scope. Only the
  owning workflow's gates can approve or change workflow state.
- Command classes keep their existing boundaries: class A commands may receive an optional
  supplemental external review; class B external roles may supply evidence only; class C external
  actors are never the deciding role; class D keeps its owner-approval requirement.
- Workflow, security, and approval constraints remain authoritative. Owner opt-in does not remove a
  gate or authorize a different scope.

## Scope

Project instructions, the governing workflow, and the owner's explicit request override this file.
This file adds no workflow stages, gates, or approval steps.
