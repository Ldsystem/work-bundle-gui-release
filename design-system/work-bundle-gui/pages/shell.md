# Shell Overrides (header, workspace console, sidebar, login)

> **SURFACE:** `src/App.tsx` (`Brand`, `Backdrop`, `LiveIndicator`, `Clock`, `Sidebar`, login page) and
> `src/components/workspace/WorkspaceConsole.tsx`. Rules here override MASTER.md for these regions.

## Layout

- Header 72px (64px ≤ 900px): brand mark + word, nav pills, then the right-aligned `.header-actions`
  cluster, in order: refresh group, theme toggle, a 1px × 20px `--border` divider (`.account-group::before`),
  then the account group (username, Sign out). The cluster is dense: 8px gaps (6px ≤ 640px), header
  icon buttons 32px square with 16px icons, borderless and unfilled at rest with the `--accent-wash`
  fill on hover (never below the 32px hit target; focus-visible outline unchanged). The latency range
  reset uses the same borderless treatment. The username is hidden ≤ 640px; the divider and Sign out stay.
- Refresh group (`div.live-indicator`, `role="group"`): one tone pill (green live, muted manual, amber
  failed) holding two 32px-tall buttons. The leading lucide `RefreshCw` button follows
  `refreshControl({live,inFlight})` (`src/refresh.tsx`, tested): in Manual mode it triggers the
  existing refresh-now action (`Refresh now`); in Live mode it is `aria-disabled` with title
  `Live loading is on`. It spins only while a snapshot load is in flight (`Loading…` name); under
  `prefers-reduced-motion` it does not spin and dims instead. The trailing `Live`/`Manual`/`Refresh
  failed` + capture-time button keeps toggling live loading (`aria-pressed`). There is no separate
  `Refresh now` text button. `inFlight` tracks the current load's abort signal in `App`, separate
  from `loading`, so `#main` is not marked busy by background loads.
- Theme toggle: `.icon-button` before the divider and account group. Shows `Sun` while dark (action: switch
  to light) and `Moon` while light; `aria-label` and `title` name the action (`Switch to light theme`
  / `Switch to dark theme`). It flips the resolved theme and stores the explicit choice (MASTER
  *Colour tokens*); it adds no motion of its own.
- Workspace layout: console 220px | main | sidebar 280px (see MASTER breakpoints).
- Sidebar: HUD clock → Quick Operations icon tiles → Workspace metadata key/value list.
- Quick Operations order is fixed by `QUICK_OPERATIONS` (`src/state.ts`, tested): Overview,
  Specifications, Knowledge base, Agenda, Visible Rules, Credentials — in the 2-column grid the rows are
  [Overview, Specifications], [Knowledge base, Agenda], [Visible Rules, Credentials]. Every tile,
  including Overview, needs an available selected workspace. `aria-pressed` is true only in the
  workspace view, for an available workspace, on the current operation (never on the Dashboard);
  disabled buttons never show pressed styling. Tiles navigate with `clearExploration`. The workspace console carries no Overview button.
- Login: centred `.hud-panel` (420px) over the same `Backdrop`, 2px gradient top line.

## Widget inventory

| Widget | Data source | Visual | Text equivalent / truthful state |
|--------|-------------|--------|----------------------------------|
| Workspace console rows | `snapshot.workspaces` (registry order) | icon tile (gradient when selected, red when unavailable), `Clip` slug | full slug via overlay on button hover/focus (`Clip focusable={false}`); unavailable reason as visible warning text; `aria-pressed` |
| Clock | browser time | mono time, date, two tiles | two equal side-by-side cards (`repeat(2,minmax(0,1fr))`) at every width, label above a mono value. Budget at the 280px sidebar: 108px cards, 92px text width after 7px padding, and 13 mono characters at 11.5px (−.01em) need ≈ 89px, so `Asia/Shanghai` and `UTC+08:00` show in full; very long zones truncate via `Clip`. No breakpoint changes the layout |
| Workspace metadata | `workspace.metadata` | `.kv-list`; no selection → `.panel-state` message | name, ID, mode, industry and metadata version are single-line `Clip`s; declared status wraps; safe `project.yaml` in a disclosure |
| Refresh group | `snapshot.capturedAt`, refresh error, live preference, in-flight load | pill: `RefreshCw` button + toggle button | `Live` / `Manual` / `Refresh failed` + capture time; icon named `Refresh now`, `Loading…` or `Live loading is on` |

## Page-specific rules

- `data-testid="workspace-console"` stays on the console `aside`.
- Identifiers never wrap mid-token in the sidebar or console; long values clip with an accessible full-text overlay.
- ≤ 640px the console is a single-row horizontal chip strip (pill buttons ≤ 200px, scroll-snap, the
  selected chip scrolled into view); the `Workspaces` heading and unavailable
  reasons stay in the accessibility tree but are visually hidden, the red icon tile marks unavailability.
- `#main` receives programmatic focus on navigation; it shows an outline only for keyboard focus.
- Login keeps every message, `role="alert"`, autocomplete attribute and the busy label unchanged.
