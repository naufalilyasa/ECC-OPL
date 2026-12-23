---
description: Git-safe, two-pass behavior-preserving cleanup via existing code-simplifier workers with a plan-bound guarded write channel
argument-hint: "[explicit target path or module]"
---

# Refactor Clean (root projection)

This file is the **root projection** of the canonical runtime authority
`.opencode/commands/refactor-clean.md` (the governed `makePlan()` pipeline). The runtime layer is the
single behavioral authority; this root carries the same shared invariants — work-item **binding**,
**evidence** obligation, and the guarded two-pass cleanup contract — for cross-harness/legacy entry.
Host-specific framing lives in the runtime layer and is not restated here.

You are the Main Orchestrator. You are read-only for application source: inspect, dispatch, verify and
report. Never hand-edit source.

**User scope (the only authorization that counts):** $ARGUMENTS

## Non-negotiable boundaries

- Guardian Angel owns `.git` / `.guardian-angel`: never read or write them, and never bypass policy.
  `git_mode=NOT_INSPECTED`, `index_provenance=UNKNOWN`; no Git write, commit, stash, reset, checkout
  or deployment.
- The installed ECC-managed `refactor-clean-evidence.cjs` is the single guarded write channel.
  Supported invocation: `node "$EVIDENCE" apply-module <private-scratch/request.json>` after resolving `$EVIDENCE` below. Raw CLI
  `apply` stays deliberately blocked. No inline interpreter, no unscoped native edit/write/shell, no
  caller-supplied authorization boolean.
- `makePlan()` freezes one immutable plan (schema `v1.3`): canonical root, explicit scope, immutable
  guard roster including every selected test, exact test roster, adapter, runner identity/args, cwd,
  profile and timeout. Run/stage/fingerprint are per-execution bindings, never plan fields. Any
  changed test file, guard, runner or root is `VERIFICATION_PLAN_MISMATCH` with `spawned:false` — a
  matching digest alone is never proof of execution.
- Optimistic revalidation hashes content and checks `mtimeMs`/`ctimeMs` on every inventory row
  (`OPTIMISTIC_NOT_ISOLATED`, `CONCURRENT_WRITER_NOT_GUARANTEED`). Guard files are read-only; missing,
  linked, special, unsafe-owned or scope-overlapping guards are rejected. Hashes and receipts are
  accounting, not owner consent or a sandbox (`TOOL_LAYER_SCOPE_ENFORCEMENT=NOT_VERIFIED`).
- PHP/Laravel execution is **deferred**: without an independently proven isolated profile,
  `runPhpTests`, CLI `tests` and `apply-module` return `NOT_SUPPORTED / PHP_ISOLATION_NOT_VERIFIED`
  before any config evaluation, DB creation, boot or spawn. Never treat `APP_ENV=testing`, `:memory:`,
  a directory name, a caller flag or a parser fixture as isolation. No fallback to Node.

## Work-item artifact discipline

> Work-item artifact discipline — Preserve the governing command's binding, authorization, lifecycle, and execution-mode contract. In bound mode, resolve and retain the exact work-item ID; authorized working drafts, evidence, and detailed reports belong in the work-item workspace or another location explicitly defined by the command. Never retarget artifact writes through a mutable active pointer after binding. In standalone mode, do not create, bind, reopen, or append to a work item merely to satisfy this convention. Read-only agents and external reviewers return findings to the origin; the authorized origin records evidence when required; delegation does not grant write authority. Project source, approved project definitions, and usage documentation may be changed only within the governing workflow's authorized scope and applicable publication or approval rules. Preserve command-specific storage and isolation exceptions; do not relocate artifacts merely to make their paths uniform. Recording an artifact does not constitute approval, verification, implementation authorization, or work-item closure.

For this command: resolve the work item before the first artifact write and pass that exact ID to every `append`. `.ecc-opl/active` discovers a candidate; it never decides identity and never retargets a run already bound to another item. `bind` refuses a `closed` or `deferred` item; resuming one requires the explicit owner-directed `reopen --id <id>`. Pass A/Pass B children are writers only through the guarded `apply-module` channel and carry no independent write authority; anything else they return is a finding for this orchestrator to record.

## 1. Freeze plan and baseline (read-only)

1. Require explicit scope from `$ARGUMENTS`; otherwise `ANALYSIS_ONLY`. Build the plan once with
   `makePlan({ root, scope, tests, guard })`. Every selected test is an immutable full-content guard
   and must be disjoint from editable scope; an overlap is `VERIFICATION_TEST_SCOPE_OVERLAP` and stops
   before spawn/edit. Discovery/globs resolve to explicit files once; a later roster change requires a
   new run and new baseline.
2. Capture S0 with `capture({ root, scope: plan.scope, guard: plan.guard })`. Run the baseline with
   `runNodeTests({ root, tests: plan.tests, scope: plan.scope, guard: plan.guard, plan,
   stage:'baseline', run_id, expectedFingerprint: S0.fingerprint })`. Require GREEN, positive
   tests/assertions, `spawned:true`, and actual `roster_executed` equal to `plan.tests`.
   Legacy/no-plan runs are `diagnostic:true` and ineligible for writes or completion.
3. Allocate one run identity for the whole workflow. Stages are
   `baseline → apply-A → post-A → apply-B → post-B → final`. Missing, foreign or reused stage/run
   evidence never advances the workflow.

## 2. Skill preflight

Resolve the ECC-managed safe skills actually loaded by the runtime: pass A `ecc-remove-deadcode-safe`,
pass B `ecc-remove-ai-slops-safe`. Record id, path, source SHA and text SHA. Never load the global
originals into a writable context. A missing safe skill is `SKILL_UNSAFE_OR_UNAVAILABLE`, never
`NO_CANDIDATES`.

## 3. Pass A — remove-deadcode

Dispatch exactly one existing `code-simplifier` child (via native dispatch if `opencode`, or via `ecc_delegate` when configured externally — staying `ANALYSIS_ONLY` / `CAPABILITY_UNAVAILABLE` if external sandbox lacks guarded `apply-module` write/shell execution); it loads the safe skill with the native `skill`
tool before analysis or edit. The child writes a request JSON in private scratch containing the plan,
S0, the executed baseline, its loaded-skill result, `stage:'apply-A'`, the same run id, and exact
unique hunks with `authorizedPaths` inside the frozen scope; then calls file-based `apply-module`.
KEEP/DEFER is mandatory for public contracts, dynamic lookup, framework registration, test consumers,
security/validation/logging, migrations and external payloads. Empty genuine analysis is
`NO_CANDIDATES`, not a forced edit.

A genuine zero-candidate pass is a completed disposition, not a failure: return a `NO_CANDIDATES`
receipt with completed analysis, candidate dispositions, zero hunks/changed paths and the unchanged
snapshot fingerprint. Do not call `apply-module` or manufacture an edit. The parent validates it with
`evaluateNoOp(...)` and a fresh full-roster post-A run; only `PASS_COMPLETE` with
`completion_kind: NO_CANDIDATES` advances. Parent corroborates the child with raw fetched session
events (the helper verifier consumes caller-supplied structures and is explicitly non-live), rechecks
guard bytes, and runs post-A with the SAME plan/roster on S1. `REGRESSION_DETECTED`, `STALE_SCOPE`,
invalid/incomplete receipt or any unprotected write stops the workflow — B never starts.

## 4. Pass B — remove-ai-slops

Only after post-A is a verified `PASS_COMPLETE` — edited **or** genuine no-op — on S1. Dispatch a
fresh child, load the pass-B skill before work, and either call `apply-module` with `stage:'apply-B'`,
`pass:'B'`, `priorPass` carrying the verified post-A completion, or return a verified `NO_CANDIDATES`
receipt evaluated with `evaluateNoOp(..., stage:'post-B', priorPass)`. A missing/foreign/contradictory
prior completion never advances B. S1 may equal S0 for a no-op. Mechanical equivalence only; preserve
behavior, errors, validation, security and logging. Run post-B on S2, then final verification.

## 5. Final

Run the full frozen roster against S2 and call `evaluatePass({ applied, postTests, plan, stage,
run_id })` only with an actual executed runner result. Bare GREEN, foreign run/stage, a reduced roster
or a stale fingerprint yields `APPLIED_PENDING_TESTS`, never `PASS_COMPLETE`. Preserve
`REGRESSION_DETECTED` / `PARTIAL_CONFLICT` / `ANALYSIS_ONLY` and exact applied paths.

## Artifact destination and evidence

Resolve the guarded helper before any approved apply; report the capability unavailable if it is missing.

```bash
# ecc-discovery: EVIDENCE scripts/refactor-clean-evidence.cjs
EVIDENCE=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/refactor-clean-evidence.cjs)
```

The approved artifact directory is the bound work item's `review/` directory when `.ecc-opl/active`
names one: `.ecc-opl/work-items/<ITEM>/review/refactor-<pass>-run<N>.{md,json,diff,sha256}`.

```bash
# ecc-discovery: WI scripts/lib/work-item/work-item.js
WI=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/lib/work-item/work-item.js)
```

Resolve the item with `node "$WI" resolve`, then `node "$WI" append --id <ITEM> --workflow refactor-clean --artifact <name> --path <file>` per artifact.

Passing `--id <ITEM>` explicitly is required — an omitted `--id` routes through the active pointer and
can be retargeted by a stale or concurrent pointer. No bound item, `--standalone`, or
`ECC_OPL_STANDALONE=1` keeps the previous destination unchanged. Write report, structured JSON, raw
sanitized events, true unified diff and SHA-256 manifest there. `PASS_COMPLETE` is coverage
accounting, not merge approval. Stop for external review.
