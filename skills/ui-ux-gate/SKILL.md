---
name: ui-ux-gate
description: "Run deterministic rendered-DOM UI/UX pattern and DESIGN.md token gates on a section (fast pre-canvas check) or full page (post-approve check), emitting human-readable per-rule findings, clear PASS/WARN/BLOCK exit codes, and deferred canvas judgment items."
metadata:
  origin: ECC-OPL
  category: workflow
  engine: scripts/design-gate/cli.js
---

# UI/UX Pattern & Contract Gate (`/ui-ux-gate`)

Evaluate rendered HTML/local URL implementations against mapped pattern skills (`rules.json`) and frozen `DESIGN.md` v2 tokens.

## When to Use

- Running a cheap automated section gate (`--mode section --section <selector>`) right after implementing a section and before `/plan-canvas`.
- Running a full-page UI/UX gate (`--mode full`) after `/plan-canvas` approval.
- Re-gating only `STALE` sections (`regate-stale`) after a versioned `AMEND`.

## When NOT to Use

- Pure backend/CLI changes with no rendered UI.
- Replacing interactive behavioral E2E user journeys (`/e2e`) or visual owner curation (`/plan-canvas`).
- Running against production URLs or surfaces requiring login credentials.

## Modes & Exit Codes

| Mode | Scope | Purpose |
|---|---|---|
| `section` | Single section selector (`--section <css>`) | Fast automated check per section prior to canvas review |
| `full` | Entire rendered page | Complete post-approve verification across all mapped pattern rules + `DESIGN.md` tokens |

Exit codes for `ui-ux-gate`:
- `0`: `PASS` (zero `block`, zero `warn` failures)
- `3`: `WARN` (zero `block`, one or more `warn` failures; use `--allow-warn` to exit `0`)
- `1`: `BLOCK` (one or more `block` rule failures)
- `2`: Invalid CLI arguments, schema error, or unreachable target

## Commands

```bash
# Cheap per-section gate
node scripts/design-gate/cli.js ui-ux-gate --target <file-or-local-url> --mode section --section "#invoice-ledger-table" --rules skills/data-table-ux/rules.json --design DESIGN.md

# Full-page gate (auto-resolves mapped rules from BUILD-STATE when --project is supplied)
node scripts/design-gate/cli.js ui-ux-gate --target <file-or-local-url> --mode full --project <project-dir> --design DESIGN.md

# Re-gate only stale sections after AMEND
node scripts/design-gate/cli.js regate-stale --project <project-dir>
```

## Output & Storage

- Prints human-readable report: rule ID, severity (`block`/`warn`), element selector, actual vs expected value, `SKILL.md` reference, and deferred `judgment` checklist for canvas/human review.
- Stores raw JSON gate reports under `.ecc-opl/design-gate/reports/` (gitignored) and updates section freshness in `.ecc-opl/design-gate/build-state.json`.
