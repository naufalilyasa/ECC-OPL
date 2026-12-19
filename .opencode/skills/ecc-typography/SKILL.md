---
name: ecc-typography
description: "Design, systematize, and polish typography across brand selection, token scaling, and craft rendering (AGY port of the ECC command /typography)"
---

# ECC `/typography` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/typography.md`.

Port token: `ecc-port-typography-2373afde8b07`

Arguments: `$ARGUMENTS`

Port status: **FULL**.

## Role mapping

No subagent is dispatched by this command.

No subagent is dispatched; it composes the AGY typography skills already installed (`opl-ux-typography`, `opl-typography-typography-system`, `opl-better-typography`).

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.
