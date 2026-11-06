# Workspace Credentials Overrides

> **SURFACE:** `#/workspace` operation `credentials` — `src/components/workspace/CredentialsView.tsx`

Public credential-index metadata only. The view renders `workspace.credentials` as exported by the
safe index; it never reads, derives or displays secret values.

## Layout

1. Page heading `Credentials` + `Public credential-index metadata only.`
2. KPI strip (`.kpi-3`; 2-up ≤ 560px view container).
3. `Exported credential index` panel — table, empty state or unavailable state in the same panel.

## Widget inventory

| Widget | Data source | Derivation | Visual | Text equivalent / truthful state |
|--------|-------------|------------|--------|----------------------------------|
| Index state KPI | `credentials.state`, `reason` | — | green/red tile | `Available` / `Unavailable` + reason |
| Exported entries KPI | `counts.credentials` | — | — | count or `Unavailable` |
| Generated at KPI | `credentials.generatedAt` | — | — | short date; full timestamp detail; `Unavailable` |
| Field count | `entries` | `recordColumns` ∩ `CREDENTIAL_FIELDS` | panel-aside `Badge` | `n fields` |
| Entries table | `entries` | closed allowlist `CREDENTIAL_FIELDS` (`id`, `severity`, `operation`, `credential_kind`, in that order, only those present), `keyed` (by `id` when string, else by allowlisted values) | `.data-table`, `Clip` cells | header and cell full text via `Clip`; absent key → `Not present`; null → `Unavailable` |

## Page-specific rules

- Any other field in the index is never rendered; a foot note states how many undeclared fields were withheld (count only).
- KPI `Unavailable` values use the muted KPI treatment; `Generated at` shows no detail when unknown.
- Unavailable: red `Unavailable` badge + producer reason inside the panel. Empty: `The safe index contains no entries.`
- The table scrolls inside `.table-scroll` (`min(65dvh,640px)`, horizontal when columns exceed ~150px each).
