# Specifications Overrides

> **SURFACE:** `#/workspace` operation `specifications` —
> `src/components/workspace/SpecificationExplorer.tsx`, `src/components/TaskTimeline.tsx`,
> `src/components/SprintTimeline.tsx`

## List view

1. Page heading `Specifications`; an exact-selection warning when the routed specification is missing.
2. `HudPanel` `Admitted specifications` (aside: count badge):
   - summary strip (only when records exist): lifecycle-location `StackedBar` + legend, and
     declared-status badges with mono counts (`countBy`, undeclared last);
   - `.specification-row` records: `.specification-open` title button, mono ID and canonical path
     `Copyable` values, fact badges and purpose `Clip`. Copy controls are siblings of navigation.
3. Observation diagnostics — closed `.disclosure`.

| Widget | Data source | Derivation | Visual | Text equivalent |
|--------|-------------|------------|--------|-----------------|
| Lifecycle summary | `specifications[].lifecycle` | `countBy` | `StackedBar` + legend | legend labels and counts |
| Status summary | `specifications[].status` | `countBy`, `statusTone` | badges + mono counts | status word + count |
| Facts | `status`, `lifecycle`, `artifactType`, `schemaVersion`, gate keys | none | status badge, chips | sr-only `Declared status:`/`Lifecycle location:`/`Type:` prefixes; gate chips are `key: value` |

Clipped titles inside navigation buttons use `focusable={false}`. IDs and paths retain full text
and portalled clipping through `Copyable`; each copy action receives the individual raw ID/path,
without the family prefix. Catalogs rank unsettled records first, then newest declared `date_created`
within each group, then status. Settled statuses and archived/superseded lifecycle rank lower;
missing/invalid dates follow known dates and exact ties retain producer order. Canonical plan,
phase and task order is unchanged.

## Detail view

1. Back link, then `.context-breadcrumbs` path chips (`nav` `Specification context`, `aria-current` on the selected crumb).
2. Heading: `h1` title, mono id, `family · path`, fact badges, purpose, `Read {family}`.
   Purpose is a keyboard-reachable reading region capped at the smaller of six text lines and
   `24dvh`; overflowing text scrolls within it. Short purposes keep their natural height.
3. Outline specifications: `Declared stages` panel with `.stage-track`. Badge text stays one run:
   `Execution path: …` (or `Not declared`) and `Disposition: …`. Stage selection keeps
   `aria-pressed`; inline closure stays a `details`. Stage IDs and exact association paths copy
   individually. Authored updates are available in Agenda → Sprints.
4. Ordinary specifications, plans, phases, tasks: `TaskTimeline` — one `hud-panel` per plan with an
   SVG of phase bands, a dashed spine and one status-tone dot per task. Unselected cards stay in
   `foreignObject`; the selected card is normal HTML in `.timeline-selected-row`, aligned with the
   SVG card/spine columns. Its auto-height `.task-tree` drawer is **inside that same `.task-card`**,
   below the summary, retaining Artifacts, Knowledge notes and Project files. SVG segments resume
   before and after the selected row; its decorative geometry continues the phase band and spine.
   The selected card is never rendered twice, and its drawer does not repeat the task heading.
   `.task-summary` is the native keyboard toggle (`aria-expanded`, `aria-controls`, `data-testid`,
   `data-task-path`). Ordinary summary content and whitespace also toggle the card. Copy, links,
   controls, selected text and everything inside the drawer are excluded from that click handler.
   There is no separate Collapse button. Plan and task IDs/paths copy individually outside the
   summary button. Exact-path viewer/navigation behavior is retained, including repeated task IDs.
   Collapse clears task, category and item selection. The selected card, drawer and enclosing plan
   allow the existing fixed viewer without a filtered ancestor or a fixed-height SVG slot.
5. Typed detail — `.disclosure`.
6. `Declared relations` — `.relation-row` with `Outgoing`/`Incoming` badges; `Declared references`;
   `Unresolved declared links` as warning rows.

## Overrides

- Task cards keep plan order and stable, data-driven positions from `layoutTimeline`; heights are
  content estimates per text style (`estimateTaskCardHeight`) for unselected SVG cards. The selected
  HTML card and contained drawer use natural height; they have no SVG height cap or nested card
  scroll. There is no gap between the plan header and the first phase. Card width never represents
  duration. The elapsed estimate is a mono value; `Unavailable` is muted regular text.
- Selected IDs/paths, relation source/target paths and related IDs have separate copy targets.
  Reference labels copy only when they identify a known artifact ID/path or an explicit path;
  descriptive labels and opaque routing handles remain ordinary text. Task items keep their
  existing duplicate-suppression conditions: a path used as the label has one visible field and
  a sibling copy control. Copy is never nested inside a button, link or summary.
- Authored updates are confined to Agenda → Sprints and sprint-group details. Specification,
  outline, plan, phase and task views do not mount the history reader.
