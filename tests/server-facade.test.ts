import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtemp,mkdir,writeFile,rm,readFile,rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { stringify } from 'yaml';
import { DatabaseSync } from 'node:sqlite';
import { ObservationFacade } from '../server/facade.ts';
import { ContentStore } from '../server/safe-read.ts';
import { readCredentials } from '../server/credentials.ts';
import { taskElapsedEstimate,buildRelationships } from '../server/orchestration.ts';
import { readRules } from '../server/indexes.ts';
import { artifact,familyCatalog,specification,task } from './fixtures.ts';
import { encodeSelection, decodeSelection, encodeSelectionQuery, decodeSelectionQuery, decodeSelectionFromLocation, PRESENTATION_SECTIONS } from '../shared/navigation.ts';
import { isFlowAdvisedOptionObject, FLOW_OPTION_TENDENCIES, type FlowAdvisedOption } from '../shared/semantic-flows.ts';
import { contentLinks } from '../server/references.ts';
import { presentationInputSchema,presentationDataSchema } from '../shared/presentation.ts';
import type { Snapshot,Workspace } from '../shared/contracts.ts';
async function fixture(){const root=await mkdtemp(join(tmpdir(),'wb-facade-')),config=join(root,'config'),a=join(root,"A'quoted"),b=join(root,'B');const write=async(path:string,text:string)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,text)};const yaml=async(path:string,data:unknown)=>write(path,stringify(data));for(const [id,path] of [['wb-a',a],['wb-b',b]]){await yaml(join(path,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id,slug:id,mode:'single-repository'},source_repositories:[]});await write(join(path,'.work-bundle/orchestration/spec/active/spec-one.spec.md'),'---\n'+stringify(specification('spec-one'))+'---\n# Spec\n[Note](../../../knowledge/notes/note.md)\n[Protected](../../../../credentials/credentials.yaml)');await write(join(path,'.work-bundle/knowledge/notes/note.md'),'---\nid: note-one\ntitle: Note\nsensitivity: normal\ntags: []\n---\n# Note');}
 await yaml(join(config,'bootstrap.yaml'),{work_bundle_root:(process.env.WB_GUI_TEST_TOOLKIT_ROOT??resolve('../work-bundle-main')),project_registry:'$work_bundle_config_root/registry/projects.yaml'});await yaml(join(config,'registry/projects.yaml'),{projects:[],device_bindings:{'wb-a':{workspace_root:a},'wb-b':{workspace_root:b}}});return {root,config,a,b,write,yaml}}

test('typed evidence opens the current canonical artifact before and after archive without changing note bytes',async()=>{
 const f=await fixture();try{
  const notePath=join(f.a,'.work-bundle/knowledge/notes/note.md');
  await f.write(notePath,'---\n'+stringify({schema_version:2,id:'note-one',title:'Note',sensitivity:'normal',tags:['kept'],evidence:[{type:'specification',id:'spec-one',relation:'confirms'}]})+'---\n# Note');
  const bytes=await readFile(notePath),facade=new ObservationFacade({configRoot:f.config,allowedWorkspaceIds:['wb-a'],ttlMs:0});
  const open=async()=>{const note=(await facade.listRecords('wb-a','notes')).data.items[0];const content=await facade.getContent('wb-a',note.contentRef!);const link=content.data.links.find(l=>l.label.startsWith('specification:spec-one'));
   assert.ok(link?.contentRef,'typed identity has an admitted opaque destination');assert.match(link.label,/confirms/);assert.equal(link.workspaceId,'wb-a');assert.ok(link.recordKey);return (await facade.getContent('wb-a',link.contentRef)).data;};
  const before=await open();assert.equal(before.path,'.work-bundle/orchestration/spec/active/spec-one.spec.md');
  await mkdir(join(f.a,'.work-bundle/orchestration/spec/archived'),{recursive:true});await rename(join(f.a,before.path!),join(f.a,'.work-bundle/orchestration/spec/archived/spec-one.spec.md'));
  const after=await open();assert.equal(after.path,'.work-bundle/orchestration/spec/archived/spec-one.spec.md');assert.equal(after.text,before.text);assert.deepEqual(await readFile(notePath),bytes);
 }finally{await rm(f.root,{recursive:true,force:true})}
});

test('typed facade evidence uses scoped IDs and independent member file handles while unavailable metadata never opens targets',async()=>{
 const f=await fixture();try{
  await f.yaml(join(f.a,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id:'wb-a',slug:'wb-a',mode:'multi-repository'},source_repositories:[{id:'member',workspace_binding:{type:'member',name:'member'}}]});
  await f.yaml(join(f.config,'registry/projects.yaml'),{projects:[],device_bindings:{'wb-a':{workspace_root:f.a,repositories:{member:{project_root:join(f.a,'member')}}}}});
  await f.write(join(f.a,'member/admitted.ts'),'export const admitted=true;');await f.write(join(f.a,'member/unrelated.ts'),'export const unrelated=true;');
  for(const [plan,phase] of [['plan-one','phase-one'],['plan-two','phase-two']])await f.yaml(join(f.a,`.work-bundle/orchestration/plan/active/${plan}/${phase}/task-shared.task.yaml`),{...task('task-shared',plan,phase,1,['member/admitted.ts']),target_files:['member/admitted.ts']});
  const base='.work-bundle/knowledge/notes';
  await f.write(join(f.a,base,'target.md'),'---\nid: note-target\ntitle: Target\nsensitivity: normal\ntags: [kept]\n---\n# Target');
  for(const p of ['dupe-a.md','dupe-b.md'])await f.write(join(f.a,base,p),'---\nid: note-duplicate\ntitle: Duplicate\nsensitivity: normal\n---\nDuplicate');
  await f.write(join(f.a,base,'excluded.md'),'---\nid: note-excluded\nsensitivity: confidential\n---\nCONFIDENTIAL_BODY_CANARY');
  await f.write(join(f.a,base,'fallback.md'),'---\ntitle: Fallback\nsensitivity: normal\n---\nFallback body');
  const evidence=[
   {type:'task',id:'task-shared',bindings:{plan:'plan-two',phase:'phase-two'},relation:'validates'},
   {type:'task',id:'task-shared',bindings:{plan:'plan-one'},relation:'validates'},
   {type:'source_note',id:'note-target',relation:'derives_from'},
   ...['note-duplicate','note-excluded','fallback'].map(id=>({type:'source_note',id,relation:'derives_from'})),
   {type:'source_code',path:'member/admitted.ts',relation:'implements'},
   ...['member/unrelated.ts','credentials/credentials.yaml','.work-bundle/orchestration/spec/active/spec-one.spec.md'].map(path=>({type:'source_code',path,relation:'implements'})),
   {type:'specification',id:'spec-one',path:'.work-bundle/orchestration/spec/active/spec-one.spec.md',relation:'confirms'},
   {type:'specification',id:'spec-missing',relation:'confirms'},
   {type:'specification',id:'spec-one',relation:'confirms',extra:true}
  ];
  const notePath=join(f.a,base,'note.md'),header={schema_version:2,id:'note-one',title:'Note',sensitivity:'normal',tags:['kept'],related_notes:['note-target'],evidence};
  await f.write(notePath,'---\n'+stringify(header)+'---\n# Source');
  const facade=new ObservationFacade({configRoot:f.config,allowedWorkspaceIds:['wb-a'],ttlMs:0});
  const originalOpen=fs.openSync;let protectedOpens=0;fs.openSync=((...args:any[])=>{if(String(args[0])===join(f.a,'credentials/credentials.yaml'))protectedOpens++;return (originalOpen as any)(...args)}) as typeof fs.openSync;syncBuiltinESMExports();
  try{
   const source=(await facade.listRecords('wb-a','notes')).data.items.find(n=>n.id==='note-one')!;
   const content=(await facade.getContent('wb-a',source.contentRef!)).data;assert.equal(content.links.length,evidence.length);
   for(const i of [0,2,6])assert.ok(content.links[i].contentRef,i+' independently admitted target');
   for(const i of [1,3,4,5,7,8,9,10,11,12]){assert.equal(content.links[i].contentRef,undefined);assert.equal(content.links[i].recordKey,undefined);assert.ok(content.links[i].reason);}
   assert.equal((await facade.getContent('wb-a',content.links[0].contentRef!)).data.path,'.work-bundle/orchestration/plan/active/plan-two/phase-two/task-shared.task.yaml');
   assert.equal((await facade.getContent('wb-a',content.links[2].contentRef!)).data.text.includes('# Target'),true);
   const file=(await facade.getContent('wb-a',content.links[6].contentRef!)).data;assert.equal(file.kind,'project-file');assert.equal(file.repositoryId,'member');assert.equal(file.text,'export const admitted=true;');
   const detail=(await facade.getRecord('wb-a',source.recordKey)).data.detail as import('../shared/contracts.ts').Note;assert.deepEqual(detail.tags,['kept']);assert.deepEqual(detail.relations,[{target:'note-target',type:'related_notes'}]);assert.deepEqual(detail.metadata.evidence,evidence);
   // Remove unavailable references without touching the graph/tag metadata.
   await f.write(notePath,'---\n'+stringify({...header,evidence:[]})+'---\n# Source');assert.deepEqual((await facade.getContent('wb-a',source.contentRef!)).data.links,[]);
   // Note-contract-v3 admits typed evidence; legacy v1 and unsupported versions acquire no typed action.
   await f.write(notePath,'---\n'+stringify({...header,schema_version:3,embedding:{include:true},evidence:[evidence[2]]})+'---\n# Source');
   const v3Link=(await facade.getContent('wb-a',source.contentRef!)).data.links[0];
   assert.ok(v3Link.contentRef);assert.equal(v3Link.reason,undefined);
   for(const version of [1,4]){await f.write(notePath,'---\n'+stringify({...header,schema_version:version,evidence:[evidence[2]]})+'---\n# Source');const link=(await facade.getContent('wb-a',source.contentRef!)).data.links[0];assert.ok(link.reason);assert.equal(link.contentRef,undefined);}
   assert.equal(protectedOpens,0);
  }finally{fs.openSync=originalOpen;syncBuiltinESMExports()}
 }finally{await rm(f.root,{recursive:true,force:true})}
});

test('genuine knowledge support file evidence follows an independently admitted project-file handle',async()=>{
 const f=await fixture();try{
  const path='.work-bundle/knowledge/support.ts',text='export const support=true;';
  await f.write(join(f.a,path),text);
  await f.yaml(join(f.a,'.work-bundle/orchestration/plan/active/plan-one/phase-one/task-support.task.yaml'),{...task('task-support','plan-one','phase-one',1,[path]),target_files:[path]});
  await f.write(join(f.a,'.work-bundle/knowledge/notes/note.md'),'---\n'+stringify({schema_version:2,id:'note-one',title:'Note',sensitivity:'normal',evidence:[{type:'source_code',path,relation:'implements'}]})+'---\n# Note');
  const facade=new ObservationFacade({configRoot:f.config,allowedWorkspaceIds:['wb-a'],ttlMs:0});
  const declared=(await facade.listRecords('wb-a','artifacts')).data.items.find(a=>a.id==='task-support')!;
  const detail=(await facade.getRecord('wb-a',declared.recordKey)).data.detail as import('../shared/contracts.ts').Artifact;
  const admitted=detail.references.find(r=>r.label===path)!;assert.equal(admitted.kind,'project-file');assert.ok(admitted.contentRef,'ordinary task declaration independently admits the safe file');
  const ordinary=(await facade.getContent('wb-a',admitted.contentRef)).data;assert.equal(ordinary.kind,'project-file');assert.equal(ordinary.path,path);assert.equal(ordinary.text,text);
  const note=(await facade.listRecords('wb-a','notes')).data.items.find(n=>n.id==='note-one')!;
  const link=(await facade.getContent('wb-a',note.contentRef!)).data.links[0];assert.equal(link.contentRef,admitted.contentRef,'evidence reuses the existing safe file handle');assert.equal(link.reason,undefined);
  assert.equal((await facade.getContent('wb-a',link.contentRef!)).data.text,text);
 }finally{await rm(f.root,{recursive:true,force:true})}
});
test('scoped facade admits exact records/content and never reads, stats, lists or registers ungranted workspace',async()=>{const f=await fixture();try{const store=new ContentStore(),registered:string[]=[],originalRegister=store.register.bind(store);store.register=(...args)=>{registered.push(args[0]);return originalRegister(...args)};const originalOpen=fs.openSync,originalStat=fs.lstatSync,originalReal=fs.realpathSync;let forbidden=0;const probe=(path:unknown)=>{if(String(path).startsWith(f.b))forbidden++};fs.openSync=((...args:any[])=>{probe(args[0]);return (originalOpen as any)(...args)}) as typeof fs.openSync;(fs as any).lstatSync=((...args:any[])=>{probe(args[0]);return (originalStat as any)(...args)}) as typeof fs.lstatSync;fs.realpathSync=((...args:any[])=>{probe(args[0]);return (originalReal as any)(...args)}) as typeof fs.realpathSync;syncBuiltinESMExports();const facade=new ObservationFacade({configRoot:f.config,allowedWorkspaceIds:['wb-a'],store,ttlMs:0});let workspaces;try{workspaces=await facade.listWorkspaces();await assert.rejects(()=>facade.listRecords('wb-b','artifacts'),/WORKSPACE_UNAVAILABLE/)}finally{fs.openSync=originalOpen;(fs as any).lstatSync=originalStat;fs.realpathSync=originalReal;syncBuiltinESMExports()}assert.deepEqual(workspaces.data.items.map(w=>w.workspaceId),['wb-a']);assert.equal(forbidden,0);assert.ok(!registered.includes(f.b));const records=await facade.listRecords('wb-a','artifacts',{family:'specification'});assert.equal(records.data.items.length,1);const spec=records.data.items[0];assert.match(spec.recordKey,/^[a-f0-9]{64}$/);const detail=await facade.getRecord('wb-a',spec.recordKey);assert.equal(detail.data.record.path,spec.path);const content=await facade.getContent('wb-a',spec.contentRef!,{maxChars:7});assert.equal(content.data.text.length,7);assert.equal(content.data.nextOffset,7);assert.ok(content.data.links.some(l=>l.contentRef));assert.ok(!JSON.stringify(content.data.links).includes('credentials'));await assert.rejects(()=>facade.getContent('wb-b',spec.contentRef!));await assert.rejects(()=>facade.getContent('wb-a','a'.repeat(32)));const link=await facade.deepLink('wb-a',{recordKey:spec.recordKey});assert.equal(decodeSelection(new URL(link.data.url).hash)?.recordKey,spec.recordKey);await assert.rejects(()=>facade.deepLink('wb-a',{recordKey:spec.recordKey},'https://example.invalid'));const all=new ObservationFacade({configRoot:f.config,ttlMs:0});const bRecord=(await all.listRecords('wb-b','artifacts')).data.items[0];assert.notEqual(bRecord.recordKey,spec.recordKey);await assert.rejects(()=>all.getRecord('wb-a',bRecord.recordKey));await assert.rejects(()=>all.getContent('wb-a',bRecord.contentRef!));}finally{await rm(f.root,{recursive:true,force:true})}});
test('facade invocation scope resolves device roots internally before window, frequency, latency and diagnostics',async()=>{const f=await fixture();try{await mkdir(join(f.config,'usage'));const db=new DatabaseSync(join(f.config,'usage/invocations.sqlite3'));db.exec('PRAGMA user_version=2; CREATE TABLE invocation(workspace_root TEXT,started_at_utc TEXT,surface TEXT,command TEXT,duration_ms,state TEXT,failure_diagnostic_json TEXT)');const insert=db.prepare('INSERT INTO invocation VALUES(?,?,?,?,?,?,?)');insert.run(f.a,'2026-10-01T00:00:00Z','cli','read',10,'completed',null);insert.run(f.a,'2026-10-02T00:00:00Z','cli','read',30,'failed',JSON.stringify({version:1,code:'A',message:'literal\nA'}));insert.run(f.b,'2026-10-09T00:00:00Z','cli','read',900,'failed',JSON.stringify({version:1,code:'B',message:'B only'}));db.close();const facade=new ObservationFacade({configRoot:f.config,allowedWorkspaceIds:['wb-a','wb-b']});const a=await facade.getInvocations('wb-a','latency');assert.deepEqual(a.data.items,[{surface:'cli',command:'read',samples:2,medianMs:20}]);assert.equal(a.provenance.workspaceId,'wb-a');assert.deepEqual(a.provenance.window,{from:'2026-10-01T00:00:00Z',to:'2026-10-02T00:00:00Z'});assert.ok(!JSON.stringify(a).includes(f.a));assert.equal((await facade.getInvocations('wb-b','latency')).data.items[0]&&((await facade.getInvocations('wb-b','latency')).data.items[0] as any).medianMs,900);assert.deepEqual((await facade.getInvocations('wb-a','failures')).data.items,[{surface:'cli',command:'read',time:'2026-10-02T00:00:00Z',code:'A',message:'literal\nA'}]);const browser=await new ObservationFacade({configRoot:f.config}).snapshot();assert.equal(browser.invocations.latency[0].samples,3);assert.equal(browser.invocations.latency[0].surface,'cli');assert.match(browser.invocations.aggregation,/global/i);
 const ranged=await facade.getInvocations('wb-a','latency',{},{from:'2026-10-02T00:00:00Z',to:'2026-10-02T00:00:00.000Z'});assert.deepEqual(ranged.data.items,[{surface:'cli',command:'read',samples:1,medianMs:30}]);assert.deepEqual(ranged.provenance.range,{from:'2026-10-02T00:00:00Z',to:'2026-10-02T00:00:00.000Z'});assert.deepEqual(ranged.provenance.overall,{samples:1,medianMs:30});
 for(const range of [{from:'2026-10-03T00:00:00Z',to:'2026-10-02T00:00:00Z'},{from:'2026-10-02',to:'2026-10-03'},{from:'2026-10-02T00:00:00Z'} as any])await assert.rejects(()=>facade.getInvocations('wb-a','latency',{},range),/INVALID_RANGE/);
 const more=new DatabaseSync(join(f.config,'usage/invocations.sqlite3'));const add=more.prepare('INSERT INTO invocation VALUES(?,?,?,?,?,?,?)');add.run(f.a,'2026-10-03T00:00:00Z','cli','write',5,'completed',null);add.run(f.a,'2026-10-04T00:00:00Z','cli','list',7,'completed',null);more.close();
 const rangeA={from:'2026-10-01T00:00:00Z',to:'2026-10-04T00:00:00Z'},rangeB={from:'2026-09-30T00:00:00Z',to:'2026-10-04T00:00:00Z'};const first=await facade.getInvocations('wb-a','frequency',{limit:1},rangeA);assert.ok(first.data.nextCursor);
 await assert.rejects(()=>facade.getInvocations('wb-a','frequency',{limit:1,cursor:first.data.nextCursor!},rangeB),/CURSOR_UNAVAILABLE/);await assert.rejects(()=>facade.getInvocations('wb-a','frequency',{limit:1,cursor:first.data.nextCursor!}),/CURSOR_UNAVAILABLE/);assert.equal((await facade.getInvocations('wb-a','frequency',{limit:1,cursor:first.data.nextCursor!},rangeA)).data.items.length,1);
 const open=new ObservationFacade({configRoot:f.config}),global=await open.browserInvocations({from:'2026-10-09T00:00:00Z',to:'2026-10-09T00:00:00Z'});assert.deepEqual(global.latency,[{surface:'cli',command:'read',samples:1,medianMs:900}]);assert.deepEqual(global.range,{from:'2026-10-09T00:00:00Z',to:'2026-10-09T00:00:00Z'});assert.deepEqual(global.activity.map(d=>d.date),['2026-10-01','2026-10-02','2026-10-03','2026-10-04','2026-10-09'],'activity covers the full window');
 for(const restricted of [facade,new ObservationFacade({configRoot:f.config,deviceBoundOnly:true})]){const denied=await restricted.browserInvocations({from:'2026-10-01T00:00:00Z',to:'2026-10-09T00:00:00Z'});assert.equal(denied.state,'unavailable');assert.match(denied.reason!,/not loaded/);assert.deepEqual([denied.latency,denied.frequency,denied.failures,denied.activity],[[],[],[],[]])}
 await assert.rejects(()=>open.browserInvocations({from:'x',to:'y'}),/INVALID_RANGE/);
 }finally{await rm(f.root,{recursive:true,force:true})}});
test('public credential index closure and provenance; protected store gets zero IO',async()=>{const f=await fixture();try{await f.write(join(f.a,'credentials/credentials.yaml'),'SYNTHETIC_PROTECTED_CANARY');const protectedPath=join(f.a,'credentials/credentials.yaml');const original=fs.lstatSync,originalOpen=fs.openSync;let protectedIO=0;(fs as any).lstatSync=((...args:any[])=>{if(String(args[0])===protectedPath)protectedIO++;return (original as any)(...args)}) as typeof fs.lstatSync;fs.openSync=((...args:any[])=>{if(String(args[0])===protectedPath)protectedIO++;return (originalOpen as any)(...args)}) as typeof fs.openSync;syncBuiltinESMExports();try{assert.equal((await readCredentials(f.a,'wb-a')).state,'unavailable');const data={schema_version:1,workspace_id:'wb-a',generated_at:'2026-10-11T00:00:00Z',entries:[{id:'synthetic',severity:'low',operation:'read-only',credential_kind:'password_file'}]};await f.yaml(join(f.a,'.work-bundle/credential-index.yaml'),data);const read=await readCredentials(f.a,'wb-a');assert.equal(read.state,'available');assert.equal(read.generatedAt,data.generated_at);assert.equal(read.entries.length,1);const facade=new ObservationFacade({configRoot:f.config,ttlMs:0,allowedWorkspaceIds:['wb-a']});const listed=await facade.listRecords('wb-a','credentials');const recordKey=listed.data.items[0].recordKey;const detail=await facade.getRecord('wb-a',recordKey);assert.deepEqual(detail.data.detail,data.entries[0]);assert.equal(detail.provenance.workspaceId,'wb-a');assert.equal(detail.provenance.generatedAt,data.generated_at);assert.equal(detail.provenance.source,'explicit-public-credential-index');assert.equal(detail.provenance.schemaVersion,1);assert.equal(detail.provenance.countMeaning,'exported-entries');for(const invalid of [{...data,secret:'SYNTHETIC_BAD_FIELD'}, {...data,workspace_id:'wb-b'}, {...data,entries:[...data.entries,...data.entries]}, {...data,entries:[{...data.entries[0],value:'SYNTHETIC_BAD_ENTRY'}]}, {...data,generated_at:'2026-02-30T00:00:00Z'}]){await f.yaml(join(f.a,'.work-bundle/credential-index.yaml'),invalid);assert.equal((await readCredentials(f.a,'wb-a')).state,'unavailable');assert.equal((await facade.listRecords('wb-a','credentials')).state,'unavailable');await assert.rejects(()=>facade.getRecord('wb-a',recordKey),/RECORD_UNAVAILABLE/)}await f.yaml(join(f.a,'.work-bundle/credential-index.yaml'),{...data,entries:[]});assert.equal((await readCredentials(f.a,'wb-a')).entries.length,0);assert.equal(protectedIO,0);}finally{(fs as any).lstatSync=original;fs.openSync=originalOpen;syncBuiltinESMExports()}}finally{await rm(f.root,{recursive:true,force:true})}});
test('only exact v3 accepted task UTC endpoints provide wall-clock estimate; legacy and ambiguous unavailable',()=>{const task=artifact('task','task-one',{plan_id:'plan-one',phase_id:'phase-one'});const accepted=artifact('accepted-task-result','accepted-one',{plan_id:'plan-one',task_id:'task-one',started_at:'2026-10-01T00:00:00Z',accepted_at:'2026-10-01T00:00:09+00:00'});accepted.schemaVersion=3;const relation=[{source:accepted.path,target:task.path,field:'task_id'}];assert.equal(taskElapsedEstimate(task,[task,accepted],relation).totalMs,9000);assert.match(taskElapsedEstimate(task,[task,accepted],relation).basis,/wall-clock/);for(const patch of [{schemaVersion:2},{data:{...accepted.data,started_at:'2026-10-01'}},{data:{...accepted.data,accepted_at:'2026-09-01T00:00:00Z'}},{data:{...accepted.data,started_at:'2026-02-30T00:00:00Z'}},{data:{...accepted.data,task_id:'task-other'}}])assert.equal(taskElapsedEstimate(task,[task,{...accepted,...patch}],relation).state,'unavailable');assert.equal(taskElapsedEstimate(task,[task,accepted,{...accepted,path:'other'}],[...relation,{source:'other',target:task.path,field:'task_id'}]).state,'unavailable');assert.equal(taskElapsedEstimate(task,[task,accepted],[]).state,'unavailable');});
test('optional ENOENT only is available empty; malformed and excluded stay unavailable; codec/link admission closed',async()=>{const root=await mkdtemp(join(tmpdir(),'wb-optional-'));try{assert.equal((await readRules(root,'missing.yaml','workspace',new ContentStore(),undefined,true)).available,true);assert.equal((await readRules(root,'missing.yaml','toolkit',new ContentStore())).available,false);await writeFile(join(root,'bad.yaml'),'bad: [');assert.equal((await readRules(root,'bad.yaml','workspace',new ContentStore(),undefined,true)).available,false);assert.equal((await readRules(root,'credentials/missing.yaml','workspace',new ContentStore(),undefined,true)).available,false);const selection={workspaceId:'wb-a',recordKey:'a'.repeat(64),specificationKey:'b'.repeat(64)};assert.deepEqual(decodeSelection(encodeSelection(selection)),selection);for(const v of [{...selection,path:'source.ts'},{workspaceId:'../a'},{...selection,contentRef:'raw/path'}])assert.equal(decodeSelection('#wb='+encodeURIComponent(JSON.stringify(v))),null);assert.deepEqual(contentLinks('[Safe](../b.md) [Protected](../../credentials/credentials.yaml) [Encoded](%2e%2e/%2e%2e/credentials/credentials.yaml)','notes/a.md','wb-a',[{path:'b.md',contentRef:'a'.repeat(32)}]),[{label:'Safe',workspaceId:'wb-a',contentRef:'a'.repeat(32)}]);}finally{await rm(root,{recursive:true,force:true})}});

test('record pages reject forged, other workspace/filter, and stale snapshot cursors; actual optional index count is zero',async()=>{const f=await fixture();try{for(const n of ['two','three'])await f.write(join(f.a,'.work-bundle/knowledge/notes/'+n+'.md'),'---\nid: note-'+n+'\ntitle: '+n+'\nsensitivity: normal\n---\nBody');const facade=new ObservationFacade({configRoot:f.config,allowedWorkspaceIds:['wb-a','wb-b'],ttlMs:0});const first=await facade.listRecords('wb-a','notes',{limit:1});assert.equal(first.data.items.length,1);assert.ok(first.data.nextCursor);const second=await facade.listRecords('wb-a','notes',{limit:1,cursor:first.data.nextCursor!});assert.notEqual(second.data.items[0].recordKey,first.data.items[0].recordKey);await assert.rejects(()=>facade.listRecords('wb-b','notes',{cursor:first.data.nextCursor!}),/CURSOR_UNAVAILABLE/);await assert.rejects(()=>facade.listRecords('wb-a','artifacts',{cursor:first.data.nextCursor!}),/CURSOR_UNAVAILABLE/);await assert.rejects(()=>facade.listRecords('wb-a','notes',{cursor:'forged'}),/CURSOR_UNAVAILABLE/);await assert.rejects(()=>facade.listRecords('wb-a','notes',{limit:101}),/INVALID_BOUND/);await f.write(join(f.a,'.work-bundle/knowledge/notes/four.md'),'---\nid: note-four\ntitle: Four\nsensitivity: normal\n---\nBody');await assert.rejects(()=>facade.listRecords('wb-a','notes',{cursor:first.data.nextCursor!}),/CURSOR_UNAVAILABLE/);const snapshot=await facade.snapshot();assert.ok(!snapshot.workspaces[0].diagnostics.some(d=>d.code==='RULE_INDEX_UNAVAILABLE'),'missing optional workspace index is empty, independent of required toolkit index availability');await f.yaml(join(f.a,'.work-bundle/credential-index.yaml'),{schema_version:1,workspace_id:'wb-a',generated_at:'2026-10-11T00:00:00Z',entries:[]});const credentials=await facade.listRecords('wb-a','credentials');assert.equal(credentials.state,'empty');assert.equal((await facade.snapshot()).workspaces[0].counts.credentials,0);}finally{await rm(f.root,{recursive:true,force:true})}});

test('browser content explicit workspace preserves shared global-rule links in the selected second workspace',async()=>{const f=await fixture();try{await f.write(join(f.config,'rules/index.yaml'),'rules:\n  - id: global-one\n    path: one.md\n  - id: global-two\n    path: two.md\n');await f.write(join(f.config,'rules/one.md'),'[Second rule](two.md)');await f.write(join(f.config,'rules/two.md'),'Second rule');const facade=new ObservationFacade({configRoot:f.config,ttlMs:0});const snapshot=await facade.snapshot();const ref=snapshot.workspaces[1].rules.find(r=>r.id==='global-one')!.contentRef!;const content=await facade.browserContent(ref,'wb-b');assert.equal(content.links?.[0].workspaceId,'wb-b');assert.equal((await facade.browserContent(ref)).links?.[0].workspaceId,'wb-a','legacy ref-only remains usable');await assert.rejects(()=>facade.browserContent(ref,'wb-unavailable'),/WORKSPACE_UNAVAILABLE/);const privateRef=snapshot.workspaces[0].notes[0].contentRef!;await assert.rejects(()=>facade.browserContent(privateRef,'wb-b'),/CONTENT_UNAVAILABLE/);}finally{await rm(f.root,{recursive:true,force:true})}});

function presentationFixture(){
 const spec={...artifact('specification','spec-one'),contentRef:'1'.repeat(32)},plan=artifact('root-plan','plan-one',{source_spec_id:'spec-one'}),phase=artifact('phase','phase-one',{plan_id:'plan-one'}),task=artifact('task','task-one',{plan_id:'plan-one',phase_id:'phase-one'});
 const artifacts=[spec,plan,phase,task];
 const workspace:Workspace={id:'wb-a',slug:'wb-a',available:true,metadata:{},repositories:[],specifications:[spec],artifacts,relationships:buildRelationships(artifacts,familyCatalog).relationships,unresolved:[],timelines:[],notes:[{id:'note-one',title:'Note',path:'notes/one.md',status:null,tags:[],relations:[],metadata:{},contentRef:'2'.repeat(32)}],rules:[{id:'rule-one',scope:'workspace',path:'rules/one.md',status:null,appliesWhen:null,metadata:{},diagnostics:[],contentRef:'3'.repeat(32)}],counts:{specifications:1,notes:1,rules:1,credentials:1},specificationCounts:null,latestSpec:null,latestCommit:null,activity:[],credentials:{state:'available',reason:'',entries:[{id:'public-metadata'}]},diagnostics:[]};
 const snapshot:Snapshot={revision:'fixture',capturedAt:'2026-10-11T00:00:00Z',workspaces:[workspace],rules:[],defects:[{id:'defect-one',path:'defects/one.md',status:null,severity:null,deviation:null,action:null,contentRef:'4'.repeat(32)}],invocations:{state:'unavailable',window:{from:null,to:null},range:null,activity:[],overall:{samples:0,medianMs:null},frequency:[],latency:[],failures:[],aggregation:'fixture'},contracts:{catalog:'fixture',families:[]},diagnostics:[]};
 const facade=new ObservationFacade({allowedWorkspaceIds:['wb-a']});facade.snapshot=async()=>snapshot;facade.reader.snapshot=async()=>snapshot;
 return {facade,workspace,snapshot};
}

test('workspace-only presentation selects each exact view without record or statistics tool calls, including unavailable projections',async()=>{
 const {facade,workspace}=presentationFixture();workspace.artifacts=[];workspace.specifications=[];workspace.notes=[];workspace.rules=[];workspace.credentials={state:'unavailable',reason:'No public projection',entries:[]};workspace.counts={specifications:null,notes:null,rules:null,credentials:null};
 for(const method of ['listWorkspaces','listRecords','getRecord','getInvocations','getContent'] as const)(facade as any)[method]=()=>{throw new Error('UNEXPECTED_LOOKUP')};
 Object.defineProperty(workspace,'artifacts',{get(){throw new Error('UNEXPECTED_RECORD_SCAN')}});
 for(const view of ['overview','specifications','knowledge','rules','credentials','remote'] as const){const result=await facade.presentDestination('wb-a',view,{},'http://127.0.0.1:4312');assert.equal(result.state,'available');assert.deepEqual(result.data.selection,{workspaceId:'wb-a',workspaceView:view});assert.deepEqual(decodeSelectionQuery(new URL(result.data.url).search),result.data.selection);assert.equal(new URL(result.data.url).hash,'');assert.equal(result.provenance.workspaceId,'wb-a')}
 for(const forbidden of [{recordKey:'a'.repeat(64)},{contentRef:'2'.repeat(32)},{repositoryId:'member'},{modelId:'model-core'}]){await assert.rejects(()=>facade.presentDestination('wb-a','remote',forbidden as any),/TARGET_UNAVAILABLE/)}
 await assert.rejects(()=>facade.presentDestination('wb-b','overview'),/WORKSPACE_UNAVAILABLE/);
});

test('presentation admits exact collection/view pairs and preserves specification/task relationship ownership',async()=>{
 const {facade}=presentationFixture();
 const records=new Map<string,string>();for(const collection of ['artifacts','notes','rules','credentials','defects'] as const)for(const row of (await facade.listRecords('wb-a',collection)).data.items)records.set(row.id,row.recordKey);
 const specKey=records.get('spec-one')!,taskKey=records.get('task-one')!;
 for(const [id,view] of [['spec-one','specifications'],['plan-one','specifications'],['phase-one','specifications'],['task-one','specifications'],['note-one','knowledge'],['rule-one','rules'],['public-metadata','credentials'],['defect-one','overview']] as const){
  const result=await facade.presentDestination('wb-a',view,{recordKey:records.get(id)!});assert.equal(result.data.selection.recordKey,records.get(id));assert.equal(result.data.selection.workspaceView,view);
  if(['spec-one','plan-one','phase-one','task-one'].includes(id))assert.equal(result.data.selection.specificationKey,specKey);
  if(id==='task-one')assert.equal(result.data.selection.taskKey,taskKey);
  for(const wrongView of ['overview','specifications','knowledge','rules','credentials'] as const)if(wrongView!==view)await assert.rejects(()=>facade.presentDestination('wb-a',wrongView,{recordKey:records.get(id)!}),/VIEW_UNAVAILABLE/);
 }
 const taskLink=await facade.deepLink('wb-a',{recordKey:taskKey});assert.deepEqual(taskLink.data.selection,{workspaceId:'wb-a',recordKey:taskKey,taskKey,specificationKey:specKey});assert.equal(decodeSelection(new URL(taskLink.data.url).hash)?.workspaceView,undefined);
 const specRecord=(await facade.listRecords('wb-a','specifications')).data.items[0];assert.equal((await facade.presentDestination('wb-a','specifications',{recordKey:specRecord.recordKey})).data.selection.specificationKey,specKey);
 await assert.rejects(()=>facade.presentDestination('wb-a','specifications',{recordKey:'f'.repeat(64)}),/RECORD_UNAVAILABLE/);
});

test('content presentation stays over the requested view and refuses malformed, simultaneous, unsafe and unavailable targets',async()=>{
 const {facade}=presentationFixture();
 for(const view of ['overview','specifications','knowledge','rules','credentials'] as const){const result=await facade.presentDestination('wb-a',view,{contentRef:'2'.repeat(32)});assert.deepEqual(result.data.selection,{workspaceId:'wb-a',workspaceView:view,contentRef:'2'.repeat(32)});assert.ok(presentationDataSchema.safeParse({...result.data,delivery:{status:'not_delivered',reason:'No eligible page'}}).success)}
 for(const target of [{recordKey:'a'.repeat(64),contentRef:'2'.repeat(32)},{recordKey:'bad'},{contentRef:'../../credentials/credentials.yaml'},{path:'notes/one.md'},{recordKey:''},null])await assert.rejects(()=>facade.presentDestination('wb-a','overview',target as any),/TARGET_UNAVAILABLE/);
 await assert.rejects(()=>facade.presentDestination('wb-a','overview',{contentRef:'f'.repeat(32)}),/CONTENT_UNAVAILABLE/);
 for(const origin of ['https://127.0.0.1:4312','http://example.invalid:4312','http://user:pass@127.0.0.1:4312','http://127.0.0.1:4312/path','http://127.0.0.1:4312/?q=1','http://127.0.0.1:4312/#x','bad'])await assert.rejects(()=>facade.presentDestination('wb-a','overview',{},origin),/ORIGIN_UNAVAILABLE/);
 assert.equal(new URL((await facade.presentDestination('wb-a','overview',{},'http://localhost:4312')).data.url).origin,'http://localhost:4312');
 await assert.rejects(()=>facade.presentDestination('wb-a','overview',{},'http://[::1]:4312'),/ORIGIN_UNAVAILABLE/);
 assert.equal(new URL((await facade.deepLink('wb-a',{contentRef:'2'.repeat(32)},'http://[::1]:4312')).data.url).origin,'http://[::1]:4312');
 await assert.rejects(()=>facade.presentDestination('wb-a','invalid' as any),/VIEW_UNAVAILABLE/);
});

test('closed shared presentation schema and additive opaque selection preserve old viewer links',()=>{
 const old={workspaceId:'wb-a',recordKey:'a'.repeat(64),contentRef:'b'.repeat(32),specificationKey:'c'.repeat(64),taskKey:'d'.repeat(64)};
 assert.deepEqual(decodeSelection(encodeSelection(old)),old);
 const input={workspaceId:'wb-a',view:'overview'};assert.deepEqual(presentationInputSchema.parse(input),input);
 for(const value of [{...input,extra:true},{...input,recordKey:old.recordKey,contentRef:old.contentRef},{...input,recordKey:'A'.repeat(64)},{...input,contentRef:'a'.repeat(31)},{...input,view:'dashboard'},{...input,clientId:'../../page'},{...input,workspaceId:'../a'}])assert.equal(presentationInputSchema.safeParse(value).success,false);
 for(const value of [{...old,workspaceView:'dashboard'},{...old,workspaceView:'overview',extra:true},{...old,taskKey:'malformed'}]){assert.equal(decodeSelection('#wb='+encodeURIComponent(JSON.stringify(value))),null);assert.throws(()=>encodeSelection(value as any),/SELECTION_UNAVAILABLE/)}
 // Canonical query-string carrier (DEC-2) + closed allowlist + legacy #wb= read fallback + retired 'raw' section removal
 assert.equal((PRESENTATION_SECTIONS as readonly string[]).includes('raw'),false);
 const qsSelection={workspaceId:'wb-a',workspaceView:'specifications' as const,recordKey:'a'.repeat(64),section:'questions' as const};
 const qs=encodeSelectionQuery(qsSelection);
 assert.match(qs,/^\?workspaceId=wb-a&view=specifications&recordKey=a{64}&section=questions$/);
 assert.deepEqual(decodeSelectionQuery(qs),qsSelection);
 assert.equal(decodeSelectionQuery(qs+'&ticket=abc'),null,'unknown query keys must be rejected by strict allowlist');
 assert.equal(decodeSelectionQuery('?workspaceId=wb-a&workspaceId=wb-b&view=overview'),null,'duplicate query keys rejected');
 assert.equal(decodeSelectionQuery('?workspaceId=wb-a&view=specifications&section=raw'),null,'retired raw section rejected');
 assert.deepEqual(decodeSelectionFromLocation(qs,''),qsSelection);
 assert.deepEqual(decodeSelectionFromLocation('',encodeSelection(old)),old);
 // DEC-7 FlowAdvisedOption runtime guard & tendency union (tradeoffs is string per semantic-flow-v1.schema.json)
 assert.equal(FLOW_OPTION_TENDENCIES.length,5);
 const typedOpt:FlowAdvisedOption={id:'opt-1',label:'Fix root cause',tendency:'fundamental',summary:'Eliminate race cleanly',tradeoffs:'More tests',recommended:true};
 assert.equal(isFlowAdvisedOptionObject(typedOpt),true);
 assert.equal(isFlowAdvisedOptionObject('Legacy string option'),false);
 assert.equal(isFlowAdvisedOptionObject({label:'Bad',tendency:'unknown',summary:'No'}),false);
 assert.equal(isFlowAdvisedOptionObject({label:'Bad tradeoffs',tendency:'fundamental',summary:'Ok',tradeoffs:['array-not-allowed']}),false);
 assert.equal(isFlowAdvisedOptionObject({label:'Bad recommended',tendency:'fundamental',summary:'Ok',recommended:'yes'}),false);
 assert.equal(isFlowAdvisedOptionObject({id:'   ',label:'Bad id',tendency:'fundamental',summary:'Ok'}),false);
});

test('SnapshotReader caches single-workspace snapshots when ttlMs > 0 and observe scopedPresentation strips foreign workspaces and sensitive fields', async () => {
 const f=await fixture();
 try{
  await f.yaml(join(f.a,'.work-bundle/credential-index.yaml'),{schema_version:1,workspace_id:'wb-a',generated_at:'2026-10-11T00:00:00Z',entries:[{id:'cred-1',severity:'low',operation:'read-only',credential_kind:'password_file'}]});
  const facade=new ObservationFacade({configRoot:f.config,ttlMs:3000});
  let diskReads=0;
  const origRead=(facade.reader as any).read.bind(facade.reader);
  (facade.reader as any).read=(...args:any[])=>{diskReads++;return origRead(...args);};
  // Warm browser detail observation is reused by browser /api/record & /api/content calls (eliminating quadruple uncached scans)
  await facade.observe({view:'workspace',workspaceId:'wb-a',operation:'specifications',detail:true});
  assert.equal(diskReads,1);
  const [r1,r2]=await Promise.all([facade.snapshot('wb-a',{useScopedCache:true}),facade.snapshot('wb-a',{useScopedCache:true})]);
  const r3=await facade.snapshot('wb-a',{useScopedCache:true});
  assert.equal(diskReads,1,'browser record/content lookups must reuse warm detail observation without redundant disk scans');
  assert.equal(r1.revision,r2.revision);
  assert.equal(r2.revision,r3.revision);
  facade.reader.invalidate('wb-a');
  await Promise.all([facade.snapshot('wb-a',{useScopedCache:true}),facade.snapshot('wb-a',{useScopedCache:true})]);
  assert.equal(diskReads,2,'invalidation clears cache and parallel browser reads coalesce into one scan');

  // Scoped presentation observation returns ONLY [wb-a], strips credentials/defects/repositories/invocations
  const scoped=await facade.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'},{scopedWorkspaceId:'wb-a'});
  assert.deepEqual(scoped.workspaces.map(w=>w.id),['wb-a']);
  assert.deepEqual(scoped.defects,[]);
  assert.equal(scoped.remoteStatus,undefined);
  assert.deepEqual(scoped.workspaces[0].repositories,[]);
  assert.equal(scoped.workspaces[0].latestCommit,null);
  assert.deepEqual(scoped.workspaces[0].credentials.entries,[]);
  assert.equal(scoped.workspaces[0].counts.credentials,null);
  await assert.rejects(()=>facade.observe({view:'workspace',workspaceId:'wb-b',operation:'overview'},{scopedWorkspaceId:'wb-a'}),/AUTH_REQUIRED/);
  await assert.rejects(()=>facade.observe({view:'workspace',workspaceId:'wb-a',operation:'credentials'},{scopedWorkspaceId:'wb-a'}),/AUTH_REQUIRED/);
 }finally{await rm(f.root,{recursive:true,force:true});}
});
