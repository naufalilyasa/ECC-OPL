---
name: ecc-recall
description: "Search past session observations and lessons from agentmemory (AGY port of the ECC command /recall)"
---

# ECC `/recall` in AGY

AGY port of the ECC OpenCode command. Canonical workflow text:
`$HOME/.config/opencode/commands/recall.md`.

Port token: `ecc-port-recall-d99c843e8b12`

Arguments: `$ARGUMENTS`

Port status: **PARTIAL** (same store and tools; native MCP tool declaration is missing in AGY).

## Why partial, not full

AGY 1.6.1 does not declare MCP tools to the model (`call_mcp_tool` is absent), even though the
`agentmemory` server is configured and connected. The helper drives the same MCP server over
stdio, so recall is real; only the native tool surface differs.

## How to recall in AGY

```
node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js mcp-call --command '["npx","-y","@agentmemory/mcp@0.9.37"]'   --tool memory_smart_search --args '{"query":"<query>","limit":10}'

node $HOME/.config/opencode/scripts/agy-port/agy-port-helper.js mcp-call --command '["npx","-y","@agentmemory/mcp@0.9.37"]'   --tool memory_lesson_recall --args '{"query":"<query>","limit":5}'
```

Group results by session, show type/title/narrative, highlight high-importance observations,
and show lessons with confidence separately. Never present anything the tools did not return.
