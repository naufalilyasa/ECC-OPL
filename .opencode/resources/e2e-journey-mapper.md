---
description: Internal journey-detection resource for `/e2e map` — inventory routes, group them into actor journeys, and reconcile them against the project's TESTS.md registry. Consumed by the orchestrator; not a public command.
---

# E2E Journey Detection Resource

You inventory routes, group them into user journeys, and reconcile them against the project's
`TESTS.md` registry, producing a **proposal only** — registry writes happen exclusively through the
orchestrator's approval flow (DEC-06). You do NOT write Playwright tests — `/e2e run` does that.

**Scope argument**: a path or route scope, e.g. `app/`, `src/pages`, or a single route.

## Skills and agents to load

| Need | Load |
|---|---|
| Registry format and TEST-ID ownership | `skill(id: "test-collaboration")` — if unavailable, use the row formats embedded below |
| Flow, selector, and artifact conventions | `skill(id: "e2e-testing")` |
| Large repo or unknown layout | `subagent(agent="explore")` for route discovery |
| A flow whose state is hard to trace | `skill(id: "click-path-audit")` — optional, step 4 only |

Do not dispatch `e2e-runner`. It belongs to `/e2e run`.

## Step 0 — Scope

Project root = current working directory. If the scope argument names a path or route, restrict to
it. If the repo has no router file and no route directory, stop and report — never invent routes.

## Step 1 — Discover routes by stack

Read files only; no browser, no crawl. Run every detector that applies and report which matched, with
a count.

| Stack | Source |
|---|---|
| Next.js App Router | `{app,src/app}/**/page.{ts,tsx,js,jsx}`; skip `route.ts` (API) unless asked |
| Next.js Pages | `{pages,src/pages}/**/*.{ts,tsx,js,jsx}`; skip `_app`, `_document`, `api/` |
| Astro | `src/pages/**/*.{astro,md,mdx}` |
| SvelteKit | `src/routes/**/+page.svelte` |
| Nuxt | `{pages,src/pages,app/pages}/**/*.vue` |
| Vue Router | `createRouter({ routes: [...] })`, `<Route path>` |
| React Router | `createBrowserRouter`, `<Route path>`, `path:` |
| Laravel | `routes/web.php`, `routes/api.php` |
| Yii2 | `config/web.php` `urlManager` rules + controller action names |
| Express / Fastify / Hono | grep `\.(get|post|put|patch|delete)\(['"]/` |

If no detector matches, report the directories you scanned and ask for the router entry point.
Flutter-native journey mapping is deferred; report it as such rather than guessing mobile surfaces.

## Step 2 — Classify each route

For every route record: path, source file, static or dynamic (`[id]`, `:id`, `{id}`, `[...slug]`),
public or authenticated (layout, guard, or middleware signal), has mutation (POST/PUT/PATCH/DELETE
handler or form action), and locale variants.

Collapse i18n mirrors (`en/`, `id/`, `[locale]/`) into ONE journey with a locale parameter. Never
list the same page twice per locale.

## Step 3 — Group routes into journeys

A journey is an actor + state transition, not a URL: `list → detail → edit`, `login → dashboard`,
`cart → checkout → confirmation`. One URL may contain multiple materially different actor or behavior
boundaries; multiple URLs may form one journey. Name each journey in the project's own words and
label the actor explicitly — an unlabelled actor is `UNKNOWN_ACTOR`. Mark journeys that touch money,
auth, or destructive actions as `critical path`. Dynamic or unobservable surfaces are reported
`PARTIAL`, never as covered behavior.

## Step 4 — Reconcile with TESTS.md

Read `TESTS.md` at the repo root (or the path from `.governance/docs-map.json`). If `TESTS.md` does
not exist, treat every discovered journey as `unmapped` and include creating `TESTS.md` in the
proposal. Build three lists:

- `mapped` — journey already has a TEST-ID (registration is not coverage: check the row's `State`)
- `unmapped` — journey exists, no TEST-ID
- `stale assessment` — a TEST-ID references a route or spec that no longer exists (an assessment
  recorded in `Assessment`, never a registry `State`)

For a journey whose state is hard to follow, load `click-path-audit` to trace it before proposing rows.

## Step 5 — Propose registry rows

Section 2 of `TESTS.md` — one row per module or workflow:

| Module or workflow | Level | Purpose | Execution group | External dependencies | Test location | Assessment |
|---|---|---|---|---|---|---|
| `<journey name>` | E2E | critical path | specialized E2E | `<auth / payment sandbox / none>` | `tests/e2e/<slug>/` | missing |

Section 4 of `TESTS.md` — one block per required test point. ID format `TEST-E2E-NNN`: continue from
the highest existing `TEST-E2E-NNN` in the registry, or start at `001` when none exist.

```markdown
### TEST-E2E-001 — <journey name>

- State: missing
- Purpose: critical path
- Source: route map, <path:line>
- Representative input: <starting route + the one action that matters>
- Observable expectation: <what the user sees when it works>
- Level: E2E
- Execution group: specialized E2E
- Boundary: browser against the running app; no mocked backend
- Test file: TODO
- Test node: TODO
- Command:
- Evidence: TODO
```

`Command` stays empty until a real execution exists — it records the actual Playwright CLI command,
never a `/e2e …` invocation. Also produce the handoff checklist — one line per journey, ready to feed
`/e2e run`:

```
- [ ] <journey name> — start at /<route>, expect <outcome> — priority <critical|normal>
```

## Step 6 — Report, then stop

Print: detector table, route count, journey count, `mapped` / `unmapped` / stale-assessment counts,
and the three highest-value gaps. Then stop. Writing `TESTS.md` — including the bootstrap skeleton —
happens only after the owner approves the exact diff (DEC-06); never delete or renumber existing
TEST-IDs, and never migrate a legacy `State: stale` row silently (DEC-12: propose the correction).

## Rules

- Read-only until approval.
- `/e2e map` maps; `/e2e run` executes. Never generate Playwright specs here.
- `TESTS.md` is the only registry. Never create a second route list.
- Report what you did not detect instead of guessing.