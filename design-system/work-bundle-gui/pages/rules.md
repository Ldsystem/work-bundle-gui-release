# Workspace Rules Overrides

> **SURFACE:** `#/workspace` operation `rules` — `src/components/workspace/RulesView.tsx`

## Layout

1. Page heading `Rules`.
2. `RulePanel` (title `Visible rules`, class `catalog-page`) — the single rule-list implementation,
   shared with the Dashboard (`pages/dashboard.md`).
3. Observation diagnostics — closed `.disclosure`.

## Widget inventory

| Widget | Data source | Derivation | Visual | Text equivalent |
|--------|-------------|------------|--------|-----------------|
| Count | filtered visible rules | `ruleDistribution` | panel-aside `Badge` | `n rules` |
| Distribution | filtered visible rules | `ruleDistribution` | per-scope `StackedBar` (shared scale) + legend | totals per scope; legend totals |
| Rule list | filtered visible rules | `keyed` | `.catalog-row` | copyable id and path, scope/workspace name filter buttons, enforcement badge, load chip, `Read`, applicability/metadata disclosure, diagnostics |

## Overrides

- `catalog-page`: the list is not internally bounded; the main content area is the only scroll
  container (same as the retired page list), so there is no nested scroll at any width.
- `data-testid="rules-list"` stays on the list.

## Local filtering and identity

- Scope and workspace labels are separate native filter buttons. Workspace labels use the
  observed workspace name, then slug; the workspace ID remains the filter identity (and is the
  fallback only when no readable observation is available).
- Each catalog keeps one optional `scope` and one optional `workspaceId` filter. They combine
  with AND. Active values appear as closable chips in the panel header beside the count;
  removing a chip clears only that field. Header chips wrap and preserve keyboard access.
- Counts, distribution bars, legend and rows describe the same filtered set. A zero-result
  filter state says `No rules match these filters.` and provides `Clear filters`.
- Dashboard and Rules use the same `RulePanel`. Filters stay local to the mounted catalog;
  changing the selected workspace starts that workspace's catalog with no filters.
- Rule ID and file path each have a sibling copy action for their complete raw value. Copy
  actions remain outside scope/workspace filter buttons and do not change filter state.
- Duplicate identity diagnostics compare enabled toolkit/global/workspace scopes within each
  workspace. Equal local IDs in different workspaces are independent. Shared-scope rules
  still warn when colliding with a local rule; dashboard aggregation keeps one warning per row.
