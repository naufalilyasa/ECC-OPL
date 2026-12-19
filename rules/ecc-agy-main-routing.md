---
name: ecc-agy-main-routing
trigger: model_decision
description: "AGY main agent ECC role routing: dispatch opencode/codebuddy-cli/freepi-cli roles through the ECC agy-main-dispatch helper instead of native AGY subagents."
---

# AGY-main ECC role routing

When AGY is the main agent and a task needs an ECC role (`tdd-guide`, `docs-lookup`, `planner`, `code-reviewer`, ...), resolve the role through the ECC canonical config by calling the helper with `run_command`:

```sh
node $HOME/.config/opencode/scripts/agent-routing/agy-main-dispatch.js --role <role> --task "<task>" --repository "$PWD"
```

- Optional continuation: add `--session <id>` using a session id from a previous verified helper result. Never invent or guess a session id; the helper verifies it before resuming.
- `--role` may be omitted when `--task` starts with `@<role> `.
- The helper reads `~/.config/ecc-opl/config.jsonc` (same resolver as OpenCode-main) and dispatches by the role's configured runtime:
  - `opencode` -> `opencode run --agent <role>` and returns the verified `sessionId` and `text`.
  - `codebuddy-cli` -> CodeBuddy CLI and returns the verified `sessionId`, `observedModel`, and `text`.
  - `freepi-cli` -> free-pi-cli interactive TUI in an adapter-owned Herdr workspace; returns the verified `sessionId`, `observedThinking`, and `text`. Thinking variants are `off|minimal|low|medium|high`; an unsupported value is refused (`FREEPI_VARIANT_INVALID`), never silently downgraded. Resume is only accepted for a session id this adapter recorded (`FREEPI_SESSION_UNVERIFIED` otherwise).
  - `antigravity-cli` -> `{ "mode": "native", "dispatched": false }`; for these roles use an AGY native subagent, not the helper's external path.
- Report helper output as-is. If `ok` is false, surface `code` and `message`; do not silently fall back to a native AGY subagent for opencode/codebuddy-cli roles.
- Maximum 2 concurrent external dispatches per repository (opencode, codebuddy-cli, freepi-cli share the same admission); a third returns `ROUTING_CONCURRENCY_LIMIT`. Do not bypass the cap.
- Do not edit `~/.config/ecc-opl/config.jsonc` or the helper to force a route; fix configuration only when the owner asks.
