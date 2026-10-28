# Design System Master File

> **LOGIC:** When building a specific view, first check `design-system/work-bundle-gui/pages/[view-name].md`.
> If that file exists, its rules **override** this Master file for that view.
> If not, strictly follow the rules below.

---

**Project:** work-bundle-gui — local, authenticated, read-only WorkBundle observation console
**Surface:** `src/` (React 19 + Vite). Shell (header, workspace console, right sidebar), Dashboard, workspace views
**Updated:** 2026-10-25
**Design Dials:** Variance 4/10 (Console / Structured) | Motion 3/10 (Restrained) | Density 7/10 (Operational, compact)

**Migration status:** complete. Every view uses this system: shell, workspace console and login
(`pages/shell.md`), Dashboard (`pages/dashboard.md`), Overview (`pages/overview.md`), Rules
(`pages/rules.md`), Credentials (`pages/credentials.md`), Specifications with task drawers
(`pages/specifications.md`), Agenda with sprint-group authored updates (`pages/agenda.md`), Knowledge (`pages/knowledge.md`)
and the read-only viewer (`pages/viewer.md`). The legacy `.panel`, `.section-heading`, `.record-row`
and `.commit-id` classes are retired.

---

## Authority

The visual example of record is
`style-templates/pages/86-neo-tech-hud.html` ("Neo-Tech HUD", 未来科技控制台):
deep-space slate ground, translucent frosted panels separated by 1px hairlines, cyan→blue
gradient accents, tone-tinted KPI tiles with a blurred corner glow, pill tracks, status dots,
monospace tabular numerals and a faint particle/grid field. Reproduce that language; do not
fall back to a generic admin dashboard, heavy shadows or saturated full-bleed fills.

Problem class: a **read-only operational observability console**. Reading order is
KPI strip → fleet status → activity → service telemetry → catalog health.

---

## Colour tokens

All tokens live in `src/styles.css` `:root`. **Dark is the default**; light is a complete
counterpart under `:root[data-theme=light]`. `src/theme.ts` owns the theme:

- Preference: no stored value (default) follows the OS `prefers-color-scheme` live; an explicit
  `light`/`dark` in `localStorage` key `workbundle.theme` overrides it. Any other stored value is
  ignored; storage failures fall back to the OS and never throw.
- The header toggle flips the *resolved* theme and stores that choice; the UI has no `system` option.
- `<html data-theme>` always carries the resolved value (set first by a blocking
  inline script in `index.html` that mirrors `resolveTheme`, so there is no flash, then kept by
  `applyTheme()` in `main.tsx`; a test pins the script's key and colours to `theme.ts`). Token selection keys only off `data-theme`, never the media
  query. `color-scheme` follows the active theme; `index.html` declares `color-scheme: dark light`
  and one `theme-color` meta that the store keeps on the resolved background (`#020817`/`#FFFFFF`).
- Consumers that cannot read CSS use `useColorScheme()` / `useTheme()` (`useSyncExternalStore`), so
  Monaco and the WebGL scene switch on the same tick as the tokens.

### Semantic tokens (consumed by every view — names are stable)

| Role | Dark | Light | Variable |
|------|------|-------|----------|
| Page ground | `#020817` | `#FFFFFF` | `--background` |
| Secondary ground | `#060D1D` | `#F1F5F9` | `--background-2` |
| Card / panel solid | `#0B1424` | `#FFFFFF` | `--surface` |
| Raised card, tooltip | `#111C31` | `#F8FAFC` | `--raised` |
| Frosted panel fill | surface 62% | surface 82% | `--panel` |
| Muted fill | `#1E293B` | `#F1F5F9` | `--fill` |
| Soft fill (hover, chips) | `rgba(30,41,59,.42)` | `rgba(241,245,249,.7)` | `--fill-soft` |
| Hairline | `#1E293B` | `#E2E8F0` | `--border` |
| Inner hairline | `rgba(30,41,59,.66)` | `rgba(226,232,240,.9)` | `--border-soft` |
| Bar track | `#1E293B` | `#E2E8F0` | `--track` |
| Text | `#F8FAFC` | `#020817` | `--text` |
| Muted text | `#94A3B8` | `#64748B` | `--muted` |
| Accent text, links, focus | `= --cyan-fg` | `= --cyan-fg` | `--accent` |
| Accent wash (hover, selected) | cyan 14% | cyan 12% | `--accent-wash` |
| Warning text | `= --amber-fg` | `= --amber-fg` | `--warning` |
| Danger text | `= --red-fg` | `= --red-fg` | `--danger` |

### Accent palette

Solids are used for fills, strokes, dots and bars. **Text uses the `-fg` variant only**; the light
theme remaps every `-fg` to a darker text-safe value (≥ 4.5:1 on white).

| Hue | Solid | Dark `-fg` | Light `-fg` | Meaning |
|-----|-------|-----------|-------------|---------|
| Cyan | `#06B6D4` | `#22D3EE` | `#0E7490` | primary accent, brand, active, activity |
| Blue | `#3B82F6` | `#60A5FA` | `#1D4ED8` | secondary series, latency, archived |
| Green | `#22C55E` | `#4ADE80` | `#15803D` | healthy, live, clean, `must` rules |
| Amber | `#F59E0B` | `#FBBF24` | `#B45309` | attention, changes present, active defects, refresh failed |
| Red | `#EF4444` | `#F87171` | `#B91C1C` | unavailable, failures, highest severity |
| Purple | `#A855F7` | `#C084FC` | `#7E22CE` | tertiary series, superseded, notes |

Supporting solids for gradients only: `--emerald #10B981`, `--orange #F97316`, `--pink #EC4899`,
`--indigo #6366F1`. Brand gradient: `--gradient-accent: linear-gradient(90deg, cyan, blue)`; text/icons on it use
`--on-accent` (`#FFFFFF`, both themes). White **text** on cyan fails 4.5:1, so text-bearing
fills (`.primary`) use `--gradient-strong` (`#0E7490 → #1D4ED8`); `--gradient-accent` is for the
brand mark, active icon tiles, nav underline and bars.

Derived tokens: `--heat-1…4` (cyan mixed into `--track`), `--range-bar` (`--muted` 36%) and
`--range-bar-selected` (`= --heat-3`) for the range histogram, `--particle`, `--grid-line`, `--shadow`,
`--shadow-viewer`, `--shadow-tip`.

**Tone classes.** Components take a tone (`cyan|blue|green|amber|red|purple|muted`) and apply
`.tone-*`, which sets `--tone`, `--tone-fg`, `--tone-2`. Never inline hex values in components.

**Status tones** (`statusTone` in `components/dashboard/display.ts`) map a declared status word to a
tone once for every view: red = blocked/failed/rejected/cancelled/abandoned/error; green =
verified/accepted/complete/done/closed/passed/resolved/merged; cyan = in-progress/active/open/running/
approved/ready/current; blue = draft/proposed/pending/planned/todo/queued/new/review; amber =
paused/deferred/on-hold/needs-*/waiting; purple = superseded/archived/deprecated/retired;
anything else or undeclared = muted. The word itself is always shown.

**Scene tokens.** The three.js knowledge scene reads `--scene-ground` (fog and background),
`--scene-sky`/`--scene-horizon` (hemisphere light), `--scene-note`, `--scene-note-selected(-glow)`,
`--scene-tag`, `--scene-tag-focused(-glow)`, `--scene-edge`, `--scene-edge-related`,
`--scene-grid`, `--scene-grid-center`, `--scene-key-light` (directional key light) at runtime (`scenePalette`) and rebuilds when
the resolved theme changes (toggle or OS change while following the system). WebGL cannot parse `color-mix()`, so these tokens stay plain hex
or `rgb()`; anything else falls back to the dark value. Labels use `--scene-label-*`. Both themes
define every scene token.

---

## Typography

- **Sans:** `Inter, 'Noto Sans SC', 'PingFang SC', ui-sans-serif, system-ui, sans-serif` (`--font-sans`).
- **Mono:** `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace` (`--font-mono`).
- **No web-font downloads, CDNs or bundled font files.** The static server does not serve font
  MIME types; families resolve only if installed locally, otherwise the system stack is used.
- Base 14px / 1.5. Page title 24px/650. Panel title 15px/600. Body rows 12.5–13px. Meta 11–12px.
- **All numbers, identifiers, paths, timestamps, codes and counts use `.mono`** (tabular numerals).
- Section captions inside panels (`.hud-panel h3`, column headers): mono 10.5px, uppercase,
  `letter-spacing: .06–.08em`, `--muted`.
- KPI values: mono 26px/700, `letter-spacing: -.02em` (22px under a 600px container).
- Clock: mono 30px/400, `--cyan-fg`.

---

## Spacing, radius, elevation, backdrop

| Token | Value | Usage |
|-------|-------|-------|
| `--radius` | `.5rem` | panels, KPI tiles, disclosures, brand mark |
| `--radius-sm` | `.375rem` | buttons, inputs, tooltips, icon tiles |
| `--radius-pill` | `999px` | badges, chips, tracks, live indicator |

- Panel padding 14–18px; record rows 9–10px vertical × 18px; gaps between dashboard sections 20px.
- Depth comes from 1px hairlines and translucency, **not shadows**. `--shadow` only on the brand
  mark; `--shadow-viewer` on floating viewers; `--shadow-tip` on full-text overlays.
- Frosted blur (`backdrop-filter`) is limited to the header (8px) and `.hud-panel` (4px).
  A panel that hosts a `position: fixed` popup (`.task-tree`, the task viewer) sets
  `backdrop-filter: none` and `overflow: visible`, otherwise the panel becomes the popup's
  containing block and clips it.
- Backdrop: `.app-backdrop` — fixed, `z-index: -1`, `pointer-events: none`, `aria-hidden`; two faint
  radial glows, a 44px grid masked to the top, eight drifting particles. Keep contrast low.

---

## Motion

- `--dur .3s` (hover, nav, tiles), `--dur-fast 150ms` (buttons, rows), `--ease: ease`.
- Allowed: status-dot pulse (2s), bar width transitions (.5s), KPI hover `scale(1.02)` (only under
  `prefers-reduced-motion: no-preference`; the border change applies always),
  particle drift (22–36s).
- `prefers-reduced-motion: reduce` disables all animation and transition globally (already in
  `styles.css`). No parallax, no autoplaying counters, no animated chart entry on refresh.

---

## Component vocabulary

Presentational primitives live in `src/components/viz/` (data in → SVG/CSS out, no fetching,
no derivation). Aggregations live as pure functions in `src/dashboard.ts` with tests. Workspace
views live in `src/components/workspace/`; `App.tsx` keeps the shell and routing. Consumers that
cannot read CSS (Monaco, WebGL) follow `useColorScheme()` in `src/theme.ts`.

| Component | File | Rules |
|-----------|------|-------|
| Panel | `HudPanel` | `.panel-head` (icon `--cyan` + `.ptitle` h2, optional right `aside` for window/state/count), body, optional `.panel-foot` for provenance |
| View container | `.workspace-view` | column of sections, 20px gap; `container: view` drives KPI and grid reflow |
| Stat tiles | `.stat-grid` (`dl`) | 2-up small tiles for a panel's summary facts (label + mono value + optional date) |
| Data table | `.data-table` in `.table-scroll` | schema-stable columns (`recordColumns`), `table-layout: fixed`, cells use `Clip`; missing keys say `Not present`; sticky mono header |
| Repository state | `repository.tsx` | `RepositoryHealth` (dot + count + word per state) and per-repo `Badge`; states clean/changes/unknown/unavailable from `repositoryState` |
| Disclosure | `.disclosure` + `.disclosure-body` | panel-styled `details` for diagnostics and contracts; 44px summary |
| KPI tile | `KpiTile` | `dt` label + icon, `dd` mono value + one detail line + optional visual; tone border 32% (55% hover), `::after` glow; live in a `<dl class="kpi-strip">`. The value sits in a fixed 32px row so captions align across tiles. A missing value (`null` or `Unavailable`) renders the word `Unavailable` muted at 15px regular, never as the 26px headline. A tile tone never encodes a sub-count (e.g. failures): show it as its own labelled `Badge` in the detail |
| Bar / track | `.track` + `.seg` | 8px pill track (`.thin` 6px); `.grad` uses tone→tone-2 gradient |
| Stacked bar | `StackedBar` | proportional segments, 1px gaps; `scale` shares a maximum across rows; `role="img"` with full text label; optional legend |
| Ranked bars | `BarList` | label + mono value as visible text; bar `aria-hidden` |
| Time range | `RangeSlider` | dual-handle range over a daily histogram (`--range-bar`, selected days `--range-bar-selected`); handles and the draggable band are `role="slider"` with readable `aria-valuetext`; geometry and snapping live in `src/timeRange.ts`. Details in `pages/dashboard.md` |
| Sparkline | `Sparkline` | fixed width/height columns + baseline; zero is a visible baseline, not absence |
| Heatmap | `Heatmap`, `HeatmapLegend` | weeks × weekdays (Mon first); one CSS grid: a 28px weekday column plus `repeat(--weeks, minmax(0,1fr))` week tracks, month labels in row 1 on the same tracks; cells are square (`aspect-ratio: 1`) and fill the column, capped at ~30px (grid `max-width`) with a 10px floor before the scroller takes over; 3px gap; levels 0–4 relative to busiest day; legend shows exact count ranges; padding cells are blank, not zero. Month labels (`monthLabels`) need 3 columns of room: a closer label is skipped, except a crowded column-0 partial month yields to the next month. The grid is a single `role="img"` whose `aria-label` summarises range, total, active days and busiest day; cells carry a pointer `title` only and are never in the tab order. By user decision there is no per-day text disclosure (it replaces the earlier reviewer suggestion); the adjacent stat tiles carry the key numbers |
| Ring | `Ring` | 36-unit viewBox, 4px stroke, part of a known whole only |
| Badge | `Badge` | tone pill with optional dot/pulse; text is the meaning |
| Chip | `Chip` | neutral metadata pill (scope, load, surface, code); `mono` for identifiers |
| Status dot | `.dot.tone-*` | always followed by a text label |
| Legend | `LegendItem` | swatch + label + optional value; once per chart, never per row |
| Compact text | `Clip` | single line + ellipsis; DOM text stays complete. When clipped it shows the full text in an overlay portalled to `document.body` (`position: fixed`, measured from the host, copies its font, shifted to stay inside the viewport) so no `overflow: hidden` ancestor clips it; it hides on scroll, resize and Escape. Standalone clips become focusable and open on hover, focus and tap. Inside a button or link pass `focusable={false}`: the overlay follows the parent's hover, focus-within and touch press (no nested tab stops). `Clip` is its own element, never nested in `.chip`; pill styling goes on the clip (`.clip.fact-chip`). Don't rely on `title` for full text |
| Copyable identity/path | `Copyable`, `CopyButton` | Explicit raw value; preserve ordinary text and clipping. Reserve icon space, reveal on hover/focus, retain touch access, and show actual copy success/failure. Copy is a sibling action outside navigation buttons, links and summaries; it never activates them. Never infer a copy target from arbitrary prose or hidden routing keys. |
| Compact record row | `.fleet-row`, `.catalog-row`, `.failure-row` | grid rows, identity · facts · action side by side; secondary lines span the row |
| Disclosure | native `details/summary` | labelled summary ≥ 32px (44px for page-level); content does not change on refresh |
| Buttons | base `button` | `--raised` fill, hairline, `--radius-sm`; `.primary` `--gradient-strong` + white text; `aria-pressed` uses accent wash + accent border; text labels, icon-only only with `aria-label` |
| Focus | `:focus-visible` | 2px `--accent` outline, 2–3px offset; forced colors use `Highlight`. Programmatic focus targets (`#main`, `tabIndex=-1`) show no outline unless focus is keyboard-visible |
| Live indicator | `LiveIndicator` | pill: dot + `Live` / `Refresh failed` / `Connecting` + mono capture time |
| Path chips | `.context-breadcrumbs` `.crumb` | pill buttons (title `Clip` + mono family) joined by chevrons; current crumb uses accent wash + `aria-current` |
| Stage track | `.stage-track` | numbered markers on a hairline spine; stage body holds title, contiguous `Execution path: …`/`Disposition: …` badges, outcome and actions |
| Relation row | `.relation-row` | direction badge (icon + `Outgoing`/`Incoming`) · field, path and owner facts · action |
| SVG task timeline | `TaskTimeline` | phase bands and a dashed spine in the phase tone; one dot per task; task cards carry a 3px status-tone left border; elapsed estimate is a mono value, or muted regular text when `Unavailable`. Geometry comes from `layoutTimeline` (`src/timelineLayout.ts`): cards are as tall as their estimated content (`estimateTaskCardHeight`), the first card follows a 44px phase head, and the SVG has no fixed height attribute (CSS `height:auto`, `xMinYMin`) so it never letterboxes |
| Authored entry | `.sprint-entry` | tone dot on the left hairline (cyan when no status); `Authored status: …` badge; mono times |
| Viewer shell | `.viewer-shell` | 2px accent rule, icon tile, chips for type and scope, mono `READ-ONLY` footer |

---

## Data-visualization rules

1. **Every chart has an accessible name and a text equivalent** (visible numbers, a summary
   sentence or a per-cell label). Decorative bars beside visible numbers are `aria-hidden`.
2. **Colour is never the sole carrier.** Status = dot + word; segments = legend with labels and
   values; severity = badge text.
3. **Truthful states.** `null`/unavailable inputs render `Unavailable` (or the producer's reason),
   never `0`. `Unavailable` is muted and never emphasised (no tone colour, bold or headline size).
   Undeclared statuses keep the muted tone; no CSS rule may recolour `tone-muted`. Short
   `.panel-state` messages reserve 96px, not a full panel. Partial totals state how many inputs were unavailable.
4. **No invented data.** Do not interpolate, smooth, extrapolate or compute rates whose numerator
   and denominator are not the same complete window (e.g. failures are capped at the 50 most
   recent rows, so no failure rate). Zero-fill only inside an observed or explicitly bounded range.
5. **State provenance once** (panel foot or summary): what is counted, from which field, which
   window, what was excluded.
6. **Stable geometry.** Charts and scrolling lists reserve fixed dimensions; loading, empty and
   failure states render inside the same reserved region.
7. **Refresh stability.** The 10s snapshot refresh must not remount or collapse widgets: keys are
   record identities (use `keyed()` for repeats), never list indexes; don't reset scroll or open
   disclosures; don't animate chart entry.
8. **Shared facts once.** When a fact is identical on every row (`sharedValue`), state it once at
   list level and drop it from rows; rows keep only facts that differ.
9. **Threshold scales are documented here** and implemented once in `src/dashboard.ts`.

### Latency threshold scale (`LATENCY_BANDS`, `latencyBand`)

Bands apply to the per-command **median** duration (`medianMs`, middle value; mean of the two
middle values for an even count). Means are not shown: a few very slow runs would dominate them.

| Band | Median latency | Tone | Row treatment |
|------|--------------|------|---------------|
| Fast | < 500 ms | green | value in green-fg; band in sr-only text |
| Moderate | 500 ms – < 2 s | cyan | value in cyan-fg; band in sr-only text |
| Slow | 2 s – < 10 s | amber | bold amber-fg value + visible `Slow` badge |
| Very slow | ≥ 10 s | red | bold red-fg value + visible `Very slow` badge |

Unknown medians have no band, no bar and sort last. Latency lists sort slowest first
(`latencyBySlowest`); the sample count stays visible on every row; a legend states the bands once.

### Sprint member evidence (`memberProgress`, `memberProgressCounts`)

Each ordered sprint member takes exactly one state, first match wins: `unavailable` link (red) →
`closed`, a closure record is retained (green) → `accepted`, an accepted result is retained (cyan) →
`pending`, neither is retained (muted). The bar counts members, so it always sums to the member
count; the record-count tiles beside it stay as they were (distinct evidence paths). `pending`
means only that no evidence is retained, not that work is outstanding.

### Declared-value summaries (`countBy`)

Counts by a declared field, largest first, undeclared (`null`) last and labelled `Not declared`.

---

## Layout and responsive behaviour

- Shell: 72px header (64px ≤ 900px); dashboard grid `main | 280px sidebar`; workspace grid
  `220px console | main | 280px sidebar`.
- Viewport breakpoints (existing): **1150px** (sidebars narrow), **900px** (sidebar moves below
  main), **640px** (phone: single column, header compacts, live time hidden). ≤ 420px hides the
  brand word, keeping the mark.
- Dashboard internals respond to **container width** (`container: dashboard`), not the viewport:
  ≤ 1080px KPI 3-up, fleet rows become two lines with cell labels; ≤ 900px catalog pair stacks;
  ≤ 600px KPI 2-up, fleet rows stack. Catalog panels are their own containers (`catalog`, ≤ 520px).
  Workspace views use `container: view` (≤ 860px grids stack and 4-up KPIs go 2-up; ≤ 560px rows stack).
- Side-by-side panels share row height: the grid stretches, each panel has one fixed height and
  its list flexes and scrolls inside. When stacked, panels size to content and the list keeps a
  bounded height with `overscroll-behavior: auto`, so the page scroll is never trapped.
- Horizontal overflow only in deliberate regions (heatmap scroller, which starts at the latest week).

---

## Accessibility

- Text contrast ≥ 4.5:1 in both themes (use `-fg` tones for text).
- Visible focus on every interactive element; truncated text is reachable by keyboard and touch.
- Touch targets ≥ 32px in dense rows, ≥ 44px for page-level controls and disclosures.
- Landmarks and headings: one `h1` per view; panels are `section` with `aria-labelledby`.
- `prefers-reduced-motion` stops all motion; `forced-colors` keeps borders, focus and data colours
  (`forced-color-adjust: none` on data marks).
- Preserve existing skip link, `aria-current`, `aria-pressed`, `aria-busy`, `role="status"`/`alert`.

---

## Do / Don't

**Do**
- Compose primitives from `components/viz`; add a primitive only when a second consumer exists
  or the chart class is genuinely new.
- Derive in pure, tested functions; pass plain data to components.
- Put shared guidance (legend, column labels, provenance) once per panel.
- Keep compact rows for repeated records; preserve record counts.

**Don't**
- ❌ Add a chart library or web fonts without controller approval.
- ❌ Hard-code colours in components or new CSS; add a token instead.
- ❌ Use big cards for repeated records, or repeat a label/subtitle that the layout already shows.
- ❌ Show `0` for unknown, or a rate from capped samples.
- ❌ Rely on native `title` as the only full-text path.
- ❌ Animate on data refresh, or shift layout when data changes.
- ❌ Leave tombstone comments or legacy class aliases after migrating a view.

---

## Pre-delivery checklist

- [ ] Dark and light verified via system preference at ≥1440, 1150, 900 and 390px
- [ ] Switching the system scheme re-themes the knowledge scene and Monaco without losing camera pose or selection
- [ ] Every chart has a name and a text equivalent; no colour-only meaning
- [ ] Unavailable/empty/failure states render inside reserved regions
- [ ] Refresh (10s) does not remount, collapse or shift widgets
- [ ] Keyboard: focus visible, truncated text reachable, all actions named
- [ ] Identifiers in narrow boxes (sidebar, console, tiles) stay single-line via `Clip`, never wrap mid-token
- [ ] `pnpm typecheck`, `pnpm build`, `pnpm test:frontend`, `tests/dashboard.test.ts` pass
