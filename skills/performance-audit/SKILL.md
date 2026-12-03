---
name: performance-audit
description: Evidence-driven, stack-independent performance audit — declare an evidence level L1–L4 for every finding, record every measurement with its command and environment, keep execution, budget and comparative verdicts separate, and stop at findings without remediating. Use when running or reviewing a performance audit of source code, an API endpoint, a database query, runtime resource use, a browser page, or a controlled load test.
license: MIT
metadata:
  origin: ECC
tools: Read, Write, Edit, Bash, Grep, Glob
---

# Performance Audit Methodology

Load this skill when a `/performance-audit` run starts, or when reviewing performance
findings and measurements. It is the authority for what a number may claim. The other
measuring skills (`benchmark-optimization-loop`, `latency-critical-systems`) own
optimization loops; this skill owns evidence.

Procedures per domain live in `references/measurement-domains.md` (HTTP, database,
runtime profiling) and `references/browser-and-load.md` (browser lab, `perf.mjs`, k6).
Read the one matching the domain in scope; do not read both for a single-domain audit.

## 1. Evidence levels

An audit is only as strong as its weakest number. Every finding and every measurement
declares exactly one level.

| Level | Meaning | May claim | May NEVER produce |
|---|---|---|---|
| **L1** | Source-backed static observation | Structural counts, measured file sizes, defensible complexity analysis, quoted code paths | Any latency, throughput, memory figure, or percentage improvement. An `ms` or `%` on an L1 finding is fabrication. |
| **L2** | Observed runtime behavior | Measured request status/timing/size, query counts, profiler artifacts, process metrics — each with the command that produced it | A verdict about a workload the tool did not exercise |
| **L3** | Controlled benchmark | Workload, dataset, environment, tool version, source identity, cache state, warm-up, duration, sample count, concurrency all recorded | A before/after comparison (that is L4) |
| **L4** | Comparative verification | A delta between two comparable L3 measurements of the same command under comparable conditions, with spread and retained correctness | A delta from one measurement per side, or across different machines, build modes, datasets, or cache states |

Tool availability never establishes executed evidence. An installed binary that was not
run is `NOT_RUN`, and a plan is not a measurement.

## 2. Finding record

One record per finding. Omit nothing; write `unknown` rather than guessing.

```
finding_id:            PA-<n>
domain:                source | endpoint | database | runtime | browser | load | integration
execution_path:        route / function / query / render path the finding lives on
source_location:       path:line  (file:line, no absolute paths)
observed_behavior:     what is actually there, in plain terms
root_cause:            <stated cause>   OR   hypothesis: <explicitly labeled guess>
evidence_level:        L1 | L2 | L3 | L4
confidence:            high | medium | low      (separate from severity, always)
severity:              informational | low | medium | high | critical
workload_relevance:    which workload / dataset / traffic shape exposes this
evidence_refs:         paths into <work-item>/evidence/performance/ or the recorded command
remediation:           the targeted change, not a rewrite proposal
trade_offs:            what the change costs elsewhere (memory, complexity, read/write balance)
verification_strategy: the exact re-measurement that would confirm or refute the fix
remediation_status:    open | planned | fixed | verified | wont_fix
```

`severity` reuses the security-audit vocabulary. `confidence` is independent: a
critical-severity finding can carry low confidence, and that combination must be visible.

## 3. Measurement record

```
tool:              name + observed version
command_or_script_ref: the redacted command or script path (never a secret or token)
source_identity:   commit + dirty-tree state (e.g. 393ad93d + 47 modified entries)
environment:       host/container, OS, CPU class, memory; build mode (dev | release | minified)
dataset:           size, shape, cardinality, and how it was generated
workload_config:   request mix, concurrency, duration, ramp/stages, arrival rate
cache_warmup_state: cold | warm | N warm-up iterations | cache disabled
sample_count:      number of requests or iterations
duration:          wall-clock window measured
metric:            { name, unit, aggregation: min|mean|p50|p90|p95|p99|max|count|rate }
result:            the actual value(s)
error_and_correctness_results: status codes, failed count, correctness gate outcome
limitations:       harness-vs-application, loopback, shared-host generator, small n, etc.
```

An absent metric stays absent. A fabricated `0` is worse than a blank field: it reads
as a measurement. "100 requests supports p99" is false — a defensible p99 needs a
sample count that puts the tail inside the sample.

## 4. Three verdict dimensions

Report all three separately. Never collapse them into one score.

**A. Audit execution** — `COMPLETE` | `PARTIAL` | `BLOCKED`
Maps to the UWW outcome enum: `COMPLETE` → `pass`, `PARTIAL` → `incomplete`,
`BLOCKED` → `blocked`. Show both words in the report.

**B. Budget evaluation** — `PASS` | `FAIL` | `NOT_DEFINED` | `INCONCLUSIVE`
`PASS`/`FAIL` require an owner-approved budget for that metric. With no approved budget
the answer is `NOT_DEFINED` and the number is a descriptive baseline.

**C. Comparative performance** — `IMPROVED` | `REGRESSED` | `NO_MEANINGFUL_CHANGE` | `INCONCLUSIVE` | `NOT_RUN`

A measured improvement does not imply the budget was met. A budget breach does not
establish a regression against a previous baseline. An audit with no budget at all can
still be complete and useful.

## 5. Budgets and thresholds

- Use an approved project requirement, an existing SLO, or an explicit owner-approved
  target. There are no universal API latency thresholds; do not invent one.
- With no budget: emit a descriptive baseline and say so. `NOT_DEFINED`, not `FAIL`.
- Percentile claims need samples that support the percentile. State `n` next to `p99`.
- A delta must exceed the recorded run-to-run spread before it is called a change. Three
  runs is a screening convention, not proof of statistical significance.
- State the aggregation. A mean of skewed latency hides the problem the audit was run to find.

## 6. Comparison requirements

`compare` re-runs the **identical recorded command** — same tool, flags, dataset,
environment, and build mode — then computes the delta from the two measurement records.

- Record the intended source change and both source identities.
- Keep dataset characteristics, concurrency, cache state, and warm-up equivalent.
- Repeat and report variability (spread across runs), not a single pair.
- Retain the functional correctness gate: a faster result that breaks behavior is a regression.
- Account for the trade-offs the change made (memory, throughput, error rate, write cost).
- `INCONCLUSIVE` is the correct verdict when comparability or confidence is insufficient.
- An identical shell command alone does not establish equivalent conditions.

## 7. Forbidden claims

- Any `ms`, `%`, `ops/s`, or memory figure attached to an L1 finding.
- `ESTIMATED — NOT MEASURED` inside a numeric field; estimation is text, not a value.
- A zero for a metric that was not collected.
- An invented Lighthouse score, or any score from a tool that is not installed.
- TTFB, connect time, or TLS time presented as application processing time.
- A third-party tool's budgets (including `perf.mjs`) adopted as the owner's budget.
- A p99 claim from a sample count that cannot support it.
- Any number whose producing command is not recorded.
- Lab measurements described as field telemetry or real-user data.

## 8. Tool availability rules

Use installed binaries only. Record `NOT_INSTALLED` / `NOT_AVAILABLE` / `NOT_RUN` with a
named blocker and continue — degradation is a recorded outcome, not a failure. Never
auto-install a tool and never reach one through a package runner.

Probe the host you are auditing before asserting absence: `command -v <tool>` on `PATH`,
then any owner-named path. A tool that a reference host lacked may be present here, and the
reverse holds too — never carry one machine's tool state into another host's report. Beware
keg-only or off-`PATH` installs: a failed `command -v` alone is not proof of
`NOT_INSTALLED`; check the documented alternative location before recording the blocker.

- **k6** is the preferred optional load tool. Absent on the active host → `NOT_RUN` with
  blocker `k6_not_installed`; fall back to a tool that can actually represent the workload.
  Never auto-install it and never reach it through `npx`.
- **Query plans**: `EXPLAIN` / `EXPLAIN QUERY PLAN` yields an *estimated* plan from current
  statistics and is safe. `EXPLAIN ANALYZE` *executes* the statement — real rows and timing,
  plus real side effects on writes — and requires explicit approval before it runs.
- **Database clients** other than `sqlite3`: when no client for the target engine is present,
  record blocker `DB_CLIENT_NOT_INSTALLED` and continue at L1. SQLite evidence never
  establishes PostgreSQL runtime behavior.
- **PHP / Laravel**: source-level only unless a PHP profiler is actually present (Zend OPcache
  is a cache, not a profiler). State opcache state for any cold/warm comparison.
- **Attach profiling** of a process you did not start requires explicit owner approval
  before execution; self-started fixture processes do not.
- An external tool found only under the owner's home directory is a candidate, not a
  dependency: inspect it, exercise it on an isolated fixture, record it as external.

## 9. Record discipline

- Raw measurements and generated working scripts are working artifacts. They stay in the
  ignored evidence area unless explicitly adopted into a project test directory.
- Never overwrite a prior baseline while a comparison still depends on it.
- Every run gets a unique run id; every artifact names the run and revision it belongs to.
- Never connect to production, add an index, run a migration, enable an extension, or
  change configuration as part of an audit.

## 10. Stop boundary

The audit ends at findings, measurement evidence, and prioritized recommendations.
Remediation belongs to `/plan` → `/tdd` → `/code-review-quick` → `/performance-audit compare`
→ `/update-docs`. An audit that starts editing code has exceeded its mandate.
