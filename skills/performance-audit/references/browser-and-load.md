# Browser Lab and Controlled Load

The two domains where invented numbers are most tempting. Both are lab measurements, never
field telemetry.

## 1. Browser lab with Playwright and CDP

Available on the reference host: Playwright 1.56.1 (repo devDependency, with a downloaded
Chromium) and Chrome 158.0.8127.88 as an installed application bundle (no CLI entry).

- Drive it from a small disposable script using the repo's `playwright` install, or raw
  CDP over WebSocket. `channel: "chrome"` targets the installed Chrome; the downloaded
  Chromium is the fallback.
- Measurable: FCP, LCP, CLS, long tasks, total blocking time, navigation timing, transfer
  and JS/CSS/image bytes, request count, and interaction responsiveness under a scripted
  action.
- Serve the page from a local static server; state the build mode (dev server vs built
  bundle) — a dev build and a production build are not comparable.
- Record `n` runs and report the spread. One run is an anecdote; a first-run JIT/compile
  effect is a real source of error.
- **Lab ≠ field.** These are not real-user metrics (no RUM, no CrUX). Do not present them
  as field telemetry.
- **No invented Lighthouse score.** Lighthouse is `NOT_INSTALLED` on the reference host; there is
  no score to report until it is present on the audited host and actually run.

## 2. `perf.mjs` — optional external candidate

Path on the reference host: `~/.agents/skills/design-taste-frontend/scripts/perf.mjs`
(about 435 lines, zero npm dependencies, Node 22+; owner-installed, not part of this repo).

It drives headless Chrome over CDP, serves the page from its own static server, and
measures FCP/LCP/CLS, long tasks, blocking time, bytes, requests, and WebGL contexts. It
supports `--runs` with a printed median/spread and a host-load guard, and writes `--json`.

Rules:

1. **Inspect before use.** Read its source before claiming compatibility with anything.
2. **Exercise on an isolated fixture** before trusting a number it produces.
3. **Never vendored** into this repo, and never a dependency of any mode.
4. **Never required.** Its absence is `NOT_RUN` with blocker `external_tool_unavailable`,
   not a failure.
5. **Its budgets are not the owner's.** The PASS/WARN/FAIL thresholds in
   `references/perf.md` are the taste skill's own page budgets. They may be reported as
   the tool's opinion, never adopted as an approved project requirement.
6. Record it in a measurement record as an external tool with its path and observed behavior.

## 3. k6 — gated, optional, preferred for load

Status on the reference host: `NOT_INSTALLED`. The audit must not install it and must not
reach it through `npx` (that is a network install in disguise).

Only after the owner separately authorizes installation, run the workflow in this order:

1. **Verify the executable** — `k6 version`; record the version in the measurement record.
2. **Inspectable scripts** — the script is ordinary, readable JS in the repository or the
   evidence area. No obfuscated, minified, or remotely fetched script is executed.
3. **Bounded smoke run** — minimal virtual users, short duration; confirm it connects and
   the metrics arrive.
4. **Representative workload** — the workload the audit actually claims to assess, with
   `sample_count`, `duration`, and concurrency recorded.
5. **Thresholds defined before the run** — and only from an owner-approved budget. A
   threshold invented after seeing the result is not a budget.
6. **Cleanup and isolation** — fixture data removed, generated scripts either discarded or
   explicitly adopted (D7). No residue in the target environment.

Staged (`ramping-vus`, `ramping-arrival-rate`), multi-step, and multi-scenario workloads
are expressible in k6. Stress, spike, soak, and breakpoint scenarios are conditional and
must be scoped and approved explicitly — they are not part of a default audit.

If k6 is absent, record `NOT_RUN` with blocker `k6_not_installed` and fall back to a tool
that can represent the actual workload (`ab` for a single-endpoint constant-rate run).
Never present the fallback as equivalent to the k6 scenario that was not run.
