# Shell Overrides (header, workspace console, sidebar, login)

> **SURFACE:** `src/App.tsx` (`Brand`, `Backdrop`, `LiveIndicator`, `Clock`, `Sidebar`, login page) and
> `src/components/workspace/WorkspaceConsole.tsx`. Rules here override MASTER.md for these regions.

## Layout

- Header 72px (minimum 64px ≤ 900px): brand mark + word, nav pills, then the right-aligned `.header-actions`
  cluster, in order: refresh group, agent connection, theme toggle, a 1px × 20px `--border` divider (`.account-group::before`),
  then the account group (username, Sign out). The cluster is dense: 8px gaps (6px ≤ 640px), header
  icon buttons 32px square with 16px icons, borderless and unfilled at rest with the `--accent-wash`
  fill on hover (never below the 32px hit target; focus-visible outline unchanged). The latency range
  reset uses the same borderless treatment. The username is hidden ≤ 640px; the divider and Sign out stay.
- Refresh and agent badges rest as 32px circular icons. Hover animates each circle into an inline
  pill: icon on the left, label on the right, with the same fill, border and status dot.
  Pointer leave reverses the animation. Keyboard-visible focus also expands the pill, and touch
  focus keeps its controls reachable. Labels always stay inside their pill. At ≤900px the header
  can wrap its actions when needed; the body uses the remaining viewport height. Use the shared
  150ms transition and reduced-motion override.
  Both badges use the same `--fill-soft` background and `--border` hairline; status colors remain
  on the icons and labels.
- Refresh group (`div.live-indicator`, `role="group"`): one tone pill (green live, muted manual, amber
  failed) holding the leading lucide `RefreshCw` button and live/manual toggle. The icon follows
  `refreshControl({live,inFlight})` (`src/refresh.tsx`, tested): in Manual mode it triggers the
  existing refresh-now action (`Refresh now`); in Live mode it is `aria-disabled` with title
  `Live loading is on`. It spins only while a snapshot load is in flight (`Loading…` name); under
  `prefers-reduced-motion` it does not spin and dims instead. The disclosed `Live`/`Manual`/`Refresh
  failed` + capture-time button keeps toggling live loading (`aria-pressed`). There is no separate
  `Refresh now` text button. `inFlight` tracks the current load's abort signal in `App`, separate
  from `loading`, so `#main` is not marked busy by background loads.
- Theme toggle: `.icon-button` before the divider and account group. Shows `Sun` while dark (action: switch
  to light) and `Moon` while light; `aria-label` and `title` name the action (`Switch to light theme`
  / `Switch to dark theme`). It flips the resolved theme and stores the explicit choice (MASTER
  *Colour tokens*); it adds no motion of its own.
- Workspace layout: console 220px | main | sidebar 280px (see MASTER breakpoints).
- Sidebar: HUD clock → Quick Operations icon tiles → selected control-plane storage. Detailed workspace metadata lives only in Overview.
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
| Control-plane storage | selected `/api/storage/:workspaceId` initial read and existing snapshot refresh generation | total + shared stacked bar + five compact rows | logical bytes; selected initial read only; partial lower bounds, unavailable distinct from zero; material limits remain visible |
| Refresh group | `snapshot.capturedAt`, refresh error, live preference, in-flight load | circular `RefreshCw`; expands to reveal toggle | `Live` / `Manual` / `Refresh failed` + capture time; icon named `Refresh now`, `Loading…` or `Live loading is on` |

## Page-specific rules

- `data-testid="workspace-console"` stays on the console `aside`.
- Identifiers never wrap mid-token in the sidebar or console; long values clip with an accessible full-text overlay.
- ≤ 640px the console is a single-row horizontal chip strip (pill buttons ≤ 200px, scroll-snap, the
  selected chip scrolled into view); the `Workspaces` heading and unavailable
  reasons stay in the accessibility tree but are visually hidden, the red icon tile marks unavailability.
- `#main` receives programmatic focus on navigation; it shows an outline only for keyboard focus.
- Login keeps every message, `role="alert"`, autocomplete attribute and the busy label unchanged.

## Agent connection

The collapsible header badge uses shared hairline and semantic tone tokens, with only the link icon visible at rest; its disclosed label includes the status dot. Connect agent opens an inspect/copy dialog; an active binding reads Connected in green. Keep the current state as its accessible name at every width. The native modal uses the HUD surface and cyan progression (reference → approval → connected), with stationary header/actions and a body that alone scrolls within 16px viewport margins. Consent shows the exact public agent identity, approved workspace and expiry. Allow presentation is a primary button; decline/close remain reachable by keyboard and Escape. A copied reference is non-authorizing. Private context/challenges are never rendered.

## Storage observation

`StoragePanel` loads automatically for the admitted selected workspace, then snapshot Refresh now/Live generations refresh it. There is no per-panel measurement button. Cancel on selection/visibility changes; no separate timer, daemon-startup or all-workspace collector. The stable reading region retains previous values during refresh; failure labels retained data. Use existing tone tokens, mono binary units and the shared stacked bar; the five text rows provide the same data without colour. Partial zero categories read Not observed. The heading, total label and category rows communicate scope; omit secondary scope copy. Keep material partial/unavailable/error status visible. Detailed measurement boundaries remain in README.
