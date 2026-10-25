# Specifications Overrides

> **SURFACE:** `#/workspace` operation `specifications` —
> `src/components/workspace/SpecificationExplorer.tsx`, `src/components/TaskTimeline.tsx`,
> `src/components/SprintTimeline.tsx`

## List view

1. Page heading `Specifications`; an exact-selection warning when the routed specification is missing.
2. `HudPanel` `Admitted specifications` (aside: count badge):
   - summary strip (only when records exist): lifecycle-location `StackedBar` + legend, and
     declared-status badges with mono counts (`countBy`, undeclared last);
   - `.specification-row` buttons: title `Clip` + mono id, `family · path` `Clip`, fact badges, purpose `Clip`.
3. Observation diagnostics — closed `.disclosure`.

| Widget | Data source | Derivation | Visual | Text equivalent |
|--------|-------------|------------|--------|-----------------|
| Lifecycle summary | `specifications[].lifecycle` | `countBy` | `StackedBar` + legend | legend labels and counts |
| Status summary | `specifications[].status` | `countBy`, `statusTone` | badges + mono counts | status word + count |
| Facts | `status`, `lifecycle`, `artifactType`, `schemaVersion`, gate keys | none | status badge, chips | sr-only `Declared status:`/`Lifecycle location:`/`Type:` prefixes; gate chips are `key: value` |

Clipped text inside a row button uses `focusable={false}`: hovering, keyboard focus or a touch press on
the row reveals the full text in the portalled overlay; the DOM text stays complete. Row ids and gate
fact chips are `Clip`s (`.record-id`, `.clip.fact-chip`), never wrapping ids.

## Detail view

1. Back link, then `.context-breadcrumbs` path chips (`nav` `Specification context`, `aria-current` on the selected crumb).
2. Heading: `h1` title, mono id, `family · path`, fact badges, purpose, `Read {family}`.
   Purpose is a keyboard-reachable reading region capped at the smaller of six text lines and
   `24dvh`; overflowing text scrolls within it. Short purposes keep their natural height.
3. Authored updates (`SprintTimeline`, `hud-panel`).
4. Outline specifications: `Declared stages` panel with `.stage-track`. Badge text stays one run:
   `Execution path: …` (or `Not declared`) and `Disposition: …`. `Show stage timeline` keeps
   `aria-pressed`; inline closure stays a `details`.
5. Ordinary specifications, plans, phases, tasks: `TaskTimeline` — one `hud-panel` per plan with an
   SVG of phase bands, a dashed spine, one status-tone dot per task and `foreignObject` task-card
   buttons (`aria-expanded`, `data-testid`, `data-task-path`). The expanded task tree is a
   `hud-panel` with category toggles; it has no `backdrop-filter` so its fixed viewer is not clipped.
6. Typed detail — `.disclosure`.
7. `Declared relations` — `.relation-row` with `Outgoing`/`Incoming` badges; `Declared references`;
   `Unresolved declared links` as warning rows.

## Overrides

- Task cards keep plan order and stable, data-driven positions from `layoutTimeline`; heights are
  content estimates per text style (`estimateTaskCardHeight`), the card itself is `height:auto` capped
  by its slot, and there is no gap between the plan header and the first phase. Card width never
  represents duration. The elapsed estimate is a mono value; `Unavailable` is muted regular text.
- Authored history keeps its reader, pagination (`Load later entries`), cancellation and truthful
  empty/partial notices; only chrome changed. Entries without `display_status` keep a muted dot.
