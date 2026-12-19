---
name: ecc-deep-research
description: "Entry point for deep research: loads the canonical deep-research skill and supplies host adapters (AGY port of the ECC command /deep-research)"
---

# ECC `/deep-research` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/deep-research.md`.

Port token: `ecc-port-deep-research-9c7bfe06ce06`

Arguments: `$ARGUMENTS`

Port status: **FULL**.

## Role mapping

- `docs-lookup` → runtime `codebuddy-cli` (external dispatch)

## Mandatory substitution for subagent calls

When the canonical file tells you to invoke a subagent (for example
`subagent(agent="docs-lookup", ...)`), do **not** do the delegated work yourself and do not invent
a native AGY agent that does not exist.

1. Dispatch the same role with `run_command`:

   ```sh
   node $HOME/.config/opencode/scripts/agent-routing/agy-main-dispatch.js --role docs-lookup --task "<the synthesized brief>" --repository "$PWD"
   ```

2. If the helper returns `mode: "native"` / `dispatched: false` (the role runtime is
   `antigravity-cli`), use an AGY native subagent when one fits, otherwise do that role's work
   yourself following `$HOME/.config/opencode/agents/docs-lookup.md`.
3. Report the helper JSON as-is (`ok`, `runtime`, `model`, `variant`, `sessionId`, `text`, or
   `code` + `message`). Never claim a native AGY subagent ran when it did not.

The methodology lives in the `deep-research` skill; when the command needs the docs-lookup role, dispatch it through the helper.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.
