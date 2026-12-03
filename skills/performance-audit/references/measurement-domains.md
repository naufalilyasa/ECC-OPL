# Measurement Domains — HTTP, Database, Runtime Profiling

Procedures for the domains that do not involve a browser. Read the section matching the
audit scope only. Tool versions below are the ones observed on the reference host; record
the version you actually invoke.

## 1. HTTP endpoint

### Phase timing with cURL (`curl` 8.7.1)

```bash
curl -s -o /dev/null -w 'status=%{http_code} size=%{size_download} dns=%{time_namelookup} connect=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}\n' <url>
```

- `time_namelookup`, `time_connect`, `time_appconnect` are **infrastructure**, not
  application processing. Never report them, or TTFB, as application time.
- TTFB (`time_starttransfer`) includes DNS, connect, TLS, request upload, server queue,
  server processing, and first byte. Attributing it to application code requires source
  or profiler evidence.
- Record status and payload size with every timing. A fast 500 is not a good result.
- Repeat: a single request is an anecdote. Report `n` and the aggregation.

### Controlled simple workload with ApacheBench (`ab` 2.3)

```bash
ab -n 200 -c 5 -k http://127.0.0.1:PORT/path
```

- Report p50/p90/p95/p99, failed requests, non-2xx count, and requests/second.
- Generator and target sharing a host means the numbers are **comparative signal only**,
  never a capacity claim.
- `ab` cannot express multi-step sequences, staged ramps, or arrival-rate models. Do not
  present an `ab` run as a substitute for such a scenario when k6 was unavailable —
  record `load_scenario_not_represented`.
- A small disposable Node script is permitted for a request *sequence* (Tier 0, D7 rules
  apply: working artifact, gitignored, adopted only by explicit decision).

## 2. Database

### Engine matrix on the reference host

| Engine | Client | Status |
|---|---|---|
| SQLite | `sqlite3` 3.50.6 | `INSTALLED` — the only executable DB fixture |
| PostgreSQL | `psql` | `NOT_INSTALLED` |
| MySQL / MariaDB | `mysql` | `NOT_INSTALLED` |
| MongoDB | `mongosh` | `NOT_INSTALLED` |
| Redis | `redis-cli` | `NOT_INSTALLED` |
| ClickHouse | `clickhouse-client` | `NOT_INSTALLED` |

A missing client yields blocker `DB_CLIENT_NOT_INSTALLED`; the audit continues with
source-level (L1) analysis of schema, migrations, query sites, and ORM behavior. Never
claim runtime evidence for an engine you could not connect to.

### Plan classification — the distinction that matters

| Statement | What it proves | Authorization |
|---|---|---|
| `EXPLAIN <query>`, `EXPLAIN QUERY PLAN <query>` | An **estimated** plan chosen by the planner from current statistics | Safe; Tier 0 |
| `EXPLAIN ANALYZE <query>` | An **executing** analysis: real rows, real timing — and real side effects | Tier 1 approval required |

`EXPLAIN ANALYZE` runs the statement. On a write it mutates data; on a large scan it can
be slow and take locks. Compare estimated row counts against actual row counts to surface
stale statistics — that difference is a finding, not a number to publish as latency.

Never, as part of an audit: connect to production, create or drop an index, run a
migration, enable an extension, or change engine configuration.

### What to look for

N+1 query patterns, unbounded result sets, missing or unused index candidates, expensive
joins, over-fetching, per-request connection churn, and query sites hidden behind ORM
lazy loading. A full table scan on a 40-row table is not a bottleneck — state the table
size before calling it one.

## 3. Runtime profiling

| Runtime | Command | Artifact |
|---|---|---|
| Node | `node --cpu-prof --cpu-prof-dir=<dir> app.js` | `.cpuprofile` JSON (not a flamegraph) |
| Node (heap) | `node --heap-prof` | `.heapprofile` JSON |
| Python | `python3 -m cProfile -o out.prof script.py` | `out.prof` (read with `pstats`) |
| Go | `go tool pprof <binary> <profile>` | needs `-cpuprofile` build output or a live `/debug/pprof` endpoint |
| macOS | `/usr/bin/sample <pid> <secs>` | text call tree |
| Process | `ps -o rss,pcpu,etime -p <pid>` | instantaneous resource snapshot |
| Memory | `/usr/bin/time -l <cmd>`, `vm_stat` | max RSS, system memory pressure |
| FDs | `lsof -p <pid>` | descriptor/connection growth (pool exhaustion signal) |
| Container | `docker stats --no-stream` | per-container CPU/memory |

- `node --cpu-prof` emits raw profile JSON. Naming a hotspot from it is analysis, not a
  new tool; a flamegraph viewer is not required and must not be built.
- `python3 -m cProfile` needs an importable entry point — profile the fixture, not the shell.
- `sample` attaches to a running process: self-started fixtures are Tier 0; attaching to
  anything else is Tier 1.
- Process and system metrics describe the host too. Say whether the number is the
  application's or the machine's.
- PHP and Laravel: source-level only. Zend OPcache is an opcode cache, not a profiler.
  When comparing cold versus warm, state opcache state explicitly.
