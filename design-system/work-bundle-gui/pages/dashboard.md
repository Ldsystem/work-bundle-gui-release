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
| Invocations KPI | `invocations` | `invocationSummary` | neutral cyan tile; failures as a labelled `Badge` (red when > 0, muted at 0) | retained rows; `Failures listed: n` (`50+` when capped); overall median latency (`invocations.overall`, full window); producer reason when unavailable |
| Fleet rows | `workspacesByRecentActivity(workspaces)` | `weeklyActivity` (26 ISO weeks ending in capture week) | health dots, `StackedBar`, `Sparkline` | slug + mono id; `n clean / with changes / state unavailable / unavailable`; counts line; sparkline label + total; latest spec and commit (`Clip` full text adds type/id/repo/sha/full time); notes; `Open workspace` |
| Activity heatmap | `workspaces[].activity` (`date_created`) | `activityCalendar(…, ACTIVITY_WEEKS, 'window')` (merged; the same 26 ISO weeks as the fleet sparklines, zero-filled across that explicit window, ends at capture day or later recorded date) | `Heatmap` (fluid square cells), `HeatmapLegend` | one `role="img"` summary label (range, total, active days, busiest day), per-cell pointer tooltip; provenance foot with range, active weeks, earlier, rejected and unavailable inputs |
| Activity summary | same | `calendarWeeks`, `activityContribution` | `.stat-grid`, `BarList` | created, active days, busiest day, busiest week (count + date); per-workspace totals in the range, largest first |
| Surface share | `invocations.frequency` | `invocationSummary.surfaces` | `StackedBar` + legend | legend labels + counts |
| Frequency | `invocations.frequency` | — (producer order) | `BarList` with surface `Chip` | command + count |
| Latency range | `invocations.window`, `invocations.activity` | `timeExtent`, `activityBars`, `reconcileRange` (`src/timeRange.ts`) | `RangeSlider` over a daily histogram + readout row | three `role="slider"` parts with datetime `aria-valuetext`; readout `start → end`, duration chip, timed samples in range, icon reset to the full window; opens on the rolling last day |
| Median latency | `invocations.latency` (snapshot, or `/api/invocations` for a custom range) | `latencyBySlowest`, `latencyBand` | `BarList` toned by band (MASTER latency scale), band legend once | `x ms · n samples`, slowest median first; `Slow`/`Very slow` badges; `Unavailable` median has no bar and sorts last |
| Failures | `invocations.failures` | `FAILURE_LIST_LIMIT` | compact timeline rows | surface/command, time, code chip, message (`Clip`) |
| Rule distribution | `rules` | `ruleDistribution` | per-scope `StackedBar` sharing one scale | totals per row; legend with totals |
| Rule list | `rules` | `keyed` | `.catalog-row` | copyable id/path, scope and readable workspace-name filter labels, enforcement badge, load chip, `Read`, applicability/metadata disclosure, workspace-local collision diagnostics |
| Defect distribution | `defects` | `defectDistribution` (numeric-aware severity order, undeclared last) | per-severity `StackedBar` active/archived | totals; legend; declared-status counts |
| Defect list | `defects` | `keyed`, `sharedValue` | `.catalog-row` | severity badge, id, deviation, index section, action; declared status per row only when it differs between defects, otherwise once in the distribution note (`… on all n defects`) |
| Contracts | `contracts`, `diagnostics` | — | chips | catalog id, family → schema, diagnostics |

## Page-specific rules

- Test hooks are stable: `data-testid` `rules-list`, `defects-list`, `failure-list` (and shell `workspace-console`).
- Reserved heights: fleet list `min(60dvh,560px)`, telemetry lists `--telemetry-list` 380px (the
  latency list takes what remains below its legend and the 110px `--range-block`), rules/defects panels `clamp(560px,78dvh,760px)` with flexing lists (stacked: content
  height, lists `min(60dvh,520px)`), invocation unavailable state uses `.panel-state` (96px), activity body ≥ 220px.
- The Rules list on the Dashboard is the same `RulePanel` used by the workspace Rules page.
- Workspaces keep registry identity as React key; order follows `workspacesByRecentActivity`.
  Unavailable workspaces stay in the list with a red `Unavailable` badge and reason in the row;
  unavailable repositories add a warning line under their row.
- Failures are the producer's 50 most recent rows: show `50 most recent` when capped and never
  derive a failure rate. The KPI's overall median comes from the producer (`overall.medianMs`);
  per-command medians are never recombined.

## Latency range selector

Scopes only the latency list; surface share, frequency, failures and the KPI keep the full retained
window, and the panel foot says so.

- **Structure** (`.range-selector`, fixed 110px: slider 52px, dates 18px, facts 32px): a 30px daily
  histogram of `invocations.activity` (UTC calendar days over the full window, never range-filtered;
  heights relative to the busiest day; `--range-bar` outside the selection, `--range-bar-selected`
  inside) above a 4px rail. The selected band is an `--accent-wash` overlay spanning histogram and rail
  with a `--gradient-accent` rail segment; the start handle sits left of its value and the end handle
  right of it, so they never overlap at a one-step range. Handles have a 32 × 38px pointer target that extends
  outward only (left of the start handle, right of the end handle), so it never covers the band even at
  a one-step range.
- **Extent and steps**: the extent is the snapshot window (`window.from` floored, `window.to` plus one
  step, so the last row is inside). Windows ≤ 60 days snap to whole UTC hours (PageUp/PageDown = 1 day);
  longer windows snap to whole UTC days (PageUp/PageDown = 7 days). Minimum width is one step.
- **Pointer**: drag a handle to move one end; drag the band (grab cursor) to move the whole window
  with its duration kept, stopping at either end; pressing the bare track jumps the nearer handle there
  and continues as a drag. Pointer capture keeps the drag when leaving the control; vertical touch
  scrolling stays available (`touch-action: pan-y`).
- **Keyboard**: each handle and the band are focusable `role="slider"` with `aria-valuetext` as a
  readable datetime (`start to end` for the band). Arrow keys = one step, PageUp/PageDown = one page,
  Home/End = to the limit; on the band they move the whole window. Focus ring per MASTER.
- **Readout**: `start → end` (mono, browser local time), duration chip (`12 d 4 h`), `n timed samples`
  from the loaded result (`Loading…` while a new range is pending), and a compact 32px icon-only reset
  (`RotateCcw`, `aria-label`/`title` `Show full range`) that is disabled at the full window. A failed or unavailable range read replaces the sample count with an
  amber `Clip` (`Range not loaded: reason. Showing the previous result.`) and keeps the last list. Loading, sample count and failure stay in the same polite status region.
- **Default**: the selector opens on a rolling last day (`DEFAULT_RANGE`, `{recent: 1 day}`): the
  24 h ending at the window end, sliding forward with its duration kept as the window grows. A window
  shorter than a day shows in full. Any drag or key turns it into an ordinary selection; the reset shows
  the full window.
- **Data flow**: the full window renders the snapshot. A custom range is fetched from
  `GET /api/invocations?from&to` (inclusive bounds; `to` is one millisecond before the half-open end)
  250 ms after the drag ends or the last key, aborting any earlier request, and again whenever the
  snapshot capture changes (so live and manual loading are both followed). Obsolete requests propagate cancellation through HTTP/facade to the SQLite child. Retained window extrema use chronological instants and canonical UTC strings, independently of stored timestamp spelling. While the shown list belongs
  to another range it is dimmed (`.is-stale`) and `aria-busy`. When the window changes, the range is
  clamped into it; an end handle at the window end stays pinned to the latest end as the window grows;
  a range that covers the whole window becomes the full window (reset disabled, `Full range shown`).
- The heatmap scroller opens at the latest week; padding cells outside the observed range are blank.
  Month labels keep 3 columns of spacing. No per-day text disclosure (user decision).
- Fleet and overview rows show the latest spec/commit date once, in the trailing `<time>`.
- No row-level repeated guidance: column captions and the specification legend appear once
  in the fleet header (column captions turn into per-cell labels only when rows wrap).
