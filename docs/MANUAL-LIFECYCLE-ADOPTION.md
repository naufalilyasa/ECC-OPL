# Manual lifecycle adoption

Automatic lifecycle activation is not adopted: Brief B REQ-B14 failed (the discovery block did
not make the model select or bind a work item, and the D2 clarification did not change AD-07).
The supported operating mode is **manual adoption**: the operator attaches the lifecycle
explicitly, once per material task, and the workflow gates do the rest.

This document is the procedure and the daily readiness check. It adds no gate and no
activation mechanism.

## 1. Classify first

| Class | Examples | Lifecycle |
|---|---|---|
| Direct | small, reversible, low-risk; single-file docs/config; a question or read-only inspection | proceed, no work item, no plan |
| Material | multi-module behaviour change, or security/auth, data integrity, concurrency, migration, financial, production, public contract, approval/governance, installer path/ownership safety | attach once, then plan and gate |
| Material high-risk | any of the Material high-risk categories above, even when the diff is small | attach once, and route the finding/change to the required specialist or review |

Classification is not authorization. A material task still needs the owner's approval where the
workflow requires it.

## 2. Attach the lifecycle once per material task

Resolve the helper from the installed ECC root (or, when working in the ECC source checkout,
`scripts/lib/work-item/work-item.js`) and run it with the consumer repository as the working
directory. `.ecc-opl/` is resolved from that root.

```bash
# New material task: create the item and bind the pointer
node <helper> bind --slug <task-slug>

# Existing task: attach the item that already owns this work
node <helper> bind --id WI-YYYYMMDD-NNN-<slug>

# Inspect what is currently bound
node <helper> resolve
```

Rules:

- `bind --slug` reuses an item only on an **exact** slug match; otherwise it creates a new item.
- `bind --id` attaches an existing active item; archived items are not bindable.
- One attach per task. A different objective gets a different slug; never create a second item
  for work that already has one.
- On resume, re-attach the same item (`bind --id` or `resolve`); do not re-create it.

## 3. Run the workflow in order

1. `/plan` — arms `.opencode/workflows/active.json`, produces the executable plan, runs the
   pre-freeze header validation (`preflight-plan.js --validate-header --plan <path>`), obtains
   independent review, then records the owner's separate `CONFIRM IMPLEMENTATION <sha256>`
   token. Plan completion is not approval.
2. `/tdd` — RED first, then the smallest GREEN change. The Workflow Gate denies production
   edits without task-bound `RED_VALID` evidence.
3. `append` each artifact and event to the item; `close --id` (or `close --id --abandon`) when
   the task ends. Evidence names the exact path and digest.

Direct tasks skip all of this.

## 4. What manual adoption does not do

- It does not auto-activate anything; there is no discovery-block trigger.
- It does not approve work, replace the owner token, or bypass a review.
- It is not a security boundary. The gate covers `write`/`edit`/`patch` and a narrow
  `active.json` shell pattern; shell source edits remain uncovered (LAG-R03). Use the canonical
  tools and the transition helper rather than ad-hoc shell writes.

## 5. Daily readiness check

Run these from the consumer repository; all are read-only.

```bash
node <helper> summary                                  # workspace: pointer, counts, pending decisions
node scripts/ecc.js doctor                             # managed targets, routes, npm hold
node scripts/ci/validate-install-manifests.js          # manifest/component/profile validity
```

Focused gates when changing policy, plans, or the gate:

```bash
node tests/lib/policy-source-contract.test.js
node tests/lib/preflight-plan-header.test.js
node tests/lib/gate-error-clarity.test.js
node tests/scripts/install-adopt.test.js
```

Expected baseline signals: `summary` reports `readOnly: true` with a valid or `none` pointer;
`doctor` exits 0 and reports the npm publish hold as ACTIVE; the manifest validator reports the
current module/component/profile counts; the focused gates pass. A doctor limitation
(`not operationally_verified`, hash drift, route not resolvable) is reported as found, not
silently cleared.
