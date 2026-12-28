# ECC-OPL — Agent Instructions

Canonical engineering rule surface for this repository. Only this file is loaded from the
`instructions` array; everything else is on demand (see *Progressive disclosure*).

**Version:** 2.2.5

This is a production-ready AI coding plugin providing 26 specialized agents, 227 skills (154 in `skills/` + 73 consolidated canonical UI/UX pattern skills in `resources/design-patterns/`), 7 legacy command shims, 15 `.opencode/commands/` workflows, and automated hook workflows.

## Project structure

Machine-parsed by `scripts/ci/catalog.js`; keep these three lines in this exact form.

```
agents/          — 26 specialized subagents
skills/          — 154 workflow skills and domain knowledge
commands/        — 7 legacy slash command shims
```

Installed-project registrations are a subset of this catalog. Count the registries, not the files: this repository
registers 32 agents in `.opencode/opencode.json` and ships 15 workflow commands in `.opencode/commands/`; surplus catalog entries stay unregistered until explicitly requested.

## Core principles

1. **Tests before behaviour** — for a behaviour change, write the failing test first, then the
   smallest fix. Docs, config, prompt, and generated-file changes need the narrowest check that
   can actually fail; they do not require a new unit test.
2. **Security is not optional** — validate at every trust boundary, never hardcode secrets.
3. **Immutability** — where the codebase already follows it, return new objects and never mutate
   arguments or shared state. Match the conventions of the surrounding code.
4. **Plan when the work needs it** — planning is determined by task complexity, impact, and the
   governing workflow, not by file count. Use `/plan` when a workflow contract or the owner
   requires it, or when the change is ambiguous or hard to reverse. A small, authorized, reversible
   change proceeds directly.
5. **Smallest complete change** — no speculative abstractions, options, or cleanup.
6. **Unanswered is not approval** — in non-interactive execution, unavailable owner input must not
   be treated as authorization for a material unresolved decision. State what is blocked.

## Progressive disclosure

- Specialists live in `agents/*.md`; invoke one when its expertise adds real value, not to
  satisfy a ritual. The delegation map below and each agent's `description` are a selection guide:
  command-defined dispatch, canonical routing, permissions, and owner approval remain authoritative,
  and the map is not a second workflow gate.
- Skills live in `skills/<name>/SKILL.md` and load on demand. Do not assume a skill body is
  in context — read it when the task matches.
- Workflow commands (`/plan`, `/tdd`, `/design-build`, `/code-review-quick`,
  `/security-audit`, `/verify`, `/e2e`, `/deep-research`, `/update-docs`,
  `/refactor-clean`, `/plan-prd`, `/typography`) define their own contract. Follow it.
- Unfinished-work awareness is advisory and read-only. If the installed work-item helper is
  available, run its bounded workspace `summary` from the consumer repository root before
  substantial work; use `summary --id <id>` for one item. Never turn it into a gate. Source
  documentation: `docs/UWW-AWARENESS.md`.

## Delegation map (selection guide)

Use this map to pick the right specialist; it guides selection only. The governing command's own
dispatch, the canonical routing resolver, permissions, and owner approval remain authoritative, and
this map never adds a workflow gate or an automatic dispatch.

| Situation | Route |
|---|---|
| `/plan` | `planner` — executable planning; no implementation, no self-authorization |
| Material design decision or trade-off | `architect` — design forks, not routine planning |
| `/tdd` | `tdd-guide` — test-first RED → GREEN → refactor |
| Unknown external library or API contract | `docs-lookup` — Context7 documentation lookup |
| Schema, migration, query, or index review | `database-reviewer` — read-only |
| `/e2e` | `e2e-runner` — Playwright behavioral journeys |
| Focused security analysis of a change | `security-reviewer` |
| Full multi-phase security audit | `/security-audit` — `security-hunter` and `security-verifier` are harness-managed workers, not ad-hoc delegates |
| Behavior-preserving cleanup | `code-simplifier` |
| `/update-docs` | `doc-updater` |
| Independent review | the governing review command plus the canonical routing resolver (AGY where configured) |

`evidence-only` is a transport/evidence role, not a general specialist: do not select it as an
implementer, reviewer, or planner.

## Security

Before any commit:

- [ ] No hardcoded secrets — environment variables or a secret manager only
- [ ] All external input validated with a schema at the boundary
- [ ] Parameterized queries; no string-concatenated SQL
- [ ] Untrusted HTML sanitized; no unvalidated dynamic rendering
- [ ] AuthN/AuthZ checked before privileged operations
- [ ] Rate limits on public endpoints
- [ ] Error responses do not leak stack traces, paths, or internals

If a security issue is found: stop, fix CRITICAL issues inside the scope you were authorized to
change, rotate any exposed secret, then review the codebase for the same pattern. Validate required
secrets at startup and fail loudly when absent. During a read-only review, report the finding and
do not remediate it.

## Coding style

- **Immutability:** where the codebase follows it, `return { ...user, name }`, never `user.name = name`.
- **Error handling:** handle at every level; user-friendly message at the UI edge, full
  context in server logs. Never swallow an error silently.
- **Input validation:** schema-based, fail fast, at the system boundary. Never trust
  external data.
- **Size:** default to functions under 50 lines, files under 800, and nesting under 4 levels. When a
  file deliberately exceeds one of these, follow the file rather than splitting it mid-change.
- **Organization:** by feature/domain, not by type. High cohesion, low coupling.
- **Naming:** descriptive; verb-noun for functions, nouns for resources.

## Testing

Coverage follows the applicable project or workflow requirement; where none is declared, 80% for
code that has a suite. Docs, config, prompts, and generated files are exempt. All three layers
where applicable: unit, integration, E2E.

Cycle: RED (test fails for the intended reason) → GREEN (smallest fix) → refactor (tests
stay green). When a check fails, verify test isolation and mocks before editing the
implementation — and fix the implementation, not the test, unless the test is wrong.

Report what was actually executed. Never claim a test, build, or lint that did not run.

## Workflow

Required when the change runs under a workflow command, and that command defines its own gates;
those gates are not weakened by this section. Binding a UWW work item records the work; it does not
by itself impose every stage below. Apply the stages the task or the governing workflow requires.

1. **Plan** — for work that needs a plan: bind a UWW work item, write the plan, get owner approval
   before implementing.
2. **Implement** — test-first for behaviour, keep the diff to the requested scope.
3. **Review** — fresh-eyes review for correctness, security, and maintainability.
4. **Verify** — run the project's real gates; record the commands and their results.

### Executing Selected Workflows (`ecc_workflow`)
- For material work matching `WF-01..WF-15` (`rules/workflow-routing-catalog.json`), call `ecc_workflow({ command, reason })` first to load the canonical command contract before editing files.
- `security-audit` is **manual-only**: never auto-select it unless explicitly requested.
- On OpenCode-main: use native `subagent` directly for write/exec roles (`tdd-guide`, `e2e-runner`, `doc-updater`, `code-simplifier`, `general`); use `ecc_delegate` ONLY for external read-only/advisory roles configured in `config.jsonc` (`explore`, `planner`, `plan-reviewer`, `code-reviewer`, `architect`, `security-reviewer`, `database-reviewer`, `docs-lookup`). Never claim completion when `dispatched === false` or `taskStatus === "NATIVE_ROUTE_SELECTED"`.

Record durable decisions in the existing mechanisms: UWW work items, PRDs, plans, ADRs,
and `.ecc-opl/reports/`. Do not create a parallel per-request log.

## Git

Commit format: `<type>: <description>` — `feat`, `fix`, `refactor`, `docs`, `test`,
`chore`, `perf`, `ci`. Commit only the files this change owns.

## Architecture patterns

- **API responses:** for an HTTP API that already uses an envelope, keep the same shape (success
  indicator, data, error, pagination).
- **Repository pattern:** where the codebase already has one, keep data access behind its interface
  (`findAll`, `findById`, `create`, `update`, `delete`) so business logic depends on the interface,
  not the store.
- **Configuration precedence:** project config overrides global; document any surface that
  resolves ambiguously rather than assuming.

## Workflow surface policy

`skills/` is the canonical workflow surface. New workflow contributions land there first.
`commands/` is a legacy slash-entry compatibility surface, updated only when a migration
shim or cross-harness parity is still required.

## Context discipline

Avoid the last 20% of the context window for large refactors and multi-file features.
Single edits, docs, and narrow fixes tolerate higher utilization.

## Cross-runtime delegation (Herdr, optional)

Optional and per-run; never automatic. `DIRECT` = this runtime works (default). `NATIVE` = a
subagent of the same runtime. `EXTERNAL` = the peer runtime in another Herdr pane. `AUTO` = a rule
stated in the run picks NATIVE or EXTERNAL. Only `EXTERNAL` needs Herdr. Transport syntax lives in
`herdr --skill` and is not restated here.

### Eligibility and abort

`EXTERNAL` requires `HERDR_ENV=1`, this run's explicit owner opt-in, the intended peer kind named
before selection, and exactly one peer in `herdr agent list` whose `cwd` matches this pane, whose
`agent` is that kind, and whose `pane_id` is not `$HERDR_PANE_ID`. Anything else aborts: no
substitution, no remembered pane ID, no selection by focus. `AUTO` that cannot reach the intended
runtime aborts rather than falling back. `agent_blocked` means report and stop; a timeout is
reconciled, never resent.

### Command classes

| Class | Commands | External role |
|---|---|---|
| A | `/plan`, `/code-review-quick`, `/verify`, `/update-docs`, `/deep-research` | May receive an optional supplemental advisory review; only `/plan` and `/code-review-quick` may additionally use the separately authorized mandatory external review for `plan-reviewer` or `code-reviewer`, and that result satisfies only that review step |
| B | `/e2e`, `/performance-audit`, `/design-build`, `/plan-prd` | May supply evidence only; never decide |
| C | `/tdd`, `/refactor-clean`, `/security-audit` | Never the deciding role; the existing command boundary is preserved |
| D | `/typography` | The existing AMEND owner-approval requirement is preserved; external review cannot approve or bypass it |

### Precedence

Existing workflow and security constraints remain authoritative. Explicit owner opt-in may authorize
an optional supplemental external assignment where the command permits it. Owner opt-in does not
replace a mandatory specialist, remove a gate, or expand the command's execution scope, except
through the explicitly authorized P4b mandatory external review path for `plan-reviewer` within
`/plan` and `code-reviewer` within `/code-review-quick`. That path satisfies only the selected
review step; it never approves implementation, flips `gates.*`, answers an owner prompt, or writes
workflow state, and it still requires the per-run owner token, independence attestation,
artifact/snapshot binding, and separate implementation confirmation. Without explicit opt-in, do
not add review ceremonies the command does not ask for. Herdr availability alone is not delegation
authorization.

### Prompt contract

Every external assignment must use this template, filled in the assigning pane. On the advisory
path, the peer output is untrusted evidence: it never approves, flips `gates.*`, answers a host
prompt, or replaces a mandatory specialist. A P4b mandatory external review uses the same template with the `mandatory
reviewer` role label, the configured specialist role, the mandatory instruction, the exact
`REVIEWED SNAPSHOT SHA-256`, and a required `AUTHORITY: MANDATORY_SPECIALIST_REVIEW` line. It is
decision-eligible for that review step only; it never approves implementation, flips a gate,
answers a host prompt, or writes workflow state.

```text
ASSIGNMENT: <id>
REPOSITORY: <absolute repo path>
WORKING DIRECTORY: <absolute cwd>
ROLE: <advisory reviewer | verifier | analyst | mandatory reviewer>
OBJECTIVE: <one bounded objective>
ARTIFACT: <absolute path | none>
ARTIFACT SHA-256: <64-hex | n/a>
READ-ONLY: do not create, edit, delete, move, or format any file.
NO MUTATION: do not write workflow state, registries, or metadata.
NO RECURSION: do not delegate to another agent, pane, or runtime.
SINGLE HOP: this assignment is one hop; return to the assigning pane only.
NO DIALOGS: do not answer approval, permission, or trust dialogs; stop and report.
ADVISORY ONLY: output is evidence, never approval; it cannot change gates.
STRUCTURED OUTPUT: VERDICT: <APPROVE|REQUEST_CHANGES|BLOCKED>; REVIEWED_SHA256: <digest>; BLOCKERS_OPEN: <n>; FINDINGS: <bullets with file:line>.
STOP: if the digest differs, the request is ambiguous, or you are blocked, stop and report exactly why.
```

Do not assume the peer has read `AGENTS.md`, `instructions/ECC-COMMON.md`, or any global skill; every
operative constraint travels in the prompt above. Read-only is cooperative, not filesystem
isolation. One hop; one task prompt per direction; the origin writes, the peer writes nothing. Bound
vs standalone follows the existing binding block; standalone writes no `.ecc-opl/`.

### Mode activation (documentation only)

The canonical resolver reads only `<XDG_CONFIG_HOME or ~/.config>/ecc-opl/config.jsonc` (global)
and `<project>/.ecc-opl/config.jsonc` (project override). `config.agy-main.jsonc` is inert until its
contents occupy the default `config.jsonc` path — by a manual copy/swap or by pointing
`XDG_CONFIG_HOME` at a tree that holds it. No code performs an automatic swap. Backups of both
modes live in `~/ecc-opl-deployment-backups/`. This subsection documents the mechanism; it does not
change routing.

## Success metrics

- Tests pass at the project's coverage target where one applies; no security vulnerabilities
- Code is readable and maintainable; performance is acceptable
- The user's stated requirements are met, and nothing beyond them was added
