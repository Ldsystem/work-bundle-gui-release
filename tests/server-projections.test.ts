import {test} from 'node:test';import assert from 'node:assert/strict';import {existsSync} from 'node:fs';import {mkdtemp,mkdir,writeFile,rm,readFile,rename} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {stringify} from 'yaml';import {artifact,familyCatalog,resolveTestToolkitRoot,specification} from './fixtures.ts';import {buildRelationships,loadCatalog,readOrchestration} from '../server/orchestration.ts';import {ContentStore} from '../server/safe-read.ts';import {readNotes,readRules,markDuplicateRules,readDefects} from '../server/indexes.ts';
async function testToolkitRoot():Promise<string>{if(process.env.WB_GUI_TEST_TOOLKIT_ROOT)return process.env.WB_GUI_TEST_TOOLKIT_ROOT;const sibling=resolve('../work-bundle-main');if(existsSync(sibling))return sibling;return resolveTestToolkitRoot();}
test('exact parent bindings, lightweight/standalone paths and explicit result digests',()=>{const rows=[artifact('specification','spec-one',{project:'p'}),artifact('specification','spec-two',{project:'p'}),artifact('root-plan','plan-one',{source_spec_id:'spec-one'}),artifact('root-plan','plan-unrelated',{source_spec_id:'spec-two'}),artifact('outline-specification','outline-mixed',{project:'p',schema_version:2,stages:[{id:'stage-light',specification_id:'spec-one',execution_path:'lightweight',closure:{summary:'done'}}]}),artifact('accepted-task-result','accepted-one',{plan_id:'plan-one',task_id:'task-one',executor_result:{id:'result-one',sha256:'expected'},implementation_review:null}),artifact('executor-result','result-one',{plan_id:'plan-one',task_id:'task-one',__digest:'actual'})];const result=buildRelationships(rows,familyCatalog);assert.ok(result.relationships.some(r=>r.source==='root-plan/plan-one'&&r.target==='specification/spec-one'));assert.ok(!result.relationships.some(r=>r.source==='outline-specification/outline-mixed'&&r.target.startsWith('root-plan')));assert.ok(result.unresolved.some(r=>r.targetId==='result-one'));assert.ok(!result.relationships.some(r=>r.source==='root-plan/plan-one'&&r.target==='specification/spec-two'))});
test('current schema accepts canonical ordinary spec and all outline branches (v4 YAML, v3 YAML, legacy v1/v2 MD); changes are reread',async()=>{const root=await mkdtemp(join(tmpdir(),'wb-proj-'));try{const dir=join(root,'.work-bundle/orchestration/spec/active');await mkdir(dir,{recursive:true});const path=join(dir,'spec-one.spec.md');await writeFile(path,'---\n'+stringify(specification('spec-one'))+'---\n# One');const outlineDir=join(root,'.work-bundle/orchestration/outline/active');await mkdir(outlineDir,{recursive:true});const outlineV4Path=join(outlineDir,'outline-v4.outline.yaml');const outlineV3Path=join(outlineDir,'outline-v3.outline.yaml');const outlineV2Path=join(outlineDir,'outline-v2.outline.md');await writeFile(outlineV4Path,stringify(outline('outline-v4',4,[outlineStage('stage-v4',null,{execution_path:'lightweight',task_plan_id:'task-plan-direct'})])));await writeFile(outlineV3Path,stringify(outline('outline-v3',3,[outlineStage('stage-v3','spec-one',{execution_path:'full',produces_contract_ids:['CTR-V3'],allocated_rules:['wb-truth-basis-evidence'],allocated_skills:['dev-test-driven-development']})],{business_flow_outline:[{id:'FLOW-001',title:'Primary flow',kind:'primary',steps:['Admit v3 outline'],stage_ids:['stage-v3']}],modules:[{id:'MOD-GUI',responsibility:'Render v3 outlines',owns:['StructuredYamlView'],excludes:['Toolkit writes'],repository_id:'work-bundle-gui'}],contracts:[{id:'CTR-V3',kind:'schema',owner_stage_id:'stage-v3',statement:'Pure-YAML v3 outline schema.'}],allocated_rules:['wb-truth-basis-evidence'],allocated_skills:['dev-test-driven-development'],notes:'Pure YAML v3 outline note.'})));await writeFile(outlineV2Path,'---\n'+stringify(outline('outline-v2',2,[outlineStage('stage-v2','spec-one',{execution_path:'lightweight'})]))+'---\n# Legacy Outline\n');const toolkit=await testToolkitRoot();const catalog=await loadCatalog(toolkit);const store=new ContentStore();let graph=await readOrchestration(root,toolkit,catalog,store);assert.equal(graph.artifacts.length,4);assert.equal(graph.diagnostics.filter(d=>d.code==='ARTIFACT_UNSUPPORTED').length,0,'mixed v4/v3/v2 outlines must emit zero false ARTIFACT_UNSUPPORTED');assert.equal(graph.artifacts.find(a=>a.id==='spec-one')?.status,'verified');const v4=graph.artifacts.find(a=>a.id==='outline-v4');const v3=graph.artifacts.find(a=>a.id==='outline-v3');const v2=graph.artifacts.find(a=>a.id==='outline-v2');assert.ok(v4);assert.equal(v4.schemaVersion,4);assert.equal(v4.path,'.work-bundle/orchestration/outline/active/outline-v4.outline.yaml');assert.ok(v3);assert.equal(v3.schemaVersion,3);assert.equal(v3.path,'.work-bundle/orchestration/outline/active/outline-v3.outline.yaml');assert.ok(Array.isArray(v3.data.business_flow_outline));assert.ok(Array.isArray(v3.data.modules));assert.ok(Array.isArray(v3.data.contracts));assert.ok(v2);assert.equal(v2.schemaVersion,2);assert.equal(v2.path,'.work-bundle/orchestration/outline/active/outline-v2.outline.md');await writeFile(path,'---\n'+stringify({...specification('spec-one'),title:'Changed'})+'---\n# One');graph=await readOrchestration(root,toolkit,catalog,store);assert.equal(graph.artifacts.find(a=>a.id==='spec-one')?.title,'Changed');const outlineFamily=catalog.catalog.families.find(f=>f.name==='outline-specification')!;assert.equal(outlineFamily.schema.id,'outline-specification-v4');assert.equal(outlineFamily.representation,'yaml');assert.ok(outlineFamily.read_variants?.some(v=>v.schema.id==='outline-specification-v3'&&v.representation==='yaml'));assert.ok(outlineFamily.read_variants?.some(v=>v.schema.id==='outline-specification-v2'&&v.representation==='markdown-front-matter'));const v4Schema=JSON.parse(await readFile(join(toolkit,'references/assets/orchestration/contract/outline-specification-v4.schema.json'),'utf8'));assert.equal(v4Schema.properties.schema_version.const,4);const v3Schema=JSON.parse(await readFile(join(toolkit,'references/assets/orchestration/contract/outline-specification-v3.schema.json'),'utf8'));assert.equal(v3Schema.properties.schema_version.const,3);const v2Schema=JSON.parse(await readFile(join(toolkit,'references/assets/orchestration/contract/outline-specification-v2.schema.json'),'utf8'));assert.deepEqual(v2Schema.properties.schema_version.enum,[1,2]);}finally{await rm(root,{recursive:true,force:true})}});
test('note reachability, declared tags/relations, rule provenance and absent defect index',async()=>{const root=await mkdtemp(join(tmpdir(),'wb-index-'));try{await mkdir(join(root,'.work-bundle/knowledge/notes'),{recursive:true});await writeFile(join(root,'.work-bundle/knowledge/notes/a.md'),'---\nid: note-a\ntitle: 中文标题\nsensitivity: normal\ntags: [tag]\nrelated_notes: [note-b]\n---\nText');await writeFile(join(root,'.work-bundle/knowledge/notes/b.md'),'---\nid: note-b\ntitle: B\nsensitivity: normal\ntags: []\n---\nText');await mkdir(join(root,'rules'));await writeFile(join(root,'rules/index.yaml'),'rules:\n  - id: sample\n    path: body.md\n    applies_when: [editing]\n');await writeFile(join(root,'rules/body.md'),'Body');const store=new ContentStore();const notes=await readNotes(root,store);assert.equal(notes.notes.length,2);assert.equal(notes.notes[0].title,'中文标题');assert.deepEqual(notes.notes[1].tags,[]);assert.deepEqual(notes.notes[0].relations,[{target:'note-b',type:'related_notes'}]);const {rules}=await readRules(root,'rules/index.yaml','toolkit',store);assert.equal(rules[0].status,null);assert.equal(markDuplicateRules([...rules,{...rules[0],scope:'global'}])[0].diagnostics.length,1);assert.equal((await readDefects(root)).diagnostics[0].code,'DEFECT_INDEX_UNAVAILABLE')}finally{await rm(root,{recursive:true,force:true})}});

import { DatabaseSync } from 'node:sqlite';
import {evidenceLinks} from '../server/references.ts';
import type {Note} from '../shared/contracts.ts';
test('typed evidence requires catalog locator namespace and exact optional bindings; duplicate identities never choose a target',async()=>{
 const {catalog}=await loadCatalog(await testToolkitRoot());
 const target={...artifact('task','task-shared',{plan_id:'plan-one',phase_id:'phase-one'}),path:'one',contentRef:'1'.repeat(32)};
 const other={...target,data:{plan_id:'plan-two',phase_id:'phase-two'},path:'two',contentRef:'2'.repeat(32)};
 const root={...artifact('root-plan','plan-one',{source_spec_id:'spec-one'}),contentRef:'3'.repeat(32)};
 const admitted=[target,other,root].map(a=>({path:a.path,contentRef:a.contentRef}));
 const entries=[{type:'task',id:'task-shared',bindings:{plan:'plan-two',phase:'phase-two'},relation:'validates'},{type:'task',id:'task-shared',bindings:{plan:'plan-one'},relation:'validates'},{type:'root-plan',id:'plan-one',relation:'confirms'},{type:'root-plan',id:'plan-one',bindings:{source_spec:'spec-other'},relation:'confirms'},{type:'task',id:'task-shared',bindings:{plan:'plan-one',phase:'phase-one',state:'active'},relation:'validates'}];
 const linkFor=(rows=entries,artifacts=[target,other,root])=>evidenceLinks({schema_version:2,evidence:rows},'wb-one',catalog,artifacts,[],admitted,[]);
 const links=linkFor();assert.equal(links[0].contentRef,other.contentRef);assert.equal(links[1].contentRef,undefined);assert.equal(links[2].contentRef,root.contentRef,'semantic parent is optional when not in locator');assert.equal(links[3].contentRef,undefined);assert.equal(links[4].contentRef,undefined);
 const v3Links=evidenceLinks({schema_version:3,evidence:entries},'wb-one',catalog,[target,other,root],[],admitted,[]);
 assert.equal(v3Links[0].contentRef,other.contentRef,'note-contract-v3 resolves typed catalog artifact evidence');
 assert.equal(v3Links[2].contentRef,root.contentRef,'note-contract-v3 resolves optional-parent catalog artifact evidence');
 assert.equal(linkFor([entries[0]],[target,other,{...other,path:'duplicate'}])[0].contentRef,undefined);
 const malformed=[{...entries[0],path:'one'},{...entries[0],extra:true},{...entries[0],bindings:{plan:'plan-two',phase:'phase-two',unknown:'value'}},{...entries[0],relation:'accepts'},{...entries[0],id:'../task-shared'},{...entries[0],type:'plan'}];
 for(const entry of malformed)assert.equal(linkFor([entry] as typeof entries)[0].contentRef,undefined);
 assert.equal(evidenceLinks({schema_version:2,evidence:[entries[0]]},'wb-one',undefined,[target,other],[],admitted,[])[0].contentRef,undefined);
});
test('canonical note IDs, historical paths, unsupported versions and file metadata stay bounded to independent admission',async()=>{
 const {catalog}=await loadCatalog(await testToolkitRoot());
 const note:Note={id:'note-one',title:'One',path:'notes/one.md',metadata:{id:'note-one'},status:null,tags:['kept'],relations:[],contentRef:'n'};
 const file={path:'member/source.ts',contentRef:'file'},admitted=[{path:note.path,contentRef:note.contentRef},file];
 const linkFor=(entry:unknown,notes=[note],version:unknown=2)=>evidenceLinks({schema_version:version,evidence:[entry]},'wb-one',catalog,[],notes,admitted,[file]);
 const ref={type:'source_note',id:'note-one',relation:'derives_from'};
 assert.equal(linkFor(ref)[0].contentRef,'n');assert.equal(linkFor(ref,[note,{...note,path:'notes/dupe.md'}])[0].contentRef,undefined);
 assert.equal(linkFor(ref,[{...note,metadata:{}}])[0].contentRef,undefined,'historical display ID is not canonical metadata');assert.equal(linkFor(ref,[])[0].contentRef,undefined,'excluded notes cannot act');
 assert.equal(linkFor({type:'source_code',path:file.path,relation:'implements'})[0].contentRef,'file');
 for(const type of ['deployment_record','delivery_record','runtime_observation'])assert.equal(linkFor({type,path:file.path,relation:'observes'})[0].contentRef,'file');
 for(const path of ['member/undeclared.ts','credentials/credentials.yaml',note.path,'.work-bundle/orchestration/spec/active/spec-one.spec.md'])assert.equal(linkFor({type:'source_code',path,relation:'implements'})[0].contentRef,undefined,path);
 const legacy={type:'specification',path:'.work-bundle/orchestration/spec/active/spec-one.spec.md',relation:'confirms'};
 for(const version of [undefined,1,2,3]){const link=linkFor(legacy,[note],version)[0];assert.match(link.label,/spec-one/);assert.ok(link.reason);assert.equal(link.contentRef,undefined);}
 assert.equal(linkFor(ref,[note],1)[0].contentRef,undefined);
 assert.equal(linkFor(ref,[note],3)[0].contentRef,'n','note-contract-v3 admits typed source_note evidence');
 assert.equal(linkFor({type:'source_code',path:file.path,relation:'implements'},[note],3)[0].contentRef,'file','note-contract-v3 admits file evidence');
 assert.equal(evidenceLinks({schema_version:3,embedding:{include:true},evidence:[ref]},'wb-one',catalog,[],[note],admitted,[file])[0].contentRef,'n','note-contract-v3 without embedding.chunk_strategy resolves typed evidence cleanly');
 for(const version of [4,null,'2','3',0]){const link=linkFor({type:'source_code',path:file.path,relation:'implements'},[note],version)[0];assert.equal(link.contentRef,undefined);assert.match(link.reason!,/Unsupported/);}
 assert.equal(evidenceLinks({evidence:[ref]},'wb-one',catalog,[],[note],admitted,[file])[0].contentRef,undefined,'only absent version defaults to historical v1');
 assert.deepEqual(evidenceLinks({evidence:[]},'wb-one',catalog,[],[note],admitted,[file]),[],'removed references do not persist');
 assert.ok(evidenceLinks({schema_version:2,evidence:{}},'wb-one',catalog,[],[],[],[])[0].reason);
});
import { readInvocations } from '../server/invocations.ts';
test('invocations exclude non-numeric durations and malformed safe diagnostics without changing database bytes',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-usage-'));try{await mkdir(join(root,'usage'));const path=join(root,'usage/invocations.sqlite3');const db=new DatabaseSync(path);db.exec('PRAGMA user_version=2; CREATE TABLE invocation(started_at_utc TEXT,surface TEXT,command TEXT,duration_ms,state TEXT,failure_diagnostic_json TEXT)');
 const insert=db.prepare('INSERT INTO invocation VALUES(?,?,?,?,?,?)');
 insert.run('2026-10-01T00:00:00Z','cli','read',10,'completed',null);insert.run('2026-10-02T00:00:00Z','cli','read',30,'failed',JSON.stringify({version:1,code:'KNOWN_ERROR',message:'原样\nmessage'}));insert.run('2026-10-03T00:00:00Z','mcp','read','wrong','failed',JSON.stringify({version:1,code:42,message:'x'.repeat(2049)}));insert.run('2026-10-04T00:00:00Z','mcp','read',null,'failed',JSON.stringify({version:'1',code:'WRONG',message:'untrusted'}));db.close();
 const before=await readFile(path);const out=await readInvocations(root);assert.equal(out.state,'available');assert.deepEqual(out.latency,[{surface:'cli',command:'read',samples:2,medianMs:20},{surface:'mcp',command:'read',samples:0,medianMs:null}]);assert.deepEqual(out.failures.map(r=>[r.code,r.message]),[[null,null],[null,null],['KNOWN_ERROR','原样\nmessage']]);assert.deepEqual(await readFile(path),before);
 await writeFile(path+'-wal','synthetic-active-WAL');assert.equal((await readInvocations(root)).state,'unavailable');assert.deepEqual(await readFile(path),before);
 }finally{await rm(root,{recursive:true,force:true})}
});

import { outline,outlineStage,plan,phase,task,taskPlanSemantic } from './fixtures.ts';
import { planningProgress } from '../server/planning.ts';
test('repository-relative declarations resolve only one safe bound file and preserve explicit member ownership',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-relative-files-'));
 try{
  const write=async(path:string,text:string)=>{await mkdir(join(root,path,'..'),{recursive:true});await writeFile(join(root,path),text);};
  await write('one/apps/source.ts','export const owner="one";');await write('two/apps/source.ts','export const owner="two";');await write('one/apps/unique.ts','export const unique=1;');await write('one/shared.ts','member');await write('shared.ts','workspace');
  const p='.work-bundle/orchestration/plan/active/plan-files/phase-files/task-files.task.yaml';
  await write(p,stringify({...task('task-files','plan-files','phase-files',1,['apps/unique.ts','apps/source.ts','one/apps/source.ts','two/apps/missing.ts','shared.ts','credentials/credentials.yaml']),target_files:['apps/unique.ts']}));
  const store=new ContentStore();const toolkit=await testToolkitRoot();const graph=await readOrchestration(root,toolkit,await loadCatalog(toolkit),store,[{id:'one',root:join(root,'one'),prefix:'one'},{id:'two',root:join(root,'two'),prefix:'two'}]);
  const refs=graph.artifacts.find(a=>a.id==='task-files')!.references;const unique=refs.find(r=>r.label==='apps/unique.ts')!;assert.ok(unique.contentRef);assert.equal(unique.sourceScope,'one');assert.equal((await store.get(unique.contentRef!)).repositoryId,'one');
  assert.ok(refs.find(r=>r.label==='one/apps/source.ts')!.contentRef);
  for(const path of ['apps/source.ts','two/apps/missing.ts','shared.ts','credentials/credentials.yaml'])assert.equal(refs.find(r=>r.label===path)!.contentRef,undefined,path);
 }finally{await rm(root,{recursive:true,force:true});}
});
import { aggregateTaskTiming,recordedTimestamp,buildTimelines } from '../server/orchestration.ts';
import { SnapshotReader, resolveKnowledgeLanguage } from '../server/registry.ts';
test('catalog resolution stays bound to each internal snapshot and bootstrap failure has no catalog fallback',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-catalog-context-')),config=join(root,'config');
 const write=async(path:string,data:unknown)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,stringify(data))};
 try{
  await write(join(root,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id:'wb-one',slug:'One',mode:'single-repository'},source_repositories:[]});
  await write(join(config,'bootstrap.yaml'),{work_bundle_root:await testToolkitRoot(),project_registry:'$work_bundle_config_root/registry/projects.yaml'});
  await write(join(config,'registry/projects.yaml'),{projects:[],device_bindings:{'wb-one':{workspace_root:root}}});
  const reader=new SnapshotReader({configRoot:config,allowedWorkspaceIds:['wb-one'],deviceBoundOnly:true}),first=await reader.snapshot();
  const catalog=reader.catalogFor(first);assert.ok(catalog?.families.some(f=>f.name==='task'&&f.locator.variables.includes('phase')));
  assert.deepEqual(Object.keys(first.contracts.families.find(f=>f.family==='task')!).sort(),['family','schema'],'internal catalog does not expand public snapshot transport');
  await write(join(config,'bootstrap.yaml'),{work_bundle_root:join(root,'absent')});const failed=await reader.snapshot();
  assert.equal(reader.catalogFor(failed),undefined);assert.equal(failed.contracts.catalog,'unavailable');assert.equal(reader.catalogFor(first),catalog,'earlier snapshot retains its own catalog context');assert.notEqual(reader.storeFor(first),reader.storeFor(failed));
 }finally{await rm(root,{recursive:true,force:true})}
});
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ExecutionInterval, RecordedTimestamp } from '../shared/contracts.ts';
test('normalized task-bound interval union preserves field/timezone meaning and missing/date-only/partial evidence',()=>{
 const stamp=(value:string,field:string)=>recordedTimestamp(value,field,field==='start'?'Execution start':'Execution end','explicit synthetic task-bound observation')!;
 const interval=(start:string,end:string|null,extra:Partial<ExecutionInterval>={}):ExecutionInterval=>({taskId:'task-one',planId:'plan-one',source:'fixture observation',start:stamp(start,'start'),end:end?stamp(end,'end'):null,completeness:end?'complete':'partial',...extra});
 const metadata=recordedTimestamp('2026-10-01','date_created','Task creation date','task/one')!;
 const missing=aggregateTaskTiming('task-one','plan-one',[],[metadata]);assert.equal(missing.totalMs,null);assert.equal(missing.state,'unavailable');assert.equal(missing.timestamps[0].field,'date_created');assert.equal(missing.timestamps[0].precision,'date');assert.equal(missing.timestamps[0].timezone,null);assert.equal(missing.timestamps[0].meaning,'Task creation date');
 const intervals=[interval('2026-10-01T09:00:00+08:00','2026-10-01T09:00:10+08:00'),interval('2026-10-01T01:00:05Z','2026-10-01T01:00:20Z'),interval('2026-10-01T01:00:00Z','2026-10-01T02:00:00Z',{taskId:'task-other'})];const complete=aggregateTaskTiming('task-one','plan-one',intervals,[metadata]);assert.equal(complete.totalMs,20000);assert.equal(complete.state,'available');assert.equal(complete.intervals.length,2);assert.equal(complete.timestamps[1].timezone,'+08:00');assert.equal(complete.timestamps[1].field,'start');
 const partial=aggregateTaskTiming('task-one','plan-one',[...intervals,interval('2026-10-01T01:00:30Z',null)]);assert.equal(partial.totalMs,20000);assert.equal(partial.state,'partial');
 const nozone=aggregateTaskTiming('task-one','plan-one',[interval('2026-10-01T01:00:00','2026-10-01T01:00:10')]);assert.equal(nozone.totalMs,null);assert.equal(nozone.state,'partial');assert.equal(nozone.timestamps[0].timezone,null);
 const date=aggregateTaskTiming('task-one','plan-one',[interval('2026-10-01','2026-10-02')]);assert.equal(date.totalMs,null);assert.equal(date.timestamps[0].precision,'date');
});
test('schema-backed canonical ordinary/v1/v2 full/lightweight families, task categories, counts and changed snapshot use explicit sources',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-workspace-'));const config=await mkdtemp(join(tmpdir(),'wb-config-'));const home=await mkdtemp(join(tmpdir(),'wb-home-'));const toolkit=await testToolkitRoot();const write=async(path:string,text:string)=>{await mkdir(join(root,path,'..'),{recursive:true});await writeFile(join(root,path),text)};const yaml=async(path:string,data:unknown)=>write(path,stringify(data));const md=async(path:string,data:unknown)=>write(path,'---\n'+stringify(data)+'---\n# Example');
 try{
  await mkdir(join(root,'member'));await write('member/source.ts','export const initial=1;');const exec=promisify(execFile);const git=async(...args:string[])=>(await exec('git',['--no-optional-locks','-C',join(root,'member'),...args],{env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_AUTHOR_DATE:'2026-10-05T00:00:00Z',GIT_COMMITTER_DATE:'2026-10-05T00:00:00Z'}})).stdout.trim();await git('init','-q');await git('config','user.name','Fixture');await git('config','user.email','fixture@example.invalid');await git('add','source.ts');await git('commit','-qm','Known fixture commit');const head=await git('rev-parse','HEAD');
  await yaml('.work-bundle/project.yaml',{metadata_version:4,workspace:{id:'fixture-workspace',slug:'Fixture',mode:'multi-repository'},source_repositories:[{id:'member',workspace_binding:{type:'member',name:'member'}}]});
  await write('.work-bundle/rules/index.yaml','rules:\n  - id: duplicate\n    path: body.md\n    applies_when: [example]\n');await write('.work-bundle/rules/body.md','Rule');
  await write('.work-bundle/knowledge/notes/note.md','---\nid: note-one\ntitle: Fixture note\nsensitivity: normal\ntags: []\n---\nText');
  const specPath='.work-bundle/orchestration/spec/active/spec-one.spec.md';await md(specPath,specification('spec-one'));await md('.work-bundle/orchestration/spec/archived/spec-old.spec.md',specification('spec-old'));await md('.work-bundle/orchestration/spec/active/spec-light.spec.md',specification('spec-light'));await md('.work-bundle/orchestration/spec/active/spec-full.spec.md',{...specification('spec-full'),status:'superseded'});await md('.work-bundle/orchestration/spec/active/spec-standalone.spec.md',specification('spec-standalone'));
  await md('.work-bundle/orchestration/outline/active/outline-v1.outline.md',outline('outline-v1',1,[outlineStage('stage-one','spec-one')]));await md('.work-bundle/orchestration/outline/active/outline-v2.outline.md',outline('outline-v2',2,[outlineStage('stage-full','spec-full',{execution_path:'full'}),outlineStage('stage-light','spec-light',{execution_path:'lightweight'}),outlineStage('stage-missing','spec-missing',{execution_path:'full'})]));
  const planPath='.work-bundle/orchestration/plan/active/plan-one.plan.yaml';const phasePath='.work-bundle/orchestration/plan/active/plan-one/phase-one.phase.yaml';const taskPath='.work-bundle/orchestration/plan/active/plan-one/phase-one/task-one.task.yaml';await yaml(planPath,plan('plan-one','spec-one'));await yaml(phasePath,phase('phase-one','plan-one',1,['task-one']));await yaml(taskPath,task('task-one','plan-one','phase-one',1,['.work-bundle/knowledge/notes/note.md','member/source.ts','member/missing.ts',specPath]));
  await mkdir(join(config,'registry'));await mkdir(join(config,'rules'));await writeFile(join(config,'bootstrap.yaml'),stringify({work_bundle_root:toolkit,project_registry:'$work_bundle_config_root/registry/projects.yaml'}));await writeFile(join(config,'registry/projects.yaml'),stringify({projects:[{slug:'unavailable',workspace_root:join(root,'absent')}],device_bindings:{'fixture-workspace':{workspace_root:root,repositories:{member:{project_root:join(root,'member')}}}}}));await writeFile(join(config,'rules/index.yaml'),'rules:\n  - id: duplicate\n    path: body.md\n');await writeFile(join(config,'rules/body.md'),'Rule');
  const reader=new SnapshotReader({configRoot:config,homeDir:home,ttlMs:0});const first=await reader.snapshot();const workspace=first.workspaces.find(w=>w.available)!;assert.ok(workspace);assert.equal(first.workspaces.find(w=>!w.available)?.reason,'Workspace metadata unavailable, unsupported, or inconsistent with device binding');assert.deepEqual(workspace.specificationCounts,{active:5,archived:1,superseded:1,total:7});assert.equal(workspace.counts.notes,1);assert.equal(workspace.counts.skills,0);assert.equal(workspace.latestCommit?.repositoryId,'member');assert.equal(workspace.latestCommit?.id,head);assert.deepEqual(workspace.activity,[{date:'2026-10-01',count:7}]);assert.ok(workspace.rules.find(r=>r.id==='duplicate')?.diagnostics.includes('Duplicate rule identity across visible scopes'));assert.equal(first.invocations.state,'unavailable');
  assert.ok(workspace.unresolved.some(r=>r.targetId==='spec-missing'));assert.equal(workspace.timelines.length,1);const timelineTask=workspace.timelines[0].phases[0].tasks[0];assert.equal(timelineTask.timing.totalMs,null);assert.deepEqual(timelineTask.categories.map(c=>c.kind),['artifacts','knowledge','project-files']);assert.ok(timelineTask.categories[0].items.some(i=>i.type==='specification'));assert.equal(timelineTask.categories[1].items[0].type,'note');assert.ok(timelineTask.categories[2].items.some(i=>i.path==='member/missing.ts'&&i.availability==='unavailable'));const source=timelineTask.categories[2].items.find(i=>i.path==='member/source.ts')!;assert.equal(source.sourceScope,'member');assert.equal((await reader.store.get(source.contentRef!)).repositoryId,'member');
  assert.ok(!workspace.timelines.some(p=>p.specificationId==='spec-light'));assert.equal(workspace.specifications.find(a=>a.id==='spec-standalone')?.status,'verified');
  await writeFile(join(config,'rules/index.yaml'),'missing_rules: []');const changed=await reader.snapshot();assert.notEqual(changed.revision,first.revision);assert.equal(changed.workspaces.find(w=>w.available)?.counts.rules,null);assert.ok(changed.diagnostics.some(d=>d.code==='RULE_INDEX_UNAVAILABLE'));const missingRules=await readRules(root,'absent/index.yaml','workspace',new ContentStore());assert.equal(missingRules.available,false);assert.equal(missingRules.diagnostics[0].code,'RULE_INDEX_UNAVAILABLE');
 }finally{await rm(root,{recursive:true,force:true});await rm(config,{recursive:true,force:true});await rm(home,{recursive:true,force:true})}
});

test('current catalog relations expose positive explicit evidence families only on their exact owning task',async()=>{
 const loaded=await loadCatalog(await testToolkitRoot());
 const root=artifact('specification','spec-one');const p=artifact('root-plan','plan-one',{source_spec_id:'spec-one',phase_index:[{id:'phase-one',order:1}]});const ph=artifact('phase','phase-one',{plan_id:'plan-one',order:1,task_index:[{id:'task-one',order:1},{id:'task-two',order:2},{id:'task-missing',order:3}]});
 const one=artifact('task','task-one',{plan_id:'plan-one',phase_id:'phase-one',order:1,date_created:'2026-10-01',last_updated:'2026-10-02'});const two=artifact('task','task-two',{plan_id:'plan-one',phase_id:'phase-one',order:2});one.contentRef='one';one.references=[{label:'.work-bundle/knowledge/notes/one.md',kind:'note',sourceScope:'workspace',contentRef:'note'},{label:'member/source.ts',kind:'project-file',sourceScope:'member',contentRef:'source'},{label:'member/missing.ts',kind:'project-file',sourceScope:'member',reason:'Unavailable'}];
 const result=artifact('executor-result','result-one',{plan_id:'plan-one',task_id:'task-one',__digest:'result-sha'});result.contentRef='result';const review=artifact('implementation-review','review-one',{plan_id:'plan-one',task_id:'task-one',specification_id:'spec-one',__digest:'review-sha'});review.contentRef='review';const accepted=artifact('accepted-task-result','accepted-one',{plan_id:'plan-one',task_id:'task-one',executor_result:{id:'result-one',sha256:'result-sha'},implementation_review:{id:'review-one',sha256:'review-sha'}});accepted.contentRef='accepted';const other=artifact('executor-result','result-two',{plan_id:'plan-one',task_id:'task-two'});other.contentRef='other';
 const rows=[root,p,ph,one,two,result,review,accepted,other];const graph=buildRelationships(rows,loaded.catalog);assert.ok(graph.relationships.some(r=>r.source===accepted.path&&r.target===result.path&&r.field==='executor_result'));assert.ok(graph.relationships.some(r=>r.source===accepted.path&&r.target===review.path&&r.field==='implementation_review'));assert.ok(graph.unresolved.some(r=>r.targetId==='task-missing'));
 const timeline=buildTimelines(rows,graph.relationships);assert.deepEqual(timeline[0].phases[0].tasks.map(t=>t.id),['task-one','task-two']);const categories=timeline[0].phases[0].tasks[0].categories;assert.deepEqual(categories[0].items.map(i=>i.type),['executor-result','implementation-review','accepted-task-result']);assert.ok(!categories[0].items.some(i=>i.id==='result-two'));assert.equal(categories[1].items[0].sourceScope,'workspace');assert.equal(categories[2].items[1].availability,'unavailable');assert.equal(timeline[0].phases[0].tasks[0].timing.timestamps[1].field,'last_updated');
});

test('toolkit-rendered empty rule index is known empty; absent index remains unavailable',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-empty-rules-'));try{await writeFile(join(root,'index.yaml'),'rules:\n');const read=await readRules(root,'index.yaml','workspace',new ContentStore());assert.equal(read.available,true);assert.deepEqual(read.rules,[]);assert.deepEqual(read.diagnostics,[]);assert.equal((await readRules(root,'missing.yaml','workspace',new ContentStore())).available,false);}finally{await rm(root,{recursive:true,force:true})}
});

import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
test('declared related-note body links and paths normalize/deduplicate without reading excluded targets or confidential bodies',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-note-relations-'));const write=async(path:string,text:string)=>{await mkdir(join(root,path,'..'),{recursive:true});await writeFile(join(root,path),text)};
 const base='.work-bundle/knowledge/notes';const secretPath=join(root,base,'secret.md');const protectedPath=join(root,'credentials/credentials.yaml');const header='---\nid: note-secret\ntitle: Confidential\nsensitivity: confidential\n---\n';
 try{
  await write(base+'/team/a.md','---\nid: note-a\ntitle: A\nsensitivity: normal\ntags: [shared]\nrelated_notes: [notes/team/b.md, note-b, note-dupe]\n---\n## Other section\n- [E](../e.md)\n```md\n## Related Notes\n- [E](../e.md)\n```\n<!--\n## Related Notes\n- [E](../e.md)\n-->\n## Context\n### Related Notes\n- [B](b.md)\n- `note-b`\n- note-b\n#### Details\n- [C](../other/c.md)\n- `note-c`\n- [note-e](missing.md)\n- [Secret](../secret.md)\n- [Protected](../../../../credentials/credentials.yaml)\n- [External](https://example.invalid/note-e)\nA prose mention of note-e is not a declared relation.\n- prose mentioning note-e is not an ID declaration\n```md\n- [E](../e.md)\n```\n<!-- - [E](../e.md) -->\n### Next section\n- [E](../e.md)\n');
  for(const [p,id] of [['team/b.md','note-b'],['other/c.md','note-c'],['e.md','note-e'],['dup/one.md','note-dupe'],['dup/two.md','note-dupe']])await write(base+'/'+p,'---\nid: '+id+'\ntitle: '+id+'\nsensitivity: normal\ntags: [shared]\n---\nBody');
  await write(base+'/secret.md',header+'SYNTHETIC_CONFIDENTIAL_BODY_CANARY\n## Related Notes\n- note-e');await write('credentials/credentials.yaml','SYNTHETIC_PROTECTED_TARGET_CANARY');
  const secretPhysical=fs.realpathSync(secretPath),protectedPhysical=fs.realpathSync(protectedPath);const originalOpen=fs.openSync,originalRead=fs.readSync;const paths=new Map<number,string>();let confidentialBytes=0,protectedOpens=0;fs.openSync=((...args:any[])=>{if(String(args[0])===protectedPhysical)protectedOpens++;const fd=(originalOpen as any)(...args);paths.set(fd,String(args[0]));return fd}) as typeof fs.openSync;fs.readSync=((...args:any[])=>{const n=(originalRead as any)(...args);if(paths.get(args[0])===secretPhysical)confidentialBytes+=n;return n}) as typeof fs.readSync;syncBuiltinESMExports();
  let result:Awaited<ReturnType<typeof readNotes>>;try{result=await readNotes(root,new ContentStore())}finally{fs.openSync=originalOpen;fs.readSync=originalRead;syncBuiltinESMExports()}
  const source=result.notes.find(n=>n.id==='note-a')!;assert.deepEqual(source.relations,[{target:'note-b',type:'related_notes'},{target:'note-c',type:'related_notes'}]);assert.deepEqual(source.metadata.related_notes,['notes/team/b.md','note-b','note-dupe'],'canonical source metadata is unchanged');assert.ok(result.diagnostics.some(d=>d.code==='NOTE_REFERENCE_UNAVAILABLE'&&d.source===source.path));assert.ok(!result.notes.some(n=>n.id==='note-secret'));assert.equal(confidentialBytes,Buffer.byteLength(header),'confidential source body never read');assert.equal(protectedOpens,0,'linked protected target never opened');assert.ok(!JSON.stringify(result).includes('SYNTHETIC_CONFIDENTIAL_BODY_CANARY'));assert.ok(!JSON.stringify(result).includes('SYNTHETIC_PROTECTED_TARGET_CANARY'));
 }finally{await rm(root,{recursive:true,force:true})}
});

test('invocation medians take middle values and ranges filter instants inclusively across stored formats while activity stays unfiltered',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-invocation-range-'));try{await mkdir(join(root,'usage'));const path=join(root,'usage/invocations.sqlite3');const db=new DatabaseSync(path);db.exec('PRAGMA user_version=2; CREATE TABLE invocation(started_at_utc TEXT,surface TEXT,command TEXT,duration_ms,state TEXT,failure_diagnostic_json TEXT)');const insert=db.prepare('INSERT INTO invocation VALUES(?,?,?,?,?,?)');
 insert.run('2026-10-01T00:00:00.000000+00:00','cli','a',10,'completed',null);insert.run('2026-10-01T12:00:00Z','cli','a',20,'completed',null);insert.run('2026-10-02T00:00:00+00:00','cli','a',900,'failed',null);insert.run('2026-10-02T00:00:00.500+00:00','mcp','b',10,'completed',null);insert.run('2026-10-03T00:00:00Z','mcp','b',30,'completed',null);insert.run('2026-10-03T00:00:00Z','mcp','c','wrong','completed',null);db.close();const before=await readFile(path);
 const full=await readInvocations(root);assert.deepEqual(full.latency,[{surface:'cli',command:'a',samples:3,medianMs:20},{surface:'mcp',command:'b',samples:2,medianMs:20},{surface:'mcp',command:'c',samples:0,medianMs:null}],'odd [10,20,900] and even [10,30] medians grouped by (surface, command)');assert.deepEqual(full.overall,{samples:5,medianMs:20});assert.equal(full.range,null);
 const activity=[{date:'2026-10-01',count:2},{date:'2026-10-02',count:2},{date:'2026-10-03',count:2}];assert.deepEqual(full.activity,activity);assert.match(full.aggregation,/Median of finite non-negative numeric duration_ms/);
 const ranged=await readInvocations(root,undefined,{from:'2026-10-01T12:00:00Z',to:'2026-10-02T00:00:00Z'});assert.deepEqual(ranged.latency,[{surface:'cli',command:'a',samples:2,medianMs:460}],'inclusive bounds match +00:00 and Z forms of one instant');assert.deepEqual(ranged.frequency,[{surface:'cli',command:'a',count:2}]);assert.deepEqual(ranged.overall,{samples:2,medianMs:460});assert.equal(ranged.failures.length,1);
 assert.deepEqual(ranged.window,{from:'2026-10-01T12:00:00Z',to:'2026-10-02T00:00:00Z'});assert.deepEqual(ranged.activity,activity,'activity ignores the range');assert.deepEqual(ranged.range,{from:'2026-10-01T12:00:00Z',to:'2026-10-02T00:00:00Z'});assert.match(ranged.aggregation,/from 2026-10-01T12:00:00Z to 2026-10-02T00:00:00Z inclusive/);
 assert.deepEqual((await readInvocations(root,undefined,{from:'2026-10-02T00:00:00.500Z',to:'2026-10-02T00:00:00.500Z'})).latency,[{surface:'mcp',command:'b',samples:1,medianMs:10}],'millisecond bounds');
 assert.deepEqual((await readInvocations(root,undefined,{from:'2026-11-01T00:00:00Z',to:'2026-11-02T00:00:00Z'})).overall,{samples:0,medianMs:null});
 for(const [from,to] of [['2026-10-02T00:00:00Z','2026-10-01T00:00:00Z'],['2026-02-30T00:00:00Z','2026-03-01T00:00:00Z'],['2026-10-01 00:00:00','2026-10-02T00:00:00Z'],['2026-10-01T00:00:00+00:00','2026-10-02T00:00:00Z'],["2026-10-01T00:00:00Z' OR 1=1 --",'2026-10-02T00:00:00Z']])await assert.rejects(()=>readInvocations(root,undefined,{from,to}),/INVALID_RANGE/);
 assert.deepEqual(await readFile(path),before);
 }finally{await rm(root,{recursive:true,force:true})}
});
test('invocation window extrema use chronological order across same-second timestamp spellings',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-invocation-extrema-'));
 try{
  await mkdir(join(root,'usage'));const db=new DatabaseSync(join(root,'usage/invocations.sqlite3'));
  db.exec('PRAGMA user_version=2; CREATE TABLE invocation(started_at_utc TEXT,surface TEXT,command TEXT,duration_ms,state TEXT,failure_diagnostic_json TEXT)');
  const insert=db.prepare('INSERT INTO invocation VALUES(?,?,?,?,?,?)');
  for(const instant of ['2026-10-02T00:00:00Z','2026-10-02T00:00:00.500Z','2026-10-02T00:00:00.250000+00:00'])insert.run(instant,'cli','read',10,'completed',null);
  db.close();
  assert.deepEqual((await readInvocations(root)).window,{from:'2026-10-02T00:00:00Z',to:'2026-10-02T00:00:00.500Z'});
 }finally{await rm(root,{recursive:true,force:true});}
});
test('selected invocation rows are filtered before aggregates and preserve quoted exact roots; browser default is global',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-invocation-scope-'));try{await mkdir(join(root,'usage'));const db=new DatabaseSync(join(root,'usage/invocations.sqlite3'));db.exec('PRAGMA user_version=2; CREATE TABLE invocation(workspace_root TEXT,started_at_utc TEXT,surface TEXT,command TEXT,duration_ms,state TEXT,failure_diagnostic_json TEXT)');const insert=db.prepare('INSERT INTO invocation VALUES(?,?,?,?,?,?,?)');const a="/synthetic/A'quoted",b='/synthetic/B';
 insert.run(a,'2026-10-01T00:00:00Z','cli','read',10,'completed',null);insert.run(a,'2026-10-02T00:00:00Z','cli','read',30,'failed',JSON.stringify({version:1,code:'A',message:'literal\nA'}));insert.run(b,'2026-10-09T00:00:00Z','mcp','read',900,'failed',JSON.stringify({version:1,code:'B',message:'B only'}));db.close();
 const selected=await readInvocations(root,a);assert.deepEqual(selected.window,{from:'2026-10-01T00:00:00Z',to:'2026-10-02T00:00:00Z'});assert.deepEqual(selected.frequency,[{surface:'cli',command:'read',count:2}]);assert.deepEqual(selected.latency,[{surface:'cli',command:'read',samples:2,medianMs:20}]);assert.equal(selected.failures[0].code,'A');assert.equal(selected.failures.length,1);assert.equal((await readInvocations(root,b)).latency[0].medianMs,900);assert.deepEqual((await readInvocations(root,'unknown')).frequency,[]);const global=await readInvocations(root);assert.deepEqual(global.latency,[{surface:'cli',command:'read',samples:2,medianMs:20},{surface:'mcp',command:'read',samples:1,medianMs:900}],'same command across distinct surfaces remains separated');assert.equal(global.failures.length,2);assert.match(global.aggregation,/global/i);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('reader grant excludes ungranted source reads and cache registration before projection',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-reader-scope-')),config=join(root,'config'),a=join(root,'A'),b=join(root,'B');const write=async(p:string,v:unknown)=>{await mkdir(join(p,'..'),{recursive:true});await writeFile(p,stringify(v))};try{for(const [id,p] of [['wb-a',a],['wb-b',b]])await write(join(p,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id,slug:id,mode:'single-repository'},source_repositories:[]});await write(join(config,'bootstrap.yaml'),{work_bundle_root:await testToolkitRoot(),project_registry:'$work_bundle_config_root/registry/projects.yaml'});await write(join(config,'registry/projects.yaml'),{device_bindings:{'wb-a':{workspace_root:a},'wb-b':{workspace_root:b}},projects:[]});
 const original=fs.openSync;let forbidden=0;fs.openSync=((...args:any[])=>{if(String(args[0]).startsWith(b+'/'))forbidden++;return (original as any)(...args)}) as typeof fs.openSync;syncBuiltinESMExports();let snapshot;try{snapshot=await new SnapshotReader({configRoot:config,allowedWorkspaceIds:['wb-a']}).snapshot()}finally{fs.openSync=original;syncBuiltinESMExports()}assert.deepEqual(snapshot.workspaces.map(w=>w.id),['wb-a']);assert.equal(forbidden,0);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('schema-backed accepted v3 endpoint consumer keeps legacy unavailable and exact task association',async()=>{const root=await mkdtemp(join(tmpdir(),'wb-accepted-consumer-'));const write=async(path:string,data:unknown)=>{await mkdir(join(root,path,'..'),{recursive:true});await writeFile(join(root,path),stringify(data))};try{const toolkit=await testToolkitRoot(),catalog=await loadCatalog(toolkit);await mkdir(join(root,'.work-bundle/orchestration/spec/active'),{recursive:true});await writeFile(join(root,'.work-bundle/orchestration/spec/active/spec-one.spec.md'),'---\n'+stringify(specification('spec-one'))+'---\nSpec');await write('.work-bundle/orchestration/plan/active/plan-one.plan.yaml',plan('plan-one','spec-one'));await write('.work-bundle/orchestration/plan/active/plan-one/phase-one.phase.yaml',phase('phase-one','plan-one',1,['task-one']));await write('.work-bundle/orchestration/plan/active/plan-one/phase-one/task-one.task.yaml',task('task-one','plan-one','phase-one',1));const path='.work-bundle/orchestration/result/accepted/active/plan-one/task-one/accepted-one.accepted-task-result.yaml';const sha='a'.repeat(64);const result={artifact_type:'accepted-task-result',schema_version:3,id:'accepted-one',plan_id:'plan-one',task_id:'task-one',authority_identity:{id:'plan-one',sha256:sha},product_identity:{kind:'worktree',sha256:sha},product_sha256:sha,executor_result:{id:'result-one',sha256:sha},implementation_review:null,validation_outcomes:[],unresolved_material_defects:[],knowledge_disposition:{action:'none',reason:'Synthetic'},knowledge_action:'none',date_created:'2026-10-01',last_updated:'2026-10-01',started_at:'2026-10-01T00:00:00+00:00',accepted_at:'2026-10-01T00:00:04Z'};await write(path,result);let graph=await readOrchestration(root,toolkit,catalog,new ContentStore());assert.ok(graph.artifacts.some(a=>a.family==='accepted-task-result'));assert.equal(buildTimelines(graph.artifacts,graph.relationships)[0].phases[0].tasks[0].elapsedEstimate?.totalMs,4000);const {started_at,accepted_at,...legacy}=result;await write(path,{...legacy,schema_version:2});graph=await readOrchestration(root,toolkit,catalog,new ContentStore());assert.equal(buildTimelines(graph.artifacts,graph.relationships)[0].phases[0].tasks[0].elapsedEstimate?.state,'unavailable');await write(path,{...result,started_at:'2026-10-01'});graph=await readOrchestration(root,toolkit,catalog,new ContentStore());assert.ok(!graph.artifacts.some(a=>a.family==='accepted-task-result'));}finally{await rm(root,{recursive:true,force:true})}});

test('rootless portable names, aliases and canonical slugs reconcile uniquely with bound workspaces; unbound and ambiguous rows remain visible',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-registry-reconcile-'));const config=join(root,'config'),a=join(root,'a'),b=join(root,'b'),dummy=join(root,'dummy');const write=async(path:string,data:unknown)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,stringify(data))};try{await write(join(a,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id:'wb-a',slug:'canonical-a',mode:'single-repository'},source_repositories:[]});await write(join(b,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id:'wb-b',slug:'canonical-b',mode:'single-repository'},source_repositories:[]});await write(join(dummy,'.work-bundle/project.yaml'),{metadata_version:3});await write(join(config,'bootstrap.yaml'),{work_bundle_root:await testToolkitRoot(),project_registry:'$work_bundle_config_root/registry/projects.yaml'});await write(join(config,'registry/projects.yaml'),{device_bindings:{'wb-a':{workspace_root:a,slug:'Brewery KPI Workspace',aliases:['binding-alias','Shared display']},'wb-b':{workspace_root:b,name:'Other Workspace',aliases:['Shared display']}},projects:[{slug:'brewery-kpi-workspace',name:'Brewery KPI Workspace'},{slug:'alias-portable',aliases:['binding-alias']},{slug:'canonical-a'},{slug:'exact-id',workspace_id:'wb-a'},{slug:'unbound',name:'Unbound'},{slug:'dummy',workspace_root:dummy},{slug:'ambiguous',name:'Shared display'}]});const snapshot=await new SnapshotReader({configRoot:config,ttlMs:0}).snapshot();assert.deepEqual(snapshot.workspaces.map(w=>w.id),['wb-a','wb-b','unbound','dummy','ambiguous']);assert.equal(snapshot.workspaces.find(w=>w.id==='ambiguous')?.reason,'Workspace registry identity ambiguous');assert.equal(snapshot.workspaces.find(w=>w.id==='dummy')?.available,false);
 const originalOpen=fs.openSync;let denied=0;fs.openSync=((...args:any[])=>{if(String(args[0]).startsWith(b+'/'))denied++;return (originalOpen as any)(...args)}) as typeof fs.openSync;syncBuiltinESMExports();try{const scoped=await new SnapshotReader({configRoot:config,ttlMs:0,allowedWorkspaceIds:['wb-a']}).snapshot();assert.deepEqual(scoped.workspaces.map(w=>w.id),['wb-a']);assert.equal(denied,0)}finally{fs.openSync=originalOpen;syncBuiltinESMExports()}
 }finally{await rm(root,{recursive:true,force:true})}
});

import { ObservationFacade } from '../server/facade.ts';
import type { Artifact } from '../shared/contracts.ts';

async function taskPlanReaderFixture(){
 const root=await mkdtemp(join(tmpdir(),'wb-task-plan-reader-')),config=join(root,'config'),workspace=join(root,'workspace'),replacement=join(root,'replacement');
 const write=async(path:string,text:string)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,text)};
 const yaml=async(path:string,value:unknown)=>write(path,stringify(value));
 const metadata=(id:string)=>({metadata_version:4,workspace:{id,slug:id,mode:'single-repository'},source_repositories:[]});
 const bind=async(path:string)=>yaml(join(config,'registry/projects.yaml'),{projects:[],device_bindings:{'wb-task-plan':{workspace_root:path}}});
 const planPath=(id:string,state='active')=>`.work-bundle/orchestration/plan/${state}/${id}.task-plan.md`;
 const taskPlan=(id:string,source_spec_id:string|null)=>({artifact_type:'task-plan',schema_version:1,id,project:'test',title:id,source_spec_id,status:'active',date_created:'2026-10-01',last_updated:'2026-10-02',outcome:null});
 const markdown=async(path:string,data:unknown,body='# Scope\n\nKeep a bounded real plan.\n\n## Steps\n\n1. Read the current record.\n2. Retain the result.\n')=>write(path,'---\n'+stringify(data)+'---\n'+body);
 await yaml(join(config,'bootstrap.yaml'),{work_bundle_root:await testToolkitRoot(),project_registry:'$work_bundle_config_root/registry/projects.yaml'});
 await yaml(join(workspace,'.work-bundle/project.yaml'),metadata('wb-task-plan'));
 await yaml(join(replacement,'.work-bundle/project.yaml'),metadata('wb-task-plan'));
 await bind(workspace);
 await markdown(join(workspace,'.work-bundle/orchestration/spec/active/spec-one.spec.md'),specification('spec-one'),'# Specification\n');
 for(const [id,source] of [['task-plan-linked','spec-one'],['task-plan-unbound',null]] as const)await markdown(join(workspace,planPath(id)),taskPlan(id,source));
 const facade=new ObservationFacade({configRoot:config,allowedWorkspaceIds:['wb-task-plan'],ttlMs:60000});
 return {root,config,workspace,replacement,write,yaml,metadata,bind,planPath,taskPlan,markdown,facade};
}

test('task-plan opaque keys survive archive while admitted content and old-family keys keep path semantics',async()=>{
 const f=await taskPlanReaderFixture();
 try{
  const listed=(await f.facade.listRecords('wb-task-plan','artifacts',{family:'task-plan'})).data.items;
  assert.deepEqual(listed.map(r=>r.id).sort(),['task-plan-linked','task-plan-unbound']);
  const linked=listed.find(r=>r.id==='task-plan-linked')!,unbound=listed.find(r=>r.id==='task-plan-unbound')!;
  const before=(await f.facade.getRecord('wb-task-plan',linked.recordKey)).data;
  assert.equal((before.detail as Artifact).data.outcome,null);
  assert.ok(before.relationships.items.some(r=>r.field==='source_spec_id'&&r.sourceKey===linked.recordKey));
  const unboundDetail=(await f.facade.getRecord('wb-task-plan',unbound.recordKey)).data;
  assert.deepEqual(unboundDetail.relationships.items,[]);assert.deepEqual(unboundDetail.unresolved.items,[]);
  const unboundLink=(await f.facade.deepLink('wb-task-plan',{recordKey:unbound.recordKey})).data;
  assert.equal(unboundLink.selection.specificationKey,undefined);
  const outcome={summary:'Retained the result',validation_outcomes:['Current record is readable'],controller_assessment:'Bounded result accepted by the controller',knowledge_disposition:'No durable knowledge change',advice:['Keep future work scoped']};
  const active=f.planPath(linked.id),archived=f.planPath(linked.id,'archived');
  await f.markdown(join(f.workspace,active),{...f.taskPlan(linked.id,'spec-one'),status:'completed',outcome});
  await mkdir(join(f.workspace,archived,'..'),{recursive:true});await rename(join(f.workspace,active),join(f.workspace,archived));
  const retained=(await f.facade.getRecord('wb-task-plan',linked.recordKey)).data;
  assert.equal(retained.record.recordKey,linked.recordKey);assert.equal(retained.record.path,archived);
  assert.equal((retained.detail as Artifact).lifecycle,'archived');assert.deepEqual((retained.detail as Artifact).data.outcome,outcome);
  assert.ok(retained.relationships.items.some(r=>r.field==='source_spec_id'&&r.sourceKey===linked.recordKey));
  assert.notEqual(retained.record.contentRef,linked.contentRef,'content handles still identify the admitted current path');
  await assert.rejects(()=>f.facade.getContent('wb-task-plan',linked.contentRef!),/CONTENT_UNAVAILABLE/);
  assert.match((await f.facade.getContent('wb-task-plan',retained.record.contentRef!)).data.text,/## Steps/);
  assert.equal((await f.facade.deepLink('wb-task-plan',{recordKey:linked.recordKey})).data.selection.recordKey,linked.recordKey);
  assert.equal((await f.facade.presentDestination('wb-task-plan','specifications',{recordKey:linked.recordKey})).data.selection.recordKey,linked.recordKey);
  const restarted=new ObservationFacade({configRoot:f.config,allowedWorkspaceIds:['wb-task-plan']});
  assert.equal((await restarted.getRecord('wb-task-plan',linked.recordKey)).data.record.path,archived,'opaque task-plan key needs no process-local history');
  await f.markdown(join(f.workspace,f.planPath(unbound.id)),f.taskPlan(unbound.id,'spec-one'));
  assert.equal((await f.facade.getRecord('wb-task-plan',unbound.recordKey)).data.record.recordKey,unbound.recordKey,'optional source_spec association is not an identity namespace');
  const spec=(await f.facade.listRecords('wb-task-plan','specifications')).data.items[0];
  const archivedSpec='.work-bundle/orchestration/spec/archived/spec-one.spec.md';
  await mkdir(join(f.workspace,archivedSpec,'..'),{recursive:true});await rename(join(f.workspace,spec.path!),join(f.workspace,archivedSpec));
  const movedSpec=(await f.facade.listRecords('wb-task-plan','specifications')).data.items[0];
  assert.notEqual(movedSpec.recordKey,spec.recordKey,'existing specification keys remain path based');
  await assert.rejects(()=>f.facade.getRecord('wb-task-plan',spec.recordKey),/RECORD_UNAVAILABLE/);
  assert.equal((await f.facade.getRecord('wb-task-plan',linked.recordKey)).data.relationships.items[0].targetKey,movedSpec.recordKey);
 }finally{await rm(f.root,{recursive:true,force:true})}
});

test('task-plan key resolution freshly refuses missing, duplicate and changed canonical identity',async()=>{
 const f=await taskPlanReaderFixture();
 try{
  const row=(await f.facade.listRecords('wb-task-plan','artifacts',{family:'task-plan'})).data.items.find(r=>r.id==='task-plan-linked')!;
  const active=f.planPath(row.id),archived=f.planPath(row.id,'archived');
  await f.markdown(join(f.workspace,archived),f.taskPlan(row.id,'spec-one'));
  assert.ok(!(await f.facade.listRecords('wb-task-plan','artifacts',{family:'task-plan'})).data.items.some(r=>r.id===row.id));
  for(const resolve of [()=>f.facade.getRecord('wb-task-plan',row.recordKey),()=>f.facade.deepLink('wb-task-plan',{recordKey:row.recordKey}),()=>f.facade.presentDestination('wb-task-plan','specifications',{recordKey:row.recordKey})])await assert.rejects(resolve,/RECORD_UNAVAILABLE/);
  await rm(join(f.workspace,archived));assert.equal((await f.facade.getRecord('wb-task-plan',row.recordKey)).data.record.id,row.id);
  await rm(join(f.workspace,active));await assert.rejects(()=>f.facade.getRecord('wb-task-plan',row.recordKey),/RECORD_UNAVAILABLE/);
  await f.markdown(join(f.workspace,active),f.taskPlan('task-plan-replaced','spec-one'));
  await assert.rejects(()=>f.facade.getRecord('wb-task-plan',row.recordKey),/RECORD_UNAVAILABLE/,'a different ID at the old path is not canonical admission');
  await rename(join(f.workspace,active),join(f.workspace,f.planPath('task-plan-replaced')));
  const replacement=(await f.facade.listRecords('wb-task-plan','artifacts',{family:'task-plan'})).data.items.find(r=>r.id==='task-plan-replaced')!;
  assert.ok(replacement);assert.notEqual(replacement.recordKey,row.recordKey);
 }finally{await rm(f.root,{recursive:true,force:true})}
});

test('task-plan keys cannot follow a rebound workspace root or inconsistent workspace identity',async()=>{
 const f=await taskPlanReaderFixture();
 try{
  const row=(await f.facade.listRecords('wb-task-plan','artifacts',{family:'task-plan'})).data.items.find(r=>r.id==='task-plan-unbound')!;
  await f.markdown(join(f.replacement,f.planPath(row.id)),f.taskPlan(row.id,null));await f.bind(f.replacement);
  await assert.rejects(()=>f.facade.getRecord('wb-task-plan',row.recordKey),/RECORD_UNAVAILABLE/);
  await assert.rejects(()=>f.facade.deepLink('wb-task-plan',{recordKey:row.recordKey}),/RECORD_UNAVAILABLE/);
  const rebound=(await f.facade.listRecords('wb-task-plan','artifacts',{family:'task-plan'})).data.items[0];
  assert.notEqual(rebound.recordKey,row.recordKey);
  await f.yaml(join(f.replacement,'.work-bundle/project.yaml'),f.metadata('wb-another'));
  await assert.rejects(()=>f.facade.getRecord('wb-task-plan',rebound.recordKey),/WORKSPACE_UNAVAILABLE/);
  await f.yaml(join(f.config,'registry/projects.yaml'),{projects:[],device_bindings:{}});
  await assert.rejects(()=>f.facade.getRecord('wb-task-plan',rebound.recordKey),/WORKSPACE_UNAVAILABLE/);
 }finally{await rm(f.root,{recursive:true,force:true})}
});

test('SnapshotReader resolves language-keyed knowledgeLanguage profiles without derived-index reads and admits sv=1/2/3 notes',async()=>{
 const enCompat={status:'compatible',profile:'en',embeddingModel:'BAAI/bge-small-en-v1.5',embeddingModelVersion:'v1.5',dimensions:384,ftsTokenizer:'unicode61',warning:null};
 const zhCompat={status:'compatible',profile:'zh',embeddingModel:'BAAI/bge-small-zh-v1.5',embeddingModelVersion:'v1.5',dimensions:512,ftsTokenizer:'trigram',warning:null};
 const jaKoCompat={status:'compatible',profile:'ja-ko',embeddingModel:'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2',embeddingModelVersion:'v2',dimensions:384,ftsTokenizer:'trigram',warning:null};
 const otherCompat={status:'compatible',profile:'other',embeddingModel:'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2',embeddingModelVersion:'v2',dimensions:384,ftsTokenizer:'unicode61',warning:null};

 assert.deepEqual(resolveKnowledgeLanguage({},{}),{language:'en',source:'default',valid:true,indexCompatibility:enCompat,diagnostics:[]});
 assert.deepEqual(resolveKnowledgeLanguage({knowledge:{schema_version:1,language:'en-US'}},{}),{language:'en-US',source:'global',valid:true,indexCompatibility:enCompat,diagnostics:[]});
 assert.deepEqual(resolveKnowledgeLanguage({knowledge:{schema_version:1,language:'en'}},{knowledge:{schema_version:1,language:'zh-CN'}}),{language:'zh-CN',source:'workspace',valid:true,indexCompatibility:zhCompat,diagnostics:[]});
 assert.deepEqual(resolveKnowledgeLanguage({},{knowledge:{schema_version:1,language:'ja-JP'}}),{language:'ja-JP',source:'workspace',valid:true,indexCompatibility:jaKoCompat,diagnostics:[]});
 assert.deepEqual(resolveKnowledgeLanguage({},{knowledge:{schema_version:1,language:'ko-KR'}}),{language:'ko-KR',source:'workspace',valid:true,indexCompatibility:jaKoCompat,diagnostics:[]});
 assert.deepEqual(resolveKnowledgeLanguage({knowledge:{schema_version:1,language:'fr'}},{}),{language:'fr',source:'global',valid:true,indexCompatibility:otherCompat,diagnostics:[]});

 const mixedInvalid=resolveKnowledgeLanguage({knowledge:{schema_version:1,language:'fr'}},{knowledge:{schema_version:1,language:'en-us'}});
 assert.equal(mixedInvalid.language,'fr');assert.equal(mixedInvalid.source,'global');assert.equal(mixedInvalid.valid,false);assert.deepEqual(mixedInvalid.indexCompatibility,otherCompat);assert.equal(mixedInvalid.diagnostics.length,1);assert.doesNotMatch(mixedInvalid.diagnostics[0].message,/en-us|\/|\\/);
 const newlineInvalid=resolveKnowledgeLanguage({knowledge:{schema_version:1,language:'en\n'}},{});
 assert.equal(newlineInvalid.valid,false);assert.equal(newlineInvalid.source,'default');assert.equal(newlineInvalid.language,'en');assert.deepEqual(newlineInvalid.indexCompatibility,enCompat);

 const root=await mkdtemp(join(tmpdir(),'wb-lang-gui-')),config=join(root,'config');
 const write=async(path:string,data:unknown)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,stringify(data))};
 try{
  const toolkit=await testToolkitRoot();
  await write(join(root,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id:'wb-lang',slug:'Lang',mode:'multi-repository'},source_repositories:[],knowledge:{schema_version:1,language:'zh-CN'}});
  await mkdir(join(root,'.work-bundle/knowledge/indexes'),{recursive:true});
  await writeFile(join(root,'.work-bundle/knowledge/indexes/knowledge.sqlite'),'SYNTHETIC_UNTOUCHED_INDEX_CANARY');
  await mkdir(join(root,'.work-bundle/knowledge/notes'),{recursive:true});
  await writeFile(join(root,'.work-bundle/knowledge/notes/v1.md'),'---\nid: note-v1\ntitle: Legacy V1\nsensitivity: normal\ntags: [legacy]\n---\nBody');
  await writeFile(join(root,'.work-bundle/knowledge/notes/v2.md'),'---\nschema_version: 2\nid: note-v2\ntitle: Legacy V2\nsensitivity: normal\ntags: [legacy]\nembedding:\n  include: true\n  chunk_strategy: section\n---\nBody');
  await writeFile(join(root,'.work-bundle/knowledge/notes/v3.md'),'---\nschema_version: 3\nid: note-v3\ntitle: Current V3\nsensitivity: normal\ntags: [v3]\nembedding:\n  include: true\n---\nBody');
  await write(join(config,'bootstrap.yaml'),{work_bundle_root:toolkit,project_registry:'$work_bundle_config_root/registry/projects.yaml',knowledge:{schema_version:1,language:'en'}});
  await write(join(config,'registry/projects.yaml'),{projects:[],device_bindings:{'wb-lang':{workspace_root:root}}});

  const indexDir=join(fs.realpathSync(root),'.work-bundle/knowledge/indexes');
  const originalOpen=fs.openSync;
  let indexOpens=0;
  fs.openSync=((...args:any[])=>{if(String(args[0]).startsWith(indexDir))indexOpens++;return (originalOpen as any)(...args)}) as typeof fs.openSync;
  syncBuiltinESMExports();
  let snap;
  try{
   const reader=new SnapshotReader({configRoot:config,ttlMs:0});
   snap=await reader.snapshot('wb-lang');
  }finally{
   fs.openSync=originalOpen;
   syncBuiltinESMExports();
  }
  const ws=snap.workspaces.find(w=>w.id==='wb-lang')!;
  assert.equal(ws.available,true);
  assert.equal(indexOpens,0,'GUI language policy resolution must never read .work-bundle/knowledge/indexes/*');
  assert.deepEqual(ws.knowledgeLanguage,{language:'zh-CN',source:'workspace',valid:true,indexCompatibility:zhCompat,diagnostics:[]});
  assert.deepEqual(ws.notes.map(n=>n.id).sort(),['note-v1','note-v2','note-v3']);

  await write(join(root,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id:'wb-lang',slug:'Lang',mode:'multi-repository'},source_repositories:[],knowledge:{schema_version:99,language:'SECRET_CANARY_VALUE'}});
  const invalidSnap=await new SnapshotReader({configRoot:config,ttlMs:0}).snapshot('wb-lang');
  const invalidWs=invalidSnap.workspaces.find(w=>w.id==='wb-lang')!;
  assert.equal(invalidWs.available,true,'invalid optional knowledge block must not mark workspace unavailable');
  assert.equal(invalidWs.knowledgeLanguage?.language,'en');
  assert.equal(invalidWs.knowledgeLanguage?.source,'global');
  assert.equal(invalidWs.knowledgeLanguage?.valid,false);
  assert.deepEqual(invalidWs.knowledgeLanguage?.indexCompatibility,enCompat);
  assert.equal(invalidWs.knowledgeLanguage?.diagnostics.length,1);
  assert.doesNotMatch(JSON.stringify(invalidWs.knowledgeLanguage),/SECRET_CANARY_VALUE|bootstrap\.yaml|project\.yaml/);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('readOrchestration registers task-v5 forbidden_files, admits draft plan-v2/phase-v3 empty indexes, and preserves historical Catalog v16 artifacts',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-v16-compat-'));
 try{
  const write=async(path:string,text:string)=>{await mkdir(join(root,path,'..'),{recursive:true});await writeFile(join(root,path),text);};
  await write('one/src/ok.ts','export const ok=1;\n');
  await write('one/src/locked.ts','export const locked=1;\n');
  await write('credentials/credentials.yaml','SECRET_DO_NOT_READ');
  const specPath='.work-bundle/orchestration/spec/active/spec-v16.spec.md';
  await write(specPath,'---\n'+stringify(specification('spec-v16'))+'---\n# Historical V16 Spec\n');
  // Draft plan-v2 with empty phase_index: [] and draft phase-v3 with empty task_index: []
  await write('.work-bundle/orchestration/plan/active/plan-draft.plan.yaml',stringify({...plan('plan-draft','spec-v16'),status:'draft',phase_index:[]}));
  await write('.work-bundle/orchestration/plan/active/plan-draft/phase-empty.phase.yaml',stringify({...phase('phase-empty','plan-draft',1,[]),task_index:[]}));
  // Active plan-v2 + phase-v3 with task-v5 schema_version 4 bearing forbidden_files and legacy schema_version 3 without forbidden_files
  await write('.work-bundle/orchestration/plan/active/plan-full.plan.yaml',stringify({...plan('plan-full','spec-v16'),phase_index:[{id:'phase-one',order:1}]}));
  await write('.work-bundle/orchestration/plan/active/plan-full/phase-one.phase.yaml',stringify(phase('phase-one','plan-full',1,['task-legacy-v3','task-v5-forbid'])));
  await write('.work-bundle/orchestration/plan/active/plan-full/phase-one/task-legacy-v3.task.yaml',stringify({...task('task-legacy-v3','plan-full','phase-one',1,['one/src/ok.ts']),target_files:['one/src/ok.ts']}));
  await write('.work-bundle/orchestration/plan/active/plan-full/phase-one/task-v5-forbid.task.yaml',stringify({
   ...task('task-v5-forbid','plan-full','phase-one',2,['one/src/ok.ts']),
   schema_version:4,
   source_node_ids:['if-node-1'],
   target_files:['one/src/ok.ts'],
   forbidden_files:['one/src/locked.ts','credentials/credentials.yaml'],
  }));

  const toolkit=await testToolkitRoot();
  const catalog=await loadCatalog(toolkit);
  const store=new ContentStore();
  const graph=await readOrchestration(root,toolkit,catalog,store,[{id:'one',root:join(root,'one'),prefix:'one'}]);

  assert.ok(graph.artifacts.some(a=>a.family==='root-plan'&&a.id==='plan-draft'),'draft plan-v2 with empty phase_index admitted');
  assert.ok(graph.artifacts.some(a=>a.family==='phase'&&a.id==='phase-empty'),'draft phase-v3 with empty task_index admitted');
  assert.ok(graph.artifacts.some(a=>a.family==='task'&&a.id==='task-legacy-v3'),'historical task schema_version 3 admitted');

  const taskV5=graph.artifacts.find(a=>a.family==='task'&&a.id==='task-v5-forbid');
  assert.ok(taskV5,'task-v5 schema_version 4 with forbidden_files admitted');
  const lockedRef=taskV5.references.find(r=>r.label==='one/src/locked.ts');
  assert.ok(lockedRef?.contentRef,'forbidden_files project file registered as read-only reference');
  assert.equal(lockedRef?.sourceScope,'one');
  const credRef=taskV5.references.find(r=>r.label==='credentials/credentials.yaml');
  assert.ok(credRef,'credential path tracked as unavailable reference');
  assert.equal(credRef?.contentRef,undefined,'credentials must never be registered in ContentStore');

  const timelines=buildTimelines(graph.artifacts,graph.relationships);
  const fullTimeline=timelines.find(p=>p.id==='plan-full');
  assert.ok(fullTimeline);
  const timelineTasks=fullTimeline.phases[0].tasks;
  assert.equal(timelineTasks.find(t=>t.id==='task-legacy-v3')?.forbiddenFiles,undefined);
  assert.deepEqual(timelineTasks.find(t=>t.id==='task-v5-forbid')?.forbiddenFiles,['one/src/locked.ts','credentials/credentials.yaml']);
  const draftTimeline=timelines.find(p=>p.id==='plan-draft');
  assert.ok(draftTimeline);
  assert.equal(draftTimeline.phases.length,1);
  assert.equal(draftTimeline.phases[0].id,'phase-empty');
  assert.equal(draftTimeline.phases[0].order,1);
  assert.deepEqual(draftTimeline.phases[0].tasks,[]);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('loadCatalog enforces active-catalog.json schema_version and contract containment without documents.py scraping',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-active-catalog-'));
 try{
  const realToolkit=await testToolkitRoot();
  const loaded=await loadCatalog(realToolkit);
  const pointerPath=join(root,'references/assets/orchestration/contract/active-catalog.json');
  await mkdir(join(root,'references/assets/orchestration/contract'),{recursive:true});
  await writeFile(join(root,loaded.path),stringify(loaded.catalog));
  // Legacy documents.py alone must never satisfy loadCatalog
  await mkdir(join(root,'scripts/orchestration'),{recursive:true});
  await writeFile(join(root,'scripts/orchestration/documents.py'),`CURRENT_CATALOG_PATH = ${JSON.stringify(loaded.path)}\n`);
  await assert.rejects(()=>loadCatalog(root),/ENOENT|CATALOG_UNAVAILABLE/);

  for(const badPointer of [
   {schema_version:2,catalog_id:loaded.catalog.catalog_id,active_catalog_path:loaded.path},
   {schema_version:1,catalog_id:loaded.catalog.catalog_id,active_catalog_path:'../artifact-family-catalog-v17.yaml'},
   {schema_version:1,catalog_id:loaded.catalog.catalog_id,active_catalog_path:'/etc/passwd'},
   {schema_version:1,catalog_id:loaded.catalog.catalog_id,active_catalog_path:'references/assets/orchestration/contract/legacy/artifact-family-catalog-v16.yaml'},
   {schema_version:1,catalog_id:loaded.catalog.catalog_id,active_catalog_path:'references/assets/orchestration/contract/not-a-catalog.yaml'},
  ]){
   await writeFile(pointerPath,JSON.stringify(badPointer));
   await assert.rejects(()=>loadCatalog(root),/CATALOG_UNAVAILABLE/,JSON.stringify(badPointer));
  }

  // SnapshotReader surfaces BOOTSTRAP_UNAVAILABLE on malformed active-catalog.json
  const config=join(root,'config');
  await mkdir(join(config,'registry'),{recursive:true});
  await writeFile(join(config,'bootstrap.yaml'),stringify({work_bundle_root:root,project_registry:'$work_bundle_config_root/registry/projects.yaml'}));
  await writeFile(join(config,'registry/projects.yaml'),stringify({projects:[],device_bindings:{}}));
  const degraded=await new SnapshotReader({configRoot:config,ttlMs:0}).snapshot();
  assert.equal(degraded.contracts.catalog,'unavailable');
  assert.ok(degraded.diagnostics.some(d=>d.code==='BOOTSTRAP_UNAVAILABLE'));

  // Valid pointer succeeds
  await writeFile(pointerPath,JSON.stringify({schema_version:1,catalog_id:loaded.catalog.catalog_id,active_catalog_path:loaded.path}));
  const ok=await loadCatalog(root);
  assert.equal(ok.catalog.catalog_id,loaded.catalog.catalog_id);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('readOrchestration deduplicates same-locator variants across mixed legacy + v17 artifacts with zero false ARTIFACT_UNSUPPORTED',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-v17-mixed-'));
 const write=async(path:string,text:string)=>{await mkdir(join(root,path,'..'),{recursive:true});await writeFile(join(root,path),text);};
 const yaml=async(path:string,data:unknown)=>write(path,stringify(data));
 try{
  const toolkit=await testToolkitRoot();
  const loaded=await loadCatalog(toolkit);
  await write('.work-bundle/orchestration/spec/active/spec-one.spec.md','---\n'+stringify(specification('spec-one'))+'---\n# Spec\n');
  await yaml('.work-bundle/orchestration/plan/active/plan-mix.plan.yaml',{...plan('plan-mix','spec-one'),phase_index:[{id:'phase-v3',order:1},{id:'phase-v4',order:2}]});
  await yaml('.work-bundle/orchestration/plan/active/plan-mix/phase-v3.phase.yaml',phase('phase-v3','plan-mix',1,['task-v5']));
  const {delivery:_retiredDelivery,...phaseV4Base}=phase('phase-v4','plan-mix',2,['task-v6']);
  await yaml('.work-bundle/orchestration/plan/active/plan-mix/phase-v4.phase.yaml',{...phaseV4Base,schema_version:3});
  await yaml('.work-bundle/orchestration/plan/active/plan-mix/phase-v3/task-v5.task.yaml',{...task('task-v5','plan-mix','phase-v3',1),schema_version:4,source_node_ids:['if-node-1']});
  await yaml('.work-bundle/orchestration/plan/active/plan-mix/phase-v4/task-v6.task.yaml',{...task('task-v6','plan-mix','phase-v4',1),schema_version:5});
  const sha='a'.repeat(64);
  const head='b'.repeat(40);
  await yaml('.work-bundle/orchestration/review/implementation/active/plan-mix/review-v3.implementation-review.yaml',{
   artifact_type:'implementation-review',schema_version:3,id:'review-v3',plan_id:'plan-mix',task_id:'task-v5',scope:'task',specification_id:'spec-one',
   authority_identity:{id:'task-v5',sha256:sha},target:{kind:'commit',sha256:sha,base_commit:head,manifest:[]},target_sha256:sha,
   implementor_agent_id:'worker',reviewer:{agent_id:'verifier'},reviewed_obligations:[{source_id:'REQ-001',status:'satisfied',summary:'ok'}],
   focused_observations:[],verdict:'accept',findings:[],date_created:'2026-10-01',last_updated:'2026-10-01',
  });
  await yaml('.work-bundle/orchestration/review/implementation/active/plan-mix/review-v4.implementation-review.yaml',{
   artifact_type:'implementation-review',schema_version:4,id:'review-v4',plan_id:'plan-mix',task_id:'task-v6',scope:'task',specification_id:'spec-one',
   authority_identity:{id:'task-v6',sha256:sha},target:{kind:'commit',sha256:sha,base_commit:head,manifest:[]},
   implementor_agent_id:'worker',reviewer:{agent_id:'verifier'},reviewed_obligations:[{source_id:'REQ-001',status:'satisfied',summary:'ok'}],
   focused_observations:[],verdict:'accept',findings:[],date_created:'2026-10-01',last_updated:'2026-10-01',
  });
  await yaml('.work-bundle/orchestration/result/accepted/active/plan-mix/task-v5/accepted-v3.accepted-task-result.yaml',{
   artifact_type:'accepted-task-result',schema_version:3,id:'accepted-v3',plan_id:'plan-mix',task_id:'task-v5',authority_identity:{id:'task-v5',sha256:sha},
   product_identity:{kind:'commit',sha256:sha},product_sha256:sha,executor_result:{id:'result-v5',sha256:sha},implementation_review:null,
   validation_outcomes:[],unresolved_material_defects:[],knowledge_disposition:{action:'none',reason:'ok'},knowledge_action:'none',
   date_created:'2026-10-01',last_updated:'2026-10-01',started_at:'2026-10-01T00:00:00Z',accepted_at:'2026-10-01T00:00:05Z',
  });
  await yaml('.work-bundle/orchestration/result/accepted/active/plan-mix/task-v6/accepted-v4.accepted-task-result.yaml',{
   artifact_type:'accepted-task-result',schema_version:4,id:'accepted-v4',plan_id:'plan-mix',task_id:'task-v6',authority_identity:{id:'task-v6',sha256:sha},
   product_identity:{kind:'commit',sha256:'c'.repeat(64)},executor_result:{id:'result-v6',sha256:sha},implementation_review:null,
   validation_outcomes:[],unresolved_material_defects:[],knowledge_disposition:{action:'update',reason:'Recorded decision.'},
   date_created:'2026-10-01',last_updated:'2026-10-01',started_at:'2026-10-01T00:00:00Z',accepted_at:'2026-10-01T00:00:12Z',
  });
  await yaml('.work-bundle/orchestration/plan/active/task-plan-v3.task-plan.yaml',{
   artifact_type:'task-plan',schema_version:2,id:'task-plan-v3',project:'test',title:'Legacy YAML v3 plan',source_spec_id:null,status:'active',
   date_created:'2026-10-01',last_updated:'2026-10-01',outcome:null,...taskPlanSemantic,
  });
  await yaml('.work-bundle/orchestration/plan/active/task-plan-v4.task-plan.yaml',{
   artifact_type:'task-plan',schema_version:3,id:'task-plan-v4',project:'test',title:'Canonical YAML v4 plan',source_spec_id:null,status:'active',
   date_created:'2026-10-01',last_updated:'2026-10-01',outcome:null,...taskPlanSemantic,
  });

  const clean=await readOrchestration(root,toolkit,loaded,new ContentStore());
  assert.equal(clean.diagnostics.filter(d=>d.code==='ARTIFACT_UNSUPPORTED').length,0,'mixed legacy + v17 same-locator variants must emit zero false ARTIFACT_UNSUPPORTED diagnostics');
  for(const id of ['phase-v3','phase-v4','task-v5','task-v6','review-v3','review-v4','accepted-v3','accepted-v4','task-plan-v3','task-plan-v4']){
   assert.ok(clean.artifacts.some(a=>a.id===id),'admitted '+id);
  }
  const timelines=buildTimelines(clean.artifacts,clean.relationships);
  const v6Task=timelines[0]!.phases.find(p=>p.id==='phase-v4')!.tasks[0]!;
  assert.equal(v6Task.acceptedResult?.productSha256,'c'.repeat(64));
  assert.equal(v6Task.acceptedResult?.knowledgeAction,'update');
  assert.equal(v6Task.elapsedEstimate?.state,'available');
  assert.equal(v6Task.elapsedEstimate?.totalMs,12000);

  // A malformed same-locator file emits exactly one ARTIFACT_UNSUPPORTED diagnostic, never one per variant
  await yaml('.work-bundle/orchestration/plan/active/plan-mix/phase-bad.phase.yaml',{artifact_type:'phase',schema_version:99,id:'phase-bad',plan_id:'plan-mix'});
  const withBad=await readOrchestration(root,toolkit,loaded,new ContentStore());
  const badDiags=withBad.diagnostics.filter(d=>d.code==='ARTIFACT_UNSUPPORTED');
  assert.equal(badDiags.length,1);
  assert.match(badDiags[0]!.source??'',/phase-bad\.phase\.yaml$/);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('buildRelationships and planningProgress handle stages.task_plan_id with project-match and duplicate-owner guards',()=>{
 const tpMatch=artifact('task-plan','task-plan-ok',{project:'proj-a',source_spec_id:null});
 const tpOtherProj=artifact('task-plan','task-plan-other',{project:'proj-b',source_spec_id:null});
 const tpShared=artifact('task-plan','task-plan-shared',{project:'proj-a',source_spec_id:null});
 const outlineOk=artifact('outline-specification','outline-ok',{
  project:'proj-a',schema_version:4,
  stages:[
   {id:'stage-ok',execution_path:'lightweight',specification_id:null,task_plan_id:'task-plan-ok'},
   {id:'stage-bad-proj',execution_path:'lightweight',specification_id:null,task_plan_id:'task-plan-other'},
   {id:'stage-missing',execution_path:'lightweight',specification_id:null,task_plan_id:'task-plan-missing'},
  ],
 });
 const outlineDup1=artifact('outline-specification','outline-dup-1',{
  project:'proj-a',schema_version:4,
  stages:[{id:'stage-1',execution_path:'lightweight',specification_id:null,task_plan_id:'task-plan-shared'}],
 });
 const outlineDup2=artifact('outline-specification','outline-dup-2',{
  project:'proj-a',schema_version:4,
  stages:[{id:'stage-2',execution_path:'lightweight',specification_id:null,task_plan_id:'task-plan-shared'}],
 });

 const graph=buildRelationships([tpMatch,tpOtherProj,tpShared,outlineOk,outlineDup1,outlineDup2],familyCatalog);
 assert.ok(graph.relationships.some(r=>r.source===outlineOk.path&&r.target===tpMatch.path&&r.field==='stages.task_plan_id'));
 assert.ok(!graph.relationships.some(r=>r.target===tpOtherProj.path),'cross-project task_plan_id must not bind');
 assert.ok(!graph.relationships.some(r=>r.target===tpShared.path),'duplicate outline owner must block stages.task_plan_id edge');
 assert.ok(graph.unresolved.some(u=>u.source===outlineOk.path&&u.targetId==='task-plan-other'&&u.field==='stages.task_plan_id'));
 assert.ok(graph.unresolved.some(u=>u.source===outlineOk.path&&u.targetId==='task-plan-missing'&&u.field==='stages.task_plan_id'));
 assert.equal(graph.unresolved.filter(u=>u.targetId==='task-plan-shared'&&u.field==='stages.task_plan_id').length,2);

 // planningProgress follows stages.task_plan_id alongside stages.specification_id
 const progress=planningProgress(
  outlineOk,
  [outlineOk,tpMatch],
  graph.relationships,
  [{source:tpMatch.path,field:'related_artifacts',targetId:'task-absent',reason:'missing'}],
 );
 assert.equal(progress.unresolved?.some(u=>u.source===tpMatch.path&&u.targetId==='task-absent'),true);
});
