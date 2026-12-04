# UWW awareness (advisory)

- If the project has a `.ecc-opl/` workspace and an installed work-item helper is available, read its
  bounded workspace `summary` from the consumer repository root before substantial work. Resolve the
  helper from the installed ECC root — `scripts/lib/work-item/work-item.js` under the OpenCode
  configuration directory, or `.agents/scripts/lib/work-item/work-item.js` for a project-local AGY
  install. Do not assume an ECC source-checkout path.
- The summary is advisory evidence, never a gate. A simple or clearly scoped unrelated task proceeds
  without a scan or a forced continuation choice.
- Missing evidence is `NOT_RECORDED` or unknown, never `NOT_RUN`. A generic pass is not owner
  approval; only actual recorded approval evidence clears a pending approval.
- `bind` never reopens a closed or deferred item. Resume one only through the explicit
  owner-directed `reopen --id <id>`.
