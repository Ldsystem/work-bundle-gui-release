import type {ELK, ElkNode} from 'elkjs/lib/elk-api.js';
import type {FlowNode, FlowProjection, FlowRelation} from '../shared/semantic-flows.ts';
import type {ResolvedNodeAttributes} from './specFlowModel.ts';

export const FLOW_GEOMETRY = {
  nodeWidth: 276,
  nodeHeight: 112,
  nodeHeightWithAttrs: 146,
  padding: 28,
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

  engine ??= import('elkjs/lib/elk.bundled.js').then(m => new (m.default as unknown as {new (): ELK})());
  const graph: ElkNode = {
    id: 'visible-flow',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': '26',
      'elk.layered.spacing.nodeNodeBetweenLayers': '80',
      'elk.padding': `[top=${padding},left=${padding},bottom=${padding},right=${padding}]`,
    },
    children: projection.nodes.map(n => ({id: n.id, width, height: heightFor(n.id)})),
    edges: projection.relations.map(r => ({
      id: r.id,
      sources: [r.source_id],
      targets: [r.target_id],
      labels:
        r.label || r.condition
          ? [{text: [r.label, r.condition].filter(Boolean).join(' · '), width: 184, height: 38}]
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
