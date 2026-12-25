---
version: "2.0.0"
contractId: "ledger-lite"
name: "LedgerLite Invoice Operations"
theme:
  defaultMode: "light"
  modes: ["light", "dark"]
colors:
  canvas:
    light: "#F8F9FB"
    dark: "#0E1116"
  surface:
    light: "#FFFFFF"
    dark: "#161B22"
  surfaceSubdued:
    light: "#F3F5F8"
    dark: "#1F2630"
  surfaceHover:
    light: "#F1F5F9"
    dark: "#212A36"
  borderSubtle:
    light: "#E5E7EB"
    dark: "#30363D"
  borderStrong:
    light: "#9CA3AF"
    dark: "#484F58"
  textStrong:
    light: "#111827"
    dark: "#F3F4F6"
  textDefault:
    light: "#374151"
    dark: "#D1D5DB"
  textMuted:
    light: "#6B7280"
    dark: "#9CA3AF"
  primary:
    light: "#1E40AF"
    dark: "#3B82F6"
  primaryFg:
    light: "#FFFFFF"
    dark: "#FFFFFF"
  accent:
    light: "#0369A1"
    dark: "#38BDF8"
  successBg:
    light: "#DCFCE7"
    dark: "#14532D"
  successFg:
    light: "#166534"
    dark: "#86EFAC"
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
    dark: "#FCA5A5"
  neutralBg:
    light: "#F3F4F6"
    dark: "#374151"
  neutralFg:
    light: "#4B5563"
    dark: "#D1D5DB"
typography:
  families:
    sans: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
    mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace"
  tabularNumbers: true
  tableCellMinPx: 13
  scale:
    pageTitle:
      size: "24px"
      lineHeight: "32px"
      weight: 600
    sectionTitle:
      size: "16px"
      lineHeight: "24px"
      weight: 600
    body:
      size: "14px"
      lineHeight: "20px"
      weight: 400
    tableCell:
      size: "14px"
      lineHeight: "20px"
      weight: 400
    tableHeader:
      size: "13px"
      lineHeight: "18px"
      weight: 600
    badge:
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
  invoiceTable:
    surface: "$colors.surface"
    headerBg: "$colors.surfaceSubdued"
    rowHoverBg: "$colors.surfaceHover"
    divider: "$colors.borderSubtle"
    radius: "$rounded.panel"
    headerTypography: "$typography.scale.tableHeader"
    cellTypography: "$typography.scale.tableCell"
    rowHeightCompact: "$spacing.density.compact"
    rowHeightDefault: "$spacing.density.default"
    rowHeightComfortable: "$spacing.density.comfortable"
  statusBadge:
    radius: "$rounded.pill"
    typography: "$typography.scale.badge"
    paidBg: "$colors.successBg"
    paidFg: "$colors.successFg"
    pendingBg: "$colors.warningBg"
    pendingFg: "$colors.warningFg"
    overdueBg: "$colors.dangerBg"
    overdueFg: "$colors.dangerFg"
    draftBg: "$colors.neutralBg"
    draftFg: "$colors.neutralFg"
  primaryButton:
    bg: "$colors.primary"
    fg: "$colors.primaryFg"
    radius: "$rounded.control"
    paddingX: "$spacing.scale.lg"
states:
  loading:
    pattern: "8 skeleton rows rendered at active table density (48px default)"
    tokens: ["$colors.surfaceSubdued", "$rounded.control"]
  empty:
    pattern: "First-time empty ledger card with Create Invoice CTA"
    tokens: ["$colors.surface", "$colors.textMuted", "$colors.primary"]
  noSearchResult:
    pattern: "No invoices match query with Clear Filters button"
    tokens: ["$colors.surface", "$colors.textDefault", "$colors.borderStrong"]
  error:
    pattern: "Inline ledger fetch failure alert with Retry button"
    tokens: ["$colors.dangerBg", "$colors.dangerFg", "$rounded.panel"]
  offline:
    pattern: "Sticky top offline indicator preserving pending invoice filters"
    tokens: ["$colors.warningBg", "$colors.warningFg"]
  slowNetwork:
    pattern: "Subtle 2px accent progress bar after 1500ms latency"
    tokens: ["$colors.accent"]
  permissionDenied:
    pattern: "Finance Viewer role required notice with Request Access action"
    tokens: ["$colors.surfaceSubdued", "$colors.textMuted"]
  sessionExpired:
    pattern: "Re-auth modal preserving scroll offset and unsaved draft"
    tokens: ["$colors.surface", "$rounded.overlay"]
  formValidation:
    pattern: "Per-field invoice validation on blur/submit with summary above >3 errors"
    tokens: ["$colors.dangerFg", "$colors.borderSubtle"]
  success:
    pattern: "Top-right 4s toast confirming invoice export or settlement"
    tokens: ["$colors.successBg", "$colors.successFg", "$rounded.control"]
dataViz:
  categorical:
    billed: "#2563EB"
    collected: "#7C3AED"
    scheduled: "#0891B2"
  severity:
    paid: "$colors.successFg"
    pending: "$colors.warningFg"
    overdue: "$colors.dangerFg"
    draft: "$colors.neutralFg"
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
    - id: "invoice-kpi-summary"
      components: ["statusBadge"]
      tokens: ["$colors.surface", "$colors.textStrong", "$spacing.scale.lg"]
    - id: "invoice-ledger-table"
      patternSkills: ["data-table-ux"]
      components: ["invoiceTable", "statusBadge", "primaryButton"]
      tokens: ["$colors.surface", "$colors.borderSubtle", "$spacing.density.default"]
---

# LedgerLite Invoice Operations — Design Contract

## Overview
LedgerLite is a compact accounts-receivable workbench focused on rapid invoice scanning, accurate currency comparison, and zero-noise row actions.

## Tokens & Roles
- Surface hierarchy uses `$colors.canvas` behind `$colors.surface` panels separated by 1px `$colors.borderSubtle` hairlines.
- Monetary amounts and quantities enforce right-alignment and `tabular-nums` (`typography.tabularNumbers: true`).
- Table density switches cleanly between `compact` (`40px`), `default` (`48px`), and `comfortable` (`56px`) without reducing font size below `13px`.

## States Matrix (10 Mandatory)
Every operational list in LedgerLite handles all 10 mandatory system states declared in frontmatter `states.*`, with skeleton row heights matched to the active table density.

## Data Visualization
Receivable cash-flow charts use `dataViz.categorical.*` (`billed`, `collected`, `scheduled`) distinct from invoice severity colors (`paid`, `pending`, `overdue`, `draft`).

## Page Contract
The primary `invoice-ledger-table` section binds to pattern skill `data-table-ux` and consumes `$colors.surface`, `$colors.borderSubtle`, and `$spacing.density.default`.

## Do's and Don'ts
- **Do** show `—` for missing due dates or PO references, keep sticky headers opaque, and expose sort controls via real `<button>` elements with `aria-sort`.
- **Don't** apply default zebra stripes, truncate monetary values, or display edit/delete icons permanently on every row.
