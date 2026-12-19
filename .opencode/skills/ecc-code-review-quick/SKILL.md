---
name: ecc-code-review-quick
description: "Fast single-pass code review using a static checklist (security, quality, best practices, style) (AGY port of the ECC command /code-review-quick)"
---

# ECC `/code-review-quick` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/code-review-quick.md`.

Port token: `ecc-port-code-review-quick-3e309e579d8a`

Arguments: `$ARGUMENTS`

Port status: **FULL**.

## Role mapping

- `code-reviewer` → runtime `antigravity-cli` (native AGY role)

## Mandatory substitution for subagent calls

When the canonical file tells you to invoke a subagent (for example
`subagent(agent="code-reviewer", ...)`), the helper resolves this role as **native**
(`antigravity-cli`):

1. Confirm the route with `run_command`:

   ```sh
   node $HOME/.config/opencode/scripts/agent-routing/agy-main-dispatch.js --role code-reviewer --task "<the synthesized brief>" --repository "$PWD"
   ```

2. The helper returns `mode: "native"` / `dispatched: false`. Use an AGY native subagent when one
   fits (for this role), otherwise do that role's work yourself following
   `$HOME/.config/opencode/agents/code-reviewer.md`.
3. Report the helper JSON as-is. Never claim an external dispatch happened.

The reviewer is a native AGY role: the helper returns mode native, then use an AGY native subagent when one fits (Code Reviewer) or do the review yourself.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.
