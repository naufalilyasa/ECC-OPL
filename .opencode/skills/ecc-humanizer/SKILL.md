---
name: ecc-humanizer
description: "Rewrite AI-sounding text so it reads like a human without changing what it says (AGY port of the ECC command /humanizer)"
---

# ECC `/humanizer` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/humanizer.md`.

Port token: `ecc-port-humanizer-b2b91ac6bc03`

Arguments: `$ARGUMENTS`

Port status: **FULL**.

## Role mapping

No subagent is dispatched by this command.

ECC's `humanizer` skill is not installed in AGY, but `content-humanizer` is. Apply it, then run the deterministic lint `node ~/.config/opencode/skills/humanizer-lint/scripts/analyze.mjs --stdin --lang auto --json` and revise until PASS.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.

## AGY humanizer skill + deterministic gate

The ECC `humanizer` skill is installed in AGY at
`~/.gemini/config/skills/humanizer/SKILL.md` (same source as OpenCode:
`~/.agents/skills/humanizer`). Use it for the rewrite.

After rewriting, run the deterministic gate:

```
node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js humanize-check --text "<rewritten text>"
# or: node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js humanize-check --file <path>
```

- `status: PASS` -> done, present the rewrite.
- `status: FAIL` -> read `failedGates`, revise, rerun. Repeat until PASS.
- `status: SKIP` is NOT a pass: the linter could not evaluate the text. Say so.
- Keep identifiers, commands, paths and error strings verbatim.
