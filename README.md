# ECC-OPL

![ECC-OPL](assets/hero.png)

**ECC-OPL** (v2.2.5) is an opinionated agent workflow harness for [OpenCode](https://opencode.ai),
with peer review routed to AGY (Antigravity) via Herdr. It packages a curated set of agents, skills,
slash commands, hooks, and a work-item operating model into a single installable plugin — built and
maintained for the owner's personal rig. It is derived from the upstream ECC project and tailored
into this opinionated distribution.

---

## Architecture

ECC-OPL runs in one of two routing modes:

- **OpenCode-main (default).** OpenCode is the primary runtime. Workflow commands that require an
  independent review send a *native peer review* to AGY over a Herdr transport. The review is
  advisory evidence; it never approves a gate or answers an owner prompt by itself.
- **AGY-main.** The alternative mode where AGY is the primary runtime and OpenCode becomes the peer.

Core model:

- **Work items.** Every unit of work is a durable work item (`WI-YYYYMMDD-NNN-slug`) with a timeline,
  evidence artifacts, and an owner approval gate. Item state is recorded through a helper
  (`scripts/lib/work-item/work-item.js`) — never hand-edited.
- **Evidence.** Commands append evidence to the work-item timeline (`append --id …`). Evidence is a
  record, not a gate or an approval.
- **Owner approval.** Material decisions (irreversible/destructive actions, product behavior,
  authorization boundaries) stop and ask the owner. Unanswered is not approval.
- **Command layers.** 13 runtime commands live in `.opencode/commands/` (auto-discovered). Each is a
  projection of a canonical behavior; a drift check (`tests/commands/projection-contracts.test.js`)
  enforces shared invariants across projections.
- **Canonical config.** `~/.config/ecc-opl/config.jsonc` (OpenCode-main) and
  `~/.config/ecc-opl/config.agy-main.jsonc` (AGY-main). Project config overrides global.

---

## Installation

Prerequisites: **Node ≥ 18**.

Install from the GitHub Release v2.2.5 using the installer.

**macOS / Linux:**

```bash
curl -fsSL https://github.com/naufalilyasa/ECC-OPL/releases/download/v2.2.5/install.sh -o installer/install.sh
bash installer/install.sh
```

**Windows (PowerShell):**

```powershell
irm https://github.com/naufalilyasa/ECC-OPL/releases/download/v2.2.5/install.ps1 -OutFile installer\install.ps1
powershell -ExecutionPolicy Bypass -File installer\install.ps1
```

Installer options:

| Option | Purpose |
|---|---|
| `--project <path>` | Also install the antigravity-cli project target |
| `--target <name>` | Choose the install target (e.g. `opencode`) |
| `--version <v>` | Pin a specific version |
| `--source <dir>` | Install offline from a local release directory |
| `--sha256 <digest>` | Verify an offline source against a digest |
| `--dry-run` | Preview the plan without applying |
| `--profile <name>` | Select an install profile |

Verify the install: run `ecc doctor` (or `node scripts/doctor.js`) and confirm the harness and
config are detected.

---

## Usage

Core commands (run inside OpenCode):

| Command | Purpose |
|---|---|
| `plan` | Turn an objective into a step-by-step plan |
| `plan-prd` | Produce a PRD from requirements |
| `tdd` | Test-first implementation loop |
| `verify` | Run the project's real verification gates |
| `code-review-quick` | Review a branch/PR against standards + spec |
| `e2e` | End-to-end test workflow |
| `design-build` | Section-by-section frontend build with owner approval |
| `update-docs` | Keep docs in sync with code |
| `refactor-clean` | Behavior-preserving cleanup pipeline |

Typical flow: **brief → work item → plan/PRD → implement (test-first) → evidence → review → owner
approval.** Each step binds to the active work item and appends evidence to its timeline.

Docs conventions:

- `.ecc-opl/` is the git-ignored *workshop* — work items, evidence, reports live here and are not
  committed.
- Published docs are for usage and project definition (this README, `docs/`, AGENTS.md), not
  per-request scratch state.

---

## Development

Run the test suite and the command validators:

```bash
npm test                              # full suite (tests/**/*.test.js)
node scripts/ci/validate-commands.js  # command cross-reference + frontmatter validation
node --test tests/commands/projection-contracts.test.js  # projection drift check
```

The projection drift check asserts that shared invariants (work-item binding, lifecycle, approval
gate, evidence) do not drift across command projections, while declared host-variable differences
(frontmatter, host syntax, runtime-only dispatch) are allowed.

---

## Attribution

ECC-OPL is derived from the upstream **ECC** (Everything Claude Code) project and customized into
this opinionated distribution for the owner's rig. Upstream branding, marketing galleries, and
unused locale/pack scaffolding have been removed; the workflow engine, agents, and skills remain the
core of the distribution.
