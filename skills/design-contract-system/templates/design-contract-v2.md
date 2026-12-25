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
  tabularNumbers: true
  tableCellMinPx: 13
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

## States Matrix (10 Mandatory)
All dynamic pages must implement the 10 system states declared in frontmatter `states.*`: `loading`, `empty`, `noSearchResult`, `error`, `offline`, `slowNetwork`, `permissionDenied`, `sessionExpired`, `formValidation`, and `success`.

## Data Visualization
Categorical series (`dataViz.categorical.*`) remain strictly separated from business severity tokens (`dataViz.severity.*`). Structural frame tokens (`grid`, `axis`, `axisLabel`, `track`) stay neutral.

## Page Contract
Each section declares its component dependencies, active pattern skills (for example `data-table-ux`), and consumed semantic tokens so automated gates and AMEND impact analysis remain deterministic.

## Do's and Don'ts
- **Do** reference semantic tokens (`$colors.surface`, `$spacing.density.default`) and keep row dividers hairline subtle.
- **Don't** hardcode arbitrary hex colors, shrink text below `tableCellMinPx` to fake density, or bypass the 10 mandatory states.
