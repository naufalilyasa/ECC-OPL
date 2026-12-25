---
description: Run deterministic rendered-DOM UI/UX pattern and DESIGN.md token gate on a local HTML file or local URL in section (fast pre-canvas) or full-page mode.
argument-hint: "<file-or-local-url> [--mode section|full] [--section <selector>] [--design <DESIGN.md>]"
---

# UI/UX Gate Command

Thin slash-command entrypoint for `skills/ui-ux-gate/SKILL.md` backed by `scripts/design-gate/cli.js`.

## Execution Steps

1. Resolve target (local HTML file or local dev URL without production credentials), `DESIGN.md`, and mapped pattern rule sets (from `.ecc-opl/design-gate/build-state.json` via `pattern-map`, or explicit `--rules`).
2. Run section gate (pre-canvas) or full-page gate (post-approve):
   ```bash
   node scripts/design-gate/cli.js ui-ux-gate --target <target> --mode <section|full> [--section <selector>] [--project <dir>] [--design <DESIGN.md>]
   ```
3. Interpret exit codes honestly:
   - `0` = `PASS`
   - `3` = `WARN` (review warnings; never hide them)
   - `1` = `BLOCK` (must fix blocking violations before closure)
4. Report every violation (rule, element, actual vs expected, severity) plus deferred `judgment` items for `/plan-canvas`.
