---
name: ecc-plan-prd
description: "Generate a lean, problem-first PRD and hand off to /plan for implementation planning (AGY port of the ECC command /plan-prd)"
---

# ECC `/plan-prd` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/plan-prd.md`.

Port token: `ecc-port-plan-prd-4092d9672dbe`

Arguments: `$ARGUMENTS`

Port status: **FULL**.

## Role mapping

No subagent is dispatched by this command.

The hand-off target `/plan` becomes `/ecc-plan` in AGY. PRD writing itself is local and runs fully.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.

## AGY gate

Writing the PRD needs no gate. Hand off to the planning workflow through the helper:

1. After the PRD is written, arm the plan with the PRD as its artifact:
   `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js plan-arm --project "$PWD" --plan <prd path>`
   prints `CONFIRM PLAN <sha256>`.
2. Continue with `/ecc-plan`: review, owner token, `plan-approve`, `plan-gate`.
3. Do not claim the OpenCode `workflow-gate` plugin is active in AGY.

Remaining difference from OpenCode: the hand-off is an explicit helper step (`plan-arm` with the
PRD file) rather than `/plan` command chaining, and the workflow state lives in
`.agy/workflows/active.json`.
