import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,mkdir,writeFile,rm,readFile,realpath} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {parse,stringify} from 'yaml';
import {SemanticFlowReader,computeFlowFreshness,flowReferences,parseBasisRevisions,type FlowCoreRead} from '../server/semantic-flows.ts';
const exec=promisify(execFile);
import {contractValidator,loadCatalog,readOrchestration,type Catalog} from '../server/orchestration.ts';
import {ObservationFacade} from '../server/facade.ts';
import {ContentStore} from '../server/safe-read.ts';
import {flowQuerySchema,flowLimits,type FlowProjection,type FlowQuery} from '../shared/semantic-flows.ts';
import {outline,outlineStage,resolveTestToolkitRoot,specification,task} from './fixtures.ts';
import {semanticExample} from './fixtures/semantic-flows.ts';
import {semanticScaleExample} from './fixtures/semantic-flows-v2.ts';
const projections=Object.fromEntries(Object.entries(semanticScaleExample.projections).map(([key,p])=>[key,{...p,limits:flowLimits({})}])) as Record<string,FlowProjection>;
import {createApp} from '../server/index.ts';

const workspaceId='wb-example';
const query:FlowQuery={workspaceId,sourceKind:'semantic-model',sourceId:'model-ordering',view:'model',operation:'children',nodeId:'entity-intake'};
test('accepted frozen projections validate without duplicating the canonical schema',async()=>{
 const toolkit=await resolveTestToolkitRoot(),validate=await contractValidator(toolkit,'references/assets/orchestration/contract/semantic-projection-v2.schema.json');
 for(const p of Object.values(projections))assert.equal(validate(p),true);
 assert.equal(validate({...projections.model_children,accepted:true}),false);
});
test('compiled contracts reuse unchanged bytes but changed or missing dependencies never use stale validation',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-flow-schema-')),directory=join(root,'references/assets/orchestration/contract');
 try{
  await mkdir(directory,{recursive:true});await writeFile(join(directory,'root.schema.json'),JSON.stringify({$ref:'value.schema.json'}));
  const dependency=join(directory,'value.schema.json');await writeFile(dependency,JSON.stringify({const:'first'}));
  const first=await contractValidator(root,'references/assets/orchestration/contract/root.schema.json');assert.equal(first('first'),true);
  assert.equal(await contractValidator(root,'references/assets/orchestration/contract/root.schema.json'),first);
  await writeFile(dependency,JSON.stringify({const:'second'}));const changed=await contractValidator(root,'references/assets/orchestration/contract/root.schema.json');assert.equal(changed('first'),false);assert.equal(changed('second'),true);
  await rm(dependency);await assert.rejects(()=>contractValidator(root,'references/assets/orchestration/contract/root.schema.json'));
 }finally{await rm(root,{recursive:true,force:true})}
});
test('query and transport binding reject wrong owners, views, endpoints and selected detail',async()=>{
 const toolkit=await resolveTestToolkitRoot(),context={toolkit,workspaceRoot:'/synthetic',workspaceId,configRoot:'/synthetic-config'};
 for(const q of [{...query,operation:'roots'}, {...query,view:'business'}, {...query,extra:'value'}, {...query,sourceId:'spec-ordering'}])assert.equal(flowQuerySchema.safeParse(q).success,false);
 const original=structuredClone(projections.model_children) as FlowProjection;
 for(const mutate of [(p:FlowProjection)=>p.scope.workspace_id='foreign',(p:FlowProjection)=>p.scope.source_id='model-other',(p:FlowProjection)=>p.scope.node_id='entity-dispatch',(p:FlowProjection)=>p.relations[0].target_id='missing',(p:FlowProjection)=>p.nodes.push({...p.nodes[0]})]){
  const payload=structuredClone(original);mutate(payload);const reader=new SemanticFlowReader(async()=>payload);await assert.rejects(()=>reader.read(context,query),/FLOW_UNAVAILABLE/);
 }
 const reader=new SemanticFlowReader(async()=>original);assert.equal((await reader.read(context,query)).projection?.nodes.length,3);
});
test('roots never acquire node detail and an absent model is unavailable, not verified zero',async()=>{
 const toolkit=await resolveTestToolkitRoot(),context={toolkit,workspaceRoot:'/synthetic',workspaceId,configRoot:'/synthetic-config'};
 let calls=0;const reader=new SemanticFlowReader(async()=>{calls++;throw Error('must not read undeclared model')});
 const result=await reader.read(context,{workspaceId,sourceKind:'semantic-model',view:'model',operation:'roots'});
 assert.equal(result.projection?.basis.availability,'unavailable');assert.equal(result.projection?.coverage.children,'unavailable');assert.equal(calls,0);
 const detail=structuredClone(projections.business_detail) as FlowProjection,refs=flowReferences(detail);
 assert.ok(refs.some(r=>r.role==='output'));assert.equal(detail.coverage.tasks,'unloaded');
 assert.equal(detail.coverage.observations,'unloaded');assert.equal(detail.observations,undefined);
});

async function fixture(read:FlowCoreRead){
 const root=await mkdtemp(join(tmpdir(),'wb-gui-flow-')),workspace=join(root,'workspace'),config=join(root,'config'),toolkit=await resolveTestToolkitRoot();
 const yaml=async(path:string,value:unknown)=>{await mkdir(dirname(path),{recursive:true});await writeFile(path,stringify(value))};
 await yaml(join(workspace,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id:workspaceId,slug:'Example',mode:'multi-repository'},source_repositories:[]});
 await yaml(join(config,'bootstrap.yaml'),{work_bundle_root:toolkit,project_registry:'$work_bundle_config_root/registry/projects.yaml'});
 const registry={projects:[],device_bindings:{[workspaceId]:{workspace_root:workspace}}};await yaml(join(config,'registry/projects.yaml'),registry);
 const facade=new ObservationFacade({configRoot:config,allowedWorkspaceIds:[workspaceId],deviceBoundOnly:true,semantic:{read}});
 return {root,workspace,config,toolkit,facade,yaml,registry};
}
async function sourceFollowFixture(){
 const projection=structuredClone(projections.model_children) as FlowProjection;
 projection.scope={...projection.scope,operation:'detail',node_id:'entity-validator'};
 projection.selected_detail={...projection.nodes[0],context:{evidence:[{role:'supporting',reference:{type:'source_code',path:'src/entry.ts',relation:'observes'}}]}};
 const f=await fixture(async()=>structuredClone(projection)),loaded=await loadCatalog(f.toolkit),policy=loaded.catalog.families.find(f=>f.name==='task')!;
 await mkdir(join(f.workspace,'src'),{recursive:true});await writeFile(join(f.workspace,'src/entry.ts'),'export const admitted = true;\n');
 for(const id of ['task-first','task-second']){
  const values:Record<string,string>={id,state:'active',plan:'plan-one',phase:'phase-one'};
  const path=policy.locator.template.replace(/\{([a-z_]+)\}/g,(_,name)=>values[name]);
  await f.yaml(join(f.workspace,path),task(id,'plan-one','phase-one',1,['src/entry.ts']));
 }
 const reference=flowReferences(projection).find(r=>r.reference?.path==='src/entry.ts')!;
 const follow:FlowQuery={...query,operation:'reference',nodeId:'entity-validator',referenceId:reference.id};
 return {...f,follow};
}
test('semantic source follow admits repeated declarations of one target and freshly refuses its removal',async()=>{
 const f=await sourceFollowFixture();try{
  const snapshot=await f.facade.snapshot(workspaceId),workspace=snapshot.workspaces.find(w=>w.id===workspaceId)!;
  const declarations=workspace.artifacts.flatMap(a=>a.references.filter(r=>r.kind==='project-file'&&r.label==='src/entry.ts'&&r.contentRef));
  assert.equal(declarations.length,2);assert.equal(new Set(declarations.map(r=>r.contentRef)).size,1);
  const followed=await f.facade.getFlow(f.follow);assert.equal(followed.data.reference?.reason,undefined);assert.equal(followed.data.reference?.contentRef,declarations[0].contentRef);
  const content=await f.facade.getContent(workspaceId,followed.data.reference!.contentRef!);assert.equal(content.data.text,'export const admitted = true;\n');
  await rm(join(f.workspace,'src/entry.ts'));const removed=await f.facade.getFlow(f.follow);assert.ok(removed.data.reference?.reason);assert.equal(removed.data.reference?.contentRef,undefined);
 }finally{await rm(f.root,{recursive:true,force:true})}
});
test('semantic source follow preserves ambiguity between distinct admitted targets with the same evidence path',async()=>{
 const f=await sourceFollowFixture();try{
  const snapshot=await f.facade.snapshot(workspaceId),workspace=snapshot.workspaces.find(w=>w.id===workspaceId)!;
  await writeFile(join(f.workspace,'src/other.ts'),'export const other = true;\n');
  const distinct=f.facade.reader.storeFor(snapshot).register(f.workspace,'src/other.ts','project-file','src/entry.ts')!;assert.ok(distinct);
  // A second independently admitted handle under the same logical evidence path is genuinely ambiguous.
  workspace.artifacts[0].references.push({kind:'project-file',label:'src/entry.ts',contentRef:distinct,sourceScope:'workspace'});
  f.facade.snapshot=async()=>snapshot;
  const followed=await f.facade.getFlow(f.follow);assert.match(followed.data.reference?.reason??'',/ambiguous/);assert.equal(followed.data.reference?.contentRef,undefined);
 }finally{await rm(f.root,{recursive:true,force:true})}
});
test('flow facade uses fresh metadata admission without a workspace graph or eager files',async()=>{
 const calls:FlowQuery[]=[];const f=await fixture(async(_context,q)=>{calls.push(q);return q.operation==='list'?[{id:'model-ordering',title:'Ordering'}]:structuredClone(projections.model_children)});
 try{
  f.facade.snapshot=async()=>assert.fail('ordinary graph/content hydration is forbidden for a scoped flow read');
  const models=await f.facade.getFlow({workspaceId,sourceKind:'semantic-model',view:'model',operation:'list'});assert.equal(models.data.models?.length,1);
  const graph=await f.facade.getFlow(query);assert.equal(graph.data.projection?.nodes.length,3);assert.equal(calls.length,2);
  await assert.rejects(()=>f.facade.getFlow({...query,workspaceId:'wb-foreign'}),/WORKSPACE_UNAVAILABLE/);assert.equal(calls.length,2);
  await assert.rejects(()=>f.facade.getFlow({...query,operation:'reference',referenceId:'0'.repeat(32)}),/FLOW_UNAVAILABLE|FLOW_REFERENCE_UNAVAILABLE/);
 }finally{await rm(f.root,{recursive:true,force:true})}
});
test('a binding removed during the native read cannot publish a formerly admitted graph',async()=>{
 let erase=async()=>{};const f=await fixture(async()=>{await erase();return structuredClone(projections.model_children)});
 try{erase=()=>f.yaml(join(f.config,'registry/projects.yaml'),{projects:[],device_bindings:{}});await assert.rejects(()=>f.facade.getFlow(query),/WORKSPACE_UNAVAILABLE/);}finally{await rm(f.root,{recursive:true,force:true})}
});
test('workspace MCP destinations need no specification and exact node targets are admitted',async()=>{
 const f=await fixture(async(_context,q)=>{
  if(q.nodeId!=='entity-validator')throw Error('unknown node');
  const p=structuredClone(projections.model_children) as FlowProjection;
  p.scope={workspace_id:workspaceId,source_kind:'semantic-model',source_id:'model-ordering',view:'model',operation:'detail',node_id:q.nodeId};p.selected_detail={...p.nodes[0]};return p;
 });
 try{
  f.facade.snapshot=async()=>assert.fail('workspace flow presentation cannot need a spec graph');
  const overview=await f.facade.presentDestination(workspaceId,'overview');assert.equal(overview.data.selection.workspaceView,'overview');
  const bare=await f.facade.presentDestination(workspaceId,'flows');assert.equal(bare.data.selection.workspaceView,'flows');
  const node=await f.facade.presentDestination(workspaceId,'flows',{modelId:'model-ordering',nodeId:'entity-validator'});assert.equal(node.data.selection.nodeId,'entity-validator');
  await assert.rejects(()=>f.facade.presentDestination(workspaceId,'flows',{modelId:'model-ordering',nodeId:'missing'}),/FLOW_UNAVAILABLE|TARGET_UNAVAILABLE/);
  await assert.rejects(()=>f.facade.presentDestination(workspaceId,'overview',{modelId:'model-ordering'}),/TARGET_UNAVAILABLE/);
 }finally{await rm(f.root,{recursive:true,force:true})}
});
test('mixed-format readers preserve old bytes, emit zero false ARTIFACT_UNSUPPORTED across legacy and v17 variants, and reject duplicate family identity',async()=>{
 const toolkit=await resolveTestToolkitRoot(),root=await mkdtemp(join(tmpdir(),'wb-flow-format-'));
 try{
  const loaded=await loadCatalog(toolkit);
  const oldPath=join(root,'.work-bundle/orchestration/spec/archived/spec-legacy.spec.md');await mkdir(dirname(oldPath),{recursive:true});const bytes='---\n'+stringify(specification('spec-legacy'))+'---\n# Historical body\n';await writeFile(oldPath,bytes);
  const v3SpecPath=join(root,'.work-bundle/orchestration/spec/active/spec-ordering.spec.yaml');await mkdir(dirname(v3SpecPath),{recursive:true});await writeFile(v3SpecPath,stringify(semanticExample.specification));
  const v4SpecPath=join(root,'.work-bundle/orchestration/spec/active/spec-v4.spec.yaml');const v4Spec={...semanticExample.specification,schema_version:3,id:'spec-v4',semantic_model_disposition:{disposition:'not-needed',rationale:'Coexistence fixture.'}};await writeFile(v4SpecPath,stringify(v4Spec));
  const oldOutlinePath=join(root,'.work-bundle/orchestration/outline/archived/outline-legacy.outline.md');await mkdir(dirname(oldOutlinePath),{recursive:true});const oldOutlineBytes='---\n'+stringify(outline('outline-legacy',2,[outlineStage('stage-legacy','spec-legacy',{execution_path:'lightweight'})]))+'---\n# Historical outline\n';await writeFile(oldOutlinePath,oldOutlineBytes);
  const v3OutlinePath=join(root,'.work-bundle/orchestration/outline/active/outline-v3.outline.yaml');await mkdir(dirname(v3OutlinePath),{recursive:true});const v3Outline=outline('outline-v3',3,[outlineStage('stage-v3','spec-ordering',{execution_path:'full',produces_contract_ids:['CTR-FLOW-1']})],{business_flow_outline:[{id:'FLOW-1',kind:'primary',steps:['Admit v3 outline'],stage_ids:['stage-v3']}],modules:[{id:'MOD-1',responsibility:'Own flow view',owns:['Flow view'],excludes:['Schema edits']}],contracts:[{id:'CTR-FLOW-1',kind:'schema',owner_stage_id:'stage-v3',statement:'Contract statement.'}],allocated_rules:['wb-truth-basis-evidence'],allocated_skills:['dev-test-driven-development'],notes:'Coexistence test note.'});await writeFile(v3OutlinePath,stringify(v3Outline));
  const v4OutlinePath=join(root,'.work-bundle/orchestration/outline/active/outline-v4.outline.yaml');const v4Outline=outline('outline-v4',4,[outlineStage('stage-v4',null,{execution_path:'lightweight',task_plan_id:'task-plan-direct'})]);await writeFile(v4OutlinePath,stringify(v4Outline));
  const read=()=>readOrchestration(root,toolkit,loaded,new ContentStore(),[],workspaceId,{catalogOnly:true});
  const clean=await read();
  assert.deepEqual(clean.artifacts.filter(a=>a.family==='specification').map(a=>a.id).sort(),['spec-legacy','spec-ordering','spec-v4']);
  assert.deepEqual(clean.artifacts.filter(a=>a.family==='outline-specification').map(a=>a.id).sort(),['outline-legacy','outline-v3','outline-v4']);
  assert.equal(clean.diagnostics.filter(d=>d.code==='ARTIFACT_UNSUPPORTED').length,0,'mixed legacy + v17 variants must emit zero false ARTIFACT_UNSUPPORTED diagnostics');
  await writeFile(join(dirname(oldPath),'spec-ancient.spec.md'),'---\n'+stringify({...specification('spec-ancient'),schema_version:0})+'---\nUnsupported\n');
  const first=await read();assert.deepEqual(first.artifacts.filter(a=>a.family==='specification').map(a=>a.id).sort(),['spec-legacy','spec-ordering','spec-v4']);
  assert.deepEqual(first.artifacts.filter(a=>a.family==='outline-specification').map(a=>a.id).sort(),['outline-legacy','outline-v3','outline-v4']);
  assert.equal(first.diagnostics.filter(d=>d.code==='ARTIFACT_UNSUPPORTED').length,1,'unsupported artifact emits exactly one ARTIFACT_UNSUPPORTED diagnostic');
  const duplicate={...semanticExample.specification,id:'spec-legacy'};await writeFile(join(dirname(v3SpecPath),'spec-legacy.spec.yaml'),stringify(duplicate));
  const duplicateOutline={...v3Outline,id:'outline-legacy'};await writeFile(join(dirname(v3OutlinePath),'outline-legacy.outline.yaml'),stringify(duplicateOutline));
  const second=await read();assert.ok(!second.artifacts.some(a=>a.id==='spec-legacy'));assert.ok(!second.artifacts.some(a=>a.id==='outline-legacy'));assert.ok(second.diagnostics.some(d=>d.code==='ARTIFACT_DUPLICATE'&&d.source?.includes('spec-legacy')));assert.ok(second.diagnostics.some(d=>d.code==='ARTIFACT_DUPLICATE'&&d.source?.includes('outline-legacy')));assert.equal(await readFile(oldPath,'utf8'),bytes);assert.equal(await readFile(oldOutlinePath,'utf8'),oldOutlineBytes);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('flow HTTP route authenticates before reads and rejects duplicate or foreign selectors',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-flow-http-')),app=createApp({statePath:join(root,'gui.sqlite'),configRoot:join(root,'absent-config'),presentationStateRoot:join(root,'private')});
 try{
  await new Promise<void>(resolve=>app.server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+(app.server.address() as {port:number}).port;
  let calls=0;app.facade.getFlow=async(q,signal)=>{calls++;assert.ok(signal instanceof AbortSignal);assert.equal(q.nodeId,'entity-intake');return {state:'available',provenance:{workspaceId},data:{}}};
  const params=new URLSearchParams(Object.entries(query).map(([key,value])=>[key,String(value)])).toString();
  assert.equal((await fetch(origin+'/api/flow?'+params)).status,401);assert.equal(calls,0);
  app.auth.create('synthetic','synthetic-flow-password');const headers={Cookie:'wb_session='+app.auth.login('synthetic','synthetic-flow-password')};
  for(const suffix of ['&workspaceRoot=/tmp','&workspaceId=wb-other','&limit=257','&operation=roots'])assert.equal((await fetch(origin+'/api/flow?'+params+suffix,{headers})).status,400);
  assert.equal(calls,0);assert.equal((await fetch(origin+'/api/flow?'+params,{headers})).status,200);assert.equal(calls,1);
 }finally{await app.close();await rm(root,{recursive:true,force:true})}
});

test('v2 transport validates total boundaries, relation and UTF-8 budgets and exact lookup identities',async()=>{
 const toolkit=await resolveTestToolkitRoot(),context={toolkit,workspaceRoot:'/synthetic',workspaceId,configRoot:'/synthetic-config'};
 const original=structuredClone(projections.model_children);
 for(const [payload,q] of [
  [{...original,limits:{...original.limits,max_nodes:2}},{...query,maxNodes:2}],
  [{...original,limits:{...original.limits,max_bytes:1024}}, {...query,maxBytes:1024}],
  [{...original,generation:''},query],
  [{...original,relations:[original.relations[0],original.relations[0]]},query],
 ] as [FlowProjection,FlowQuery][])await assert.rejects(()=>new SemanticFlowReader(async()=>payload).read(context,q),/FLOW_UNAVAILABLE/);
 const nodeView=structuredClone(projections.node_view);nodeView.scope.view='implementation';nodeView.node_view!.view='implementation';
 const request:FlowQuery={workspaceId,sourceKind:'specification',sourceId:'spec-ordering',operation:'node-view',nodeId:nodeView.scope.node_id};
 assert.ok(flowQuerySchema.safeParse(request).success);assert.ok(!flowQuerySchema.safeParse({...request,view:'business'}).success);
 const reader=new SemanticFlowReader(async()=>nodeView);assert.equal((await reader.read(context,request)).projection?.node_view?.view,'implementation');
 nodeView.node_view!.node_id='foreign';await assert.rejects(()=>reader.read(context,request),/FLOW_UNAVAILABLE/);
});
test('native diagnostic envelopes remain unavailable through the facade without eager admission',async()=>{
 const p=structuredClone(projections.cursor_refusal);p.diagnostic={code:'semantic.work-limit',message:'Selected scope exceeds work budget',retryable:false};
 const f=await fixture(async()=>p);try{
  f.facade.snapshot=async()=>assert.fail('refusal must not hydrate workspace artifacts');
  const response=await f.facade.getFlow(query);assert.equal(response.state,'unavailable');assert.equal(response.reason,'semantic.work-limit');assert.deepEqual(response.data.references,[]);
 }finally{await rm(f.root,{recursive:true,force:true})}
});
test('later-page task handles resolve exactly and recheck current viewer admission without a root task map',async()=>{
 const calls:string[]=[];const p=structuredClone(projections.resolved_link),node=p.scope.node_id!;
 p.resolved_link!.reference.artifact.bindings={plan:'plan-one',phase:'phase-one'};
 const f=await fixture(async(_context,q)=>{calls.push(q.operation);assert.equal(q.operation,'resolve-link');return p});
 try{
  const loaded=await loadCatalog(f.toolkit),policy=loaded.catalog.families.find(f=>f.name==='task')!;
  const values:Record<string,string>={id:'task-retry',state:'active',plan:'plan-one',phase:'phase-one'};
  const path=policy.locator.template.replace(/\{([a-z_]+)\}/g,(_,name)=>values[name]);await f.yaml(join(f.workspace,path),task('task-retry','plan-one','phase-one',1));
  const q:FlowQuery={workspaceId,sourceKind:'specification',sourceId:'spec-ordering',view:'business',operation:'resolve-link',nodeId:node,linkMode:'direct',linkId:p.resolved_link!.link_id};
  const result=await f.facade.getFlow(q);assert.ok(result.data.reference?.recordKey);assert.equal(result.data.reference?.reason,undefined);
  await rm(join(f.workspace,path));const gone=await f.facade.getFlow(q);assert.ok(gone.data.reference?.reason);assert.equal(gone.data.reference?.recordKey,undefined);assert.deepEqual(calls,['resolve-link','resolve-link']);
 }finally{await rm(f.root,{recursive:true,force:true})}
});

test('parseBasisRevisions and computeFlowFreshness compare structured and legacy basis revisions without false negatives',()=>{
 const revOrders='0123456789abcdef0123456789abcdef01234567';
 const revFulfill='fedcba9876543210';
 assert.deepEqual(
  parseBasisRevisions({
   kind:'authored',availability:'available',summary:'Mixed structured and legacy basis',
   repository_ids:['orders','fulfillment','gui'],
   repository_revisions:{orders:revOrders.toUpperCase(),invalid:'not-hex'},
   revision:'fulfillment @ FEDCBA9876543210, gui@abc1234',
  }),
  {orders:revOrders,fulfillment:revFulfill,gui:'abc1234'},
 );
 assert.deepEqual(
  parseBasisRevisions({
   kind:'authored',availability:'partial',summary:'Single bare revision',
   repository_ids:['orders'],revision:'ABCDEF12',
  }),
  {orders:'abcdef12'},
 );
 assert.deepEqual(
  parseBasisRevisions({
   kind:'authored',availability:'partial',summary:'Semicolon space-separated basis with prose 1234567',
   repository_ids:['work-bundle-main','work-bundle-gui'],
   revision:'work-bundle-main 01f84df7c20469019caaf8b1119af55a3eb86e1a; work-bundle-gui fa02a1aade72538efb5110afa4ebb97ee2b1f3c3; ignore 1234567',
  }),
  {'work-bundle-main':'01f84df7c20469019caaf8b1119af55a3eb86e1a','work-bundle-gui':'fa02a1aade72538efb5110afa4ebb97ee2b1f3c3'},
 );

 const current=computeFlowFreshness(
  {kind:'authored',availability:'available',summary:'Synced',repository_ids:['orders','fulfillment'],repository_revisions:{orders:'0123456',fulfillment:revFulfill}},
  new Map([['orders',revOrders],['fulfillment',revFulfill+'0000']]),
 );
 assert.equal(current.state,'current');assert.equal(current.behindCount,0);
 assert.deepEqual(current.repositories.map(r=>r.state),['current','current']);

 const behind=computeFlowFreshness(
  {kind:'authored',availability:'available',summary:'Behind',repository_ids:['orders','fulfillment'],repository_revisions:{orders:'0123456',fulfillment:revFulfill}},
  new Map([['orders','9999999'.repeat(5)+'99999'],['fulfillment',undefined]]),
 );
 assert.equal(behind.state,'behind');assert.equal(behind.behindCount,1);
 assert.equal(behind.repositories[0].state,'behind');assert.equal(behind.repositories[1].state,'unavailable');

 const unavail=computeFlowFreshness(
  {kind:'authored',availability:'partial',summary:'Missing',repository_ids:['orders'],revision:'non-hex'},
  new Map([['orders',revOrders]]),
 );
 assert.equal(unavail.state,'unavailable');assert.equal(unavail.behindCount,0);
 assert.equal(unavail.repositories[0].reason,'No basis revision recorded');
});

test('ObservationFacade.getFlow attaches member HEAD freshness without snapshot hydration',async()=>{
 const rawRoot=await mkdtemp(join(tmpdir(),'wb-flow-fresh-')),root=await realpath(rawRoot);
 const workspace=join(root,'workspace'),config=join(root,'config'),repoDir=join(workspace,'orders'),toolkit=await resolveTestToolkitRoot();
 const yaml=async(path:string,value:unknown)=>{await mkdir(dirname(path),{recursive:true});await writeFile(path,stringify(value))};
 try{
  await mkdir(repoDir,{recursive:true});
  const git=(...args:string[])=>exec('git',['-C',repoDir,...args],{encoding:'utf8'}).then(r=>r.stdout.trim());
  await git('init','-q');await git('config','user.email','flow@example.invalid');await git('config','user.name','Flow Test');
  await writeFile(join(repoDir,'a.txt'),'one\n');await git('add','a.txt');await git('commit','-qm','first');
  const firstHead=await git('rev-parse','HEAD');
  await yaml(join(workspace,'.work-bundle/project.yaml'),{
   metadata_version:4,workspace:{id:workspaceId,slug:'Example',mode:'multi-repository'},
   source_repositories:[{id:'orders',workspace_binding:{type:'member',name:'orders'}}],
  });
  await yaml(join(config,'bootstrap.yaml'),{work_bundle_root:toolkit,project_registry:'$work_bundle_config_root/registry/projects.yaml'});
  await yaml(join(config,'registry/projects.yaml'),{projects:[],device_bindings:{[workspaceId]:{workspace_root:workspace,repositories:{orders:{project_root:repoDir,git_common_dir:join(repoDir,'.git')}}}}});
  const proj=structuredClone(projections.model_children) as FlowProjection;
  proj.basis={...proj.basis,repository_ids:['orders','remote-missing'],repository_revisions:{orders:firstHead.slice(0,12),'remote-missing':'deadbeef'}};
  const facade=new ObservationFacade({configRoot:config,allowedWorkspaceIds:[workspaceId],deviceBoundOnly:true,semantic:{read:async()=>structuredClone(proj)}});
  facade.snapshot=async()=>assert.fail('getFlow freshness check cannot hydrate full workspace snapshot');

  const firstRes=await facade.getFlow(query);
  assert.equal(firstRes.data.freshness?.state,'unavailable'); // remote-missing lacks local HEAD while orders is current
  assert.equal(firstRes.data.freshness?.repositories.find(r=>r.repositoryId==='orders')?.state,'current');

  // Remove remote-missing to confirm clean current state, then advance HEAD for behind state
  proj.basis={...proj.basis,repository_ids:['orders'],repository_revisions:{orders:firstHead.slice(0,12)}};
  const currentRes=await facade.getFlow(query);
  assert.equal(currentRes.data.freshness?.state,'current');assert.equal(currentRes.data.freshness?.behindCount,0);

  await writeFile(join(repoDir,'a.txt'),'two\n');await git('add','a.txt');await git('commit','-qm','second');
  const behindRes=await facade.getFlow(query);
  assert.equal(behindRes.data.freshness?.state,'behind');assert.equal(behindRes.data.freshness?.behindCount,1);
 }finally{await rm(root,{recursive:true,force:true})}
});
