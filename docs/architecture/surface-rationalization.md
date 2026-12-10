# Surface Rationalization Registry (P5)

Definition registry for classifying the repository's subsystems. Produced in Ronde I (P5),
baseline `05b0ebdf`. Every row carries a reproducible consumer-evidence command. A subsystem whose
consumer status cannot be determined is **Compatibility — provisional**, by rule — never guessed
into Core or Retired, and never treated as proof of an active consumer.

Re-verify any row by running the command in its *Evidence* column from the repository root. Where a
command is `rg -l "<pattern>" <scope>`, an empty result means "no consumer found in that scope".

## Classification legend

| Class | Meaning |
|---|---|
| **Core** | Installed by a default profile or referenced by active code/manifest/tests; removing it breaks a shipped path. |
| **Optional** | Shipped and maintained, but only reachable through a non-default profile or explicit opt-in module. Removing it does not break the minimal/core/full default path. |
| **Compatibility** | Kept for an existing consumer or contract whose active status is not provable from code/manifest alone (e.g. upstream-tracking, external tooling, docs-only contract). Retained, named as a namespace, no structure change this round. |
| **Compatibility — provisional** | Compatibility by rule, but the consumer status itself is undetermined from code/manifest alone. Re-verify before any structural change; this label is never proof that an active consumer exists. |
| **Retired** | No tracked content, or no consumer and no shipped path; candidate for removal (only with a consumer-less proof + anti-regression test per item). |
| **Retired / absent from tracked surface** | A state descriptor for a path that has no tracked content. It records the current state; it is not evidence that a removal was performed. |

## Inventory

| # | Subsystem | Location | Class | Consumer evidence (reproducible) | Notes |
|---|---|---|---|---|---|
| 1 | Skills catalog | `skills/` (326 dirs) | **Core** | `node -e "const m=require('./manifests/install-modules.json');console.log(Object.values(m.modules).filter(x=>x.kind==='skills').length)"` → 27 skills modules | Distributed only through manifest `skills` modules; no skill is a shipped path outside them. |
| 2 | Agents catalog | `agents/` (67 md) | **Core** | module `agents-core` (`manifests/install-modules.json`); `.opencode/opencode.json` registers 32 under `agent` | Registered subset (32) is the runtime surface; full catalog stays installed-but-unregistered. |
| 3 | Rules | `rules/` (123 md) | **Core** | modules `rules-core`, `antigravity-cli-ecc-policy` | `rules-core` is `defaultInstall: true`. |
| 4 | Commands | `commands/` (7 md), `.opencode/commands/` (13 md) | **Core** | module `commands-core`; `ls .opencode/commands/*.md | wc -l` → 13; `node scripts/ci/validate-commands.js` → exit 0 | `commands/` = canonical workflow surface; `.opencode/commands/` = surfaced to the OpenCode runtime. |
| 5 | Hooks runtime | `hooks/`, modules `hooks-runtime`, `hermes-hooks` | **Core** | `node -e "const m=require('./manifests/install-modules.json');console.log(Object.values(m.modules).filter(x=>x.kind==='hooks').map(x=>x.id))"` | Both `defaultInstall: true`. |
| 6 | Platform configs / install plumbing | `scripts/lib/install/`, `scripts/lib/install-targets/`, modules `platform-configs`, `shared-script-utils` | **Core** | module `platform-configs` default; `scripts/install-apply.js` = `ecc-install` bin | `shared-script-utils` carries the file-based work-item helper + `state-store/file-lock.js`. |
| 7 | AGY-only refactor helpers | module `antigravity-cli-refactor-helpers` | **Optional** (product level) — required for supported AGY refactor-clean execution | `node -e "const m=require('./manifests/install-modules.json');console.log(Object.values(m.modules).find(x=>x.id==='antigravity-cli-refactor-helpers').targets)"` → `["antigravity-cli"]` | Added in Ronde H-3; reachable only via `full` profile + AGY target. Optional at product level, but a supported AGY `refactor-clean` run depends on it. |
| 8 | Agent-routing core | `vendor/agent-routing/` (142 files), module `agent-routing-core` | **Optional** — conditionally required for external delegation | `rg -ln "vendor/agent-routing" --glob '!vendor/**' .` → manifest, profile entry, 2 install-targets, 2 docs, 1 test | Six references, all transport/delegation wiring. None is a mandatory canonical-routing path, so the module is not Core; it is required only when owner-authorized external delegation is used. |
| 9 | Installer | `install.sh`, `install.ps1`, `installer/`, `manifests/` | **Core** | `ls installer/`; `node scripts/ci/validate-commands.js`; manifest validator in H-2/H-3 addenda (40 modules / 80 components / 7 profiles) | The single distribution entry point. |
| 10 | Plugin runtime (OpenCode) | `.opencode/plugins/index.ts`, `.opencode/plugins/workflow-gate.ts` | **Core** | `ls .opencode/plugins`; `.opencode/index.ts` entry | Loaded by the OpenCode runtime; no manifest module (lives with the harness). |
| 11 | Plugin package stub | `plugins/ecc/` (`.codex-plugin/plugin.json`, `README.md`) | **Compatibility** | `git ls-files plugins/ecc` → 2 files; `rg -ln "plugins/ecc" --glob '!plugins/**' .` → no runtime consumer | Codex plugin packaging stub; no active code path references it. Kept, not removed (external packaging contract). |
| 12 | Docs / guides | `docs/`, root `*.md` guides | **Core** | module `docs-zh-cn`; `docs/` referenced by `scripts/ci/*` | Docs tree is the canonical knowledge surface; zh-CN has its own docs module. |
| 13 | Schemas / assets / policy / mcp-configs / examples | `schemas/` (18), `assets/` (14), `policy/` (1), `mcp-configs/` (1), `examples/` (82) | **Compatibility — provisional** | tracked counts (`git ls-files <dir> | wc -l`) non-zero; no manifest module binds the group | Group row describes the packaging surface only. Individual components are classified by their own consumer: `schemas/agent.schema.json` is loaded by `scripts/lib/agent-ir.js`, and `policy/ecc-policy` belongs to a manifest module. Those members are Core components and do not inherit this row's provisional class. |
| 14 | Docker / artifacts / staging | `docker/` (333), `artifacts/` (38), `staging/distribution/` (1) | **Compatibility — provisional** | `git ls-files docker | wc -l`; `git ls-files staging/distribution` → `design-build-v2-manifest.json` | Dev/CI/release scaffolding; consumer status undetermined from code/manifest alone. |
| 15 | Empty workspace dirs | `config/`, `contexts/`, `workflows/` | **Retired / absent from tracked surface** | `git ls-files config | wc -l` → 0 (same for others); `ls -A` empty | State descriptor, not an accomplished removal: the paths are untracked and empty, and no deletion happened in git. |
| 16 | Work-item — file-based helper | `scripts/lib/work-item/` | **Core** | `rg -ln "lib/work-item/work-item" scripts/ tests/`; manifest `shared-script-utils` | Powers `.ecc-opl` work items (file + `file-lock.js`). Active. |
| 17 | Work-item — SQLite store | `scripts/lib/state-store/`, `scripts/work-items.js`, `scripts/lib/work-item-mutations.js` | **Compatibility — provisional** (Exception) | see [Dual work-item](#dual-work-item-sqlite-vs-file) below | Not retired: dependency closure not provable. Namespace clarified + exception recorded. `Compatibility — provisional` because no runtime SQLite execution is proven. |

## Subsystem vs component classification

A row classifies a subsystem or a packaging surface — never every member automatically.

- **No inheritance.** A member's class follows its own consumer evidence. A Compatibility group does
  not downgrade a mandatory schema, an active runtime policy, or a shared utility inside it.
- **Example — AGY refactor helpers.** Optional at product level, but required for a supported AGY
  `refactor-clean` execution (row 7).
- **Example — agent-routing core.** Optional and conditionally required: all six references are
  transport/delegation wiring, and no mandatory canonical-routing path depends on it (row 8).
- **Example — schemas / policy.** Mandatory schemas loaded by active runtime/CI code, and the
  active policy referenced by an install target, are Core components even though the group row is
  Compatibility — provisional (row 13).

## Dual work-item: SQLite vs file

Two distinct work-item subsystems share only `scripts/lib/state-store/file-lock.js`:

- **File-based** (`scripts/lib/work-item/work-item.js`) — the `.ecc-opl` work-item helper used by every
  bound evidence/report. **Core.**
- **SQLite** (`scripts/lib/state-store/` + `scripts/work-items.js` + `scripts/lib/work-item-mutations.js`)
  — upstream roadmap/task tracking with GitHub/Linear sync. **Compatibility.**

### Decision (Ronde I)

**Do not retire the SQLite subsystem.** The dependency closure is *not* provable from this
evidence: the store is named by **13 static source references** plus dedicated tests and docs.
This registry does not claim those references execute SQLite at runtime; no runtime execution proof
was produced.

Static source references to `state-store` outside the store itself (reproducible):

```
rg -ln "state-store" scripts/ --glob '!scripts/lib/state-store/**'
```

→ `scripts/agent-routing/workflow-bridge.js`, `scripts/install-apply.js`,
`scripts/lib/github-coordination/store.js`, `scripts/lib/install-state-store-sync.js`,
`scripts/lib/multi-harness-setup.js`, `scripts/lib/session-adapters/canonical-session.js`,
`scripts/lib/skill-evolution/tracker.js`, `scripts/lib/work-item/work-item.js`,
`scripts/repair.js`, `scripts/sessions-cli.js`, `scripts/status.js`, `scripts/uninstall.js`,
`scripts/work-items.js`.

`state-store/file-lock.js` is imported by the **Core** file-based helper
(`rg -ln "state-store/file-lock" scripts/`). That makes the file-lock utility a **Core dependency**,
but it does not make the SQLite roadmap capability Core. A shared utility inside the directory is
not justification for the whole subsystem; the SQLite capability is retained as
**Compatibility — provisional** on its own static references, tests, and docs. Tests:
`rg -ln "state-store|work-items\.js" tests/` (22 files).
Docs reference the SQLite bridge: `rg -ln "work-items\.js|state-store" docs/` (8 files, incl.
`docs/ECC-2.0-GA-ROADMAP.md`).

**Resolved as:** namespace/authority clarified (this registry) + recorded exception. No merge, no
schema/write change, no change to any running `.ecc-opl` path. This is the valid "done" form for P5
per the brief.

## Retirement statement

No subsystem qualifies for removal this round under the "consumer-less proven per item + anti-regression
test" bar:

- The only structurally empty surfaces (`config/`, `contexts/`, `workflows/`) are **untracked** — they
  are not in the repo; removing them would change nothing in git and needs no regression test.
- Every other surface has a live consumer or a documented external contract.

Therefore: **no retirement on this round** (the valid outcome per brief §4).
