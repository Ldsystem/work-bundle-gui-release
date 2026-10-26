# Repository Observation Overrides (proposed)

> **SURFACE:** development preview `#/preview/repository[?variant=release|unavailable|unknown-retired]` — `src/components/repository/RepositoryView.tsx`, fixtures in `src/repository/fixtures.ts`
>
> **STATUS:** stage 1 of `spec-repository-observation-s1` — static layout from draft fixtures. No routes, handlers, effects, timers or API calls; `src/App.tsx` does not import it and production builds exclude the preview. Stage 2 owns the observation contract, navigation and interactions.

## Layout (`.workspace-view.repository-view`, 20px gaps)

1. Page heading — repository id (`h1`), remote (mono, credential-free display form) · observed time.
2. KPI strip — six tiles (3-up ≤ 1100px, 2-up ≤ 560px view container).
3. `.repository-top` — Repository status | Mandatory branches.
4. Branches and worktrees — inventory table plus the collapsed retired-records disclosure.
5. `.repository-detail` — Selected item (1fr) | Commits lane graph (1.15fr).
6. `.repository-files` — Commit files (changed + tree) | File preview.

Paired grids stack to one column ≤ 1100px.

## Widget inventory

| Widget | Derivation | Text equivalent / truthful state |
|--------|------------|----------------------------------|
| Checkouts KPI | `inventorySummary.checkouts` (items other than branch-only) | count; `N WorkBundle-owned` |
| Branches KPI | `.branches` (items with a known branch name) | count; `N integrated into <default>` (default branch excluded) |
| With changes KPI | `.withChanges` (staged + unstaged + untracked + conflicted > 0) | count |
| Accepted results KPI | `.accepted` (`acceptance = accepted-result`) | count |
| Unattributed KPI | `.unattributed` | count; `N with drift` |
| Retired or missing KPI | `.retired` | count or `Unavailable`, never `0` when unknown |
| Repository status | member branch, HEAD, working tree, upstream | `Unavailable` per fact |
| Mandatory branches | `mandatory[]` — default branch plus local branches matching the release convention | `Exists` / `Missing` badge; `Not checked out`; `Release branches: none matching release/*` when there are none |
| Inventory table | one row per branch or detached checkout | see the fact map below; selected row carries `aria-current` |
| Retired records | `retiredRecords` | native `<details>`, collapsed |
| Selected item | `selectedKey` item | runtime record (`as recorded` lifecycle), drift note, ownership chains (`chainLinks`) or `Unattributed · <reason>` |
| Commits | `laneLayout(commits)`, latest 50 | SVG lanes are `aria-hidden`; each row has short SHA, subject, ref chips and date; selected commit announced |
| Commit files | `selectedCommitFiles`, `tree` | status letter with its word for assistive tech; tree indent by depth |
| File preview | `preview` | line-numbered `<pre>`; `Admission decided in stage 2` chip |

## Fact map (tone ← fact)

| Fact | Labels → tone |
|------|---------------|
| Working tree | `Clean` → green; `N staged · N unstaged · N untracked · N conflicted` → amber; `Not checked out`, `Working tree unavailable` → muted |
| Acceptance | `Accepted result recorded` → blue; `No accepted result` → outline; `Unattributed`, `Not applicable` → muted; `Unavailable` → red |
| Integration | `Is default branch`, `Integrated into <default>` → cyan; `Ahead N · Behind M of <default>` → outline; `Unknown` → muted |
| Upstream | `<ref> ahead N · behind M · as of last fetch`, `In sync with <ref> · as of last fetch` → outline; `No upstream`, `Upstream unavailable` → muted |
| Drift | `Drift · <field>: recorded <value>, live <value>` in the row and the detail note → purple |
| Mandatory | `Exists` → green; `Missing` → red |

`outline` is `.badge-outline`: untinted, body text colour, edge `color-mix(in srgb,var(--muted) 55%,transparent)` (a `--border` edge disappears on dark panels). Acceptance means an accepted result is recorded for the attributed task; it is not a commit state, and integration is shown separately.

## Page-specific rules

- Labels carry meaning; colour never stands alone. Badge text is self-describing and table badges add a screen-reader prefix.
- A detached checkout reads `Detached HEAD`; no branch is inferred. Unknown values read `Unavailable` or `unknown`, never zero.
- Remote URLs, argv and raw Git stderr are never displayed; fixtures use credential-free display forms.
- The inventory table scrolls horizontally below 1040px; columns are fixed-width via `colgroup`.
