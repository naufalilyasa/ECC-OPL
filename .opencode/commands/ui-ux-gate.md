---
description: Run deterministic rendered-DOM UI/UX pattern and DESIGN.md token gate on a local HTML file or local URL in section (pre-canvas) or full-page multi-skill mode with honest coverage verdicts.
argument-hint: "<file-or-local-url> [--mode section|full] [--section <selector>] [--project <dir>] [--design <DESIGN.md>] [--source-dir <dir>] [--require-coverage]"
---

# UI/UX Gate Command

Thin slash-command entrypoint for `skills/ui-ux-gate/SKILL.md` backed by `scripts/design-gate/cli.js` (or `~/.config/opencode/scripts/design-gate/cli.js` when invoked from another project).

## Execution Steps

1. Resolve target (local HTML file or local dev URL without production credentials), `DESIGN.md`, and mapped pattern rule sets (run `pattern-map --project <dir>` first if `.ecc-opl/design-gate/build-state.json` is absent, or pass explicit `--rules`).
2. Run section gate (pre-canvas) or full-page multi-skill gate (post-approve):
   ```bash
   # Inside ecc-opl repo (or replace with ~/.config/opencode/scripts/design-gate/cli.js in consumer repos)
   node ~/.config/opencode/scripts/design-gate/cli.js ui-ux-gate --target <target> --mode <section|full> [--section <selector>] [--project <dir>] [--design <DESIGN.md>] [--source-dir <dir>] [--require-coverage]
   ```
3. Interpret verdicts and exit codes honestly — NEVER report `0` executed deterministic checks as `PASS`:
   - `PASS` (`0`) = all deterministic rules passed (`>0` executed) and `0` judgment rules deferred
   - `PASS_PARTIAL` (`0`) = all deterministic rules passed (`>0` executed), with remaining `judgment` rules deferred to `/plan-canvas`
   - `UNENFORCED` (`0`, or `3` with `--require-coverage`) = `0` deterministic checks executed (judgment-only skill or no mapped rules); canvas/human review required
   - `SKIPPED` (`0`) = deterministic checks not applicable to target DOM
   - `WARN` (`3`, or `0` with `--allow-warn`) = warnings found; review and never hide them
   - `BLOCK` (`1`) = blocking violations found; must fix before closure
4. Report verdict, `coverage.enforcedRatio`, every violation (rule, element, actual vs expected, severity), and deferred `judgment` items for `/plan-canvas`.
