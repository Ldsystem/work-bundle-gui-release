# Repository Observation Overrides

> **SURFACE:** production `repository` workspace operation (`RepositoryController` → `RepositoryView`), reached through Overview source links or exact presentation. The DEV-only fixture preview (`#/preview/repository`) renders the same view without controls.
>
> **STATUS:** stage 3 presentation. Stage 2 contracts, reads and navigation are unchanged; this page owns layout, visual encoding and wording.

## Layout (`.workspace-view.repository-view`, 20px gaps)

1. Page heading — repository id (`h1`) with remote host, default branch and observed time as icon-led meta; the repository picker sits right (wraps below on narrow views). The heading stays mounted while an inventory loads, so the picker keeps focus.
2. KPI strip — six `KpiTile`s (3-up ≤ 1100px, 2-up ≤ 560px view container).
3. `.repository-top` — Repository (member facts + mandatory branches) | Composition; stacks ≤ 860px.
4. Branches and worktrees — the inventory table, the primary element.
5. Selected item — full width.
6. Commits — full width.
7. Files — one full-width panel. Top: `.file-changes` strip across the full width (heading + count, status `StackedBar` ≤ 520px, changed files in auto-fill columns of ≥ 300px capped at 188px, parent line). Below: `.file-lower` — a full-width head with the directory breadcrumbs only (`Tree at this commit` is an sr-only heading), then `.file-browser` — tree pane `clamp(210px,30%,300px)` | viewer (path head, code, `Characters a–b of n` foot), sharing a fixed `min(70dvh,600px)` height (min 360px) so picking a file never moves the page. ≤ 640px the tree (capped at 240px) stacks above a `min(60dvh,520px)` viewer.

## Widget inventory

| Widget | Derivation | Visual / text equivalent |
|--------|------------|--------------------------|
| Checkouts KPI | `counts.checkouts`, `ownedCheckouts` | count; `N WorkBundle-owned`; `Ring` owned/checkouts when both known |
| Branches KPI | `counts.branches`, `integrated` | count; `N integrated into <default>`; `Ring` integrated/branches |
| With changes KPI | `counts.changed`, `checkouts` | count; `of N checkouts`; amber `Ring` |
| Accepted results KPI | `counts.accepted` | count; `Task acceptance recorded` |
| Unattributed KPI | `unattributed`, `attributed`, `unknownAttribution` | count; `N attribution unknown`; thin `StackedBar` attributed/unattributed/unknown when known |
| Retired or missing KPI | `retiredOrMissing` | count or `Unavailable` |
| Repository | member branch, HEAD (short SHA), working tree, member upstream; `mandatory[]` | facts as text; mandatory rows: name, role chip, `Exists`/`Missing` badge or muted `Presence unavailable` |
| Composition | `inventoryComposition(draft)` over the observed rows | three `StackedBar`s with legends: row kind, working tree (clean / with changes / unavailable), integration into default (integrated / not integrated / unknown). Zero `unknown` segments are dropped. Foot states the row scope (page vs all) and that integration excludes the default branch and detached checkouts |
| Inventory table | one row per branch or detached checkout | five columns: branch/checkout · task · working tree · vs default · tip + upstream. When attribution is unavailable or not loaded for every row the task column is dropped and the foot says so once |
| Selected item | `selectedKey` item | title (branch, kind chip, owner), fact grid, `Divergence`, per-checkout `.checkout-table`, task chains with `›` separators and accepted-result lines |
| Commits | `laneLayout(commits)`, one bounded page | lane SVG `aria-hidden`; one short ref chip per row plus `+N` (sr-only list); the commit button names SHA and subject |
| Files: changes strip | `selectedCommitFiles` | aside `at <sha> · <date>`; change `StackedBar` (non-zero statuses), status letters with sr-only words, parent links `· diff against the first parent` |
| Files: tree | `tree` | lower-part head with directory breadcrumbs; direct-child tree in the left pane |
| Files: viewer | bounded blob slice | sr-only `File preview` heading; lazy local `CodeViewer`; `Characters a–b of n`; `Previous part`/`Next part` only when available |

## Visual encodings

- **Divergence** (`Divergence.tsx`): ahead/behind against the default branch on one 6px track split at a centre hairline — behind grows left (`--range-bar`), ahead grows right (`--blue`). Rows share one scale (largest ahead/behind on the page); non-zero values get a minimum 8% so they stay visible. Visible `↓N ↑M` counts with sr-only `behind`/`ahead of <default>` carry the meaning; the bar is decorative.
- **State lines** (`.state-line`): dot or icon + word in the tone foreground — `Clean` green, `N changes` amber (breakdown below as a muted `Clip`), `Integrated`/`Default branch` cyan, `At accepted commit` green, `Moved since acceptance` amber.
- **Missing values** read as muted text (`.fact-muted`, `.muted`), never as pills: `Not checked out`, `Unavailable`, `Unknown`, `Upstream unavailable`, `Acceptance unavailable`.

## Fact map (tone ← fact)

| Fact | Labels → tone |
|------|---------------|
| Working tree | `Clean` → green; `N staged · N unstaged · N untracked · N conflicted` → amber; `Not checked out`, `Working tree unavailable` → muted text |
| Acceptance | `Accepted result recorded` / row `Accepted` → blue; `No accepted result` → outline; `Unattributed`, `Not applicable`, `Acceptance unavailable` → muted text |
| Integration | `Is default branch`, `Integrated into <default>` → cyan; `Ahead N · Behind M of <default>` → outline + divergence; `Unknown` → muted |
| Upstream | row: short ref + `↑N ↓M` or green `in sync`; detail: `<ref> ahead N · behind M · as of last fetch` → outline; `No upstream`, `Upstream unavailable` → muted |
| Drift | `Drift · <field>: recorded <value>, live <value>` (row `Clip`, detail note) → purple |
| Mandatory | `Exists` → green; `Missing` → red |

Red is reserved for a missing mandatory branch, a `Deleted` file and read errors (`.warning` alerts). Refs are shown short: `refs/heads/`, `refs/remotes/` and `refs/tags/` are dropped (`displayRef`). `outline` is `.badge-outline` (edge `color-mix(in srgb,var(--muted) 55%,transparent)`).

## Selection and controls

- Inventory, commit, changed-file and tree rows are selectable as a whole: the row's own `button` (plain, no raised fill; pattern of `.specification-row`) stays the keyboard and assistive-tech control with `aria-pressed`, and a pointer click anywhere else in the row selects through `rowClick` (ignored on buttons, links and while text is selected). Hover uses `--fill-soft`; selected uses `--accent-wash` + 2px cyan inset bar (rows) or accent text (lists).
- Secondary actions (paging, parents, breadcrumbs) are `.link-button`s (accent text, 32px touch height). Paging appears only when another page exists or a later page is shown.
- The changed-files strip scrolls inside `max-height:188px`; the tree list fills its pane (240px cap when stacked ≤ 640px); the commit list scrolls inside `min(70dvh,620px)`; all use `overscroll-behavior: contain`.
- Unavailable tree entries keep a focusable button with `aria-disabled` and an sr-only `(unavailable)`; activating it does nothing.
- Existing visible IDs, refs, commit hashes and paths pair their ordinary clipped text with a sibling copy-icon button. The icon reserves space, appears on hover or keyboard focus, and stays reachable when moving from the value to the icon. Copying never selects the row or navigates; navigation buttons and artifact links remain separate controls, with no nested buttons.
- Copy values come from the complete source field: full commit IDs behind short SHAs, raw inventory/log refs behind shortened labels, and complete checkout/file/directory paths behind basenames or breadcrumb segments. A directory keeps its canonical trailing slash and a relative path stays relative. `Root` is the existing empty-path navigation control; it does not invent an absolute copy value. Counts (`+N`), missing-value words, opaque routing keys and undisplayed reference paths do not gain copy actions.

## Page-specific rules

- Labels carry meaning; colour never stands alone. Table state words add a screen-reader prefix where the column header is not enough.
- A detached checkout reads `Detached HEAD`; no branch is inferred. Unknown values read as words, never zero.
- Remote URLs, argv and raw Git stderr are never displayed; only the remote host is shown.
- The inventory table keeps fixed columns via `colgroup` and scrolls horizontally only below 760px (620px without the task column). Short state words (`Not checked out`) never wrap.
- Multiple checkouts of one branch read `N checkouts` as the row kind and keep their individual type, path, HEAD, status, native owner and accepted-commit freshness in Selected item.

## Live interactions

Overview Git summaries keep attribution/acceptance not loaded. The repository chooser opens owners inventory once per observation; unknown/unavailable/partial counts remain explicit. Existing manual/live refresh supplies the refresh pulse; no independent poller is added. The inventory initial itemKey seeks its canonical page; cursor continuation has no itemKey. Only one bounded commit page is mounted. Root, directory (one trailing slash) and file paths restore through exact opaque navigation and browser back/forward. Every read binds selection cancellation; unavailable responses clear obsolete details. Selecting an item, commit or path keeps the page scroll position.

Exact owner references open via existing record keys; unresolved references remain text. Unsupported draft fields (last-commit subject/date per inventory row, runtime creation/cleanup policy, mandatory-branch checkout/upstream and retired-record bodies) are not invented or fetched through extra per-row/history calls. Production has no fixture import or stage-preview notices.
