import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {FlowReadSlot,FlowTaskIndex,mergeFlowPage,specificationNodeView} from '../src/semanticFlowState.ts';
import {SemanticFlowDetail} from '../src/components/flows/SemanticFlowDetail.tsx';
import {flowReferences} from '../server/semantic-flows.ts';
import {readSelection,selectionHash,initialSelection} from '../src/state.ts';
import {encodeSelection,decodeSelection} from '../shared/navigation.ts';
import {resolvePresentation} from '../src/presentation.ts';
import type {FlowProjection} from '../shared/semantic-flows.ts';
import {semanticExample} from './fixtures/semantic-flows.ts';

test('standalone model and spec flow routes retain scoped identities without confusing a Git branch',()=>{
 const model={...initialSelection,view:'workspace' as const,operation:'flows' as const,workspaceId:'wb-example',modelId:'model-ordering',nodeId:'entity-validator'};
 assert.equal(readSelection(selectionHash(model)).nodeId,model.nodeId);assert.equal(readSelection(selectionHash(model)).operation,'flows');
 const nested={...model,flowParentId:'entity-intake'};assert.equal(readSelection(selectionHash(nested)).flowParentId,'entity-intake');
 const selected=encodeSelection({workspaceId:'wb-example',workspaceView:'specifications',recordKey:'a'.repeat(64),flowView:'implementation',nodeId:'action-contract'});
 assert.equal(decodeSelection(selected)?.flowView,'implementation');assert.equal(readSelection(selected).nodeId,'action-contract');
 assert.throws(()=>encodeSelection({workspaceId:'wb-example',workspaceView:'flows',nodeId:'node-without-model'}));
 assert.throws(()=>encodeSelection({workspaceId:'wb-example',workspaceView:'repository',repositoryId:'orders',nodeId:'semantic-node'}));
});
test('a non-cooperative stale response cannot commit after a newer selection or cancellation',()=>{
 const slot=new FlowReadSlot(),first=slot.begin(),second=slot.begin();assert.equal(first.signal.aborted,true);assert.equal(first.current(),false);assert.equal(second.current(),true);slot.cancel();assert.equal(second.current(),false);
});
test('task source links resolve the unique occurrence across both flows and refuse collisions',()=>{
 const data={business_flow:{nodes:[{id:'target'}]},implementation_flow:{nodes:[{id:'action'}]}};
 assert.equal(specificationNodeView(data,'target'),'business');assert.equal(specificationNodeView(data,'action'),'implementation');
 assert.equal(specificationNodeView(data,'missing'),undefined);
 assert.equal(specificationNodeView({...data,implementation_flow:{nodes:[{id:'target'}]}},'target'),undefined);
});
test('one loaded task map serves repeated node selection while unloaded detail preserves it',()=>{
 const projection=structuredClone(semanticExample.projections.business_detail) as FlowProjection,index=new FlowTaskIndex();
 let traversals=0;const entries=projection.task_map!.entries;projection.task_map!.entries=new Proxy(entries,{get(target,key,receiver){if(key===Symbol.iterator)traversals++;return Reflect.get(target,key,receiver)}});
 index.ingest(projection);assert.equal(traversals,1);
 for(let i=0;i<15;i++)assert.equal(index.forNode('behavior-check-retry').entry?.direct[0].step_id,'step-dispatch');assert.equal(traversals,1);
 const detail={...projection,task_map:undefined};index.ingest(detail);assert.equal(index.forNode('behavior-check-retry').coverage,'partial');
 index.ingest({...detail,basis:{...detail.basis,revision:'changed-input'}});assert.equal(index.forNode('behavior-check-retry').coverage,'unloaded');
});
test('continuations retain boundary identity and refuse a different source basis',()=>{
 const first=structuredClone(semanticExample.projections.model_children) as FlowProjection,next=structuredClone(first);next.nodes=[{...first.nodes[2],boundary:false}];next.relations=[];
 const merged=mergeFlowPage(first,next);assert.equal(merged.nodes.length,3);assert.equal(merged.nodes.find(n=>n.id==='entity-dispatch')?.boundary,false);
 assert.throws(()=>mergeFlowPage(first,{...next,basis:{...next.basis,revision:'new'}}),/FLOW_CURSOR_BASIS_CHANGED/);
});
test('detail separates expected output, unloaded observations, knowledge roles, and actual task links',()=>{
 const projection=structuredClone(semanticExample.projections.business_detail) as FlowProjection;
 projection.selected_detail!.outputs=[{id:'retained',description:'Expected retained constraints'}];
 projection.selected_detail!.context=semanticExample.specification.context as any;
 const html=renderToStaticMarkup(createElement(SemanticFlowDetail,{projection,references:flowReferences(projection),tasks:{coverage:'partial',entry:projection.task_map!.entries[0]},onFollow:()=>{},onBrowse:()=>{},onSelect:()=>{},onView:()=>{},onEntity:()=>{}}));
 for(const text of ['Expected behavior','Expected outputs','Expected retained constraints','Observations:','unloaded','candidate','contradicting','Task links:','partial','step-dispatch','Applicable obligations'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/100%|fulfilled|accepted node|node complete/i);
});
test('a complete task map with no entry is loaded empty, while unobserved task links remain unloaded',()=>{
 const projection=structuredClone(semanticExample.projections.business_detail) as FlowProjection,index=new FlowTaskIndex();
 projection.task_map={source_spec_id:'spec-ordering',coverage:'complete',entries:[]};index.ingest(projection);
 const render=(tasks:ReturnType<FlowTaskIndex['forNode']>)=>renderToStaticMarkup(createElement(SemanticFlowDetail,{projection,references:[],tasks,onFollow:()=>{},onBrowse:()=>{},onSelect:()=>{},onView:()=>{},onEntity:()=>{}}));
 const complete=render(index.forNode(projection.selected_detail!.id));assert.match(complete,/No task links are declared for this node/);assert.doesNotMatch(complete,/Task links for this node are not loaded/);
 index.reset('');assert.match(render(index.forNode(projection.selected_detail!.id)),/Task links for this node are not loaded/);
});
test('workspace flow presentation resolves without artifact discovery and rejects unavailable exact nodes',async()=>{
 let reads=0;const snapshot={workspaces:[{id:'wb-example',available:true}]} as any;
 const readers={record:async()=>assert.fail('no spec required'),content:async()=>assert.fail('no eager content'),flow:async()=>{reads++;return {state:'available' as const,provenance:{},data:{}}}};
 const result=await resolvePresentation({workspaceId:'wb-example',workspaceView:'flows',modelId:'model-ordering',nodeId:'entity-intake'},snapshot,readers,new AbortController().signal);assert.equal(result.selection.operation,'flows');assert.equal(reads,1);
 await assert.rejects(()=>resolvePresentation({workspaceId:'wb-example',workspaceView:'flows',modelId:'model-ordering',nodeId:'entity-intake'},snapshot,{...readers,flow:async()=>({state:'unavailable',provenance:{},data:{}})},new AbortController().signal),/TARGET_UNAVAILABLE/);
});
