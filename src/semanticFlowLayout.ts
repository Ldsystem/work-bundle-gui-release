import type {ELK, ElkNode} from 'elkjs/lib/elk-api.js';
import type {FlowNode, FlowProjection, FlowRelation} from '../shared/semantic-flows.ts';
import type {ResolvedNodeAttributes} from './specFlowModel.ts';

export const EDGE_LABEL_BOX = {
  width: 156,
  height: 28,
} as const;

export const FLOW_GEOMETRY = {
  nodeWidth: 296,
  nodeHeight: 122,
  nodeHeightWithAttrs: 162,
  padding: 36,
  columnGap: 76,
  rowGap: 68,
} as const;

export interface FlowPosition {
  node: FlowNode;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlowEdge {
  relation: FlowRelation;
  paths: {x: number; y: number}[][];
  label?: {x: number; y: number};
}

export interface FlowLayout {
  width: number;
  height: number;
  nodes: FlowPosition[];
  edges: FlowEdge[];
}

/** Convert an orthogonal polyline into an SVG path string with smoothly rounded bends. */
export function roundedOrthogonalPath(points: readonly {x: number; y: number}[], radius = 10): string {
  if (!points.length) return '';
  if (points.length === 1) return `M ${points[0].x},${points[0].y}`;
  if (points.length === 2 || radius <= 0) {
    return points.map((point, i) => `${i === 0 ? 'M' : 'L'} ${point.x},${point.y}`).join(' ');
  }
  const fmt = (n: number) => +n.toFixed(2);
  const parts: string[] = [`M ${points[0].x},${points[0].y}`];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    if (len1 === 0 || len2 === 0) {
      parts.push(`L ${curr.x},${curr.y}`);
      continue;
    }
    const cross = Math.abs((dx1 / len1) * (dy2 / len2) - (dy1 / len1) * (dx2 / len2));
    if (cross < 1e-4) {
      parts.push(`L ${curr.x},${curr.y}`);
      continue;
    }
    const r = Math.min(radius, len1 / 2, len2 / 2);
    const p1x = curr.x - (dx1 / len1) * r;
    const p1y = curr.y - (dy1 / len1) * r;
    const p2x = curr.x + (dx2 / len2) * r;
    const p2y = curr.y + (dy2 / len2) * r;
    parts.push(`L ${fmt(p1x)},${fmt(p1y)} Q ${curr.x},${curr.y} ${fmt(p2x)},${fmt(p2y)}`);
  }
  const last = points[points.length - 1];
  parts.push(`L ${last.x},${last.y}`);
  return parts.join(' ');
}

function detectLinearChain(
  projection: Pick<FlowProjection, 'nodes' | 'relations'>,
): {orderedNodes: FlowNode[]; orderedRelations: FlowRelation[]} | null {
  const {nodes, relations} = projection;
  if (nodes.length < 4 || relations.length !== nodes.length - 1) return null;

  const nodeById = new Map(nodes.map(n => [n.id, n]));
  const inDegree = new Map<string, number>();
  const outDegree = new Map<string, number>();
  const outgoing = new Map<string, FlowRelation>();

  for (const n of nodes) {
    inDegree.set(n.id, 0);
    outDegree.set(n.id, 0);
  }
  for (const r of relations) {
    if (r.source_id === r.target_id) return null;
    inDegree.set(r.target_id, (inDegree.get(r.target_id) ?? 0) + 1);
    outDegree.set(r.source_id, (outDegree.get(r.source_id) ?? 0) + 1);
    outgoing.set(r.source_id, r);
  }

  let headId: string | null = null;
  for (const n of nodes) {
    const ind = inDegree.get(n.id) ?? 0;
    const outd = outDegree.get(n.id) ?? 0;
    if (ind > 1 || outd > 1) return null;
    if (ind === 0) {
      if (headId !== null) return null;
      headId = n.id;
    }
  }
  if (!headId) return null;

  const orderedNodes: FlowNode[] = [];
  const orderedRelations: FlowRelation[] = [];
  const visited = new Set<string>();
  let currId: string | undefined = headId;
  while (currId && !visited.has(currId)) {
    const node = nodeById.get(currId);
    if (!node) return null;
    visited.add(currId);
    orderedNodes.push(node);
    const rel = outgoing.get(currId);
    if (!rel) break;
    orderedRelations.push(rel);
    currId = rel.target_id;
  }

  if (orderedNodes.length !== nodes.length) return null;
  return {orderedNodes, orderedRelations};
}

function layoutLinearChain(
  orderedNodes: readonly FlowNode[],
  orderedRelations: readonly FlowRelation[],
  originalNodes: readonly FlowNode[],
  heightFor: (nodeId: string) => number,
): FlowLayout {
  const {nodeWidth, padding, columnGap, rowGap} = FLOW_GEOMETRY;
  const cols = orderedNodes.length <= 4 ? 2 : 3;
  const numRows = Math.ceil(orderedNodes.length / cols);

  const rowMaxHeight = new Array<number>(numRows).fill(0);
  orderedNodes.forEach((n, idx) => {
    const row = Math.floor(idx / cols);
    rowMaxHeight[row] = Math.max(rowMaxHeight[row], heightFor(n.id));
  });

  const rowTop = new Array<number>(numRows).fill(padding);
  for (let r = 1; r < numRows; r++) {
    rowTop[r] = rowTop[r - 1] + rowMaxHeight[r - 1] + rowGap;
  }

  const posById = new Map<string, FlowPosition & {row: number; col: number}>();
  orderedNodes.forEach((node, idx) => {
    const row = Math.floor(idx / cols);
    const posInRow = idx % cols;
    const col = row % 2 === 0 ? posInRow : cols - 1 - posInRow;
    const h = heightFor(node.id);
    const x = padding + col * (nodeWidth + columnGap);
    const y = rowTop[row] + (rowMaxHeight[row] - h) / 2;
    posById.set(node.id, {node, x, y, width: nodeWidth, height: h, row, col});
  });

  const edges: FlowEdge[] = orderedRelations.map(relation => {
    const src = posById.get(relation.source_id)!;
    const dst = posById.get(relation.target_id)!;
    let start: {x: number; y: number};
    let end: {x: number; y: number};
    if (src.row === dst.row) {
      if (src.row % 2 === 0) {
        start = {x: src.x + src.width, y: src.y + src.height / 2};
        end = {x: dst.x, y: dst.y + dst.height / 2};
      } else {
        start = {x: src.x, y: src.y + src.height / 2};
        end = {x: dst.x + dst.width, y: dst.y + dst.height / 2};
      }
    } else {
      start = {x: src.x + src.width / 2, y: src.y + src.height};
      end = {x: dst.x + dst.width / 2, y: dst.y};
    }

    const hasLabel = Boolean(relation.label || relation.condition);
    const label = hasLabel
      ? {
          x: (start.x + end.x) / 2 - EDGE_LABEL_BOX.width / 2,
          y: (start.y + end.y) / 2 - EDGE_LABEL_BOX.height / 2,
        }
      : undefined;

    return {
      relation,
      paths: [[start, end]],
      ...(label ? {label} : {}),
    };
  });

  const totalWidth = padding * 2 + cols * nodeWidth + (cols - 1) * columnGap;
  const totalHeight =
    padding * 2 +
    rowMaxHeight.reduce((sum, h) => sum + h, 0) +
    Math.max(0, numRows - 1) * rowGap;

  return {
    width: totalWidth,
    height: totalHeight,
    nodes: originalNodes.map(n => {
      const placed = posById.get(n.id)!;
      return {node: placed.node, x: placed.x, y: placed.y, width: placed.width, height: placed.height};
    }),
    edges,
  };
}

function maxAcyclicChainDepth(projection: Pick<FlowProjection, 'nodes' | 'relations'>): number {
  const adj = new Map<string, string[]>();
  for (const n of projection.nodes) adj.set(n.id, []);
  for (const r of projection.relations) {
    if (r.source_id !== r.target_id) adj.get(r.source_id)?.push(r.target_id);
  }
  const state = new Map<string, 0 | 1 | 2>();
  const depth = new Map<string, number>();

  const dfs = (id: string): number => {
    const st = state.get(id) ?? 0;
    if (st === 2) return depth.get(id) ?? 1;
    if (st === 1) return 0; // cycle back-edge: break cleanly without recursing
    state.set(id, 1);
    let best = 1;
    for (const next of adj.get(id) ?? []) {
      const childState = state.get(next) ?? 0;
      if (childState === 1) continue;
      best = Math.max(best, 1 + dfs(next));
    }
    state.set(id, 2);
    depth.set(id, best);
    return best;
  };

  let maxDepth = 0;
  for (const n of projection.nodes) {
    maxDepth = Math.max(maxDepth, dfs(n.id));
  }
  return maxDepth;
}

let engine: Promise<ELK> | undefined;

/** A bounded visible slice is laid out; canonical records never acquire coordinates. */
export async function layoutSemanticFlow(
  projection: Pick<FlowProjection, 'nodes' | 'relations'>,
  nodeAttributes?: ReadonlyMap<string, Pick<ResolvedNodeAttributes, 'badges'>>,
): Promise<FlowLayout> {
  const {nodeWidth: width, nodeHeight, nodeHeightWithAttrs, padding} = FLOW_GEOMETRY;
  const ids = new Set(projection.nodes.map(n => n.id));
  if (
    ids.size !== projection.nodes.length ||
    projection.relations.some(r => !ids.has(r.source_id) || !ids.has(r.target_id))
  ) {
    throw Error('FLOW_LAYOUT_UNAVAILABLE');
  }
  const heightFor = (nodeId: string): number =>
    (nodeAttributes?.get(nodeId)?.badges.length ?? 0) > 0 ? nodeHeightWithAttrs : nodeHeight;

  if (!projection.nodes.length) {
    return {width: width + padding * 2, height: nodeHeight + padding * 2, nodes: [], edges: []};
  }

  const chain = detectLinearChain(projection);
  if (chain) {
    return layoutLinearChain(chain.orderedNodes, chain.orderedRelations, projection.nodes, heightFor);
  }

  const direction = maxAcyclicChainDepth(projection) >= 4 ? 'DOWN' : 'RIGHT';
  engine ??= import('elkjs/lib/elk.bundled.js').then(m => new (m.default as unknown as {new (): ELK})());
  const graph: ElkNode = {
    id: 'visible-flow',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': direction,
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.spacing.nodeNode': '32',
      'elk.layered.spacing.nodeNodeBetweenLayers': '92',
      'elk.spacing.edgeNode': '24',
      'elk.spacing.edgeEdge': '18',
      'elk.padding': `[top=${padding},left=${padding},bottom=${padding},right=${padding}]`,
    },
    children: projection.nodes.map(n => ({id: n.id, width, height: heightFor(n.id)})),
    edges: projection.relations.map(r => ({
      id: r.id,
      sources: [r.source_id],
      targets: [r.target_id],
      labels:
        r.label || r.condition
          ? [{text: [r.label, r.condition].filter(Boolean).join(' · '), width: EDGE_LABEL_BOX.width, height: EDGE_LABEL_BOX.height}]
          : [],
    })),
  };

  const placed = await (await engine).layout(graph);
  const relations = new Map(projection.relations.map(r => [r.id, r]));
  return {
    width: placed.width ?? width + padding * 2,
    height: placed.height ?? nodeHeight + padding * 2,
    nodes: (placed.children ?? []).map(n => ({
      node: projection.nodes.find(item => item.id === n.id)!,
      x: n.x ?? 0,
      y: n.y ?? 0,
      width: n.width ?? width,
      height: n.height ?? heightFor(n.id),
    })),
    edges: (placed.edges ?? []).map(e => ({
      relation: relations.get(e.id)!,
      paths: (e.sections ?? []).map(s => [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]),
      ...(e.labels?.[0] ? {label: {x: e.labels[0].x ?? 0, y: e.labels[0].y ?? 0}} : {}),
    })),
  };
}
