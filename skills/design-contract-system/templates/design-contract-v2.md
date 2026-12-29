---
version: "2.0.0-alpha.1"
contractId: "project-slug"
name: "Project Display Name"
theme:
  defaultMode: "light"
  modes: ["light", "dark"]
colors:
  canvas:
    light: "#F8FAFC"
    dark: "#0B1120"
  surface:
    light: "#FFFFFF"
    dark: "#111827"
  surfaceSubdued:
    light: "#F1F5F9"
    dark: "#1E293B"
  surfaceHover:
    light: "#F8FAFC"
    dark: "#1E293B"
  borderSubtle:
    light: "#E2E8F0"
    dark: "#334155"
  borderStrong:
    light: "#94A3B8"
    dark: "#475569"
  textStrong:
    light: "#0F172A"
    dark: "#F8FAFC"
  textDefault:
    light: "#334155"
    dark: "#E2E8F0"
  textMuted:
    light: "#64748B"
    dark: "#94A3B8"
  primary:
    light: "#1D4ED8"
    dark: "#3B82F6"
  primaryFg:
    light: "#FFFFFF"
    dark: "#FFFFFF"
  accent:
    light: "#0284C7"
    dark: "#38BDF8"
  successBg:
    light: "#DCFCE7"
    dark: "#14532D"
  successFg:
    light: "#166534"
    dark: "#BBF7D0"
  warningBg:
    light: "#FEF3C7"
    dark: "#78350F"
  warningFg:
    light: "#92400E"
    dark: "#FDE68A"
  dangerBg:
    light: "#FEE2E2"
    dark: "#7F1D1D"
  dangerFg:
    light: "#991B1B"
    dark: "#FECACA"
  neutralBg:
    light: "#F1F5F9"
    dark: "#334155"
  neutralFg:
    light: "#475569"
    dark: "#CBD5E1"
typography:
  families:
    sans: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
    mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace"
  surfaceProfile: "app-dashboard"
  minFontSizePx: 12
  bodyMinPx: 14
  tabularNumbers: true
  tableCellMinPx: 13
  roles:
    pageTitle: "$typography.scale.display"
    sectionHeading: "$typography.scale.heading"
    kpiHero: "$typography.scale.display"
    statValue: "$typography.scale.heading"
    body: "$typography.scale.body"
    tableCell: "$typography.scale.tableCell"
    meta: "$typography.scale.caption"
  scale:
    display:
      size: "28px"
      lineHeight: "36px"
      weight: 600
    heading:
      size: "20px"
      lineHeight: "28px"
      weight: 600
    body:
      size: "14px"
      lineHeight: "20px"
      weight: 400
    tableCell:
      size: "14px"
      lineHeight: "20px"
      weight: 400
    caption:
      size: "12px"
      lineHeight: "16px"
      weight: 500
rounded:
  control: "8px"
  panel: "12px"
  overlay: "16px"
  pill: "9999px"
spacing:
  gridBasePx: 4
  scale:
    xs: "4px"
    sm: "8px"
    md: "12px"
    lg: "16px"
    xl: "24px"
    xxl: "32px"
  density:
    compact: "40px"
    default: "48px"
    comfortable: "56px"
components:
  buttonPrimary:
    bg: "$colors.primary"
    fg: "$colors.primaryFg"
    radius: "$rounded.control"
    paddingX: "$spacing.scale.lg"
  card:
    bg: "$colors.surface"
    border: "$colors.borderSubtle"
    radius: "$rounded.panel"
    padding: "$spacing.scale.lg"
  dataTable:
    surface: "$colors.surface"
    headerBg: "$colors.surfaceSubdued"
    rowHoverBg: "$colors.surfaceHover"
    divider: "$colors.borderSubtle"
    radius: "$rounded.panel"
    cellTypography: "$typography.scale.tableCell"
    rowHeightCompact: "$spacing.density.compact"
    rowHeightDefault: "$spacing.density.default"
    rowHeightComfortable: "$spacing.density.comfortable"
states:
  loading:
    pattern: "Dimension-matched skeleton rows at active density"
    tokens: ["$colors.surfaceSubdued", "$rounded.control"]
  empty:
    pattern: "Centered guidance card with icon, headline, and primary CTA"
    tokens: ["$colors.surface", "$colors.textMuted", "$colors.primary"]
  noSearchResult:
    pattern: "Distinct filter-empty view with single-click Clear Filters button"
    tokens: ["$colors.surface", "$colors.textDefault", "$colors.borderStrong"]
  error:
    pattern: "Inline danger banner with human summary and Retry CTA"
    tokens: ["$colors.dangerBg", "$colors.dangerFg", "$rounded.panel"]
  offline:
    pattern: "Sticky warning banner preserving draft inputs"
    tokens: ["$colors.warningBg", "$colors.warningFg"]
  slowNetwork:
    pattern: "Top-edge subtle progress bar after 1500ms threshold"
    tokens: ["$colors.accent"]
  permissionDenied:
    pattern: "Explicit access restricted card stating required role"
    tokens: ["$colors.surfaceSubdued", "$colors.textMuted"]
  sessionExpired:
    pattern: "Re-authentication modal preserving scroll position and drafts"
    tokens: ["$colors.surface", "$rounded.overlay"]
  formValidation:
    pattern: "Inline per-field validation on blur/submit plus summary banner when >3 errors"
    tokens: ["$colors.dangerFg", "$colors.borderSubtle"]
  success:
    pattern: "Top-right auto-dismiss toast (4000ms) or receipt confirmation"
    tokens: ["$colors.successBg", "$colors.successFg", "$rounded.control"]
dataViz:
  categorical:
    series1: "#2563EB"
    series2: "#7C3AED"
    series3: "#0891B2"
    series4: "#DB2777"
  severity:
    success: "$colors.successFg"
    warning: "$colors.warningFg"
    danger: "$colors.dangerFg"
    neutral: "$colors.neutralFg"
  structural:
    grid: "$colors.borderSubtle"
    axis: "$colors.borderStrong"
    axisLabel: "$colors.textMuted"
    track: "$colors.surfaceSubdued"
pageContract:
  breakpoints:
    mobile: "375px"
    tablet: "768px"
    desktop: "1440px"
  sections:
    - id: "primary-data-view"
      patternSkills: ["data-table-ux"]
      components: ["card", "dataTable", "buttonPrimary"]
      tokens: ["$colors.canvas", "$colors.surface", "$spacing.density.default"]
---

# [Project Display Name] — Design Contract (v2)

## Overview
- Single machine-validated source of truth combining structured token frontmatter with ECC-OPL operational design contracts.
- Hardcoded visual hex values and undeclared spacing/radius values are prohibited in application UI code.

## Tokens & Roles
- Colors are selected by semantic role (`$colors.*`), never raw palette names.
- Numbers in financial or operational tables use tabular figures (`font-variant-numeric: tabular-nums`).
- Density presets (`compact: 40px`, `default: 48px`, `comfortable: 56px`) govern row rhythm without shrinking body font size.
- Set `typography.surfaceProfile` to `"app-dashboard"` (`bodyMinPx: 14`) or `"landing-editorial"` (`bodyMinPx: 16`). Hard visible floor `minFontSizePx: 12` applies to both profiles.

### Role-Bound Font Sizes
| Role | Default (`app-dashboard`) | `landing-editorial` | Usage Guardrail |
| --- | --- | --- | --- |
| `pageTitle` | `28px` / `36px` / `600` | `32px–40px` / `1.15` / `600` | Single primary page heading (`h1`) |
| `sectionHeading` | `20px` / `28px` / `600` | `24px–25px` / `1.2` / `600` | Card/section headings (`h2`/`h3`) |
| `kpiHero` | `28px` / `36px` / `600` | `32px+` / `1.15` / `600` | Primary KPI figure with `tabular-nums` |
| `statValue` | `20px` / `28px` / `600` | `20px–24px` / `1.2` / `600` | Secondary metric readout with `tabular-nums` |
| `body` | `14px` / `20px` / `400` | `16px` / `24px` / `400` | Prose, descriptions, alerts, subtitles, sidebar labels (`>= 13–14px` dashboard, `>= 16px` editorial) |
| `tableCell` | `13px–14px` / `20px` / `400` | `14px` / `20px` / `400` | Dense table cells (`>= tableCellMinPx`) |
| `meta` | `12px` / `16px` / `500` | `12px` / `16px` / `500` | Short tags, badges, table headers, 1–2 word timestamps only — never sentences; `10–11px` is forbidden |

### Canonical Token File Binding
- Derive `DESIGN.md` into **1 canonical token file** per project (for example `tokens.css`, `design-tokens.css`, or a `:root` / `@theme` block inside `globals.css` / `app.css`).
- Expose role-bound CSS custom properties mapped 1:1 from `DESIGN.md`:
  - Typography roles: `--text-page-title`, `--text-section-heading`, `--text-kpi-hero`, `--text-stat-value`, `--text-body`, `--text-table-cell`, `--text-meta` (with matching `--leading-*` tokens).
  - Color roles: `--color-*` semantic tokens for canvas, surface, border, text, primary, accent, and status tones.
- UI components must consume those tokens via CSS variables or mapped utility classes — **never** write arbitrary font sizes (`text-[11px]`, `text-[14px]`, `fontSize: '12px'`) or raw hex colors (`bg-[#...]`, `color: #...`) directly in component files.

## States Matrix (10 Mandatory)
All dynamic pages must implement the 10 system states declared in frontmatter `states.*`: `loading`, `empty`, `noSearchResult`, `error`, `offline`, `slowNetwork`, `permissionDenied`, `sessionExpired`, `formValidation`, and `success`.

## Data Visualization
Categorical series (`dataViz.categorical.*`) remain strictly separated from business severity tokens (`dataViz.severity.*`). Structural frame tokens (`grid`, `axis`, `axisLabel`, `track`) stay neutral.

## Page Contract
Each section declares its component dependencies, active pattern skills (for example `data-table-ux`), and consumed semantic tokens so automated gates and AMEND impact analysis remain deterministic.

## Do's and Don'ts
- **Do** reference semantic tokens (`$colors.surface`, `$spacing.density.default`) and keep row dividers hairline subtle.
- **Don't** hardcode arbitrary hex colors, shrink text below `minFontSizePx` (`12px`) / `tableCellMinPx` (`13px`) or use `10–11px` to fake density, treat sentences/alerts as `caption`/`meta`, or bypass the 10 mandatory states.
