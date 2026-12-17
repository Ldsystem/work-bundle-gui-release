import {activityTimestamp} from '../shared/observation.ts';
import {taskPlanPresentation} from './task-plan-presentation.ts';
import { readdir } from 'node:fs/promises';
import { dirname, relative, isAbsolute, resolve, sep } from 'node:path';
import {pathToFileURL} from 'node:url';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { safeRead, frontmatter, ContentStore, safeDirectory } from './safe-read.ts';
import { countBlockingOpenQuestions, emptyStageCounts, formatBindingSummary, type PlanIndexSummaryHint } from './execution-status.ts';
import type { ActivityRoot, Artifact, Relationship, Unresolved, Diagnostic, Reference, PlanExecutionStatusSnapshot, StageCounts, TaskAcceptanceStatus, TaskAcceptedResultSummary, TaskExecutionBinding, TaskReviewSummary, TaskRuntimeState, TaskValidationEntry, WorkspaceRecentOutcome } from '../shared/contracts.ts';
interface Family {name:string;schema:{id:string;path:string};representation:string;anchor:string;locator:{template:string;variables:string[]};read_variants?:Pick<Family,'schema'|'representation'|'locator'>[];identity:{field:string;pattern:string};lifecycle:{states:string[]};relationships:{bindings:{name:string;field:string;required:boolean}[]};index?:{path?:string}}
export interface Catalog {catalog_id:string;families:Family[]}
const ACTIVE_CATALOG_MANIFEST_PATH='references/assets/orchestration/contract/active-catalog.json';
const ACTIVE_CATALOG_PATH_RE=/^references\/assets\/orchestration\/contract\/artifact-family-catalog-v\d+\.yaml$/;
const ACTIVE_CATALOG_ID_RE=/^[a-z][a-z0-9-]*-v[0-9]+$/;
export async function loadCatalog(toolkit:string):Promise<{catalog:Catalog;path:string}> {
 const rawManifest=await safeRead(toolkit,ACTIVE_CATALOG_MANIFEST_PATH);
 let manifest:unknown;
 try{manifest=JSON.parse(rawManifest)}catch{throw new Error('CATALOG_UNAVAILABLE')}
 if(!manifest||typeof manifest!=='object'||Array.isArray(manifest))throw new Error('CATALOG_UNAVAILABLE');
 const record=manifest as Record<string,unknown>;
 if(record.schema_version!==1||typeof record.active_catalog_path!=='string')throw new Error('CATALOG_UNAVAILABLE');
 if(record.catalog_id!==undefined&&(typeof record.catalog_id!=='string'||!ACTIVE_CATALOG_ID_RE.test(record.catalog_id)))throw new Error('CATALOG_UNAVAILABLE');
 const path=record.active_catalog_path;
 if(!ACTIVE_CATALOG_PATH_RE.test(path)||isAbsolute(path)||path.includes('\\')||path.split('/').some(part=>!part||part==='.'||part==='..'))throw new Error('CATALOG_UNAVAILABLE');
 const contractRoot=resolve(toolkit,'references/assets/orchestration/contract');
 const resolvedPath=resolve(toolkit,path);
 const rel=relative(contractRoot,resolvedPath);
 if(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep)||rel.includes(sep))throw new Error('CATALOG_UNAVAILABLE');
 const catalog=parse(await safeRead(toolkit,path));
 if(!catalog||typeof catalog!=='object'||Array.isArray(catalog)||typeof (catalog as Catalog).catalog_id!=='string'||!Array.isArray((catalog as Catalog).families))throw new Error('CATALOG_UNAVAILABLE');
 return {catalog:catalog as Catalog,path};
}
export async function filesWithin(root:string,relative:string,depth=8):Promise<string[]> {if(depth<0)return [];let entries;try{entries=await readdir(safeDirectory(root,relative),{withFileTypes:true})}catch{return []}const result:string[]=[];for(const e of entries){if(e.isSymbolicLink())continue;const p=relative+'/'+e.name;if(e.isDirectory())result.push(...await filesWithin(root,p,depth-1));else if(e.isFile())result.push(p)}return result;}
interface CompiledContract {basis:string;validate:(value:unknown)=>boolean;declaredVersions:Set<number>|null}
const compiledContracts=new Map<string,CompiledContract>();
function resolveSchemaRef(baseUrl:string,ref:string,schemasByUrl:ReadonlyMap<string,unknown>):{url:string;node:unknown}|null {
 const hash=ref.indexOf('#');
 const filePart=hash>=0?ref.slice(0,hash):ref;
 const fragment=hash>=0?ref.slice(hash+1):'';
 const url=filePart||baseUrl;
 let node:unknown=schemasByUrl.get(url);
 if(node===undefined)return null;
 if(fragment){
  if(!fragment.startsWith('/'))return null;
  for(const rawToken of fragment.slice(1).split('/')){
   const token=rawToken.replace(/~1/g,'/').replace(/~0/g,'~');
   if(Array.isArray(node)&&/^\d+$/.test(token)){
    const idx=Number(token);
    if(idx>=node.length)return null;
    node=node[idx];
   }else if(node&&typeof node==='object'&&token in (node as Record<string,unknown>)){
    node=(node as Record<string,unknown>)[token];
   }else{
    return null;
   }
  }
 }
 return {url,node};
}
function extractVersionValues(baseUrl:string,subschema:unknown,schemasByUrl:ReadonlyMap<string,unknown>,visited:Set<string>):Set<number>|null {
 if(!subschema||typeof subschema!=='object'||Array.isArray(subschema))return null;
 const obj=subschema as Record<string,unknown>;
 if(typeof obj.$ref==='string'){
  const key=baseUrl+'\0'+obj.$ref;
  if(visited.has(key))return null;
  const nextVisited=new Set(visited);nextVisited.add(key);
  const target=resolveSchemaRef(baseUrl,obj.$ref,schemasByUrl);
  return target?extractVersionValues(target.url,target.node,schemasByUrl,nextVisited):null;
 }
 if(typeof obj.const==='number'&&Number.isInteger(obj.const))return new Set([obj.const]);
 if(Array.isArray(obj.enum)){
  const ints=obj.enum.filter((v):v is number=>typeof v==='number'&&Number.isInteger(v));
  if(ints.length)return new Set(ints);
 }
 for(const combinator of ['oneOf','anyOf'] as const){
  const branches=obj[combinator];
  if(Array.isArray(branches)&&branches.length){
   const collected=new Set<number>();
   for(const branch of branches){
    const found=extractVersionValues(baseUrl,branch,schemasByUrl,new Set(visited));
    if(!found)return null;
    for(const v of found)collected.add(v);
   }
   if(collected.size)return collected;
  }
 }
 return null;
}
function collectObjectSchemaVersions(baseUrl:string,schema:unknown,schemasByUrl:ReadonlyMap<string,unknown>,visited:Set<string>):Set<number>|null {
 if(!schema||typeof schema!=='object'||Array.isArray(schema))return null;
 const obj=schema as Record<string,unknown>;
 if(typeof obj.$ref==='string'){
  const key=baseUrl+'\0'+obj.$ref;
  if(visited.has(key))return null;
  const nextVisited=new Set(visited);nextVisited.add(key);
  const target=resolveSchemaRef(baseUrl,obj.$ref,schemasByUrl);
  return target?collectObjectSchemaVersions(target.url,target.node,schemasByUrl,nextVisited):null;
 }
 const props=obj.properties&&typeof obj.properties==='object'&&!Array.isArray(obj.properties)?obj.properties as Record<string,unknown>:null;
 const direct=props&&'schema_version' in props?extractVersionValues(baseUrl,props.schema_version,schemasByUrl,new Set(visited)):null;
 for(const combinator of ['oneOf','anyOf'] as const){
  const branches=obj[combinator];
  if(Array.isArray(branches)&&branches.length){
   const collected=new Set<number>();
   let allKnown=true;
   for(const branch of branches){
    const found=collectObjectSchemaVersions(baseUrl,branch,schemasByUrl,new Set(visited));
    if(!found){allKnown=false;break;}
    for(const v of found)collected.add(v);
   }
   if(allKnown&&collected.size){
    if(!direct)return collected;
    return new Set([...direct].filter(v=>collected.has(v)));
   }
  }
 }
 if(direct)return direct;
 if(Array.isArray(obj.allOf)){
  let narrowed:Set<number>|null=null;
  for(const branch of obj.allOf){
   const found=collectObjectSchemaVersions(baseUrl,branch,schemasByUrl,new Set(visited));
   if(found){
    const prev:Set<number>|null=narrowed;
    narrowed=prev?new Set([...prev].filter((v:number)=>found.has(v))):found;
   }
  }
  if(narrowed)return narrowed;
 }
 return null;
}
/** Recheck source bytes on every admission; reuse only the unchanged compiled contract. */
async function compileContractValidator(toolkit:string,path:string):Promise<CompiledContract>{
 const assets=resolve(toolkit,'references/assets'),schemas=new Map<string,any>(),bytes=new Map<string,string>();
 const load=async(file:string):Promise<void>=>{
  const inside=relative(assets,file);if(isAbsolute(inside)||inside==='..'||inside.startsWith('..'+sep)||!file.endsWith('.schema.json'))throw Error('SCHEMA_UNAVAILABLE');
  if(schemas.has(file))return;
  const raw=await safeRead(toolkit,relative(toolkit,file).split(sep).join('/')),schema=JSON.parse(raw),dependencies=new Set<string>();
  schemas.set(file,schema);bytes.set(file,raw);
  const walk=(value:unknown):void=>{if(!value||typeof value!=='object')return;for(const [key,child] of Object.entries(value)){if(key==='$ref'&&typeof child==='string'&&!child.startsWith('#')){const [target,...fragment]=child.split('#');if(/^[a-z]+:/i.test(target)||isAbsolute(target)||target.includes('\\'))throw Error('SCHEMA_UNAVAILABLE');const dependency=resolve(dirname(file),target);dependencies.add(dependency);(value as Record<string,unknown>)[key]=pathToFileURL(dependency).href+(fragment.length?'#'+fragment.join('#'):'');}else walk(child)}};
  schema.$id=pathToFileURL(file).href;walk(schema);for(const dependency of dependencies)await load(dependency);
 };
 const file=resolve(toolkit,path);await load(file);
 const basis=createHash('sha256').update(JSON.stringify([...bytes].sort(([a],[b])=>a.localeCompare(b)))).digest('hex'),cached=compiledContracts.get(file);
 if(cached?.basis===basis)return cached;
 const ajv=new (Ajv2020 as unknown as new(options:unknown)=>any)({strict:false,allErrors:false});(addFormats as unknown as (ajv:any)=>void)(ajv);
 const schemasByUrl=new Map<string,unknown>();
 for(const schema of schemas.values()){ajv.addSchema(schema,schema.$id);schemasByUrl.set(schema.$id,schema);}
 const rootUrl=pathToFileURL(file).href;
 const validate=ajv.getSchema(rootUrl) as (value:unknown)=>boolean;
 const declaredVersions=collectObjectSchemaVersions(rootUrl,schemas.get(file),schemasByUrl,new Set());
 const compiled:CompiledContract={basis,validate,declaredVersions};
 compiledContracts.delete(file);compiledContracts.set(file,compiled);
 if(compiledContracts.size>128)compiledContracts.delete(compiledContracts.keys().next().value!);
 return compiled;
}
export async function contractValidator(toolkit:string,path:string){
 return (await compileContractValidator(toolkit,path)).validate;
}
const parentFamily:Record<string,string>={source_spec:'specification',plan:'root-plan',phase:'phase',task:'task'};
export function buildRelationships(artifacts:Artifact[],catalog:Catalog):{relationships:Relationship[];unresolved:Unresolved[]} {
 const relationships:Relationship[]=[],unresolved:Unresolved[]=[];
 function link(a:Artifact,family:string,id:unknown,field:string,scope:Record<string,unknown>={},digest?:unknown,stageId?:string){if(typeof id!=='string')return;const matches=artifacts.filter(t=>t.family===family&&t.id===id&&Object.entries(scope).every(([key,val])=>t.data[key]===val));const t=matches.length===1?matches[0]:undefined;if(!t||digest&&t.data.__digest!==digest){unresolved.push({source:a.path,field,targetId:id,reason:t?'Referenced digest does not match':'Referenced artifact unavailable or ambiguous'});return}relationships.push({source:a.path,target:t.path,field,...(stageId?{stageId}: {})});}
 for(const a of artifacts){const f=catalog.families.find(f=>f.name===a.family);for(const b of f?.relationships.bindings??[]){const scope=['phase','task'].includes(b.name)?{plan_id:a.data.plan_id}:{};link(a,parentFamily[b.name],a.data[b.field],b.field,scope)}
 if(a.family==='root-plan'&&Array.isArray(a.data.phase_index))for(const row of a.data.phase_index as Record<string,unknown>[])if(row&&typeof row==='object')link(a,'phase',row.id,'phase_index',{plan_id:a.id});
 if(a.family==='phase'&&Array.isArray(a.data.task_index))for(const row of a.data.task_index as Record<string,unknown>[])if(row&&typeof row==='object')link(a,'task',row.id,'task_index',{plan_id:a.data.plan_id,phase_id:a.id});
 if(a.family==='task')for(const id of a.data.depends_on as unknown[]??[])link(a,'task',id,'depends_on',{plan_id:a.data.plan_id});
 if(a.family==='outline-specification'){for(const stage of a.data.stages as Record<string,unknown>[]??[]){
  const stageId=String(stage.id);
  const specTarget=artifacts.find(t=>t.family==='specification'&&t.id===stage.specification_id);
  if(specTarget&&specTarget.data.project!==a.data.project){
   unresolved.push({source:a.path,field:'stages.specification_id',targetId:specTarget.id,reason:'Project mismatch'});
  }else{
   link(a,'specification',stage.specification_id,'stages.specification_id',{},undefined,stageId);
   const closure=stage.closure as Record<string,unknown>|null;
   if(closure&&typeof closure.plan_id==='string'){
    link(a,'root-plan',closure.plan_id,'stages.closure.plan_id',{source_spec_id:stage.specification_id},undefined,stageId);
    const final=closure.final_review as Record<string,unknown>;
    link(a,'final-workflow-review',final?.id,'stages.closure.final_review',{plan_id:closure.plan_id},final?.sha256,stageId);
   }
  }
  const taskPlanTarget=artifacts.find(t=>t.family==='task-plan'&&t.id===stage.task_plan_id);
  if(taskPlanTarget&&taskPlanTarget.data.project!==a.data.project){
   unresolved.push({source:a.path,field:'stages.task_plan_id',targetId:taskPlanTarget.id,reason:'Project mismatch'});
  }else{
   link(a,'task-plan',stage.task_plan_id,'stages.task_plan_id',{},undefined,stageId);
  }
 }}
 if(['implementation-review','final-workflow-review'].includes(a.family))link(a,'specification',a.data.specification_id,'specification_id');
 const refs: [string,string,unknown][]=[];
 if(a.family==='accepted-task-result'){refs.push(['executor-result','executor_result',a.data.executor_result]);if(a.data.implementation_review)refs.push(['implementation-review','implementation_review',a.data.implementation_review])}
 if(a.family==='final-workflow-review'){for(const ref of a.data.accepted_results as unknown[]??[])refs.push(['accepted-task-result','accepted_results',ref]);for(const ref of a.data.accepted_reviews as unknown[]??[])refs.push(['implementation-review','accepted_reviews',ref]);const stage=a.data.stage_binding as Record<string,unknown>|null;if(stage)link(a,'outline-specification',stage.outline_id,'stage_binding.outline_id')}
 for(const [family,field,value] of refs){const ref=value as Record<string,unknown>;const scope:Record<string,unknown>={plan_id:a.data.plan_id};if(['executor-result','accepted-task-result'].includes(family))scope.task_id=ref.task_id??a.data.task_id;else if(a.family==='accepted-task-result')scope.task_id=a.data.task_id;link(a,family,ref.id,field,scope,ref.sha256)}
 }
 // An ordinary spec or task-plan associated with multiple outline stages has no selected owner.
 for(const stageField of ['stages.specification_id','stages.task_plan_id'] as const){
  const stageLinks=relationships.filter(r=>r.field===stageField);
  for(const target of new Set(stageLinks.map(r=>r.target))){
   const edges=stageLinks.filter(r=>r.target===target);
   if(edges.length>1){
    for(const edge of edges)unresolved.push({source:edge.source,field:edge.field,targetId:artifacts.find(a=>a.path===target)!.id,reason:'Duplicate outline association'});
    for(let i=relationships.length-1;i>=0;i--)if(relationships[i].field===stageField&&relationships[i].target===target)relationships.splice(i,1);
   }
  }
 }
 return {relationships,unresolved};
}
export interface SourceMember { id:string; root:string; prefix:string }
export interface GraphReadOptions {catalogOnly?:boolean;includeTaskPlans?:boolean;expandFiles?:boolean}
export async function readOrchestration(root:string,toolkit:string,loaded:{catalog:Catalog;path:string},store:ContentStore,members:SourceMember[]=[],workspaceId?:string,options:GraphReadOptions={}):Promise<{artifacts:Artifact[];relationships:Relationship[];unresolved:Unresolved[];diagnostics:Diagnostic[];blockingQuestions:Map<string,number>}> {
 const artifacts:Artifact[]=[],diagnostics:Diagnostic[]=[],rawBlocking=new Map<string,number>();const base=dirname(loaded.path);
 for(const f of loaded.catalog.families.filter(f=>f.anchor==='workspace_root'&&(!options.catalogOnly||['specification','outline-specification'].includes(f.name)||options.includeTaskPlans&&f.name==='task-plan'))){
  const compiledVariants:{representation:string;prefix:string;pattern:RegExp;validate:(value:unknown)=>boolean;declaredVersions:Set<number>|null}[]=[];
  for(const variant of [{schema:f.schema,representation:f.representation,locator:f.locator},...f.read_variants??[]]){
   let compiled:CompiledContract;
   try{compiled=await compileContractValidator(toolkit,base+'/'+variant.schema.path)}catch{diagnostics.push({code:'SCHEMA_UNAVAILABLE',message:'Unsupported artifact schema',source:f.name});continue}
   const prefix=variant.locator.template.split('{')[0].replace(/\/$/,'');
   const escaped=variant.locator.template.split(/(\{[a-z_]+\})/).map(part=>part.startsWith('{')?'(?<'+part.slice(1,-1)+'>[^/]+)':part.replace(/[.*+?^$()|[\]\\]/g,'\\$&')).join('');
   compiledVariants.push({representation:variant.representation,prefix,pattern:new RegExp('^'+escaped+'$'),validate:compiled.validate,declaredVersions:compiled.declaredVersions});
  }
  const filesByPrefix=new Map<string,string[]>();
  const candidatesByPath=new Map<string,{variant:typeof compiledVariants[number];groups:Record<string,string>}[]>();
  for(const variant of compiledVariants){
   let files=filesByPrefix.get(variant.prefix);
   if(!files){files=(await filesWithin(root,variant.prefix)).slice(0,5000);filesByPrefix.set(variant.prefix,files);}
   for(const path of files){
    const match=variant.pattern.exec(path);
    if(!match?.groups)continue;
    const list=candidatesByPath.get(path);
    if(list)list.push({variant,groups:match.groups});else candidatesByPath.set(path,[{variant,groups:match.groups}]);
   }
  }
  for(const [path,entries] of candidatesByPath){
   let raw:string;
   try{raw=await safeRead(root,path)}catch{diagnostics.push({code:'ARTIFACT_UNSUPPORTED',message:'Artifact failed current schema or canonical-location checks',source:path});continue}
   const parsedByRep=new Map<string,Record<string,unknown>|null>();
   const parseFor=(representation:string):Record<string,unknown>|null=>{
    if(parsedByRep.has(representation))return parsedByRep.get(representation)!;
    let parsed:unknown=null;
    try{parsed=representation==='yaml'?parse(raw):frontmatter(raw).data}catch{parsed=null}
    const record=parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed as Record<string,unknown>:null;
    parsedByRep.set(representation,record);
    return record;
   };
   const parsedEntries=entries.flatMap(entry=>{const data=parseFor(entry.variant.representation);return data?[{...entry,data}]:[]});
   const entriesByRep=new Map<string,typeof parsedEntries>();
   for(const entry of parsedEntries){const list=entriesByRep.get(entry.variant.representation);if(list)list.push(entry);else entriesByRep.set(entry.variant.representation,[entry]);}
   const narrowed:typeof parsedEntries=[];
   for(const repEntries of entriesByRep.values()){
    const declaredVersion=typeof repEntries[0].data.schema_version==='number'&&Number.isInteger(repEntries[0].data.schema_version)?repEntries[0].data.schema_version:null;
    if(declaredVersion!==null){
     const byVersion=repEntries.filter(entry=>entry.variant.declaredVersions?.has(declaredVersion));
     narrowed.push(...(byVersion.length?byVersion:repEntries.filter(entry=>entry.variant.declaredVersions===null)));
    }else{
     narrowed.push(...repEntries);
    }
   }
   const admitted:typeof narrowed=[];
   for(const entry of narrowed){
    const {data,groups,variant}=entry;
    if(!variant.validate(data))continue;
    if(data[f.identity.field]!==groups.id||!f.lifecycle.states.includes(groups.state??'current'))continue;
    if(f.relationships.bindings.some(b=>groups[b.name]&&data[b.field]!==groups[b.name]))continue;
    if(['agenda','sprint','semantic-model'].includes(f.name)){
     if(!workspaceId||data.workspace_id!==workspaceId||(typeof data.last_updated==='string'&&typeof data.date_created==='string'&&data.last_updated<data.date_created)||(f.name==='sprint'&&typeof data.start_date==='string'&&typeof data.end_date==='string'&&data.end_date<data.start_date))continue;
    }
    admitted.push(entry);
   }
   if(admitted.length===0){
    diagnostics.push({code:'ARTIFACT_UNSUPPORTED',message:'Artifact failed current schema or canonical-location checks',source:path});
    continue;
   }
   if(admitted.length>1){
    diagnostics.push({code:'ARTIFACT_DUPLICATE',message:'Ambiguous artifact schema or representation',source:path});
    continue;
   }
   const {data,groups}=admitted[0];
   const ref=options.catalogOnly?undefined:store.register(root,path,'artifact',String(data.title??data.name??data.id));const references:Reference[]=[];
   if(f.name==='specification'||f.name==='outline-specification')rawBlocking.set(path,countBlockingOpenQuestions(data));
   data.__digest=createHash('sha256').update(raw).digest('hex');const projected=options.catalogOnly?Object.fromEntries(['id','date_created','last_updated','purpose','component','version','repository_ids'].filter(k=>data[k]!==undefined).map(k=>[k,data[k]])):data;artifacts.push({id:String(data.id),family:f.name,artifactType:String(data.artifact_type),title:String(data.title??data.name??data.goal??data.id),schemaVersion:Number(data.schema_version),status:typeof data.status==='string'?data.status:typeof data.result_state==='string'?data.result_state:typeof data.verdict==='string'?data.verdict:null,lifecycle:groups.state??'current',path,contentRef:ref,data:projected,references});
  }
 }
 // Never choose one lifecycle location for duplicate family IDs within a binding namespace.
 const duplicates=new Set<string>();const key=(a:Artifact)=>[a.family,a.id,...(loaded.catalog.families.find(f=>f.name===a.family)?.locator.variables??[]).filter(v=>!['id','state'].includes(v)).map(v=>a.data[(loaded.catalog.families.find(f=>f.name===a.family)?.relationships.bindings??[]).find(b=>b.name===v)?.field??v])].join(':');const seen=new Set<string>();for(const a of artifacts){if(seen.has(key(a)))duplicates.add(key(a));seen.add(key(a))}const unique=artifacts.filter(a=>!duplicates.has(key(a)));for(const a of artifacts.filter(a=>duplicates.has(key(a))))diagnostics.push({code:'ARTIFACT_DUPLICATE',message:'Duplicate artifact identity',source:a.path});
 const blockingQuestions=new Map<string,number>();for(const a of unique){const q=rawBlocking.get(a.path);if(q!==undefined)blockingQuestions.set(a.path,q);}
 if(options.catalogOnly)return {artifacts:unique,relationships:[],unresolved:[],diagnostics,blockingQuestions};
 for(const artifact of options.expandFiles===false?[]:unique){
  const paths:{path:string;kind?:string}[]=[];
  for(const value of artifact.data.source_knowledge as unknown[]??[]){const p=typeof value==='string'?value:(value as Record<string,unknown>)?.path;if(typeof p==='string')paths.push({path:p,kind:'note'})}
  for(const p of artifact.data.related_handoffs as unknown[]??[])if(typeof p==='string')paths.push({path:p,kind:'executor-result'});
  for(const field of ['source_files','target_files','forbidden_files'])for(const p of artifact.data[field] as unknown[]??[])if(typeof p==='string')paths.push({path:p});
  const declaredEvidence=(value:unknown):void=>{if(!value||typeof value!=='object')return;if(Array.isArray(value)){value.forEach(declaredEvidence);return;}const row=value as Record<string,unknown>;if(row.type==='source_code'&&typeof row.path==='string')paths.push({path:row.path});for(const child of Object.values(row))declaredEvidence(child);};
  for(const field of ['nodes','business_flow','implementation_flow','context','obligations'])declaredEvidence(artifact.data[field]);
  for(const {path:p,kind} of paths){const canonical=unique.find(a=>a.path===p);
   if(canonical){artifact.references.push({label:p,kind:canonical.family,sourceScope:'workspace',contentRef:canonical.contentRef,...(!canonical.contentRef?{reason:'Referenced artifact unavailable'}:{})});continue}
   if(kind==='note'||p.startsWith('.work-bundle/knowledge/notes/')){const ref=p.startsWith('.work-bundle/knowledge/notes/')?store.register(root,p,'note',p):undefined;artifact.references.push({label:p,kind:'note',sourceScope:'workspace',contentRef:ref,...(!ref?{reason:'Declared note unavailable or excluded'}:{})});continue}
   if(kind==='executor-result'||p.startsWith('.work-bundle/orchestration/')){artifact.references.push({label:p,kind:kind??'orchestration-artifact',sourceScope:'workspace',reason:'Declared artifact unavailable or unsupported'});continue}
   const explicit=members.filter(m=>m.prefix&&p.startsWith(m.prefix+'/'));
   const candidates:{ref:string;scope:string}[]=[];
   if(!explicit.length&&!members.some(member=>member.root===root)){const ref=store.register(root,p,'project-file',p);if(ref)candidates.push({ref,scope:'workspace'});}
   // Historical declarations may be repository-relative. Resolve an admitted
   // exact file uniquely; an explicit member prefix never falls back elsewhere.
   for(const member of explicit.length?explicit:members){const rel=relative(root,member.root);if(rel.startsWith('..')||isAbsolute(rel))continue;try{safeDirectory(root,rel);const path=explicit.length?p.slice(member.prefix.length+1):p;const ref=store.register(member.root,path,'project-file',p,member.id);if(ref&&!candidates.some(candidate=>candidate.ref===ref))candidates.push({ref,scope:member.id});}catch{}}
   const selected=candidates.length===1?candidates[0]:undefined;
   artifact.references.push({label:p,kind:'project-file',sourceScope:selected?.scope??(explicit.length===1?explicit[0].id:'workspace'),contentRef:selected?.ref,...(!selected?{reason:'Declared file unavailable, ambiguous, or excluded'}:{})});
  }
 }
 const graph=buildRelationships(unique,loaded.catalog);
 if(workspaceId){const presentation=taskPlanPresentation(unique,loaded.catalog,workspaceId,store,members,options.expandFiles!==false);graph.relationships.push(...presentation.relationships);graph.unresolved.push(...presentation.unresolved);}
 return {artifacts:unique,...graph,diagnostics,blockingQuestions};
}

/** Index metadata is a derived ordering hint only. It never registers content,
 * resolves identities, supplies workflow authority or substitutes for detail admission. */
export async function indexedActivity(root:string,catalog:Catalog):Promise<{date?:string;incomplete:boolean}>{
 let date:string|undefined,time=-Infinity,incomplete=false;
 for(const f of catalog.families.filter(f=>f.anchor==='workspace_root'&&f.index?.path)){
  try{const text=await safeRead(root,f.index!.path!);for(const line of text.split('\n').filter(Boolean)){const row=JSON.parse(line);for(const key of ['date_created','last_updated','created_at','updated_at','started_at','accepted_at']){const value=row[key];if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value))continue;const n=activityTimestamp(value);if(Number.isFinite(n)&&n>time){time=n;date=value;}}}}catch{incomplete=true;}
 }
 return {date,incomplete};
}

function validCalendarDay(value:unknown):string|null{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value))return null;
 const day=value.slice(0,10),parsed=new Date(day+'T00:00:00Z');
 return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===day?day:null;
}

const SUPERSEDED_STATUS_RE=/^(superseded|deprecated|retired|obsolete)$/i;
function isSupersededArtifact(status:string|null|undefined,lifecycle?:string|null):boolean{
 return lifecycle==='superseded'||SUPERSEDED_STATUS_RE.test((status??'').trim());
}

/** Fold derived plan/task/result index rows onto their declared specification ID without opening task files. */
export async function readPlanIndexSummary(root:string,catalog:Catalog):Promise<{spans:Map<string,{start:string;end:string}>;planHints:Map<string,PlanIndexSummaryHint>;recentOutcomes:WorkspaceRecentOutcome[]}>{
 const spans=new Map<string,{start:string;end:string}>(),planToSpec=new Map<string,string>();
 const planMeta=new Map<string,{sourceSpecId:string;planStatus:string|null;lastUpdated:string|null;tasks:Map<string,{status:string|null}>;results:Map<string,{state:string;stamp:string}>;reviews:Map<string,{verdict:string;stamp:string}>;accepted:Set<string>;hasReviews:boolean;finalAccepted:boolean}>();
 const recentOutcomes:WorkspaceRecentOutcome[]=[];
 const record=(specId:string,value:unknown)=>{const day=validCalendarDay(value);if(!day)return;const prev=spans.get(specId);if(!prev)spans.set(specId,{start:day,end:day});else{if(day<prev.start)prev.start=day;if(day>prev.end)prev.end=day;}};
 const readLines=async(name:string):Promise<Record<string,unknown>[]>=>{
  const indexPath=catalog.families.find(f=>f.name===name)?.index?.path;if(!indexPath)return [];
  try{const text=await safeRead(root,indexPath);const rows:Record<string,unknown>[]=[];for(const line of text.split('\n').filter(Boolean)){const parsed=JSON.parse(line);if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))rows.push(parsed as Record<string,unknown>);}return rows;}catch{return [];}
 };
 for(const row of await readLines('root-plan')){
  const planStatus=typeof row.status==='string'?row.status:null;
  if(isSupersededArtifact(planStatus))continue;
  if(typeof row.id==='string'&&typeof row.source_spec_id==='string'&&row.source_spec_id){
   planToSpec.set(row.id,row.source_spec_id);
   record(row.source_spec_id,row.date_created);record(row.source_spec_id,row.last_updated);
   const lastUpdated=typeof row.last_updated==='string'?row.last_updated:typeof row.date_created==='string'?row.date_created:null;
   planMeta.set(row.id,{sourceSpecId:row.source_spec_id,planStatus,lastUpdated,tasks:new Map(),results:new Map(),reviews:new Map(),accepted:new Set(),hasReviews:false,finalAccepted:false});
  }
 }
 if(!planToSpec.size)return {spans,planHints:new Map(),recentOutcomes};
 const [phases,tasks,results,reviews,accepted,finals]=await Promise.all(['phase','task','executor-result','implementation-review','accepted-task-result','final-workflow-review'].map(readLines));
 const updatePlanStamp=(meta:{lastUpdated:string|null},row:Record<string,unknown>)=>{for(const key of ['accepted_at','last_updated','date_created']){const v=row[key];if(typeof v==='string'&&(!meta.lastUpdated||v>meta.lastUpdated))meta.lastUpdated=v;}};
 for(const row of phases){const specId=typeof row.plan_id==='string'?planToSpec.get(row.plan_id):undefined;if(!specId)continue;for(const key of ['date_created','last_updated'])record(specId,row[key]);}
 for(const row of tasks){
  const planId=typeof row.plan_id==='string'?row.plan_id:undefined;const specId=planId?planToSpec.get(planId):undefined;if(!specId||!planId)continue;
  for(const key of ['date_created','last_updated'])record(specId,row[key]);
  const meta=planMeta.get(planId);if(meta&&typeof row.id==='string'){meta.tasks.set(row.id,{status:typeof row.status==='string'?row.status:null});updatePlanStamp(meta,row);}
 }
 for(const row of results){
  const planId=typeof row.plan_id==='string'?row.plan_id:undefined;const meta=planId?planMeta.get(planId):undefined;if(!meta)continue;
  const taskId=typeof row.task_id==='string'?row.task_id:undefined;const state=typeof row.result_state==='string'?row.result_state:'';
  const stamp=String(row.last_updated??row.date_created??'');
  if(taskId){const prev=meta.results.get(taskId);if(!prev||stamp>=prev.stamp)meta.results.set(taskId,{state,stamp});}
  updatePlanStamp(meta,row);
 }
 for(const row of reviews){
  const planId=typeof row.plan_id==='string'?row.plan_id:undefined;const meta=planId?planMeta.get(planId):undefined;
  const stamp=typeof row.last_updated==='string'?row.last_updated:typeof row.date_created==='string'?row.date_created:null;
  if(meta){meta.hasReviews=true;const taskId=typeof row.task_id==='string'?row.task_id:undefined;const verdict=typeof row.verdict==='string'?row.verdict:'';if(taskId){const prev=meta.reviews.get(taskId);if(!prev||(stamp??'')>=prev.stamp)meta.reviews.set(taskId,{verdict,stamp:stamp??''});}updatePlanStamp(meta,row);}
  if(typeof row.id==='string')recentOutcomes.push({id:row.id,family:'implementation-review',title:row.id,planId:planId??null,taskId:typeof row.task_id==='string'?row.task_id:null,verdictOrStatus:typeof row.verdict==='string'?row.verdict:null,recordedAt:stamp});
 }
 for(const row of accepted){
  const planId=typeof row.plan_id==='string'?row.plan_id:undefined;const specId=planId?planToSpec.get(planId):undefined;
  const stamp=typeof row.accepted_at==='string'?row.accepted_at:typeof row.last_updated==='string'?row.last_updated:typeof row.date_created==='string'?row.date_created:null;
  if(specId)for(const key of ['date_created','last_updated','started_at','accepted_at'])record(specId,row[key]);
  const meta=planId?planMeta.get(planId):undefined;
  if(meta&&typeof row.task_id==='string'){meta.accepted.add(row.task_id);updatePlanStamp(meta,row);}
  if(typeof row.id==='string')recentOutcomes.push({id:row.id,family:'accepted-task-result',title:row.id,planId:planId??null,taskId:typeof row.task_id==='string'?row.task_id:null,verdictOrStatus:'accepted',recordedAt:stamp});
 }
 for(const row of finals){
  const planId=typeof row.plan_id==='string'?row.plan_id:undefined;const specId=planId?planToSpec.get(planId):undefined;
  const stamp=typeof row.last_updated==='string'?row.last_updated:typeof row.date_created==='string'?row.date_created:null;
  if(specId)for(const key of ['date_created','last_updated'])record(specId,row[key]);
  const meta=planId?planMeta.get(planId):undefined;
  if(meta){if(row.verdict==='accept')meta.finalAccepted=true;updatePlanStamp(meta,row);}
  if(typeof row.id==='string')recentOutcomes.push({id:row.id,family:'final-workflow-review',title:row.id,planId:planId??null,taskId:null,verdictOrStatus:typeof row.verdict==='string'?row.verdict:null,recordedAt:stamp});
 }
 const planHints=new Map<string,PlanIndexSummaryHint>();
 for(const [planId,meta] of planMeta){
  const counts:StageCounts={total:meta.tasks.size,planned:0,inProgress:0,completed:0,blocked:0,accepted:0};
  for(const [taskId,info] of meta.tasks){
   if(meta.accepted.has(taskId)){counts.accepted++;continue;}
   const resState=meta.results.get(taskId)?.state??'';
   const revVerdict=meta.reviews.get(taskId)?.verdict??'';
   if(resState==='blocked'||revVerdict==='repair'||revVerdict==='blocked')counts.blocked++;
   else if(resState==='completed'||resState==='implemented')counts.completed++;
   else if(resState==='partial'||info.status==='in_progress')counts.inProgress++;
   else counts.planned++;
  }
  const hint:PlanIndexSummaryHint={planId,sourceSpecId:meta.sourceSpecId,planStatus:meta.planStatus,lastUpdated:meta.lastUpdated,stageCounts:counts,hasReviews:meta.hasReviews,finalAccepted:meta.finalAccepted};
  const existing=planHints.get(meta.sourceSpecId);
  if(!existing||(hint.lastUpdated??'')>(existing.lastUpdated??'')||((hint.lastUpdated??'')===(existing.lastUpdated??'')&&hint.planId>existing.planId)){planHints.set(meta.sourceSpecId,hint);}
 }
 recentOutcomes.sort((a,b)=>(b.recordedAt??'').localeCompare(a.recordedAt??'')||a.id.localeCompare(b.id));
 return {spans,planHints,recentOutcomes:recentOutcomes.slice(0,8)};
}

/** Fold derived plan/task/result index dates onto their declared specification ID without opening task files. */
export async function readPlanSpanIndex(root:string,catalog:Catalog):Promise<Map<string,{start:string;end:string}>>{
 return (await readPlanIndexSummary(root,catalog)).spans;
}

export function buildActivityRoots(artifacts:readonly Artifact[],planSpans?:ReadonlyMap<string,{start:string;end:string}>):ActivityRoot[]{
 const out:ActivityRoot[]=[];
 for(const a of artifacts){
  if(a.family!=='specification'&&a.family!=='outline-specification'&&a.family!=='task-plan')continue;
  const created=validCalendarDay(a.data.date_created),updated=validCalendarDay(a.data.last_updated);
  let dates:string[];
  if(isSupersededArtifact(a.status,a.lifecycle)){
   // Superseded records often receive later cleanup last_updated stamps; anchor to creation date instead of stretching across weeks.
   dates=created?[created]:updated?[updated]:[];
  }else{
   dates=[created,updated].filter((d):d is string=>d!==null);
   if(a.family!=='task-plan'){const span=planSpans?.get(a.id);if(span){dates.push(span.start,span.end);}}
  }
  if(!dates.length)continue;
  dates.sort();
  const startDate=dates[0],endDate=dates[dates.length-1];
  const sourceSpecId=typeof a.data.source_spec_id==='string'?a.data.source_spec_id:a.data.source_spec_id===null?null:undefined;
  out.push({id:a.id,title:a.title,family:a.family,status:a.status,lifecycle:a.lifecycle,path:a.path,startDate,endDate,...(sourceSpecId!==undefined?{sourceSpecId}:{})});
 }
 return out.sort((a,b)=>a.startDate.localeCompare(b.startDate)||b.endDate.localeCompare(a.endDate)||a.id.localeCompare(b.id));
}

// Normalized GUI interval input is deliberately separate from toolkit schemas:
// current task schemas guarantee date metadata, not execution telemetry.
import type { ExecutionInterval, RecordedTimestamp, TaskTiming, TimelinePlan, TaskItem, TaskCategory } from '../shared/contracts.ts';
export function recordedTimestamp(value:unknown,field:string,meaning:string,source:string):RecordedTimestamp|null {
 if(typeof value!=='string')return null;
 if(/^\d{4}-\d{2}-\d{2}$/.test(value))return {value,field,meaning,source,precision:'date',timezone:null};
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.test(value))return null;
 const offset=value.match(/(Z|[+-]\d{2}:\d{2})$/)?.[1]??null;
 return {value,field,meaning,source,precision:value.includes('.')?'millisecond':'second',timezone:offset};
}
export function aggregateTaskTiming(taskId:string,planId:string,intervals:ExecutionInterval[],metadata:RecordedTimestamp[]=[]):TaskTiming {
 const bound=intervals.filter(i=>i.taskId===taskId&&i.planId===planId);
 const timestamps=[...metadata,...bound.flatMap(i=>i.end?[i.start,i.end]:[i.start])];
 const ranges:{start:number;end:number}[]=[];let partial=false;
 for(const i of bound){const start=Date.parse(i.start.value),end=i.end?Date.parse(i.end.value):NaN;
  if(i.completeness!=='complete'||!i.end||!i.start.timezone||!i.end.timezone||i.start.precision==='date'||i.end.precision==='date'||!Number.isFinite(start)||!Number.isFinite(end)||end<start){partial=true;continue}
  ranges.push({start,end});
 }
 ranges.sort((a,b)=>a.start-b.start);let total=0,last:{start:number;end:number}|undefined;
 for(const range of ranges){if(!last){last={...range};continue}if(range.start<=last.end)last.end=Math.max(last.end,range.end);else{total+=last.end-last.start;last={...range}}}if(last)total+=last.end-last.start;
 return {state:ranges.length?(partial?'partial':'available'):(bound.length?'partial':'unavailable'),totalMs:ranges.length?total:null,
  basis:bound.length?'Union of explicitly task-bound, timezone-qualified complete execution intervals; overlapping intervals counted once. Incomplete intervals excluded.':'No task-bound execution timing recorded; creation/update dates are metadata.',
  intervals:bound,timestamps,sources:[...new Set([...bound.map(i=>i.source),...metadata.map(i=>i.source)])]};
}
function stringList(value:unknown):string[] {
 if(!Array.isArray(value))return [];
 const out:string[]=[];
 for(const item of value){
  if(typeof item==='string'&&item.trim())out.push(item.trim());
  else if(item&&typeof item==='object'&&!Array.isArray(item)){
   const row=item as Record<string,unknown>;
   const text=typeof row.summary==='string'?row.summary:typeof row.description==='string'?row.description:typeof row.text==='string'?row.text:typeof row.statement==='string'?row.statement:typeof row.title==='string'?row.title:undefined;
   if(text&&text.trim())out.push(text.trim());
  }
 }
 return out;
}
function validationEntries(value:unknown):TaskValidationEntry[] {
 if(!Array.isArray(value))return [];
 const out:TaskValidationEntry[]=[];
 for(const item of value){
  if(typeof item==='string'&&item.trim()){out.push({summary:item.trim()});continue;}
  if(!item||typeof item!=='object'||Array.isArray(item))continue;
  const row=item as Record<string,unknown>;
  const id=typeof row.id==='string'?row.id:undefined;
  const kind=typeof row.kind==='string'?row.kind:undefined;
  const mechanism=typeof row.mechanism==='string'?row.mechanism:row.process&&typeof row.process==='object'&&Array.isArray((row.process as Record<string,unknown>).argv)?((row.process as Record<string,unknown>).argv as unknown[]).filter((v):v is string=>typeof v==='string').join(' '):undefined;
  const expected=typeof row.expected==='string'?row.expected:undefined;
  const summary=expected??mechanism??(typeof row.capability_reason==='string'?row.capability_reason:undefined)??id??kind??'Validation check';
  out.push({...(id?{id}:{}),...(kind?{kind}:{}),...(mechanism?{mechanism}:{}),...(expected?{expected}:{}),summary});
 }
 return out;
}
function latestArtifact(items:readonly Artifact[]):Artifact|undefined {
 if(!items.length)return undefined;
 const stamp=(a:Artifact)=>String(a.data.accepted_at??a.data.last_updated??a.data.date_created??'');
 return [...items].sort((a,b)=>stamp(b).localeCompare(stamp(a))||b.path.localeCompare(a.path))[0];
}
function reviewSummaryOf(review:Artifact):TaskReviewSummary {
 const findings=Array.isArray(review.data.findings)?review.data.findings:[];
 const verdict=typeof review.data.verdict==='string'?review.data.verdict:review.status;
 const explicit=typeof review.data.summary==='string'&&review.data.summary.trim()?review.data.summary.trim():typeof review.data.rationale==='string'&&review.data.rationale.trim()?review.data.rationale.trim():null;
 const summary=explicit??(verdict?`${verdict}${findings.length?` (${findings.length} finding${findings.length===1?'':'s'})`:''}`:null);
 const lastUpdated=typeof review.data.last_updated==='string'?review.data.last_updated:typeof review.data.date_created==='string'?review.data.date_created:null;
 return {id:review.id,path:review.path,verdict,summary,findingsCount:findings.length,lastUpdated,...(review.contentRef?{contentRef:review.contentRef}:{})};
}
function acceptedResultOf(accepted:Artifact):TaskAcceptedResultSummary {
 const productIdentity=accepted.data.product_identity&&typeof accepted.data.product_identity==='object'&&!Array.isArray(accepted.data.product_identity)?accepted.data.product_identity as Record<string,unknown>:null;
 const knowledgeDisposition=accepted.data.knowledge_disposition&&typeof accepted.data.knowledge_disposition==='object'&&!Array.isArray(accepted.data.knowledge_disposition)?accepted.data.knowledge_disposition as Record<string,unknown>:null;
 return {
  id:accepted.id,path:accepted.path,
  startedAt:typeof accepted.data.started_at==='string'?accepted.data.started_at:null,
  acceptedAt:typeof accepted.data.accepted_at==='string'?accepted.data.accepted_at:null,
  productSha256:typeof productIdentity?.sha256==='string'?productIdentity.sha256:typeof accepted.data.product_sha256==='string'?accepted.data.product_sha256:null,
  knowledgeAction:typeof knowledgeDisposition?.action==='string'?knowledgeDisposition.action:typeof accepted.data.knowledge_action==='string'?accepted.data.knowledge_action:null,
  ...(accepted.contentRef?{contentRef:accepted.contentRef}:{}),
 };
}
function addStageCount(counts:StageCounts,status:TaskAcceptanceStatus):void {
 counts.total++;
 if(status==='accepted')counts.accepted++;
 else if(status==='blocked')counts.blocked++;
 else if(status==='completed')counts.completed++;
 else if(status==='in-progress')counts.inProgress++;
 else counts.planned++;
}
export function buildTimelines(artifacts:Artifact[],relationships:Relationship[],executionStatus?:PlanExecutionStatusSnapshot):TimelinePlan[] {
 const byPath=new Map(artifacts.map(a=>[a.path,a]));
 const bySource=new Map<string,Relationship[]>();
 const taskIdEdgesByTarget=new Map<string,Relationship[]>();
 for(const relationship of relationships){
  const source=relationship.source,edges=bySource.get(source);
  if(edges)edges.push(relationship);else bySource.set(source,[relationship]);
  if(relationship.field==='task_id'){
   const byTarget=taskIdEdgesByTarget.get(relationship.target);
   if(byTarget)byTarget.push(relationship);else taskIdEdgesByTarget.set(relationship.target,[relationship]);
  }
 }
 const numericOrder=(value:unknown):number|undefined=>{const n=typeof value==='number'?value:typeof value==='string'&&value.trim()?Number(value):NaN;return Number.isFinite(n)?n:undefined;};
 const itemOrder=(a:Artifact,index:unknown):number=>{const rows=Array.isArray(index)?index:[];const match=rows.find(r=>r&&typeof r==='object'&&(r as Record<string,unknown>).id===a.id) as Record<string,unknown>|undefined;return numericOrder(match?.order)??numericOrder(a.data.order)??0;};
 const ordered=(items:Artifact[],index:unknown)=>items.sort((a,b)=>itemOrder(a,index)-itemOrder(b,index)||a.path.localeCompare(b.path));
 const parentFields:Record<string,string[]>={'specification':['source_spec_id','specification_id'],'root-plan':['plan_id'],'phase':['phase_id'],'task':['task_id']};
 const parent=(a:Artifact,family:string)=>(bySource.get(a.path)??[]).filter(r=>parentFields[family]?.includes(r.field)).map(r=>byPath.get(r.target)).find(p=>p?.family===family);
 const boundByTask=new Map<string,Artifact[]>();
 for(const a of artifacts){
  const taskParent=parent(a,'task');
  if(taskParent&&taskParent.path!==a.path){
   const list=boundByTask.get(taskParent.path);
   if(list)list.push(a);else boundByTask.set(taskParent.path,[a]);
  }
 }
 const bindingsByPlanTask=new Map<string,TaskExecutionBinding>();
 const taskStatesByPlanTask=new Map<string,TaskRuntimeState>();
 if(executionStatus?.state==='available'){
  for(const planStatus of executionStatus.plans){
   for(const binding of planStatus.bindings){
    const key=planStatus.planId+'\0'+binding.taskId;
    if(!bindingsByPlanTask.has(key))bindingsByPlanTask.set(key,binding);
   }
   if(planStatus.taskStates){
    for(const [taskId,stateEntry] of Object.entries(planStatus.taskStates)){
     const key=planStatus.planId+'\0'+taskId;
     if(!taskStatesByPlanTask.has(key))taskStatesByPlanTask.set(key,stateEntry);
    }
   }
  }
 }
 const acceptanceFromRuntimeState=(state:TaskRuntimeState['state']):TaskAcceptanceStatus=>{
  if(state==='accepted')return 'accepted';
  if(state==='blocked')return 'blocked';
  if(state==='completed')return 'completed';
  if(state==='in_progress')return 'in-progress';
  return 'pending';
 };
 const item=(a:Artifact):TaskItem=>({id:a.id,label:a.title,type:a.family,sourceScope:'workspace',path:a.path,availability:a.contentRef?'available':'unavailable',contentRef:a.contentRef,...(!a.contentRef?{reason:'Artifact content unavailable or excluded'}:{})});
 return artifacts.filter(a=>a.family==='root-plan').flatMap(plan=>{const specification=parent(plan,'specification');if(!specification)return [];
  const planCounts=emptyStageCounts();
  const phases=ordered(artifacts.filter(a=>a.family==='phase'&&parent(a,'root-plan')?.path===plan.path),plan.data.phase_index).map(phase=>{
   const phaseCounts=emptyStageCounts();
   const tasks=ordered(artifacts.filter(a=>a.family==='task'&&parent(a,'phase')?.path===phase.path&&parent(a,'root-plan')?.path===plan.path),phase.data.task_index).map(task=>{
    const categories:TaskCategory[]=[{kind:'artifacts',items:[]},{kind:'knowledge',items:[]},{kind:'project-files',items:[]}];
    const taskBound=(boundByTask.get(task.path)??[]).filter(a=>a.data.plan_id===plan.id);
    for(const a of taskBound)categories[0].items.push(item(a));
    for(const ref of task.references){const category=ref.kind==='note'?categories[1]:ref.kind==='project-file'?categories[2]:categories[0];const sourceScope=(ref as Reference&{sourceScope?:string}).sourceScope??'workspace';
     category.items.push({id:ref.label,label:ref.label,type:ref.kind,sourceScope,path:ref.label,availability:ref.contentRef?'available':'unavailable',contentRef:ref.contentRef,...(!ref.contentRef?{reason:ref.reason??'Declared reference unavailable or excluded'}:{})});
    }
    for(const category of categories){const seen=new Set<string>();category.items=category.items.filter(i=>{const key=i.type+'\0'+i.path;if(seen.has(key))return false;seen.add(key);return true});}
    const metadata=[recordedTimestamp(task.data.date_created,'date_created','Task creation date',task.path),recordedTimestamp(task.data.last_updated,'last_updated','Task metadata update date',task.path)].filter((t):t is RecordedTimestamp=>t!==null);
    const taskAcceptedArtifacts=taskBound.filter(a=>a.family==='accepted-task-result');
    const taskReviewArtifacts=taskBound.filter(a=>a.family==='implementation-review');
    const taskResultArtifacts=taskBound.filter(a=>a.family==='executor-result');
    const latestAccepted=latestArtifact(taskAcceptedArtifacts);
    const latestReview=latestArtifact(taskReviewArtifacts);
    const latestResult=latestArtifact(taskResultArtifacts);
    const reviews=[...taskReviewArtifacts].sort((a,b)=>String(b.data.last_updated??b.data.date_created??'').localeCompare(String(a.data.last_updated??a.data.date_created??''))||b.path.localeCompare(a.path)).map(reviewSummaryOf);
    const latestReviewSummary=latestReview?reviewSummaryOf(latestReview):null;
    const acceptedResult=latestAccepted?acceptedResultOf(latestAccepted):null;
    const executionBinding=bindingsByPlanTask.get(plan.id+'\0'+task.id)??null;
    const runtimeState=taskStatesByPlanTask.get(plan.id+'\0'+task.id);
    const bindingSummary=formatBindingSummary(executionBinding);
    const runtimeProgress=runtimeState&&(runtimeState.basis==='runtime-progress'||runtimeState.owner||runtimeState.note)?{
     basis:runtimeState.basis,
     ...(runtimeState.owner?{owner:runtimeState.owner}:{}),
     ...(runtimeState.note?{note:runtimeState.note}:{}),
     ...(runtimeState.updatedAt?{updatedAt:runtimeState.updatedAt}:{}),
    }:null;
    const resState=typeof latestResult?.data.result_state==='string'?latestResult.data.result_state:'';
    const revVerdict=latestReviewSummary?.verdict??'';
    const ownState=executionBinding?.ownershipState??'';
    let acceptanceStatus:TaskAcceptanceStatus='pending';
    if(runtimeState)acceptanceStatus=acceptanceFromRuntimeState(runtimeState.state);
    else if(acceptedResult)acceptanceStatus='accepted';
    else if(resState==='blocked'||revVerdict==='repair'||revVerdict==='blocked')acceptanceStatus='blocked';
    else if(resState==='completed'||resState==='implemented')acceptanceStatus='completed';
    else if(['active','repair_owned','rereview_owned','releasable'].includes(ownState)||resState==='partial'||task.status==='in_progress')acceptanceStatus='in-progress';
    addStageCount(phaseCounts,acceptanceStatus);
    addStageCount(planCounts,acceptanceStatus);
    const purpose=String(task.data.goal??(task.data.truth_basis as Record<string,unknown>|undefined)?.purpose??'');
    const steps=stringList(task.data.steps);
    const acceptance=stringList(task.data.completion_criteria);
    const validation=validationEntries(task.data.validation);
    const dependsOn=stringList(task.data.depends_on);
    const targetFiles=stringList(task.data.target_files);
    const sourceFiles=stringList(task.data.source_files);
    const forbiddenFiles=stringList(task.data.forbidden_files);
    return {
     ...(Array.isArray(task.data.repository_ids)?{repositoryIds:task.data.repository_ids as string[]}:{}),
     id:task.id,path:task.path,planId:plan.id,phaseId:phase.id,title:task.title,purpose,objective:purpose,status:task.status,order:numericOrder(task.data.order)??itemOrder(task,phase.data.task_index),
     steps,acceptance,completionCriteria:acceptance,validation,dependsOn,targetFiles,sourceFiles,...(Array.isArray(task.data.forbidden_files)?{forbiddenFiles}:{}),
     reviewStatus:latestReviewSummary?.verdict??null,reviewSummary:latestReviewSummary?.summary??null,reviews,
     acceptanceStatus,acceptedResult,executionBinding,bindingSummary,...(runtimeProgress?{runtimeProgress}:{}),
     timing:aggregateTaskTiming(task.id,plan.id,[],metadata),
     elapsedEstimate:taskElapsedEstimate(task,taskAcceptedArtifacts,taskIdEdgesByTarget.get(task.path)??[]),
     categories,
    };
   });
   return {id:phase.id,path:phase.path,title:phase.title,status:phase.status,order:numericOrder(phase.data.order)??itemOrder(phase,plan.data.phase_index),stageCounts:phaseCounts,tasks};
  });
  return [{id:plan.id,path:plan.path,specificationId:specification.id,title:plan.title,status:plan.status,ordering:'canonical' as const,stageCounts:planCounts,phases}];
 });
}

export function utcTimestamp(value:unknown):value is string {if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)$/.test(value))return false;const date=new Date(value);return Number.isFinite(date.getTime())&&date.toISOString().slice(0,19)===value.slice(0,19)}

export function taskElapsedEstimate(task:Artifact,artifacts:Artifact[],relationships:Relationship[]):import('../shared/contracts.ts').ElapsedEstimate {
 const basis='Elapsed wall-clock estimate from recorded start to acceptance; not active work time';const candidates=artifacts.filter(a=>a.family==='accepted-task-result'&&a.data.plan_id===task.data.plan_id&&a.data.task_id===task.id&&relationships.some(r=>r.source===a.path&&r.target===task.path&&r.field==='task_id'));const unavailable=(reason:string)=>({state:'unavailable' as const,totalMs:null,endpoints:null,basis,sources:candidates.map(a=>a.path),reason});if(candidates.length!==1)return unavailable('Exact accepted task association absent or ambiguous');const a=candidates[0],start=a.data.started_at,end=a.data.accepted_at;if(a.schemaVersion<3||!utcTimestamp(start)||!utcTimestamp(end)||Date.parse(end)<Date.parse(start))return unavailable('UTC start and acceptance endpoints absent, invalid, or reversed');return {state:'available',totalMs:Date.parse(end)-Date.parse(start),endpoints:{startedAt:start,acceptedAt:end},basis,sources:[a.path]};
}
