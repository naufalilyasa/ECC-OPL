---
name: ecc-design-build
description: "Build a frontend page section by section with an interactive canvas approval loop (AGY port of the ECC command /design-build)"
---

# ECC `/design-build` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/design-build.md`.

Port token: `ecc-port-design-build-c10c630d9ca2`

Arguments: `$ARGUMENTS`

Port status: **FULL**.

## Role mapping

No subagent is dispatched by this command.

The OpenCode Plan Canvas host approval loop is replaced by the helper's localhost canvas (below); the host itself is not available in AGY.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.

## AGY canvas approval (helper)

The OpenCode canvas approval loop is replaced by the helper's localhost-only canvas:

1. Write each section artifact to a file.
2. `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js canvas-open --project "$PWD" --artifact <artifact>` and give the owner the
   `http://127.0.0.1:<port>` URL it prints. Bind is loopback only.
3. The owner approves/rejects each section and comments in the page. They can also select text
   inside a section to annotate it; the annotation is stored with its exact anchor
   (quote + character offsets) and must be resolved (page button or `POST /resolve`).
4. `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js canvas-gate --project "$PWD" --slug <slug>` must exit 0 before you continue.
   It exits 2 while a section is pending/rejected or an annotation is unresolved.
   `canvas-status` shows decisions, comments and open annotations; `canvas-stop` closes it.

Remaining difference from OpenCode: the page is plain HTML and annotations anchor selected text
(quote + offsets), not the full Plan Canvas annotation UI with visual highlights. Decisions,
comments and annotations are structured and machine-readable.
