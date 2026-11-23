import {useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent} from 'react';
import {ChevronRight, Minus, Plus, Maximize2} from 'lucide-react';
import type {FlowNode, FlowProjection} from '../../../shared/semantic-flows.ts';
import {layoutSemanticFlow, type FlowLayout} from '../../semanticFlowLayout.ts';
import type {NodeAttributeBadge, ResolvedNodeAttributes} from '../../specFlowModel.ts';
import {Clip} from '../viz/Clip.tsx';

interface Props {
  projection: FlowProjection;
  selectedId: string;
  busy: boolean;
  focused?: boolean;
  nodeAttributes?: ReadonlyMap<string, ResolvedNodeAttributes>;
  onSelect: (id: string) => void;
  onBrowse: (id: string) => void;
}

export function flowGraphViewKey(p: FlowProjection): string {
  return JSON.stringify([
    p.scope.workspace_id,
    p.scope.source_kind,
    p.scope.source_id,
    p.scope.view,
    p.scope.operation,
    p.scope.node_id ?? '',
    p.generation ?? '',
  ]);
}

const flowGraphScopeKey = (p: FlowProjection) =>
  JSON.stringify([
    p.scope.workspace_id,
    p.scope.source_kind,
    p.scope.source_id,
    p.scope.view,
    p.scope.operation,
    p.scope.node_id ?? '',
  ]);

export function fitGraphZoom(viewportWidth: number | undefined, layoutWidth: number | undefined): number {
  if (!layoutWidth || layoutWidth <= 0 || !viewportWidth || viewportWidth <= 0) return 1;
  return Math.min(1, viewportWidth / layoutWidth);
}

export function initialGraphZoom(viewportWidth: number | undefined, layoutWidth: number | undefined): number {
  if (!layoutWidth || layoutWidth <= 0 || !viewportWidth || viewportWidth <= 0) return 1;
  return Math.max(0.52, Math.min(1, viewportWidth / layoutWidth));
}

const kindTone = (n: FlowNode, attrs?: ResolvedNodeAttributes) => {
  if (attrs?.planMeta?.kind === 'goal') return 'cyan';
  if (attrs?.planMeta?.kind === 'outcome') return 'green';
  if (attrs?.planMeta?.kind === 'step') return 'purple';
  if (n.semantic_state === 'proposed') return 'amber';
  if (n.boundary) return 'muted';
  switch (n.kind) {
    case 'repository':
      return 'cyan';
    case 'capability':
    case 'behavior':
      return 'blue';
    case 'component':
    case 'action':
      return 'purple';
    case 'group':
      return 'green';
    default:
      return 'cyan';
  }
};

const kindLabel = (n: FlowNode, view: FlowProjection['scope']['view'], attrs?: ResolvedNodeAttributes) => {
  if (attrs?.planMeta?.kind === 'goal') return 'Goal';
  if (attrs?.planMeta?.kind === 'step') return `Step ${attrs.planMeta.stepOrder}`;
  if (attrs?.planMeta?.kind === 'outcome') return 'Outcome';
  if (n.semantic_state === 'proposed') return 'Proposed';
  if (n.boundary) return 'Outside this level';
  return n.kind ?? (view === 'business' ? 'Behavior' : 'Approach');
};

function NodeAttributePills({badges}: {badges: readonly NodeAttributeBadge[]}) {
  if (!badges.length) return null;
  const visible = badges.slice(0, 4);
  const overflow = badges.length - visible.length;
  return (
    <div className="flow-node-attrs">
      {visible.map(badge => (
        <span key={badge.key} className={`flow-node-attr-pill tone-${badge.tone}`}>
          {badge.label}
        </span>
      ))}
      {overflow > 0 && <span className="flow-node-attr-pill tone-muted">+{overflow}</span>}
    </div>
  );
}

export function SemanticFlow({
  projection: p,
  selectedId,
  busy,
  focused = false,
  nodeAttributes,
  onSelect,
  onBrowse,
}: Props) {
  const [arranged, setArranged] = useState<{projection: FlowProjection; scopeKey: string; layout: FlowLayout} | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'graph' | 'list'>('graph');
  const [zoom, setZoom] = useState(1);
  const [hoveredId, setHoveredId] = useState('');
  const [panning, setPanning] = useState(false);
  const scopeKey = flowGraphScopeKey(p);
  // Keep the previous layout visible during same-scope revision updates so the canvas never blanks.
  const layout = arranged && (arranged.projection === p || arranged.scopeKey === scopeKey) ? arranged.layout : null;
  const viewport = useRef<HTMLDivElement>(null);
  const fittedViewKey = useRef('');
  const marker = useId().replaceAll(':', '');
  const activeMarker = marker + '-active';
  const panRef = useRef<{startX: number; startY: number; scrollLeft: number; scrollTop: number} | null>(null);

  useEffect(() => {
    let active = true;
    const viewKey = flowGraphViewKey(p);
    const nextScopeKey = flowGraphScopeKey(p);
    setError('');
    layoutSemanticFlow(p, nodeAttributes)
      .then(next => {
        if (!active) return;
        setArranged({projection: p, scopeKey: nextScopeKey, layout: next});
        if (p.nodes.length > 0 && fittedViewKey.current !== viewKey) {
          fittedViewKey.current = viewKey;
          setZoom(initialGraphZoom(viewport.current?.clientWidth, next.width));
        }
      })
      .catch(() => {
        if (active) setError('Graph layout is unavailable. Read the nodes and relations as a list.');
      });
    return () => {
      active = false;
    };
  }, [p, nodeAttributes]);

  const focusId = hoveredId || selectedId;
  const {connectedEdges, connectedNodes} = useMemo(() => {
    const edges = new Set<string>();
    const nodes = new Set<string>();
    if (!focusId) return {connectedEdges: edges, connectedNodes: nodes};
    nodes.add(focusId);
    for (const r of p.relations) {
      if (r.source_id === focusId || r.target_id === focusId) {
        edges.add(r.id);
        nodes.add(r.source_id);
        nodes.add(r.target_id);
      }
    }
    return {connectedEdges: edges, connectedNodes: nodes};
  }, [focusId, p.relations]);

  const title = (id: string) => p.nodes.find(n => n.id === id)?.title ?? id;
  const path = (points: {x: number; y: number}[]) => points.map((point, i) => (i ? 'L' : 'M') + point.x + ',' + point.y).join(' ');

  const startPan = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.flow-node,button,a')) return;
    const el = viewport.current;
    if (!el) return;
    panRef.current = {startX: e.clientX, startY: e.clientY, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop};
    setPanning(true);
    el.setPointerCapture?.(e.pointerId);
  };
  const movePan = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    const el = viewport.current;
    if (!pan || !el) return;
    el.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX);
    el.scrollTop = pan.scrollTop - (e.clientY - pan.startY);
  };
  const endPan = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!panRef.current) return;
    panRef.current = null;
    setPanning(false);
    viewport.current?.releasePointerCapture?.(e.pointerId);
  };

  const partial = p.coverage.children !== 'complete' || p.coverage.relations !== 'complete';
  const showBrowseChildren = p.generation !== 'task-plan';

  return (
    <section className={'flow-stage hud-panel' + (focused ? ' is-focused' : '')} aria-label="Semantic relationships" aria-busy={busy}>
      <header className={'flow-stage-tools' + (focused ? ' is-floating' : '')} role="toolbar" aria-label="Flow view controls">
        <div className="segmented" role="group" aria-label="Flow display">
          <button type="button" aria-pressed={mode === 'graph'} onClick={() => setMode('graph')}>
            Graph
          </button>
          <button type="button" aria-pressed={mode === 'list'} onClick={() => setMode('list')}>
            List
          </button>
        </div>
        <span className="flow-scope muted">
          <b className="mono">{p.nodes.length}</b> nodes · <b className="mono">{p.relations.length}</b> relations
          {partial && (
            <>
              {' '}
              · <span className="warning">Partial ({p.coverage.children}/{p.coverage.relations})</span>
            </>
          )}
        </span>
        {mode === 'graph' && (
          <>
            <span className="toolbar-sep" role="separator" aria-orientation="vertical" />
            <div className="flow-zoom" role="group" aria-label="Zoom controls">
              <button
                type="button"
                className="icon-button"
                aria-label="Zoom out"
                title="Zoom out"
                onClick={() => setZoom(z => Math.max(0.15, +(z - 0.15).toFixed(2)))}
              >
                <Minus size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="zoom-readout mono"
                aria-label="Reset zoom to 100%"
                title="Reset zoom to 100%"
                onClick={() => setZoom(1)}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Fit graph"
                title="Fit graph to view"
                onClick={() => setZoom(fitGraphZoom(viewport.current?.clientWidth, layout?.width))}
              >
                <Maximize2 size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Zoom in"
                title="Zoom in"
                onClick={() => setZoom(z => Math.min(2, +(z + 0.15).toFixed(2)))}
              >
                <Plus size={15} aria-hidden="true" />
              </button>
            </div>
          </>
        )}
      </header>
      {error && <p className="flow-message warning">{error}</p>}
      {!p.nodes.length ? (
        <p className="empty">
          {p.basis.availability === 'unavailable'
            ? p.basis.summary
            : p.coverage.children === 'complete'
              ? 'No nodes are declared in this scope.'
              : 'Nodes are ' + p.coverage.children + '.'}
        </p>
      ) : mode === 'graph' && !error ? (
        <div
          className={'flow-canvas' + (focused ? ' is-edge-to-edge' : '') + (panning ? ' is-panning' : '')}
          ref={viewport}
          tabIndex={0}
          aria-label="Scrollable flow graph"
          onPointerDown={startPan}
          onPointerMove={movePan}
          onPointerUp={endPan}
          onPointerCancel={endPan}
        >
          {layout ? (
            <svg
              width={layout.width * zoom}
              height={layout.height * zoom}
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              role="group"
              aria-label="Directed semantic graph"
            >
              <defs>
                <marker id={marker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0 1 L7 4 L0 7 Z" fill="var(--muted)" />
                </marker>
                <marker id={activeMarker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0 1 L7 4 L0 7 Z" fill="var(--accent)" />
                </marker>
              </defs>
              {layout.edges.map(edge => {
                const active = connectedEdges.has(edge.relation.id);
                const dim = !!focusId && !active;
                return (
                  <g className={'flow-edge' + (active ? ' is-connected' : '') + (dim ? ' is-dimmed' : '')} key={edge.relation.id}>
                    <title>
                      {title(edge.relation.source_id) +
                        ' → ' +
                        title(edge.relation.target_id) +
                        ': ' +
                        (edge.relation.label ?? edge.relation.kind) +
                        (edge.relation.condition ? ' · ' + edge.relation.condition : '')}
                    </title>
                    {edge.paths.map((points, i) => (
                      <path key={i} d={path(points)} fill="none" markerEnd={`url(#${active ? activeMarker : marker})`} />
                    ))}
                    {edge.label && (
                      <foreignObject x={edge.label.x} y={edge.label.y} width="184" height="38">
                        <div
                          className="flow-edge-label"
                          title={[edge.relation.label ?? edge.relation.kind, edge.relation.condition].filter(Boolean).join(' · ')}
                        >
                          <span>
                            {edge.relation.label ?? edge.relation.kind}
                            {edge.relation.condition && <em> · {edge.relation.condition}</em>}
                          </span>
                        </div>
                      </foreignObject>
                    )}
                  </g>
                );
              })}
              {layout.nodes.map(({node: n, x, y, width, height}) => {
                const attrs = nodeAttributes?.get(n.id);
                const tone = kindTone(n, attrs);
                const selected = selectedId === n.id;
                const neighbor = !!focusId && !selected && connectedNodes.has(n.id);
                const dim = !!focusId && !connectedNodes.has(n.id);
                const metaLabel =
                  attrs?.planMeta?.kind === 'step'
                    ? attrs.planMeta.stepId
                    : n.repository_ids.length > 0
                      ? n.repository_ids.length === 1
                        ? n.repository_ids[0]
                        : `${n.repository_ids.length} repos`
                      : '';
                return (
                  <g
                    key={n.id}
                    className={
                      'flow-node tone-' +
                      tone +
                      (n.boundary ? ' is-boundary' : '') +
                      (n.semantic_state === 'proposed' ? ' is-proposed' : '') +
                      (selected ? ' is-selected' : '') +
                      (neighbor ? ' is-neighbor' : '') +
                      (dim ? ' is-dimmed' : '')
                    }
                    transform={`translate(${x},${y})`}
                    role="button"
                    tabIndex={0}
                    aria-label={n.title + (n.boundary ? ' · Outside this level' : '')}
                    aria-description={n.summary}
                    aria-pressed={selected}
                    onMouseEnter={() => setHoveredId(n.id)}
                    onMouseLeave={() => setHoveredId(id => (id === n.id ? '' : id))}
                    onClick={() => onSelect(n.id)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') onSelect(n.id);
                      if (e.key === ' ') e.preventDefault();
                    }}
                    onKeyUp={e => {
                      if (e.key === ' ') {
                        e.preventDefault();
                        onSelect(n.id);
                      }
                    }}
                  >
                    <rect className="flow-node-box" width={width} height={height} rx="9" />
                    <rect className="flow-node-accent" x="1" y="1" width={width - 2} height="3" rx="2" />
                    <foreignObject x="13" y="10" width={width - 26} height={height - 18}>
                      <div className="flow-node-content">
                        <div className="flow-node-meta">
                          <span className="flow-node-kind">{kindLabel(n, p.scope.view, attrs)}</span>
                          {metaLabel && <span className="flow-node-repo mono">{metaLabel}</span>}
                        </div>
                        <strong>{n.title}</strong>
                        <span className="flow-node-summary">{n.summary}</span>
                        {attrs && <NodeAttributePills badges={attrs.badges} />}
                      </div>
                    </foreignObject>
                  </g>
                );
              })}
            </svg>
          ) : (
            <div className="flow-layout-placeholder" role="status">
              Arranging flow…
            </div>
          )}
        </div>
      ) : (
        <ul className="flow-node-list">
          {p.nodes.map(n => {
            const attrs = nodeAttributes?.get(n.id);
            return (
              <li key={n.id}>
                <button className="flow-node-select" aria-pressed={n.id === selectedId} onClick={() => onSelect(n.id)}>
                  <span className="grow">
                    <Clip text={n.title} focusable={false} />
                    <Clip text={n.summary} focusable={false} />
                    {attrs && <NodeAttributePills badges={attrs.badges} />}
                  </span>
                  {n.boundary && <span className="chip">Outside this level</span>}
                </button>
                {showBrowseChildren && (
                  <button aria-label={'Browse children of ' + n.title} onClick={() => onBrowse(n.id)}>
                    <ChevronRight size={16} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <details className="flow-relation-disclosure">
        <summary>
          Directed relations <span className="mono">{p.relations.length}</span>
        </summary>
        <ul className="flow-relation-list">
          {p.relations.map(r => (
            <li key={r.id}>
              <div>
                <button className="link-button" onClick={() => onSelect(r.source_id)}>
                  {title(r.source_id)}
                </button>
                <span> → </span>
                <button className="link-button" onClick={() => onSelect(r.target_id)}>
                  {title(r.target_id)}
                </button>
              </div>
              <p>
                {r.label ?? r.kind}
                {r.condition && <span> · {r.condition}</span>}
              </p>
            </li>
          ))}
        </ul>
        {!p.relations.length && (
          <p className="empty">
            Relations: {p.coverage.relations === 'complete' ? 'none declared in this scope' : p.coverage.relations}.
          </p>
        )}
      </details>
    </section>
  );
}
