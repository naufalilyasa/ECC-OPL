---
name: ecc-remember
description: "Explicitly save an insight, decision, or learning to agentmemory (AGY port of the ECC command /remember)"
---

# ECC `/remember` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text:
`$HOME/.config/opencode/commands/remember.md`.

Port token: `ecc-port-remember-31bf60a8bf45`

Arguments: `$ARGUMENTS`

Port status: **PARTIAL** (same store and tools; native MCP tool declaration is missing in AGY).

## Why partial, not full

AGY 1.6.1 does not declare MCP tools to the model (`call_mcp_tool` is absent), even though the
`agentmemory` server is configured and connected. The helper drives the same MCP server over
stdio, so the memory store is real; only the native tool surface differs.

## How to save in AGY

1. Extract the insight, 2-5 searchable concepts, and referenced file paths as the canonical
   command says.
2. Call the bridge:

```
node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js mcp-call --command '["npx","-y","@agentmemory/mcp@0.9.37"]'   --tool memory_save   --args '{"content":"<full text>","concepts":["<concept>"],"files":["<path>"],"type":"<pattern|preference|architecture|bug|workflow|fact>"}'
```

3. Confirm the returned memory id and show the concepts tagged. Never claim a save that the
   tool did not return.
