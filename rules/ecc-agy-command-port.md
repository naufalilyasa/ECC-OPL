---
name: ecc-agy-command-port
trigger: model_decision
description: "AGY command-port substitutions: ECC commands and skills were written for OpenCode. When one instructs a subagent call or OpenCode-only machinery, apply this mapping instead of failing or faking it."
---

# AGY command port substitutions

ECC commands (`~/.config/opencode/commands/*.md`) and their AGY ports
(`~/.gemini/config/skills/ecc-*/SKILL.md`) were written for OpenCode. In AGY:

## Subagent calls

AGY has no `subagent()` tool in this installation. When a command or skill tells you
to invoke a subagent (for example `subagent(agent="tdd-guide", ...)`):

1. Dispatch the **same role** through the ECC helper with `run_command`:

   ```sh
   node $HOME/.config/opencode/scripts/agent-routing/agy-main-dispatch.js \
     --role <role> --task "<the synthesized brief from the command>" --repository "$PWD"
   ```

2. If the helper returns `mode: "native"` / `dispatched: false` (the role's runtime is
   `antigravity-cli`), do that role's work yourself as the AGY main agent, following the
   role definition at `$HOME/.config/opencode/agents/<role>.md`.
3. Report the helper JSON result as-is (`ok`, `runtime`, `model`, `variant`, `sessionId`,
   `text`, or `code` + `message`). Never claim a native AGY subagent ran when it did not.

## OpenCode-only machinery

These are NOT_APPLICABLE in AGY. Say they were skipped and why; never fake them:

- `.opencode/workflows/active.json` workflow state and the workflow-gate plugin.
- Plan Canvas **host** and its browser integration. The helper replaces it with a
  localhost-only canvas (`canvas-open|canvas-status|canvas-gate|canvas-stop`) that supports
  per-section approve/reject/comment and inline text annotation with exact anchors
  (quote + character offsets, stored in `.agy/canvas/<slug>.json`). Use that instead of
  skipping approval; `canvas-gate` exits 2 while a section is pending/rejected or an
  annotation is unresolved. Never claim the OpenCode host is active or a canvas verdict
  the state file does not contain.
- agy-bridge live-session monitoring (`/agy-live`): the command is universal-live
  (`universal-live.ts`, OpenTUI under bun) covering AGY too, but an interactive TUI is
  NOT_APPLICABLE inside an AGY turn (no TTY). Run the snapshot instead and never claim the
  interactive UI ran:
  `bun $HOME/.config/opencode/scripts/agent-routing/universal-live.ts --once --tab agy`
- agentmemory MCP tools (`memory_*`): the `agentmemory` server is configured and
  connected, but AGY 1.6.1 does not declare MCP tools to the model (`call_mcp_tool`
  is absent). Drive the same server through the helper instead:

  ```sh
  node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js mcp-call \
    --command '["npx","-y","@agentmemory/mcp@0.9.37"]' --tool <tool> --args '<json>'
  ```

  Never claim the native `memory_*` tools were called when they were not.

## Everything else

Run the command's own checks and report honestly: a check that did not run is
`NOT_RUN`/`NOT_APPLICABLE` with its reason, never a pass.
