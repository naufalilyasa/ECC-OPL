---
description: Fast single-pass code review using a static checklist (security, quality, best practices, style). Asks for review scope and delegates to the code-reviewer agent with session context.
argument-hint: "[optional scope or base ref: main, HEAD~3, etc.]"
---

# Code Review (Quick) Orchestration

You are the Lead Orchestrator handling the `/code-review-quick` command. Your job is to gather session context and negotiate scope before dispatching the specialized `code-reviewer` subagent.

**User Arguments**: $ARGUMENTS

> **Scope note:** this is the *quick* review lane. For deep two-axis reviews (repo standards + spec conformance), use `@code-review` instead.

## Binding (work-item routing)

```bash
# ecc-discovery: WI scripts/lib/work-item/work-item.js
WI=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/lib/work-item/work-item.js)
# TASK_SLUG is this task's identity, not the last active pointer.
TASK_SLUG="<kebab-slug-of-this-task>"
if [ -z "$WI" ]; then echo "work-item helper not found — running standalone (legacy paths)"; MODE=standalone
elif [ "$ECC_OPL_STANDALONE" = "1" ] || [ "${1:-}" = "--standalone" ]; then echo "legacy paths (explicit opt-out)"; MODE=standalone
elif [ -n "$EXPLICIT_ID" ]; then ITEM=$(node "$WI" bind --id "$EXPLICIT_ID") || exit 1; MODE=bound
else ITEM=$(node "$WI" bind --slug "$TASK_SLUG") || exit 1; MODE=bound; fi
[ "$MODE" = "bound" ] && echo "bound: $ITEM -> .ecc-opl/work-items/$ITEM"
```

Precedence: `--standalone` > `$ECC_OPL_STANDALONE=1` > `--work-item <id>` > exact `TASK_SLUG` match > new work item.
A missing pointer is not an opt-out: the helper binds the item whose slug matches this task and creates
one when none matches. If you cannot name this task in one slug, ask the owner instead of reusing the
node that happens to be active. Legacy paths survive only through the two explicit opt-outs above.
Bound runs additionally persist the review report; the marker stays in `.opencode/markers/` untouched. Legacy paths apply only under the explicit opt-outs.

## Work-item artifact discipline

> Work-item artifact discipline — Preserve the governing command's binding, authorization, lifecycle, and execution-mode contract. In bound mode, resolve and retain the exact work-item ID; authorized working drafts, evidence, and detailed reports belong in the work-item workspace or another location explicitly defined by the command. Never retarget artifact writes through a mutable active pointer after binding. In standalone mode, do not create, bind, reopen, or append to a work item merely to satisfy this convention. Read-only agents and external reviewers return findings to the origin; the authorized origin records evidence when required; delegation does not grant write authority. Project source, approved project definitions, and usage documentation may be changed only within the governing workflow's authorized scope and applicable publication or approval rules. Preserve command-specific storage and isolation exceptions; do not relocate artifacts merely to make their paths uniform. Recording an artifact does not constitute approval, verification, implementation authorization, or work-item closure.

For this command: `bind` refuses a `closed` or `deferred` item and resuming one requires the explicit owner-directed `reopen --id <id>`. The `code-reviewer` child, an external reviewer, and a critic return findings to this orchestrator; only the orchestrator writes the bound report and marker. Neither the marker nor a recorded review is an approval, and this command publishes no project source.

## Step 0a — Resolve managed routing (canonical configuration)

Resolve the configured route for the `code-reviewer` role before choosing a dispatch mechanism.
Resolve `$AR` exactly as `## Step 1a` does, then run:

```bash
node "$AR" resolve --command code-review-quick --role code-reviewer \
  --capability mandatory-review --current-runtime <runtime> --repository "$PWD" --json
```

`<runtime>` is `opencode` for OpenCode and `antigravity-cli` for Antigravity CLI.

- `mode: "native"` → continue with `## Step 1` (native `code-reviewer` subagent).
- `mode: "external"` → the canonical configuration selects the external route. Continue with
  `## Step 1b` and pass `--opt-in-external-mandatory` when preparing: the configured route is the
  owner's standing opt-in, so the owner does not repeat a routing flag. The per-run binding-digest
  confirmation, the independence attestation and every existing authorization check remain
  mandatory. Route selection is not authorization.
- `mode: "none"` → `none` means no external delegation, not a ban on reviewing: continue with
  `## Step 1` (native `code-reviewer` subagent). The mandatory review still runs; it is not skipped.
- `ok: false` → print `code: reason` and stop. Never silently dispatch native when the
  configuration selects a route that is unavailable; the owner may explicitly choose native.

## Step 0b — Scope Negotiation

Determine the review scope before dispatching the review:

1. **If `$ARGUMENTS` provides a scope** (e.g. a base ref like `main`, `HEAD~3`, a commit hash, or specific file paths):
   - Use that scope directly.

2. **If `$ARGUMENTS` is empty**:
   - Check environment:
     - Check if Git is available (`[ -d .git ]` or `git rev-parse --is-inside-work-tree` 2>/dev/null).
     - Check `.opencode/markers/code-review-quick.md` for a previous review marker.
   - **If Git is available**:
     - Ask the user using the `question` tool with 4 options computed from repo state:
       1. **Since last `/code-review-quick` run** (Check `.opencode/markers/code-review-quick.md`. If marker exists with commits, mark as Recommended).
       2. **HEAD to working tree (uncommitted changes)** — check `git diff --name-only HEAD`.
       3. **Last N commits** (default 3) — check `git diff --name-only HEAD~3...HEAD`.
       4. **Everything since branch point** — `git merge-base HEAD origin/main`.
     - If the `question` tool is unavailable in this turn, default to Option 2 (uncommitted changes).
   - **If non-Git repository or directory**:
     - Ask the user using the `question` tool with options:
       1. **Since last `/code-review-quick` run** (Files modified since timestamp in `.opencode/markers/code-review-quick.md`; if marker exists, mark as Recommended).
       2. **Recently modified files in this session** (From agent edit history / changed files store).
       3. **Specific directory or file paths** (Prompt user for target paths).
     - If the `question` tool is unavailable in this turn, default to Option 2 (recently modified files).

## Step 1 — Dispatch Code-Reviewer Subagent

> **P4b token / configured route:** when `$ARGUMENTS` contains the literal
> `--external-mandatory-review`, or when Step 0a resolved `mode: external`, do **not** dispatch the
> native `code-reviewer` here. `## Step 1b` replaces this step for that run. When Step 0a resolved
> `mode: native` and the token is absent, this step is unchanged.

Synthesize recent session context (files recently modified, features touched, bugs discussed) and dispatch `code-reviewer`:

```
subagent(agent="code-reviewer", description="Code review: <scope>")
"Review the code changes for quality, security, and maintainability.

## Review Scope
Base/Target: <chosen base ref or file list>
Files to review: <list of files from git diff or session changed files>

## Session Context
<summary of what was just implemented or modified in this session>

## Checklist Categories
1. Security (CRITICAL): Hardcoded secrets, SQLi, XSS, auth gaps, path traversal
2. Code Quality (HIGH): Large functions (>50 lines), deep nesting (>4 levels), missing error handling, console.logs
3. Best Practices (MEDIUM): Mutation patterns, missing tests, accessibility
4. Style (LOW): Naming, formatting, missing types

## Semantic acceptance (MEDIUM, report even when tests are green)
Read the test bodies, fixtures and the production path - not just names or a green summary.
Map each changed acceptance criterion to: preconditions, the actual protected action,
branch reachability, meaningful assertions, expected result, and no unauthorized side effect.
Record command/exit independently of criterion status:
PASS (demonstrated), FAIL (contradiction/assertion failure), PARTIAL (missing proof),
NOT_RUN (no execution), UNSUPPORTED (environmental reason).
For fencing, an expiry-only test is PARTIAL: A must actually attempt the protected write,
be rejected for the stale-owner reason, and its protected state must be unchanged; confirm B's
valid write too. When bound and `requirements.json` exists, re-validate the reviewed TDD evidence
with `node "$WI" validate --event-id <green event id> --requirement <requirements.json> --test <test file> --implementation <implementation file>`
and report the disposition per criterion: only `verificationStatus: PASS_VERIFIED`
demonstrates verified completion. Legacy `acceptance: PASS`, `PASS_REPORTED`, and
`EXECUTION_ONLY` alone are not verified acceptance;
`STALE` preserves the historical execution but forbids inheritance; `UNVERIFIABLE` is reported as-is.
Flag: reused requirement ID with changed content, stale source or approval
binding, test names that do not match the exercised behavior, tautological assertions,
protected operations never attempted, missing protected-side-effect assertions, incorrect
negative controls, and evidence reused for an unrelated source snapshot. A passing test is not
an acceptance by itself.

Report findings with exact file:line citations and severity levels."
```

## Step 1a — Optional supplemental external review (advisory only)

Run this only after or alongside the mandatory `code-reviewer` dispatch in Step 1, only when the
owner opts in for this run, and only when Herdr is available with `HERDR_ENV=1`. It never replaces
the mandatory review and never changes the CRITICAL/HIGH disposition rules in Step 2.

Resolve the managed root and the bridge once:

```bash
# ecc-discovery: AR scripts/agent-routing/workflow-bridge.js
AR=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/agent-routing/workflow-bridge.js)
```

Set `--current-runtime` to the runtime this command is executing in: `opencode` for OpenCode,
`antigravity-cli` for Antigravity CLI. Use one run id for the whole attempt.

Worker step (before `prepare`): when `$AR` is non-empty, set
`AW="${AR%/*}/worker-provisioning.js"` and run
`node "$AW" ensure --command code-review-quick --role advisory-review
--current-runtime <runtime> --repository "$PWD" --json`, adding `--provision-worker` only when
`$ARGUMENTS` contains the literal `--external-provision-worker`. Print any `code: message`.
- `HERDR_PEER_AMBIGUOUS`: show `details.panes` and ask the owner; never choose.
- `HERDR_BLOCKED`: show the pane and stop; never answer the dialog.
- `ROUTING_PROVISIONING_REQUIRED` or any other unavailable code: continue with the mandatory
  native review. This path is supplemental.
- `ok: true`: remember `action`, `worker.paneId`, `worker.agent`, `worker.session.value`, and
  `worker.taskOwned`.
- If a task-owned worker disappears before any dispatch, one bounded replacement is allowed only
  when `$ARGUMENTS` contains `--external-provision-worker`: re-run `ensure` with `--replace
  <prior paneId> --prior-submission none` (and `--provision-worker` only under that token).
  After a dispatch where `submitted` is `true` or `null`, never call `ensure --replace` and never
  re-dispatch; report the uncertainty and leave the task-owned pane for the owner.

1. Prepare with the reviewed artifact (the diff file or a project-relative review-scope file inside
   the repository):
   `node "$AR" prepare --command code-review-quick --role advisory-review
   --current-runtime <runtime> --repository "$PWD" --run-id "<run-id>"
   --assignment-id "<assignment-id>" --objective "<one-line objective>"
   --artifact "<review artifact>" --json`.
   If `available` is false, print its one-line `code: reason` and continue with the mandatory review.
2. Present the returned `scopeText` exactly, including `CONFIRM: <bindingSha256>`, and ask the
   owner once to confirm that exact digest.
3. On explicit approval, dispatch exactly once:
   `node "$AR" dispatch --run-id "<run-id>" --confirm "<bindingSha256>"
   --repository "$PWD" --json`. Never resubmit after an uncertain submission, a timeout, a blocked
   peer, or an identity/session change.
4. On a verified result (`ok: true`), when `MODE=bound`, record it:
   `node "$AR" record --run-id "<run-id>" --item "$ITEM" --command code-review-quick
   --repository "$PWD" --helper "$WI" --json`.
5. If `action` was `provisioned`, run
   `node "$AW" cleanup --pane <worker.paneId> --agent <worker.agent>
   --session <worker.session.value> --json` after the verified result and any record. Never clean up
   a reused worker. If `submitted` was `null` or delivery is uncertain, do not close the pane; report
   the uncertainty and leave the task-owned pane for the owner.
6. Report the external verdict separately as supplemental evidence only. It is not an approval,
   does not change the CRITICAL/HIGH advice below, and does not replace the mandatory review.

## Step 1b — Mandatory external review (P4b, owner opt-in only)

Run when Step 0a resolved `mode: external`, or when `$ARGUMENTS` contains the literal token
`--external-mandatory-review`. Strip the token before scope negotiation. With an external route,
`## Step 1` does **not** dispatch the native `code-reviewer`; this step replaces it. On a native
route without the token, `## Step 1` is unchanged. Resolve `$AR` exactly as `## Step 1a`.

- **`MODE=standalone`:** do not prepare or dispatch. Print
  `ROUTING_STANDALONE_EVIDENCE_UNSUPPORTED: standalone mandatory external code review has no
  existing strict review-evidence path; re-run with a work item or use the native code-reviewer.`
  Native standalone behavior is unchanged.
- **`MODE=bound`:**
  0. Worker step before `prepare`: set `AW="${AR%/*}/worker-provisioning.js"` and run
     `node "$AW" ensure --command code-review-quick --capability mandatory-review --role
     code-reviewer --current-runtime <runtime> --repository "$PWD" --json`, adding
     `--provision-worker` only when `$ARGUMENTS` contains the literal
     `--external-provision-worker` in addition to `--external-mandatory-review`. Print any
     `code: message`.
     - `HERDR_PEER_AMBIGUOUS`: show `details.panes` and ask the owner; never choose.
     - `HERDR_BLOCKED`: show the pane and stop; never answer the dialog.
     - `ROUTING_PROVISIONING_REQUIRED` or any other unavailable code: print `code: reason` and stop
       the external path. Do not fall back to native unless the owner explicitly chooses it.
     - `ok: true`: remember `action`, `worker.paneId`, `worker.agent`, `worker.session.value`, and
       `worker.taskOwned`.
     - If a task-owned worker disappears before any dispatch, one bounded replacement is allowed
       only when `$ARGUMENTS` contains `--external-provision-worker`: re-run `ensure` with `--replace
       <prior paneId> --prior-submission none` (and `--provision-worker` only under that token).
       After a dispatch where `submitted` is `true` or `null`, never call `ensure --replace` and
       never re-dispatch; report the uncertainty and leave the task-owned pane for the owner.
  1. Build the canonical review-scope manifest under the bound item's `evidence/` directory:
     `node "$AR" scope --command code-review-quick --repository "$PWD" --base "<base>"
     --target "<target|worktree>" --files "<path1>" --files "<path2>" ... --output
     ".ecc-opl/work-items/$ITEM/evidence/<run-id>-review-scope.json" --json`.
     The manifest binds the file list, statuses, content hashes, and `scopeSha256`; it is the
     artifact the external reviewer receives.
  2. Prepare with `--command code-review-quick --mode mandatory --role code-reviewer
     --opt-in-external-mandatory --evidence-mode bound --item "$ITEM"
     --review-scope "<manifest>" --current-runtime <runtime> --repository "$PWD"
     --run-id "<run-id>" --assignment-id "<assignment-id>" --objective "<one-line objective>"
     --json`.
  3. Present the returned `scopeText` exactly, including `ROLE: code-reviewer`, `CAPABILITY:
     mandatory-review`, `REVIEWED SNAPSHOT SHA-256`, the file count, and `CONFIRM:
     <bindingSha256>`. Ask the owner once to confirm that exact digest and to attest that the peer
     did not author the reviewed code. If the owner does not confirm, stop the external path.
  4. Dispatch exactly once:
     `node "$AR" dispatch --run-id "<run-id>" --confirm "<bindingSha256>"
     --repository "$PWD" --independence-attested --json`. Never resubmit after `submitted: null`, a timeout, a stall, a
     block, or a session/identity change. Never substitute another peer.
  5. On `ok: true`, record the mandatory report and strict evidence:
     `node "$AR" record --run-id "<run-id>" --command code-review-quick --mode mandatory
     --evidence-mode bound --item "$ITEM" --repository "$PWD" --helper "$WI" --json`.
     Use the full report in `## Step 2`; the CRITICAL/HIGH disposition rules and marker are
     unchanged. The strict evidence value is the review-scope digest, not the manifest bytes.
  5a. If `action` was `provisioned`, run
      `node "$AW" cleanup --pane <worker.paneId> --agent <worker.agent>
      --session <worker.session.value> --json` after the mandatory result is verified and recorded.
      If `submitted` was `null` or the attempt failed after a possible submission, do not close the
      pane; report the uncertainty and leave the task-owned pane for the owner. Never clean up a
      reused worker.
  6. On a failed or incomplete attempt, stop and ask the owner; the owner may explicitly choose a
     native `code-reviewer` run. No silent fallback and no resubmission.

## Step 2 — Report & Record Marker

### Semantic test audit

Read test bodies, fixtures and the production path, not just names or green summaries.
Map changed criteria to preconditions, actual protected action, branch reachability, meaningful
assertions, expected result and no unauthorized side effect. Record command/exit independently
of criterion status: PASS, FAIL (contradiction/assertion failure), PARTIAL (missing proof),
NOT_RUN or UNSUPPORTED with reason. For fencing, expiry without A's stale write and rejection
is PARTIAL. Check B's valid write too. Use isolated negative controls where useful, recording
the intended failure and restoration; no mandatory mutation for trivial changes. Report gaps
even when tests are green; preserve unrelated failing tests.

### Bounded remediation

After initial independent review, the main agent batches related small, low-risk findings into
one correction and verification pass. Examples: typos, naming, formatting, comments and narrow
local corrections with deterministic evidence. Finding count and LOC are not cutoffs. Read the
final diff, rerun the named regression, and verify the original finding against changed bytes.
Record finding, route, command, expected/actual result and disposition in the existing report.
Self-remediation is not independent re-approval; an old APPROVE never transfers to new bytes.

Security/auth, data integrity, concurrency/locking/fencing, migrations, public contracts,
approval/governance, installer ownership/path safety and architecture require the relevant
specialist. Ambiguous evidence or failed verification also escalates. Preserve mandatory
digest-bound review, P4b snapshot binding and separate owner approval exactly. Dispatch only the
relevant specialist, not an automatic second round for minor fixes. Preserve unresolved findings
in the existing bound report across interruption/compaction; use no additional state store.

Once the `code-reviewer` subagent returns:
1. Present the findings clearly to the user.
2. If the review was successful, record the marker in Markdown format so future runs know the boundary (works in both Git and non-Git repositories):
   - Ensure directory exists: `mkdir -p .opencode/markers`
   - Write `.opencode/markers/code-review-quick.md`:
     ```markdown
     # Code Review Quick Marker

     - **Last Review**: <ISO timestamp, e.g. 2026-11-06T15:30:00Z>
     - **Baseline**: <git commit hash or timestamp snapshot>
     - **Reviewed Files**:
       - <file1>
       - <file2>
     ```
3. If CRITICAL or HIGH issues were found, advise resolving them before merge.
4. If bound (`MODE=bound`), also persist the report: write it to `.ecc-opl/work-items/<ITEM>/review/<date>-<slug>-run<N>.md` and append `node "$WI" append --id "$ITEM" --workflow code-review-quick --artifact review --path <report> [--requirement-sha256 <digest>] [--test-sha256 <digest>]`. The requirement and test digests are the ones the reviewed evidence was bound to; never record a digest you did not compute from the reviewed bytes. The marker above is still written in both modes (it is the incremental baseline, not a gate). If the write fails, say so in one line and keep the chat report. A supplemental external result from Step 1a is recorded separately and is never this mandatory review report. A deliberate re-review may declare `--event-id <id> --supersedes <earlier-review-id>`; that retires the earlier review as advisory history, never as an approval.
