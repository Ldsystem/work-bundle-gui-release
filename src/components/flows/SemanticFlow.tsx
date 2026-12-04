import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {ChevronRight, Maximize2, Minimize2} from 'lucide-react';
import type {FlowNode, FlowProjection} from '../../../shared/semantic-flows.ts';
import {
  attachFlowBranches,
  computeNodePopoverPlacement,
  EDGE_LABEL_BOX,
  layoutSemanticFlow,
  roundedOrthogonalPath,
  type FlowLayout,
  type NodePopoverPosition,
} from '../../semanticFlowLayout.ts';
import {
  resolveBranchItemsForBadge,
  type FlowBranchItem,
  type NodeAttributeBadge,
  type ResolvedNodeAttributes,
} from '../../specFlowModel.ts';
import {Clip} from '../viz/Clip.tsx';

interface Props {
  projection: FlowProjection;
  selectedId: string;
  busy: boolean;
  focused?: boolean;
  nodeAttributes?: ReadonlyMap<string, ResolvedNodeAttributes>;
  initialLayout?: FlowLayout;
  initialExpandedBadges?: ReadonlySet<string>;
  nodePopover?: ReactNode;
  selectedTitle?: string;
  mode?: 'graph' | 'list';
  onModeChange?: (mode: 'graph' | 'list') => void;
  onDismissSelection?: () => void;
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

export const FLOW_ZOOM_MIN = 0.35;
export const FLOW_ZOOM_MAX = 2.4;

export function fitGraphZoom(
  viewportWidth: number | undefined,
  layoutWidth: number | undefined,
  viewportHeight?: number,
  layoutHeight?: number,
): number {
  if (!layoutWidth || layoutWidth <= 0 || !viewportWidth || viewportWidth <= 0) return 1;
  let scale = Math.min(1, viewportWidth / layoutWidth);
  if (viewportHeight !== undefined && viewportHeight > 0 && layoutHeight !== undefined && layoutHeight > 0) {
    scale = Math.min(scale, viewportHeight / layoutHeight);
  }
  return scale;
}

export function initialGraphZoom(
  viewportWidth: number | undefined,
  layoutWidth: number | undefined,
  viewportHeight?: number,
  layoutHeight?: number,
): number {
  return Math.max(0.65, fitGraphZoom(viewportWidth, layoutWidth, viewportHeight, layoutHeight));
}

export function wheelZoomStep(currentZoom: number, deltaY: number, deltaMode = 0): number {
  if (!Number.isFinite(currentZoom) || currentZoom <= 0) return 1;
  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return Math.min(FLOW_ZOOM_MAX, Math.max(FLOW_ZOOM_MIN, Number(currentZoom.toFixed(3))));
  }
  const scale = deltaMode === 1 ? 16 : deltaMode === 2 ? 240 : 1;
  const normalizedDelta = deltaY * scale;
  const clampedDelta = Math.max(-180, Math.min(180, normalizedDelta));
  const next = currentZoom * Math.exp(-clampedDelta * 0.0018);
  const clampedZoom = Math.min(FLOW_ZOOM_MAX, Math.max(FLOW_ZOOM_MIN, next));
  return Number(clampedZoom.toFixed(3));
}

const kindTone = (n: FlowNode, attrs?: ResolvedNodeAttributes) => {
  if (attrs?.planMeta?.kind === 'goal') return 'cyan';
  if (attrs?.planMeta?.kind === 'outcome') return 'green';
  if (attrs?.planMeta?.kind === 'step') return 'purple';
  if (attrs?.outlineMeta) {
    switch (attrs.outlineMeta.kind) {
      case 'stage':
        return attrs.outlineMeta.disposition === 'accepted'
          ? 'green'
          : attrs.outlineMeta.disposition === 'selected'
            ? 'blue'
            : attrs.outlineMeta.disposition === 'omitted'
              ? 'muted'
              : 'amber';
      case 'module':
        return 'cyan';
      case 'flow':
      case 'flow-step':
        return attrs.outlineMeta.flowKind === 'failure'
          ? 'red'
          : attrs.outlineMeta.flowKind === 'concurrency'
            ? 'purple'
            : attrs.outlineMeta.flowKind === 'alternative'
              ? 'cyan'
              : 'blue';
    }
  }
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

export function branchBadgeCompositeKey(nodeId: string, badgeKey: string): string {
  return `${nodeId}::${badgeKey}`;
}

export function toggleBranchBadgeKeys(
  current: ReadonlySet<string>,
  nodeId: string,
  badgeKeys: readonly string[],
): Set<string> {
  const next = new Set(current);
  const keys = badgeKeys.map(k => branchBadgeCompositeKey(nodeId, k));
  const allOpen = keys.length > 0 && keys.every(k => next.has(k));
  for (const key of keys) {
    if (allOpen) next.delete(key);
    else next.add(key);
  }
  return next;
}

export function NodeAttributePills({
  badges,
  nodeId,
  expandedBadges,
  onToggleBadges,
}: {
  badges: readonly NodeAttributeBadge[];
  nodeId?: string;
  expandedBadges?: ReadonlySet<string>;
  onToggleBadges?: (nodeId: string, badgeKeys: readonly string[]) => void;
}) {
  if (!badges.length) return null;
  const visible = badges.slice(0, 4);
  const overflow = badges.slice(4);
  const interactive = Boolean(onToggleBadges && nodeId);
  const overflowKeys = overflow.map(b => b.key);
  const overflowLabels = overflow.map(b => b.label).join(', ');
  const allOverflowActive =
    interactive &&
    overflowKeys.length > 0 &&
    overflowKeys.every(k => expandedBadges?.has(branchBadgeCompositeKey(nodeId!, k)));

  const stopKeys = (e: {key: string; stopPropagation: () => void}) => {
    if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
  };

  return (
    <div className="flow-node-attrs">
      {visible.map(badge => {
        if (!interactive) {
          return (
            <span key={badge.key} className={`flow-node-attr-pill tone-${badge.tone}`}>
              {badge.label}
            </span>
          );
        }
        const active = expandedBadges?.has(branchBadgeCompositeKey(nodeId!, badge.key)) ?? false;
        return (
          <button
            key={badge.key}
            type="button"
            className={`flow-node-attr-pill is-interactive tone-${badge.tone}` + (active ? ' is-active' : '')}
            aria-pressed={active}
            aria-label={`${active ? 'Hide' : 'Show'} ${badge.label} branch nodes`}
            title={`${active ? 'Hide' : 'Show'} ${badge.label} as branch nodes`}
            onPointerDown={e => e.stopPropagation()}
            onClick={e => {
              e.stopPropagation();
              onToggleBadges!(nodeId!, [badge.key]);
            }}
            onKeyDown={stopKeys}
            onKeyUp={stopKeys}
          >
            {badge.label}
          </button>
        );
      })}
      {overflow.length > 0 &&
        (interactive ? (
          <button
            type="button"
            className={'flow-node-attr-pill is-interactive tone-muted' + (allOverflowActive ? ' is-active' : '')}
            aria-pressed={allOverflowActive}
            aria-label={`${allOverflowActive ? 'Hide' : 'Show'} ${overflowLabels} branch nodes`}
            title={`${allOverflowActive ? 'Hide' : 'Show'} ${overflowLabels} as branch nodes`}
            onPointerDown={e => e.stopPropagation()}
            onClick={e => {
              e.stopPropagation();
              onToggleBadges!(nodeId!, overflowKeys);
            }}
            onKeyDown={stopKeys}
            onKeyUp={stopKeys}
          >
            +{overflow.length}
          </button>
        ) : (
          <span className="flow-node-attr-pill tone-muted">+{overflow.length}</span>
        ))}
    </div>
  );
}

export function SemanticFlow({
  projection: p,
  selectedId,
  busy,
  focused = false,
  nodeAttributes,
  initialLayout,
  initialExpandedBadges,
  nodePopover,
  selectedTitle,
  mode: controlledMode,
  onModeChange,
  onDismissSelection,
  onSelect,
  onBrowse,
}: Props) {
  const scopeKey = flowGraphScopeKey(p);
  const [arranged, setArranged] = useState<{projection: FlowProjection; scopeKey: string; layout: FlowLayout} | null>(() =>
    initialLayout ? {projection: p, scopeKey, layout: initialLayout} : null,
  );
  const [error, setError] = useState('');
  const [internalMode, setInternalMode] = useState<'graph' | 'list'>('graph');
  const mode = controlledMode ?? internalMode;
  const setMode = (next: 'graph' | 'list') => {
    setInternalMode(next);
    onModeChange?.(next);
  };
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [hoveredId, setHoveredId] = useState('');
  const [hoveredBranch, setHoveredBranch] = useState<{id: string; parentNodeId: string} | null>(null);
  const [expandedBadges, setExpandedBadges] = useState<Set<string>>(() => new Set(initialExpandedBadges ?? []));
  const [expandedBranchId, setExpandedBranchId] = useState('');
  const [panning, setPanning] = useState(false);
  const [popoverPos, setPopoverPos] = useState<NodePopoverPosition>({placement: 'right', x: 24, y: 56, arrowOffset: 36});
  // Keep the previous layout visible during same-scope revision updates so the canvas never blanks.
  const layout = arranged && (arranged.projection === p || arranged.scopeKey === scopeKey) ? arranged.layout : null;
  const stageRef = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const selectedNodeElRef = useRef<SVGGElement | null>(null);
  const expandBtnRef = useRef<HTMLButtonElement>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const pendingZoomAnchorRef = useRef<{graphX: number; graphY: number; clientX: number; clientY: number} | null>(null);
  const prevExpandedRef = useRef(expanded);
  const initializedScopeRef = useRef(scopeKey);
  const fittedViewKey = useRef('');
  const marker = useId().replaceAll(':', '');
  const activeMarker = marker + '-active';
  const panRef = useRef<{startX: number; startY: number; scrollLeft: number; scrollTop: number; moved: boolean; onCanvas: boolean} | null>(null);

  useEffect(() => {
    if (initializedScopeRef.current === scopeKey) return;
    initializedScopeRef.current = scopeKey;
    setExpandedBadges(new Set());
    setExpandedBranchId('');
    setHoveredBranch(null);
  }, [scopeKey]);

  const branchesByParentId = useMemo(() => {
    const map = new Map<string, FlowBranchItem[]>();
    if (!nodeAttributes || expandedBadges.size === 0) return map;
    for (const node of p.nodes) {
      const attrs = nodeAttributes.get(node.id);
      if (!attrs) continue;
      const items: FlowBranchItem[] = [];
      for (const badge of attrs.badges) {
        if (expandedBadges.has(branchBadgeCompositeKey(node.id, badge.key))) {
          items.push(...resolveBranchItemsForBadge(node.id, badge.key, attrs, node));
        }
      }
      if (items.length > 0) map.set(node.id, items);
    }
    return map;
  }, [p.nodes, nodeAttributes, expandedBadges]);

  const displayLayout = useMemo(
    () => (layout ? attachFlowBranches(layout, branchesByParentId, expandedBranchId) : null),
    [layout, branchesByParentId, expandedBranchId],
  );

  const handleToggleBadges = (nodeId: string, badgeKeys: readonly string[]) => {
    setExpandedBadges(prev => toggleBranchBadgeKeys(prev, nodeId, badgeKeys));
    setExpandedBranchId(curr => {
      if (!curr) return '';
      const prefixList = badgeKeys.map(k => `${nodeId}::${k}::`);
      return prefixList.some(prefix => curr.startsWith(prefix)) ? '' : curr;
    });
  };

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
          const el = viewport.current;
          const vw = el ? Math.max(1, el.clientWidth - 48) : undefined;
          const vh = el && el.clientHeight > 48 ? Math.max(1, el.clientHeight - 48) : undefined;
          setZoom(initialGraphZoom(vw, next.width, vh, next.height));
        }
      })
      .catch(() => {
        if (active) setError('Graph layout is unavailable. Read the nodes and relations as a list.');
      });
    return () => {
      active = false;
    };
  }, [p, nodeAttributes]);

  useEffect(() => {
    if (mode !== 'graph' || error || !layout) return;
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const prev = zoomRef.current;
      const next = wheelZoomStep(prev, e.deltaY, e.deltaMode);
      if (next === prev) return;
      const svg = svgRef.current;
      if (svg) {
        const rect = svg.getBoundingClientRect();
        pendingZoomAnchorRef.current = {
          graphX: (e.clientX - rect.left) / prev,
          graphY: (e.clientY - rect.top) / prev,
          clientX: e.clientX,
          clientY: e.clientY,
        };
      }
      setZoom(next);
    };
    el.addEventListener('wheel', onWheel, {passive: false});
    return () => el.removeEventListener('wheel', onWheel);
  }, [mode, error, layout]);

  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    pendingZoomAnchorRef.current = null;
    if (!anchor) return;
    const el = viewport.current;
    const svg = svgRef.current;
    if (!el || !svg) return;
    const rect = svg.getBoundingClientRect();
    const newClientX = rect.left + anchor.graphX * zoom;
    const newClientY = rect.top + anchor.graphY * zoom;
    el.scrollLeft += newClientX - anchor.clientX;
    el.scrollTop += newClientY - anchor.clientY;
  }, [zoom]);

  useEffect(() => {
    if (!expanded && !selectedId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedId && nodePopover) {
        e.preventDefault();
        (onDismissSelection ?? (() => onSelect('')))();
        return;
      }
      if (expanded) {
        e.preventDefault();
        setExpanded(false);
        requestAnimationFrame(() => expandBtnRef.current?.focus());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded, selectedId, nodePopover, onDismissSelection, onSelect]);

  useEffect(() => {
    if (prevExpandedRef.current === expanded) return;
    prevExpandedRef.current = expanded;
    if (!layout) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const el = viewport.current;
        if (!el) return;
        const target = displayLayout ?? layout;
        const vw = Math.max(1, el.clientWidth - 48);
        const vh = el.clientHeight > 48 ? Math.max(1, el.clientHeight - 48) : undefined;
        setZoom(initialGraphZoom(vw, target.width, vh, target.height));
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [expanded, layout, displayLayout]);

  const focusId = hoveredBranch?.parentNodeId || hoveredId || selectedId;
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

  useLayoutEffect(() => {
    if (mode !== 'graph' || !selectedId || !nodePopover) return;
    const updatePosition = () => {
      const stage = stageRef.current;
      const nodeEl = selectedNodeElRef.current;
      if (!stage || !nodeEl) return;
      const stageRect = stage.getBoundingClientRect();
      const nodeRect = nodeEl.getBoundingClientRect();
      const popRect = popoverRef.current?.getBoundingClientRect();
      const popSize = {
        width: popRect && popRect.width > 120 ? popRect.width : Math.min(400, Math.max(280, stageRect.width - 32)),
        height: popRect && popRect.height > 120 ? popRect.height : Math.min(460, Math.max(240, stageRect.height - 96)),
      };
      const nextPos = computeNodePopoverPlacement(
        {
          left: nodeRect.left - stageRect.left,
          top: nodeRect.top - stageRect.top,
          width: nodeRect.width,
          height: nodeRect.height,
        },
        {width: stageRect.width, height: stageRect.height},
        popSize,
      );
      const minTop = (viewport.current?.offsetTop ?? 44) + 8;
      const maxTop = Math.max(minTop, stageRect.height - popSize.height - 12);
      const clampedY = Math.round(Math.min(maxTop, Math.max(minTop, nextPos.y)));
      const nodeCenterY = nodeRect.top - stageRect.top + nodeRect.height / 2;
      const arrowOffset =
        nextPos.placement === 'left' || nextPos.placement === 'right'
          ? Math.round(Math.min(Math.max(20, popSize.height - 20), Math.max(20, nodeCenterY - clampedY)))
          : nextPos.arrowOffset;
      setPopoverPos({...nextPos, y: clampedY, arrowOffset});
    };
    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    const vp = viewport.current;
    vp?.addEventListener('scroll', updatePosition, {passive: true});
    window.addEventListener('resize', updatePosition);
    return () => {
      cancelAnimationFrame(raf);
      vp?.removeEventListener('scroll', updatePosition);
      window.removeEventListener('resize', updatePosition);
    };
  }, [mode, selectedId, nodePopover, displayLayout, zoom, expanded]);

  const startPan = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.flow-node,.flow-branch-node,.flow-node-popover,button,a')) return;
    const el = viewport.current;
    if (!el) return;
    panRef.current = {startX: e.clientX, startY: e.clientY, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop, moved: false, onCanvas: true};
    setPanning(true);
    el.setPointerCapture?.(e.pointerId);
  };
  const movePan = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    const el = viewport.current;
    if (!pan || !el) return;
    if (Math.hypot(e.clientX - pan.startX, e.clientY - pan.startY) > 4) {
      pan.moved = true;
    }
    el.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX);
    el.scrollTop = pan.scrollTop - (e.clientY - pan.startY);
  };
  const endPan = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan) return;
    panRef.current = null;
    setPanning(false);
    viewport.current?.releasePointerCapture?.(e.pointerId);
    if (pan.onCanvas && !pan.moved && selectedId) {
      (onDismissSelection ?? (() => onSelect('')))();
    }
  };

  const partial = p.coverage.children !== 'complete' || p.coverage.relations !== 'complete';
  const showBrowseChildren = p.generation !== 'task-plan';

  return (
    <section
      ref={stageRef}
      className={'flow-stage hud-panel' + (focused ? ' is-focused' : '') + (expanded ? ' is-expanded' : '')}
      data-expanded={expanded ? 'true' : undefined}
      aria-label="Semantic relationships"
      aria-busy={busy}
    >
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
          {displayLayout && displayLayout.branches.length > 0 && (
            <>
              {' '}
              · <b className="mono">{displayLayout.branches.length}</b> expanded
              <button
                type="button"
                className="link-button flow-collapse-branches"
                onClick={() => {
                  setExpandedBadges(new Set());
                  setExpandedBranchId('');
                  setHoveredBranch(null);
                }}
              >
                Collapse all
              </button>
            </>
          )}
          {partial && (
            <>
              {' '}
              · <span className="warning">Partial ({p.coverage.children}/{p.coverage.relations})</span>
            </>
          )}
        </span>
        {(mode === 'graph' || expanded) && (
          <>
            {mode === 'graph' && (
              <span className="flow-interaction-hint muted">Scroll to zoom · Drag to pan</span>
            )}
            <button
              type="button"
              ref={expandBtnRef}
              className="icon-button flow-expand-button"
              aria-pressed={expanded}
              aria-label={expanded ? 'Exit expanded flow graph' : 'Expand flow graph'}
              title={expanded ? 'Exit expanded view (Esc)' : 'Expand flow graph'}
              onClick={() => setExpanded(v => !v)}
            >
              {expanded ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
            </button>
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
          {displayLayout ? (
            <div className="flow-canvas-inner">
              <svg
                ref={svgRef}
                width={displayLayout.width * zoom}
                height={displayLayout.height * zoom}
                viewBox={`0 0 ${displayLayout.width} ${displayLayout.height}`}
                role="group"
                aria-label="Directed semantic graph"
              >
                <defs>
                  <marker id={marker} markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto">
                    <path d="M 1 1.5 L 8.2 4.5 L 1 7.5 Z" fill="var(--muted)" />
                  </marker>
                  <marker id={activeMarker} markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto">
                    <path d="M 1 1.5 L 8.2 4.5 L 1 7.5 Z" fill="var(--accent)" />
                  </marker>
                </defs>
                {displayLayout.edges.map(edge => {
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
                        <path
                          key={i}
                          d={roundedOrthogonalPath(points, 10)}
                          fill="none"
                          markerEnd={`url(#${active ? activeMarker : marker})`}
                        />
                      ))}
                      {edge.label && (
                        <foreignObject
                          x={edge.label.x}
                          y={edge.label.y}
                          width={EDGE_LABEL_BOX.width}
                          height={EDGE_LABEL_BOX.height}
                        >
                          <div className="flow-edge-label-wrap">
                            <div
                              className="flow-edge-label"
                              title={[edge.relation.label ?? edge.relation.kind, edge.relation.condition].filter(Boolean).join(' · ')}
                            >
                              <span>
                                {edge.relation.label ?? edge.relation.kind}
                                {edge.relation.condition && <em> · {edge.relation.condition}</em>}
                              </span>
                            </div>
                          </div>
                        </foreignObject>
                      )}
                    </g>
                  );
                })}
                {displayLayout.branchEdges.map(be => {
                  const active = hoveredBranch ? hoveredBranch.id === be.branchId : !!focusId && be.parentNodeId === focusId;
                  const dim = hoveredBranch ? hoveredBranch.id !== be.branchId : !!focusId && be.parentNodeId !== focusId;
                  const endPt = be.points[be.points.length - 1];
                  return (
                    <g
                      key={be.id}
                      className={'flow-branch-edge tone-' + be.tone + (active ? ' is-active' : '') + (dim ? ' is-dimmed' : '')}
                    >
                      <path d={roundedOrthogonalPath(be.points, 8)} fill="none" />
                      {endPt && <circle cx={endPt.x} cy={endPt.y} r="3" />}
                    </g>
                  );
                })}
                {displayLayout.nodes.map(({node: n, x, y, width, height}) => {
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
                      ref={selected ? selectedNodeElRef : undefined}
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
                      onDoubleClick={() => {
                        if (showBrowseChildren && (n.kind === 'repository' || n.kind === 'capability' || n.kind === 'group')) {
                          onBrowse(n.id);
                        }
                      }}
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
                      <rect className="flow-node-box" width={width} height={height} rx="12" />
                      <rect className="flow-node-accent" x="12" y="1" width={width - 24} height="3" rx="1.5" />
                      <foreignObject x="14" y="11" width={width - 28} height={height - 20}>
                        <div className="flow-node-content">
                          <div className="flow-node-meta">
                            <span className="flow-node-kind">{kindLabel(n, p.scope.view, attrs)}</span>
                            {metaLabel && <span className="flow-node-repo mono">{metaLabel}</span>}
                          </div>
                          <strong>{n.title}</strong>
                          <span className="flow-node-summary">{n.summary}</span>
                          {attrs && (
                            <NodeAttributePills
                              badges={attrs.badges}
                              nodeId={n.id}
                              expandedBadges={expandedBadges}
                              onToggleBadges={handleToggleBadges}
                            />
                          )}
                        </div>
                      </foreignObject>
                    </g>
                  );
                })}
                {displayLayout.branches.map(({item, x, y, width, height, expanded: isExpanded}) => {
                  const dim = hoveredBranch ? hoveredBranch.id !== item.id : !!focusId && item.parentNodeId !== focusId;
                  return (
                    <g
                      key={item.id}
                      className={
                        'flow-branch-node tone-' +
                        item.tone +
                        (isExpanded ? ' is-expanded' : '') +
                        (dim ? ' is-dimmed' : '')
                      }
                      transform={`translate(${x},${y})`}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isExpanded}
                      aria-label={`${item.kindLabel}${item.code ? ' ' + item.code : ''}: ${item.title}`}
                      onMouseEnter={() => setHoveredBranch({id: item.id, parentNodeId: item.parentNodeId})}
                      onMouseLeave={() => setHoveredBranch(curr => (curr?.id === item.id ? null : curr))}
                      onClick={() => setExpandedBranchId(curr => (curr === item.id ? '' : item.id))}
                      onKeyDown={e => {
                        if (e.key === 'Enter') setExpandedBranchId(curr => (curr === item.id ? '' : item.id));
                        if (e.key === ' ') e.preventDefault();
                      }}
                      onKeyUp={e => {
                        if (e.key === ' ') {
                          e.preventDefault();
                          setExpandedBranchId(curr => (curr === item.id ? '' : item.id));
                        }
                      }}
                    >
                      <rect className="flow-branch-box" width={width} height={height} rx="9" />
                      <rect className="flow-branch-stripe" x="1" y="7" width="3.5" height={height - 14} rx="1.75" />
                      <foreignObject x="12" y="8" width={width - 22} height={height - 16}>
                        <div className={'flow-branch-content' + (item.summary ? '' : ' no-summary')}>
                          <div className="flow-branch-head">
                            <span className="flow-branch-kind">{item.kindLabel}</span>
                            {item.code && <span className="flow-branch-code mono">{item.code}</span>}
                          </div>
                          <span className="flow-branch-title" title={item.title}>
                            {item.title}
                          </span>
                          {item.summary && (
                            <span className="flow-branch-summary" title={item.summary}>
                              {item.summary}
                            </span>
                          )}
                        </div>
                      </foreignObject>
                    </g>
                  );
                })}
              </svg>
            </div>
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
      {mode === 'graph' && selectedId && nodePopover && (
        <div
          ref={popoverRef}
          className="flow-node-popover"
          data-placement={popoverPos.placement}
          role="dialog"
          aria-modal="false"
          aria-label={selectedTitle ? `Details for ${selectedTitle}` : 'Selected node details'}
          style={
            {
              left: `${popoverPos.x}px`,
              top: `${popoverPos.y}px`,
              '--popover-arrow-offset': `${popoverPos.arrowOffset}px`,
            } as CSSProperties
          }
          onPointerDown={e => e.stopPropagation()}
        >
          {nodePopover}
        </div>
      )}
    </section>
  );
}
