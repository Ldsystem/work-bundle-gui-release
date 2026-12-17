import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {stringify} from 'yaml';
import {ObservationFacade} from '../server/facade.ts';import {createTaskPlanIntegrationFixture,specification,task} from './fixtures.ts';
import {parseObservation,projectionFor,activityTimestamp} from '../shared/observation.ts';
import {NON_SENSITIVE_VIEWS,SENSITIVE_VIEWS,isNonSensitiveView,selectionSchema,workspaceViewSchema} from '../shared/navigation.ts';
import {LIVE_SKILL_HARNESS_IDS,SKILL_HARNESS_IDS} from '../shared/contracts.ts';
import {interactionRequestSchema,liveSkillHarnessSchema} from '../shared/interaction.ts';
async function fixture(){const root=await mkdtemp(join(tmpdir(),'wb-facade-')),config=join(root,'config'),a=join(root,"A'quoted"),b=join(root,'B');const write=async(path:string,text:string)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,text)};const yaml=async(path:string,data:unknown)=>write(path,stringify(data));for(const [id,path] of [['wb-a',a],['wb-b',b]]){await yaml(join(path,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id,slug:id,mode:'single-repository'},source_repositories:[]});await write(join(path,'.work-bundle/orchestration/spec/active/spec-one.spec.md'),'---\n'+stringify(specification('spec-one'))+'---\n# Spec\n[Note](../../../knowledge/notes/note.md)\n[Protected](../../../../credentials/credentials.yaml)');await write(join(path,'.work-bundle/knowledge/notes/note.md'),'---\nid: note-one\ntitle: Note\nsensitivity: normal\ntags: []\n---\n# Note');}
 await yaml(join(config,'bootstrap.yaml'),{work_bundle_root:(process.env.WB_GUI_TEST_TOOLKIT_ROOT??resolve('../work-bundle-main')),project_registry:'$work_bundle_config_root/registry/projects.yaml'});await yaml(join(config,'registry/projects.yaml'),{projects:[],device_bindings:{'wb-a':{workspace_root:a},'wb-b':{workspace_root:b}}});return {root,config,a,b,write,yaml}}

test('closed query refuses invalid selectors before reading',async()=>{
 for(const query of ['view=dashboard&view=dashboard','view=dashboard&path=x','view=dashboard&harness=codex','view=dashboard&documentRef=abc','view=workspace&workspaceId=wb-a&operation=rules&detail=1','view=workspace&workspaceId=wb-a&operation=skills&harness=codex','view=workspace&workspaceId=wb-a&operation=skills&documentRef=abc','view=workspace&workspaceId=../x&operation=rules','view=workspace&workspaceId=wb-a&operation=invalid'])assert.throws(()=>parseObservation(new URLSearchParams(query)));
 assert.equal(parseObservation(new URLSearchParams()),undefined);
 assert.deepEqual(parseObservation(new URLSearchParams('view=workspace&workspaceId=wb-a&operation=rules&detail=false')),{view:'workspace',workspaceId:'wb-a',operation:'rules',detail:false});
 assert.deepEqual(parseObservation(new URLSearchParams('view=workspace&workspaceId=wb-a&operation=skills')),{view:'workspace',workspaceId:'wb-a',operation:'skills'});
 assert.deepEqual(parseObservation(new URLSearchParams('view=workspace&workspaceId=wb-a&operation=skills&detail=true')),{view:'workspace',workspaceId:'wb-a',operation:'skills',detail:true});
 assert.equal(activityTimestamp('2026-02-30'),-Infinity);
});
test('workspace view partition, skills projections, and live harness interaction schemas stay closed',()=>{
 assert.deepEqual(NON_SENSITIVE_VIEWS,['overview','agenda','specifications','knowledge','rules','skills','flows']);
 assert.deepEqual(SENSITIVE_VIEWS,['repository','remote']);
 assert.equal(workspaceViewSchema.options.length,9);
 assert.deepEqual(new Set(workspaceViewSchema.options),new Set([...NON_SENSITIVE_VIEWS,...SENSITIVE_VIEWS]));
 assert.equal(isNonSensitiveView('skills'),true);
 assert.equal(isNonSensitiveView('repository'),false);
 assert.equal(isNonSensitiveView('remote'),false);
 assert.equal(selectionSchema.safeParse({workspaceId:'wb-a',workspaceView:'skills',contentRef:'a'.repeat(32)}).success,true);

 assert.equal(projectionFor(undefined,'wb-a'),'detail');
 assert.equal(projectionFor('registry','wb-a'),'registry');
 assert.equal(projectionFor({view:'dashboard'},'wb-a'),'summary');
 assert.equal(projectionFor({view:'workspace',workspaceId:'wb-a',operation:'skills'},'wb-a'),'skills');
 assert.equal(projectionFor({view:'workspace',workspaceId:'wb-a',operation:'skills',detail:true},'wb-a'),'detail');
 assert.equal(projectionFor({view:'workspace',workspaceId:'wb-b',operation:'skills'},'wb-a'),'registry');

 assert.deepEqual(LIVE_SKILL_HARNESS_IDS,['antigravity','codex','claude','cursor','gemini-cli']);
 assert.deepEqual(SKILL_HARNESS_IDS,['antigravity','codex','claude','cursor','gemini-cli','general']);
 for(const harness of LIVE_SKILL_HARNESS_IDS){
  assert.equal(liveSkillHarnessSchema.parse(harness),harness);
  assert.deepEqual(interactionRequestSchema.parse({operation:'register',harness}),{operation:'register',harness});
  assert.deepEqual(interactionRequestSchema.parse({operation:'renew',harness}),{operation:'renew',harness});
 }
 assert.deepEqual(interactionRequestSchema.parse({operation:'register'}),{operation:'register'});
 assert.deepEqual(interactionRequestSchema.parse({operation:'renew'}),{operation:'renew'});
 for(const bad of ['general','unknown','']){
  assert.equal(liveSkillHarnessSchema.safeParse(bad).success,false);
  assert.equal(interactionRequestSchema.safeParse({operation:'register',harness:bad}).success,false);
  assert.equal(interactionRequestSchema.safeParse({operation:'renew',harness:bad}).success,false);
 }
 assert.equal(interactionRequestSchema.safeParse({operation:'close',harness:'codex'}).success,false);
 assert.equal(interactionRequestSchema.safeParse({operation:'register',extra:true}).success,false);
 assert.equal(interactionRequestSchema.safeParse({operation:'renew',extra:true}).success,false);
});
test('summary and selected projections defer unrelated trees; detail re-admits content',async()=>{
 const f=await fixture();try{
  await f.write(join(f.a,'.work-bundle/rules/index.yaml'),'rules:\n  - id: local-one\n    path: local.md\n');await f.write(join(f.a,'.work-bundle/rules/local.md'),'Local rule');
  await f.yaml(join(f.a,'.work-bundle/orchestration/plan/active/plan-one/phase-one/task-one.task.yaml'),task('task-one','plan-one','phase-one',1,['deferred-source.ts']));await f.write(join(f.a,'deferred-source.ts'),'export const canary = true;');
  const facade=new ObservationFacade({configRoot:f.config,ttlMs:0});
  const original=fs.openSync;const paths:string[]=[];fs.openSync=((...args:any[])=>{paths.push(String(args[0]));return (original as any)(...args)}) as typeof fs.openSync;syncBuiltinESMExports();
  let rules;try{
   rules=await facade.observe({view:'workspace',workspaceId:'wb-a',operation:'rules'});
   assert.equal(paths.filter(p=>(p.startsWith(f.a)||p.startsWith(f.b))&&(p.includes('/knowledge/')||p.includes('/orchestration/'))).length,0);
   assert.equal(paths.filter(p=>p.startsWith(f.b)&&!p.endsWith('/project.yaml')).length,0);
   assert.equal(rules.workspaces.find(w=>w.id==='wb-a')?.counts.specifications,null);
   const summary=await facade.observe({view:'dashboard'}),a=summary.workspaces.find(w=>w.id==='wb-a')!;
   assert.equal(a.counts.specifications,1);assert.equal(a.counts.notes,1);assert.deepEqual(a.artifacts,[]);assert.deepEqual(a.notes,[]);assert.equal(a.specifications[0].contentRef,undefined);
   assert.ok(!JSON.stringify(summary).includes('# Spec'));assert.ok(!JSON.stringify(summary).includes('# Note'));
   assert.equal(paths.filter(p=>p.endsWith('task-one.task.yaml')||p.endsWith('deferred-source.ts')).length,0);
   const catalog=await facade.observe({view:'workspace',workspaceId:'wb-a',operation:'specifications'});assert.equal(catalog.workspaces.find(w=>w.id==='wb-a')?.artifacts.length,1);
  }finally{fs.openSync=original;syncBuiltinESMExports();}
  const ref=rules!.workspaces.find(w=>w.id==='wb-a')!.rules.find(r=>r.id==='local-one')!.contentRef!;
  assert.equal((await facade.browserContent(ref,'wb-a')).text,'Local rule');
  await f.write(join(f.a,'.work-bundle/rules/index.yaml'),'rules: []');await assert.rejects(()=>facade.browserContent(ref,'wb-a'),/CONTENT_UNAVAILABLE/);
  const full=await facade.observe({view:'workspace',workspaceId:'wb-a',operation:'specifications',detail:true});assert.ok(full.workspaces.find(w=>w.id==='wb-a')!.artifacts[0].contentRef);assert.ok(full.workspaces.find(w=>w.id==='wb-a')!.artifacts.some(a=>a.family==='task'));
  assert.ok(full.workspaces.find(w=>w.id==='wb-a')!.artifacts.flatMap(a=>a.references).some(r=>r.label==='deferred-source.ts'&&r.contentRef));
  await f.yaml(join(f.config,'registry/projects.yaml'),{projects:[],device_bindings:{'wb-b':{workspace_root:f.b}}});
  assert.ok(!(await facade.observe({view:'workspace',workspaceId:'wb-a',operation:'rules'})).workspaces.some(w=>w.id==='wb-a'));
 }finally{await rm(f.root,{recursive:true,force:true})}
});

test('workspace overview admits the same lightweight roots as the catalog without loading their detail',async()=>{
 const f=await createTaskPlanIntegrationFixture();try{
  const plan=await f.writeTaskPlan('task-plan-visible',{status:'active',presentation:{products:[{repository_id:f.repositoryId,path:'source.ts'}]}});
  const facade=new ObservationFacade({configRoot:f.config,ttlMs:0});
  const selected=async(operation:'overview'|'specifications')=>(await facade.observe({view:'workspace',workspaceId:f.workspaceId,operation})).workspaces.find(w=>w.id===f.workspaceId)!;
  const catalog=await selected('specifications'),overview=await selected('overview');
  assert.equal(catalog.artifacts.length,1,'fixture is admitted by the existing catalog');
  assert.deepEqual(overview.artifacts,catalog.artifacts,'overview must retain the admitted lightweight root summary');
  assert.equal(overview.artifacts[0].id,plan.identity);assert.equal(overview.artifacts[0].family,'task-plan');
  assert.equal(overview.counts.specifications,0,'a lightweight plan does not become a specification');
  assert.equal(overview.artifacts[0].contentRef,undefined);assert.deepEqual(overview.artifacts[0].references,[]);
  assert.equal(overview.artifacts[0].data.products,undefined);assert.deepEqual(overview.timelines,[]);
  const dashboard=(await facade.observe({view:'dashboard'})).workspaces.find(w=>w.id===f.workspaceId)!;
  assert.equal(dashboard.counts.specifications,0);assert.deepEqual(dashboard.artifacts,[]);
  // The existing reader rejects an ambiguous canonical identity in both projections.
  await f.write(join(f.workspace,'.work-bundle/orchestration/plan/archived/task-plan-visible.task-plan.yaml'),await fs.promises.readFile(plan.path,'utf8'));
  for(const operation of ['overview','specifications'] as const){const current=await selected(operation);assert.deepEqual(current.artifacts,[]);assert.ok(current.diagnostics.some(d=>d.code==='ARTIFACT_DUPLICATE'));}
 }finally{await f.clean();}
});

test('dashboard summary derives O(summary) lifecycles and attention with zero task opens and zero execution-status calls; overview/detail scope executionStatus to selected workspace only',async()=>{
 const f=await fixture();try{
  await f.yaml(join(f.a,'.work-bundle/orchestration/plan/active/plan-one/phase-one/task-one.task.yaml'),task('task-one','plan-one','phase-one',1,['deferred-source.ts']));
  await f.write(join(f.a,'.work-bundle/orchestration/plan/root-plan-index.jsonl'),JSON.stringify({artifact_type:'root-plan',id:'plan-one',source_spec_id:'spec-one',status:'verified',date_created:'2026-10-01',last_updated:'2026-10-03'})+'\n');
  await f.write(join(f.a,'.work-bundle/orchestration/plan/task-index.jsonl'),JSON.stringify({artifact_type:'task',id:'task-one',plan_id:'plan-one',phase_id:'phase-one',status:'in_progress',order:1,date_created:'2026-10-01',last_updated:'2026-10-03'})+'\n');
  const statusCalls:Array<{workspaceId:string;state?:'active'|'archived'}>=[];
  const facade=new ObservationFacade({
   configRoot:f.config,ttlMs:0,
   executionStatus:async(ctx)=>{
    statusCalls.push({workspaceId:ctx.workspaceId,state:ctx.state});
    return {state:'available',observedAt:'2026-11-21T00:00:00Z',plans:[],diagnostics:[]};
   },
  });
  const original=fs.openSync;const paths:string[]=[];
  fs.openSync=((...args:any[])=>{paths.push(String(args[0]));return (original as any)(...args)}) as typeof fs.openSync;
  syncBuiltinESMExports();
  try{
   const dash=await facade.observe({view:'dashboard'});
   assert.deepEqual(statusCalls,[],'dashboard summary must never invoke execution-status subprocess');
   assert.equal(paths.filter(p=>p.endsWith('task-one.task.yaml')).length,0,'dashboard summary must never open task files');
   const wa=dash.workspaces.find(w=>w.id==='wb-a')!;
   assert.equal(wa.executionStatus,undefined);
   assert.equal(wa.specLifecycles?.[0].specificationId,'spec-one');
   assert.equal(wa.specLifecycles?.[0].stage,'executing');
   assert.equal(wa.specLifecycles?.[0].stageCounts.inProgress,1);
   assert.equal(wa.attention?.basis,'summary');
   assert.equal(wa.attention?.executingCount,1);
   assert.equal(wa.attention?.inFlightCount,1);
  }finally{fs.openSync=original;syncBuiltinESMExports();}

  const overview=await facade.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'});
  assert.deepEqual(statusCalls,[{workspaceId:'wb-a',state:'active'}],'overview queries executionStatus ONLY for selected workspace with active state filter');
  assert.equal(overview.workspaces.find(w=>w.id==='wb-a')?.executionStatus?.state,'available');
  assert.equal(overview.workspaces.find(w=>w.id==='wb-b')?.executionStatus,undefined);

  const detail=await facade.observe({view:'workspace',workspaceId:'wb-a',operation:'specifications',detail:true});
  assert.deepEqual(statusCalls,[{workspaceId:'wb-a',state:'active'},{workspaceId:'wb-a',state:undefined}],'detail queries executionStatus ONLY for selected workspace with full active+archived state');
  assert.ok(detail.workspaces.find(w=>w.id==='wb-a')?.specLifecycles?.[0].specificationRecordKey);
 }finally{await rm(f.root,{recursive:true,force:true});}
});

test('scoped browser cache hits and coalesces in-flight reads, ttlMs: 0 bypasses both caches, and invalidate(workspaceId) clears matching + dashboard while retaining contexts',async()=>{
 const f=await fixture();try{
  let gate:(()=>void)|undefined;
  const statusCalls:Array<{workspaceId:string;state?:'active'|'archived'}>=[];
  const facade=new ObservationFacade({
   configRoot:f.config,ttlMs:30000,
   executionStatus:async(ctx)=>{
    statusCalls.push({workspaceId:ctx.workspaceId,state:ctx.state});
    if(gate){const release=gate;gate=undefined;await new Promise<void>(r=>setTimeout(()=>{release();r();},10));}
    return {state:'available',observedAt:'2026-11-23T00:00:00Z',plans:[],diagnostics:[]};
   },
  });

  // In-flight coalescing on concurrent identical browser queries
  let released=false;gate=()=>{released=true;};
  const [ovA1,ovA2]=await Promise.all([
   facade.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'}),
   facade.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'}),
  ]);
  assert.equal(released,true);
  assert.equal(ovA1,ovA2,'concurrent identical scoped queries share in-flight read');
  assert.deepEqual(statusCalls,[{workspaceId:'wb-a',state:'active'}]);

  // Scoped cache hit on subsequent sequential call + contexts lookups work
  const ovA3=await facade.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'});
  assert.equal(ovA3,ovA1);
  assert.equal(statusCalls.length,1);
  assert.equal(facade.reader.workspaceRoot('wb-a',ovA1),f.a);
  assert.ok(facade.reader.catalogFor(ovA1));

  // Populate wb-b overview and dashboard entries in scopedCache
  const ovB1=await facade.observe({view:'workspace',workspaceId:'wb-b',operation:'overview'});
  const dash1=await facade.observe({view:'dashboard'});
  assert.equal(statusCalls.length,2);
  assert.equal(await facade.observe({view:'dashboard'}),dash1,'dashboard query hits scopedCache');

  // invalidate('wb-a') clears wb-a + dashboard, keeps wb-b cached, and preserves WeakMap contexts lookups on prior snapshots
  facade.reader.invalidate('wb-a');
  assert.equal(facade.reader.workspaceRoot('wb-a',ovA1),f.a,'invalidate retains workspaceRoot lookup on existing snapshot');
  assert.ok(facade.reader.catalogFor(ovA1),'invalidate retains catalogFor lookup on existing snapshot');
  assert.equal(facade.reader.workspaceRoot('wb-b',ovB1),f.b);

  const ovB2=await facade.observe({view:'workspace',workspaceId:'wb-b',operation:'overview'});
  assert.equal(ovB2,ovB1,'unrelated workspace remains cached after invalidate("wb-a")');
  assert.equal(statusCalls.length,2);

  const ovA4=await facade.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'});
  assert.notEqual(ovA4,ovA1,'invalidated workspace re-reads fresh snapshot');
  assert.equal(statusCalls.length,3);

  const dash2=await facade.observe({view:'dashboard'});
  assert.notEqual(dash2,dash1,'dashboard entry is invalidated when any workspace invalidates');

  // invalidate() with no args clears all scoped entries including unrelated workspaces
  facade.reader.invalidate();
  const ovB3=await facade.observe({view:'workspace',workspaceId:'wb-b',operation:'overview'});
  assert.notEqual(ovB3,ovB2,'unscoped invalidate clears unrelated workspaces too');
  assert.equal(statusCalls.length,4);

  // In-flight invalidation prevents stale pre-invalidation read from entering scopedCache
  let resolveStale!:()=>void;
  gate=undefined;
  const inflightFacade=new ObservationFacade({
   configRoot:f.config,ttlMs:30000,
   executionStatus:async()=>{
    if(!resolveStale){
     await new Promise<void>(r=>{resolveStale=r;});
    }
    return {state:'available',observedAt:'2026-11-23T00:00:00Z',plans:[],diagnostics:[]};
   },
  });
  const stalePromise=inflightFacade.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'});
  await new Promise(r=>setTimeout(r,20));
  inflightFacade.reader.invalidate('wb-a');
  resolveStale();
  const staleSnap=await stalePromise;
  const freshSnap=await inflightFacade.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'});
  assert.notEqual(freshSnap,staleSnap,'in-flight read invalidated mid-flight is not cached');

  // ttlMs: 0 bypasses both unscoped and scoped caches
  const uncachedCalls:string[]=[];
  const uncached=new ObservationFacade({
   configRoot:f.config,ttlMs:0,
   executionStatus:async(ctx)=>{uncachedCalls.push(ctx.workspaceId);return {state:'available',observedAt:'2026-11-23T00:00:00Z',plans:[],diagnostics:[]};},
  });
  const [u1,u2]=await Promise.all([
   uncached.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'}),
   uncached.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'}),
  ]);
  assert.notEqual(u1,u2,'ttlMs: 0 bypasses scoped coalescing/cache');
  const u3=await uncached.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'});
  assert.notEqual(u3,u2,'ttlMs: 0 bypasses scoped cache on sequential reads');
  assert.equal(uncachedCalls.length,3);
  const raw1=await uncached.reader.snapshot();
  const raw2=await uncached.reader.snapshot();
  assert.notEqual(raw1,raw2,'ttlMs: 0 bypasses unscoped cache');
 }finally{await rm(f.root,{recursive:true,force:true});}
});

test('bounded parallel candidate reads preserve exact workspace order, portable matching, and deterministic revision',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-parallel-order-')),config=join(root,'config');
 try{
  const write=async(path:string,text:string)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,text);};
  const yaml=async(path:string,data:unknown)=>write(path,stringify(data));
  const ids=['ws-1','ws-2','ws-3','ws-4','ws-5','ws-6','ws-7','ws-8'];
  const bindings:Record<string,{workspace_root:string}>={};
  for(const id of ids){
   const dir=join(root,id);
   bindings[id]={workspace_root:dir};
   await yaml(join(dir,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id,slug:'slug-'+id,mode:'single-repository'},source_repositories:[]});
  }
  await yaml(join(config,'bootstrap.yaml'),{work_bundle_root:(process.env.WB_GUI_TEST_TOOLKIT_ROOT??resolve('../work-bundle-main')),project_registry:'$work_bundle_config_root/registry/projects.yaml'});
  await yaml(join(config,'registry/projects.yaml'),{
   device_bindings:bindings,
   projects:[{slug:'slug-ws-1'},{slug:'unbound-tail',name:'Unbound tail'}],
  });
  const facade=new ObservationFacade({configRoot:config,ttlMs:0});
  const first=await facade.observe({view:'dashboard'});
  const second=await facade.observe({view:'dashboard'});
  assert.deepEqual(first.workspaces.map(w=>w.id),[...ids,'unbound-tail']);
  assert.equal(first.revision,second.revision);
  for(const id of ids)assert.equal(facade.reader.workspaceRoot(id,first),join(root,id));
 }finally{await rm(root,{recursive:true,force:true});}
});
