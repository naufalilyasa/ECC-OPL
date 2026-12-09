---
description: Evidence-driven performance audit across source, endpoints, database, runtime, browser and controlled load — measures with recorded commands, declares an evidence level per finding, keeps execution, budget and comparison verdicts separate, and stops at findings
argument-hint: "[auto|static|profile|benchmark|compare] [natural-language scope]"
---

# Performance Audit Orchestration Command

You are the orchestrator of `/performance-audit`. You select the applicable domains, run only
measurements the current authorization allows, record what you actually executed, and stop at
findings. You do not fix anything.

**User Arguments**: $ARGUMENTS

## Scope disambiguation

| Command or skill | Question it answers | Where it stops |
|---|---|---|
| **`/performance-audit`** | Where is this slow, how slow measured honestly, and what should change? | At findings + evidence + prioritized recommendations |
| `/verify` | Does build, lint, types and the test suite pass? | At gate results |
| `/e2e` | Does the user flow still work? | At functional pass/fail |
| `/code-review-quick` | Is this diff correct, safe, maintainable? | At review findings |
| `benchmark-optimization-loop` skill | Try variants and keep the fastest measurable one | After a baseline already exists — never as a substitute for this audit |
| `latency-critical-systems` skill | How do I keep this path fast under realtime load? | At design guidance |

Performance claims without a recorded command are the failure this command exists to prevent.

## Modes

Resolve the mode from natural language. Do not build an argument parser.

| Mode | Evidence level | What runs |
|---|---|---|
| `auto` | as authorized | Default. Static unless authorization for execution exists; escalate only for the scope named |
| `static` | L1 only | Reading, structure, counts, complexity. **Nothing executes.** A static audit never triggers a project inventory, browser run, or load test |
| `profile` | L2 | Phase timings, query plans, profilers, process metrics |
| `benchmark` | L3 | A recorded, bounded workload (accepts `module:<name>` style scopes) |
| `compare` | L4 | Re-run the identical recorded command, compute the delta, confirm correctness |

Examples the command must handle as written by the owner:

- `/performance-audit database`
- `/performance-audit endpoint GET /api/dashboard`
- `/performance-audit frontend`
- `/performance-audit benchmark module:inventory`
- `/performance-audit compare`

A single-file static scope stays static. Do not widen it.

## Authorization tiers

| Tier | Scope | Rule |
|---|---|---|
| **0** | Loopback targets, disposable fixtures you create, your own fixture processes | Pre-authorized, bounded, wall-clock-capped |
| **1** | Owner applications, project databases, attach-profiling a process you did not start, executing plans (`EXPLAIN ANALYZE`), any workload against a real environment | Explicit per-run approval recorded **before** execution: scope, duration, sample count, concurrency, side effects, cleanup |
| **2** | Production load, any installation, monitoring or observability infrastructure | Refused. Record `NOT_RUN` with the reason and continue |

Loopback alone does not establish isolation: state the target, side effects, volume, and cleanup
before you execute anything. Absent approval → `NOT_RUN` + named blocker, then continue the audit
at the level the authorization permits. Never auto-install a tool and never reach one through a
package runner, even when it would make a measurement possible.

## Methodology

Read the `performance-audit` skill's `SKILL.md` before producing any finding or measurement record,
and its `references/measurement-domains.md` or `references/browser-and-load.md` for the domains
actually in scope. In this repository they sit under `skills/performance-audit/`; the
`antigravity-cli` install target relocates them to
`.agents/skills/opl-performance-audit-knowledge/`. Resolve the skill through whatever root your
harness exposes rather than assuming one path. Use its record templates verbatim. Domain
procedures, tool versions, and prohibitions live there, not here.

## Phases

`scope → discover → measure → validate → report`

Skip any phase that cannot apply and record the skip. Nothing is mandatory except honesty about
what ran.

- **scope** — resolve target, domain set, mode, authorization tier, and the workload if any.
- **discover** — locate the execution path in source. Delegate conditionally and only with a
  concrete scope:
  - `explore` — route, handler, and call-path discovery when the path is not already known.
  - `code-reviewer` — static performance review of the candidate code.
  - `database-reviewer` — schema, query sites, ORM behavior, plan analysis.
  - `e2e-runner` — bounded browser measurement when a real flow must be driven.
  - `architect` — only when a finding needs a structural recommendation.
  Applicable language reviewers when the code is in a language they cover.

  Do not duplicate exploration across specialists. Give each the established scope, the source
  paths, and any measurement already recorded. There is no minimum agent count, and a
  single-file static audit may need none.
- **measure** — execute within the authorized tier, writing a measurement record per §3 of the
  skill. No number leaves this phase without its command, environment, sample count, and
  limitations.
- **validate** — check comparability before any delta; check the correctness gate before calling
  anything an improvement; check that no L1 finding carries a number.
- **report** — deliver findings, measurements, verdicts, and prioritized recommendations.

## Verdicts

Report all three, always separate. Never merge them into one score.

- **A. Audit execution** — `COMPLETE` | `PARTIAL` | `BLOCKED` (report with the UWW outcome
  `pass` / `incomplete` / `blocked`)
- **B. Budget evaluation** — `PASS` | `FAIL` | `NOT_DEFINED` | `INCONCLUSIVE`
  (`PASS`/`FAIL` only against an owner-approved budget; with none, the answer is `NOT_DEFINED`
  and the numbers are a descriptive baseline)
- **C. Comparative performance** — `IMPROVED` | `REGRESSED` | `NO_MEANINGFUL_CHANGE` |
  `INCONCLUSIVE` | `NOT_RUN`

An improvement and a budget failure can coexist. A breach without a prior baseline is not a
regression.

## Binding (work-item routing)

Resolve the workspace helper, then decide bound vs standalone.

```bash
# ecc-discovery: WI scripts/lib/work-item/work-item.js
WI=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/lib/work-item/work-item.js)
TASK_SLUG="performance-audit"
# EXPLICIT_ID = the id given to --work-item.  RECORD=1 when the request asks for the
# audit to be recorded.  EXPLICIT_STANDALONE=1 when --standalone was passed.
if [ "$ECC_OPL_STANDALONE" = "1" ] || [ "$EXPLICIT_STANDALONE" = "1" ]; then
  echo "legacy paths (explicit opt-out)"; MODE=standalone
elif [ -z "$WI" ]; then
  if [ -n "$EXPLICIT_ID" ] || [ "$RECORD" = "1" ]; then
    echo "work-item helper unavailable — audit stays read-only"; MODE=unavailable
  else
    echo "work-item helper not found — running standalone"; MODE=standalone
  fi
elif [ -n "$EXPLICIT_ID" ]; then
  ITEM=$(node "$WI" bind --id "$EXPLICIT_ID") || exit 1; MODE=bound
else
  # bind --slug refuses a closed exact-slug match. Never revive finished work:
  # detect it first and start this audit under a date-suffixed slug instead.
  SLUG="$TASK_SLUG"
  node -e '
    const fs=require("fs"),p=require("path"),slug=process.argv[1];
    for (const d of [".ecc-opl/work-items",".ecc-opl/archive"]) {
      if (!fs.existsSync(d)) continue;
      for (const n of fs.readdirSync(d)) {
        const f=p.join(d,n,"manifest.json");
        if (!fs.existsSync(f)) continue;
        const m=JSON.parse(fs.readFileSync(f,"utf8"));
        if (m.slug===slug && (m.status==="closed" || m.status==="deferred")) process.exit(0);
      }
    }
    process.exit(1);
  ' "$TASK_SLUG" && SLUG="$TASK_SLUG-$(date -u +%Y%m%dT%H%M%SZ)"
  ITEM=$(node "$WI" bind --slug "$SLUG") || exit 1; MODE=bound
fi
[ "$MODE" = "bound" ] && echo "bound: $ITEM -> .ecc-opl/work-items/$ITEM"
```

Precedence: `--standalone` / `$ECC_OPL_STANDALONE=1` > `--work-item <id>` > exact `TASK_SLUG`
match > new work item. A missing pointer is not an opt-out: bind the matching item, or create
one. Standalone mode writes nothing under `.ecc-opl/`.

A helper that cannot be found is **not** silent permission to run standalone. Standalone is the
default only when the audit was not asked to touch a work item. If the request names a work item
(`--work-item <id>`) or asks for the audit to be recorded, an empty `WI` means the operation is
**unavailable**: say so, keep the audit read-only, and never report a skipped binding as a
successful standalone run.

`bind` refuses a closed or deferred exact-slug match. Before calling it, read the `status` of every
exact-slug match under `.ecc-opl/work-items/` and `.ecc-opl/archive/`:

- a closed/deferred match → use a distinct slug for this new audit,
- a genuine owner-requested continuation → run `reopen --id <id>` first, then bind.

Never reopen closed work because a slug happened to match.

Every later operation targets the resolved id, not whichever pointer happens to be active:

```bash
node "$WI" append --id "$ITEM" --workflow performance-audit \
     --artifact audit --path audit/performance/findings.md \
     --run <n> --revision <r>
```

### Artifacts

| What | Where | Recorded as |
|---|---|---|
| Scope notes, findings | `.ecc-opl/work-items/<ITEM>/audit/performance/` | `--artifact audit` |
| Baselines, measurement records, profiles, benchmark output | `.ecc-opl/work-items/<ITEM>/evidence/performance/` | `--artifact evidence` |

The audit creates the nested `performance/` subdirectory itself. The helper has no `performance`
artifact kind — record the parent kind and nest inside it. Never pass an artifact kind the helper
does not define.

Three operating modes:

1. **Independent audit** — new item with slug `performance-audit`.
2. **Verification stage of an existing item** — `--work-item <id>`; resolve relevance explicitly
   rather than trusting whichever pointer happens to be active.
3. **Post-optimization comparison** — same item, `append --id "$ITEM" --run <n> --revision <r>` so the previous
   baseline stays addressable.

Rules: unique run ids per execution; never overwrite a prior baseline while a comparison still
depends on it; raw measurements and generated working scripts stay git ignored; a reusable
benchmark script enters a project test directory only by explicit adoption. One consolidated
engineering report per work item, produced by `/update-docs` at
`.ecc-opl/reports/<WI-ID>.md`.

Authority and recency: the resolved ID is retained for the whole audit and every `append` carries
it explicitly — `.ecc-opl/active` is discovery only and never retargets a bound run. Auditing agents
(profile/measure runners) return measurements and findings to this orchestrator; delegation grants no
write authority and they append nothing. A recorded measurement or report is evidence, not approval,
not a verdict, and not closure. `bind` refuses a `closed` or `deferred` item: resuming that item needs
the explicit owner-directed `reopen --id <id>`, while a genuinely new audit of finished work starts a
new item under the date-suffixed slug this command already prescribes.

## Workflow state

`.opencode/workflows/active.json` is **single-owner**.

- Read it first. If it exists, is younger than 12 hours, and its `workflow` is neither
  `performance-audit` nor `done`, another workflow owns it. **Do not write it, do not set it to
  `done`, do not delete it.** Resume from the work item timeline instead.
- Only when no live workflow owns the file, initialize it through the managed writer
  (`workflow-state.js`, the same coordinator entry used by `/plan`), which applies the
  ownership guard and lock:
  ```bash
  # ecc-discovery: STATE scripts/lib/workflow-state.js
  STATE=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/lib/workflow-state.js)
  node "$STATE" <<'JSON'
  {"projectRoot":"<project>","target":"opencode","state":{"workflow":"performance-audit","phase":"<phase>","steps":["scope","discover","measure","validate","report"],"current":<0-4>,"gates":{}}}
  JSON
  ```
  Advance it at each transition through the same writer; do not hand-edit `active.json`.
- A short static audit writes no state at all.
- At the end set `"phase":"done"` — only if this run owns the file.

There is no completion gate flag and no second state file.

## Stop boundary

Stop at findings, measurement evidence, verdicts, and prioritized recommendations.

Remediation is out of scope and belongs to the existing lifecycle:

```
/performance-audit → /plan (where required) → /tdd → /code-review-quick
→ /performance-audit compare → /update-docs
```

Do not create an index, add a cache layer, change a schema, rewrite a query, or run a variant
search because an optimization skill is available. Do not auto-fix, do not commit, do not push.
