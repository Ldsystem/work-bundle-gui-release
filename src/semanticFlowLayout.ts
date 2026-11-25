import type {ELK, ElkNode} from 'elkjs/lib/elk-api.js';
import type {FlowNode, FlowProjection, FlowRelation} from '../shared/semantic-flows.ts';
import type {FlowBranchItem, ResolvedNodeAttributes} from './specFlowModel.ts';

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

export const BRANCH_GEOMETRY = {
  indent: 34,
  trunkOffset: 16,
  topGap: 18,
  itemGap: 12,
  compactHeight: 78,
  detailedHeight: 98,
  maxExpandedHeight: 260,
  rowClearance: 40,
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

export interface FlowBranchPosition {
  item: FlowBranchItem;
  x: number;
  y: number;
  width: number;
  height: number;
  expanded: boolean;
}

export interface FlowBranchEdge {
  id: string;
  parentNodeId: string;
  branchId: string;
  tone: FlowBranchItem['tone'];
  points: {x: number; y: number}[];
}

export interface FlowLayoutWithBranches extends FlowLayout {
  branches: FlowBranchPosition[];
  branchEdges: FlowBranchEdge[];
}

export type NodePopoverPlacement = 'right' | 'left' | 'bottom' | 'top';

export interface NodePopoverPosition {
  placement: NodePopoverPlacement;
  x: number;
  y: number;
  arrowOffset: number;
}

/**
 * Computes edge-aware stage coordinates for a floating inspector popover tethered
 * next to the clicked node, flipping axes when near viewport/stage boundaries.
 */
export function computeNodePopoverPlacement(
  nodeRect: {left: number; top: number; width: number; height: number},
  stageSize: {width: number; height: number},
  popoverSize: {width: number; height: number},
  margin = 12,
  gap = 14,
): NodePopoverPosition {
  const maxX = Math.max(margin, stageSize.width - popoverSize.width - margin);
  const maxY = Math.max(margin, stageSize.height - popoverSize.height - margin);
  const nodeRight = nodeRect.left + nodeRect.width;
  const nodeBottom = nodeRect.top + nodeRect.height;
  const nodeCenterX = nodeRect.left + nodeRect.width / 2;
  const nodeCenterY = nodeRect.top + nodeRect.height / 2;

  const rightSpace = stageSize.width - nodeRight - margin;
  const leftSpace = nodeRect.left - margin;
  const canPlaceHoriz = stageSize.width >= popoverSize.width + margin * 2 + 80;

  let placement: NodePopoverPlacement;
  let rawX: number;
  let rawY: number;

  if (canPlaceHoriz && rightSpace >= popoverSize.width + gap) {
    placement = 'right';
    rawX = nodeRight + gap;
    rawY = nodeCenterY - popoverSize.height * 0.35;
  } else if (canPlaceHoriz && leftSpace >= popoverSize.width + gap) {
    placement = 'left';
    rawX = nodeRect.left - popoverSize.width - gap;
    rawY = nodeCenterY - popoverSize.height * 0.35;
  } else if (stageSize.width >= nodeRect.width + popoverSize.width * 0.65 && (rightSpace >= leftSpace ? rightSpace : leftSpace) >= 160) {
    if (rightSpace >= leftSpace) {
      placement = 'right';
      rawX = nodeRight + gap;
    } else {
      placement = 'left';
      rawX = nodeRect.left - popoverSize.width - gap;
    }
    rawY = nodeCenterY - popoverSize.height * 0.35;
  } else {
    const bottomSpace = stageSize.height - nodeBottom - margin;
    const topSpace = nodeRect.top - margin;
    if (bottomSpace >= popoverSize.height + gap || bottomSpace >= topSpace) {
      placement = 'bottom';
      rawX = nodeCenterX - popoverSize.width / 2;
      rawY = nodeBottom + gap;
    } else {
      placement = 'top';
      rawX = nodeCenterX - popoverSize.width / 2;
      rawY = nodeRect.top - popoverSize.height - gap;
    }
  }

  const x = Math.round(Math.min(maxX, Math.max(margin, rawX)));
  const y = Math.round(Math.min(maxY, Math.max(margin, rawY)));
  const arrowMin = 20;
  const arrowOffset =
    placement === 'left' || placement === 'right'
      ? Math.round(Math.min(Math.max(arrowMin, popoverSize.height - arrowMin), Math.max(arrowMin, nodeCenterY - y)))
      : Math.round(Math.min(Math.max(arrowMin, popoverSize.width - arrowMin), Math.max(arrowMin, nodeCenterX - x)));

  return {placement, x, y, arrowOffset};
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

function estimateBranchHeight(item: FlowBranchItem, expanded: boolean): number {
  const baseHeight = item.summary ? BRANCH_GEOMETRY.detailedHeight : BRANCH_GEOMETRY.compactHeight;
  if (!expanded) return baseHeight;
  const titleLines = Math.max(1, Math.ceil(item.title.length / 32));
  const summaryLines = item.summary ? Math.ceil(item.summary.length / 34) : 0;
  const estimated = titleLines * 16 + (summaryLines > 0 ? summaryLines * 15 + 6 : 0) + 48;
  return Math.max(baseHeight, Math.min(BRANCH_GEOMETRY.maxExpandedHeight, estimated));
}

function overlapsHorizontally(a: FlowPosition, b: FlowPosition): boolean {
  return !(a.x + a.width <= b.x || b.x + b.width <= a.x);
}

/**
 * Pure synchronous post-layout decorator that attaches derived attribute branch cards directly
 * beneath each parent node, shifts lower row/band nodes to preserve vertical clearance, and
 * keeps cross-row connectors clear of expanded branch columns.
 */
export function attachFlowBranches(
  baseLayout: FlowLayout,
  branchesByParentId: ReadonlyMap<string, readonly FlowBranchItem[]>,
  expandedBranchId = '',
): FlowLayoutWithBranches {
  const hasAnyBranches =
    baseLayout.nodes.length > 0 &&
    baseLayout.nodes.some(n => (branchesByParentId.get(n.node.id)?.length ?? 0) > 0);
  if (!hasAnyBranches) {
    return {...baseLayout, branches: [], branchEdges: []};
  }

  // 1. Precompute branch heights per parent node present in baseLayout
  const branchHeightsByParent = new Map<string, {item: FlowBranchItem; height: number; expanded: boolean}[]>();
  const branchExtentByParent = new Map<string, number>();
  for (const pos of baseLayout.nodes) {
    const items = branchesByParentId.get(pos.node.id);
    if (!items || !items.length) continue;
    const measured = items.map(item => {
      const expanded = item.id === expandedBranchId;
      return {item, height: estimateBranchHeight(item, expanded), expanded};
    });
    const totalHeight =
      BRANCH_GEOMETRY.topGap +
      measured.reduce((sum, entry) => sum + entry.height, 0) +
      Math.max(0, measured.length - 1) * BRANCH_GEOMETRY.itemGap;
    branchHeightsByParent.set(pos.node.id, measured);
    branchExtentByParent.set(pos.node.id, totalHeight);
  }

  // 2. Partition nodes into horizontal Y-bands (preventing same-column X-overlapping nodes from sharing a band)
  const sortedNodes = [...baseLayout.nodes].sort((a, b) => a.y - b.y || a.x - b.x);
  const bands: FlowPosition[][] = [];
  let bandMaxBottom = -Infinity;
  for (const pos of sortedNodes) {
    const currentBand = bands[bands.length - 1];
    if (
      currentBand &&
      pos.y < bandMaxBottom &&
      !currentBand.some(existing => overlapsHorizontally(existing, pos))
    ) {
      currentBand.push(pos);
      bandMaxBottom = Math.max(bandMaxBottom, pos.y + pos.height);
    } else {
      bands.push([pos]);
      bandMaxBottom = pos.y + pos.height;
    }
  }

  // 3. Compute downward band shifts from upper-band branch extents
  const bandIndexById = new Map<string, number>();
  const bandMinTop: number[] = [];
  const bandUnshiftedMaxBottom: number[] = [];
  bands.forEach((band, idx) => {
    let minTop = Infinity;
    let maxBottom = -Infinity;
    for (const pos of band) {
      bandIndexById.set(pos.node.id, idx);
      minTop = Math.min(minTop, pos.y);
      const extra = branchExtentByParent.get(pos.node.id) ?? 0;
      maxBottom = Math.max(maxBottom, pos.y + pos.height + extra);
    }
    bandMinTop.push(minTop);
    bandUnshiftedMaxBottom.push(maxBottom);
  });

  const bandShift = new Array<number>(bands.length).fill(0);
  for (let b = 1; b < bands.length; b++) {
    const neededTop = bandUnshiftedMaxBottom[b - 1] + bandShift[b - 1] + BRANCH_GEOMETRY.rowClearance;
    bandShift[b] = Math.max(bandShift[b - 1], neededTop - bandMinTop[b]);
  }

  // 4. Shift primary nodes
  const origNodeById = new Map(baseLayout.nodes.map(n => [n.node.id, n]));
  const shiftById = new Map<string, number>();
  const shiftedNodes: FlowPosition[] = baseLayout.nodes.map(pos => {
    const b = bandIndexById.get(pos.node.id) ?? 0;
    const shift = bandShift[b] ?? 0;
    shiftById.set(pos.node.id, shift);
    return {...pos, y: pos.y + shift};
  });
  const shiftedNodeById = new Map(shiftedNodes.map(n => [n.node.id, n]));

  // 5. Place derived branch cards & L-shaped elbow connectors beneath each parent
  const branches: FlowBranchPosition[] = [];
  const branchEdges: FlowBranchEdge[] = [];
  for (const parent of shiftedNodes) {
    const entries = branchHeightsByParent.get(parent.node.id);
    if (!entries || !entries.length) continue;
    const trunkX = parent.x + BRANCH_GEOMETRY.trunkOffset;
    const branchX = parent.x + BRANCH_GEOMETRY.indent;
    const branchWidth = Math.max(120, parent.width - BRANCH_GEOMETRY.indent);
    const parentBottomY = parent.y + parent.height;
    let cursorY = parentBottomY + BRANCH_GEOMETRY.topGap;
    for (const entry of entries) {
      branches.push({
        item: entry.item,
        x: branchX,
        y: cursorY,
        width: branchWidth,
        height: entry.height,
        expanded: entry.expanded,
      });
      const midY = cursorY + entry.height / 2;
      branchEdges.push({
        id: `branch-edge-${entry.item.id}`,
        parentNodeId: parent.node.id,
        branchId: entry.item.id,
        tone: entry.item.tone,
        points: [
          {x: trunkX, y: parentBottomY},
          {x: trunkX, y: midY},
          {x: branchX, y: midY},
        ],
      });
      cursorY += entry.height + BRANCH_GEOMETRY.itemGap;
    }
  }

  // 6. Shift primary edges and route around expanded branch columns when exiting downwards across bands
  const edges: FlowEdge[] = baseLayout.edges.map(edge => {
    const srcShift = shiftById.get(edge.relation.source_id) ?? 0;
    const dstShift = shiftById.get(edge.relation.target_id) ?? 0;
    const origSrc = origNodeById.get(edge.relation.source_id);
    const shiftedSrc = shiftedNodeById.get(edge.relation.source_id);
    const shiftedDst = shiftedNodeById.get(edge.relation.target_id);
    const srcHasBranches = (branchExtentByParent.get(edge.relation.source_id) ?? 0) > 0;
    const firstPt = edge.paths[0]?.[0];
    const exitsDownwards = origSrc && firstPt ? firstPt.y >= origSrc.y + origSrc.height - 2 : false;

    if (srcShift !== dstShift && srcHasBranches && exitsDownwards && shiftedSrc && shiftedDst) {
      const detourX = shiftedSrc.x + shiftedSrc.width + 24;
      const startY = shiftedSrc.y + shiftedSrc.height / 2;
      const approachY = shiftedDst.y - 20;
      const targetCenterX = shiftedDst.x + shiftedDst.width / 2;
      const detourPath = [
        {x: shiftedSrc.x + shiftedSrc.width, y: startY},
        {x: detourX, y: startY},
        {x: detourX, y: approachY},
        {x: targetCenterX, y: approachY},
        {x: targetCenterX, y: shiftedDst.y},
      ];
      const label = edge.label
        ? {
            x: detourX - EDGE_LABEL_BOX.width / 2,
            y: (startY + approachY) / 2 - EDGE_LABEL_BOX.height / 2,
          }
        : undefined;
      return {
        relation: edge.relation,
        paths: [detourPath],
        ...(label ? {label} : {}),
      };
    }

    if (srcShift === dstShift) {
      return {
        relation: edge.relation,
        paths: edge.paths.map(pts => pts.map(pt => ({x: pt.x, y: pt.y + srcShift}))),
        ...(edge.label ? {label: {x: edge.label.x, y: edge.label.y + srcShift}} : {}),
      };
    }

    const paths = edge.paths.map(pts => {
      if (!pts.length) return [];
      const origStartY = pts[0].y;
      const origEndY = pts[pts.length - 1].y;
      return pts.map((pt, i) => {
        if (i === 0) return {x: pt.x, y: pt.y + srcShift};
        if (i === pts.length - 1) return {x: pt.x, y: pt.y + dstShift};
        const useSrc = Math.abs(pt.y - origStartY) <= Math.abs(pt.y - origEndY);
        return {x: pt.x, y: pt.y + (useSrc ? srcShift : dstShift)};
      });
    });

    const firstShifted = paths[0];
    const label = edge.label
      ? firstShifted && firstShifted.length >= 2
        ? {
            x: edge.label.x,
            y: (firstShifted[0].y + firstShifted[firstShifted.length - 1].y) / 2 - EDGE_LABEL_BOX.height / 2,
          }
        : {x: edge.label.x, y: edge.label.y + srcShift}
      : undefined;

    return {
      relation: edge.relation,
      paths,
      ...(label ? {label} : {}),
    };
  });

  // 7. Recompute SVG bounds across all shifted primary nodes, branch cards, edge points, and edge labels
  let maxX = 0;
  let maxY = 0;
  for (const n of shiftedNodes) {
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }
  for (const b of branches) {
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  for (const e of edges) {
    for (const pts of e.paths) {
      for (const pt of pts) {
        maxX = Math.max(maxX, pt.x);
        maxY = Math.max(maxY, pt.y);
      }
    }
    if (e.label) {
      maxX = Math.max(maxX, e.label.x + EDGE_LABEL_BOX.width);
      maxY = Math.max(maxY, e.label.y + EDGE_LABEL_BOX.height);
    }
  }
  for (const be of branchEdges) {
    for (const pt of be.points) {
      maxX = Math.max(maxX, pt.x);
      maxY = Math.max(maxY, pt.y);
    }
  }

  return {
    width: Math.max(baseLayout.width, maxX + FLOW_GEOMETRY.padding),
    height: Math.max(baseLayout.height, maxY + FLOW_GEOMETRY.padding),
    nodes: shiftedNodes,
    edges,
    branches,
    branchEdges,
  };
}
