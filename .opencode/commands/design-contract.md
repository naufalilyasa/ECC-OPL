---
description: Create, validate, and freeze a project-wide DESIGN.md v2 contract (structured tokens + 10 mandatory states + page contract) before per-page /design-build.
argument-hint: "[project-dir | --init | --freeze]"
---

# Design Contract Command

Thin slash-command entrypoint for `skills/design-contract/SKILL.md` (reusing `skills/design-contract-system/` and `scripts/design-gate/cli.js`).

## Execution Steps

1. Load `skills/design-contract/SKILL.md` and `skills/design-contract-system/SKILL.md` (do not duplicate policy).
2. Run discovery with owner (visual direction, typography, density tokens, 10 system states, page sections).
3. Scaffold or update `DESIGN.md` using `skills/design-contract-system/templates/design-contract-v2.md`.
4. Validate `DESIGN.md`:
   ```bash
   node "${ECC_OPENCODE_DIR:-$HOME/.config/opencode}/scripts/design-gate/cli.js" validate-contract <project>/DESIGN.md
   ```
5. Present the SHA-256 digest and wait for explicit owner approval (`APPROVE DESIGN-CONTRACT <sha256>`), then run:
   ```bash
   node "${ECC_OPENCODE_DIR:-$HOME/.config/opencode}/scripts/design-gate/cli.js" contract-freeze --project <project> --token "APPROVE DESIGN-CONTRACT <sha256>"
   ```

## Owner Gates

- Never self-freeze without explicit owner approval token matching the current `DESIGN.md` SHA-256.
- Never overwrite a frozen contract directly; route post-freeze token/rule edits through `amend-propose` + `amend-apply`.
