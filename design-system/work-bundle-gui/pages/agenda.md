# Agenda Overrides

> **SURFACE:** `#/workspace` operation `agenda` — `src/components/AgendaView.tsx`

## Layout

1. Page heading `Agenda`.
2. `section.hud-panel.agenda-management` (`Planning records`), a column flex box with three fixed
   parts and one scroll owner:
   - operation bar (stationary): Entries/Sprints and List/Board segmented buttons with mono counts,
     status and sprint selects;
   - `.planning-columns` header (stationary, `aria-hidden`);
   - `.agenda-record-body` — the **only** record scroll owner (`tabIndex=0`, labelled), scroll
     offset kept per workspace, tab and layout;
   - `.panel-foot` `{filtered} of {records} records · Canonical order`.
3. Closed `Workspace activity timeline` disclosure when nothing is selected.

## Rows

Schema-stable grid `entry | planning status | location | links | details` (126/90/48/90px; narrower at
1150px; two lines under a 540px `planning` container). Identity and id are `Clip`s; status is a
status-tone dot + `Clip`; the details button keeps `aria-expanded`, `aria-controls` and its label.
Board layout groups by declared status (column heading: status badge + mono count).

## Expanded detail

Directly below its row (list) or below the board. Facts are small tiles; planning status is a
badge. Sprint progress shows a member-evidence `StackedBar` (`memberProgressCounts`: Closure recorded,
Accepted result retained, No retained result, Unavailable link) above the four record-count tiles
(`.stat-grid`, unchanged meanings). Every linked record shows a single evidence badge
(`memberProgress`), its declared-status badge and location chip. Full metadata is a `.disclosure`.

## Overrides

- Never move scroll into nested lists; never collapse an expanded record on refresh (keys are paths).
- Text that tests match stays contiguous: `Ordered sprint members`, `{n} of {m} records`.
