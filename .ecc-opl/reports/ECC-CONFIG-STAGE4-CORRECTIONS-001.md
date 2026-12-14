# Stage4 corrections: C01–C03 and E01

Owner scope: correct synthetic budget reset and stale callbacks (C01), align 429 classification and STOP (C02), fail closed on unknown tool state (C03), and obtain actual ECC main/child runtime receipts (E01). Local commit and complete committed delta against `9b4a0478` only. No push/apply; no canonical configuration changes; unrelated WIP excluded.

## Regression evidence

`node --test tests/lib/stage4-runtime-fallback.test.js` before controller edits: 41 tests, 33 PASS, 8 FAIL. Failures cover C01 synthetic boundary and stale role/closed-turn callbacks (before and after budget claim), C02 429 and excluded/ambiguous STOP, C03 unknown/running tool state and recheck after catalogue await. Raw output: disposable `ECC-CONFIG-STAGE4-CORRECTIONS-001/red.txt`.

## Evidence boundary

The earlier OMO receipt executed the actual controller through a custom probe plugin, not the full ECC workflow-gate plugin. It is not E01 proof of integrated ECC wiring.

Context7 lookup returned current OpenCode documentation, not indexed v2.5.1 documentation. The documented retry event contains sessionID, agent, model, error, attempt and decision; it does not carry a request, message or turn identity. History checks can reject closed-turn or mismatched callbacks but cannot establish that two otherwise identical callbacks belong to different turns. Do not represent bounded history validation as an atomic or request-identity guarantee.

## Owner-approved bounded semantics

Owner explicitly approved continuing C01 bounded. Only an actual user message after the last idle boundary arms a new fallback budget. Synthetic-only histories do not arm fallback; synthetic continuation after idle cannot replenish the previous budget. Steering within a busy user turn retains its budget. An indistinguishable delayed callback from a prior turn cannot be rejected: the host event carries no turn identity (bounded limitation, not solved).

C02 supersedes the earlier owned-primary 429 backoff assertion: classifier still excludes 429, and owned nonavailability errors now STOP with terminal failed state. Unconfigured/unowned sessions without controller state keep native handling. Mismatched callbacks to an owned session are vetoed without poisoning state.

C03 examines assistant tool receipts in the current user turn only. Only `state.status: completed` is accepted; missing/unknown/running/streaming/error state blocks fallback. `executed:false` is not interpreted as unexecuted: observed host-completed tools use that value. History is read, never replayed or edited. Evidence is rechecked before switch and after switch; late invalidation uses the existing best-effort compensation, not an atomic fence.

Additional RED: after an owned 429 STOP, a subsequent availability callback could revive failed state; a stale primary callback awaiting history could poison a concurrently switched model. `terminal-red.txt` records both regressions (46 tests, 44 PASS, 2 FAIL) before the terminal guard and post-await ownership recheck.

## E01 verification method

Disposable runtime loads the real `.opencode/plugins/workflow-gate.ts` through a one-line re-export shim with no dispatch logic. That plugin invokes the repository controller and real config resolver against a disposable `.ecc-opl/config.jsonc`. A separate observer only records requests/events: it never switches models or changes retry decisions. A loopback provider deterministically injects availability failures; this is integrated ECC runtime proof, not an external-provider outage claim. Receipt includes source SHA-256s, main/child session IDs, actual model request sequences, outcomes, session inventory, and before/after canonical hashes. No production session or global configuration is used.

Final harness also injects HTTP 429 and an HTTP 503 immediately after the host records an unknown-tool error. Required outcomes: 429 stops after primary only; unknown-tool plus outage stops after two primary requests with no fallback. These negative cases exercise classifier/STOP and tool evidence under an actual availability failure.

## Final deterministic verification

- Combined config/runtime regression: `node --test tests/lib/stage4-runtime-fallback.test.js tests/lib/astra-config-stage4-fallback.test.js tests/lib/astra-config-stage3-model-application.test.js tests/lib/routing-native-dispatch-guard.test.js tests/lib/agent-config-resolver.test.js tests/lib/astra-config-stage2-caller-pane.test.js tests/lib/agent-config-native-projection.test.js tests/lib/astra-config-stage1-schema-doctor.test.js` — 129 PASS, zero failures/skips.
- Controller coverage: `node --test --experimental-test-coverage tests/lib/stage4-runtime-fallback.test.js` — 46 PASS; 99.37% lines, 90.51% branches, 96.00% functions.
- Workflow regression: `node --test tests/lib/workflow-gate-evidence.test.js tests/lib/workflow-gate-green-preservation.test.js tests/lib/workflow-gate-session-identity.test.js` — 11 PASS.
- Loader contract: `node tests/opencode-plugin-loader-contract.test.js` — 3 PASS.
- `git diff --check` — PASS. Full repository suite/build not run; unrelated dirty WIP excluded.

## Independent review reconciliation

Code-reviewer confirmed the two additional RED failures and verified the minimal fixes in a disposable copy: recheck selected model after history await, and return immediately for terminal failed state before reclassification. Both guards applied; actual repository suite is green. Earlier assessment approved completed-only tool receipts and documented the bounded host-identity limitation. No additional architecture or routing changes made.

## Final E01 receipt: PASS

`ECC-CONFIG-STAGE4-CORRECTIONS-001/receipt.json` binds controller SHA-256 `a4c10b655b6cd1736cc87b95c0c4fe32c1b0ab859f75f42b6d2104e41a77f8ec` and plugin SHA-256 `359b3e818d1f1a66e5ac8a68dddfa7196bb82fc7bfdc39b2c642201fdecb1238`. Host: installed OpenCode v2.5.1. Exact request sequences and outcomes:

| Case | Session | Requests | Outcome |
| --- | --- | --- | --- |
| Main outage | `ses_d8b806b8cffeLVz67OEjtPrPmj` | primary, fallback | succeeded |
| Next prompt, same main session | `ses_d8b806b8cffeLVz67OEjtPrPmj` | primary | succeeded |
| Child outage | `ses_d8b806814ffemoOM0G2QK6TKER` | primary, fallback | succeeded |
| Fallback failure | `ses_d8b8067a3ffeDRF5h4aC5Db6Lk` | primary, fallback | failed; no third request |
| HTTP 429 | `ses_d8b80675fffeW40VVGqHi3D6jY` | primary | failed; no fallback |
| Unknown tool then HTTP 503 | `ses_d8b80672dffevtiWvmSnlN16wz` | primary, primary | failed; no fallback |

Child parent: `ses_d8b80681bffeaM1doNF4x9qSwL`. Inventory assertion: exactly six expected sessions added, no recovery-created session. Canonical SHA-256 remains `d6e867ebd0f308217060654b07f0127e8424be67d2790bce07420bc17d6591fd`. Receipt, provider log, harness, observer, config and source hash bindings are included in the final delta ZIP. No push/apply.
