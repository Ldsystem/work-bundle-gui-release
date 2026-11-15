import {FLOW_DEFAULTS,type FlowProjection,type FlowNode,type FlowDiagnostic} from '../shared/semantic-flows.ts';

/** A local read slot preserves usable content; only the current request may commit. */
export class FlowReadSlot {
 private generation=0;private active?:AbortController;
 begin(){this.cancel();const generation=this.generation,controller=new AbortController();this.active=controller;return {signal:controller.signal,current:()=>!controller.signal.aborted&&this.generation===generation};}
 cancel(){this.active?.abort();this.active=undefined;this.generation++;}
}
export function flowBasisKey(projection:FlowProjection):string{return JSON.stringify([projection.scope.workspace_id,projection.scope.source_kind,projection.scope.source_id,projection.generation]);}
/** Keep only a bounded visible window. Full pages remain reachable through the core cursor. */
export function mergeFlowPage(previous:FlowProjection,next:FlowProjection):FlowProjection {
 const scope=(p:FlowProjection)=>JSON.stringify([p.scope.workspace_id,p.scope.source_kind,p.scope.source_id,p.scope.view,p.scope.operation,p.scope.node_id,p.scope.depth,p.scope.limit,p.scope.link_mode,p.limits]);
 if(scope(previous)!==scope(next)||flowBasisKey(previous)!==flowBasisKey(next))throw Error('FLOW_CURSOR_BASIS_CHANGED');
 const nodes=new Map<string,FlowNode>();for(const node of [...previous.nodes,...next.nodes])if(!nodes.has(node.id)||!node.boundary)nodes.set(node.id,node);
 const relations=new Map([...previous.relations,...next.relations].map(r=>[r.id,r]));
 const merged={...next,nodes:[...nodes.values()],relations:[...relations.values()]};
 if(next.task_links)merged.task_links={...next.task_links,entries:[...new Map([...(previous.task_links?.entries??[]),...next.task_links.entries].map(link=>[link.link_id,link])).values()]};
 if(merged.nodes.length>next.limits.max_nodes||merged.relations.length>next.limits.max_relations||(merged.task_links?.entries.length??0)>(next.scope.limit??FLOW_DEFAULTS.limit)||new TextEncoder().encode(JSON.stringify(merged)).length>next.limits.max_bytes)return next;
 return merged;
}
const messages:Record<FlowDiagnostic['code'],string>={
 'semantic.cursor':'This page is no longer current. Reload the flow.',
 'semantic.scope':'This flow selection is unavailable.',
 'semantic.source-changed':'The flow has changed. Reload to read its current version.',
 'semantic.source-invalid':'The flow source is invalid. Its owner needs to repair it.',
 'semantic.not-found':'This flow or node is unavailable.',
 'semantic.node-view-ambiguous':'This node belongs to more than one view. Its source needs an unambiguous identity.',
 'semantic.item-too-large':'This content exceeds the read budget. Its owner needs to reduce the indivisible content or select a larger budget.',
 'semantic.index-unavailable':'The flow index is unavailable. Its owner can rebuild it.',
 'semantic.link-unavailable':'This task link is no longer available.',
 'semantic.work-limit':'This scope exceeds the read work limit. Select a smaller scope or ask its owner to rebuild the index.',
};
export function flowDiagnosticMessage(p:FlowProjection):string{return p.diagnostic?messages[p.diagnostic.code]:p.basis.summary}
export function flowGenerationInvalid(p:FlowProjection):boolean{return !!p.diagnostic&&['semantic.cursor','semantic.source-changed'].includes(p.diagnostic.code)}
