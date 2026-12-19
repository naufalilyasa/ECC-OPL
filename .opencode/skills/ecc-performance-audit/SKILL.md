---
name: ecc-performance-audit
description: "Evidence-driven performance audit across source, endpoints, database, runtime, browser and controlled load (AGY port of the ECC command /performance-audit)"
---

# ECC `/performance-audit` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/performance-audit.md`.

Port token: `ecc-port-performance-audit-39fcab9f5475`

Arguments: `$ARGUMENTS`

Port status: **FULL**.

## Role mapping

No subagent is dispatched by this command.

No subagent is dispatched; run the audit locally with declared commands and honest evidence levels.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.
