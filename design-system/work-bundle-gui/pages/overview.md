# Workspace Overview Overrides

> **SURFACE:** `#/workspace` operation `overview` — `src/components/workspace/Overview.tsx`

## Layout (`.workspace-view`, 20px gaps)

1. Page heading — workspace slug (`h1`) + mono workspace id.
2. KPI strip — four tiles (`.kpi-4`; 2-up ≤ 860px view container).
3. `.overview-grid` — Source repositories (1.7fr) | Specification state (1fr); stacked ≤ 860px.
4. `SprintTimeline` (unchanged component, same placement after the state panels).
5. Observation diagnostics — closed `.disclosure` (only when diagnostics exist).

## Widget inventory

| Widget | Data source | Derivation | Visual | Text equivalent / truthful state |
|--------|-------------|------------|--------|----------------------------------|
| Specifications KPI | `counts.specifications`, `specificationCounts.active` | — | — | count; `n in the active folder` or `Folder counts unavailable` |
| Curated notes KPI | `counts.notes` | — | — | count or `Unavailable` |
| Visible rules KPI | `counts.rules`, `rules` | `ruleDistribution` | thin `StackedBar` must/should/other | count; enforcement split and bar only when the listed rules equal the count |
| Credential index entries KPI | `counts.credentials`, `credentials` | — | — | count; `Generated <date>`, `Generation time unavailable` or `Index unavailable` |
| Source repositories | `repositories` | `repositoryState` | `RepositoryHealth` in panel aside; per-row state `Badge` | id; `Working tree:` Clean / Changes present / Working tree state unavailable, or `Unavailable` + reason; branch and HEAD as mono `Clip`; latest commit `Clip` (subject · repository · full time) + short date |
| Specification state | `specificationCounts` | — | `Ring` (active of total) + `StackedBar` with legend | active of total; per-folder counts in legend; `Unavailable` state; `Explore specifications` action in the panel foot |

## Page-specific rules

- Repository list is bounded at `min(50dvh,440px)`; rows keep registry order and repository id keys.
- The `Explore specifications` action navigates exactly as before (`operation: 'specifications'`).

## Proposed: repository inventory metric (stage 1, preview only)

Not yet on this surface. `RepositoryOverviewSample` renders the proposal in the development preview (`#/preview/repository`); the live `Overview.tsx` is unchanged until stage 2 supplies the observation contract.

- One `.repo-inventory` line per repository row, spanning both columns below the latest commit: `GitBranch` icon + `inventoryMetricText` parts, e.g. `5 checkouts · 6 branches · 1 with changes · 3 unattributed`.
- Zero parts are omitted; an empty inventory reads `No branches or checkouts`; an unavailable repository reads `Inventory unavailable` (muted), never zero counts.
- `with changes` uses the amber foreground; the other parts stay neutral. No tone is used for counts alone. See `pages/repository.md` for the derivations.
