---
name: ecc-agy-live
description: "Monitor real-time agy-bridge session (tool calls, diff edits, thinking steps) (AGY port of the ECC command /agy-live)"
---

# ECC `/agy-live` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/agy-live.md`.

Port token: `ecc-port-agy-live-de67cf7ff72c`

Arguments: `$ARGUMENTS`

Port status: **NOT EQUAL**.

## Why this is not equal

agy-bridge connects OpenCode to AGY. From inside AGY-main there is no bridge session to monitor; the `agy-live` pane is an OpenCode-side view. Use `herdr agent read <pane>` if the owner wants to inspect another agent's pane.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.
