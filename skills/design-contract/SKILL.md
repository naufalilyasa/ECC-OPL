---
name: design-contract
description: "Run project-level design contract discovery (direction, brand, typography, structured tokens, 10 mandatory states, data-viz, page contract) to produce a validated v2 DESIGN.md and freeze it with explicit owner digest approval before per-page /design-build."
metadata:
  origin: ECC-OPL
  category: workflow
  reuses: design-contract-system
---

# Design Contract Workflow (`/design-contract`)

Create, validate, and freeze the project-wide `DESIGN.md` v2 contract once per project before running per-page `/design-build` and `/ui-ux-gate`.

> **Reuse Policy**: This workflow reuses `skills/design-contract-system/` for token roles, 10 mandatory states, status semantics, and visual extraction rules. Do not duplicate those specifications here.

## When to Use

- Starting a new multi-page frontend or redesigning a project's visual system.
- Establishing structured token frontmatter (`colors`, `typography`, `rounded`, `spacing`, `components`, `states`, optional `dataViz`, `pageContract`) before implementing individual pages.
- Freezing an approved baseline contract so subsequent token/rule changes go through versioned `AMEND`.

## When NOT to Use

- Small copy/bug fixes inside an already frozen contract.
- Pure backend/API work or single-component refactor with no design system impact.
- Amending an already frozen contract (use the versioned `AMEND` flow, never overwrite silently).

## Workflow Steps

1. **Discovery (divergent options, owner curates)**:
   - Gather brand voice, visual direction, typography pairing, spacing/density presets, and target screens.
   - Follow `skills/design-contract-system/SKILL.md` Phases 1–2 for visual DNA extraction when a reference exists.
2. **Scaffold `DESIGN.md` v2**:
   - Initialize from `skills/design-contract-system/templates/design-contract-v2.md` via:
     ```bash
     node scripts/design-gate/cli.js contract-init --project <dir> --id <slug> --name "<Name>"
     ```
   - Fill structured frontmatter tokens (`$colors.*`, `$spacing.density.*`, `$typography.*`, `$rounded.*`, all 10 `states.*`, optional `dataViz`, and `pageContract.sections`).
   - Optionally declare opt-in `patternSkills` at top-level or per `pageContract.sections[]` to activate `style-preset` / `flow-template` skills (e.g., `de-ai-dashboard`, `reverse-engineered-linear`, `reverse-engineered-stripe-checkout`); opt-in presets never auto-trigger without explicit contract declaration.
3. **Validate Schema & Token Integrity**:
   - Run Tahap 1 validator (fails closed on broken `$token` references, cycles, missing mandatory states, or `dataViz` namespace collision):
     ```bash
     node scripts/design-gate/cli.js validate-contract <project>/DESIGN.md
     ```
4. **Canvas Review (Optional Divergent Curation)**:
   - Open `DESIGN.md` (or HTML preview) in existing `/plan-canvas` (`node scripts/plan-canvas.js open <artifact>`) for owner annotation.
5. **Freeze Approval (Owner Gate)**:
   - Never self-approve. Require explicit digest-bound owner confirmation token `APPROVE DESIGN-CONTRACT <sha256>`:
     ```bash
     node scripts/design-gate/cli.js contract-freeze --project <dir> --token "APPROVE DESIGN-CONTRACT <sha256>"
     ```
   - Records frozen `contractVersion` and `contractSha256` into `.ecc-opl/design-gate/build-state.json`.

## Storage & Amendment Rules

- **Tracked**: `DESIGN.md`, `docs/design/*`, `AMENDMENTS.md`, `docs/design/component-registry.json`.
- **Gitignored runtime evidence**: `.ecc-opl/design-gate/build-state.json`, `.ecc-opl/design-gate/reports/*`, `.ecc-opl/design-gate/canvas/*`, `.ecc-opl/amendments/<id>/*`.
- Post-freeze changes to tokens or rules MUST use `amend-propose` -> impact analysis -> explicit owner `APPROVE AMEND <id> <sha256>` -> `amend-apply` -> `regate-stale`.
