/**
 * Self-contained CSS stylesheet for the WorkBundle SEP-1865 MCP App iframe bundle.
 * Follows modern-web-guidance: color-scheme light/dark, container queries with @media fallback,
 * accessible tabs with forced-colors-safe indicator, compact sticky header, and native <details> accordions.
 */

export const PRESENTATION_CARD_STYLES = `
:root {
  color-scheme: light dark;
  --wb-bg: var(--color-background-primary, #060b14);
  --wb-bg-secondary: var(--color-background-secondary, #0f172a);
  --wb-bg-tertiary: var(--color-background-tertiary, #162033);
  --wb-fill-soft: rgba(30, 41, 59, 0.55);
  --wb-text: var(--color-text-primary, #f8fafc);
  --wb-text-muted: var(--color-text-secondary, #94a3b8);
  --wb-border: var(--color-border-primary, rgba(148, 163, 184, 0.22));
  --wb-border-soft: rgba(148, 163, 184, 0.13);
  --wb-cyan: #06b6d4;
  --wb-accent: var(--color-text-info, #22d3ee);
  --wb-blue: var(--color-text-info, #60a5fa);
  --wb-success: var(--color-text-success, #4ade80);
  --wb-warning: var(--color-text-warning, #fbbf24);
  --wb-danger: var(--color-text-danger, #f87171);
  --wb-purple: #c084fc;
  --wb-on-accent: #ffffff;
  --wb-accent-wash: color-mix(in srgb, var(--wb-accent) 14%, transparent);
  --wb-font: var(--font-sans, Inter, system-ui, -apple-system, sans-serif);
  --wb-font-mono: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  --wb-radius: 10px;
  --wb-radius-sm: 7px;
  --wb-scrollbar-track: #0a111e;
  --wb-scrollbar-thumb: #334155;
  accent-color: var(--wb-accent);
  scrollbar-color: var(--wb-scrollbar-thumb) var(--wb-scrollbar-track);
}

@media (prefers-color-scheme: light) {
  :root:not([data-theme="dark"]) {
    --wb-bg: var(--color-background-primary, #f8fafc);
    --wb-bg-secondary: var(--color-background-secondary, #ffffff);
    --wb-bg-tertiary: var(--color-background-tertiary, #f1f5f9);
    --wb-fill-soft: rgba(241, 245, 249, 0.85);
    --wb-text: var(--color-text-primary, #0f172a);
    --wb-text-muted: var(--color-text-secondary, #475569);
    --wb-border: var(--color-border-primary, #cbd5e1);
    --wb-border-soft: #e2e8f0;
    --wb-cyan: #0891b2;
    --wb-accent: var(--color-text-info, #0e7490);
    --wb-blue: #1d4ed8;
    --wb-success: var(--color-text-success, #15803d);
    --wb-warning: var(--color-text-warning, #b45309);
    --wb-danger: var(--color-text-danger, #b91c1c);
    --wb-purple: #7e22ce;
    --wb-scrollbar-track: #f1f5f9;
    --wb-scrollbar-thumb: #94a3b8;
  }
}

:root[data-theme="light"] {
  color-scheme: light;
  --wb-bg: var(--color-background-primary, #f8fafc);
  --wb-bg-secondary: var(--color-background-secondary, #ffffff);
  --wb-bg-tertiary: var(--color-background-tertiary, #f1f5f9);
  --wb-fill-soft: rgba(241, 245, 249, 0.85);
  --wb-text: var(--color-text-primary, #0f172a);
  --wb-text-muted: var(--color-text-secondary, #475569);
  --wb-border: var(--color-border-primary, #cbd5e1);
  --wb-border-soft: #e2e8f0;
  --wb-cyan: #0891b2;
  --wb-accent: var(--color-text-info, #0e7490);
  --wb-blue: #1d4ed8;
  --wb-success: var(--color-text-success, #15803d);
  --wb-warning: var(--color-text-warning, #b45309);
  --wb-danger: var(--color-text-danger, #b91c1c);
  --wb-purple: #7e22ce;
  --wb-scrollbar-track: #f1f5f9;
  --wb-scrollbar-thumb: #94a3b8;
}

:root[data-theme="dark"] {
  color-scheme: dark;
  --wb-bg: var(--color-background-primary, #060b14);
  --wb-bg-secondary: var(--color-background-secondary, #0f172a);
  --wb-bg-tertiary: var(--color-background-tertiary, #162033);
  --wb-fill-soft: rgba(30, 41, 59, 0.55);
  --wb-text: var(--color-text-primary, #f8fafc);
  --wb-text-muted: var(--color-text-secondary, #94a3b8);
  --wb-border: var(--color-border-primary, rgba(148, 163, 184, 0.22));
  --wb-border-soft: rgba(148, 163, 184, 0.13);
  --wb-cyan: #06b6d4;
  --wb-accent: var(--color-text-info, #22d3ee);
  --wb-blue: #60a5fa;
  --wb-success: var(--color-text-success, #4ade80);
  --wb-warning: var(--color-text-warning, #fbbf24);
  --wb-danger: var(--color-text-danger, #f87171);
  --wb-purple: #c084fc;
  --wb-scrollbar-track: #0a111e;
  --wb-scrollbar-thumb: #334155;
}

@supports not (scrollbar-color: auto) {
  .wb-scroller::-webkit-scrollbar,
  .wb-flow-viewport::-webkit-scrollbar {
    width: 8px;
    height: 8px;
  }
  .wb-scroller::-webkit-scrollbar-track,
  .wb-flow-viewport::-webkit-scrollbar-track {
    background: var(--wb-scrollbar-track);
  }
  .wb-scroller::-webkit-scrollbar-thumb,
  .wb-flow-viewport::-webkit-scrollbar-thumb {
    background: var(--wb-scrollbar-thumb);
    border-radius: 5px;
  }
}

* { box-sizing: border-box; }

body {
  margin: 0;
  padding:
    var(--safe-area-inset-top, 10px)
    var(--safe-area-inset-right, 10px)
    var(--safe-area-inset-bottom, 10px)
    var(--safe-area-inset-left, 10px);
  background: var(--wb-bg);
  color: var(--wb-text);
  font-family: var(--wb-font);
  font-size: 13px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
}

button, select, input { font: inherit; color: inherit; }

button:focus-visible,
select:focus-visible,
summary:focus-visible,
[tabindex="0"]:focus-visible {
  outline: 2px solid var(--wb-accent);
  outline-offset: 2px;
}

.wb-mono {
  font-family: var(--wb-font-mono);
  font-variant-numeric: tabular-nums;
}

.wb-num {
  font-variant-numeric: tabular-nums;
}

/* ---------- Legacy Simple Card (preserved) ---------- */
.wb-card {
  border: 1px solid var(--wb-border);
  border-radius: var(--wb-radius);
  background: var(--wb-bg-secondary);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.wb-card-head { display: flex; flex-direction: column; gap: 4px; }
.wb-card-badges { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.wb-card-title { margin: 0; font-size: 15px; font-weight: 650; }
.wb-card-subtitle, .wb-card-summary, .wb-card-muted { margin: 0; color: var(--wb-text-muted); }
.wb-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid var(--wb-border);
  background: var(--wb-bg-tertiary);
  white-space: nowrap;
}
.wb-badge.tone-cyan { color: var(--wb-accent); border-color: color-mix(in srgb, var(--wb-accent) 40%, var(--wb-border)); }
.wb-badge.tone-blue { color: var(--wb-blue); border-color: color-mix(in srgb, var(--wb-blue) 40%, var(--wb-border)); }
.wb-badge.tone-green { color: var(--wb-success); border-color: color-mix(in srgb, var(--wb-success) 40%, var(--wb-border)); }
.wb-badge.tone-amber { color: var(--wb-warning); border-color: color-mix(in srgb, var(--wb-warning) 40%, var(--wb-border)); }
.wb-badge.tone-red { color: var(--wb-danger); border-color: color-mix(in srgb, var(--wb-danger) 45%, var(--wb-border)); }
.wb-badge.tone-purple { color: var(--wb-purple); border-color: color-mix(in srgb, var(--wb-purple) 40%, var(--wb-border)); }
.wb-badge.tone-muted { color: var(--wb-text-muted); }

.wb-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(92px, 1fr)); gap: 8px; margin: 0; }
.wb-metric { background: var(--wb-bg); border: 1px solid var(--wb-border); border-radius: 8px; padding: 8px; }
.wb-metric dt { font-size: 11px; color: var(--wb-text-muted); }
.wb-metric dd { margin: 2px 0 0; font-size: 14px; font-weight: 650; font-variant-numeric: tabular-nums; }
.wb-highlights { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
.wb-highlights li { background: var(--wb-bg); border: 1px solid var(--wb-border); border-radius: 8px; padding: 8px 10px; }
.wb-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.wb-open-link {
  appearance: none;
  border: 1px solid transparent;
  background: var(--wb-cyan);
  color: var(--wb-on-accent);
  font-weight: 600;
  font-size: 12px;
  padding: 6px 11px;
  border-radius: 6px;
  cursor: pointer;
}
.wb-open-link:hover { opacity: 0.92; }
.wb-open-link:disabled { opacity: 0.55; cursor: default; }

/* ---------- Rich Hydrated App Shell ---------- */
.wb-app-shell {
  container-type: inline-size;
  container-name: wb-shell;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.wb-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 5px 10px;
  min-height: 28px;
  border-radius: 6px;
  border: 1px solid var(--wb-border);
  background: var(--wb-bg-tertiary);
  color: var(--wb-text);
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
}
.wb-btn:hover:not(:disabled) {
  border-color: var(--wb-accent);
  background: var(--wb-accent-wash);
  color: var(--wb-accent);
}
.wb-btn:disabled { opacity: 0.5; cursor: default; }
.wb-btn-primary {
  background: var(--wb-cyan);
  border-color: transparent;
  color: var(--wb-on-accent);
}
.wb-btn-primary:hover:not(:disabled) {
  background: var(--wb-cyan);
  color: var(--wb-on-accent);
  opacity: 0.92;
}

/* ---------- Global Orchestration Lifecycle Header ---------- */
.wb-global-header {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.wb-header-bar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  padding: 7px 10px;
  border: 1px solid var(--wb-border);
  border-radius: var(--wb-radius);
  background: color-mix(in srgb, var(--wb-bg-secondary) 94%, transparent);
  backdrop-filter: blur(8px);
}

.wb-header-identity {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1 1 200px;
}

.wb-workspace-select {
  min-width: 0;
  max-width: 190px;
  padding: 4px 8px;
  min-height: 28px;
  border-radius: 6px;
  border: 1px solid var(--wb-border);
  background: var(--wb-bg);
  font-size: 12px;
  font-weight: 600;
}

.wb-spec-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--wb-fill-soft);
  border: 1px solid var(--wb-border-soft);
  font-size: 12px;
  font-weight: 600;
}
.wb-spec-chip-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wb-spec-chip > .wb-badge {
  flex-shrink: 0;
}

.wb-header-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.wb-header-meta-strip {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--wb-border-soft);
  border-radius: var(--wb-radius);
  background: var(--wb-bg-secondary);
}

.wb-lifecycle-rail {
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 10px;
  margin: 0;
  padding: 0;
}

.wb-rail-step {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--wb-text-muted);
}
.wb-rail-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: currentColor;
  opacity: 0.65;
}
.wb-rail-step.is-done { color: var(--wb-success); }
.wb-rail-step.is-done .wb-rail-dot { opacity: 1; }
.wb-rail-step.is-current { color: var(--wb-accent); font-weight: 650; }
.wb-rail-step.is-current .wb-rail-dot { opacity: 1; box-shadow: 0 0 0 2px var(--wb-accent-wash); }
.wb-rail-step.is-blocked { color: var(--wb-danger); font-weight: 650; }
.wb-rail-step.is-blocked .wb-rail-dot { opacity: 1; }

.wb-header-signals {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.wb-jump-pill {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--wb-border);
  background: var(--wb-bg);
  color: var(--wb-accent);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.wb-jump-pill:hover {
  border-color: var(--wb-accent);
  background: var(--wb-accent-wash);
}
.wb-jump-pill.tone-red {
  color: var(--wb-danger);
  border-color: color-mix(in srgb, var(--wb-danger) 45%, var(--wb-border));
}

.wb-stacked-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}
.wb-stacked-bar {
  flex: 1;
  min-width: 80px;
  height: 6px;
  border-radius: 999px;
  background: var(--wb-bg-tertiary);
  overflow: hidden;
  display: flex;
}
.wb-stacked-seg { height: 100%; }
.wb-stacked-seg.tone-green { background: var(--wb-success); }
.wb-stacked-seg.tone-blue { background: var(--wb-blue); }
.wb-stacked-seg.tone-cyan { background: var(--wb-cyan); }
.wb-stacked-seg.tone-red { background: var(--wb-danger); }
.wb-stacked-seg.tone-muted { background: var(--wb-text-muted); opacity: 0.4; }
.wb-stacked-caption {
  font-size: 11px;
  color: var(--wb-text-muted);
  white-space: nowrap;
}

/* ---------- Tabs (modern-web-guidance: single row scroll, ::after border indicator, zero styles on tabpanel) ---------- */
.wb-tabs-root {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.wb-tablist {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 4px;
  border-bottom: 1px solid var(--wb-border);
}

.wb-tab {
  position: relative;
  flex: none;
  scroll-snap-align: start;
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 7px 10px;
  min-height: 34px;
  border: 0;
  border-radius: 6px 6px 0 0;
  background: transparent;
  color: var(--wb-text-muted);
  font-size: 12.5px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
}
.wb-tab:hover {
  color: var(--wb-text);
  background: var(--wb-fill-soft);
}
.wb-tab[aria-selected="true"] {
  color: var(--wb-accent);
}
.wb-tab[aria-selected="true"]::after {
  content: "";
  position: absolute;
  inset: auto 0 0;
  border-block-end: 2.5px solid var(--wb-accent);
}
.wb-tab-count {
  padding: 0 5px;
  border-radius: 999px;
  background: var(--wb-bg-tertiary);
  color: var(--wb-text);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.wb-tab-count.is-danger {
  color: var(--wb-danger);
}

.wb-tabs-panels {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  min-width: 0;
}
.wb-tabs-panels > [role="tabpanel"] {
  grid-area: 1 / 1;
  min-width: 0;
}
.wb-tabs-panels > [role="tabpanel"][hidden] {
  pointer-events: none;
  position: relative;
  z-index: 0;
}
.wb-tabs-panels > [role="tabpanel"]:not([hidden]) {
  position: relative;
  z-index: 2;
}
.wb-tabpanel-inner {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

/* ---------- Panels & Cards ---------- */
.wb-panel {
  border: 1px solid var(--wb-border);
  border-radius: var(--wb-radius);
  background: var(--wb-bg-secondary);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.wb-panel-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.wb-section-title {
  margin: 0;
  font-size: 13px;
  font-weight: 650;
  color: var(--wb-text);
}

.wb-kpi-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
  margin: 0;
}
.wb-kpi-card {
  background: var(--wb-bg);
  border: 1px solid var(--wb-border-soft);
  border-radius: var(--wb-radius-sm);
  padding: 7px 9px;
}
.wb-kpi-card dt {
  font-size: 11px;
  color: var(--wb-text-muted);
}
.wb-kpi-card dd {
  margin: 2px 0 0;
  font-size: 15px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.wb-activity-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}

.wb-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.wb-row-btn {
  width: 100%;
  text-align: left;
  appearance: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border-radius: var(--wb-radius-sm);
  border: 1px solid var(--wb-border-soft);
  background: var(--wb-bg);
  cursor: pointer;
}
.wb-row-btn:hover {
  border-color: var(--wb-accent);
  background: var(--wb-accent-wash);
}
.wb-row-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
}
.wb-row-title {
  font-weight: 600;
  font-size: 12.5px;
  color: var(--wb-text);
}
.wb-row-detail {
  font-size: 11.5px;
  color: var(--wb-text-muted);
  margin: 0;
}

.wb-filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.wb-filter-pill {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  min-height: 26px;
  border-radius: 999px;
  border: 1px solid var(--wb-border);
  background: var(--wb-bg);
  color: var(--wb-text-muted);
  font-size: 11.5px;
  font-weight: 550;
  cursor: pointer;
}
.wb-filter-pill:hover { color: var(--wb-text); border-color: var(--wb-accent); }
.wb-filter-pill.is-selected {
  background: var(--wb-accent-wash);
  border-color: var(--wb-accent);
  color: var(--wb-accent);
}

/* ---------- Overview & Scope ---------- */
.wb-purpose-hero {
  border: 1px solid color-mix(in srgb, var(--wb-accent) 28%, var(--wb-border));
  border-radius: var(--wb-radius);
  background: linear-gradient(135deg, color-mix(in srgb, var(--wb-cyan) 8%, var(--wb-bg-secondary)), var(--wb-bg-secondary));
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.wb-purpose-text { margin: 0; font-size: 13px; color: var(--wb-text); }
.wb-chip-row { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.wb-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--wb-bg);
  border: 1px solid var(--wb-border-soft);
  font-size: 11px;
  color: var(--wb-text-muted);
}

.wb-item-card {
  border: 1px solid var(--wb-border-soft);
  border-radius: var(--wb-radius-sm);
  background: var(--wb-bg);
  padding: 9px 10px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.wb-item-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}
.wb-item-body { margin: 0; font-size: 12.5px; color: var(--wb-text); }

/* ---------- Native <details> Accordions (never headings inside summary) ---------- */
details.wb-accordion {
  border: 1px solid var(--wb-border-soft);
  border-radius: var(--wb-radius-sm);
  background: var(--wb-bg);
  padding: 0;
}
details.wb-accordion[open] {
  border-color: color-mix(in srgb, var(--wb-accent) 36%, var(--wb-border));
}
details.wb-accordion > summary {
  list-style: none;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 10px;
  cursor: pointer;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-text);
}
details.wb-accordion > summary::-webkit-details-marker { display: none; }
details.wb-accordion > summary::before {
  content: "";
  width: 0;
  height: 0;
  border-style: solid;
  border-width: 4px 0 4px 6px;
  border-color: transparent transparent transparent var(--wb-text-muted);
  flex-shrink: 0;
}
details.wb-accordion[open] > summary::before {
  transform: rotate(90deg);
  border-color: transparent transparent transparent var(--wb-accent);
}
@media (prefers-reduced-motion: no-preference) {
  details.wb-accordion > summary::before { transition: transform 0.16s ease; }
}
.wb-accordion-summary-main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
}
.wb-accordion-body {
  padding: 8px 10px 10px;
  border-top: 1px solid var(--wb-border-soft);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* ---------- Flowchart & Node Inspector ---------- */
.wb-flow-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.wb-flow-zoom {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.wb-flow-breadcrumbs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
}
.wb-flow-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  min-width: 0;
}
.wb-flow-viewport {
  border: 1px solid var(--wb-border);
  border-radius: var(--wb-radius);
  background: var(--wb-bg);
  overflow: auto;
  min-height: 180px;
  max-height: 440px;
  padding: 6px;
}
.wb-flow-svg { display: block; }
.wb-flow-svg.is-fit {
  width: 100%;
  height: auto;
}
.wb-flow-edges,
.wb-flow-edge-labels {
  pointer-events: none;
}
.wb-flow-edge {
  fill: none;
  stroke: var(--wb-text-muted);
  stroke-width: 1.6;
  opacity: 0.7;
}
.wb-flow-edge-label-bg {
  fill: var(--wb-bg);
  stroke: var(--wb-border-soft);
  stroke-width: 1;
  opacity: 0.94;
}
.wb-flow-edge-label {
  fill: var(--wb-text-muted);
  font-size: 10px;
  font-family: var(--wb-font);
  dominant-baseline: central;
}
.wb-flow-node {
  cursor: pointer;
  pointer-events: all;
}
.wb-flow-node-box {
  fill: var(--wb-bg-secondary);
  stroke: var(--wb-border);
  stroke-width: 1.25;
}
.wb-flow-node.is-selected .wb-flow-node-box {
  stroke: var(--wb-accent);
  stroke-width: 2.2;
}
.wb-flow-node-accent { fill: var(--wb-cyan); }
.wb-flow-node.tone-blue .wb-flow-node-accent { fill: var(--wb-blue); }
.wb-flow-node.tone-green .wb-flow-node-accent { fill: var(--wb-success); }
.wb-flow-node.tone-amber .wb-flow-node-accent { fill: var(--wb-warning); }
.wb-flow-node.tone-purple .wb-flow-node-accent { fill: var(--wb-purple); }
.wb-flow-node-kind {
  fill: var(--wb-text-muted);
  font-size: 9.5px;
  font-weight: 600;
  font-family: var(--wb-font-mono);
}
.wb-flow-node-title {
  fill: var(--wb-text);
  font-size: 11.5px;
  font-weight: 650;
  font-family: var(--wb-font);
}
.wb-flow-node-meta {
  fill: var(--wb-text-muted);
  font-size: 10px;
  font-family: var(--wb-font-mono);
}
.wb-flow-arrow-fill { fill: var(--wb-text-muted); }

.wb-flow-inspector {
  border: 1px solid var(--wb-border);
  border-radius: var(--wb-radius);
  background: var(--wb-bg-secondary);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

/* ---------- Open Questions ---------- */
.wb-oq-card {
  border: 1px solid var(--wb-border);
  border-left: 3px solid var(--wb-warning);
  border-radius: var(--wb-radius-sm);
  background: var(--wb-bg);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.wb-oq-card.is-blocking { border-left-color: var(--wb-danger); }
.wb-oq-card.is-resolved { border-left-color: var(--wb-success); }
.wb-oq-callout {
  border: 1px solid color-mix(in srgb, var(--wb-warning) 35%, var(--wb-border));
  border-radius: 6px;
  background: color-mix(in srgb, var(--wb-warning) 8%, var(--wb-bg-secondary));
  padding: 7px 9px;
  font-size: 12px;
}
.wb-oq-options {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 5px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.wb-oq-option {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 6px 8px;
  border: 1px solid var(--wb-border-soft);
  border-radius: 6px;
  background: var(--wb-bg-secondary);
  font-size: 12px;
}
.wb-oq-letter {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  background: var(--wb-bg-tertiary);
  color: var(--wb-accent);
  font-size: 11px;
  font-weight: 700;
  flex-shrink: 0;
}

/* ---------- Plans & Timeline ---------- */
.wb-phase-lane {
  border: 1px solid var(--wb-border);
  border-left: 3px solid var(--wb-cyan);
  border-radius: var(--wb-radius);
  background: var(--wb-bg-secondary);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.wb-phase-lane.tone-green { border-left-color: var(--wb-success); }
.wb-phase-lane.tone-red { border-left-color: var(--wb-danger); }
.wb-phase-lane.tone-amber { border-left-color: var(--wb-warning); }
.wb-task-meta-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}
.wb-meta-box {
  border: 1px solid var(--wb-border-soft);
  border-radius: 6px;
  background: var(--wb-bg-secondary);
  padding: 7px 9px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.wb-meta-label {
  font-size: 10.5px;
  font-weight: 650;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--wb-text-muted);
}

.wb-error-banner {
  border: 1px solid color-mix(in srgb, var(--wb-danger) 45%, var(--wb-border));
  border-radius: var(--wb-radius-sm);
  background: color-mix(in srgb, var(--wb-danger) 10%, var(--wb-bg-secondary));
  color: var(--wb-danger);
  padding: 7px 10px;
  font-size: 12px;
}

/* ---------- Size-Aware Responsive Layouts (@media fallback + @container queries) ---------- */
@media (min-width: 520px) {
  .wb-kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .wb-oq-options { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .wb-task-meta-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (min-width: 760px) {
  .wb-kpi-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); }
  .wb-activity-split { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .wb-flow-workspace { grid-template-columns: minmax(0, 1fr) 290px; align-items: start; }
}

@supports (container-type: inline-size) {
  @media (min-width: 520px) {
    .wb-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .wb-oq-options { grid-template-columns: minmax(0, 1fr); }
    .wb-task-meta-grid { grid-template-columns: minmax(0, 1fr); }
  }
  @media (min-width: 760px) {
    .wb-activity-split { grid-template-columns: minmax(0, 1fr); }
    .wb-flow-workspace { grid-template-columns: minmax(0, 1fr); }
  }

  @container (min-width: 520px) {
    .wb-kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .wb-oq-options { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .wb-task-meta-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }

  @container (min-width: 760px) {
    .wb-kpi-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); }
    .wb-activity-split { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .wb-flow-workspace { grid-template-columns: minmax(0, 1fr) 290px; align-items: start; }
  }
}
`;
