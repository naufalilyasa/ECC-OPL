---
name: ui-ux-gate
description: "Run deterministic rendered-DOM UI/UX pattern & DESIGN.md gates (section/full/multi-skill) emitting honest verdicts (PASS, PASS_PARTIAL, UNENFORCED, WARN, BLOCK) and coverage ratios."
metadata:
  origin: ECC-OPL
  category: workflow
  engine: scripts/design-gate/cli.js
---

# UI/UX Pattern & Contract Gate (`/ui-ux-gate`)

Evaluate rendered HTML or local URL implementations against mapped canonical pattern skills (`rules.json`) and frozen `DESIGN.md` v2 tokens.

## When to Use

- Running a cheap automated section gate (`--mode section --section <selector>`) right after implementing a section and before `/plan-canvas`.
- Running a full-page UI/UX gate (`--mode full --project <dir>`) across all mapped `selectedRuleSets` after `/plan-canvas` approval.
- Re-gating only `STALE` sections (`regate-stale`) after a versioned `AMEND`.

## When NOT to Use

- Pure backend/CLI changes with no rendered UI.
- Replacing interactive behavioral E2E user journeys (`/e2e`) or visual owner curation (`/plan-canvas`).
- Running against production URLs or surfaces requiring login credentials.

## Pattern Mapping & Scope Discipline

`pattern-map` discovers canonical pattern skills with confidence ranking (`>=0.70`), lemmatization, and `excludePatterns` guards:
- `component` & `flow-template`: auto-selected when project components match with high confidence (excluding leaf `*Icon`, React `*Context`/`*Provider`, and Radix `*Content` noise).
- `global-foundation`: reported separately in `foundationRuleSets` whenever a valid `DESIGN.md` exists (never floods component hit counts).
- `style-preset` & opt-in templates (e.g. `de-ai-dashboard`, `reverse-engineered-linear`, `reverse-engineered-stripe-checkout`): **never auto-triggered** — activate only when explicitly declared in `DESIGN.md` `patternSkills` or `pageContract.sections[].patternSkills`.

## Verdicts, Coverage & Exit Codes

Every report emits an explicit `coverage` block (`deterministicExecuted`, `deterministicPassed`, `judgmentDeferred`, `totalRules`, `enforcedRatio`) and an honest verdict — `0` executed deterministic checks never reports `PASS`:

| Verdict | Exit Code | Meaning |
|---|---:|---|
| `PASS` | `0` | All deterministic rules passed (`>0` executed) and `0` judgment rules remain deferred |
| `PASS_PARTIAL` | `0` | All deterministic rules passed (`>0` executed), with remaining `judgment` rules deferred to `/plan-canvas` |
| `UNENFORCED` | `0` (`3` with `--require-coverage`) | `0` deterministic checks executed (judgment-only skill or no mapped rules) — NOT a verified pass; canvas/human review required |
| `SKIPPED` | `0` | Deterministic checks were not applicable to the target DOM (`skipped > 0`, `judgment == 0`) |
| `WARN` | `3` (`0` with `--allow-warn`) | Zero `block` failures, one or more `warn` failures |
| `BLOCK` | `1` | One or more `block` failures; fix required before canvas approval or merge |
| CLI/Schema Error | `2` | Invalid arguments, schema error, or unreachable target |

## Modes

| Mode | Scope | Purpose |
|---|---|---|
| `section` | Single section selector (`--section <css>`) | Fast automated check per section prior to canvas review |
| `full` | Entire rendered page | Complete post-approve verification across all mapped pattern rules (`selectedRuleSets`) + `DESIGN.md` tokens |

## Commands

```bash
# Map project components to canonical pattern skills (confidence-ranked + foundation separated)
node scripts/design-gate/cli.js pattern-map --project <project-dir> --design DESIGN.md

# Cheap per-section gate (single explicit rules.json)
node scripts/design-gate/cli.js ui-ux-gate --target <file-or-local-url> --mode section --section "#invoice-ledger-table" --rules resources/design-patterns/data-table-ux/rules.json --design DESIGN.md

# Full-page multi-skill gate (runs ALL mapped selectedRuleSets from build-state.json in one browser session)
node scripts/design-gate/cli.js ui-ux-gate --target <file-or-local-url> --mode full --project <project-dir> --design DESIGN.md

# Strict coverage mode (fails with exit 3 if verdict is UNENFORCED)
node scripts/design-gate/cli.js ui-ux-gate --target <file-or-local-url> --project <project-dir> --require-coverage

# Re-gate only stale sections after AMEND
node scripts/design-gate/cli.js regate-stale --project <project-dir>
```

## Output & Storage

- Prints human-readable report: verdict, `Coverage: X/Y (Z%)`, per-rule violations (ID, severity, selector, actual vs expected, `SKILL.md` reference), explicit `UNENFORCED` warning when `0` deterministic checks ran, and deferred `judgment` checklist for canvas/human review.
- Stores raw JSON gate reports under `.ecc-opl/design-gate/reports/` (gitignored) and updates section freshness + verdict in `.ecc-opl/design-gate/build-state.json`.
