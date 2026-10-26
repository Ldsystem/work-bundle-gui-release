# Repository Observation Overrides

> **SURFACE:** production `repository` workspace operation through Overview source links or exact presentation; inherited `RepositoryView.tsx` panels. Development preview remains DEV-only.
>
> **STATUS:** stage 2 wires accepted live repository DTOs and native keyboard-operable controls into the stage-1 structure. No CSS/token/theme redesign. Stage 3 presentation review remains separate.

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
| Checkouts KPI | live `counts.checkouts` (checkout identities; draft oracle unchanged) | count; whole-observation `N WorkBundle-owned checkouts` |
| Branches KPI | live `counts.branches` (branch rows) | count; `N integrated into <default>` (default branch excluded) |
| With changes KPI | `.withChanges` (staged + unstaged + untracked + conflicted > 0) | count |
| Accepted results KPI | live `counts.accepted` (item rows with accepted task results) | count |
| Unattributed KPI | `.unattributed` | count; `N with drift` |
| Retired or missing KPI | `.retired` | known/partial/unavailable/not-loaded count, never invented zero |
| Repository status | member branch, HEAD, working tree, upstream | `Unavailable` per fact |
| Mandatory branches | `mandatory[]` — default branch plus local branches matching the release convention | `Exists` / `Missing` badge; `Not checked out`; `Release branches: none matching release/*` when there are none |
| Inventory table | one row per branch or detached checkout | see the fact map below; selected row carries `aria-current` |
| Retired records | `retiredRecords` | whole-observation count; unsupported per-record bodies omitted live |
| Selected item | `selectedKey` item | per-checkout facts, recorded association lifecycle, drift and exact task chains; unknown attribution stays unavailable |
| Commits | `laneLayout(commits)`, one captured page (default50/max100) | SVG lanes are `aria-hidden`; native commit buttons carry selection, subject, refs and committed instant |
| Commit files | `selectedCommitFiles`, `tree` | native exact-path/directory controls; status words for assistive tech; direct-child tree paging |
| File preview | exact admitted bounded blob slice | existing lazy local read-only CodeViewer; offset/total and slice controls |

## Fact map (tone ← fact)

| Fact | Labels → tone |
|------|---------------|
| Working tree | `Clean` → green; `N staged · N unstaged · N untracked · N conflicted` → amber; `Not checked out`, `Working tree unavailable` → muted |
| Acceptance | `Accepted result recorded` → blue; `No accepted result` → outline; `Unattributed`, `Not applicable` → muted; `Unavailable` → red |
| Integration | `Is default branch`, `Integrated into <default>` → cyan; `Ahead N · Behind M of <default>` → outline; `Unknown` → muted |
| Upstream | `<ref> ahead N · behind M · as of last fetch`, `In sync with <ref> · as of last fetch` → outline; `No upstream`, `Upstream unavailable` → muted |
| Drift | `Drift · <field>: recorded <value>, live <value>` in the row and the detail note → purple |
| Mandatory | `Exists` → green; `Missing` → red |

`outline` is `.badge-outline`: untinted, body text colour, edge `color-mix(in srgb,var(--muted) 55%,transparent)` (a `--border` edge disappears on dark panels). Acceptance counts item rows with accepted task results, including explicitly historical branch associations. It does not establish current native checkout ownership or HEAD freshness; per-checkout accepted-commit freshness and integration remain separate facts.

## Page-specific rules

- Labels carry meaning; colour never stands alone. Badge text is self-describing and table badges add a screen-reader prefix.
- A detached checkout reads `Detached HEAD`; no branch is inferred. Unknown values read `Unavailable` or `unknown`, never zero.
- Remote URLs, argv and raw Git stderr are never displayed; fixtures use credential-free display forms.
- The inventory table scrolls horizontally below 1040px; columns are fixed-width via `colgroup`.

## Live interactions

Overview Git summaries keep attribution/acceptance not loaded. The repository chooser opens owners inventory once per observation; unknown/unavailable/partial counts remain explicit. Existing manual/live refresh supplies the refresh pulse; no independent poller is added. Item, commit, changed-path and directory/file buttons retain selected semantics. The inventory initial itemKey seeks its canonical page; cursor continuation has no itemKey. Only one bounded commit page is mounted. Root, directory (one trailing slash) and file paths restore through exact opaque navigation and browser back/forward. Every read binds selection cancellation; unavailable responses clear obsolete details.

Multiple checkouts retain their individual type, path, HEAD, status, native owner and accepted-commit freshness in Selected item. Exact owner references open via existing record keys, and unresolved references remain text. Unsupported draft fields (last-commit subject/date per inventory row, runtime creation/cleanup policy, mandatory-branch checkout/upstream and retired-record bodies) are not invented or fetched through extra per-row/history calls. Production has no fixture import, stage-preview notices or line-per-DOM code renderer.
