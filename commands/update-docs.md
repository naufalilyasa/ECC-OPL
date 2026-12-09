---
description: Reconcile documentation with the actual source delta — worktree-aware baseline, impact-scoped edits, honest validation, one consolidated work-item report
argument-hint: "[optional doc path or --standalone]"
---

# Update Docs

Reconcile documentation with the real state of the source, then finalize the work item's report when
one applies. The acting agent owns scope resolution, impact analysis, routing, validation and
synthesis. Delegation to a specialist is a tool, not a stage.

**Arguments**: $ARGUMENTS

## 0. Resolve Work-Item Scope

Resolve the helper once and keep it in `WI`:

```bash
# ecc-discovery: WI scripts/lib/work-item/work-item.js
WI=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/lib/work-item/work-item.js)
[ -n "$WI" ] || echo "work-item helper not found — running standalone"
```

If `WI` is empty, no work-item operation is available: standalone document editing may proceed, but a
request for work-item finalization must be reported as **unavailable**, never as a standalone success.
Otherwise `node "$WI" resolve` tells you the active pointer; that pointer is **not** proof of a match —
read `.ecc-opl/work-items/<id>/manifest.json` and compare its `slug` with the work in hand first.

Precedence: `--standalone` / `ECC_OPL_STANDALONE=1` (explicit opt-out) > `--work-item <id>` > an
active pointer whose slug matches this request > an exact slug match > a new item for this request.

Before calling `bind --slug`, check the `status` of every exact-slug match. `bind --slug` reopens a
closed item as a side effect, so:

- a closed exact-slug match → choose a distinct slug for the new objective, or
- a genuine, owner-requested continuation of that closed work → `bind --id <id>` deliberately.

Never reopen closed work because a slug happened to match. Simple standalone corrections need no
workspace at all. Otherwise bind once — `bind --id <id>` for a chosen item, `bind --slug <slug>` for
a new or matching one — and use the resolved ID for every later operation.

State the mode in one line (`bound: <ITEM>` or `standalone`) and continue.

### Work-item identity is the resolved ID, never the active pointer

Validate the binding before any mutation:

```bash
ITEM=$(node "$WI" bind --slug "<kebab-slug-of-this-work>")
[ -n "$ITEM" ] && node "$WI" resolve --id "$ITEM"
```

Pass `--id "$ITEM"` to every later `append`, `progress`, `close` or other work-item operation. An
omitted `--id` resolves through the active pointer, so a stale or concurrent pointer silently retargets
the write to a different item. If explicit resolution fails, stop and report it; never substitute
whatever item happens to be active.

Neither `bind --id <id>` nor `bind --slug <slug>` binds or reopens a `closed` or `deferred` item:
`assertBindable` fails closed. Resume closed work only as an explicit, owner-directed `reopen --id <id>`
followed by `bind --id <id>`; binding never reopens anything as a side effect.

### Workflow state (compression durability)

Documentation synchronization keeps one stage pointer so a compressed session can resume without
re-deriving its baseline. Steps are `baseline → impact → edit → validate → finalize`.

`.opencode/workflows/active.json` is a **single-owner** file. Never take it from a live workflow:

- Read `.opencode/workflows/active.json` first.
- If it exists, is younger than 12 hours, and its `workflow` is neither `update-docs` nor `done` — a
  `plan`, `tdd`, `design-build` or other workflow owns it. **Do not write it, do not set it to `done`,
  do not delete it.** Resume this run from the work item's own artifacts instead: the timeline entries
  (`appended --id "$ITEM"`) and the delta artifact already in
  `.ecc-opl/work-items/<ITEM>/documentation/`.
- Only when no live workflow owns the file, write it as `{"workflow":"update-docs","phase":"<stage>",
  "steps":["baseline","impact","edit","validate","finalize"],"current":<0-4>,"gates":{}}` and advance
  `phase`/`current`/`updatedAt` at each stage change.
- At `finalize` set `"phase":"done"` — but only if this run is the one that owns the file.

`edit` is skipped for `NO_DOC_CHANGES_NEEDED`; `finalize` is skipped for standalone work. There is no
gate flag and no marker: documentation synchronization is its own outcome, not a completion signal.
Reusing this file is the only durability mechanism — the workflow does not introduce a second state
store.

Stage → section: `baseline` §1, `impact` §2, `edit` §3, `validate` §4, `finalize` §7.

## 1. Baseline and Source Identity

The baseline belongs to the **document**, not to the repository. Resolve it per target doc and classify
what you actually have — these are four different things and only the first two are evidence:

| Class | What it is | May you trust it? |
|---|---|---|
| **Documented source revision** | the doc's own header stamp — `**Last Updated:** … · Commit: \`<ref>\`` / `· Snapshot: \`<ref>\`` | Yes, if the ref validates |
| **Work-item synchronization evidence** | a prior delta artifact in `.ecc-opl/work-items/<ITEM>/documentation/` plus its timeline entry, naming the revision that doc was synced to | Yes, for that doc and that ref |
| **Last document modification commit** | `git log -1 --format=%h -- <doc>` | **Hint only.** The commit that last touched a file proves the file was edited, not that its claims were reconciled with source |
| **Unavailable trusted baseline** | none of the above | No — reconcile claims directly |

Validate any resolved ref with `git rev-parse --verify <ref>^{commit}`. If it does not resolve, report
insufficient baseline evidence for that document instead of substituting another ref silently.

**A commit that last touched a document is not proof of synchronization.** `git log -1 -- <doc>` can
return a valid commit while the document is stale, because touching a doc says nothing about the source
revision it describes. It is a positional hint for where to start reading.

When no trusted baseline exists, do **not** infer `NO_DOC_CHANGES_NEEDED` from an empty diff against
that commit. An empty diff means "nothing changed since a commit we cannot trust", not "the document is
still accurate". Reconcile the document's claims against the current source instead. Unknown impact is
not a successful no-op.

Capture the current position honestly:

```bash
git rev-parse --short HEAD
git rev-parse --abbrev-ref HEAD          # "HEAD" means detached
git status --porcelain
git ls-files --others --exclude-standard
git diff --name-status <baseline> --
```

Rules that decide whether the documented delta is truthful:

- `<baseline>...HEAD` is **not** the delta. Triple-dot runs from the merge base to `HEAD` and hides
  staged, unstaged and untracked work. Diff the baseline directly against the worktree, then add
  untracked files from `git ls-files --others --exclude-standard`.
- A clean tree is not the goal. Never stage, commit, stash, reset or modify source to get a tidier
  baseline.
- Distinguish index from worktree where it changes scope: describe the worktree as current and name
  the divergence. Do not present index-only content as shipped behavior.
- `HEAD` plus dirty is a descriptive label, not an immutable snapshot. Stamp the commit **and** the
  fact that the tree differs from it — `Commit: \`<short>\` (+ uncommitted changes)` — listing the
  affected paths when the doc covers them.
- Deletions and renames are changes (`--name-status` yields `D`/`R`); handle them explicitly.
- Non-Git directory: record file timestamps as the snapshot, state that no commit identity exists, and
  reconcile doc claims against the files.
- If source changes mid-edit, re-read the affected paths and re-check the documentation before
  claiming synchronization.

## 2. Documentation Impact

Decide which documents the delta actually affects. Do not enumerate the repository.

Use what is already established before looking anything up: the approved PRD and plan, the
implementation delta, existing review and verification results, and any documentation paths those
artifacts name.

| Change | Candidate documentation |
|---|---|
| public API, routes, payloads | API contract, integration guide |
| schema, migrations | schema or migration reference |
| user-facing behavior | user guide / README section |
| architecture, module boundaries | ADR, codemap — only if one already exists |
| configuration, env vars | configuration reference |
| deployment, operations | runbook — only if one already exists |

- Internal refactors, test-only and cosmetic changes usually need **no documentation change**. Record
  `NO_DOC_CHANGES_NEEDED` with the reason and skip section 3; that is a success. A no-op stops
  unnecessary **editing**, never applicable reporting:
  - **Bound** — record the impact assessment (which document classes you considered and why none is
    affected), why no edit is required, and validation applicability stated honestly (`NOT_APPLICABLE`
    where nothing changed, never `PASS`). Continue through sections 5–7. `edit` is skipped; `finalize`
    is not.
  - **Standalone** — report the outcome and stop. Create no artifact, no work item and no doc file.
- When impact cannot be established, report the uncertainty. Unknown impact is not a successful no-op
  and must not be recorded as `NO_DOC_CHANGES_NEEDED`.
- Never create a documentation tree because a template mentions one. `docs/CODEMAPS/`,
  `docs/GUIDES/`, `docs/CONTRIBUTING.md` and `docs/RUNBOOK.md` are examples of paths that may not
  exist; a new file needs a real documentation need within approved scope.
- Do not edit specifications or acceptance criteria to agree with an implementation you believe is
  wrong. Report the inconsistency.

Use a read-only search specialist only when impact or architecture genuinely cannot be established
from the above.

## 3. Edit

For a narrow, clearly-scoped correction, read the file and edit it directly — no specialist dispatch
for work already visible.

For substantial work, delegate to the `doc-updater` specialist with everything it needs and nothing
it would have to rediscover: the changed paths and their status, the specific documents to reconcile
with the reason each is affected, the per-document baseline and current tree state, and the
constraints (preserve written prose and untouched sections, respect generated-region boundaries, do
not modify application source, manifests, routes, migrations or configuration, return a concise
delta plus what was validated).

Keep edits proportional to the delta. When a document carries an explicit generated-region boundary
(for example `<!-- AUTO-GENERATED -->`), edit inside it and leave authored prose alone.

## 4. Validate

Validate the documents you changed and the references they make: paths, local links and anchors,
commands, flags and env var names, route/payload and schema references against the actual
definitions, generated-region integrity, and narrative prose quality.

Do not run destructive, deployment or credential-dependent procedures to validate documentation, and
do not re-run an application test suite for a prose-only change. When a documentation change affects
executable documentation, generated contracts or build behavior, run the project's existing check for
that surface.

**Prose quality.** Only narrative prose you actually changed is in scope. Code blocks, schemas,
machine-readable metadata, test evidence, technical tables and diagrams are exempt.

Reuse before repeating. When `doc-updater` produced the edit, take its validation results as the record
for the prose it wrote and the references it checked — do not lint or link-check the same bytes again.
Validate only what you changed yourself, or what a later edit made stale. The two-pass correction
budget applies to the same prose **within this run**, not twice per agent. Re-run a check only when the
text changed after that check ran.

1. Decide whether the changed content contains meaningful narrative prose. If not, skip.
2. Resolve the installed `skills/humanizer-lint/scripts/analyze.mjs`. Never install or vendor it to satisfy this step.

   ```bash
   # ecc-discovery: LINTER skills/humanizer-lint/scripts/analyze.mjs
   LINTER=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode skills/humanizer-lint/scripts/analyze.mjs)
   ```

3. Where `$LINTER` is available, invoke it with Node and lint only the changed text.
4. Load the `humanizer` skill when a rewrite would genuinely improve the prose, then re-lint.
5. At most two correction passes, then report what remains.
6. If the linter is unavailable, or this agent has no shell, do a manual prose review, say so, and
   record the limitation. Executable lint belongs to the orchestrating agent — never instruct a
   shell-less agent to run it, and never report lint as passing when it did not run.

Preserve the document's language. Never translate identifiers, API names, flags, commands, paths,
config keys or error strings.

Record the outcome with these concerns kept distinct:

```
Documentation sync:  SYNCHRONIZED | NO_DOC_CHANGES_NEEDED | PARTIAL | BLOCKED
Verification:        PASS | FAIL | BLOCKED | NOT_RUN | NOT_SUPPORTED | UNVERIFIED | NOT_APPLICABLE
Delivery:            (engineering status — not implied by documentation)
Lifecycle:           (work-item state — see section 6)
```

Synchronization is neither engineering completion nor verification of the implementation. A
successful no-op run can still permit legitimate finalization.

## 5. Work-Item Artifacts

When bound, resolve the delta filename first — unique per run, without a counter or a second store:

```bash
STAMP=$(node -e 'process.stdout.write(new Date().toISOString().replace(/[-:.]/g,""))')
DOCDIR=.ecc-opl/work-items/$ITEM/documentation
mkdir -p "$DOCDIR"
DELTA=$DOCDIR/docs-update-$STAMP.md
n=1
while [ -e "$DELTA" ]; do
  n=$((n+1)); DELTA=$DOCDIR/docs-update-${STAMP}-$n.md
done
: > "$DELTA"            # reserve the name before writing, so a later run cannot take it
```

`new Date().toISOString()` gives `2026-11-29T14:30:52.123Z`; stripping `-`, `:` and `.` gives
`20261129T143052123Z`, so the file is `docs-update-20261129T143052123Z.md`. Second-level precision
(`YYYYMMDD-HHMMSS`) is not collision-free and must not be used. The `while` loop is the overwrite
guard: a taken millisecond gains `-2`, `-3`, …. Never overwrite an existing delta and never derive
uniqueness from a mutable counter.

Reuse an existing run ID when the item already has one for this workflow: read the timeline for a prior
`update-docs` entry and pass its `run` value through `--run <id>`.

```bash
node "$WI" append --id "$ITEM" --workflow update-docs --artifact delta --path "$DELTA"
```

Note `--id "$ITEM"`: an omitted `--id` resolves through the active pointer and would retarget the write.

The delta records: resolved baseline **and its evidence class** per document, changed source paths,
documents reconciled, `NO_DOC_CHANGES_NEEDED` where that was the outcome, validation results and
limitations.

Policy: `.ecc-opl/` is local-only and git-ignored — reports are never committed or pushed, and the owner
report is handed over personally. Section 7 publishes only the project's usage documentation and
definition surfaces. Do not add a second store, index or progress engine.

## 6. Consolidated Report

Write or reconcile exactly one report at `.ecc-opl/reports/<ITEM>.md`. Never create `final-v2`
variants, and do not append the slug twice — the item ID already carries it.

Consume the authoritative artifacts — item manifest, approved plan, TDD output, review findings,
design approval, E2E and security results, and the delta from section 5 — not just the
`timeline.jsonl`/`progress.json` aggregates. Those accumulate history, including outcomes later
fixed; treat their counts as history, not as the delivery verdict.

Reconcile rather than append: amend an obsolete statement where it stands and label what is
superseded. Existing vocabulary:

- `deliveryStatus`: `COMPLETED` | `COMPLETED_WITH_LIMITATIONS` | `BLOCKED` | `PARTIALLY_COMPLETED` | `CANCELLED`
- `verificationStatus`: `VERIFIED` | `PARTIAL` | `UNVERIFIED` | `BLOCKED` | `NOT_RUN` | `NOT_SUPPORTED`

Sections: summary, objective and scope, decisions, artifacts, verification, limitations, next step.
Each verification claim carries its evidence reference and its own result, distinguishing PASS, FAIL,
BLOCKED, NOT_RUN, NOT_SUPPORTED, UNVERIFIED and NOT_APPLICABLE where they differ. A workflow that did
not apply is not a FAIL. Evidence predating a material change does not carry forward as PASS.

Omit sections that would hold only filler. Never invent a path, result or approval. The report must
stand alone for a reader who cannot see the ignored working artifacts.

## 7. Finalize

At bound handoff or closure, record delivery provenance in the existing item's
`deliveries.json` using `node "$WI" delivery --id "$ITEM" --file <receipt.json>`.
Declare `work_item`, `brief_sha256`, `baseline_commit`, `candidate_tree`,
`review_evidence_sha256`, `verification_evidence_sha256`, `owner_authorization_ref`,
`result_commit`, `result_tree`, and `disposition` (`completed`, `blocked`,
`completed_without_commit`, or `committed`). `committed` requires both a result commit
and tree; `completed_without_commit` requires both null.
Unknown historical fields stay null; backfills carry `backfilled: true` and `sources`.
Never substitute a result tree for an unrecorded reviewed candidate or invent an
authorization reference. Find receipts with `node "$WI" delivery --result-commit
<full-sha>`; no-commit deliveries remain in the item's file.
Re-check a claim with `delivery --verify --id "$ITEM" --brief <path>
[--review-evidence <path>] [--verification-evidence <path>]`. Verification is
read-only and reports per-field findings: the brief digest, the candidate tree, the
review and verification evidence hashes, the authorization artifact, the result
commit/tree, and that the baseline is an ancestor of the result. Evidence must bind
the same candidate tree and brief; a missing file, a null candidate, a hash without
binding, or a non-`committed` disposition is `DELIVERY_UNVERIFIABLE`, a disagreement
is `DELIVERY_MISMATCH`. A receipt's presence is not verification, and a
`DELIVERY_VERIFIED` verdict is content binding — not native owner identity and not
workflow approval. IDs/digests are checked
for format only. Recording provenance is not verified acceptance, approval, or a new
closure gate and changes no lifecycle/acceptance state. On failure report
`receipt: NOT_RECORDED` with its reason; do not block otherwise-authorized closure.
Standalone mode writes no work-item receipt.

Use `close` only when the item is genuinely concluded and its completion requirements are met, or the
owner explicitly terminates it. Updated documentation never closes a work item on its own. Pass the
resolved identity explicitly:

```bash
node "$WI" close --id "$ITEM"
```

Then release the workflow state — only if this run owns `.opencode/workflows/active.json` (section 0):
set `"phase":"done"`. A file owned by another workflow is left untouched. If a bound run cannot reach
`finalize`, say which stage it stopped at and why; do not leave a stale `update-docs` state armed.
Standalone work skips `finalize`.

Report: mode and item, baseline and its evidence class plus tree state per document, documents changed
(or the no-change outcome), validation results including unavailable tooling, report path, remaining
limitations.
