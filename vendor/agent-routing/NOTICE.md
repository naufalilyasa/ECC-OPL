# Vendored runtime dependencies — agent routing

This directory is **not** a package registry. It exists for one reason: the ECC agent-routing
adapter must load the closed P1 resolver at an installed location, and the resolver validates its
configuration with Ajv. Installing the whole repository `node_modules` tree is not acceptable, so
only the exact runtime closure is vendored here.

`scripts/lib/install-targets/opencode-home.js` and
`scripts/lib/install-targets/antigravity-cli.js` map this directory to
`<installRoot>/scripts/node_modules/<package>/`, which is the location Node's resolver reaches from
`<installRoot>/scripts/lib/agent-config/resolver.js`.

## Version inventory

| Package | Version | Licence | Upstream |
|---|---|---|---|
| `ajv` | 8.20.0 | MIT | https://github.com/ajv-validator/ajv |
| `fast-deep-equal` | 3.1.3 | MIT | https://github.com/epoberezkin/fast-deep-equal |
| `fast-uri` | 3.1.9 | BSD-3-Clause | https://github.com/fastify/fast-uri |
| `json-schema-traverse` | 1.0.0 | MIT | https://github.com/epoberezkin/json-schema-traverse |
| `require-from-string` | 2.0.2 | MIT | https://github.com/floatdrop/require-from-string |

These versions match `package.json` `dependencies.ajv` and are the versions present in the
repository's own `node_modules` at vendoring time. The licence text for each package is included
verbatim as that package's `LICENSE` file next to its sources.

## What is included, and what is not

Included: every runtime `.js` file, every `.json` file Ajv loads at runtime (including the
JSON-Schema draft reference files under `ajv/dist/refs`), and each package's `LICENSE`.

Excluded on purpose:

- `*.d.ts` type declarations and `*.js.map` source maps — not loaded at runtime.
- `ajv/lib/**` TypeScript sources — Ajv's published runtime is `dist/`.
- `test/`, `tests/`, `spec/`, `benchmark/`, `examples/`, `docs/`, `types/`, and `.github/` trees —
  package self-tests and documentation, never required to execute the closure. They also carry
  non-ASCII fixtures that the repository's unicode-safety validator rejects.
- Repository and lint configuration files (`eslint.config.js`, `tsconfig.json`) and the `.runkit_*`
  examples — developer tooling, not runtime.
- `README.md` and other documentation — not needed to execute the closure.
- Any package not in the table above. There is no transitive dependency beyond this set.

## Integrity

`tests/lib/agent-routing-distribution.test.js` proves the closure from the installed and packed
locations:

- an Antigravity install under a disposable project root is materialised, the installed
  `scripts/agent-routing/index.js` is required, and a routing decision is resolved from it;
- `require.resolve('ajv', { paths: [<installRoot>/scripts] })` must resolve inside that install
  root, never at the repository's own `node_modules`;
- `npm pack` must include this directory, and a plan built from the extracted tarball must still
  target `<installRoot>/scripts/node_modules/ajv/package.json`.

When `package.json` bumps Ajv, re-vendor by copying the same file selection and updating this
inventory; the distribution test fails if the closure stops resolving.

## Licence texts

Each package's `LICENSE` file is copied verbatim under `vendor/agent-routing/<package>/`. No file in
this directory is modified from its published form.
