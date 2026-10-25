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
| Count | `workspace.rules` | `ruleDistribution` | panel-aside `Badge` | `n rules` |
| Distribution | `workspace.rules` | `ruleDistribution` | per-scope `StackedBar` (shared scale) + legend | totals per scope; legend totals |
| Rule list | `workspace.rules` | `keyed` | `.catalog-row` | id, path, scope (+ workspace id), enforcement badge, load chip, `Read`, applicability/metadata disclosure, diagnostics |

## Overrides

- `catalog-page`: the list is not internally bounded; the main content area is the only scroll
  container (same as the retired page list), so there is no nested scroll at any width.
- `data-testid="rules-list"` stays on the list.
