import {Fragment, useEffect, useMemo, useRef, useState} from 'react';
import {ChevronRight, RefreshCw} from 'lucide-react';
import type {Artifact, Observation} from '../../../shared/contracts.ts';
import type {FlowData, FlowFreshness, FlowProjection, FlowQuery, FlowView} from '../../../shared/semantic-flows.ts';
import {encodeSelection} from '../../../shared/navigation.ts';
import type {Selection} from '../../state.ts';
import {api} from '../../api.ts';
import {FlowReadSlot, mergeFlowPage, flowDiagnosticMessage, flowGenerationInvalid} from '../../semanticFlowState.ts';
import {
  buildSeedDetailProjection,
  buildSpecAttributeIndex,
  buildSpecFlowProjection,
  resolveProjectionNodeAttributes,
  type SpecAttributeIndex,
} from '../../specFlowModel.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {Clip} from '../viz/Clip.tsx';
import {SemanticFlow} from './SemanticFlow.tsx';
import {SemanticFlowDetail} from './SemanticFlowDetail.tsx';

export interface FlowProjectionSnapshot {
  projection: FlowProjection;
  epoch: string;
}

export function sameFlowProjection(a: FlowProjection | null, b: FlowProjection): boolean {
  if (!a) return false;
  if (a === b) return true;
  if (a.generation !== b.generation) return false;
  if (
    a.scope.workspace_id !== b.scope.workspace_id ||
    a.scope.source_id !== b.scope.source_id ||
    a.scope.view !== b.scope.view ||
    a.scope.operation !== b.scope.operation ||
    a.scope.node_id !== b.scope.node_id
  ) {
    return false;
  }
  if (a.next_cursor !== b.next_cursor) return false;
  if (a.nodes.length !== b.nodes.length || a.relations.length !== b.relations.length) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Reconciles a refreshed flow graph against the currently displayed graph and detail
 * without pre-wiping state on snapshot.revision changes. Only flags a generation conflict
 * when the companion detail was read in the SAME refresh epoch.
 */
export function reconcileFlowGraph(
  previous: FlowProjectionSnapshot | null,
  incoming: FlowProjection,
  epoch: string,
  currentDetail: {projection?: FlowProjection; epoch: string} | null,
  currentNodeId: string,
): {action: 'keep' | 'update' | 'conflict'; projection: FlowProjection | null; clearTasks: boolean} {
  const selected = currentDetail?.projection;
  if (
    !incoming.diagnostic &&
    selected &&
    currentDetail.epoch === epoch &&
    selected.scope.node_id === currentNodeId &&
    selected.scope.workspace_id === incoming.scope.workspace_id &&
    selected.scope.source_id === incoming.scope.source_id &&
    selected.scope.view === incoming.scope.view &&
    selected.generation !== incoming.generation
  ) {
    return {action: 'conflict', projection: null, clearTasks: true};
  }
  if (previous && sameFlowProjection(previous.projection, incoming)) {
    return {action: 'keep', projection: previous.projection, clearTasks: false};
  }
  const generationChanged = !!previous && previous.projection.generation !== incoming.generation;
  return {action: 'update', projection: incoming, clearTasks: generationChanged};
}

export function isDetailGenerationConflict(
  incoming: FlowProjection,
  epoch: string,
  currentGraph: FlowProjectionSnapshot | null,
): boolean {
  if (!currentGraph || currentGraph.epoch !== epoch) return false;
  const visible = currentGraph.projection;
  return (
    visible.scope.workspace_id === incoming.scope.workspace_id &&
    visible.scope.source_id === incoming.scope.source_id &&
    visible.scope.view === incoming.scope.view &&
    visible.generation !== incoming.generation
  );
}

export interface BreadcrumbCrumb {
  id: string;
  title: string;
}

const EMPTY_NODE_TITLES: Readonly<Record<string, string>> = {};

export function reconcileBreadcrumbTrail(
  prev: readonly BreadcrumbCrumb[],
  flowParentId: string,
): BreadcrumbCrumb[] {
  if (!flowParentId) return prev.length === 0 ? (prev as BreadcrumbCrumb[]) : [];
  const idx = prev.findIndex(item => item.id === flowParentId);
  if (idx >= 0) return idx === prev.length - 1 ? (prev as BreadcrumbCrumb[]) : prev.slice(0, idx + 1);
  return prev as BreadcrumbCrumb[];
}

export function mergeNodeTitles(
  prev: Readonly<Record<string, string>>,
  entries: Iterable<readonly [string, string | undefined]>,
): Record<string, string> {
  let next: Record<string, string> | null = null;
  for (const [id, title] of entries) {
    const trimmed = title?.trim();
    if (!id || !trimmed || (next ?? prev)[id] === trimmed) continue;
    if (!next) next = {...prev};
    next[id] = trimmed;
  }
  return next ?? (prev as Record<string, string>);
}

export function resolveActiveBreadcrumbs(
  trail: readonly BreadcrumbCrumb[],
  flowParentId: string,
  titleLookup: (id: string) => string | undefined,
): BreadcrumbCrumb[] {
  if (!flowParentId) return [];
  const idx = trail.findIndex(crumb => crumb.id === flowParentId);
  if (idx >= 0) {
    return trail.slice(0, idx + 1).map(crumb => ({id: crumb.id, title: titleLookup(crumb.id) ?? crumb.title}));
  }
  return [{id: flowParentId, title: titleLookup(flowParentId) ?? flowParentId}];
}

export function advanceBreadcrumbTrail(
  prev: readonly BreadcrumbCrumb[],
  currentParentId: string,
  nextId: string,
  titleLookup: (id: string) => string | undefined,
): BreadcrumbCrumb[] {
  const base = resolveActiveBreadcrumbs(prev, currentParentId, titleLookup);
  const idx = base.findIndex(item => item.id === nextId);
  if (idx >= 0) return base.slice(0, idx + 1);
  return [...base, {id: nextId, title: titleLookup(nextId) ?? nextId}];
}

export async function hydrateNodeTitle(
  slot: FlowReadSlot,
  load: (signal: AbortSignal) => Promise<Observation<FlowData>>,
  expectedScope: {workspaceId: string; sourceId: string; view: FlowView; nodeId: string},
  onTitle: (id: string, title: string) => void,
): Promise<void> {
  const request = slot.begin();
  try {
    const result = await load(request.signal);
    if (!request.current() || result.state === 'unavailable') return;
    const projection = result.data.projection;
    if (!projection || projection.diagnostic || !projection.selected_detail) return;
    if (
      projection.selected_detail.id !== expectedScope.nodeId ||
      projection.scope.workspace_id !== expectedScope.workspaceId ||
      projection.scope.source_id !== expectedScope.sourceId ||
      projection.scope.view !== expectedScope.view
    ) {
      return;
    }
    const title = projection.selected_detail.title?.trim();
    if (title) onTitle(projection.selected_detail.id, title);
  } catch {
    // Opportunistic parent-title hydration retains the raw node ID fallback without modifying detailError.
  }
}

interface Props {
  workspaceId: string;
  selection: Selection;
  navigate: (patch: Partial<Selection>) => void;
  onRead: (target: ViewerTarget) => void;
  refresh?: string;
  specification?: Artifact;
  embedded?: boolean;
  showTitle?: boolean;
  specAttributes?: SpecAttributeIndex | null;
  seedProjection?: FlowProjection | null;
  viewCounts?: {business: number; implementation: number};
  read?: (query: FlowQuery, signal: AbortSignal) => Promise<Observation<FlowData>>;
  initialModels?: NonNullable<FlowData['models']>;
  initialCatalogState?: 'loading' | 'ready' | 'unavailable';
  initialFreshness?: FlowFreshness | null;
  initialError?: string;
  initialDetailError?: string;
}

export default function SemanticFlowController({
  workspaceId,
  selection: s,
  navigate,
  onRead,
  refresh = '',
  specification,
  embedded = false,
  showTitle,
  specAttributes: providedSpecAttributes,
  seedProjection: providedSeedProjection,
  viewCounts,
  read = api.flow,
  initialModels = [],
  initialCatalogState = 'loading',
  initialFreshness = null,
  initialError = '',
  initialDetailError = '',
}: Props) {
  const view: FlowView = specification ? s.flowView : 'model';
  const [models, setModels] = useState<NonNullable<FlowData['models']>>(initialModels);
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'unavailable'>(initialCatalogState);
  const [flowDisplayMode, setFlowDisplayMode] = useState<'graph' | 'list'>('graph');
  const [trail, setTrail] = useState<BreadcrumbCrumb[]>([]);
  const [freshness, setFreshness] = useState<FlowFreshness | null>(initialFreshness);
  const effectiveModelId = specification ? '' : s.modelId || (models.length >= 1 ? models[0].id : '');
  const sourceId = specification?.id ?? effectiveModelId;
  const scopeKey = JSON.stringify([workspaceId, sourceId, view]);
  const [nodeTitleCache, setNodeTitleCache] = useState<{scope: string; entries: Record<string, string>}>(() => ({
    scope: scopeKey,
    entries: {},
  }));
  const nodeTitles = nodeTitleCache.scope === scopeKey ? nodeTitleCache.entries : EMPTY_NODE_TITLES;
  const refreshEpoch = JSON.stringify([scopeKey, refresh, s.flowParentId]);
  const [graph, setGraph] = useState<FlowProjection | null>(null);
  const [detailData, setDetailData] = useState<FlowData | null>(null);
  const [taskPage, setTaskPage] = useState<FlowProjection | null>(null);
  const [busy, setBusy] = useState(false);
  const [detailBusy, setDetailBusy] = useState(false);
  const [taskBusy, setTaskBusy] = useState(false);
  const [following, setFollowing] = useState(false);
  const [error, setError] = useState(initialError);
  const [detailError, setDetailError] = useState(initialDetailError);
  const [taskError, setTaskError] = useState('');
  const [retry, setRetry] = useState(0);
  const [highlight, setHighlight] = useState<{scope: string; nodeId: string; outputId: string}>();
  const [catalogSlot] = useState(() => new FlowReadSlot());
  const [graphSlot] = useState(() => new FlowReadSlot());
  const [detailSlot] = useState(() => new FlowReadSlot());
  const [parentTitleSlot] = useState(() => new FlowReadSlot());
  const [taskSlot] = useState(() => new FlowReadSlot());
  const [followSlot] = useState(() => new FlowReadSlot());
  const graphSnapshotRef = useRef<FlowProjectionSnapshot | null>(null);
  const detailSnapshotRef = useRef<{data: FlowData; epoch: string} | null>(null);
  const currentScope = useRef(scopeKey);
  const currentNode = useRef(s.nodeId);
  currentScope.current = scopeKey;
  currentNode.current = s.nodeId;

  const rememberTitles = (entries: Iterable<readonly [string, string | undefined]>, scope = scopeKey) => {
    setNodeTitleCache(prev => {
      if (currentScope.current !== scope) return prev;
      const base = prev.scope === scope ? prev.entries : {};
      const next = mergeNodeTitles(base, entries);
      if (prev.scope === scope && next === prev.entries) return prev;
      if (prev.scope !== scope && Object.keys(next).length === 0) return prev;
      return {scope, entries: next};
    });
  };

  const specAttributes = useMemo(
    () =>
      providedSpecAttributes !== undefined
        ? providedSpecAttributes
        : specification && specification.schemaVersion >= 2
          ? buildSpecAttributeIndex(specification.data)
          : null,
    [providedSpecAttributes, specification],
  );

  const seedProjection = useMemo(() => {
    if (providedSeedProjection !== undefined) return providedSeedProjection;
    if (!specification || specification.schemaVersion < 2) return null;
    const specView = view === 'implementation' ? 'implementation' : 'business';
    return buildSpecFlowProjection(workspaceId, specification, specView, s.flowParentId);
  }, [providedSeedProjection, workspaceId, specification, view, s.flowParentId]);

  const query = (operation: FlowQuery['operation'], nodeId?: string): FlowQuery => ({
    workspaceId,
    sourceKind: specification ? 'specification' : 'semantic-model',
    ...(sourceId ? {sourceId} : {}),
    view,
    operation,
    ...(nodeId ? {nodeId} : {}),
  });

  // Only wipe graph/detail when switching semantic scope (workspace, source, or flow view) — never on revision ticks.
  useEffect(() => {
    graphSnapshotRef.current = null;
    detailSnapshotRef.current = null;
    setGraph(null);
    setFreshness(null);
    setDetailData(null);
    setTaskPage(null);
    setError('');
    setDetailError('');
    setTaskError('');
    setTaskBusy(false);
    setHighlight(undefined);
    setTrail([]);
    setNodeTitleCache(prev => (prev.scope === scopeKey && Object.keys(prev.entries).length === 0 ? prev : {scope: scopeKey, entries: {}}));
    return () => {
      graphSlot.cancel();
      detailSlot.cancel();
      parentTitleSlot.cancel();
      taskSlot.cancel();
      followSlot.cancel();
    };
  }, [scopeKey]);

  useEffect(() => {
    setTrail(prev => reconcileBreadcrumbTrail(prev, s.flowParentId));
  }, [s.flowParentId]);

  useEffect(() => {
    if (!specification && catalogState === 'ready' && !s.modelId && models.length >= 1) {
      navigate({modelId: models[0].id, nodeId: '', flowParentId: ''});
    }
  }, [specification, catalogState, s.modelId, models, navigate]);

  useEffect(() => {
    taskSlot.cancel();
    setTaskPage(null);
    setTaskError('');
    setTaskBusy(false);
  }, [scopeKey, s.nodeId]);

  useEffect(() => {
    setHighlight(h => (h?.scope === scopeKey && h.nodeId === s.nodeId ? h : undefined));
  }, [scopeKey, s.nodeId]);

  useEffect(() => {
    if (specification) {
      setCatalogState('ready');
      return;
    }
    const request = catalogSlot.begin();
    setCatalogState(prev => (prev === 'ready' ? 'ready' : 'loading'));
    read({workspaceId, sourceKind: 'semantic-model', view: 'model', operation: 'list'}, request.signal)
      .then(result => {
        if (!request.current()) return;
        setModels(result.data.models ?? []);
        setCatalogState(result.state === 'unavailable' ? 'unavailable' : 'ready');
      })
      .catch(() => {
        if (request.current()) setCatalogState('unavailable');
      });
    return () => catalogSlot.cancel();
  }, [workspaceId, !!specification, refresh, retry, read]);

  useEffect(() => {
    if (!specification && !sourceId) {
      setBusy(false);
      return;
    }
    const epoch = refreshEpoch + '\0' + retry;
    const request = graphSlot.begin();
    setBusy(true);
    setError('');
    read(query(s.flowParentId ? 'children' : 'roots', s.flowParentId || undefined), request.signal)
      .then(result => {
        if (!request.current()) return;
        const p = result.data.projection;
        if (!p) throw Error();
        const decision = reconcileFlowGraph(
          graphSnapshotRef.current,
          p,
          epoch,
          detailSnapshotRef.current
            ? {projection: detailSnapshotRef.current.data.projection, epoch: detailSnapshotRef.current.epoch}
            : null,
          currentNode.current,
        );
        if (decision.action === 'conflict') {
          graphSnapshotRef.current = null;
          detailSnapshotRef.current = null;
          setGraph(null);
          setFreshness(null);
          setDetailData(null);
          setTaskPage(null);
          detailSlot.cancel();
          taskSlot.cancel();
          setDetailBusy(false);
          setTaskBusy(false);
          setError('The flow has changed. Reload to read its current version.');
          return;
        }
        if (decision.clearTasks) {
          taskSlot.cancel();
          setTaskPage(null);
          setTaskError('');
          setTaskBusy(false);
        }
        if (decision.projection) {
          graphSnapshotRef.current = {projection: decision.projection, epoch};
          if (decision.action === 'update') setGraph(decision.projection);
          rememberTitles(decision.projection.nodes.map(n => [n.id, n.title] as const), scopeKey);
          setFreshness(result.data.freshness ?? null);
        }
        if (p.diagnostic) setError(flowDiagnosticMessage(p));
      })
      .catch(() => {
        if (request.current() && !seedProjection) {
          setError('The flow could not be read. Reload this view.');
        }
      })
      .finally(() => {
        if (request.current()) setBusy(false);
      });
    return () => graphSlot.cancel();
  }, [scopeKey, s.flowParentId, refresh, retry, read]);

  useEffect(() => {
    followSlot.cancel();
    setFollowing(false);
    if (!s.nodeId || !sourceId) {
      detailSlot.cancel();
      detailSnapshotRef.current = null;
      setDetailData(null);
      setDetailError('');
      setDetailBusy(false);
      return;
    }
    const epoch = refreshEpoch + '\0' + retry;
    const request = detailSlot.begin();
    setDetailBusy(true);
    setDetailError('');
    read(query('detail', s.nodeId), request.signal)
      .then(result => {
        if (!request.current()) return;
        const p = result.data.projection;
        if (!p) throw Error();
        if (p.diagnostic) {
          detailSnapshotRef.current = null;
          setDetailData(null);
          setDetailError(flowDiagnosticMessage(p));
          return;
        }
        if (!p.selected_detail) throw Error();
        if (isDetailGenerationConflict(p, epoch, graphSnapshotRef.current)) {
          graphSlot.cancel();
          graphSnapshotRef.current = null;
          setGraph(null);
          setBusy(false);
          setError('The flow has changed. Reload to read its current version.');
        }
        detailSnapshotRef.current = {data: result.data, epoch};
        setDetailData(prev => (prev && JSON.stringify(prev) === JSON.stringify(result.data) ? prev : result.data));
        rememberTitles([[p.selected_detail.id, p.selected_detail.title]], scopeKey);
      })
      .catch(() => {
        if (request.current()) {
          detailSnapshotRef.current = null;
          setDetailData(null);
          setDetailError('Selected node details are unavailable.');
        }
      })
      .finally(() => {
        if (request.current()) setDetailBusy(false);
      });
    return () => detailSlot.cancel();
  }, [scopeKey, s.nodeId, s.flowParentId, refresh, retry, read]);

  useEffect(() => () => catalogSlot.cancel(), []);

  const choose = (id: string) => {
    setHighlight(undefined);
    navigate({nodeId: id});
  };
  const browse = (id: string) => {
    setTrail(prev => advanceBreadcrumbTrail(prev, s.flowParentId, id, resolveTitle));
    navigate({flowParentId: id, nodeId: ''});
  };
  const jumpToRoot = () => {
    navigate({flowParentId: '', nodeId: ''});
  };
  const changeView = (next: FlowView, id = '') => {
    if (next !== 'model') navigate({flowView: next, nodeId: id, flowParentId: ''});
  };
  const entity = (modelId: string, nodeId: string) => navigate({operation: 'flows', modelId, nodeId, flowParentId: ''});

  const follow = async (selector: {referenceId: string} | {linkId: string; linkMode: 'direct' | 'descendant'}) => {
    if (!s.nodeId) return;
    const request = followSlot.begin();
    const scope = scopeKey;
    const node = s.nodeId;
    setFollowing(true);
    setDetailError('');
    try {
      const result = await read({...query('linkId' in selector ? 'resolve-link' : 'reference', node), ...selector}, request.signal);
      if (!request.current() || currentScope.current !== scope || currentNode.current !== node) return;
      if (result.data.projection?.diagnostic) {
        setDetailError(flowDiagnosticMessage(result.data.projection));
        return;
      }
      if (result.data.destination) {
        const dest = result.data.destination;
        if (dest.outputId) setHighlight({scope: JSON.stringify([workspaceId, sourceId, dest.view]), nodeId: dest.nodeId, outputId: dest.outputId});
        if (dest.view === 'model') navigate({nodeId: dest.nodeId, flowParentId: ''});
        else changeView(dest.view, dest.nodeId);
      } else {
        const link = result.data.reference;
        if (!link || link.reason || (!link.contentRef && !link.recordKey)) throw Error();
        if (link.recordKey) window.location.hash = encodeSelection({workspaceId, recordKey: link.recordKey});
        else onRead({ref: link.contentRef!, label: link.label, type: 'artifact', scope: 'workspace', workspaceId});
      }
    } catch {
      if (request.current()) setDetailError('This reference is unavailable in the current workspace.');
    } finally {
      if (request.current()) setFollowing(false);
    }
  };

  const more = async () => {
    if (!graph?.next_cursor) return;
    const request = graphSlot.begin();
    setBusy(true);
    setError('');
    try {
      const result = await read({...query(graph.scope.operation, graph.scope.node_id), cursor: graph.next_cursor}, request.signal);
      if (!request.current()) return;
      const p = result.data.projection;
      if (!p) throw Error();
      if (p.diagnostic) {
        setError(flowDiagnosticMessage(p));
        if (flowGenerationInvalid(p)) {
          graphSnapshotRef.current = null;
          detailSnapshotRef.current = null;
          setGraph(null);
          setDetailData(null);
          setTaskPage(null);
          taskSlot.cancel();
          detailSlot.cancel();
          setTaskBusy(false);
          setDetailBusy(false);
        }
        return;
      }
      const merged = mergeFlowPage(graph, p);
      graphSnapshotRef.current = {projection: merged, epoch: graphSnapshotRef.current?.epoch ?? refreshEpoch};
      setGraph(merged);
      rememberTitles(p.nodes.map(n => [n.id, n.title] as const), scopeKey);
    } catch {
      if (request.current()) {
        graphSnapshotRef.current = null;
        setGraph(null);
        setError('The flow changed or its next page is unavailable. Reload this view.');
      }
    } finally {
      if (request.current()) setBusy(false);
    }
  };

  const loadTasks = async (mode: 'direct' | 'descendant', moreTasks = false) => {
    const request = taskSlot.begin();
    setTaskBusy(true);
    setTaskError('');
    try {
      const result = await read(
        {...query('task-links', s.nodeId), linkMode: mode, ...(moreTasks && taskPage?.next_cursor ? {cursor: taskPage.next_cursor} : {})},
        request.signal,
      );
      if (!request.current()) return;
      const p = result.data.projection;
      if (!p) throw Error();
      if (p.diagnostic) {
        setTaskError(flowDiagnosticMessage(p));
        if (flowGenerationInvalid(p)) setTaskPage(null);
        return;
      }
      if (!p.task_links) throw Error();
      setTaskPage(moreTasks && taskPage ? mergeFlowPage(taskPage, p) : p);
    } catch {
      if (request.current()) {
        setTaskPage(null);
        setTaskError('Task links changed or could not be read. Load the selected links again.');
      }
    } finally {
      if (request.current()) setTaskBusy(false);
    }
  };

  const detail = detailData?.projection;
  const activeDetail =
    detail?.selected_detail?.id === s.nodeId &&
    detail.scope.workspace_id === workspaceId &&
    detail.scope.source_id === sourceId &&
    detail.scope.view === view
      ? detail
      : null;
  const activeTasks =
    taskPage?.scope.node_id === s.nodeId &&
    taskPage.scope.source_id === sourceId &&
    taskPage.scope.workspace_id === workspaceId &&
    taskPage.scope.view === view
      ? taskPage
      : null;
  const activeGraph =
    graph &&
    graph.scope.workspace_id === workspaceId &&
    graph.scope.source_id === sourceId &&
    graph.scope.view === view &&
    graph.scope.node_id === (s.flowParentId || undefined)
      ? graph
      : null;

  const matchingSeedGraph =
    seedProjection &&
    seedProjection.scope.workspace_id === workspaceId &&
    seedProjection.scope.source_id === sourceId &&
    seedProjection.scope.view === view &&
    seedProjection.scope.node_id === (s.flowParentId || undefined)
      ? seedProjection
      : null;

  const effectiveGraph = activeGraph ?? (!error ? matchingSeedGraph : null);
  const effectiveFreshness = view === 'model' ? (activeGraph ? freshness : (!error ? initialFreshness : null)) : null;

  const seedDetail = useMemo(() => {
    if (activeDetail || !s.nodeId || !specification || !effectiveGraph) return null;
    return buildSeedDetailProjection(effectiveGraph, specification, s.nodeId, specAttributes);
  }, [activeDetail, s.nodeId, specification, effectiveGraph, specAttributes]);

  const displayDetail = activeDetail ?? seedDetail;
  const displayDetailAttrs = useMemo(
    () => (displayDetail ? resolveProjectionNodeAttributes(displayDetail, specAttributes) : undefined),
    [displayDetail, specAttributes],
  );

  const resolveTitle = (id: string): string | undefined =>
    (displayDetail?.selected_detail?.id === id ? displayDetail.selected_detail.title : undefined) ??
    effectiveGraph?.nodes.find(n => n.id === id)?.title ??
    nodeTitles[id];
  const activeCrumbs = resolveActiveBreadcrumbs(trail, s.flowParentId, resolveTitle);
  const hasKnownParentTitle = Boolean(
    s.flowParentId &&
      (resolveTitle(s.flowParentId) ?? trail.find(c => c.id === s.flowParentId && c.title !== s.flowParentId)?.title),
  );
  const parentIsSelectedNode = Boolean(s.flowParentId && s.nodeId === s.flowParentId);

  useEffect(() => {
    if (!matchingSeedGraph) return;
    rememberTitles(matchingSeedGraph.nodes.map(n => [n.id, n.title] as const), scopeKey);
  }, [matchingSeedGraph, scopeKey]);

  useEffect(() => {
    if (!s.flowParentId || !sourceId || hasKnownParentTitle || parentIsSelectedNode) {
      parentTitleSlot.cancel();
      return;
    }
    const scope = scopeKey;
    void hydrateNodeTitle(
      parentTitleSlot,
      signal => read(query('detail', s.flowParentId), signal),
      {workspaceId, sourceId, view, nodeId: s.flowParentId},
      (id, title) => rememberTitles([[id, title]], scope),
    );
    return () => parentTitleSlot.cancel();
  }, [scopeKey, s.flowParentId, sourceId, hasKnownParentTitle, parentIsSelectedNode, retry, read, parentTitleSlot]);
  const selectedNodeTitle =
    displayDetail?.selected_detail?.title ??
    effectiveGraph?.nodes.find(n => n.id === s.nodeId)?.title ??
    s.nodeId;
  const focused = !embedded;
  const renderTitle = showTitle ?? !embedded;
  const showInspector = !!(s.nodeId || detailError || displayDetail);
  const nodeSelectedVisible = !!(s.nodeId && effectiveGraph?.nodes.some(n => n.id === s.nodeId));
  const useInlinePopover = flowDisplayMode === 'graph' && showInspector && nodeSelectedVisible;

  const detailErrorOverlay = Boolean(displayDetail || (s.nodeId && detailBusy));
  const inspectorNode = showInspector ? (
    <>
      <div
        className={
          'flow-detail-error-slot' +
          (detailErrorOverlay ? ' is-overlay' : '') +
          (detailError ? ' is-active' : '')
        }
        aria-live="assertive"
        aria-atomic="true"
      >
        {detailError && (
          <p className="flow-message warning" role="alert">
            {detailError}
          </p>
        )}
      </div>
      {displayDetail ? (
        <SemanticFlowDetail
          projection={displayDetail}
          references={activeDetail ? (detailData?.references ?? []) : []}
          attributes={displayDetailAttrs}
          taskPage={activeTasks}
          taskBusy={taskBusy}
          taskError={taskError}
          onTasks={(mode, moreTasks) => void loadTasks(mode, moreTasks)}
          onTask={id => void follow({linkId: id, linkMode: activeTasks?.task_links?.mode ?? 'direct'})}
          busy={following || (detailBusy && !displayDetail)}
          highlight={highlight}
          onFollow={id => void follow({referenceId: id})}
          onBrowse={browse}
          onSelect={choose}
          onView={changeView}
          onEntity={entity}
          onClose={() => choose('')}
        />
      ) : s.nodeId && detailBusy ? (
        <div className="flow-detail-placeholder skeleton" role="status">
          Loading node details…
        </div>
      ) : null}
    </>
  ) : null;

  return (
    <section
      className={'semantic-flow-view' + (embedded ? ' is-embedded' : ' is-focused')}
      aria-label={specification ? 'Specification flows' : 'Workspace business flow'}
    >
      <header className="flow-heading">
        {renderTitle && !specification && <h1>Business flow</h1>}
        {specification ? (
          <div className="segmented" aria-label="Specification flow view">
            <button type="button" aria-pressed={view === 'business'} onClick={() => changeView('business')}>
              Business target{viewCounts ? ` (${viewCounts.business})` : ''}
            </button>
            <button type="button" aria-pressed={view === 'implementation'} onClick={() => changeView('implementation')}>
              Implementation approach{viewCounts ? ` (${viewCounts.implementation})` : ''}
            </button>
          </div>
        ) : models.length > 1 ? (
          <label>
            Authored model
            <select
              aria-label="Authored semantic model"
              value={effectiveModelId}
              disabled={catalogState === 'loading'}
              onChange={e => navigate({modelId: e.target.value, nodeId: '', flowParentId: ''})}
            >
              {models.map(m => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
            </select>
          </label>
        ) : models.length === 1 ? (
          <span className="flow-model-caption muted">{models[0].title}</span>
        ) : null}
        <button type="button" className="icon-button" aria-label="Reload flow" title="Reload flow" onClick={() => setRetry(r => r + 1)}>
          <RefreshCw size={16} />
        </button>
      </header>
      {!specification && !sourceId ? (
        <div className="flow-empty hud-panel">
          <h2>
            {catalogState === 'loading'
              ? 'Loading workspace business flow…'
              : catalogState === 'unavailable'
                ? 'Workspace business flow is unavailable'
                : 'No authored business flow is declared'}
          </h2>
        </div>
      ) : (
        <>
          <nav className="flow-breadcrumbs" aria-label="Flow level">
            <button type="button" onClick={jumpToRoot}>
              All {view === 'model' ? 'responsibilities' : 'targets'}
            </button>
            {activeCrumbs.map((crumb, idx) => {
              const isCurrent = idx === activeCrumbs.length - 1;
              return (
                <Fragment key={crumb.id}>
                  <ChevronRight size={14} aria-hidden="true" />
                  {isCurrent ? (
                    <>
                      <span className="flow-crumb-current">{crumb.title}</span>
                      <button type="button" className="link-button" onClick={() => choose(crumb.id)}>
                        Inspect
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={() => browse(crumb.id)}>
                      {crumb.title}
                    </button>
                  )}
                </Fragment>
              );
            })}
          </nav>
          {effectiveGraph && (
            <div className="flow-basis">
              <span className={'badge tone-' + (effectiveGraph.basis.availability === 'unavailable' ? 'amber' : 'cyan')}>
                {view === 'model' ? 'Authored understanding' : view === 'business' ? 'Expected behavior' : 'Proposed approach'}
              </span>
              {view === 'model' && effectiveFreshness && (
                <span
                  className={
                    'badge tone-' +
                    (effectiveFreshness.state === 'current'
                      ? 'green'
                      : effectiveFreshness.state === 'behind'
                        ? 'amber'
                        : 'muted')
                  }
                >
                  <i className="dot" aria-hidden="true" />
                  {effectiveFreshness.state === 'current'
                    ? 'Current with HEAD'
                    : effectiveFreshness.state === 'behind'
                      ? `Behind HEAD (${effectiveFreshness.behindCount})`
                      : 'HEAD unavailable'}
                </span>
              )}
              <Clip text={effectiveGraph.basis.summary} className="flow-basis-summary" />
              <details className="flow-basis-details">
                <summary>Basis &amp; revisions</summary>
                <div className="flow-basis-body">
                  <p>{effectiveGraph.basis.summary}</p>
                  <small className="mono">
                    {effectiveGraph.basis.availability}
                    {effectiveGraph.basis.revision ? ' · ' + effectiveGraph.basis.revision : ''}
                  </small>
                  {view === 'model' && effectiveFreshness && effectiveFreshness.repositories.length > 0 && (
                    <ul className="flow-basis-revs mono">
                      {effectiveFreshness.repositories.map(repo => (
                        <li key={repo.repositoryId}>
                          <span>{repo.repositoryId}</span>
                          <span>
                            {repo.basisRevision ? repo.basisRevision.slice(0, 7) : 'none'}
                            {' → '}
                            {repo.headRevision ? repo.headRevision.slice(0, 7) : repo.reason ?? 'unavailable'}
                            {` (${repo.state})`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {(!effectiveFreshness || view !== 'model') &&
                    effectiveGraph.basis.repository_revisions &&
                    Object.keys(effectiveGraph.basis.repository_revisions).length > 0 && (
                      <ul className="flow-basis-revs mono">
                        {Object.entries(effectiveGraph.basis.repository_revisions).map(([repoId, rev]) => (
                          <li key={repoId}>
                            <span>{repoId}</span>
                            <span>{rev.slice(0, 7)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                </div>
              </details>
            </div>
          )}
          <div className={'flow-workbench' + (focused && showInspector && !useInlinePopover ? ' has-inspector' : '')}>
            <div className="flow-graph-region" aria-busy={busy && !effectiveGraph}>
              <div className="flow-error-overlay" aria-live="assertive" aria-atomic="true">
                {error && (
                  <p className="flow-message warning" role="alert">
                    {error}
                  </p>
                )}
              </div>
              {effectiveGraph && !effectiveGraph.diagnostic ? (
                <SemanticFlow
                  projection={effectiveGraph}
                  selectedId={s.nodeId}
                  busy={busy && !activeGraph}
                  focused={focused}
                  nodeAttributes={specAttributes?.byNodeId}
                  mode={flowDisplayMode}
                  onModeChange={setFlowDisplayMode}
                  nodePopover={useInlinePopover ? inspectorNode : undefined}
                  selectedTitle={selectedNodeTitle}
                  onDismissSelection={() => choose('')}
                  onSelect={choose}
                  onBrowse={browse}
                />
              ) : (
                <div className={'flow-loading' + (busy ? ' skeleton' : '')} role="status">
                  {busy ? 'Loading flow…' : 'Flow unavailable'}
                </div>
              )}
              {effectiveGraph?.next_cursor && !effectiveGraph.diagnostic && (
                <div className="panel-foot">
                  <button type="button" disabled={busy} onClick={() => void more()}>
                    Load more
                  </button>
                  <small className="muted">
                    Current window: {effectiveGraph.nodes.length} nodes · {effectiveGraph.relations.length} relations
                  </small>
                </div>
              )}
            </div>
            {showInspector && !useInlinePopover && (
              <aside className={'flow-detail-region' + (focused ? ' flow-inspector-drawer' : '')} aria-label="Selected node inspector" aria-busy={detailBusy && !displayDetail}>
                {inspectorNode}
              </aside>
            )}
          </div>
        </>
      )}
    </section>
  );
}
