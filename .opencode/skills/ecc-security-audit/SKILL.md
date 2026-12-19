---
name: ecc-security-audit
description: "Full codebase penetration test and vulnerability discovery using the 6-phase security harness (AGY port of the ECC command /security-audit)"
---

# ECC `/security-audit` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/security-audit.md`.

Port token: `ecc-port-security-audit-3889858ff17b`

Arguments: `$ARGUMENTS`

Port status: **FULL**.

## Role mapping

- `security-reviewer` → runtime `antigravity-cli` (native AGY role)

## Mandatory substitution for subagent calls

When the canonical file tells you to invoke a subagent (for example
`subagent(agent="security-reviewer", ...)`), the helper resolves this role as **native**
(`antigravity-cli`):

1. Confirm the route with `run_command`:

   ```sh
   node $HOME/.config/opencode/scripts/agent-routing/agy-main-dispatch.js --role security-reviewer --task "<the synthesized brief>" --repository "$PWD"
   ```

2. The helper returns `mode: "native"` / `dispatched: false`. Use an AGY native subagent when one
   fits (for this role), otherwise do that role's work yourself following
   `$HOME/.config/opencode/agents/security-reviewer.md`.
3. Report the helper JSON as-is. Never claim an external dispatch happened.

The harness-managed `security-hunter`/`security-verifier` workers and the Docker Lima sandbox PoC execution do not exist in AGY. Run the analysis and review phases with the native `security-reviewer` role; report PoC execution as NOT_APPLICABLE with that reason instead of claiming it.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.

## AGY harness (helper)

The security harness in AGY records each phase and refuses a verdict without an independent
verifier:

1. `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js harness-start --project "$PWD" --kind security --target <path>` (prints the id).
2. Resolve the hunter role per config:
   `node $HOME/.config/opencode/scripts/agent-routing/agy-main-dispatch.js --role security-hunter --task "<objective>" --repository "$PWD"`.
   For a native route, do the hunter work yourself (or in a `self` subagent) and record it:
   `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js harness-record --project "$PWD" --id <id> --phase hunt --actor <actor> --status ok --summary "<finding>" --evidence <file>`.
3. Harmless PoC only, inside the proven sandbox:
   `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js sandbox-run --project "$PWD" --command "<harmless command>"`.
   Never run a destructive payload, never use real credentials.
4. Resolve `security-verifier` the same way. The verifier must be a different actor
   (`--actor self-<n>`): `harness-record --phase verify --actor <different>`.
5. `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js harness-verdict --project "$PWD" --id <id>` exits 2 with the exact missing
   phase if the evidence is incomplete, and 0 only when it is verified.
