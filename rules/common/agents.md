# Agent Orchestration

## Available Agents

ECC agents come either from the `ecc@ecc` plugin (plugin-scoped names, `ecc:<name>`) or from a manual install into `~/.claude/agents/` (bare names, `<name>`). Use the name that matches the install you have; the manual installer strips the `ecc:` prefix from copied files.
They are invoked through the Agent tool with that `subagent_type`:

```text
Agent(subagent_type: "ecc:planner", prompt: "...")
```

| Agent | Purpose | When to Use |
|-------|---------|-------------|
| ecc:planner | Implementation planning | Complex features, refactoring |
| ecc:architect | System design | Architectural decisions |
| ecc:tdd-guide | Test-driven development | New features, bug fixes |
| ecc:code-reviewer | Code review | After writing code |
| ecc:security-reviewer | Security analysis | Before commits |
| ecc:build-error-resolver | Fix build errors | When build fails |
| ecc:e2e-runner | E2E testing | Critical user flows |
| ecc:doc-updater | Documentation | Updating docs |
| ecc:rust-reviewer | Rust code review | Rust projects |
| ecc:harmonyos-app-resolver | HarmonyOS app development | HarmonyOS/ArkTS projects |

For the full roster of 69 agents, see `/ecc:ecc-guide`.

## Agent Usage

Use an agent when the task's risk, required expertise, or an independent check warrants it, never by ritual. Keep at most two subagents active at once; run additional work sequentially.

## Parallel Task Execution

Parallelize independent operations only within the two-active bound:

```markdown
# GOOD: two agents in parallel
Launch 2 agents in parallel:
1. Agent 1: Security analysis of auth module
2. Agent 2: Performance review of cache system

# BAD: a third agent while two are active
Launch a third agent and let the first two keep running
```

More than two: run the rest sequentially.

## Delegation Completion Contract

Applies to every agent at every depth (parent, child, grandchild):

1. **Your final message IS the deliverable.** Never end your turn with "waiting for background agents" — a spawned task is not a completed task. Ending your turn while children are running orphans their results (completed children cannot notify a parent whose turn has ended).
2. **If you delegate, you own collection.** Wait for results, integrate them, then return. Fire-and-forget delegation is forbidden.
3. **Decompose only when the work cannot fit in one context.** Do not re-delegate a task already sized for a single agent — depth is an outcome, not a plan.
4. **Do not recurse by default**: a subagent spawns no further subagents unless the governing workflow explicitly requires it.

> Rationale: observed failure mode — research agents followed "Parallel Task Execution" above, spawned children, and returned "waiting" as their final answer. All children completed successfully but their results were orphaned. The parallel rule without a completion contract produces zombie tasks.

## Multi-Perspective Analysis

When a complex problem genuinely needs several perspectives, use the split role reviewers sequentially, or in pairs within the two-active bound: factual reviewer, senior engineer, security expert, consistency reviewer, redundancy checker. Never launch all five at once.
