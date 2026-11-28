# WI-20261128-005 — Main Agent consolidation and lean context

Baseline `8fb91735f1b19a76ede497a1ed5c3a74f7d20609` · ECC-OPL 2.2.3 · OpenCode v2.4.2
Plan: `.ecc-opl/work-items/WI-20261128-005-main-agent-consolidation-lean-context/plan/main-agent-consolidation-lean-context.plan.md` (r2, APPROVED)
Evidence: same work item's `evidence/` (`m0-runtime-discovery.md`, `plan-review-disposition.md`,
`owner-approval.md`, `m4-red.txt`, `m4-green.txt`, `m5-command-classification.md`,
`m6-runtime-sync.md`, `m7-acceptance.md`)

## 1. Changed files

| File | Change |
|---|---|
| `.opencode/prompts/agents/build.txt` | rewritten: inline intent resolution, 48 lines / 2,801 B |
| `.opencode/prompts/agents/intent-gate.txt` | deleted (git-recoverable) |
| `AGENTS.md` | rewritten as the one canonical rule surface (v1.1: 117 lines / 5,355 B; v1.2 §1 makes 8 universal rules conditional, 130 lines / 6,397 B; baseline was 13,299 B) |
| `.opencode/opencode.json` | `instructions: ["AGENTS.md"]`; 37 agents (was 38) |
| `docs/CUSTOM-WORKFLOW.md` | §3b now documents inline intent resolution; gate protocol marked retired; tool-boundary line de-references the gate |
| `skills/workflow-state/SKILL.md` | safe-state list no longer names `intent-gate.log` |
| `scripts/skill-manager-tui.js` | `'intent-gate'` removed from the `classifyAgent` T1 list |
| `.opencode/workflows/active.json` | plan/review/approval binding + task-bound RED and GREEN evidence |
| `tests/scripts/main-agent-consolidation.test.js` | new acceptance test, 14 assertions (8 repo + 7 `ECC_VERIFY_LOCAL_RUNTIME=1` runtime, 1 conditional) |
| `scripts/lib/install/content-transform.js` | v1.2 §3: new `opencode-home-config-merge` (additive merge, owner keys preserved); hook-disable transform now composes with it |
| `scripts/lib/install-targets/opencode-home.js` | v1.2 §3: home `opencode.json` uses the merge; `shared` ownership when the destination already exists |
| `scripts/lib/install/plan.js` | v1.2 §3: `buildCopyFileOperation` propagates `ownership` instead of forcing `managed` |
| `scripts/lib/install/ownership-guard.js` | v1.2 §3: non-destructive merge exempt from the unrecorded-file skip and drift refusal |
| `tests/lib/opencode-home-config-merge.test.js` | v1.2 §3: new, 9 assertions |
| `tests/lib/install-executor.test.js` | v1.2 §3: one expectation updated from `opencode-home-skills-path` to `opencode-home-config-merge` (same installed output asserted) |
| *(runtime, outside git)* `~/.config/opencode/opencode.json` | `instructions: ["AGENTS.md"]`; 24 agents (was 25); 17 `command` keys (was 117) |
| *(runtime)* `~/.config/opencode/opencode.jsonc` | `intent-gate` model-override block removed |
| *(runtime)* `~/.config/opencode/prompts/agents/build.txt` | synced (2,801 B, sha256 `2521382d…`) |
| *(runtime)* `~/.config/opencode/prompts/agents/intent-gate.txt` | deleted |
| *(runtime)* `~/.config/opencode/skills/workflow-state/SKILL.md` | synced |
| *(runtime)* `~/.config/opencode/plugins/workflow-gate.ts` | `intent-gate.log` exemption + comment removed (dead code; no writer remained) |
| *(runtime)* `~/.config/opencode/ecc-install-state.json` | `intent-gate.log` copy operation removed (656 → 655 ops) |

Not touched: `CONTRIBUTING.md`, `instructions/INSTRUCTIONS.md`, the 11 skill directories,
`~/.config/opencode/AGENTS.md`, `manifests/*`, model/provider settings, permissions,
Guardian Angel, AGY bridge files.

## 2. Final Main Agent prompt

`.opencode/prompts/agents/build.txt` — 48 lines, sha256 `2521382d26c684d4c27359834f62fd19a28b341d9c50eb333a5b24d2091c3e8b`.
Sections: Intent resolved inline · Owner decisions · Scope discipline · Execution · Verification ·
Communication. Contains no gate invocation, no `intent-gate` string, no exclusive-dispatch rule, no
mandatory log append, and no classification taxonomy. Simple questions and one-shot reads are
explicitly exempt from exploration, delegation, and work items.

## 3. Canonical instruction policy

- One entry per scope: `instructions: ["AGENTS.md"]` in both project and global config.
- Project scope resolves `<repo>/AGENTS.md` (5,355 B, this repo's engineering rules + the three
  catalog-parsed lines `scripts/ci/catalog.js` requires).
- Global scope resolves `~/.config/opencode/AGENTS.md` (1,770 B, CodeGraph block).
- `CONTRIBUTING.md` and `instructions/INSTRUCTIONS.md` stay on disk as reference; they are no longer
  injected on every session.
- Skill bodies load on demand through the skill tool; none is force-injected.

## 4. Before / after configuration

| Surface | Before | After |
|---|---|---|
| project `instructions` | 14 entries (AGENTS.md, CONTRIBUTING.md, INSTRUCTIONS.md, 11 skills) | 1 (`AGENTS.md`) |
| global `instructions` | 8 entries | 1 (`AGENTS.md`) |
| project agents / prompt files | 38 / 38 | 37 / 37 |
| global agents | 25 | 24 |
| global `command` keys | 117 | 17 |
| project `command` keys | 12 | 12 (byte-identical) |
| `intent-gate` active surfaces | 2 config keys + prompt file ×2 + plugin exemption + TUI classification + install-state op | 0 |
| declared always-on skill bytes | 127,224 B | 0 B |
| `build.txt` | 3,215 B / 55 lines (sha `ade7d396…`) | 2,801 B / 48 lines (sha `2521382d…`) |
| `AGENTS.md` | 13,299 B | 5,355 B |
| `plugin` arrays | `[]` / jsonc 7 entries | unchanged |

Measured by file stat, `grep -c`, and JSON key counts. No token or latency claim is made.

## 5. Removed registrations

- `agent["intent-gate"]` — project config and global config.
- `intent-gate` model override — `~/.config/opencode/opencode.jsonc`.
- Project `opencode.json` gained 28-line net reduction (prompt paths, instructions, agent block).
- 100 stale global `command` keys — every one ECC-owned per the WI-003 pruning packet and whose
  `{file:commands/<key>.md}` target is absent from disk. Full 117-row table with per-key evidence:
  `evidence/m5-command-classification.md`.
- Kept because they resolve: `plan, tdd, design-build, typography, code-review-quick, e2e, verify,
  deep-research, update-docs, security-audit, refactor-clean, plan-canvas, plan-prd` (ECC-owned,
  files on disk) and `agy-live, humanizer, recall, remember` (not ECC-owned).

## 6. Log preservation

Zero new writes. All three historical logs are byte-identical to their pre-work state, mtimes
predating this work item's first write:

| Log | Lines | sha256 |
|---|---|---|
| `.opencode/intent-gate.log` | 3 | `a384663807c79ba8ff92ddf7f499037fdae0f1292e0c459202689bc400488a59` |
| `~/.config/opencode/intent-gate.log` | 2 | `b4349ae7aa61f12b400a0b00f61b59064e5562a6db6d804edcdaa565937357e5` |
| `~/.antigravity/intent-gate.log` | 35 | `4d4d2476269ca4f94275703d0eacce45082083af6a6961ae969a4fcbdff15ae9` |

## 7. Skill verification

All 11 skill bodies removed from `instructions` remain installed and discoverable:
`tdd-workflow, security-review, coding-standards, frontend-patterns, frontend-slides,
backend-patterns, e2e-testing, verification-loop, api-design, strategic-compact, eval-harness` —
each `skills/<name>/SKILL.md` present, `skills.paths` intact (`../skills` project, `./skills`
global), and all 11 appear in the session's skill catalog. No skill directory was deleted.

## 8. Command reconciliation

117 → 17 global keys; classification covers 117/117 with an ownership class and a file-existence
check each. No project command key changed. Nothing was restored (D5). Reinstall cannot resurrect
the 100 removed keys: they exist in no source the installer reads (repo config 12 keys, repo
`commands/` 7 files, global `commands/` 17 files), and the installer's `--dry-run` plan contains 822
`copy-file` operations and zero command-key registrations.

## 9. Functional results

`evidence/m7-acceptance.md`: scenarios A–N, status corrected under v1.2 §4 to the observed level
rather than a blanket PASS.

| Scenario | Status now | Basis |
|---|---|---|
| A–F, H, I | PASS (live) | observed in session |
| G | PASS (live, upgraded by M11 probe 5) | two `subagent` calls in one turn, no serialization denial |
| J | **UNVERIFIED** | no unrelated objective was introduced; absence of behaviour is not evidence |
| K | **STATIC INSPECTION ONLY** | command files and plugin registered; canvas flow never executed |
| L | PASS (live, upgraded by M11 probe 4) | real `Read` of `skills/tdd-workflow/SKILL.md` from a fresh session; body not pre-injected |
| M | PASS (live, upgraded by M10) | repeated fake-HOME installs, hooks on and off, byte-identical second run, no retired key |
| N | injection PASS / compression **NOT_RUN** | `<workflow-state>` block is injected; no compression cycle was triggered |

Nothing is claimed above the level actually observed. The full v1.2 functional evidence is in
`evidence/m8-instruction-reconciliation.md`, `m9-consumer-project-loading.md`,
`m10-installer-reconciliation.md`, and `m11-fresh-session.md`.

## 10. Remaining limitations

- **Host restart was not performed.** Every v1.2 functional probe ran in a fresh `opencode run`
  process (M9, M11), which loads the installed configuration from disk; the fix landed there. The
  already-running TUI still holds its original prompt until the owner restarts it
  (`kill 48542 && opencode`).
- **Portable ECC rules do not reach consumer projects.** M9 probe B: a consumer project gets the
  global CodeGraph block plus its own `AGENTS.md`, not this repository's engineering rules. Closing
  that gap would either overwrite the user-managed global `AGENTS.md` or add a new injection plugin;
  both are excluded by the brief, so the gap is recorded rather than fixed.
- **Acceptance test scope.** `tests/scripts/main-agent-consolidation.test.js` runs its 8 repo
  assertions in CI; its 7 installed-runtime assertions need `ECC_VERIFY_LOCAL_RUNTIME=1` and are
  skipped otherwise, so CI never depends on a machine-local `~/.config/opencode`.
- **Installer overwrite (fixed).** `platform-configs` no longer replaces the global runtime config;
  it merges ECC `agent`/`command` registrations into the destination and keeps every other owner
  key. Verified in an isolated fake HOME only — the destructive installer was not run against the
  owner's live `~/.config/opencode`. Stale ECC command keys already present in a destination are
  preserved, not pruned.
- **M0 correction.** Enforcement plugins are not inert — they load by flat-file discovery under
  `~/.config/opencode/plugins/`, and `retry-policy.ts` is already performing cross-model failover.
  Left untouched; no registration change was made.
- **AGY projection unsupported.** Antigravity has no mechanism to consume the `instructions`
  surface, so AGY-delegated work does not inherit this rule set. Pre-existing gap, recorded in
  `m6-runtime-sync.md` §4.
- **Pre-existing failures, untouched:** `manifests/install-modules.json` `/modules/47/paths` empty;
  `tests/scripts/npm-publish-surface.test.js` 2 failures; local ESLint missing
  `eslint-visitor-keys`; `.guardian-angel/audit.jsonl` and two untracked zips were already dirty.
- Historical `intent-gate` strings remain in `dist/`, `docs/plans/`, `docs/e2e-v2/`,
  `.guardian-angel/`, and the acceptance test's own assertions. They are dated records, not live
  surfaces.

## 11. Rollback

Backups (pre-change, dated 2026-11-28):

```
/private/var/folders/xq/22yplbd15tz0jj4hnsr1m11c0000gp/T/opencode/m4-backup/
  global-opencode.json  global-opencode.jsonc  project-opencode.json
  ecc-install-state.json  workflow-gate.ts
  global-build.txt  global-intent-gate.txt  project-build.txt  project-intent-gate.txt
  skill-manager-tui.js  CUSTOM-WORKFLOW.md
~/.config/opencode/opencode.json.bak-2026-11-28-m5
/private/var/folders/xq/22yplbd15tz0jj4hnsr1m11c0000gp/T/opencode/opencode.{project,global}.bak.json
```

Restore per surface and restart the host:

1. Copy the matching backup over the live file (`m4-backup/<name>` → its original path; the `.bak.json`
   pair → `.opencode/opencode.json` and `~/.config/opencode/opencode.json`; the `.bak-2026-11-28-m5`
   copy → `~/.config/opencode/opencode.json`).
2. Restore repo files from git: `git checkout 8fb91735 -- AGENTS.md .opencode/prompts/agents/build.txt
   .opencode/prompts/agents/intent-gate.txt .opencode/opencode.json docs/CUSTOM-WORKFLOW.md
   skills/workflow-state/SKILL.md scripts/skill-manager-tui.js`.
3. Do **not** roll back with `workflow-gate.ts.v1-backup` — it downgrades V2 to V1.
4. `kill <opencode pid> && opencode` to reload config and plugins.

Historical logs need no rollback: nothing wrote to them.

## 12. v1.2 closure (final functional closure)

| Item | Outcome | Evidence |
|---|---|---|
| §1 rule reconciliation | 8 over-universal rules in `AGENTS.md` made conditional on task type, existing project convention, or the governing workflow contract. No gate, approval, or explicit TDD/planning/review/verify contract removed; `build.txt` untouched | `evidence/m8-instruction-reconciliation.md`; `npm run catalog:check` → counts match |
| §2 consumer-project loading | Project `AGENTS.md` is loaded (canary answered). Full skill bodies are not injected; on-demand load works via a real `Read`. An explicit workflow command (`/code-review-quick`) loads its skill and runs its own subagent. Portable ECC rules are **not** available to a consumer project | `evidence/m9-consumer-project-loading.md` (probes A–D) |
| §3 installer durability | `platform-configs` merges instead of overwriting: ECC `agent`/`command` synced, every owner key preserved, `intent-gate` and the 100 retired keys not restored, pre-existing config recorded `shared` so uninstall retains it, JSONC config left byte-identical, malformed config fails closed. Idempotent | `evidence/m10-installer-reconciliation.md`; `tests/lib/opencode-home-config-merge.test.js` 9/9 |
| §4 acceptance correction | G/J/K/L/M/N re-stated at the observed level: G and L and M upgraded with new live evidence; J **UNVERIFIED**; K **static only**; N compression **NOT_RUN** | `evidence/m7-acceptance.md`; §9 above |
| §5 fresh-session behaviour | 7 behaviours exercised in disposable Git projects; all 7 observed, including an explicit `/code-review-quick` run that loaded its skill and dispatched a review subagent | `evidence/m11-fresh-session.md` |
| §6 focused re-review | Run 2 reviewed the v1.2 surface: **BLOCK** at round 1 (1 CRITICAL, 4 HIGH, 2 MEDIUM, 1 LOW — JSONC/malformed overwrite, over-broad guard exemption, drift bypass, a test asserting the destructive fallback, dangling retired registration, array acceptance). All actionable findings fixed and re-verified; round 2 has no open CRITICAL or HIGH | `review/2026-11-29-main-agent-consolidation-lean-context-run2.md` |
| §7 | This section. No new agents, commands, plugins, classifiers, workflow engines, or persistence systems were added | — |

### Final instruction policy

- One always-loaded file per scope: this repository's `AGENTS.md` (project) and
  `~/.config/opencode/AGENTS.md` (global, user-managed, CodeGraph block only).
- `instructions: ["AGENTS.md"]` in the installed config — a single entry, no rules directory.
- Skills are discoverable by description and loaded on demand; no skill body is auto-injected.
- Workflow commands load their own supporting material when invoked; they do not preload it.
- No intent gate, no exclusive-dispatch serialization, no per-request intent log.

### Regression status

`node tests/run-all.js install` → `Passed: 667, Failed: 36` on this working tree. The same 10 test
files and the same 36 count fail at baseline `8fb91735` (measured in a detached worktree with
`node_modules` linked), so no failure in that group is attributable to this change. The only test
expectation edited is `tests/lib/install-executor.test.js:1187`, which asserted the old transform
name and now asserts `opencode-home-config-merge` while checking the same installed output.
