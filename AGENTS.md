# ECC-OPL — Agent Instructions

Canonical engineering rule surface for this repository. Only this file is loaded from the
`instructions` array; everything else is on demand (see *Progressive disclosure*).

**Version:** 2.2.3

This is a production-ready AI coding plugin providing 72 specialized agents, 380 skills, 7 commands, and automated hook workflows.

## Project structure

Machine-parsed by `scripts/ci/catalog.js`; keep these three lines in this exact form.

```
agents/          — 72 specialized subagents
skills/          — 380+ workflow skills and domain knowledge
commands/        — 7 slash commands
```

Installed-project registrations are a subset of this catalog. Count the registries, not the files: this repository
registers 37 agents and 12 commands in `.opencode/opencode.json`, and the surplus catalog entries stay installed but
unregistered until explicitly requested.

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
  satisfy a ritual. Discovery is by description, not by a hardcoded routing table.
- Skills live in `skills/<name>/SKILL.md` and load on demand. Do not assume a skill body is
  in context — read it when the task matches.
- Workflow commands (`/plan`, `/tdd`, `/design-build`, `/code-review-quick`,
  `/security-audit`, `/verify`, `/e2e`, `/deep-research`, `/update-docs`,
  `/refactor-clean`, `/plan-prd`, `/typography`) define their own contract. Follow it.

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

## Success metrics

- Tests pass at the project's coverage target where one applies; no security vulnerabilities
- Code is readable and maintainable; performance is acceptable
- The user's stated requirements are met, and nothing beyond them was added
