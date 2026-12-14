# Stage4 OMO implementation evidence

Owner authorized implementation following `ECC-CONFIG-STAGE4-OMO-CONSULT-001` bounded probe PASS. Scope: same-session native retry, max one fallback per turn, strict availability classifier, dispatch safety, main and child, STOP on fallback failure, next prompt primary. No push/apply; deny/npm HOLD; canonical `d6e867ebd0f308217060654b07f0127e8424be67d2790bce07420bc17d6591fd` unchanged.

## Acceptance mapping

No pre-existing S4-01..16 document was found in repository searches. These IDs map the owner's requested guarantees to `tests/lib/stage4-runtime-fallback.test.js`; they are not imported approval evidence.

| ID | Guarantee |
| --- | --- |
| S4-01 | Runtime registration, no synthetic prompt/new session continuation |
| S4-02 | Same-session maximum one fallback per turn |
| S4-03 | Child uses its own session |
| S4-04 | Strict classifier; permission/auth/billing/workflow/TCC/safety/rejection/cancel/ambiguity excluded |
| S4-05 | Runtime, delegation and strict-policy dispatch gate |
| S4-06 | Fallback model-specific variant catalogue validation |
| S4-07 | Missing dispatch or turn evidence fails closed |
| S4-08 | Fallback failure stops |
| S4-09 | Next turn restores primary before request resolution |
| S4-10 | Steering during busy turn does not reset budget |
| S4-11 | Cancelled/stale turn blocked; recheck after async reads |
| S4-12 | Duplicate concurrent retries consume at most one budget |
| S4-13 | Existing tool history retained, never replayed by controller |
| S4-14 | No silent cross-provider/account/billing change |
| S4-15 | Failed switch stops and consumes budget |
| S4-16 | Cleanup disables in-flight controller and disposes hooks |

## Checkpoint log

| Stage | Command | Actual result |
| --- | --- | --- |
| RED | `node --test tests/lib/stage4-runtime-fallback.test.js tests/lib/astra-config-stage4-fallback.test.js` | 42 tests, 18 pass, 24 fail; runtime assertion `Stage4 runtime controller must exist`; malformed safety state accepted |
| Baseline RED | `node --test tests/lib/astra-config-stage4-fallback.test.js` | Nonzero; existing assertions conflict with honest planned-not-executed records; unknown safety state still accepted |

| GREEN | `node --test tests/lib/stage4-runtime-fallback.test.js tests/lib/astra-config-stage4-fallback.test.js tests/lib/astra-config-stage3-model-application.test.js tests/lib/routing-native-dispatch-guard.test.js tests/lib/agent-config-resolver.test.js` | 89 tests PASS, zero failures/skips |
| Coverage | `node --test --experimental-test-coverage tests/lib/stage4-runtime-fallback.test.js` | controller lines 97.26%, branches 87.50%, functions 95.24% |
| Hygiene | `git diff --check` | PASS |
| Combined regression | `node --test tests/lib/stage4-runtime-fallback.test.js tests/lib/astra-config-stage4-fallback.test.js tests/lib/astra-config-stage3-model-application.test.js tests/lib/routing-native-dispatch-guard.test.js tests/lib/agent-config-resolver.test.js tests/lib/astra-config-stage2-caller-pane.test.js tests/lib/agent-config-native-projection.test.js` | 104 tests PASS, zero failures/skips |
| Full config stages | Same combined command plus `tests/lib/astra-config-stage1-schema-doctor.test.js` | 117 tests PASS, zero failures/skips |
| Workflow regression | `node --test tests/lib/workflow-gate-evidence.test.js tests/lib/workflow-gate-green-preservation.test.js tests/lib/workflow-gate-session-identity.test.js` | 11 PASS |
| Loader contract | `node tests/opencode-plugin-loader-contract.test.js` | 3 PASS |

RED/GREEN outputs retained in disposable session directory as `stage4-runtime-red.txt`, `stage4-current-red.txt`, `stage4-green.txt`.

## Actual runtime evidence

Executed repository controller (not the earlier prototype) with installed OpenCode v2.5.1 and loopback provider in disposable `ECC-CONFIG-STAGE4-OMO-IMPLEMENT-001/`. Four target fixtures succeeded: main, child, main-tool, child-tool. Main sent a second prompt: physical requests were `primary, fallback, primary, fallback`, proving primary restored on next turn. Tool fixtures each executed the counter once. Parent wake traffic is separate from target session requests. `results.json`, `events.jsonl`, `provider.json`, `runtime-verification.txt`, and harness sources retained in that directory. No credentials or production session used; private ports closed after run.

## Bounded controls and limitations

Owner explicitly accepted history-based turn evidence and residual non-atomic check/switch race. Controller rechecks history after async catalogue access and after switch; a late cancelled switch is compensated to primary, with `lateMutation` record. Failed restore refuses dispatch. Unit tests cover cancellation inside switch, cancelled history, duplicate retry, steering, restore failure, disposal, and fallback STOP. This is not an atomic host fencing guarantee or a guarantee against every provider/model repeating a semantically equivalent tool call.

Only same-provider fallback runs; no credential activation or billing/account assertions. Account/billing remain unknown. Host catalogue envelope (`{data: [...]}`) was observed and regression-tested. Native controller never calls prompt/create or mutates completed tool history. Plan-time fallback records remain planned/not executed. Global retry-policy is not changed/applied by this task. A later hook can overwrite the retry decision, but the failed controller state refuses the next context/model dispatch (regression-tested); arbitrary other plugin side effects are not certified. Production rollout remains out of scope.

Budget is in-process. Reload with an already-selected fallback refuses untracked dispatch rather than resetting budget. Hot reload/restart and unsupported history shapes are not an exactly-once durable guarantee. Broad repository tests/build were not run; unrelated WIP is excluded.

## Worktree ownership

Existing Stage4 local commit `c92c2da3` follows baseline `9b4a0478`. Dirty Stage4 corrections in `selection.js` and its consumer tests are task-owned continuation. Other dirty files, audit/workflow logs, lockfile and unrelated tests are excluded from staging and delta content.

## Independent security review reconciliation

Reviewer confirmed bounded-not-atomic description is honest. Three findings received failing regressions then fixes: inherited primary now leaves host dispatch alone; out-of-scope primary failures retain host backoff; stale primary retry callbacks do not poison successful fallback state. A genuine error on selected fallback still marks failed and blocks subsequent dispatch. Final focused/config regression: 117 PASS. Residual compensation can race a newer manual model selection; owner accepted bounded residual, not an atomic guarantee.

Final independent code-reviewer verdict: PASS (scoped), no proven blocker, bound to runtime SHA-256 `860ea003e141f77f14e8a8b40fef99f1657b01b260bf73edbfc063cca3e202e2` and workflow-gate SHA-256 `359b3e818d1f1a66e5ac8a68dddfa7196bb82fc7bfdc39b2c642201fdecb1238`. Reviewer reported 77 focused tests PASS and clean `.opencode` typecheck. Installer source is `.opencode/plugins/workflow-gate.ts` (`scripts/lib/install/approval-migration.js:60-61`); stale dist is not rebuilt or represented as updated in this source delta. Runtime cross-provider refusal is stricter than the legacy planner, which is not wired with a catalogue by the plugin. Current cleanup awaits disposers; reviewer residual about unawaited cleanup does not match frozen source.
