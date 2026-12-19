---
name: ecc-plan
description: "Create a detailed implementation plan by gathering session context and delegating to the planner subagent (AGY port of the ECC command /plan)"
---

# ECC `/plan` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/plan.md`.

Port token: `ecc-port-plan-62c5c3e4c134`

Arguments: `$ARGUMENTS`

Port status: **FULL**.

## Role mapping

- `planner` → runtime `antigravity-cli` (native AGY role)
- `plan-reviewer` → runtime `antigravity-cli` (native AGY role)

## Mandatory substitution for subagent calls

When the canonical file tells you to invoke a subagent (for example
`subagent(agent="planner", ...)`), the helper resolves this role as **native**
(`antigravity-cli`):

1. Confirm the route with `run_command`:

   ```sh
   node $HOME/.config/opencode/scripts/agent-routing/agy-main-dispatch.js --role planner --task "<the synthesized brief>" --repository "$PWD"
   ```

2. The helper returns `mode: "native"` / `dispatched: false`. Use an AGY native subagent when one
   fits (for this role), otherwise do that role's work yourself following
   `$HOME/.config/opencode/agents/planner.md`.
3. Report the helper JSON as-is. Never claim an external dispatch happened.

OpenCode-only gates are skipped in AGY: `.opencode/workflows/active.json` workflow state, the plan-reviewer session-store approval, and the `CONFIRM IMPLEMENTATION` native token. Present the plan and ask the owner in plain AGY chat instead.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.

## AGY approval gate (helper)

The OpenCode workflow-state and owner-token machinery does not exist in AGY. Use the helper
instead of skipping approval:

1. `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js plan-arm --project "$PWD" --plan <plan path>`
   prints the exact token `CONFIRM PLAN <sha256>`.
2. Dispatch `plan-reviewer` through the role mapping and report its verdict. If it returns
   REQUEST_CHANGES, revise the plan and re-arm (the digest changes); do not approve a plan the
   review asked to change without saying so.
3. Present the plan to the owner. The owner must send that exact token back in chat.
4. Only after that message:
   `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js plan-approve --project "$PWD" --token "CONFIRM PLAN <sha256>"`.
5. `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js plan-status --project "$PWD"` shows phase and gates.
   A wrong token is refused; never edit `.agy/workflows/active.json` by hand.
6. **Before implementing any step**, run
   `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js plan-gate --project "$PWD"`.
   It exits 2 while the plan is not approved. Do not implement while the gate is closed.

Remaining difference from OpenCode: plan state lives in `.agy/workflows/active.json` instead of
the OpenCode session store, the reviewer runs as the native AGY route, and there is no separate
`CONFIRM IMPLEMENTATION` native token (the owner plan token plus `plan-gate` are the gate).
