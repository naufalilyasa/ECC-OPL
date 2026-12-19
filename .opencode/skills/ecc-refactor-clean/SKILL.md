---
name: ecc-refactor-clean
description: "Git-safe, two-pass behavior-preserving cleanup via code-simplifier workers (AGY port of the ECC command /refactor-clean)"
---

# ECC `/refactor-clean` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/refactor-clean.md`.

Port token: `ecc-port-refactor-clean-0ae6a2410557`

Arguments: `$ARGUMENTS`

Port status: **FULL**.

## Role mapping

- `code-simplifier` → runtime `antigravity-cli` (native AGY role)

## Mandatory substitution for subagent calls

When the canonical file tells you to invoke a subagent (for example
`subagent(agent="code-simplifier", ...)`), the helper resolves this role as **native**
(`antigravity-cli`):

1. Confirm the route with `run_command`:

   ```sh
   node $HOME/.config/opencode/scripts/agent-routing/agy-main-dispatch.js --role code-simplifier --task "<the synthesized brief>" --repository "$PWD"
   ```

2. The helper returns `mode: "native"` / `dispatched: false`. Use an AGY native subagent when one
   fits (for this role), otherwise do that role's work yourself following
   `$HOME/.config/opencode/agents/code-simplifier.md`.
3. Report the helper JSON as-is. Never claim an external dispatch happened.

The plan-bound guarded write channel and the OpenCode worker harness are not available in AGY. Review the target, dispatch the native `code-simplifier` role, and report which guardrails were skipped and why.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.

## AGY worker harness + guarded write (helper)

1. `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js harness-start --project "$PWD" --kind refactor --target <file>` (prints the id).
2. Dispatch the simplifier per config:
   `node $HOME/.config/opencode/scripts/agent-routing/agy-main-dispatch.js --role code-simplifier --task "<objective>" --repository "$PWD"`.
   On a native route, do the simplification yourself and write the proposed content to a file
   under `.agy/`, then record:
   `harness-record --phase propose --actor <actor> --status ok --evidence <proposal>`.
3. Guarded write: `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js write-propose --project "$PWD" --path <target> --content <proposal>`
   prints the diff and the token `APPROVE WRITE <sha256>`. Only after the owner sends it:
   `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js write-apply --project "$PWD" --id <id> --token "APPROVE WRITE <sha256>"`.
   Record it: `harness-record --phase write --actor helper --status ok --summary "sha256=<sha>"`.
4. Run the project test command and record `--phase test --status ok|fail --summary "<result>"`.
5. `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js harness-verdict --project "$PWD" --id <id>` must say VERIFIED before you report
   the refactor as complete. Never edit source directly with shell redirection.
