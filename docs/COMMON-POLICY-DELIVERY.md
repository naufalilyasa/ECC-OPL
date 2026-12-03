# Common Policy Delivery

## Canonical owner

`.opencode/instructions/ECC-COMMON.md` is the only normative common policy. OpenCode receives it
through the `platform-configs` `.opencode` scaffold; the home config merge adds the absolute
instruction reference `<configRoot>/instructions/ECC-COMMON.md`.

The canonical file includes the portable cross-runtime delegation rules: mandatory workflow
specialists and command gates stay mandatory, external review is supplemental only, external
delegation requires explicit owner opt-in and a verified peer, external assignments are advisory
evidence, and command-class boundaries are preserved. The full Herdr transport syntax remains
runtime-specific and is not part of this common policy.

## Antigravity CLI projection

`policy/ecc-policy/ECC-COMMON.md` is the committed projection. It carries native frontmatter
`trigger: always_on` and a body byte-identical to the canonical file.
`tests/lib/policy-delivery.test.js` fails if either side changes without the other.

The `antigravity-cli-ecc-policy` module owns `policy/ecc-policy` and targets only
`antigravity-cli`. It is a dependency of `antigravity-cli-workflows-full` and an explicit member of
the `full` profile, so the intended AGY suite and the full profile both select it. The AGY adapter
routes the `policy/` prefix through the existing flat rule planner; the installed destination is
`.agents/rules/ECC-COMMON.md`, not a nested pack directory.

The projection does not live under `rules/` because `rules-core` claims `rules` recursively for 13
listed targets (14 effective target IDs after the `antigravity` → `antigravity-cli` alias). A
`rules/ecc-policy` file would be projected by `rules-core` for those targets and would leak the
policy outside Antigravity CLI. `package.json` includes `policy/` so an npm-installed `ecc-install`
carries the source.

## Verification boundary

P2 verifies the canonical source, the projected source, the installed file, and the registered
instruction/rule reference. It does not claim that file presence proves live runtime consumption;
that remains a runtime-specific probe. P2 also does not distribute or activate the P1 resolver,
schema, JSONC parser, or its Ajv dependency.

## P3 distribution boundary

P3 delivers that runtime closure through the existing installer as the `agent-routing-core` module,
for `opencode` and `antigravity-cli` only. The module ships the routing adapter
(`scripts/agent-routing/`), the closed P1 resolver and its JSONC parser, the agent-configuration
schema, and a pruned Ajv runtime closure under `vendor/agent-routing/`. The adapters reroute the
vendored tree to `<installRoot>/scripts/node_modules/<package>`, which is where Node resolves `ajv`
from the installed resolver; the Antigravity adapter also gains a `schemas/` route so the resolver's
own relative schema lookup keeps working.

`scripts/agent-routing/` is deliberately outside `scripts/lib/`, because `hooks-runtime` claims that
tree for five other targets. P2's canonical policy and projection are unchanged by P3. The routing
module performs no dispatch, no provider or authentication access, and no workflow-state write; the
decision/transport contract is documented in `docs/AGENT-ROUTING.md`.
