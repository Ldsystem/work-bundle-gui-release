import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {stringify,parse} from 'yaml';
import {ObservationFacade} from '../server/facade.ts';
import {planningLink,planningProgress} from '../server/planning.ts';
import {loadCatalog,buildRelationships} from '../server/orchestration.ts';
import {artifact} from './fixtures.ts';
const exec=promisify(execFile);
export async function planningFixture(){
 const root=await mkdtemp(join(tmpdir(),'wb-gui-planning-')),config=join(root,'home/.work-bundle');
 const toolkit=process.env.WB_GUI_TEST_TOOLKIT_ROOT??resolve('../work-bundle-main');
 const yaml=async(path:string,data:unknown)=>{await mkdir(resolve(path,'..'),{recursive:true});await writeFile(path,stringify(data))};
 const workspaces=['a','b'].map(s=>({id:'wb-'+s,path:join(root,s)}));
 for(const w of workspaces){await mkdir(join(w.path,'source'),{recursive:true});await yaml(join(w.path,'.work-bundle/project.yaml'),{metadata_version:4,authority:'canonical',workspace:{id:w.id,slug:w.id,mode:'multi-repository'},control_plane:{schema_version:1,repository:{remote:''},sync_policy:{mode:'manual'}},source_repositories:[{id:'source',role:'source',locator:{type:'manual',value:'fixture'},default_branch:'main',workspace_binding:{type:'member',name:'source'},materialization:{required:true},operation_policy:'inherit'}]})}
 await yaml(join(config,'bootstrap.yaml'),{bootstrap_version:'v1',authority:'canonical',work_bundle_root:toolkit,project_registry:join(config,'registry/projects.yaml'),skill_registry:join(config,'registry/skills.yaml')});
 await yaml(join(config,'registry/projects.yaml'),{registry_schema_version:1,projects:[],device_bindings:Object.fromEntries(workspaces.map(w=>[w.id,{slug:w.id,workspace_root:w.path,control_plane_path:join(w.path,'.work-bundle'),control_plane_remote:'',observed_control_plane_head:'',repositories:{source:{project_root:join(w.path,'source'),checkout_kind:'manual',observed_branch:'',observed_head:'',observed_at:'2026-10-23T00:00:00Z',git_common_dir:''}}}]))});
 const cli=async(w:string,command:string,args:string[]=[],input?:unknown)=>{if(input!==undefined){const p=join(root,'input-'+Math.random().toString(36).slice(2)+'.yaml');await yaml(p,input);args=[...args,'--content-file',p]}const {stdout}=await exec('uv',['run','--python','3.13','--script',join(toolkit,'scripts/orch.py'),command,'--workspace-root',w,'--config-root',config,...args],{cwd:root,timeout:20000,maxBuffer:2*1024*1024,env:{...process.env,WB_CONFIG_ROOT:config,WORK_BUNDLE_INVOCATION_LOG:'0'}});return JSON.parse(stdout)};
 return {root,config,toolkit,workspaces,yaml,cli,close:()=>rm(root,{recursive:true,force:true})};
}
if(resolve(process.argv[1]??'')===fileURLToPath(import.meta.url)){
test('native planning records remain workspace bound and resolve ordered members through admitted records',async()=>{
 const f=await planningFixture();try{
  const [a,b]=f.workspaces;const semantic={title:'Literal title',kind:'idea',status:'open',description:'**Literal description**',tags:['planning'],links:[],resolution:null};
  const own=await f.cli(a.path,'write-agenda',['--id','agenda-local'],semantic);await f.cli(b.path,'write-agenda',['--id','agenda-local'],semantic);
  await f.cli(a.path,'write-sprint',['--id','sprint-one'],{title:'Grouping',goal:'Observe',status:'planned',members:[{type:'agenda',id:'agenda-local'}]});
  // Canonical bytes copied from another workspace are never admitted here.
  const foreign={...parse(await readFile(own.path,'utf8')),id:'agenda-foreign',workspace_id:b.id};await f.yaml(join(resolve(own.path,'..'),'agenda-foreign.agenda.yaml'),foreign);
  const facade=new ObservationFacade({configRoot:f.config,ttlMs:0});const snap=await facade.snapshot();const wa=snap.workspaces.find(w=>w.id===a.id)!;
  assert.ok(!wa.artifacts.some(x=>x.id==='agenda-foreign'),'embedded workspace identity must match');
  assert.equal(wa.planning?.agendas.length,1);assert.equal(wa.planning?.sprints[0].members[0].artifact?.id,'agenda-local');
  const rows=(await facade.listRecords(a.id,'artifacts',{family:'agenda'})).data.items;
  assert.equal(wa.planning?.agendas[0].recordKey,rows[0].recordKey);assert.equal(wa.planning?.sprints[0].members[0].recordKey,rows[0].recordKey);
  assert.equal((await facade.getContent(a.id,rows[0].contentRef!)).data.description,'**Literal description**');
  const brow=(await facade.listRecords(b.id,'artifacts',{family:'agenda'})).data.items[0];assert.notEqual(brow.recordKey,rows[0].recordKey);await assert.rejects(()=>facade.getRecord(a.id,brow.recordKey),/RECORD_UNAVAILABLE/);
  const detail=await facade.getRecord(a.id,(await facade.listRecords(a.id,'artifacts',{family:'sprint'})).data.items[0].recordKey);assert.equal(detail.data.planning?.members[0].contentRef,rows[0].contentRef);
  const updated=await f.cli(a.path,'write-agenda',['--id','agenda-local','--expected-digest',own.digest],{...semantic,status:'resolved',resolution:{summary:'Author-declared outcome',closed_at:'2026-10-23'}});
  const archived=await f.cli(a.path,'archive-agenda',['--id','agenda-local','--expected-digest',updated.digest]);
  const retained=(await facade.snapshot()).workspaces.find(w=>w.id===a.id)!.planning!.sprints[0].members[0];assert.equal(retained.state,'available');assert.equal(retained.artifact?.lifecycle,'archived');assert.equal(retained.progress.acceptedResults.length,0,'authored resolution/archival is never execution acceptance');assert.equal(retained.progress.currentAmendment,null);
  const copied=await readFile(archived.path,'utf8');await writeFile(own.path,copied);
  const duplicate=(await facade.snapshot()).workspaces.find(w=>w.id===a.id)!;assert.equal(duplicate.planning!.sprints[0].members[0].state,'unavailable');assert.ok(duplicate.diagnostics.some(d=>d.code==='ARTIFACT_DUPLICATE'));
  await rm(own.path);await rm(archived.path);
  const missing=(await facade.snapshot()).workspaces.find(w=>w.id===a.id)!.planning!.sprints[0].members[0];assert.equal(missing.state,'unavailable');assert.ok(missing.reason);
 }finally{await f.close()}
});
test('planning links preserve exact catalog namespaces, canonical note IDs and historical acceptance with unresolved current references',async()=>{
 const toolkit=process.env.WB_GUI_TEST_TOOLKIT_ROOT??resolve('../work-bundle-main');const {catalog}=await loadCatalog(toolkit);
 const task={...artifact('task','task-one',{plan_id:'plan-one',phase_id:'phase-one',status:'planned'}),contentRef:'1'.repeat(32)};
 const accepted=artifact('accepted-task-result','accepted-one',{plan_id:'plan-one',task_id:'task-one',authority_identity:{id:'task-one',sha256:'historical'},executor_result:{id:'result-one',sha256:'old'}});
 const result=artifact('executor-result','result-one',{plan_id:'plan-one',task_id:'task-one',__digest:'new'});
 const all=[task,accepted,result];const graph=buildRelationships(all,catalog);const progress=planningProgress(task,all,graph.relationships,graph.unresolved);
 assert.deepEqual(progress.acceptedResults,[accepted]);assert.equal(progress.currentAmendment,null);assert.ok(progress.unresolved?.some(r=>r.targetId==='result-one'));
 const admitted=[{path:task.path,contentRef:task.contentRef,recordKey:'k'}];
 assert.equal(planningLink({type:'task',id:task.id,bindings:{plan:'plan-one',phase:'phase-one'}},'wb-a',catalog,all,[],graph.relationships,admitted).state,'available');
 for(const bindings of [{plan:'plan-other',phase:'phase-one'},{plan:'plan-one'},{plan:'plan-one',phase:'phase-one',state:'active'}])assert.equal(planningLink({type:'task',id:task.id,bindings},'wb-a',catalog,all,[],graph.relationships,admitted).state,'unavailable');
 const note={id:'note-one',title:'One',path:'notes/one.md',status:null,tags:[],relations:[],metadata:{id:'note-one'},contentRef:'2'.repeat(32)};
 const noteAdmitted=[{path:note.path,contentRef:note.contentRef}];
 assert.equal(planningLink({type:'source_note',id:'note-one'},'wb-a',catalog,[],[note],[],noteAdmitted).state,'available');
 assert.equal(planningLink({type:'source_note',id:'note-one'},'wb-a',catalog,[],[{...note,metadata:{}}],[],noteAdmitted).state,'unavailable');
 assert.equal(planningLink({type:'source_note',id:'note-one'},'wb-a',catalog,[],[note,{...note,path:'duplicate.md'}],[],noteAdmitted).state,'unavailable');
});

}
