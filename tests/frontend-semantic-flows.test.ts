import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {FlowReadSlot,mergeFlowPage,flowDiagnosticMessage} from '../src/semanticFlowState.ts';
import {
  FLOW_ZOOM_MAX,
  FLOW_ZOOM_MIN,
  NodeAttributePills,
  SemanticFlow,
  branchBadgeCompositeKey,
  fitGraphZoom,
  flowGraphViewKey,
  initialGraphZoom,
  toggleBranchBadgeKeys,
  wheelZoomStep,
} from '../src/components/flows/SemanticFlow.tsx';
import {
  computeNodePopoverPlacement,
  layoutSemanticFlow,
} from '../src/semanticFlowLayout.ts';
import {resolveBranchItemsForBadge, type ResolvedNodeAttributes} from '../src/specFlowModel.ts';
import SemanticFlowController, {
  advanceBreadcrumbTrail,
  hydrateNodeTitle,
  isDetailGenerationConflict,
  mergeNodeTitles,
  reconcileBreadcrumbTrail,
  reconcileFlowGraph,
  resolveActiveBreadcrumbs,
  sameFlowProjection,
} from '../src/components/flows/SemanticFlowController.tsx';
import {
  consumeLocationChange,
  isTrustedInAppFlowSelection,
  leaveSyncedChannelRoute,
  pushSyncedHistory,
  replaceSyncedHistory,
} from '../src/App.tsx';
import {SemanticFlowDetail} from '../src/components/flows/SemanticFlowDetail.tsx';
import {flowReferences} from '../server/semantic-flows.ts';
import {readSelection,selectionHash,initialSelection} from '../src/state.ts';
import {encodeSelection,decodeSelection} from '../shared/navigation.ts';
import {LatestNavigation,resolvePresentation} from '../src/presentation.ts';
import type {FlowFreshness, FlowProjection} from '../shared/semantic-flows.ts';
import {semanticExample} from './fixtures/semantic-flows.ts';
import {semanticScaleExample} from './fixtures/semantic-flows-v2.ts';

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
test('workspace flow presentation resolves without artifact discovery and rejects unavailable exact nodes',async()=>{
 let reads=0;const snapshot={workspaces:[{id:'wb-example',available:true}]} as any;
 const readers={record:async()=>assert.fail('no spec required'),content:async()=>assert.fail('no eager content'),flow:async()=>{reads++;return {state:'available' as const,provenance:{},data:{}}}};
 const result=await resolvePresentation({workspaceId:'wb-example',workspaceView:'flows',modelId:'model-ordering',nodeId:'entity-intake'},snapshot,readers,new AbortController().signal);assert.equal(result.selection.operation,'flows');assert.equal(reads,1);
 await assert.rejects(()=>resolvePresentation({workspaceId:'wb-example',workspaceView:'flows',modelId:'model-ordering',nodeId:'entity-intake'},snapshot,{...readers,flow:async()=>({state:'unavailable',provenance:{},data:{}})},new AbortController().signal),/TARGET_UNAVAILABLE/);
});

test('continuation preserves actual endpoints and bounds the visible window across repeated loads',()=>{
 const first=structuredClone(semanticScaleExample.projections.model_children) as FlowProjection;
 const edgePage=structuredClone(semanticScaleExample.projections.deferred_edges) as FlowProjection;
 first.limits.max_nodes=edgePage.limits.max_nodes=3;
 const joined=mergeFlowPage(first,edgePage);assert.equal(joined.nodes.length,3);assert.equal(joined.relations.length,2);assert.equal(joined.nodes.find(n=>n.id==='entity-validator')?.boundary,undefined);
 let visible=joined;
 for(let i=0;i<100;i++){
  const next={...edgePage,nodes:[{id:'a'+i,title:'A',summary:'A',repository_ids:[],boundary:true},{id:'b'+i,title:'B',summary:'B',repository_ids:[],boundary:true}],relations:[{id:'r'+i,source_id:'a'+i,target_id:'b'+i,kind:'uses',condition:'Ready'}]};
  visible=mergeFlowPage(visible,next);assert.ok(visible.nodes.length<=3);assert.ok(visible.relations.length<=visible.limits.max_relations);assert.ok(new TextEncoder().encode(JSON.stringify(visible)).length<=visible.limits.max_bytes);
  assert.equal(visible.relations.at(-1)?.target_id,'b'+i);assert.ok(visible.nodes.some(n=>n.id==='a'+i));
 }
 assert.throws(()=>mergeFlowPage(first,{...edgePage,generation:'new-source'}),/FLOW_CURSOR_BASIS_CHANGED/);
 assert.throws(()=>mergeFlowPage(first,{...edgePage,limits:{...edgePage.limits,max_bytes:1024}}),/FLOW_CURSOR_BASIS_CHANGED/);
});
test('visible context is also bounded by bytes, and task-only generations cannot mix',()=>{
 const p=structuredClone(semanticScaleExample.projections.model_children) as FlowProjection;p.relations=[];p.nodes=p.nodes.slice(0,1);p.nodes[0].summary='界'.repeat(200);p.limits.max_bytes=2000;
 const next=structuredClone(p);next.nodes[0].id='another';
 assert.ok(new TextEncoder().encode(JSON.stringify(p)).length<=2000);assert.equal(mergeFlowPage(p,next),next,'individually valid pages replace rather than grow beyond byte budget');
 const tasks=structuredClone(semanticScaleExample.projections.task_links) as FlowProjection;tasks.scope.limit=1;
 const later=structuredClone(tasks);later.task_links!.entries[0].link_id='later';
 assert.equal(mergeFlowPage(tasks,later).task_links?.entries.length,1);
 assert.throws(()=>mergeFlowPage(tasks,{...later,generation:'task-only-edit'}),/FLOW_CURSOR_BASIS_CHANGED/);
});
const detailProps={onFollow:()=>{},onTask:()=>{},onTasks:()=>{},onBrowse:()=>{},onSelect:()=>{},onView:()=>{},onEntity:()=>{}};
test('lazy task scope distinguishes unloaded, complete empty and later-page links while retaining context',()=>{
 const projection=structuredClone(semanticScaleExample.projections.business_detail) as FlowProjection;
 projection.selected_detail!.outputs=[{id:'retained',description:'Expected retained constraints'}];projection.selected_detail!.context=semanticExample.specification.context as any;
 const render=(taskPage?:FlowProjection)=>renderToStaticMarkup(createElement(SemanticFlowDetail,{projection,references:flowReferences(projection),taskPage,...detailProps}));
 const unloaded=render();for(const text of ['Expected behavior','Expected outputs','Observations:','unloaded','candidate','contradicting','Direct links','Descendant links'])assert.ok(unloaded.includes(text),text);
 const page=structuredClone(semanticScaleExample.projections.task_links) as FlowProjection;assert.match(render(page),/task-retry/);assert.match(render(page),/Load more task links/);
 page.task_links!.entries=[];page.coverage.tasks='complete';delete page.next_cursor;assert.match(render(page),/No task links are declared in this scope/);assert.doesNotMatch(unloaded,/No task links are declared/);
 assert.doesNotMatch(unloaded,/100%|fulfilled|accepted node|node complete/i);
});
test('typed bounded refusals preserve recovery meaning without exposing arbitrary native text',()=>{
 const p=structuredClone(semanticScaleExample.projections.cursor_refusal) as FlowProjection;assert.match(flowDiagnosticMessage(p),/Reload/);
 p.diagnostic={code:'semantic.work-limit',message:'private process detail',retryable:false};assert.match(flowDiagnosticMessage(p),/smaller scope/);assert.doesNotMatch(flowDiagnosticMessage(p),/private process/);
});

test('supported legacy specs remain visible and render their existing detail without a semantic flow',async()=>{
 const {SpecificationExplorer}=await import('../src/components/workspace/SpecificationExplorer.tsx');
 const spec={id:'spec-legacy',title:'Retained legacy specification',family:'specification',artifactType:'specification',schemaVersion:1,status:'verified',lifecycle:'archived',path:'.work-bundle/orchestration/spec/archived/spec-legacy.spec.md',contentRef:'a'.repeat(32),data:{purpose:'Retained original purpose'},references:[]};
 const workspace={id:'wb-example',slug:'Example',available:true,metadata:{},repositories:[],specifications:[spec],artifacts:[spec],relationships:[],unresolved:[],timelines:[],notes:[],rules:[],diagnostics:[]} as any;
 const render=(selected:boolean)=>renderToStaticMarkup(createElement(SpecificationExplorer,{workspace,selection:{...initialSelection,workspaceId:workspace.id,...(selected?{specificationId:spec.id,specificationPath:spec.path,specificationFamily:spec.family}:{})},navigate:()=>{},onRead:()=>{}}));
 for(const selected of [false,true]){const html=render(selected);assert.match(html,/Retained legacy specification/);assert.match(html,/Legacy specification/);assert.doesNotMatch(html,/Loading specification flows/);}
 const detail=render(true);assert.match(detail,/Retained original purpose/);assert.match(detail,/Read specification/);
});

test('fitGraphZoom handles 2D bounds, initialGraphZoom keeps legible minimum scale, and wheelZoomStep clamps cleanly',()=>{
 assert.equal(fitGraphZoom(400,1200),400/1200);
 assert.equal(fitGraphZoom(900,600),1);
 assert.equal(fitGraphZoom(900,600,300,600),0.5);
 assert.equal(fitGraphZoom(900,600,800,600),1);
 assert.equal(initialGraphZoom(400,1200),0.65);
 assert.equal(initialGraphZoom(900,600,300,600),0.65);
 assert.ok(wheelZoomStep(1,-120)>1);
 assert.ok(wheelZoomStep(1,120)<1);
 assert.equal(wheelZoomStep(1,0),1);
 assert.ok(wheelZoomStep(1,-6,1)>1);
 assert.ok(wheelZoomStep(1,1,2)<1);
 assert.equal(wheelZoomStep(FLOW_ZOOM_MAX,-180),FLOW_ZOOM_MAX);
 assert.equal(wheelZoomStep(FLOW_ZOOM_MIN,180),FLOW_ZOOM_MIN);
 const first=structuredClone(semanticScaleExample.projections.model_children) as FlowProjection;
 const edgePage=structuredClone(semanticScaleExample.projections.deferred_edges) as FlowProjection;
 const merged=mergeFlowPage(first,edgePage);
 assert.equal(flowGraphViewKey(merged),flowGraphViewKey(first));
 const childLevel={...first,scope:{...first.scope,node_id:'entity-validator'}};
 assert.notEqual(flowGraphViewKey(childLevel),flowGraphViewKey(first));
});

test('revision-keyed flow reconciliation preserves unchanged graph reference, avoids cross-epoch false conflicts, and flags genuine same-epoch conflicts',()=>{
 const base=structuredClone(semanticScaleExample.projections.model_children) as FlowProjection;
 const copy=structuredClone(base);
 assert.equal(sameFlowProjection(base,copy),true);

 // Same generation/content on new snapshot.revision keeps previous reference intact (no blanking or re-layout)
 const kept=reconcileFlowGraph({projection:base,epoch:'scope|rev-1|0'},copy,'scope|rev-2|0',null,'');
 assert.equal(kept.action,'keep');
 assert.equal(kept.projection,base);
 assert.equal(kept.clearTasks,false);

 // Coordinated revision refresh where flow generation changes (g1 -> g2) while detail from rev-1 is still re-fetching
 const nextGen={...structuredClone(base),generation:'gen-2'};
 const detailPrevEpoch={projection:{...structuredClone(base),scope:{...base.scope,node_id:'entity-validator'}},epoch:'scope|rev-1|0'};
 const updated=reconcileFlowGraph({projection:base,epoch:'scope|rev-1|0'},nextGen,'scope|rev-2|0',detailPrevEpoch,'entity-validator');
 assert.equal(updated.action,'update');
 assert.equal(updated.projection,nextGen);
 assert.equal(updated.clearTasks,true);
 assert.equal(isDetailGenerationConflict(nextGen,'scope|rev-2|0',{projection:base,epoch:'scope|rev-1|0'}),false);

 // Genuine same-epoch conflict (concurrent edit mid-read) still flags conflict
 const detailSameEpoch={projection:{...structuredClone(base),scope:{...base.scope,node_id:'entity-validator'}},epoch:'scope|rev-2|0'};
 const conflict=reconcileFlowGraph({projection:base,epoch:'scope|rev-1|0'},nextGen,'scope|rev-2|0',detailSameEpoch,'entity-validator');
 assert.equal(conflict.action,'conflict');
 assert.equal(conflict.projection,null);
 assert.equal(isDetailGenerationConflict(nextGen,'scope|rev-2|0',{projection:base,epoch:'scope|rev-2|0'}),true);
});

test('SemanticFlow hides zoom button cluster, exposes container expand toggle, and keeps focused layout classes',()=>{
 const projection=structuredClone(semanticScaleExample.projections.model_children) as FlowProjection;
 const focusedHtml=renderToStaticMarkup(createElement(SemanticFlow,{projection,selectedId:'',busy:false,focused:true,onSelect:()=>{},onBrowse:()=>{}}));
 assert.match(focusedHtml,/flow-stage hud-panel is-focused/);
 assert.match(focusedHtml,/flow-stage-tools is-floating/);
 assert.match(focusedHtml,/flow-canvas is-edge-to-edge/);
 assert.match(focusedHtml,/class="icon-button flow-expand-button"/);
 assert.match(focusedHtml,/aria-pressed="false"/);
 assert.match(focusedHtml,/aria-label="Expand flow graph"/);
 assert.match(focusedHtml,/Scroll to zoom/);
 assert.doesNotMatch(focusedHtml,/Zoom controls|Zoom out|Zoom in|Reset zoom to 100%|flow-zoom/);
 const embeddedHtml=renderToStaticMarkup(createElement(SemanticFlow,{projection,selectedId:'',busy:false,focused:false,onSelect:()=>{},onBrowse:()=>{}}));
 assert.doesNotMatch(embeddedHtml,/is-edge-to-edge/);
 assert.doesNotMatch(embeddedHtml,/is-floating/);
 assert.match(embeddedHtml,/class="icon-button flow-expand-button"/);
});

test('resolveBranchItemsForBadge extracts all node attribute categories cleanly without JSON dumps',()=>{
 const attrs:ResolvedNodeAttributes={
  obligations:[{id:'REQ-01',kind:'requirement',text:'Validate S7 offsets before write',source:'node'}],
  decisions:[{id:'DEC-01',title:'Use LZ4 compression',rationale:'Reduce Kafka broker payload size',scope:'node'}],
  authority:[{id:'AUTH-01',constraint:'Never mutate immutable Flyway migrations',path:'sql/V1__init.sql',source:'source_knowledge'}],
  knowledge:[],
  evidence:[],
  questions:[{id:'Q-01',uncertainty:'Confirm SEQ block length',scope:'SEQ PLC',blocking:true,required_resolution:'Inspect DB412'}],
  observations:[],
  gaps:[{id:'GAP-01',kind:'behavior-correction',targets:[{kind:'node',ids:['n1']}],summary:'Retry dead-letter batches',obligation_ids:['REQ-01']}],
  references:[],
  unresolvedIds:[],
  ioItems:[{direction:'input',description:'Raw PLC frame',fromNodeId:'collector'},{direction:'output',id:'out-1',description:'Decoded struct event'}],
  specNodeLinks:['imp-decoder'],
  planMeta:{
   kind:'outcome',
   essentialChecks:['Run tsc --noEmit'],
   optionalDiagnostics:[],
   stoppingConditions:['Escalate on schema mismatch'],
   outcome:{summary:'Stage 8A complete',controller_assessment:'Accepted after verification',validation_outcomes:['142 tests pass']},
  },
  badges:[],
 };
 assert.equal(resolveBranchItemsForBadge('n1','reqs',attrs)[0].kindLabel,'Requirement');
 assert.equal(resolveBranchItemsForBadge('n1','decs',attrs)[0].summary,'Reduce Kafka broker payload size');
 assert.equal(resolveBranchItemsForBadge('n1','auth',attrs)[0].summary,'sql/V1__init.sql');
 assert.equal(resolveBranchItemsForBadge('n1','gaps',attrs)[0].kindLabel,'Behavior gap');
 assert.equal(resolveBranchItemsForBadge('n1','blocking-q',attrs)[0].kindLabel,'Blocking Q');
 assert.equal(resolveBranchItemsForBadge('n1','questions',attrs)[0].kindLabel,'Blocking Q');
 assert.equal(resolveBranchItemsForBadge('n1','io',attrs).length,2);
 assert.equal(resolveBranchItemsForBadge('n1','spec-links',attrs)[0].code,'imp-decoder');
 assert.equal(resolveBranchItemsForBadge('n1','checks',attrs)[0].code,'CHK-1');
 assert.equal(resolveBranchItemsForBadge('n1','stops',attrs)[0].code,'STOP-1');
 assert.equal(resolveBranchItemsForBadge('n1','outcome',attrs).length,3);
 const goalAttrs:ResolvedNodeAttributes={
  ...attrs,
  planMeta:{kind:'goal',sourceSpecId:null,scope:{write:['src/SemanticFlow.tsx']}},
 };
 assert.equal(resolveBranchItemsForBadge('goal','write-scope',goalAttrs)[0].kindLabel,'Write target');
});

test('toggleBranchBadgeKeys toggles individual badges and multi-badge overflow groups on and off',()=>{
 const first=toggleBranchBadgeKeys(new Set(),'n1',['reqs']);
 assert.equal(first.has(branchBadgeCompositeKey('n1','reqs')),true);
 const toggledOff=toggleBranchBadgeKeys(first,'n1',['reqs']);
 assert.equal(toggledOff.has(branchBadgeCompositeKey('n1','reqs')),false);

 const partialOverflow=new Set([branchBadgeCompositeKey('n1','blocking-q')]);
 const openAll=toggleBranchBadgeKeys(partialOverflow,'n1',['blocking-q','io']);
 assert.equal(openAll.has(branchBadgeCompositeKey('n1','blocking-q')),true);
 assert.equal(openAll.has(branchBadgeCompositeKey('n1','io')),true);
 const closeAll=toggleBranchBadgeKeys(openAll,'n1',['blocking-q','io']);
 assert.equal(closeAll.has(branchBadgeCompositeKey('n1','blocking-q')),false);
 assert.equal(closeAll.has(branchBadgeCompositeKey('n1','io')),false);
});

test('SemanticFlow renders interactive attribute toggle pills and derived branch nodes without nesting list buttons',async()=>{
 const projection=structuredClone(semanticScaleExample.projections.model_children) as FlowProjection;
 const targetId=projection.nodes[0].id;
 const sampleAttrs:ResolvedNodeAttributes={
  obligations:[{id:'REQ-1',kind:'requirement',text:'Requirement branch item',source:'node'}],
  decisions:[{id:'DEC-1',title:'Decision branch item',rationale:'Decision rationale detail',scope:'node'}],
  authority:[{id:'AUTH-1',constraint:'Authority branch constraint',source:'context'}],
  knowledge:[],
  evidence:[],
  questions:[],
  observations:[],
  gaps:[{id:'GAP-1',kind:'behavior-correction',targets:[{kind:'node',ids:[targetId]}],summary:'Gap branch summary'}],
  references:[],
  ioItems:[{direction:'output',id:'OUT-1',description:'Overflow IO branch output'}],
  unresolvedIds:[],
  badges:[
   {key:'reqs',label:'1 req',tone:'blue'},
   {key:'decs',label:'1 dec',tone:'purple'},
   {key:'auth',label:'1 auth',tone:'cyan'},
   {key:'gaps',label:'1 gap',tone:'amber'},
   {key:'io',label:'1 I/O',tone:'muted'},
  ],
 };
 const nodeAttributes=new Map<string,ResolvedNodeAttributes>([[targetId,sampleAttrs]]);
 const initialLayout=await layoutSemanticFlow(projection,nodeAttributes);
 const closedHtml=renderToStaticMarkup(createElement(SemanticFlow,{
  projection,
  selectedId:'',
  busy:false,
  nodeAttributes,
  initialLayout,
  onSelect:()=>{},
  onBrowse:()=>{},
 }));
 assert.match(closedHtml,/<button type="button" class="flow-node-attr-pill is-interactive tone-blue" aria-pressed="false" aria-label="Show 1 req branch nodes"/);
 assert.match(closedHtml,/<button type="button" class="flow-node-attr-pill is-interactive tone-muted" aria-pressed="false" aria-label="Show 1 I\/O branch nodes"[^>]*>\+1<\/button>/);

 const expandedHtml=renderToStaticMarkup(createElement(SemanticFlow,{
  projection,
  selectedId:'',
  busy:false,
  nodeAttributes,
  initialLayout,
  initialExpandedBadges:new Set([branchBadgeCompositeKey(targetId,'reqs'),branchBadgeCompositeKey(targetId,'io')]),
  onSelect:()=>{},
  onBrowse:()=>{},
 }));
 assert.match(expandedHtml,/aria-pressed="true" aria-label="Hide 1 req branch nodes"/);
 assert.match(expandedHtml,/flow-branch-node tone-blue/);
 assert.match(expandedHtml,/Requirement branch item/);
 assert.match(expandedHtml,/Overflow IO branch output/);
 assert.match(expandedHtml,/flow-collapse-branches/);

 // List mode pills render non-interactive spans inside the outer selection button (never nested <button> elements)
 const listPillsHtml=renderToStaticMarkup(createElement(NodeAttributePills,{badges:sampleAttrs.badges}));
 assert.doesNotMatch(listPillsHtml,/<button/);
 assert.match(listPillsHtml,/<span class="flow-node-attr-pill tone-blue">1 req<\/span>/);
});

test('computeNodePopoverPlacement keeps popover inside stage bounds and flips sides near edges',()=>{
 const stage={width:960,height:620};
 const pop={width:360,height:280};
 const rightFit=computeNodePopoverPlacement({left:120,top:180,width:240,height:110},stage,pop);
 assert.equal(rightFit.placement,'right');
 assert.ok(rightFit.x>=360);
 assert.ok(rightFit.arrowOffset>=20&&rightFit.arrowOffset<=pop.height-20);

 const leftFlip=computeNodePopoverPlacement({left:640,top:200,width:240,height:110},stage,pop);
 assert.equal(leftFlip.placement,'left');
 assert.ok(leftFlip.x<=640-pop.width);

 const narrowStage=computeNodePopoverPlacement({left:40,top:60,width:240,height:110},{width:420,height:640},{width:360,height:240});
 assert.equal(narrowStage.placement,'bottom');
 assert.ok(narrowStage.x>=12);
 assert.ok(narrowStage.y>=170);
});

test('SemanticFlowDetail renders directional I/O graphic strip and SemanticFlowController hides single-model dropdown',()=>{
 const projection=structuredClone(semanticScaleExample.projections.business_detail) as FlowProjection;
 projection.selected_detail!.inputs=[{description:'Normalized request',from:{node_id:'intake',output_id:'out-0'}}];
 projection.selected_detail!.outputs=[{id:'out-1',description:'Validated semantic packet'}];
 const detailHtml=renderToStaticMarkup(createElement(SemanticFlowDetail,{projection,references:flowReferences(projection),...detailProps}));
 assert.match(detailHtml,/class="flow-io-graphic"/);
 assert.match(detailHtml,/class="flow-io-lane is-input"/);
 assert.match(detailHtml,/class="flow-io-hub"/);
 assert.match(detailHtml,/class="flow-io-lane is-output"/);

 const singleModelHtml=renderToStaticMarkup(createElement(SemanticFlowController,{
  workspaceId:'wb-example',
  selection:{...initialSelection,view:'workspace',operation:'flows',workspaceId:'wb-example'},
  navigate:()=>{},
  onRead:()=>{},
  initialCatalogState:'ready',
  initialModels:[{id:'model-work-bundle',title:'WorkBundle workspace semantic graph'}],
 }));
 assert.doesNotMatch(singleModelHtml,/<select/);
 assert.match(singleModelHtml,/class="flow-model-caption muted">WorkBundle workspace semantic graph<\/span>/);

 const multiModelHtml=renderToStaticMarkup(createElement(SemanticFlowController,{
  workspaceId:'wb-example',
  selection:{...initialSelection,view:'workspace',operation:'flows',workspaceId:'wb-example'},
  navigate:()=>{},
  onRead:()=>{},
  initialCatalogState:'ready',
  initialModels:[
   {id:'model-a',title:'Model A'},
   {id:'model-b',title:'Model B'},
  ],
 }));
 assert.match(multiModelHtml,/<select aria-label="Authored semantic model"/);

 const seedModelProj=structuredClone(semanticScaleExample.projections.model_children) as FlowProjection;
 seedModelProj.scope={...seedModelProj.scope,workspace_id:'wb-example',source_id:'model-work-bundle',node_id:undefined,operation:'roots'};
 seedModelProj.basis={...seedModelProj.basis,repository_ids:['wb-main'],repository_revisions:{'wb-main':'abcdef123456'}};
 const freshnessCases:Array<[FlowFreshness,RegExp]>=[
  [{state:'current',behindCount:0,repositories:[{repositoryId:'wb-main',basisRevision:'abcdef123456',headRevision:'abcdef1234567890',state:'current'}]},/Current with HEAD/],
  [{state:'behind',behindCount:1,repositories:[{repositoryId:'wb-main',basisRevision:'abcdef123456',headRevision:'9999999888887777',state:'behind'}]},/Behind HEAD \(1\)/],
  [{state:'unavailable',behindCount:0,repositories:[{repositoryId:'wb-main',basisRevision:'abcdef123456',state:'unavailable',reason:'Repository HEAD unavailable'}]},/HEAD unavailable/],
 ];
 for(const [freshness,expectedText] of freshnessCases){
  const html=renderToStaticMarkup(createElement(SemanticFlowController,{
   workspaceId:'wb-example',
   selection:{...initialSelection,view:'workspace',operation:'flows',workspaceId:'wb-example'},
   navigate:()=>{},
   onRead:()=>{},
   initialCatalogState:'ready',
   initialModels:[{id:'model-work-bundle',title:'WorkBundle workspace semantic graph'}],
   seedProjection:seedModelProj,
   initialFreshness:freshness,
  }));
  assert.match(html,expectedText);
  assert.match(html,/wb-main/);
  assert.match(html,/abcdef1/);
 }

 const detailAttrs:ResolvedNodeAttributes={
  obligations:[],decisions:[],authority:[],knowledge:[],evidence:[],questions:[],
  observations:[],gaps:[],references:[],unresolvedIds:[],ioItems:[],specNodeLinks:[],badges:[],
  planMeta:{
   kind:'outcome',
   essentialChecks:[],
   optionalDiagnostics:[],
   stoppingConditions:[],
   knowledgeDisposition:{action:'none',reason:'No durable note delta'},
   semanticModelDisposition:{disposition:'required',rationale:'New component edge added',model_id:'model-work-bundle'},
  },
 };
 const detailWithSemDisp=renderToStaticMarkup(createElement(SemanticFlowDetail,{
  projection:structuredClone(semanticScaleExample.projections.business_detail) as FlowProjection,
  references:flowReferences(semanticScaleExample.projections.business_detail as FlowProjection),
  attributes:detailAttrs,
  ...detailProps,
 }));
 assert.match(detailWithSemDisp,/Semantic model disposition/);
 assert.match(detailWithSemDisp,/New component edge added/);
});

test('SemanticFlowDetail renders DEC-7 typed option tendency badges directly from projection.selected_detail',()=>{
 const proj=structuredClone(semanticScaleExample.projections.business_detail) as FlowProjection;
 proj.selected_detail!.context={
  questions:[
   {
    id:'OQ-PROJ-1',
    uncertainty:'Select channel custody proof?',
    scope:'Channel transport',
    source:'Security review',
    blocking:true,
    required_resolution:'Settle custody proof.',
    advised_options:[
     {
      id:'OPT-PROOF',
      label:'Route-boot meta proof',
      tendency:'fundamental',
      summary:'Binds /p/:channelId document across Socket.IO reconnects.',
      recommended:true,
     },
     {
      label:'Referer header only',
      tendency:'transitional-compromise',
      summary: 'Checks Referer on upgrade.',
      tradeoffs:'Stripped by Referrer-Policy: no-referrer.',
     },
     'Legacy string choice',
    ] as unknown as string[],
   },
  ],
 };
 const html=renderToStaticMarkup(createElement(SemanticFlowDetail,{
  projection:proj,
  references:flowReferences(proj),
  ...detailProps,
 }));
 assert.match(html,/One-time fundamental/);
 assert.match(html,/Transitional compromise/);
 assert.match(html,/Recommended/);
 assert.match(html,/Tradeoffs \/ remaining debt/);
 assert.match(html,/Stripped by Referrer-Policy: no-referrer\./);
 assert.match(html,/Legacy string choice/);
});

test('SemanticFlowController overlays flow errors without layout shift, omits redundant selection hint, and keeps detailError visible alongside displayDetail',()=>{
 const seedModelProj=structuredClone(semanticScaleExample.projections.model_children) as FlowProjection;
 seedModelProj.scope={...seedModelProj.scope,workspace_id:'wb-example',source_id:'model-work-bundle',node_id:undefined,operation:'roots'};

 // Flow without error renders no redundant flow-selection-hint
 const cleanHtml=renderToStaticMarkup(createElement(SemanticFlowController,{
  workspaceId:'wb-example',
  selection:{...initialSelection,view:'workspace',operation:'flows',workspaceId:'wb-example'},
  navigate:()=>{},
  onRead:()=>{},
  initialCatalogState:'ready',
  initialModels:[{id:'model-work-bundle',title:'WorkBundle workspace semantic graph'}],
  seedProjection:seedModelProj,
 }));
 assert.doesNotMatch(cleanHtml,/flow-selection-hint/);
 assert.match(cleanHtml,/class="flow-error-overlay"[^>]*aria-live="assertive"/);

 // Flow error mounts inside .flow-error-overlay inside .flow-workbench/.flow-graph-region (not above .flow-workbench)
 const errHtml=renderToStaticMarkup(createElement(SemanticFlowController,{
  workspaceId:'wb-example',
  selection:{...initialSelection,view:'workspace',operation:'flows',workspaceId:'wb-example'},
  navigate:()=>{},
  onRead:()=>{},
  initialCatalogState:'ready',
  initialModels:[{id:'model-work-bundle',title:'WorkBundle workspace semantic graph'}],
  seedProjection:seedModelProj,
  initialError:'The flow has changed. Reload to read its current version.',
 }));
 const workbenchIdx=errHtml.indexOf('class="flow-workbench');
 const overlayIdx=errHtml.indexOf('class="flow-error-overlay"');
 const errMsgIdx=errHtml.indexOf('The flow has changed. Reload to read its current version.');
 assert.ok(workbenchIdx>=0&&overlayIdx>workbenchIdx&&errMsgIdx>overlayIdx,'flow error must mount inside positioned overlay after workbench start');

 // L550 regression check: detailError stays visible in reserved slot even when displayDetail is mounted
 const specArtifact={
  id:'spec-example',
  title:'Example Specification',
  family:'specification',
  artifactType:'specification',
  schemaVersion:3,
  status:'verified',
  lifecycle:'active',
  path:'.work-bundle/orchestration/spec/active/spec-example.yaml',
  contentRef:'b'.repeat(32),
  data:semanticExample.specification,
  references:[],
 } as any;
 const specProj=structuredClone(semanticScaleExample.projections.business_detail) as FlowProjection;
 specProj.scope={...specProj.scope,workspace_id:'wb-example',source_kind:'specification',source_id:specArtifact.id,view:'business',operation:'roots',node_id:undefined};
 const targetNodeId=specProj.nodes[0].id;
 const detailErrHtml=renderToStaticMarkup(createElement(SemanticFlowController,{
  workspaceId:'wb-example',
  specification:specArtifact,
  selection:{...initialSelection,view:'workspace',operation:'specifications',workspaceId:'wb-example',flowView:'business',nodeId:targetNodeId},
  navigate:()=>{},
  onRead:()=>{},
  seedProjection:specProj,
  initialDetailError:'This reference is unavailable in the current workspace.',
 }));
 assert.match(detailErrHtml,/class="flow-detail hud-panel"/,'displayDetail remains mounted');
 assert.match(detailErrHtml,/class="flow-detail-error-slot is-overlay is-active"[^>]*aria-live="assertive"/);
 assert.match(detailErrHtml,/This reference is unavailable in the current workspace\./);
});

test('SemanticFlowDetail defaults omitted open-question blocking to true and reserves a constant-height taskError slot',()=>{
 const proj=structuredClone(semanticScaleExample.projections.business_detail) as FlowProjection;
 proj.selected_detail!.context={
  questions:[
   {id:'OQ-DEFAULT',uncertainty:'Unmarked question defaults to blocking'},
   {id:'OQ-NONBLOCK',uncertainty:'Explicit non-blocking question',blocking:false},
   {id:'OQ-RESOLVED',uncertainty:'Resolved question clears blocking',status:'resolved',resolution:'Done'},
  ] as any,
 };
 const noErrHtml=renderToStaticMarkup(createElement(SemanticFlowDetail,{
  projection:proj,
  references:flowReferences(proj),
  ...detailProps,
 }));
 const blockingBadges=noErrHtml.match(/>Blocking<\/span>/g)??[];
 assert.equal(blockingBadges.length,1,'only OQ-DEFAULT renders Blocking (blocking !== false && !resolved)');
 assert.match(noErrHtml,/>Resolved<\/span>/);
 assert.match(noErrHtml,/class="flow-error-slot flow-task-error-slot"[^>]*aria-live="assertive"/,'reserved taskError slot is mounted even without an error');

 const withErrHtml=renderToStaticMarkup(createElement(SemanticFlowDetail,{
  projection:proj,
  references:flowReferences(proj),
  taskError:'Task links changed or could not be read.',
  ...detailProps,
 }));
 assert.match(withErrHtml,/class="flow-error-slot flow-task-error-slot is-active"[^>]*aria-live="assertive"/);
 assert.match(withErrHtml,/Task links changed or could not be read\./);
});

test('duplicate popstate/hashchange events at the same location do not cancel in-flight #wb= navigation, while genuine location changes do',async()=>{
 const lastObserved={current:'/#/workspace?model=model-ordering&parent=entity-intake&workspace=wb-example&op=flows'};
 const nav=new LatestNavigation();
 let cancels=0;
 let releaseLoad!:()=>void;
 const loaded=new Promise<void>(r=>{releaseLoad=r;});

 const dispatchChanged=(nextKey:string)=>{
  if(!consumeLocationChange(lastObserved,nextKey))return false;
  cancels++;
  nav.cancel();
  return true;
 };

 const rootHash=selectionHash({...initialSelection,view:'workspace',operation:'flows',workspaceId:'wb-example',modelId:'model-ordering'});
 assert.match(rootHash,/^#wb=/);
 const targetKey='/'+rootHash;

 // First event (popstate) observes the new location and starts resolvePresentation.
 assert.equal(dispatchChanged(targetKey),true);
 let committed=false;
 const pending=nav.run(async req=>{
  await loaded;
  req.check();
  return 'admitted';
 },()=>{committed=true;});

 // Duplicate event (hashchange) at the identical location is ignored without aborting the in-flight request.
 assert.equal(dispatchChanged(targetKey),false);
 assert.equal(cancels,1);
 releaseLoad();
 assert.equal(await pending,'admitted');
 assert.equal(committed,true);

 // A distinct location change (e.g. Browser Back/Forward) cancels the active in-flight request.
 let aborted=false;
 const second=nav.run(req=>new Promise<void>((_res,rej)=>{req.signal.addEventListener('abort',()=>{aborted=true;rej(req.signal.reason);});}),()=>{});
 assert.equal(dispatchChanged('/#/dashboard'),true);
 assert.equal(cancels,2);
 await assert.rejects(()=>second,/NAVIGATION_SUPERSEDED/);
 assert.equal(aborted,true);
});

test('history sync helpers keep lastObservedLocation aligned across pushState, replaceState, and channel leave so Browser Back is never dropped',()=>{
 const loc={pathname:'/',search:'?wb=spec-entry',hash:''};
 const readKey=()=>loc.pathname+loc.search+loc.hash;
 const applyUrl=(url:string)=>{
  const parsed=new URL(url,'http://127.0.0.1');
  loc.pathname=parsed.pathname;loc.search=parsed.search;loc.hash=parsed.hash;
 };
 let pushes=0,replaces=0;
 const hist={
  pushState:(_s:unknown,_t:string,url?:string|URL|null)=>{pushes++;applyUrl(String(url));},
  replaceState:(_s:unknown,_t:string,url?:string|URL|null)=>{replaces++;applyUrl(String(url));},
 };

 const lastObserved={current:readKey()};
 assert.equal(consumeLocationChange(lastObserved,readKey()),false,'initial location is already observed');

 // Non-flows navigation clearing window.location.search must update lastObserved so Back to /?wb=spec-entry fires.
 pushSyncedHistory(lastObserved,'/#/workspace?workspace=wb-example&op=knowledge',readKey,hist);
 assert.equal(pushes,1);
 assert.equal(lastObserved.current,'/#/workspace?workspace=wb-example&op=knowledge');

 // Pushing the identical URL does not append a duplicate history entry.
 pushSyncedHistory(lastObserved,'/#/workspace?workspace=wb-example&op=knowledge',readKey,hist);
 assert.equal(pushes,1);

 // Browser Back returns to /?wb=spec-entry and must be processed.
 applyUrl('/?wb=spec-entry');
 assert.equal(consumeLocationChange(lastObserved,readKey()),true);

 // replaceState (e.g. pending channel selection) keeps lastObserved synced.
 replaceSyncedHistory(lastObserved,'/p/'+'a'.repeat(32)+'?wb=pending',readKey,hist);
 assert.equal(replaces,1);
 assert.equal(lastObserved.current,'/p/'+'a'.repeat(32)+'?wb=pending');
 assert.equal(consumeLocationChange(lastObserved,readKey()),false);

 // Leaving a /p/:channelId route resets to / and updates lastObserved.
 assert.equal(leaveSyncedChannelRoute(lastObserved,loc,hist,readKey),true);
 assert.equal(readKey(),'/');
 assert.equal(lastObserved.current,'/');
 assert.equal(leaveSyncedChannelRoute(lastObserved,loc,hist,readKey),false);
});

test('trusted in-app flows classification gates synchronous commits while App.tsx wires dedup, all 5 history sites, and preserves resolvePresentation rejection',async()=>{
 const baseFlow={...initialSelection,view:'workspace' as const,operation:'flows' as const,workspaceId:'wb-example',modelId:'model-ordering'};
 assert.equal(isTrustedInAppFlowSelection(baseFlow),true);
 assert.equal(isTrustedInAppFlowSelection({...baseFlow,nodeId:'entity-intake'}),true);
 assert.equal(isTrustedInAppFlowSelection({...baseFlow,flowParentId:'entity-intake'}),true);
 assert.match(selectionHash(baseFlow),/^#wb=/);

 assert.equal(isTrustedInAppFlowSelection({...baseFlow,recordKey:'a'.repeat(64)}),false);
 assert.equal(isTrustedInAppFlowSelection({...baseFlow,specificationKey:'b'.repeat(64)}),false);
 assert.equal(isTrustedInAppFlowSelection({...baseFlow,taskKey:'c'.repeat(64)}),false);
 assert.equal(isTrustedInAppFlowSelection({...baseFlow,itemRef:'ref-1'}),false);
 assert.equal(isTrustedInAppFlowSelection({...baseFlow,view:'dashboard'}),false);
 assert.equal(isTrustedInAppFlowSelection({...baseFlow,operation:'specifications'}),false);
 assert.equal(isTrustedInAppFlowSelection({...baseFlow,operation:'repository'}),false);

 // External/Back-Forward/MCP root-level #wb= flow links still go through resolvePresentation and reject unavailable models.
 const snapshot={workspaces:[{id:'wb-example',available:true}]} as any;
 await assert.rejects(
  ()=>resolvePresentation({workspaceId:'wb-example',workspaceView:'flows',modelId:'model-missing'},snapshot,{record:async()=>{throw Error('unexpected');},content:async()=>{throw Error('unexpected');},flow:async()=>({state:'unavailable',provenance:{},data:{}})},new AbortController().signal),
  /TARGET_UNAVAILABLE/,
 );

 const appSrc=readFileSync(resolve('src/App.tsx'),'utf8');
 const appBody=appSrc.slice(appSrc.indexOf('export default function App()'));
 assert.match(appBody,/const lastObservedLocation=useRef\(currentLocationKey\(\)\)/);
 assert.equal((appBody.match(/window\.history\.(?:pushState|replaceState)\(/g)??[]).length,0,'App() must route history mutations through synced helpers');
 assert.equal((appBody.match(/leaveRevokedChannelRoute\(/g)??[]).length,0,'App() must route channel resets through leaveChannelRoute');
 const changedMatch=/const changed=\(\)=>\{([\s\S]*?)window\.addEventListener\('hashchange'/.exec(appBody);
 assert.ok(changedMatch);
 const dedupIdx=changedMatch[1].indexOf('consumeLocationChange(lastObservedLocation');
 const cancelIdx=changedMatch[1].indexOf('navigation.cancel()');
 assert.ok(dedupIdx>=0&&cancelIdx>dedupIdx,'changed() must deduplicate before calling navigation.cancel()');
 assert.match(appBody,/if\(isTrustedInAppFlowSelection\(next\)\)/);
});

test('SemanticFlowController breadcrumb helpers clear on root, truncate on Browser Back, preserve cached titles across Inspect close, and hydrate via a separate FlowReadSlot',async()=>{
 const initial=[{id:'a',title:'Alpha'},{id:'b',title:'Beta'}];
 assert.deepEqual(reconcileBreadcrumbTrail(initial,''),[]);
 assert.deepEqual(reconcileBreadcrumbTrail(initial,'a'),[{id:'a',title:'Alpha'}]);
 assert.equal(reconcileBreadcrumbTrail(initial,'b'),initial);

 // Caching preserves human parent titles after activeDetail clears (Inspect closed) without churn on identical entries.
 const titles0=mergeNodeTitles({},[['repo-production','Industrial Twin Modeling Framework']]);
 assert.equal(mergeNodeTitles(titles0,[['repo-production','Industrial Twin Modeling Framework']]),titles0);
 assert.deepEqual(resolveActiveBreadcrumbs([],'repo-production',id=>titles0[id]),[{id:'repo-production',title:'Industrial Twin Modeling Framework'}]);
 assert.deepEqual(resolveActiveBreadcrumbs(initial,'a',()=>undefined),[{id:'a',title:'Alpha'}]);
 assert.deepEqual(resolveActiveBreadcrumbs([{id:'repo-production',title:'repo-production'}],'repo-production',id=>titles0[id]),[{id:'repo-production',title:'Industrial Twin Modeling Framework'}]);
 assert.deepEqual(
  advanceBreadcrumbTrail([],'repo-production','child-1',id=>id==='child-1'?'Child One':titles0[id]),
  [{id:'repo-production',title:'Industrial Twin Modeling Framework'},{id:'child-1',title:'Child One'}],
 );
 assert.deepEqual(advanceBreadcrumbTrail(initial,'b','a',()=>undefined),[{id:'a',title:'Alpha'}]);

 // Separate parentTitleSlot hydrates a missing parent title without disturbing an active detailSlot.
 const detailSlot=new FlowReadSlot();
 const parentTitleSlot=new FlowReadSlot();
 const detailReq=detailSlot.begin();
 const hydrated:Array<[string,string]>=[];
 const scope={workspaceId:'wb-example',sourceId:'model-ordering',view:'model' as const,nodeId:'repo-production'};
 const makeDetailProjection=(workspaceId:string,nodeId:string,title:string):FlowProjection=>({
  ...structuredClone(semanticScaleExample.projections.business_detail),
  scope:{...semanticScaleExample.projections.business_detail.scope,workspace_id:workspaceId,source_id:'model-ordering',view:'model',operation:'detail',node_id:nodeId},
  selected_detail:{...semanticScaleExample.projections.business_detail.selected_detail!,id:nodeId,title},
 });
 await hydrateNodeTitle(
  parentTitleSlot,
  async()=>({state:'available',provenance:{},data:{projection:makeDetailProjection('wb-example','repo-production','Industrial Twin Modeling Framework')}}),
  scope,
  (id,title)=>{hydrated.push([id,title]);},
 );
 assert.deepEqual(hydrated,[['repo-production','Industrial Twin Modeling Framework']]);
 assert.equal(detailReq.signal.aborted,false,'parent hydration must not abort detailSlot');
 assert.equal(detailReq.current(),true);

 // Cancelled/stale hydration, mismatched scope, and failed reads are ignored cleanly without throwing.
 let releaseStale!:()=>void;
 const stalePromise=hydrateNodeTitle(
  parentTitleSlot,
  async()=>{await new Promise<void>(r=>{releaseStale=r;});return {state:'available',provenance:{},data:{projection:makeDetailProjection('wb-example','repo-production','Stale Title')}};},
  scope,
  (id,title)=>{hydrated.push([id,title]);},
 );
 parentTitleSlot.cancel();
 releaseStale();
 await stalePromise;
 await hydrateNodeTitle(
  parentTitleSlot,
  async()=>({state:'available',provenance:{},data:{projection:makeDetailProjection('wb-other','repo-production','Wrong Workspace')}}),
  scope,
  (id,title)=>{hydrated.push([id,title]);},
 );
 await hydrateNodeTitle(parentTitleSlot,async()=>{throw new Error('network');},scope,(id,title)=>{hydrated.push([id,title]);});
 assert.equal(hydrated.length,1);

 // jumpToRoot delegates to navigate without eagerly clearing trail before navigation commits.
 const ctrlSrc=readFileSync(resolve('src/components/flows/SemanticFlowController.tsx'),'utf8');
 const jumpMatch=/const jumpToRoot\s*=\s*\(\)\s*=>\s*\{([\s\S]*?)\};/.exec(ctrlSrc);
 assert.ok(jumpMatch);
 assert.doesNotMatch(jumpMatch[1],/setTrail\(/);
});
