---
name: ecc-plan-canvas
description: "Open a plan or HTML artifact in the browser Plan Canvas for annotate-and-approve review (AGY port of the ECC command /plan-canvas)"
---

# ECC `/plan-canvas` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text (read it before acting):
`$HOME/.config/opencode/commands/plan-canvas.md`.

Port token: `ecc-port-plan-canvas-b92ce5a8e2dd`

Arguments: `$ARGUMENTS`

Port status: **FULL**.

## Role mapping

No subagent is dispatched by this command.

The OpenCode Plan Canvas host is replaced by the helper's localhost canvas (below); the host itself is not available in AGY.

## Common rules

- Keep the canonical work-item binding when the helper is found; `--standalone` stays standalone.
- OpenCode-only machinery is NOT_APPLICABLE in AGY: `.opencode/workflows/active.json` workflow
  state and the workflow-gate plugin. Skip them, say why, and never fake a gate approval.
- Report only what actually ran. A check that did not run is `NOT_RUN`/`NOT_APPLICABLE` with its
  reason, never a pass.

## AGY canvas approval (helper)

The OpenCode Plan Canvas host is replaced by a localhost-only canvas served by the helper:

1. `node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js canvas-open --project "$PWD" --artifact <artifact>`
   starts the page and prints `CANVAS <slug> url=http://127.0.0.1:<port> ...`.
   The server binds `127.0.0.1` only; never expose it to the network.
2. Show the owner that local URL. They approve/reject each section and leave comments in the page.
3. **Inline annotation:** the owner selects text inside a section and writes a comment. The page
   stores it anchored to that exact text (quote + character offsets) in `.agy/canvas/<slug>.json`.
   An annotation can be resolved in the page (Resolve) or via
   `POST http://127.0.0.1:<port>/resolve` with `{"index":<n>,"id":"<annotation id>"}`.
4. `canvas-status` prints `ANNOTATIONS OPEN <n>: ...` and the full state; `canvas-gate` exits 2
   while any section is pending/rejected **or any annotation is unresolved**. An approved section
   with an open annotation is not cleanly approved.
5. `canvas-stop` closes the server when done.

Do not continue to the next workflow step before the gate is open. Never claim a canvas verdict
that the state file does not contain.

Remaining difference from the OpenCode host: the page is plain HTML and annotations anchor
selected text (quote + offsets), not a rich element inspector with visual highlights.
