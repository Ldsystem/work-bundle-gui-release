import assert from 'node:assert/strict';
import { readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { parse } from 'yaml';
import type { Artifact } from '../shared/contracts.ts';import type { Catalog } from '../server/orchestration.ts';

export async function resolveTestToolkitRoot():Promise<string> {
 const override = process.env.WB_GUI_TEST_TOOLKIT_ROOT;
 const selection = override === undefined ? 'bootstrap.work_bundle_root' : 'WB_GUI_TEST_TOOLKIT_ROOT';
 let selectedToolkit: unknown = override;
 if (override === undefined) {
  const configRoot = process.env.WB_GUI_CONFIG_ROOT ?? join(homedir(), '.work-bundle');
  try { selectedToolkit = parse(await readFile(join(configRoot, 'bootstrap.yaml'), 'utf8'))?.work_bundle_root; }
  catch (error) { throw new Error('Real toolkit prerequisite: configure WB_GUI_CONFIG_ROOT with a readable bootstrap.yaml or set WB_GUI_TEST_TOOLKIT_ROOT to an absolute compatible toolkit root', { cause: error }); }
 }
 assert.ok(typeof selectedToolkit === 'string' && isAbsolute(selectedToolkit), selection + ' must select an absolute actual toolkit root');
 try {
  const toolkit = await realpath(selectedToolkit);
  assert.ok((await stat(toolkit)).isDirectory());
  return toolkit;
 } catch (error) { throw new Error(selection + ' must select an existing actual toolkit directory', { cause: error }); }
}

export const familyCatalog:Catalog={catalog_id:'test-current',families:[{name:'specification',schema:{id:'specification-v1',path:''},representation:'markdown-front-matter',anchor:'workspace_root',locator:{template:'',variables:[]},identity:{field:'id',pattern:''},lifecycle:{states:['active','archived']},relationships:{bindings:[]}},{name:'root-plan',schema:{id:'plan-v1',path:''},representation:'yaml',anchor:'workspace_root',locator:{template:'',variables:[]},identity:{field:'id',pattern:''},lifecycle:{states:['active']},relationships:{bindings:[{name:'source_spec',field:'source_spec_id',required:true}]}},{name:'task',schema:{id:'task-v3',path:''},representation:'yaml',anchor:'workspace_root',locator:{template:'',variables:[]},identity:{field:'id',pattern:''},lifecycle:{states:['active']},relationships:{bindings:[{name:'plan',field:'plan_id',required:true},{name:'phase',field:'phase_id',required:true}]}},{name:'phase',schema:{id:'phase-v2',path:''},representation:'yaml',anchor:'workspace_root',locator:{template:'',variables:[]},identity:{field:'id',pattern:''},lifecycle:{states:['active']},relationships:{bindings:[{name:'plan',field:'plan_id',required:true}]}}]};
export function artifact(family:string,id:string,data:Record<string,unknown>={}):Artifact{return {family,id,artifactType:family,title:id,path:family+'/'+id,schemaVersion:1,status:null,lifecycle:'active',data,references:[]}}
export function specification(id:string){return {artifact_type:'specification',schema_version:1,id,title:id,project:'test',status:'verified',date_created:'2026-10-01',last_updated:'2026-10-02',purpose:'Fixture purpose',component:'test',version:'1',source_knowledge:[],related_handoffs:[],tags:[],execution_workspace:{isolation:'existing',profile:'default',cleanup:'manual'}}}
export function outline(id:string,version:1|2,stages:Record<string,unknown>[]){return {artifact_type:'outline-specification',schema_version:version,id,project:'test',title:id,purpose:'Fixture outline',status:'verified',date_created:'2026-10-01',last_updated:'2026-10-02',source_knowledge:[],outcomes:[{id:'OUT-001',statement:'Example'}],boundaries:[],stages,completion:{state:'open',summary:null}}}
export function outlineStage(id:string,specification_id:string,extra:Record<string,unknown>={}){return {id,title:id,intended_outcome:'Example',source_ids:['OUT-001'],disposition:'selected',specification_id,closure:null,reason:null,...extra}}
export function plan(id:string,spec:string){return {artifact_type:'root-plan',schema_version:1,id,goal:'Example goal',purpose:'Example purpose',component:'example',version:'1',source_spec_id:spec,status:'verified',date_created:'2026-10-01',last_updated:'2026-10-02',source_coverage:[{source_id:'REQ-001',obligation_kind:'behavior',phase_ids:['phase-one']}],authority:{owner:'fixture'},strategy:{approach:'fixture'},phase_index:[{id:'phase-one',order:1}],dependency_graph:{},risks:[],validation_strategy:[{id:'VAL-ONE',kind:'inspection'}],completion_criteria:['Fixture done'],knowledge_base_update:{action:'none'},semantic_loop:{result:'converged'},execution_workspace:{isolation:'existing',profile:'default',cleanup:'manual'}}}
export function phase(id:string,plan_id:string,order:number,tasks:string[]){return {artifact_type:'phase',schema_version:2,id,plan_id,name:id,status:'planned',order,date_created:'2026-10-01',last_updated:'2026-10-02',source_ids:['REQ-001'],depends_on:[],task_index:tasks.map((id,i)=>({id,order:i+1})),barriers:[],validation:[{kind:'inspection'}],completion_criteria:['Fixture done'],allocated_rules:[],allocated_skills:[],delivery:{mode:'final',task_id:null,snapshot:null,bridges:{},test_catalog:[]}}}
export function task(id:string,plan_id:string,phase_id:string,order:number,source_files:string[]=[]){return {artifact_type:'task',schema_version:3,id,plan_id,phase_id,name:id,status:'planned',order,task_type:'implementation',date_created:'2026-10-01',last_updated:'2026-10-02',source_ids:['REQ-001'],source_obligations:[{source_id:'REQ-001',semantic:'Fixture obligation'}],truth_basis:{purpose:'Fixture purpose',as_is_evidence:['Fixture'],decision_authority:['none-relevant'],expected_delta:['Example'],conflict_status:'clear'},depends_on:[],source_files,target_files:['member/source.ts'],target_symbols:['Example'],interfaces:{external_targets:[]},steps:['Example'],validation:[{id:'VAL-ONE',kind:'inspection',mechanism:'Example'}],evidence_capability:{result:'mapped',reason:'Example',invariants:[]},completion_criteria:['Example'],methodology:{primary:'tdd'},executor_profile:{capability:'judgment',context_mode:'compiled-brief',review_capability:'judgment'},acceptance_review:{required:false},allocated_rules:[],allocated_skills:[],handoff_contract:'executor-result-v2'}}
