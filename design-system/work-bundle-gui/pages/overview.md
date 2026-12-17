# Workspace Overview Overrides

> **SURFACE:** `#/workspace` operation `overview` — `src/components/workspace/Overview.tsx`

## Layout (`.workspace-view`, 20px gaps)

1. Page heading — workspace slug (`h1`) + copyable mono workspace id.
2. KPI strip — four tiles (`.kpi-4`; 2-up ≤ 860px view container).
3. `.overview-grid` — Source repositories (1.7fr) | Specification state (1fr); stacked ≤ 860px.
4. Workspace metadata — full key/value panel and safe project.yaml disclosure, moved out of the common sidebar.
5. Observation diagnostics — closed `.disclosure` (only when diagnostics exist).

## Widget inventory

| Widget | Data source | Derivation | Visual | Text equivalent / truthful state |
|--------|-------------|------------|--------|----------------------------------|
| Specifications KPI | `counts.specifications`, `specificationCounts.active` | — | — | count; `n in the active folder` or `Folder counts unavailable` |
| Curated notes KPI | `counts.notes` | — | — | count or `Unavailable` |
| Visible rules KPI | `counts.rules`, `rules` | `ruleDistribution` | thin `StackedBar` must/should/other | count; enforcement split and bar only when the listed rules equal the count |
| Visible skills KPI | `counts.skills`, `skills` | `skillDistribution` | thin `StackedBar` global/workspace | count; `Connected: <harness> · n global · m workspace` or `n global · m workspace` when the listed skills match the count (with bar), mode label otherwise, or `Skills unavailable` / `Unavailable` |
| Source repositories | `repositories` | `repositoryState` | `RepositoryHealth` in panel aside; per-row state `Badge` | id; `Working tree:` Clean / Changes present / Working tree state unavailable, or `Unavailable` + reason; branch and HEAD as mono `Copyable`; latest commit `Clip` (subject · repository · full time) + short date |
| Specification state | `specificationCounts` | — | `Ring` (active of total) + `StackedBar` with legend | active of total; per-folder counts in legend; `Unavailable` state; `Explore specifications` action in the panel foot |

## Page-specific rules

- Repository list is bounded at `min(50dvh,440px)`; rows keep registry order and repository id keys.
- The `Explore specifications` action navigates exactly as before (`operation: 'specifications'`).
- Repository ID, branch/ref and full HEAD have individual copy controls; the repository navigation
  button remains independent. Missing branch/HEAD stay `Unavailable` without a copy action.
- Authored updates are available in Agenda → Sprints and sprint-group details; Overview does not
  mount the history reader.

## Repository inventory metric

`RepositoryInventoryMetric` renders one `.repo-inventory` line per repository row, spanning both columns below the latest commit: `GitBranch` icon + parts, e.g. `5 checkouts · 6 branches · 1 with changes · 3 unattributed`. Live rows use `liveMetricParts(counts)` from the Git summary; the DEV-only preview (`#/preview/repository`) uses `inventoryMetricParts` on fixtures.

- Known zero parts are omitted; an empty inventory reads `No branches or checkouts`; an unavailable repository reads `Inventory unavailable` and a pending summary `Reading inventory…` (muted).
- A part that is not a usable number (unavailable, or a partial lower bound of 0) reads as words, muted: `Checkouts unavailable`, `Changes unavailable`. Attribution is never loaded for Overview, so the unattributed part reads `Attribution not loaded`, muted. A partial lower bound above zero reads `N+`.
- `with changes` uses the amber foreground; the other numeric parts stay neutral. See `pages/repository.md` for the derivations.
- When the line wraps, parts never split internally and the icon stays in the first line; a separator that would lead a wrapped line is clipped.

## Repository row layout

- `.repo-list` owns the two columns (`max-content` identity | remaining facts); each `.repo-row` is a `subgrid`, so Branch/HEAD align across rows. ≤ 560px the list is one column.
- Row order: identity | Branch/HEAD, then the latest commit, then the inventory metric (both full width). The metric never sits between identity and facts.
- Identity is one line: the repository name as a plain link-style button (no raised fill or border, trailing `ChevronRight`, accent on hover; accessible name adds `open branches and worktrees`) followed by the state `Badge`. A long name truncates; the badge never wraps under it.
