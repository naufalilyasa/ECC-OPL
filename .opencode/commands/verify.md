---
description: Verify the current implementation change with stack-aware, scope-adaptive project-native checks
argument-hint: "[--depth auto|quick|full|release] [--work-item <id>] [--standalone] [--scope <path|component>] [objective]"
---

# `/verify` — Adaptive Implementation Verification

Verify the **current implementation change** using the project's own declared tooling and valid
existing evidence. Verification is distinct from remediation: a failed check produces a finding and
a recommended next action, never an automatic source change unless separately authorized.

**Arguments**: $ARGUMENTS

## 1. Resolve scope and depth (before any check runs)

**Scope precedence** (E2E V2.1.1 — parent-repository inspection must not silently change the
requested target):

1. Explicit `--scope <path|component>` argument, if given — this is the **requested target**.
2. Otherwise the nearest component manifest upward from cwd (`package.json`, `pyproject.toml`,
   `Makefile`, `go.mod`, `composer.json`, …) defines the **component root**.
3. The enclosing repository/workspace root is discovery context only: it may inform which stack the
   component belongs to, but its own checks, evidence and registry must never be substituted for, or
   merged into, the requested target's verification.
4. Parent-repository artifacts may be **cited** only as evidence-reuse input under §3's validity
   rules — never executed as if they were the component's own checks.

Collect, from the session and the requested target only:

- the task objective and the changed files/components (`git status`/`git diff` scope or the named
  `--scope <path|component>`);
- approved requirements that touch this change;
- the project **stack** and **package manager** (lockfiles, manifests, `package.json`, `composer.json`,
  `pubspec.yaml`, `go.mod`, `pyproject.toml`/`requirements.txt`, mixed monorepo markers);
- the **declared** verification scripts (package scripts, Makefile targets, composer scripts, CI
  workflow steps) and existing CI verification configuration;
- the project's own verification policy (declared coverage thresholds, lint config) — nothing is
  imposed from outside;
- existing evidence that may still be valid (prior `/e2e`, review, security, performance artifacts);
- requested **depth**: `--depth auto|quick|full|release` (default `auto`).

| Depth | Selection |
|---|---|
| `auto` | scope-aware default: narrow change → focused checks on the affected components; cross-module change → broader relevant regression |
| `quick` | relevant focused checks only (type/lint/tests for the touched surface) |
| `full` | broader applicable project checks (unit + integration + build where declared) |
| `release` | the project's existing release-oriented verification requirements — **this never authorizes deployment** |

Do not infer a release verdict from a narrow verification request, and do not run a full suite for a
one-line change.

## 2. Select checks — declared commands only

Run **only commands the project itself declares**. Examples of what to look for, per stack:

- **Laravel/PHP**: declared Pest/PHPUnit script, configured Pint/format check, PHPStan/Larastan,
  Inertia/frontend build or tests when the project declares them.
- **Node/TypeScript**: package-manager scripts for typecheck, lint, unit, integration, build.
- **Flutter**: declared `analyze`, `test`, `integration_test` configuration.
- **Go**: `go test ./...`, `go vet ./...`, `go build ./...` as the project declares them.
- **Python**: declared pytest/ruff/mypy/format tooling.
- **Mixed-stack**: the affected component's own checks plus relevant cross-component contracts.

Hard rules:

- Never `npx`-fetch or otherwise install a missing dependency; never invent a script name.
- A declared-but-absent tool is `NOT_RUN` with its reason; an undeclared check is `NOT_APPLICABLE`.
- Missing coverage tooling is **not** a failure; a configured coverage threshold is never weakened.
- No universal 80% coverage, `<50`-line, `<800`-line or zero-warning gates — the project's own
  approved policy is the only threshold authority.
- Preflight the environment before any check that touches a database or external integration; if the
  environment is not verified disposable/local, that check is `BLOCKED` — never executed against an
  unknown target.

For methodology on building a verification loop, load `skill(id: "verification-loop")` when the
request warrants it (full/release depth or an unfamiliar stack); a quick scoped check does not need
the full methodology loaded.

## 3. Outcomes — honest per check, honest in aggregate

Per check, exactly one of: `PASS`, `FAIL`, `BLOCKED`, `NOT_RUN`, `NOT_APPLICABLE` — with the actual
command, exit code and a one-line reason each.

Aggregate verdict, chosen honestly:

- **VERIFIED** — every applicable required check ran and passed.
- **PARTIALLY VERIFIED** — some checks did not run (`NOT_RUN`/`BLOCKED`); state exactly which and why.
- **FAILED** — at least one applicable check failed.
- **BLOCKED** — the environment or a required dependency prevented verification.

A required check that did not run prevents a complete-verification claim. Readiness is never a ratio
of passed checks.

Evidence reuse: prior E2E/review/security/performance evidence may be cited only when it still
matches the current source identity, scope and requirements; stale or unrelated evidence is not
verification. Do not rerun expensive workflows when valid recent evidence covers the same scope.

## 4. Binding (work-item persistence)

Resolve the helper across `$CLAUDE_PLUGIN_ROOT`,
`${OPENCODE_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/opencode}`,
`./.opencode`, `./.agents`, `.`, `${CLAUDE_CONFIG_DIR:-$HOME/.claude}` — checking each root for
`scripts/lib/work-item/work-item.js`. A project-local `.opencode` install and a configured runtime
directory are first-class roots, not afterthoughts; do not assume the repository root or the global
configuration always exists.

```bash
# EXPLICIT_ID comes from the parsed --work-item <id> argument; TASK_SLUG from the objective.
# TASK_SLUG is this task's identity, not the last active pointer.
# find_item_by_slug lists .ecc-opl/work-items/ dirs ending in "-$TASK_SLUG" (helper's own match rule).
if [ -z "$WI" ]; then
  if [ -n "$EXPLICIT_ID" ]; then
    echo "BLOCKED: helper not found but explicit binding was requested (--work-item $EXPLICIT_ID) — not downgrading to standalone"; MODE=blocked
  else
    echo "work-item helper not found — running standalone (legacy paths)"; MODE=standalone
  fi
elif [ "$ECC_OPL_STANDALONE" = "1" ] || [ "${1:-}" = "--standalone" ]; then echo "legacy paths (explicit opt-out)"; MODE=standalone
else
  # Pre-bind lifecycle check — applies to BOTH explicit --id and slug matches.
  # The helper's bind reopens closed items, so refuse a closed item BEFORE
  # calling bind; do not silently reopen it.
  CLOSED=""
  if [ -n "$EXPLICIT_ID" ]; then
    grep -q '"status": *"closed"' ".ecc-opl/work-items/$EXPLICIT_ID/manifest.json" 2>/dev/null && CLOSED="$EXPLICIT_ID"
  else
    for D in .ecc-opl/work-items/*-"$TASK_SLUG"; do
      [ -d "$D" ] && grep -q '"status": *"closed"' "$D/manifest.json" 2>/dev/null && CLOSED="$(basename "$D")"
    done
  fi
  if [ -n "$CLOSED" ]; then
    echo "BLOCKED: work item $CLOSED is closed — reopening requires explicit owner authorization"; MODE=blocked
  else
    if [ -n "$EXPLICIT_ID" ]; then ITEM=$(node "$WI" bind --id "$EXPLICIT_ID") || exit 1
    else ITEM=$(node "$WI" bind --slug "$TASK_SLUG") || exit 1; fi
    MODE=bound
  fi
fi
[ "$MODE" = "bound" ] && echo "bound: $ITEM -> .ecc-opl/work-items/$ITEM"
```

- `--work-item <id>` makes explicit binding reachable; without it, the slug resolves the task
  (creating an item only when no slug matches). The active pointer is a hint, never identity.
- **Explicit binding + missing helper is `BLOCKED`, not standalone** — never silently downgrade an
  explicitly requested bound operation.
- The pre-bind closed check applies to slug matches (all `.ecc-opl/work-items/*-<slug>` dirs) as
  well as to `--id`.
- When bound, write the report to
  `.ecc-opl/work-items/<ITEM>/implementation/verify-<UTC yyyyMMddHHmmss>-<6hex>.md` — the 6-hex
  suffix is collision-safe (regenerate on `EEXIST`; exclusive creation via `set -C`/`O_EXCL` or the
  helper's run convention). Two runs in the same second produce two distinct reports; previous
  reports are preserved. Record it with
  `node "$WI" append --id "$ITEM" --workflow verify --artifact report --path <report> --outcome pass|fail|blocked`.
- An explicitly requested bound operation that fails to bind reports the precise blocker; it never
  silently becomes standalone success. Trivial standalone checks do not create work items.

## 5. Report

Follow the adaptive communication contract — report what actually happened:

- **Selected checks and why** each material check applies to this change and stack (one line each).
- **Results** per check: outcome, command, exit code, evidence pointer.
- **Failed or blocked checks** with the concrete finding — what broke, where, and the recommended
  next action. No automatic remediation.
- **Verification gaps**: which applicable checks did not run and why (`NOT_RUN`/`BLOCKED`).
- **Aggregate verdict** per §3, and the evidence-reuse decisions taken.

No generic quality checklist unrelated to the actual stack.
