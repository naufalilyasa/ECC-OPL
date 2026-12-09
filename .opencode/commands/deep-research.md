---
description: Entry point for deep research. Loads the canonical deep-research skill and supplies host adapters — the methodology lives in the skill, not here.
argument-hint: "<research-topic or question>"
---

# /deep-research

This command is an **entry point**, not a second methodology. The workflow —
grounding, clarify gate, plan, collection, evidence standard, gap register,
adversarial pass, report contract, prose policy, delivery — lives in the
`deep-research` skill and nowhere else.

## 1. Load the skill

Call the `skill` tool with `id: "deep-research"`.

- If the skill is available: follow it exactly. Do not paraphrase it from memory
  and do not add steps it does not contain.
- If it is not available: stop and report a configuration blocker — name the
  missing skill and the roots you checked. Do not run a remembered workflow.

## 2. Topic

The user's topic is the text appended after this file by the command template.
It may span multiple lines. Treat it as the complete query, once.

This file contains no argument placeholder, so the topic is not duplicated. Do
not re-read or re-expand an argument here.

## 3. Host adapters

Facts about this runtime that the skill cannot know. Everything else comes from
the skill.

| Capability | State in this environment |
|---|---|
| `explore` subagent | available; read-only + bash; foreground (blocks until it returns) |
| `docs-lookup` subagent | available; library/API docs via Context7 |
| `web_search_exa`, `web_fetch_exa` | available |
| `context7`, `grep_app`, `webfetch` | available |
| `firecrawl_*` | **not configured — do not call** |
| `humanizer-lint` | advisory only; resolve the installed analyzer before linting |

```bash
# ecc-discovery: LINTER skills/humanizer-lint/scripts/analyze.mjs
LINTER=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode skills/humanizer-lint/scripts/analyze.mjs)
```

When available, invoke `node "$LINTER" --stdin --lang auto --json`.

If a capability the skill asks for is missing, record it as a limitation and
continue with what exists.

## 4. Boundary

Research only. Do not change application code, dependencies, or configuration as
part of a research run. Save the report where the skill says to save it
(`docs/research/<topic-slug>.md` for an explicit `/deep-research` invocation).

**Bound work items.** When `.ecc-opl/active` names a work item (and neither
`--standalone` nor `ECC_OPL_STANDALONE=1` is set), save to
`.ecc-opl/work-items/<ITEM>/research/<topic-slug>.md` instead and append
`node "$WI" append --id <ITEM> --workflow deep-research --artifact research --path <report>`.
Resolve the item with `node "$WI" resolve` and pass that resolved ID explicitly via
`--id <ITEM>` — an omitted `--id` routes through the active pointer, so a stale or concurrent
pointer silently retargets the record.
```bash
# ecc-discovery: WI scripts/lib/work-item/work-item.js
WI=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/lib/work-item/work-item.js)
```

No bound item or no helper: keep
`docs/research/` — the standalone path is unchanged.

**Work-item artifact discipline.** Preserve this command's binding, authorization, lifecycle, and execution-mode contract. In bound mode, resolve and retain the exact work-item ID; authorized working drafts, evidence, and detailed reports belong in the work-item workspace or another location explicitly defined by this command. Never retarget artifact writes through a mutable active pointer after binding. In standalone mode, do not create, bind, reopen, or append to a work item merely to satisfy this convention. Read-only agents and external reviewers return findings to the origin; the authorized origin records evidence when required; delegation does not grant write authority. Project source, approved project definitions, and usage documentation may be changed only within the governing workflow's authorized scope and applicable publication or approval rules. Preserve command-specific storage and isolation exceptions; do not relocate artifacts merely to make their paths uniform. Recording an artifact does not constitute approval, verification, implementation authorization, or work-item closure. For this command: `bind` refuses a `closed` or `deferred` item and resuming one requires the explicit owner-directed `reopen --id <id>`; the mandatory boundary above ("research only") is unchanged, and a saved report is not approval or closure.

**PRD routing is deferred.** This command never writes PRDs. `/plan-prd` is not
registered in `.opencode/opencode.json`; a command body exists at
`.opencode/commands/plan-prd.md` (mirrored from the legacy root `commands/plan-prd.md`),
but until it is registered and the routing decision is made, treat `/plan-prd` as
unavailable from this command. Do not create `.ecc-opl/work-items/<id>/prd/` output
until that decision is made.

## 5. Hard stops

- Clarify gate: at most 2 questions.
- Search rounds: at most 2.
- Prose lint: advisory; it never blocks delivery.
- If a gap survives both rounds, report it as unverified instead of filling it.
