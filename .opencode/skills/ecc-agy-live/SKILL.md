---
name: ecc-agy-live
description: "Monitor real-time agy-bridge session (tool calls, diff edits, thinking steps) (AGY port of the ECC command /agy-live)"
---

# ECC `/agy-live` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/agy-live.md`.

Port token: `ecc-port-agy-live-de67cf7ff72c`

Arguments: `$ARGUMENTS`

Port status: **PARTIAL** (was NOT EQUAL).

## What now works in AGY

`/agy-live` is universal-live (`universal-live.ts`, OpenTUI under bun): the old agy-live
monitor rebuilt on its own base with runtime tabs (OpenCode, AGY, CodeBuddy, FreePI) and
MAIN/SUB labels. AGY sessions are covered: brain transcript, Herdr pane bindings (MAIN),
nested or delegated AGY executions (SUB). From inside an AGY turn there is no TTY for the
interactive TUI, but the non-interactive snapshot works and reads the same sources:

```sh
bun $HOME/.config/opencode/scripts/agent-routing/universal-live.ts --once --tab agy
# or one id (AGY or any runtime):
bun $HOME/.config/opencode/scripts/agent-routing/universal-live.ts --state <id>
```

## What is still not equal

The interactive, key-driven TUI (tabs, j/k, detail toggle) cannot run inside a non-TTY
AGY turn; only `--once` and `--state` are usable there. Do not claim the interactive UI
ran.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.
