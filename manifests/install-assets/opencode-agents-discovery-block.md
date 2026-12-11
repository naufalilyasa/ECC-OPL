## ECC

This OpenCode installation is managed by ECC (ecc-opl).

- Before planning or implementing, check for an applicable existing brief, work item, plan,
  approval, or evidence and continue that lifecycle instead of repeating it. If none exists
  and the work is material, create or bind a work item and record the plan the workflow
  requires before substantive execution, using the existing ECC mechanism for the task; small,
  direct, reversible work proceeds without one. Continuing a lifecycle is not authorization,
  a gate bypass, or evidence.
- Match assurance to the change: a small reversible change proceeds directly; material work
  uses the canonical ECC command with scoped independent review and targeted verification
  where risk warrants it. Security, authorization, data-integrity, financial, migration,
  production, or contract work is always Material high-risk, never trivial by diff size.
  Comprehensive assurance is reserved for an explicit milestone or codebase scope.
- Keep at most two subagents active at once; run additional work sequentially.
- Use canonical commands and registered specialists; if one is unavailable, state the explicit
  fallback instead of assuming a replacement.
- Policy lives in `instructions/ECC-COMMON.md` and the project's own `AGENTS.md`; this
  block does not duplicate it.

Edit only outside the markers: the installer manages this block. It is discovery context, not
authorization, approval, or evidence, and it never bypasses an owner gate.
