---
name: verification-loop
description: Run a six-phase verification of a Claude Code session's work — build, type check, lint, tests with coverage, security grep, and diff review — then produce a PASS/FAIL verification report. Use when verifying work after completing a feature or refactor, before creating a PR, or when quality gates must pass.
license: MIT
metadata:
  origin: ECC
---

# Verification Loop Skill

A comprehensive verification system for Claude Code sessions.

## When to Use

Invoke this skill:
- After completing a feature or significant code change
- Before creating a PR
- When you want to ensure quality gates pass
- After refactoring

## Verification Phases

### Phase 1: Build Verification
```bash
set -o pipefail  # report the build's exit status, not tail's
# Check if project builds
npm run build 2>&1 | tail -20
# OR
pnpm build 2>&1 | tail -20
```

If build fails, STOP and fix before continuing.

### Phase 2: Type Check
```bash
set -o pipefail
# Run the project's own declared type check, not an invented command.
# Node/TypeScript example (only when the project declares it):
npx --no-install tsc --noEmit 2>&1 | sed -n '1,30p'
# Python example (only when the project declares it):
pyright . 2>&1 | sed -n '1,30p'
```

Report all type errors. Fix critical ones before continuing. When the project
declares no type check, record NOT_APPLICABLE — do not fabricate a command.

### Phase 3: Lint Check

Use `sed` to limit displayed output while consuming the whole stream. This keeps a
successful linter from failing on SIGPIPE when `pipefail` is enabled.
```bash
set -o pipefail
# Run only the lint command the project itself declares.
# JavaScript/TypeScript example:
npm run lint 2>&1 | sed -n '1,30p'

# Python example:
ruff check . 2>&1 | sed -n '1,30p'
```

### Phase 4: Test Suite
```bash
set -o pipefail
# Run the project's declared test command with its declared coverage flag.
npm run test -- --coverage 2>&1 | tail -50

# Coverage: report the project's own configured threshold. There is no
# universal minimum — a project with no coverage tooling is NOT_APPLICABLE,
# not a failure. Never weaken a threshold the project has configured.
```

Report:
- Total tests: X
- Passed: X
- Failed: X
- Coverage: X% (against the project's own threshold, or NOT_APPLICABLE)

### Phase 5: Security Scan
```bash
# Check for secrets
grep -rn "sk-" --include="*.ts" --include="*.js" . 2>/dev/null | head -10
grep -rn "api_key" --include="*.ts" --include="*.js" . 2>/dev/null | head -10

# Check for console.log
grep -rn "console.log" --include="*.ts" --include="*.tsx" src/ 2>/dev/null | head -10
```

### Phase 6: Diff Review

No git required. List the files you changed in this run from your own edit
history (the Edit/Write calls you made), or read them from the run's workflow
record if one exists. If the project keeps a markdown record of changed files,
use it. Do not fall back to `git diff` — a project without git must be able to
run this phase.

Review each changed file for:
- Unintended changes
- Missing error handling
- Potential edge cases

## Target Acceptance

When the requested outcome requires deployment or target-environment verification,
report target acceptance separately from local checks. Record the environment and
installed version when known, the evidence, and the next permitted check or precise
access dependency. Passing local checks, review, merge, or release does not establish
target acceptance. Report VERIFIED or FAILED for an executed target check, with its evidence.
Do not access production or make external changes without authorization. For
local-only tasks, mark target acceptance as not applicable.

For example: local checks PASS; staging verification NOT PERFORMED (no access);
next step: an authorized maintainer runs the staging smoke test.

## Output Format

After running all phases, produce a verification report:

```
VERIFICATION REPORT
==================

Build:     [PASS/FAIL/BLOCKED/NOT_RUN/NOT_APPLICABLE]
Types:     [PASS/FAIL/BLOCKED/NOT_RUN/NOT_APPLICABLE] (X errors)
Lint:      [PASS/FAIL/BLOCKED/NOT_RUN/NOT_APPLICABLE] (X warnings)
Tests:     [PASS/FAIL/BLOCKED/NOT_RUN/NOT_APPLICABLE] (X/Y passed, coverage vs project threshold)
Security:  [PASS/FAIL/BLOCKED/NOT_RUN/NOT_APPLICABLE] (X issues)
Diff:      [X files changed]

Overall:   [READY/NOT READY] for PR
Target:    [VERIFIED/FAILED/NOT PERFORMED/NOT APPLICABLE] (environment/version, evidence)
Next permitted step: [check or access dependency; none if complete/not applicable]

Issues to Fix:
1. ...
2. ...
```

## Continuous Mode

For long sessions, run verification every 15 minutes or after major changes:

```markdown
Set a mental checkpoint:
- After completing each function
- After finishing a component
- Before moving to next task

Run: /verify
```

## Integration with Hooks

This skill complements PostToolUse hooks but provides deeper verification.
Hooks catch issues immediately; this skill provides comprehensive review.
