# Cumulative workflow and installer candidate

This source candidate implements bounded remediation policy, semantic evidence guidance,
canonical configuration diagnostics and exact B6 missing-source classification. It does not
authorize installation to an owner root. File delivery is distinct from observed host adoption.

## Configuration

Use `${XDG_CONFIG_HOME:-$HOME/.config}/ecc-opl/config.jsonc` globally and
`<project>/.ecc-opl/config.jsonc` locally. Windows uses the supplied user home when XDG is absent.
`schemas/agent-config.schema.json`, `version: 1` remains authoritative; see `config.example.jsonc`.
Precedence is fieldwise: built-in, global defaults, project defaults, global role, project role.
Explicit model/variant null inherits the native host setting, not an earlier ECC value.
Native provider/auth/model definitions are neither imported nor rewritten.

`node scripts/ecc.js config validate --json` validates the same resolver doctor consumes.
Missing catalogue means unverified availability, not an invalid custom model. Actual routing
retains the existing catalogue requirement and never gains authorization from the resolver.
No migration is necessary for the unchanged version/path contract; no write-migration command
is provided. Native configuration merges require separate explicit approval.

## Local delivery invocation

Prerequisite: Node >=18, dependencies installed, compiled OpenCode payload built by
`node scripts/build-opencode.js`. From an extracted local package, use `bash install.sh` on
macOS/Linux or `powershell -File install.ps1` on Windows. Examples (explicit scope):

```sh
node scripts/install-apply.js --target antigravity-cli --profile minimal --dry-run --json
node scripts/install-apply.js --target opencode --profile minimal --dry-run --json
node scripts/doctor.js --target opencode --json
node scripts/repair.js --target opencode --dry-run --json
```

Run project-scoped commands only from the intended consumer project. OpenCode resolves
`OPENCODE_CONFIG_DIR`, XDG or home; do not infer a root from an unrelated open project. Quote
paths with spaces/unicode. No admin/root is requested. `--enable-hooks` grants hook consent;
`--no-hooks` does not grant permission to overwrite customized loader files.

Repair and uninstall are not a blanket rollback. Preview the exact receipt-owned paths and
restore the scoped backup only after checking current hashes/ownership. Preserve unrelated
receipt records and owner files. The review packet carries archive rollback and source patches.

## Adoption limitations

OpenCode v2 local plugins auto-load independently of the native plugins list. An empty legacy
`plugin` array is not proof a local v1 entrypoint is unloaded. Keep index, hooks, workflow gate
and changed-files store separate in the loader audit; the store also backs a tool import.
No upstream plugin source retirement is authorized by this candidate.

AGY projection is not durable owner-override protection. Preserve customized command skills,
report conflicts, and avoid live reprojection until a supported override mechanism is proved.
Agent discovery is not native approval support. Persistent host adoption, restart/compaction,
Linux/Windows execution and effective obsolete-loader retirement require explicit evidence;
do not substitute copy hashes or CI definitions for those observations.
