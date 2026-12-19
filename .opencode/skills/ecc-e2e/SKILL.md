---
name: ecc-e2e
description: "Generate and run Playwright E2E tests for critical user flows by delegating to the e2e-runner subagent (AGY port of the ECC command /e2e)"
---

# ECC `/e2e` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/e2e.md`.

Port token: `ecc-port-e2e-952c06341c15`

Arguments: `$ARGUMENTS`

Port status: **FULL**.

## Role mapping

- `e2e-runner` → runtime `codebuddy-cli` (external dispatch)

## Mandatory substitution for subagent calls

When the canonical file tells you to invoke a subagent (for example
`subagent(agent="e2e-runner", ...)`), do **not** do the delegated work yourself and do not invent
a native AGY agent that does not exist.

1. Dispatch the same role with `run_command`:

   ```sh
   node $HOME/.config/opencode/scripts/agent-routing/agy-main-dispatch.js --role e2e-runner --task "<the synthesized brief>" --repository "$PWD"
   ```

2. If the helper returns `mode: "native"` / `dispatched: false` (the role runtime is
   `antigravity-cli`), use an AGY native subagent when one fits, otherwise do that role's work
   yourself following `$HOME/.config/opencode/agents/e2e-runner.md`.
3. Report the helper JSON as-is (`ok`, `runtime`, `model`, `variant`, `sessionId`, `text`, or
   `code` + `message`). Never claim a native AGY subagent ran when it did not.

Read-only modes (`map`, `status`, `help`) never delegate and run fully. `run`/`full` must delegate the runner.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.
