/**
 * Pure-DOM SVG topological layered DAG renderer and Node Inspector for the MCP App.
 * Zero innerHTML: uses createElementNS('http://www.w3.org/2000/svg', tag) with safe
 * fallback to createElement(tag) for minimal Node test mocks.
 */

import type {
  ArtifactDetailData,
  DecisionItem,
  FlowEdgeData,
  FlowGraphData,
  FlowNodeData,
  ObligationItem,
  OpenQuestionItem,
} from './types.ts';
import type { DomDocumentLike, DomElementLike } from './presentation-card.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface PositionedFlowNode {
  node: FlowNodeData;
  layer: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PositionedFlowEdge {
  edge: FlowEdgeData;
  path: string;
  labelX: number;
  labelY: number;
  isBackEdge: boolean;
}

export interface FlowLayoutResult {
  width: number;
  height: number;
  nodes: PositionedFlowNode[];
  edges: PositionedFlowEdge[];
}

export interface RenderFlowchartOptions {
  mode: FlowGraphData['mode'];
  availableModes: Array<{ mode: FlowGraphData['mode']; label: string; count?: number; available: boolean }>;
  graph: FlowGraphData | null;
  artifact?: ArtifactDetailData;
  selectedNodeId: string | null;
  zoom: number;
  loading?: boolean;
  onModeChange: (mode: FlowGraphData['mode']) => void;
  onSelectNode: (nodeId: string) => void;
  onDrillDown: (parentId: string | undefined) => void;
  onZoomChange: (zoom: number) => void;
  onJumpToSection?: (tab: 'overview' | 'questions', focusId?: string) => void;
}

const LAYOUT = {
  nodeWidth: 192,
  nodeHeight: 72,
  colGap: 104,
  rowGap: 20,
  padding: 20,
} as const;

function createSvgEl(doc: DomDocumentLike, tag: string): DomElementLike {
  if (typeof doc.createElementNS === 'function') {
    return doc.createElementNS(SVG_NS, tag);
  }
  return doc.createElement(tag);
}

function createTextEl(doc: DomDocumentLike, tag: string, className: string, text: string): DomElementLike {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}

function truncateText(value: string, maxLen: number): string {
  if (value.length <= maxLen) return value;
  return `${value.slice(0, Math.max(0, maxLen - 1))}…`;
}

function nodeTone(node: FlowNodeData): string {
  if (node.semanticState === 'proposed') return 'amber';
  const kind = (node.kind ?? '').toLowerCase();
  if (kind.includes('goal') || kind.includes('repo')) return 'cyan';
  if (kind.includes('outcome') || kind.includes('group')) return 'green';
  if (kind.includes('step') || kind.includes('component') || kind.includes('action')) return 'purple';
  if (kind.includes('capability') || kind.includes('behavior')) return 'blue';
  return 'cyan';
}

/**
 * Compute a cycle-safe topological layered DAG layout with cubic Bezier edges.
 */
export function computeFlowDagLayout(graph: FlowGraphData): FlowLayoutResult {
  const nodes = graph.nodes ?? [];
  const edges = graph.edges ?? [];
  if (nodes.length === 0) {
    return { width: 320, height: 120, nodes: [], edges: [] };
  }

  const nodeIds = new Set(nodes.map(n => n.id));
  const outgoing = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const n of nodes) {
    outgoing.set(n.id, []);
    inDegree.set(n.id, 0);
  }

  for (const edge of edges) {
    if (!nodeIds.has(edge.sourceId) || !nodeIds.has(edge.targetId) || edge.sourceId === edge.targetId) {
      continue;
    }
    outgoing.get(edge.sourceId)!.push(edge.targetId);
    inDegree.set(edge.targetId, (inDegree.get(edge.targetId) ?? 0) + 1);
  }

  // Kahn's topological ordering; breaks cycles gracefully if any exist.
  const order: string[] = [];
  const remainingIn = new Map(inDegree);
  const queue: string[] = [];
  for (const n of nodes) {
    if ((remainingIn.get(n.id) ?? 0) === 0) queue.push(n.id);
  }

  const visited = new Set<string>();
  while (order.length < nodes.length) {
    if (queue.length === 0) {
      const nextUnvisited = nodes.find(n => !visited.has(n.id));
      if (!nextUnvisited) break;
      queue.push(nextUnvisited.id);
    }
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    order.push(current);
    for (const target of outgoing.get(current) ?? []) {
      const nextDeg = (remainingIn.get(target) ?? 0) - 1;
      remainingIn.set(target, nextDeg);
      if (nextDeg <= 0 && !visited.has(target)) {
        queue.push(target);
      }
    }
  }

  const orderIndex = new Map<string, number>();
  order.forEach((id, idx) => orderIndex.set(id, idx));

  const layerById = new Map<string, number>();
  for (const id of order) {
    if (!layerById.has(id)) layerById.set(id, 0);
    const currentLayer = layerById.get(id)!;
    const srcOrder = orderIndex.get(id) ?? 0;
    for (const target of outgoing.get(id) ?? []) {
      const tgtOrder = orderIndex.get(target) ?? 0;
      if (tgtOrder > srcOrder) {
        const candidate = currentLayer + 1;
        if (candidate > (layerById.get(target) ?? 0)) {
          layerById.set(target, candidate);
        }
      }
    }
  }

  const layers = new Map<number, FlowNodeData[]>();
  for (const id of order) {
    const node = nodes.find(n => n.id === id);
    if (!node) continue;
    const layer = layerById.get(id) ?? 0;
    const list = layers.get(layer) ?? [];
    list.push(node);
    layers.set(layer, list);
  }

  const layerKeys = [...layers.keys()].sort((a, b) => a - b);
  const maxRows = Math.max(1, ...layerKeys.map(k => layers.get(k)!.length));
  const contentHeight = maxRows * LAYOUT.nodeHeight + Math.max(0, maxRows - 1) * LAYOUT.rowGap;

  const positionedNodes: PositionedFlowNode[] = [];
  const posById = new Map<string, PositionedFlowNode>();

  for (const layerIdx of layerKeys) {
    const colNodes = layers.get(layerIdx)!;
    const colHeight = colNodes.length * LAYOUT.nodeHeight + Math.max(0, colNodes.length - 1) * LAYOUT.rowGap;
    const startY = LAYOUT.padding + Math.max(0, (contentHeight - colHeight) / 2);
    const x = LAYOUT.padding + layerIdx * (LAYOUT.nodeWidth + LAYOUT.colGap);

    colNodes.forEach((node, rowIdx) => {
      const y = startY + rowIdx * (LAYOUT.nodeHeight + LAYOUT.rowGap);
      const item: PositionedFlowNode = {
        node,
        layer: layerIdx,
        row: rowIdx,
        x,
        y,
        width: LAYOUT.nodeWidth,
        height: LAYOUT.nodeHeight,
      };
      positionedNodes.push(item);
      posById.set(node.id, item);
    });
  }

  interface RawEdgeGeom {
    edge: FlowEdgeData;
    sx: number;
    sy: number;
    cx1: number;
    cy1: number;
    cx2: number;
    cy2: number;
    tx: number;
    ty: number;
    labelX: number;
    labelY: number;
    isBackEdge: boolean;
  }

  const rawEdges: RawEdgeGeom[] = [];
  let upperSkipCount = 0;
  let lowerSkipCount = 0;
  let minGeomY: number = LAYOUT.padding;
  let maxGeomY: number = LAYOUT.padding + contentHeight;

  for (const edge of edges) {
    const src = posById.get(edge.sourceId);
    const tgt = posById.get(edge.targetId);
    if (!src || !tgt) continue;

    const isBackEdge = tgt.x <= src.x;
    if (!isBackEdge) {
      const sx = src.x + src.width;
      const sy = src.y + src.height / 2;
      const tx = tgt.x;
      const ty = tgt.y + tgt.height / 2;
      const layerSpan = tgt.layer - src.layer;

      // Avoid cutting across intermediate layer boxes on multi-layer skip edges.
      const intermediateNodes =
        layerSpan > 1
          ? positionedNodes.filter(n => n.layer > src.layer && n.layer < tgt.layer)
          : [];
      const lineTop = Math.min(sy, ty) - 16;
      const lineBot = Math.max(sy, ty) + 16;
      const collidesIntermediate = intermediateNodes.some(
        n => n.y <= lineBot && n.y + n.height >= lineTop,
      );

      let cx1: number;
      let cy1: number;
      let cx2: number;
      let cy2: number;
      let labelX: number;
      let labelY: number;

      if (collidesIntermediate) {
        const minMidY = Math.min(...intermediateNodes.map(n => n.y));
        const maxMidY = Math.max(...intermediateNodes.map(n => n.y + n.height));
        const midLineY = (sy + ty) / 2;
        const distTop = Math.abs(midLineY - (minMidY - 30));
        const distBot = Math.abs(maxMidY + 30 - midLineY);
        const useUpper = distTop <= distBot;
        const ctrlY = useUpper
          ? minMidY - 30 - upperSkipCount * 24
          : maxMidY + 30 + lowerSkipCount * 24;
        if (useUpper) upperSkipCount += 1;
        else lowerSkipCount += 1;

        cx1 = sx + Math.min(72, (tx - sx) * 0.25);
        cy1 = ctrlY;
        cx2 = tx - Math.min(72, (tx - sx) * 0.25);
        cy2 = ctrlY;
        labelX = (sx + tx) / 2;
        // Midpoint of cubic Bezier at t = 0.5: 0.125*sy + 0.75*ctrlY + 0.125*ty
        labelY = 0.125 * sy + 0.75 * ctrlY + 0.125 * ty;
        minGeomY = Math.min(minGeomY, labelY - 14, ctrlY - 12);
        maxGeomY = Math.max(maxGeomY, labelY + 14, ctrlY + 12);
      } else {
        const dx = Math.max(28, (tx - sx) * 0.5);
        cx1 = sx + dx;
        cy1 = sy;
        cx2 = tx - dx;
        cy2 = ty;
        labelX = (sx + tx) / 2;
        labelY = (sy + ty) / 2;
        minGeomY = Math.min(minGeomY, labelY - 12);
        maxGeomY = Math.max(maxGeomY, labelY + 12);
      }

      rawEdges.push({
        edge,
        sx,
        sy,
        cx1,
        cy1,
        cx2,
        cy2,
        tx,
        ty,
        labelX,
        labelY,
        isBackEdge: false,
      });
    } else {
      const sx = src.x + src.width / 2;
      const sy = src.y + src.height;
      const tx = tgt.x + tgt.width / 2;
      const ty = tgt.y + tgt.height;
      const arcY = Math.max(sy, ty, maxGeomY) + 28;
      const labelX = (sx + tx) / 2;
      const labelY = 0.125 * sy + 0.75 * arcY + 0.125 * ty;
      maxGeomY = Math.max(maxGeomY, arcY + 10, labelY + 14);
      rawEdges.push({
        edge,
        sx,
        sy,
        cx1: sx,
        cy1: arcY,
        cx2: tx,
        cy2: arcY,
        tx,
        ty,
        labelX,
        labelY,
        isBackEdge: true,
      });
    }
  }

  const offsetY = minGeomY < LAYOUT.padding ? LAYOUT.padding - minGeomY : 0;
  if (offsetY > 0) {
    for (const node of positionedNodes) {
      node.y += offsetY;
    }
  }

  const positionedEdges: PositionedFlowEdge[] = rawEdges.map(item => {
    const sy = item.sy + offsetY;
    const cy1 = item.cy1 + offsetY;
    const cy2 = item.cy2 + offsetY;
    const ty = item.ty + offsetY;
    const labelY = item.labelY + offsetY;
    const path = `M ${item.sx} ${sy} C ${item.cx1} ${cy1}, ${item.cx2} ${cy2}, ${item.tx} ${ty}`;
    return {
      edge: item.edge,
      path,
      labelX: item.labelX,
      labelY,
      isBackEdge: item.isBackEdge,
    };
  });

  const width = Math.max(
    320,
    LAYOUT.padding * 2 + layerKeys.length * LAYOUT.nodeWidth + Math.max(0, layerKeys.length - 1) * LAYOUT.colGap,
  );
  const height = Math.max(140, Math.ceil(maxGeomY + offsetY + LAYOUT.padding));

  return { width, height, nodes: positionedNodes, edges: positionedEdges };
}

function buildNodeMetaSummary(node: FlowNodeData): string {
  const parts: string[] = [];
  const obCount = node.obligationIds?.length ?? 0;
  const decCount = node.decisionIds?.length ?? 0;
  const qCount = node.questionIds?.length ?? 0;
  if (obCount > 0) parts.push(`${obCount} ob`);
  if (decCount > 0) parts.push(`${decCount} dec`);
  if (qCount > 0) parts.push(`${qCount} oq`);
  if (typeof node.evidenceCount === 'number' && node.evidenceCount > 0) parts.push(`${node.evidenceCount} ev`);
  if (node.expandable || (node.childCount ?? 0) > 0) {
    parts.push(node.childCount ? `+${node.childCount} sub` : 'drill');
  }
  return parts.join(' · ') || node.id;
}

function splitTitleLines(title: string): [string, string | null] {
  if (title.length <= 24) return [title, null];
  const breakIdx = title.lastIndexOf(' ', 24);
  if (breakIdx >= 10) {
    return [title.slice(0, breakIdx), truncateText(title.slice(breakIdx + 1), 24)];
  }
  return [title.slice(0, 23), truncateText(title.slice(23), 24)];
}

function renderNodeInspector(
  doc: DomDocumentLike,
  node: FlowNodeData | null,
  artifact: ArtifactDetailData | undefined,
  onDrillDown: (parentId: string | undefined) => void,
  onJumpToSection?: (tab: 'overview' | 'questions', focusId?: string) => void,
): DomElementLike {
  const panel = doc.createElement('aside');
  panel.className = 'wb-flow-inspector';
  panel.setAttribute('aria-label', 'Flowchart node inspector');

  if (!node) {
    panel.appendChild(createTextEl(doc, 'h3', 'wb-section-title', 'Node Inspector'));
    panel.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'Select any node in the graph to inspect obligations, decisions, questions, and evidence.'));
    return panel;
  }

  const head = doc.createElement('div');
  head.className = 'wb-item-head';
  head.appendChild(createTextEl(doc, 'span', `wb-badge tone-${nodeTone(node)}`, node.kind));
  if (node.semanticState) {
    head.appendChild(createTextEl(doc, 'span', 'wb-badge tone-muted', node.semanticState));
  }
  head.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', node.id));
  panel.appendChild(head);

  panel.appendChild(createTextEl(doc, 'h3', 'wb-section-title', node.title));
  if (node.summary) {
    panel.appendChild(createTextEl(doc, 'p', 'wb-item-body', node.summary));
  }

  const statsRow = doc.createElement('div');
  statsRow.className = 'wb-chip-row';
  if (typeof node.evidenceCount === 'number') {
    statsRow.appendChild(createTextEl(doc, 'span', 'wb-chip wb-num', `Evidence: ${node.evidenceCount}`));
  }
  if (typeof node.childCount === 'number' && node.childCount > 0) {
    statsRow.appendChild(createTextEl(doc, 'span', 'wb-chip wb-num', `Children: ${node.childCount}`));
  }
  for (const repoId of node.repositoryIds ?? []) {
    statsRow.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', repoId));
  }
  if (statsRow.className) {
    panel.appendChild(statsRow);
  }

  if (node.expandable || (node.childCount ?? 0) > 0) {
    const drillBtn = createTextEl(doc, 'button', 'wb-btn wb-btn-primary', 'Drill into children');
    drillBtn.setAttribute('type', 'button');
    drillBtn.addEventListener('click', () => onDrillDown(node.id));
    panel.appendChild(drillBtn);
  }

  const obligationsById = new Map<string, ObligationItem>();
  for (const ob of artifact?.obligations ?? []) obligationsById.set(ob.id, ob);
  const decisionsById = new Map<string, DecisionItem>();
  for (const dec of artifact?.decisions ?? []) decisionsById.set(dec.id, dec);
  const questionsById = new Map<string, OpenQuestionItem>();
  for (const q of artifact?.openQuestions ?? []) questionsById.set(q.id, q);

  const obIds = node.obligationIds ?? [];
  if (obIds.length > 0) {
    const box = doc.createElement('div');
    box.className = 'wb-meta-box';
    box.appendChild(createTextEl(doc, 'span', 'wb-meta-label', `Obligations (${obIds.length})`));
    for (const id of obIds.slice(0, 6)) {
      const ob = obligationsById.get(id);
      const label = ob ? `${id}: ${truncateText(ob.title ?? ob.text, 72)}` : id;
      box.appendChild(createTextEl(doc, 'span', 'wb-card-muted', label));
    }
    if (onJumpToSection) {
      const jump = createTextEl(doc, 'button', 'wb-jump-pill', 'View in Overview');
      jump.setAttribute('type', 'button');
      jump.addEventListener('click', () => onJumpToSection('overview', obIds[0]));
      box.appendChild(jump);
    }
    panel.appendChild(box);
  }

  const decIds = node.decisionIds ?? [];
  if (decIds.length > 0) {
    const box = doc.createElement('div');
    box.className = 'wb-meta-box';
    box.appendChild(createTextEl(doc, 'span', 'wb-meta-label', `Decisions (${decIds.length})`));
    for (const id of decIds.slice(0, 6)) {
      const dec = decisionsById.get(id);
      box.appendChild(createTextEl(doc, 'span', 'wb-card-muted', dec ? `${id}: ${truncateText(dec.title, 72)}` : id));
    }
    panel.appendChild(box);
  }

  const qIds = node.questionIds ?? [];
  if (qIds.length > 0) {
    const box = doc.createElement('div');
    box.className = 'wb-meta-box';
    box.appendChild(createTextEl(doc, 'span', 'wb-meta-label', `Open Questions (${qIds.length})`));
    for (const id of qIds.slice(0, 6)) {
      const q = questionsById.get(id);
      box.appendChild(createTextEl(doc, 'span', 'wb-card-muted', q ? `${id}: ${truncateText(q.prompt, 72)}` : id));
    }
    if (onJumpToSection) {
      const jump = createTextEl(doc, 'button', 'wb-jump-pill tone-red', 'Triage Questions');
      jump.setAttribute('type', 'button');
      jump.addEventListener('click', () => onJumpToSection('questions', qIds[0]));
      box.appendChild(jump);
    }
    panel.appendChild(box);
  }

  return panel;
}

/** Render the interactive SVG DAG flowchart, toolbar, breadcrumbs, and Node Inspector. */
export function renderFlowchartView(
  doc: DomDocumentLike,
  container: DomElementLike,
  options: RenderFlowchartOptions,
): void {
  const {
    mode,
    availableModes,
    graph,
    artifact,
    selectedNodeId,
    zoom,
    loading,
    onModeChange,
    onSelectNode,
    onDrillDown,
    onZoomChange,
    onJumpToSection,
  } = options;

  const wrapper = doc.createElement('div');
  wrapper.className = 'wb-tabpanel-inner';

  const toolbar = doc.createElement('div');
  toolbar.className = 'wb-flow-toolbar';

  const modeGroup = doc.createElement('div');
  modeGroup.className = 'wb-filter-row';
  modeGroup.setAttribute('role', 'group');
  modeGroup.setAttribute('aria-label', 'Flowchart mode');
  for (const item of availableModes) {
    const label = item.count !== undefined ? `${item.label} (${item.count})` : item.label;
    const btn = createTextEl(
      doc,
      'button',
      `wb-filter-pill${mode === item.mode ? ' is-selected' : ''}`,
      label,
    );
    btn.setAttribute('type', 'button');
    btn.setAttribute('aria-pressed', mode === item.mode ? 'true' : 'false');
    if (!item.available && mode !== item.mode) {
      btn.disabled = true;
    }
    btn.addEventListener('click', () => onModeChange(item.mode));
    modeGroup.appendChild(btn);
  }
  toolbar.appendChild(modeGroup);

  const zoomGroup = doc.createElement('div');
  zoomGroup.className = 'wb-flow-zoom';
  const zoomOut = createTextEl(doc, 'button', 'wb-btn', '-');
  zoomOut.setAttribute('type', 'button');
  zoomOut.setAttribute('aria-label', 'Zoom out');
  zoomOut.addEventListener('click', () => onZoomChange(Math.max(0.5, Number((zoom - 0.15).toFixed(2)))));

  const zoomFit = createTextEl(doc, 'button', 'wb-btn wb-num', `Fit (${Math.round(zoom * 100)}%)`);
  zoomFit.setAttribute('type', 'button');
  zoomFit.setAttribute('aria-label', 'Reset zoom to fit');
  zoomFit.addEventListener('click', () => onZoomChange(1));

  const zoomIn = createTextEl(doc, 'button', 'wb-btn', '+');
  zoomIn.setAttribute('type', 'button');
  zoomIn.setAttribute('aria-label', 'Zoom in');
  zoomIn.addEventListener('click', () => onZoomChange(Math.min(1.8, Number((zoom + 0.15).toFixed(2)))));

  zoomGroup.appendChild(zoomOut);
  zoomGroup.appendChild(zoomFit);
  zoomGroup.appendChild(zoomIn);
  toolbar.appendChild(zoomGroup);
  wrapper.appendChild(toolbar);

  if (graph && ((graph.breadcrumbs && graph.breadcrumbs.length > 0) || graph.parentId)) {
    const crumbs = doc.createElement('nav');
    crumbs.className = 'wb-flow-breadcrumbs';
    crumbs.setAttribute('aria-label', 'Flowchart hierarchy breadcrumbs');
    const rootBtn = createTextEl(doc, 'button', 'wb-jump-pill', 'Root');
    rootBtn.setAttribute('type', 'button');
    rootBtn.addEventListener('click', () => onDrillDown(undefined));
    crumbs.appendChild(rootBtn);
    for (const crumb of graph.breadcrumbs ?? []) {
      crumbs.appendChild(createTextEl(doc, 'span', 'wb-card-muted', '/'));
      const btn = createTextEl(doc, 'button', 'wb-jump-pill', crumb.label);
      btn.setAttribute('type', 'button');
      btn.addEventListener('click', () => onDrillDown(crumb.id));
      crumbs.appendChild(btn);
    }
    wrapper.appendChild(crumbs);
  }

  if (loading && (!graph || graph.nodes.length === 0)) {
    wrapper.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'Loading semantic flow graph…'));
    container.replaceChildren(wrapper);
    return;
  }

  if (!graph || graph.nodes.length === 0) {
    const emptyBox = doc.createElement('div');
    emptyBox.className = 'wb-panel';
    emptyBox.appendChild(createTextEl(doc, 'p', 'wb-card-muted', graph?.basisSummary ?? 'No flowchart nodes available for this mode.'));
    wrapper.appendChild(emptyBox);
    container.replaceChildren(wrapper);
    return;
  }

  if (graph.basisSummary) {
    wrapper.appendChild(createTextEl(doc, 'p', 'wb-card-muted', graph.basisSummary));
  }

  const layout = computeFlowDagLayout(graph);
  const effectiveSelectedId =
    selectedNodeId && graph.nodes.some(n => n.id === selectedNodeId)
      ? selectedNodeId
      : (graph.nodes[0]?.id ?? null);
  const selectedNode = graph.nodes.find(n => n.id === effectiveSelectedId) ?? null;

  const workspace = doc.createElement('div');
  workspace.className = 'wb-flow-workspace';

  const viewport = doc.createElement('div');
  viewport.className = 'wb-flow-viewport';

  const svg = createSvgEl(doc, 'svg');
  svg.setAttribute('class', zoom === 1 ? 'wb-flow-svg is-fit' : 'wb-flow-svg');
  svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('width', String(Math.round(layout.width * zoom)));
  svg.setAttribute('height', String(Math.round(layout.height * zoom)));
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${graph.title || 'Flowchart'} (${graph.nodes.length} nodes)`);

  const defs = createSvgEl(doc, 'defs');
  const marker = createSvgEl(doc, 'marker');
  marker.setAttribute('id', 'wb-flow-arrow');
  marker.setAttribute('viewBox', '0 0 10 10');
  marker.setAttribute('refX', '9');
  marker.setAttribute('refY', '5');
  marker.setAttribute('markerWidth', '6');
  marker.setAttribute('markerHeight', '6');
  marker.setAttribute('orient', 'auto-start-reverse');
  const arrowPath = createSvgEl(doc, 'path');
  arrowPath.setAttribute('d', 'M 0 1 L 10 5 L 0 9 z');
  arrowPath.setAttribute('class', 'wb-flow-arrow-fill');
  marker.appendChild(arrowPath);
  defs.appendChild(marker);
  svg.appendChild(defs);

  const edgeLayer = createSvgEl(doc, 'g');
  edgeLayer.setAttribute('class', 'wb-flow-edges');
  const edgeLabelLayer = createSvgEl(doc, 'g');
  edgeLabelLayer.setAttribute('class', 'wb-flow-edge-labels');
  for (const item of layout.edges) {
    const pathEl = createSvgEl(doc, 'path');
    pathEl.setAttribute('class', 'wb-flow-edge');
    pathEl.setAttribute('d', item.path);
    pathEl.setAttribute('marker-end', 'url(#wb-flow-arrow)');
    edgeLayer.appendChild(pathEl);

    if (item.edge.label) {
      const labelText = truncateText(item.edge.label, 18);
      const pillWidth = Math.max(36, Math.round(labelText.length * 6.2 + 12));
      const pillHeight = 16;
      const cx = Math.round(item.labelX);
      const cy = Math.round(item.labelY);

      const pillBg = createSvgEl(doc, 'rect');
      pillBg.setAttribute('class', 'wb-flow-edge-label-bg');
      pillBg.setAttribute('x', String(cx - Math.round(pillWidth / 2)));
      pillBg.setAttribute('y', String(cy - Math.round(pillHeight / 2)));
      pillBg.setAttribute('width', String(pillWidth));
      pillBg.setAttribute('height', String(pillHeight));
      pillBg.setAttribute('rx', '4');
      edgeLabelLayer.appendChild(pillBg);

      const labelEl = createSvgEl(doc, 'text');
      labelEl.setAttribute('class', 'wb-flow-edge-label');
      labelEl.setAttribute('x', String(cx));
      labelEl.setAttribute('y', String(cy));
      labelEl.setAttribute('text-anchor', 'middle');
      labelEl.textContent = labelText;
      edgeLabelLayer.appendChild(labelEl);
    }
  }
  svg.appendChild(edgeLayer);

  const nodeLayer = createSvgEl(doc, 'g');
  nodeLayer.setAttribute('class', 'wb-flow-nodes');
  for (const pos of layout.nodes) {
    const isSelected = pos.node.id === effectiveSelectedId;
    const tone = nodeTone(pos.node);
    const group = createSvgEl(doc, 'g');
    group.setAttribute('class', `wb-flow-node tone-${tone}${isSelected ? ' is-selected' : ''}`);
    group.setAttribute('data-node-id', pos.node.id);
    group.setAttribute('tabindex', '0');
    group.setAttribute('role', 'button');
    group.setAttribute('aria-label', `${pos.node.title} (${pos.node.kind})`);
    group.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

    const box = createSvgEl(doc, 'rect');
    box.setAttribute('class', 'wb-flow-node-box');
    box.setAttribute('x', String(pos.x));
    box.setAttribute('y', String(pos.y));
    box.setAttribute('width', String(pos.width));
    box.setAttribute('height', String(pos.height));
    box.setAttribute('rx', '8');
    group.appendChild(box);

    const accent = createSvgEl(doc, 'rect');
    accent.setAttribute('class', 'wb-flow-node-accent');
    accent.setAttribute('x', String(pos.x + 1));
    accent.setAttribute('y', String(pos.y + 6));
    accent.setAttribute('width', '4');
    accent.setAttribute('height', String(pos.height - 12));
    accent.setAttribute('rx', '2');
    group.appendChild(accent);

    const kindText = createSvgEl(doc, 'text');
    kindText.setAttribute('class', 'wb-flow-node-kind');
    kindText.setAttribute('x', String(pos.x + 12));
    kindText.setAttribute('y', String(pos.y + 18));
    kindText.textContent = truncateText(pos.node.kind.toUpperCase(), 22);
    group.appendChild(kindText);

    const [line1, line2] = splitTitleLines(pos.node.title || pos.node.id);
    const titleText = createSvgEl(doc, 'text');
    titleText.setAttribute('class', 'wb-flow-node-title');
    titleText.setAttribute('x', String(pos.x + 12));
    titleText.setAttribute('y', String(pos.y + 35));
    titleText.textContent = line1;
    group.appendChild(titleText);

    if (line2) {
      const titleLine2 = createSvgEl(doc, 'text');
      titleLine2.setAttribute('class', 'wb-flow-node-title');
      titleLine2.setAttribute('x', String(pos.x + 12));
      titleLine2.setAttribute('y', String(pos.y + 49));
      titleLine2.textContent = line2;
      group.appendChild(titleLine2);
    }

    const metaText = createSvgEl(doc, 'text');
    metaText.setAttribute('class', 'wb-flow-node-meta');
    metaText.setAttribute('x', String(pos.x + 12));
    metaText.setAttribute('y', String(pos.y + pos.height - 9));
    metaText.textContent = truncateText(buildNodeMetaSummary(pos.node), 28);
    group.appendChild(metaText);

    group.addEventListener('click', () => onSelectNode(pos.node.id));
    group.addEventListener('keydown', (event: unknown) => {
      const key = typeof event === 'object' && event !== null && 'key' in event ? (event as { key?: string }).key : undefined;
      if (key === 'Enter' || key === ' ') {
        onSelectNode(pos.node.id);
      }
    });

    nodeLayer.appendChild(group);
  }
  svg.appendChild(nodeLayer);
  svg.appendChild(edgeLabelLayer);

  viewport.appendChild(svg);
  workspace.appendChild(viewport);
  workspace.appendChild(renderNodeInspector(doc, selectedNode, artifact, onDrillDown, onJumpToSection));
  wrapper.appendChild(workspace);

  container.replaceChildren(wrapper);
}
