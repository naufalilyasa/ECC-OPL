---
description: Design, systematize, and polish typography across brand selection (ux-typography), token scaling (typography-system), and craft rendering (better-typography)
argument-hint: "[--inspect | --fix | brief or brand description]"
---

# Typography Pipeline Command

Orchestrates complete web and product typography in three sequential stages:
1. **Discovery & Pairing (`ux-typography`)** — Typeface selection tied to brand personality, content type, and visual hierarchy.
2. **System & Tokens (`typography-system`)** — Mathematical modular type scales, CSS tokens, Google Fonts integration, and fluid scaling.
3. **Craft & Rendering (`better-typography`)** — Precise text rendering, line measure (45–75ch), text wrapping, tabular numbers, iOS zoom prevention, and punctuation polish.

**User Arguments**: $ARGUMENTS

## Lifecycle Modes (V2.0)

Resolve the mode explicitly; do not silently re-decide fonts after design freeze:

- **DESIGN** — pre-freeze pairing and scale selection (Stages 1–3 below). Permitted only while the contract is unfrozen.
- **VERIFY** — default once the design contract is frozen. Read-only: compare live computed `font-family`, weight, line-height, wrap, and tabular figures against the contract; report `TYPOGRAPHY_MISMATCH` on drift without editing any file.
- **AMEND** — formal contract amendment that invalidates dependent approvals; requires the same exact-diff approval as any contract change.

Post-freeze, a DESIGN/redesign request is refused with `MUTATION_BLOCKED: contract is frozen`. Do not re-select typefaces mid-port.

## Pipeline Stages (DB-DEC02 ordering)

The taste engine proposes **visual direction** before freeze. Typography DESIGN
owns font selection and role mapping. After the owner freezes the design contract,
the approved `TYPOGRAPHY-MAP` and design contract are authoritative. Porting uses
VERIFY only; AMEND requires explicit owner approval. The taste engine never
overrides approved typography.

```
Stage 0: Taste engine proposes visual direction (pre-freeze proposal only)
       ↓
Stage 1: Brand & Pairing (ux-typography) — DESIGN owns font selection / role mapping
       ↓
Stage 2: Tokens & Responsive Scale (typography-system) -> frozen TYPOGRAPHY-MAP.md
       ↓
Stage 3: Rendering Craft & Polish (better-typography)
       ↓
Post-freeze: VERIFY against TYPOGRAPHY-MAP (default). No redesign. AMEND = approved exact diff.
```

### Stage 1: Brand Discovery & Typeface Pairing (`ux-typography`)

1. **Analyze Context & Persona**:
   - Infer audience and product category (e.g. enterprise B2B, creative studio, consumer mobile, data-heavy dashboard).
   - Define brand character (e.g. authoritative, friendly, technical, luxury).
   - Determine density requirements: high-density UI requires compact sans with neutral x-height; editorial requires generous tracking and serif contrast.

2. **Select Typeface & Pairing**:
   - Select heading font (brand personality carrier) and body font (legibility floor).
   - Maximum 2 font families (3rd allowed only for code/mono).
   - Pair by deliberate contrast (e.g. Serif + Sans, Geometric + Humanist) or superfamily. Never pair two near-identical sans-serifs.

### Stage 2: System Architecture & Tokens (`typography-system`)

1. **Establish Modular Scale**:
   - Base size: 16px default for web; 14px for high-density desktop dashboards.
   - Modular ratio: Major Second (1.125) for compact UI, Minor Third (1.20) for mobile/cards, Major Third (1.25) for general SaaS, Perfect Fourth (1.333) for editorial.
2. **Define Role Tokens**:
   - Map roles: Display (`--text-display`), H1–H4, Body-lg, Body (`--text-body`), Caption, Overline/Badge, Code.
   - Calculate line-height: inverse to size (Display = 1.05–1.15; Body = 1.4–1.6; Caption = 1.3).
   - Set tracking (letter-spacing): negative for large headings (`-0.02em` to `-0.04em`), positive for small uppercase labels (`0.05em` to `0.1em`).
3. **Deliver Code-Ready Tokens**:
   - Generate CSS variables (`:root`) or Tailwind theme extensions (`theme.extend.fontSize`, `theme.extend.fontFamily`).
   - Use `clamp()` for responsive fluid typography instead of viewport units alone.

### Stage 3: Craft & Rendering Polish (`better-typography`)

1. **Line Measure & Structure**:
   - Cap prose reading width at `45ch` to `75ch` (`max-width: 65ch`).
   - Align text to `text-align: start` (left for LTR). Never use `justify` in application UI.
2. **Modern Text Wrapping**:
   - Apply `text-wrap: balance` to headings, titles, and callouts (under 6 lines).
   - Apply `text-wrap: pretty` to body text and paragraphs to eliminate single-word orphans.
   - Use `overflow-wrap: break-word` on dynamic user content and links.
3. **Data & Component Typography**:
   - Add `font-variant-numeric: tabular-nums` (Tailwind: `tabular-nums`) on prices, counters, timestamps, timers, and data tables.
   - Ensure form inputs use at least `16px` font size on mobile viewports to prevent iOS auto-zoom.
   - Punctuation hygiene: convert straight quotes to smart quotes, hyphens to proper en-dashes (`–`) for ranges and em-dashes (`—`) for parenthetical thoughts, and `...` to true ellipsis (`…`).

## Output Deliverables

**Design root.** Deliverables written as files land under `DESIGN_ROOT` — `docs/design` standalone,
`.ecc-opl/work-items/<ITEM>/design` when a work item is bound (`.ecc-opl/active` names a live item
and neither `--standalone` nor `ECC_OPL_STANDALONE=1` is set). `TYPOGRAPHY-MAP.md` and any
`contracts/` updates follow the same root. Chat-only output is unchanged in both modes. Binding
refuses a `closed` or `deferred` item; resume it only through the explicit owner-directed
`reopen --id <id>`.

On completion of a bound run (pass, fail, or blocked), resolve the work-item helper:

```bash
# ecc-discovery: WI scripts/lib/work-item/work-item.js
WI=$(node -e "const p=require('path'),f=require('fs'),a=process.argv,r=(function commandLocations(e, home, p) { const dir = value => { const s = (value || '').trim(); return s && p.resolve(s === '~' ? home : s.startsWith('~/') ? p.join(home, s.slice(2)) : s); }; return { plugin: dir(e.CLAUDE_PLUGIN_ROOT), explicit: dir(e.ECC_COMMAND_ROOT), global: dir(e.OPENCODE_CONFIG_DIR) || p.join(dir(e.XDG_CONFIG_HOME) || p.join(home, '.config'), 'opencode'), claude: dir(e.CLAUDE_CONFIG_DIR) || p.join(home, '.claude'), agy: p.resolve('.agents'), }; })(process.env,require('os').homedir(),p),file=function containedCommandFile(root, relative, f, p) { const file = p.join(root, relative); if (!f.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null; const resolved = f.realpathSync(file); const offset = p.relative(f.realpathSync(root), resolved); return offset && offset !== '..' && !offset.startsWith('..' + p.sep) && !p.isAbsolute(offset) ? resolved : null; };for(const [kind,root] of (function commandCandidates(roots, runtime, p) { if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]]; if (roots.explicit) { const kind = p.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout'; return [[kind, roots.explicit]]; } if (runtime === 'antigravity-cli') return [['agy', roots.agy]]; return [['global', roots.global], ['claude', roots.claude]]; })(r,a[2],p)){const m=file(root,'scripts/lib/resolve-ecc-root.js',f,p);if(!m)continue;const resolve=require(m).resolveCommandCapability;if(typeof resolve!=='function')continue;const result=resolve(a[3],a[2],root,kind);if(result){process.stdout.write(result);break}}" -- ecc-command opencode scripts/lib/work-item/work-item.js)
```

Append exactly one event with the same explicit identity:
`node "$WI" append --id <ITEM> --workflow typography --artifact design --path <repository-relative design artifact> --outcome <pass|fail|blocked>`. Standalone mode writes no timeline
event. The append is a record, not a gate or an approval.

1. **Typography Blueprint**:
   - Brand archetype & selected font families (heading, body, mono).
   - Modular type scale table (role, size, line-height, letter-spacing, font-weight).
2. **Implementation Tokens**:
   - CSS variables block (`:root { ... }`) or `tailwind.config.js` snippet.
   - Google Fonts or webfont `@import` / `<link>` tags.
3. **Craft Checklist**:
   - Verification of `text-wrap: balance/pretty`, tabular numbers, line lengths, and mobile input sizing.
