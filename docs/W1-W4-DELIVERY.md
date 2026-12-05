# Cumulative workflow and installer candidate

## Exact managed retirement during upgrade

The existing installer archives only the nine exact B6 retired source/destination mappings
when the selected module previously owned an unchanged regular file with a recorded digest.
Archives live under `<target-root>/.ecc-retired/<old-sha256>/<relative-path>.disabled`, outside
the active script/plugin paths. B6 owner conflicts and historical runtime markers retain their
files and receipt records. Other stale paths keep the existing verify-then-delete reconciliation
contract: unchanged managed copies are deleted, modified/unverifiable files are preserved with
warnings and legacy records removed. Preview does not authorize live writes.

Retirement occurs before the successful receipt update. A receipt-write failure restores the
scoped archived paths only; rollback refuses to overwrite a concurrent owner file and retains
the archive for manual recovery. Unrelated files and receipt entries are not reset. Ordinary
copy upgrades retain the existing installer checkpoint semantics; this is not a whole-install
transaction or a universal crash-recovery guarantee. Participating writers must respect existing
locks; filesystem revalidation is not an atomic CAS against arbitrary nonparticipating editors.

### Recovery, preview and archive retention

Recovery is receipt-driven and never inferred from archive existence alone. A crash after the
exclusive link but before unlink is recovered only when the destination and archive are the same
inode with the recorded digest. A crash after unlink but before the receipt commit is recovered
only when the existing archive matches the recorded digest and the exact retired source mapping.
A recreated owner path, a conflicting archive, an unsafe/symlinked path or an unverifiable record
fails closed: the live bytes, archive bytes and receipt record are retained. A successful
retirement whose destination is already absent and unarchived removes only the stale record.

The dry-run preview emits structured conditional effects with full destination/archive paths,
validated digests, recheck assumptions and the predicted receipt disposition. `statePreview`
remains conservative until apply verifies the effects. Human output separates archived retired
paths from legacy removed paths. Rollback attempts every archived entry and reports every
conflict in the operator-facing error, including the archive path when bytes changed.

Archives under `.ecc-retired/` are retained indefinitely and are never pruned automatically.
Remove an archive manually only after reviewing its bytes and confirming no rollback is needed.
Rollback of a recovered archive re-materializes the live path from the archive and removes the
archive name; a later rerun re-archives the verified bytes. This is intentional and preserves
bytes. No whole-install transactional rewrite, arbitrary-editor CAS or universal crash
consistency is claimed.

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

Create an optional canonical scaffold explicitly. The command never overwrites an existing owner
config; when one exists it reports `preserved` and writes nothing else in that scope. A created
config references a schema copied beside it (`./schemas/agent-config.schema.json`), so editor
resolution does not depend on the package's source location:

```sh
ecc config init --scope global --runtime opencode
ecc config init --scope project --runtime antigravity-cli
ecc config init --scope project --runtime current --dry-run --json
ecc config validate --json
```

`--scope` is required and `--runtime` accepts `current`, `opencode` or `antigravity-cli`.
`--dry-run` (or global `--dry-run`) prints the planned paths without writing. An existing local
schema is reused byte-for-byte when identical and preserved with a `CONFIG_SCHEMA_PRESERVED`
warning when different. Validate exit 0 with `no unified configuration` means only that no config
was found; it is not proof that setup is complete. Create the scaffold first, or supply an existing
canonical config, then require a clean diagnostic for each runtime context.

`node scripts/ecc.js config validate --json` validates the same resolver doctor consumes.
Missing catalogue means unverified availability, not an invalid custom model. Actual routing
retains the existing catalogue requirement and never gains authorization from the resolver.
No migration is necessary for the unchanged version/path contract; no write-migration command
is provided. Native configuration merges require separate explicit approval.

## Recommended managed module set

The `minimal` and `opencode` profiles are intentionally lean and do **not** select
`agent-routing-core`. For the complete ECC-managed OpenCode + Antigravity CLI routing closure, name
the modules explicitly instead of changing a profile or installing every skill:

```sh
node scripts/install-plan.js --target opencode \
  --modules commands-core,agents-core,workflow-quality,shared-script-utils,agent-routing-core \
  --dry-run --json
node scripts/install-apply.js --target opencode \
  --modules commands-core,agents-core,workflow-quality,shared-script-utils,agent-routing-core \
  --dry-run --json
node scripts/install-apply.js --target antigravity-cli \
  --modules commands-core,agents-core,workflow-quality,shared-script-utils,agent-routing-core \
  --yes
```

Dependency resolution also selects `platform-configs` and `skill-unified-memory`. For the
`opencode` target, `agents-core` is reported as skipped because OpenCode has no `agents-core`
destination; it is not silently converted to another module. For Antigravity CLI the same explicit
set includes `agents-core`. Add `hooks-runtime` only with the separate `--enable-hooks` consent;
`--no-hooks` neither installs it nor authorizes overwriting customized loader files. The optional
Antigravity catalog modules and heavy experimental workflows remain uninstalled.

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
