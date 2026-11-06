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
   - `.panel-foot` `{filtered} of {records} records · Newest created first · Settled records last`.
3. Closed `Authored updates` disclosure on the **Sprints** tab when nothing is selected.

## Rows

Schema-stable grid `entry | planning status | location | links | details` (126/90/48/90px; narrower at
1150px; two lines under a 540px `planning` container). The title uses `Clip`, the ID uses `Copyable`; status is a
status-tone dot + `Clip`; the details button keeps `aria-expanded`, `aria-controls` and its label.
Board layout groups by declared status (column heading: status badge + mono count). Catalogs place
unsettled records first, then order each group by declared `date_created` descending and status;
archived/superseded lifecycle and settled statuses rank lower. Missing or invalid dates follow known
dates, without using updates or IDs as invented creation dates. Equal facts retain producer order.
Board columns follow the first occurrence of their status in this ranked list; cards within each
column follow the same ranking. This is presentation order only.

## Expanded detail

Directly below its row (list) or below the board. Facts are small tiles; planning status is a
badge. Sprint progress shows a member-evidence `StackedBar` (`memberProgressCounts`: Closure recorded,
Accepted result retained, No retained result, Unavailable link) above the four record-count tiles
(`.stat-grid`, unchanged meanings). Every linked record shows a single evidence badge
(`memberProgress`), its declared-status badge and location chip. Full metadata is a `.disclosure`.
Record IDs, typed reference IDs and retained evidence IDs have individual copy controls. Evidence
keeps `title · ID` in its summary; the copy button is a sibling of the disclosure, never in `summary`.
Sprint **member** order remains canonical and is never ranked by creation date.

Authored updates appear in sprint-group details on Sprints, using the existing reader, policy,
cancellation, pagination and unavailable-state behavior. Entries and their off-tab selected details
do not mount history. This view does not change history storage or task workflow.

## Overrides

- Never move scroll into nested lists; never collapse an expanded record on refresh (keys are paths).
- Text that tests match stays contiguous: `Ordered sprint members`, `{n} of {m} records`.
