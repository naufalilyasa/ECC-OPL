---
description: Reconcile documentation with the actual source delta — worktree-aware baseline, impact-scoped edits, honest validation, one consolidated work-item report
argument-hint: "[optional doc path or --standalone]"
---

# Update Docs

You are orchestrating `/update-docs`. Reconcile documentation with the real state of the source,
then finalize the work item's report when one applies. You own scope resolution, impact analysis,
routing, validation and synthesis. Delegation is a tool, not a stage.

**User Arguments**: $ARGUMENTS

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

Before calling `bind --slug`, check the `status` of every exact-slug match. `bind --slug` **refuses**
a `closed` or `deferred` item — the helper's `assertBindable` throws (`<id> is closed; use
`reopen --id <id>` to resume it deliberately`) rather than reopening it as a side effect. So:

- a closed or deferred exact-slug match → `bind --slug` fails closed. Pick a distinct slug for a
  new objective, or
- a genuine, owner-requested continuation of that closed work → run the explicit owner-directed
  `reopen --id <id>` first, then `bind --id <id>` deliberately.

Never reopen closed work because a slug happened to match. Simple standalone corrections need no
workspace at all. Otherwise bind once — `bind --id <id>` for a chosen item, `bind --slug <slug>` for
a new or matching one — and use the resolved ID for every later operation:

```bash
ITEM=$(node "$WI" bind --slug "<kebab-slug-of-this-work>")
```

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

Neither `bind --id <id>` nor `bind --slug <slug>` binds or reopens a `closed` or `deferred` item: the
helper's `assertBindable` fails closed and points at `reopen --id <id>`. Resume closed work only as an
explicit, owner-directed operation — `reopen --id <id>` first, then `bind --id <id>`. Binding never
reopens anything as a side effect.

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

The baseline is a property of the **document**, not of the repository. Resolve it per target doc and
classify what you actually have — these are four different things and only the first two are evidence:

| Class | What it is | May you trust it? |
|---|---|---|
| **Documented source revision** | the doc's own header stamp — `**Last Updated:** … · Commit: \`<ref>\`` / `· Snapshot: \`<ref>\`` | Yes, if the ref validates |
| **Work-item synchronization evidence** | a prior delta artifact in `.ecc-opl/work-items/<ITEM>/documentation/` plus its timeline entry, naming the revision that doc was synced to | Yes, for that doc and that ref |
| **Last document modification commit** | `git log -1 --format=%h -- <doc>` | **Hint only.** The commit that last touched a file proves the file was edited, not that its claims were reconciled with source |
| **Unavailable trusted baseline** | none of the above | No — reconcile claims directly |

Validate any resolved ref with `git rev-parse --verify <ref>^{commit}`. If it does not resolve, do not
substitute something else silently: report insufficient baseline evidence for that document.

**A commit that last touched a document is not proof of synchronization.** `git log -1 -- <doc>` can
return a valid commit while the document is stale, because touching a doc says nothing about the source
revision it describes. Treat it as a positional hint for where to start reading — never as the
synchronized state.

When no trusted baseline exists, do **not** infer `NO_DOC_CHANGES_NEEDED` from an empty diff against
that commit. An empty diff means "nothing changed since a commit we cannot trust", which is not the
same as "the document is still accurate". Do targeted reconciliation instead: read what the document
claims and check those claims against the current source. Unknown impact is not a successful no-op.

Capture the current position honestly:

```bash
git rev-parse --short HEAD
git rev-parse --abbrev-ref HEAD          # "HEAD" means detached
git status --porcelain
git ls-files --others --exclude-standard
git diff --name-status <baseline> --
```

Rules that decide whether the documented delta is truthful:

- `<baseline>...HEAD` is **not** the delta. Triple-dot starts at the merge base and stops at `HEAD`,
  so it hides staged, unstaged and untracked work. Diff the baseline directly against the worktree
  (`git diff <baseline> --`), then add untracked files from `git ls-files --others --exclude-standard`.
- A clean tree is not the goal. Never stage, commit, stash, reset or otherwise modify source to get a
  tidier baseline.
- Distinguish index from worktree where it changes scope: when a file differs between index and
  worktree, describe the worktree state as current and name the divergence. Do not present
  index-only content as shipped behavior.
- `HEAD` plus dirty is a descriptive label, not an immutable snapshot. Stamp the doc with the commit
  **and** the fact that the tree differs from it — e.g. `Commit: \`<short>\` (+ uncommitted changes)`
  — and list the affected paths if the doc covers them.
- Deletions and renames count as changes (`--name-status` gives `D`/`R`); handle them explicitly.
- Non-Git directory: use file timestamps as the recorded snapshot and say that no commit identity
  exists. There is no source of truth to diff, so reconcile doc claims against files.
- If the source changes while you are editing, re-read the affected paths and re-check the affected
  documentation before claiming synchronization.

State the resolved baseline **and its evidence class** per document, then stop and verify it — a wrong
baseline wastes every later stage.

## 2. Documentation Impact

Decide **which documents the delta actually affects**. Do not enumerate the repository.

Use what is already established before looking anything up:

- the approved PRD and plan in the work item,
- the implementation delta and the files it touched,
- existing review findings, TDD and verification results,
- the documentation paths named by any of those artifacts.

Map change class → document class, and only when the class is present:

| Change | Candidate documentation |
|---|---|
| public API, routes, payloads | API contract, integration guide |
| schema, migrations | schema or migration reference |
| user-facing behavior | user guide / README section |
| architecture, module boundaries | ADR, codemap — only if one already exists |
| configuration, env vars | configuration reference |
| deployment, operations | runbook — only if one already exists |

Then apply the result:

- Internal refactors, test-only and cosmetic changes usually need **no documentation change**. That
  is a success, not a failure. Record `NO_DOC_CHANGES_NEEDED` with the reason and skip section 3. A
  no-op stops unnecessary **editing**, never applicable reporting:
  - **Bound** — record the impact assessment (which document classes you considered and why none is
    affected), the reason no edit is required, and validation applicability stated honestly
    (`NOT_APPLICABLE` where nothing was changed, never `PASS`). Then continue through sections 5–7: the
    no-op is itself the documented outcome and the report still has to say so. `edit` is skipped;
    `finalize` is not.
  - **Standalone** — report the outcome and stop there. Create no artifact, no work item and no
    documentation file.
- When impact cannot be established from available evidence, report that uncertainty. Unknown impact
  is not a successful no-op and must not be recorded as `NO_DOC_CHANGES_NEEDED`.
- Never create a documentation tree because a template mentions one. `docs/CODEMAPS/`,
  `docs/GUIDES/`, `docs/CONTRIBUTING.md` and `docs/RUNBOOK.md` are examples of paths that may not
  exist in a project — a new file needs a real documentation need within the approved scope.
- Do not edit specifications or acceptance criteria so they agree with an implementation you believe
  to be wrong. Report the inconsistency.

Use `explore` only when you genuinely cannot establish impact or architecture from the above. It is
a read-only search specialist, not a required stage.

## 3. Edit

For a narrow, clearly-scoped correction (a single named file, a typo, a stale command), read that
file and edit it directly. Do not dispatch a specialist to reach work you can already see.

For substantial work, delegate to `doc-updater` with everything it needs and nothing it would have
to rediscover:

Before dispatching, resolve the managed root and the route for `doc-updater`:

```bash
# ecc-discovery: AR scripts/agent-routing/workflow-bridge.js
AR=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/agent-routing/workflow-bridge.js)
node "$AR" resolve --command update-docs --role doc-updater --current-runtime <runtime> --repository "$PWD" --json
```

`mode: "native"` or `mode: "none"` with `runtime === "opencode"` continues to the native `doc-updater` dispatch below.
When `runtime !== "opencode"` or `mode === "external"` (`codebuddy-cli`, `freepi-cli`, `antigravity-cli`), route substantial doc analysis via Universal Delegation **`ecc_delegate`** (`role: "doc-updater"`, `task`, `acceptance`, `context`, `sessionId?`) instead of native `subagent(agent="doc-updater")`. Under `codebuddy-cli` (`--permission-mode plan --tools Read`, limitation `codebuddy_plan_read_only_proposal_only`), `doc-updater` returns scoped delta analysis/proposals only and does not write files; Main applies the scoped doc edits and runs section 4 validation. Only `ok: false` prints `code: reason` and stops without a silent native fallback.

```
subagent(agent="doc-updater", description="Docs: <scope>")
"## Source delta
<changed paths with status, from section 1>

## Documentation to reconcile
<the specific files from section 2, with the reason each is affected>

## Source identity
<baseline ref per doc · current HEAD · tree state: clean | differs at these paths>

## Constraints
- Preserve manually maintained prose and sections you were not asked to change.
- Respect existing generated-section boundaries and any existing generation workflow.
- Do not modify application source, manifests, routes, migrations or configuration.
- Return a concise delta: files changed, what changed, and what you validated."
```

Keep edits proportional to the delta. Whole-file rewrites of untouched documents are out of scope.
When a document carries an explicit generated-region boundary (for example `<!-- AUTO-GENERATED -->`),
edit inside it and leave authored prose alone.

## 4. Validate

Validate the documents you changed, and the references they make. Applicable checks:

- file paths, local links and anchors that the changed text asserts,
- commands, flags and env var names the changed text names,
- route/payload and schema references against the actual definitions,
- generated-section integrity where such boundaries exist,
- narrative prose quality (below).

Do not run destructive, deployment or credential-dependent procedures to validate documentation, and
do not re-run an application test suite for a prose-only change. If a documentation change affects
executable documentation, generated contracts or build behavior, run the project's existing check for
that surface.

**Prose quality.** Only narrative prose you actually changed is in scope. Structured content is
exempt: code blocks, schemas, machine-readable metadata, test evidence, technical tables, diagrams.

Reuse before repeating. When `doc-updater` produced the edit, take its validation results as the
record for the prose it wrote and the references it checked — do not lint or link-check the same bytes
again. The orchestrator validates only what it changed itself, or what a later edit made stale. The
two-pass correction budget below applies to the same prose **within this workflow run**; it is not two
passes per agent. Re-run a check only when the text changed after that check ran.

1. Determine whether the changed content contains meaningful narrative prose. If not, skip.
2. Resolve the installed `skills/humanizer-lint/scripts/analyze.mjs`. Never install or vendor it to satisfy this step.

   ```bash
   # ecc-discovery: LINTER skills/humanizer-lint/scripts/analyze.mjs
   LINTER=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode skills/humanizer-lint/scripts/analyze.mjs)
   ```
3. Where `$LINTER` is available, invoke it with Node and lint only the changed text.
4. Load the `humanizer` skill when a rewrite would genuinely improve the prose, then re-lint.
5. At most two correction passes. Then report what remains.
6. When the linter is unavailable — or you have no shell — do a manual prose review, say so, and record
   the limitation. Never report lint verification as passing when it did not run.

Preserve the document's existing language. Never translate identifiers, API names, flags, commands,
paths, config keys or error strings.

Then record the outcome, and keep these four things distinct:

```
Documentation sync:  SYNCHRONIZED | NO_DOC_CHANGES_NEEDED | PARTIAL | BLOCKED
Verification:        PASS | FAIL | BLOCKED | NOT_RUN | NOT_SUPPORTED | UNVERIFIED | NOT_APPLICABLE
Delivery:            (engineering status — not implied by documentation)
Lifecycle:           (work-item state — see section 6)
```

Documentation synchronization is not engineering completion, and it is not verification of the
implementation. A successful no-op run can still permit legitimate finalization.

## 5. Work-Item Artifacts

When bound, route the run's artifacts. Resolve the delta filename first — it must be unique per run
without a counter or a second store:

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

`STAMP` is a sortable UTC instant with millisecond precision — `new Date().toISOString()` produces
`2026-11-29T14:30:52.123Z`, and stripping `-`, `:` and `.` yields `20261129T143052123Z`. So the file is
`docs-update-20261129T143052123Z.md`. Second-level precision (`YYYYMMDD-HHMMSS`) is **not**
collision-free and must not be used.

The `while` loop is the overwrite guard: if that exact millisecond is already taken, the filename gains
`-2`, `-3`, … Never overwrite an existing delta, and never derive uniqueness from a mutable counter.

Reuse an existing run ID when the work item already has one for this workflow: read the item's
timeline for a prior `update-docs` entry and pass its `run` value through `--run <id>` instead of
opening a new run.

```bash
node "$WI" append --id "$ITEM" --workflow update-docs --artifact delta \
  --path "$DELTA"
```

Note `--id "$ITEM"`: an omitted `--id` resolves through the active pointer and would retarget the write.

Write the delta file first — resolved baseline **and its evidence class** per doc, changed source
paths, documents reconciled, `NO_DOC_CHANGES_NEEDED` if that was the outcome, validation results and
limitations.

The workspace's effective policy is local-only: `.ecc-opl/` (work items, reports, evidence, deltas) is
git-ignored, so reports are never committed or pushed — hand the owner report over personally.
Publishing (section 7) covers only the project's usage documentation and definition surfaces under the
existing workshop→showcase convention. Do not add a second store, index or progress engine.

## 6. Consolidated Report (you own it)

Write or reconcile exactly one report at `.ecc-opl/reports/<ITEM>.md`. Never create `final-v2`
variants — the item ID already carries the slug, so do not append it again.

Consume the authoritative artifacts — the item manifest, the approved plan, TDD output, review
findings, design approval, E2E and security results, and the documentation delta from section 5 —
not just the `timeline.jsonl`/`progress.json` aggregates. Those accumulate history, including
outcomes that were later fixed; treat their counts as history, not as the delivery verdict.

Reconcile instead of appending: update an obsolete statement where it stands, and label anything
superseded. Required machine-readable fields, using the existing vocabulary:

- `deliveryStatus`: `COMPLETED` | `COMPLETED_WITH_LIMITATIONS` | `BLOCKED` | `PARTIALLY_COMPLETED` | `CANCELLED`
- `verificationStatus`: `VERIFIED` | `PARTIAL` | `UNVERIFIED` | `BLOCKED` | `NOT_RUN` | `NOT_SUPPORTED`

Sections: summary, objective and scope, decisions, artifacts, verification, limitations, next step.
Under verification, give each claim its evidence reference and its own result — distinguishing PASS,
FAIL, BLOCKED, NOT_RUN, NOT_SUPPORTED, UNVERIFIED and NOT_APPLICABLE where they differ. A workflow
that did not apply is not a FAIL. Evidence produced before a material change does not carry forward
as PASS.

Omit sections that would only hold filler. Never invent a path, a result or an approval. The report
must stand on its own for a reader who cannot see the ignored working artifacts.

## 7. Publish (explicit closure step — uses the work-item ID)

Staging and publishing are separate. **During the work**, every document series is composed under
`.ecc-opl/work-items/<ITEM>/` (the staging area) — nothing is written into the project tree yet.
Publishing to the project happens only at closure, deliberately, using the resolved work-item ID.

Publish **only** these classes from the staged set, and record the work-item ID with each:

- **Usage documentation** the run reconciled (user/operator guides).
- **Project definitions** — design tokens and the project's own definition surfaces.
- **`AGENTS.md`** (the agent instructions surface).

**Root-level files such as `README` are published only with explicit owner approval.** Do not
publish a root README (or any other root file) as a side effect of closure; if the staged set
touches one, stop and ask the owner first.

Everything else the run produced — working artifacts, the detailed report, evidence, the delta —
**stays in `.ecc-opl/`** and is **not** published to the project tree.

## 8. Finalize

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

Use `close` only when the work item is genuinely concluded and its completion requirements are met, or
the owner explicitly terminates it. Documentation being updated never closes a work item on its own.
Pass the resolved identity explicitly:

```bash
node "$WI" close --id "$ITEM"
```

Then release the workflow state — only if this run owns `.opencode/workflows/active.json` (section 0):
set `"phase":"done"` through the managed writer (section 4 of `/tdd`), never a hand-authored rewrite.
A file owned by another workflow is left untouched. If a bound run cannot reach
`finalize`, say which stage it stopped at and why; do not leave a stale `update-docs` state armed.

Standalone work skips publish and `finalize` entirely.

Report to the user: mode and item, baseline and its evidence class plus tree state per document,
documents changed (or the no-change outcome), validation results including unavailable tooling, report
path, what was published (and the work-item ID it was published under), and remaining limitations.

## 9. Final owner report (one concise human document, git-ignored)

The **final report the owner reads is one concise, human-language document stored under
`.ecc-opl/`** (git-ignored) — **not** published to the project tree. The detailed report
(`.ecc-opl/reports/<ITEM>.md`, section 6) also stays in `.ecc-opl/`. Neither the concise owner
report nor the detailed report is committed into the project tree; only the publish classes in
section 7 reach the project. Ensure the consumer `.gitignore` guidance covers `.ecc-opl/` so the
staging area, reports and evidence never land in the project tree by accident.
