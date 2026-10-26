# Dashboard Overrides

> **SURFACE:** `#/dashboard` — `src/components/dashboard/Dashboard.tsx`
> Rules here override MASTER.md for the Dashboard view.

## Layout

Single column inside `main`, sections separated by 20px, in this fixed order:

1. Page heading — `Dashboard` + capture time (`snapshot.capturedAt`, full timestamp).
2. KPI strip — six tiles (6-up; 3-up ≤ 1080px container; 2-up ≤ 600px).
3. Workspaces — fleet rows, full width.
4. Specification activity — top row: fluid heatmap | 2×2 stat tiles. The heatmap column is capped at its square-cell maximum (`28px + --weeks × 33px`, `--weeks` set on `.activity-body`) and the stat column (`minmax(220px, 1fr)`) takes the remaining width, so wide screens widen the tiles instead of stretching cells or leaving a gap (`.activity-stats`, `grid-template-rows: 1fr 1fr`, stretched to the row and inset by the shared `--heat-month` + `--heat-gap` at the top and `--heat-scroll-pad` at the bottom, so its top meets the Mon row and its bottom meets the Sun row; dates sit on their own muted line); bottom row: `By workspace` bars across the full width in 2 column-major columns (all workspaces, no inner scroll). ≤ 900px container: heatmap, stats 2×2, bars in 1 column.
5. Invocations — surface share, then frequency | latency | failures (3 columns; 2+1 ≤ 1080px; 1 ≤ 600px).
6. Indexed rules | Indexed defects — side by side with equal height (stacked ≤ 900px container).
7. Supported contracts and observation diagnostics — closed `.disclosure`.

The right sidebar (clock, Quick Operations, workspace metadata) is shared shell (`pages/shell.md`).

## Widget inventory

| Widget | Data source | Derivation (`src/dashboard.ts`) | Visual | Text equivalent / truthful state |
|--------|-------------|----------------------------------|--------|----------------------------------|
| Workspaces KPI | `workspaces[].available` | `fleetSummary` | `Ring` | `available/total`; ring label |
| Active specifications KPI | `workspaces[].specificationCounts` | `fleetSummary` (null counts skipped, counted as missing) | thin `StackedBar` active/archived/superseded | value + `N total · k unavailable`; `Unavailable` when no counts |
| Curated notes KPI | `workspaces[].counts.notes` | `fleetSummary` | — | value or `Unavailable`; missing workspaces stated |
| Indexed rules KPI | `rules[].metadata.enforcement` | `ruleDistribution` | thin `StackedBar` must/should/other | `n must · n should · n other` |
| Indexed defects KPI | `defects[].lifecycle` | `defectDistribution` | thin `StackedBar` active/archived | `n active · n archived` |
| Invocations KPI | `invocations` | `invocationSummary` | neutral cyan tile; failures as a labelled `Badge` (red when > 0, muted at 0) | retained rows; `Failures listed: n` (`50+` when capped); sample-weighted mean latency; producer reason when unavailable |
| Fleet rows | `workspacesByRecentActivity(workspaces)` | `weeklyActivity` (26 ISO weeks ending in capture week) | health dots, `StackedBar`, `Sparkline` | slug + mono id; `n clean / with changes / state unavailable / unavailable`; counts line; sparkline label + total; latest spec and commit (`Clip` full text adds type/id/repo/sha/full time); notes; `Open workspace` |
| Activity heatmap | `workspaces[].activity` (`date_created`) | `activityCalendar(…, ACTIVITY_WEEKS, 'window')` (merged; the same 26 ISO weeks as the fleet sparklines, zero-filled across that explicit window, ends at capture day or later recorded date) | `Heatmap` (fluid square cells), `HeatmapLegend` | one `role="img"` summary label (range, total, active days, busiest day), per-cell pointer tooltip; provenance foot with range, active weeks, earlier, rejected and unavailable inputs |
| Activity summary | same | `calendarWeeks`, `activityContribution` | `.stat-grid`, `BarList` | created, active days, busiest day, busiest week (count + date); per-workspace totals in the range, largest first |
| Surface share | `invocations.frequency` | `invocationSummary.surfaces` | `StackedBar` + legend | legend labels + counts |
| Frequency | `invocations.frequency` | — (producer order) | `BarList` with surface `Chip` | command + count |
| Mean latency | `invocations.latency` | `latencyBySlowest`, `latencyBand` | `BarList` toned by band (MASTER latency scale), band legend once | `x ms · n samples`, slowest first; `Slow`/`Very slow` badges; `Unavailable` mean has no bar and sorts last |
| Failures | `invocations.failures` | `FAILURE_LIST_LIMIT` | compact timeline rows | surface/command, time, code chip, message (`Clip`) |
| Rule distribution | `rules` | `ruleDistribution` | per-scope `StackedBar` sharing one scale | totals per row; legend with totals |
| Rule list | `rules` | `keyed` | `.catalog-row` | id, path, scope (+workspace id), enforcement badge, load chip, `Read`, applicability/metadata disclosure, diagnostics |
| Defect distribution | `defects` | `defectDistribution` (numeric-aware severity order, undeclared last) | per-severity `StackedBar` active/archived | totals; legend; declared-status counts |
| Defect list | `defects` | `keyed`, `sharedValue` | `.catalog-row` | severity badge, id, deviation, index section, action; declared status per row only when it differs between defects, otherwise once in the distribution note (`… on all n defects`) |
| Contracts | `contracts`, `diagnostics` | — | chips | catalog id, family → schema, diagnostics |

## Page-specific rules

- Test hooks are stable: `data-testid` `rules-list`, `defects-list`, `failure-list` (and shell `workspace-console`).
- Reserved heights: fleet list `min(60dvh,560px)`, telemetry lists 300px (latency 276px below its
  legend), rules/defects panels `clamp(560px,78dvh,760px)` with flexing lists (stacked: content
  height, lists `min(60dvh,520px)`), invocation unavailable state uses `.panel-state` (96px), activity body ≥ 220px.
- The Rules list on the Dashboard is the same `RulePanel` used by the workspace Rules page.
- Workspaces keep registry identity as React key; order follows `workspacesByRecentActivity`.
  Unavailable workspaces stay in the list with a red `Unavailable` badge and reason in the row;
  unavailable repositories add a warning line under their row.
- Failures are the producer's 50 most recent rows: show `50 most recent` when capped and never
  derive a failure rate. Overall mean latency is weighted by `samples` (rows with numeric duration).
- The heatmap scroller opens at the latest week; padding cells outside the observed range are blank.
  Month labels keep 3 columns of spacing. No per-day text disclosure (user decision).
- Fleet and overview rows show the latest spec/commit date once, in the trailing `<time>`.
- No row-level repeated guidance: column captions and the specification legend appear once
  in the fleet header (column captions turn into per-cell labels only when rows wrap).
