import type {FlowProjection,FlowTaskMap,FlowNode} from '../shared/semantic-flows.ts';

/** A forward task link belongs to its exact authored occurrence, never a guessed view. */
export function specificationNodeView(data:Record<string,unknown>,id:string):'business'|'implementation'|undefined {
 const matches:('business'|'implementation')[]=[];
 for(const view of ['business','implementation'] as const){
  const flow=data[view+'_flow'] as {nodes?:{id?:string}[]}|undefined;
  for(const node of flow?.nodes??[])if(node.id===id)matches.push(view);
 }
 return matches.length===1?matches[0]:undefined;
}

/** A local read slot preserves usable content; only the current request may commit. */
export class FlowReadSlot {
 private generation=0;private active?:AbortController;
 begin(){this.cancel();const generation=this.generation,controller=new AbortController();this.active=controller;return {signal:controller.signal,current:()=>!controller.signal.aborted&&this.generation===generation};}
 cancel(){this.active?.abort();this.active=undefined;this.generation++;}
}
export function flowBasisKey(projection:FlowProjection):string{return JSON.stringify([projection.scope.workspace_id,projection.scope.source_kind,projection.scope.source_id,projection.basis]);}
export function mergeFlowPage(previous:FlowProjection,next:FlowProjection):FlowProjection {
 const scope=(p:FlowProjection)=>JSON.stringify([p.scope.workspace_id,p.scope.source_kind,p.scope.source_id,p.scope.view,p.scope.operation,p.scope.node_id,p.scope.depth]);
 if(scope(previous)!==scope(next)||flowBasisKey(previous)!==flowBasisKey(next))throw Error('FLOW_CURSOR_BASIS_CHANGED');
 const nodes=new Map<string,FlowNode>();for(const node of [...previous.nodes,...next.nodes])if(!nodes.has(node.id)||!node.boundary)nodes.set(node.id,node);
 const relations=new Map([...previous.relations,...next.relations].map(r=>[r.id,r]));
 return {...next,nodes:[...nodes.values()],relations:[...relations.values()]};
}
/** Core supplies the single scoped traversal. Node selection is an indexed lookup. */
export class FlowTaskIndex {
 private basis='';private coverage:FlowTaskMap['coverage']='unloaded';
 private entries=new Map<string,FlowTaskMap['entries'][number]>();
 reset(basis:string){this.basis=basis;this.coverage='unloaded';this.entries.clear();}
 ingest(projection:FlowProjection){const basis=flowBasisKey(projection);if(this.basis!==basis)this.reset(basis);if(!projection.task_map)return;this.coverage=projection.task_map.coverage;for(const entry of projection.task_map.entries)this.entries.set(entry.node_id,entry);}
 forNode(id:string){return {coverage:this.coverage,entry:this.entries.get(id)};}
}
