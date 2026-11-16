import {activityTimestamp} from '../shared/observation.ts';
import {taskPlanPresentation} from './task-plan-presentation.ts';
import { readdir } from 'node:fs/promises';
import { dirname, relative, isAbsolute, resolve, sep } from 'node:path';
import {pathToFileURL} from 'node:url';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { utcTimestamp } from './credentials.ts';
import { safeRead, frontmatter, ContentStore, safeDirectory } from './safe-read.ts';
import type { ActivityRoot, Artifact, Relationship, Unresolved, Diagnostic, Reference } from '../shared/contracts.ts';
interface Family {name:string;schema:{id:string;path:string};representation:string;anchor:string;locator:{template:string;variables:string[]};read_variants?:Pick<Family,'schema'|'representation'|'locator'>[];identity:{field:string;pattern:string};lifecycle:{states:string[]};relationships:{bindings:{name:string;field:string;required:boolean}[]};index?:{path?:string}}
export interface Catalog {catalog_id:string;families:Family[]}
export async function loadCatalog(toolkit:string):Promise<{catalog:Catalog;path:string}> {const owner=await safeRead(toolkit,'scripts/orchestration/documents.py');const path=owner.match(/"(references\/assets\/orchestration\/contract\/artifact-family-catalog-v\d+\.yaml)"/)?.[1];if(!path)throw new Error('CATALOG_UNAVAILABLE');return {catalog:parse(await safeRead(toolkit,path)),path};}
export async function filesWithin(root:string,relative:string,depth=8):Promise<string[]> {if(depth<0)return [];let entries;try{entries=await readdir(safeDirectory(root,relative),{withFileTypes:true})}catch{return []}const result:string[]=[];for(const e of entries){if(e.isSymbolicLink())continue;const p=relative+'/'+e.name;if(e.isDirectory())result.push(...await filesWithin(root,p,depth-1));else if(e.isFile())result.push(p)}return result;}
const compiledContracts=new Map<string,{basis:string;validate:(value:unknown)=>boolean}>();
/** Recheck source bytes on every admission; reuse only the unchanged compiled contract. */
export async function contractValidator(toolkit:string,path:string){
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
 if(cached?.basis===basis)return cached.validate;
 const ajv=new (Ajv2020 as unknown as new(options:unknown)=>any)({strict:false,allErrors:false});(addFormats as unknown as (ajv:any)=>void)(ajv);
 for(const schema of schemas.values())ajv.addSchema(schema,schema.$id);
 const validate=ajv.getSchema(pathToFileURL(file).href) as (value:unknown)=>boolean;
 compiledContracts.delete(file);compiledContracts.set(file,{basis,validate});
 if(compiledContracts.size>128)compiledContracts.delete(compiledContracts.keys().next().value!);
 return validate;
}
const parentFamily:Record<string,string>={source_spec:'specification',plan:'root-plan',phase:'phase',task:'task'};
export function buildRelationships(artifacts:Artifact[],catalog:Catalog):{relationships:Relationship[];unresolved:Unresolved[]} {
 const relationships:Relationship[]=[],unresolved:Unresolved[]=[];
 function link(a:Artifact,family:string,id:unknown,field:string,scope:Record<string,unknown>={},digest?:unknown,stageId?:string){if(typeof id!=='string')return;const matches=artifacts.filter(t=>t.family===family&&t.id===id&&Object.entries(scope).every(([key,val])=>t.data[key]===val));const t=matches.length===1?matches[0]:undefined;if(!t||digest&&t.data.__digest!==digest){unresolved.push({source:a.path,field,targetId:id,reason:t?'Referenced digest does not match':'Referenced artifact unavailable or ambiguous'});return}relationships.push({source:a.path,target:t.path,field,...(stageId?{stageId}: {})});}
 for(const a of artifacts){const f=catalog.families.find(f=>f.name===a.family);for(const b of f?.relationships.bindings??[]){const scope=['phase','task'].includes(b.name)?{plan_id:a.data.plan_id}:{};link(a,parentFamily[b.name],a.data[b.field],b.field,scope)}
 if(a.family==='root-plan')for(const row of a.data.phase_index as Record<string,unknown>[]??[])link(a,'phase',row.id,'phase_index',{plan_id:a.id});
 if(a.family==='phase')for(const row of a.data.task_index as Record<string,unknown>[]??[])link(a,'task',row.id,'task_index',{plan_id:a.data.plan_id,phase_id:a.id});
 if(a.family==='task')for(const id of a.data.depends_on as unknown[]??[])link(a,'task',id,'depends_on',{plan_id:a.data.plan_id});
 if(a.family==='outline-specification'){for(const stage of a.data.stages as Record<string,unknown>[]??[]){const target=artifacts.find(t=>t.family==='specification'&&t.id===stage.specification_id);if(target&&target.data.project!==a.data.project){unresolved.push({source:a.path,field:'stages.specification_id',targetId:target.id,reason:'Project mismatch'});continue}link(a,'specification',stage.specification_id,'stages.specification_id',{},undefined,String(stage.id));const closure=stage.closure as Record<string,unknown>|null;if(closure&&typeof closure.plan_id==='string'){link(a,'root-plan',closure.plan_id,'stages.closure.plan_id',{source_spec_id:stage.specification_id},undefined,String(stage.id));const final=closure.final_review as Record<string,unknown>;link(a,'final-workflow-review',final?.id,'stages.closure.final_review',{plan_id:closure.plan_id},final?.sha256,String(stage.id))}}}
 if(['implementation-review','final-workflow-review'].includes(a.family))link(a,'specification',a.data.specification_id,'specification_id');
 const refs: [string,string,unknown][]=[];
 if(a.family==='accepted-task-result'){refs.push(['executor-result','executor_result',a.data.executor_result]);if(a.data.implementation_review)refs.push(['implementation-review','implementation_review',a.data.implementation_review])}
 if(a.family==='final-workflow-review'){for(const ref of a.data.accepted_results as unknown[]??[])refs.push(['accepted-task-result','accepted_results',ref]);for(const ref of a.data.accepted_reviews as unknown[]??[])refs.push(['implementation-review','accepted_reviews',ref]);const stage=a.data.stage_binding as Record<string,unknown>|null;if(stage)link(a,'outline-specification',stage.outline_id,'stage_binding.outline_id')}
 for(const [family,field,value] of refs){const ref=value as Record<string,unknown>;const scope:Record<string,unknown>={plan_id:a.data.plan_id};if(['executor-result','accepted-task-result'].includes(family))scope.task_id=ref.task_id??a.data.task_id;else if(a.family==='accepted-task-result')scope.task_id=a.data.task_id;link(a,family,ref.id,field,scope,ref.sha256)}
 }
 // An ordinary spec associated with two outlines has no selected owner.
 const stageLinks=relationships.filter(r=>r.field==='stages.specification_id');for(const target of new Set(stageLinks.map(r=>r.target))){const edges=stageLinks.filter(r=>r.target===target);if(edges.length>1){for(const edge of edges)unresolved.push({source:edge.source,field:edge.field,targetId:artifacts.find(a=>a.path===target)!.id,reason:'Duplicate outline association'});for(let i=relationships.length-1;i>=0;i--)if(relationships[i].field==='stages.specification_id'&&relationships[i].target===target)relationships.splice(i,1)}}
 return {relationships,unresolved};
}
export interface SourceMember { id:string; root:string; prefix:string }
export interface GraphReadOptions {catalogOnly?:boolean;includeTaskPlans?:boolean;expandFiles?:boolean}
export async function readOrchestration(root:string,toolkit:string,loaded:{catalog:Catalog;path:string},store:ContentStore,members:SourceMember[]=[],workspaceId?:string,options:GraphReadOptions={}):Promise<{artifacts:Artifact[];relationships:Relationship[];unresolved:Unresolved[];diagnostics:Diagnostic[]}> {
 const artifacts:Artifact[]=[],diagnostics:Diagnostic[]=[];const base=dirname(loaded.path);
 for(const f of loaded.catalog.families.filter(f=>f.anchor==='workspace_root'&&(!options.catalogOnly||['specification','outline-specification'].includes(f.name)||options.includeTaskPlans&&f.name==='task-plan'))){for(const variant of [{schema:f.schema,representation:f.representation,locator:f.locator},...f.read_variants??[]]){let validate;try{validate=await contractValidator(toolkit,base+'/'+variant.schema.path)}catch{diagnostics.push({code:'SCHEMA_UNAVAILABLE',message:'Unsupported artifact schema',source:f.name});continue}
 const prefix=variant.locator.template.split('{')[0].replace(/\/$/,'');const candidates=await filesWithin(root,prefix);const escaped=variant.locator.template.split(/(\{[a-z_]+\})/).map(part=>part.startsWith('{')?'(?<'+part.slice(1,-1)+'>[^/]+)':part.replace(/[.*+?^$()|[\]\\]/g,'\\$&')).join('');const pattern=new RegExp('^'+escaped+'$');
 for(const path of candidates.slice(0,5000)){const match=pattern.exec(path);if(!match)continue;try{const raw=await safeRead(root,path);const data=variant.representation==='yaml'?parse(raw):frontmatter(raw).data;if(!data||!validate(data)||!match.groups||data[f.identity.field]!==match.groups.id||!f.lifecycle.states.includes(match.groups.state??'current'))throw new Error();for(const b of f.relationships.bindings){if(match.groups[b.name]&&data[b.field]!==match.groups[b.name])throw new Error()}
 if(['agenda','sprint','semantic-model'].includes(f.name)){if(!workspaceId||data.workspace_id!==workspaceId||data.last_updated<data.date_created||f.name==='sprint'&&data.start_date&&data.end_date&&data.end_date<data.start_date)throw new Error()}
 const ref=options.catalogOnly?undefined:store.register(root,path,'artifact',String(data.title??data.name??data.id));const references:Reference[]=[];
 data.__digest=createHash('sha256').update(raw).digest('hex');const projected=options.catalogOnly?Object.fromEntries(['id','date_created','last_updated','purpose','component','version','repository_ids'].filter(k=>data[k]!==undefined).map(k=>[k,data[k]])):data;artifacts.push({id:data.id,family:f.name,artifactType:data.artifact_type,title:String(data.title??data.name??data.goal??data.id),schemaVersion:data.schema_version,status:typeof data.status==='string'?data.status:typeof data.result_state==='string'?data.result_state:typeof data.verdict==='string'?data.verdict:null,lifecycle:match.groups.state??'current',path,contentRef:ref,data:projected,references});}catch{diagnostics.push({code:'ARTIFACT_UNSUPPORTED',message:'Artifact failed current schema or canonical-location checks',source:path})}}
 }}
 // Never choose one lifecycle location for duplicate family IDs within a binding namespace.
 const duplicates=new Set<string>();const key=(a:Artifact)=>[a.family,a.id,...(loaded.catalog.families.find(f=>f.name===a.family)?.locator.variables??[]).filter(v=>!['id','state'].includes(v)).map(v=>a.data[(loaded.catalog.families.find(f=>f.name===a.family)?.relationships.bindings??[]).find(b=>b.name===v)?.field??v])].join(':');const seen=new Set<string>();for(const a of artifacts){if(seen.has(key(a)))duplicates.add(key(a));seen.add(key(a))}const unique=artifacts.filter(a=>!duplicates.has(key(a)));for(const a of artifacts.filter(a=>duplicates.has(key(a))))diagnostics.push({code:'ARTIFACT_DUPLICATE',message:'Duplicate artifact identity',source:a.path});
 if(options.catalogOnly)return {artifacts:unique,relationships:[],unresolved:[],diagnostics};
 for(const artifact of options.expandFiles===false?[]:unique){
  const paths:{path:string;kind?:string}[]=[];
  for(const value of artifact.data.source_knowledge as unknown[]??[]){const p=typeof value==='string'?value:(value as Record<string,unknown>)?.path;if(typeof p==='string')paths.push({path:p,kind:'note'})}
  for(const p of artifact.data.related_handoffs as unknown[]??[])if(typeof p==='string')paths.push({path:p,kind:'executor-result'});
  for(const field of ['source_files','target_files'])for(const p of artifact.data[field] as unknown[]??[])if(typeof p==='string')paths.push({path:p});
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
 return {artifacts:unique,...graph,diagnostics};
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

/** Fold derived plan/task/result index dates onto their declared specification ID without opening task files. */
export async function readPlanSpanIndex(root:string,catalog:Catalog):Promise<Map<string,{start:string;end:string}>>{
 const spans=new Map<string,{start:string;end:string}>(),planToSpec=new Map<string,string>();
 const record=(specId:string,value:unknown)=>{const day=validCalendarDay(value);if(!day)return;const prev=spans.get(specId);if(!prev)spans.set(specId,{start:day,end:day});else{if(day<prev.start)prev.start=day;if(day>prev.end)prev.end=day;}};
 const rootPlanIndex=catalog.families.find(f=>f.name==='root-plan')?.index?.path;
 if(rootPlanIndex){
  try{const text=await safeRead(root,rootPlanIndex);for(const line of text.split('\n').filter(Boolean)){const row=JSON.parse(line);if(typeof row?.id==='string'&&typeof row?.source_spec_id==='string'&&row.source_spec_id){planToSpec.set(row.id,row.source_spec_id);record(row.source_spec_id,row.date_created);record(row.source_spec_id,row.last_updated);}}}catch{}
 }
 if(!planToSpec.size)return spans;
 for(const name of ['phase','task','accepted-task-result','final-workflow-review']){
  const indexPath=catalog.families.find(f=>f.name===name)?.index?.path;if(!indexPath)continue;
  try{const text=await safeRead(root,indexPath);for(const line of text.split('\n').filter(Boolean)){const row=JSON.parse(line);const specId=typeof row?.plan_id==='string'?planToSpec.get(row.plan_id):undefined;if(!specId)continue;for(const key of ['date_created','last_updated','started_at','accepted_at'])record(specId,row[key]);}}catch{}
 }
 return spans;
}

export function buildActivityRoots(artifacts:readonly Artifact[],planSpans?:ReadonlyMap<string,{start:string;end:string}>):ActivityRoot[]{
 const out:ActivityRoot[]=[];
 for(const a of artifacts){
  if(a.family!=='specification'&&a.family!=='outline-specification'&&a.family!=='task-plan')continue;
  const created=validCalendarDay(a.data.date_created),updated=validCalendarDay(a.data.last_updated);
  const dates=[created,updated].filter((d):d is string=>d!==null);
  if(a.family!=='task-plan'){const span=planSpans?.get(a.id);if(span){dates.push(span.start,span.end);}}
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
export function buildTimelines(artifacts:Artifact[],relationships:Relationship[]):TimelinePlan[] {
 const byPath=new Map(artifacts.map(a=>[a.path,a]));
 const bySource=new Map<string,Relationship[]>();
 for(const relationship of relationships){
  const source=relationship.source,edges=bySource.get(source);
  if(edges)edges.push(relationship);else bySource.set(source,[relationship]);
 }
 const ordered=(items:Artifact[],index:unknown)=>{const rows=Array.isArray(index)?index:[];const order=(a:Artifact)=>Number(rows.find(r=>r?.id===a.id)?.order??a.data.order??0);return items.sort((a,b)=>order(a)-order(b)||a.path.localeCompare(b.path));};
 const parentFields:Record<string,string[]>={'specification':['source_spec_id','specification_id'],'root-plan':['plan_id'],'phase':['phase_id'],'task':['task_id']};
 const parent=(a:Artifact,family:string)=>(bySource.get(a.path)??[]).filter(r=>parentFields[family]?.includes(r.field)).map(r=>byPath.get(r.target)).find(p=>p?.family===family);
 const item=(a:Artifact):TaskItem=>({id:a.id,label:a.title,type:a.family,sourceScope:'workspace',path:a.path,availability:a.contentRef?'available':'unavailable',contentRef:a.contentRef,...(!a.contentRef?{reason:'Artifact content unavailable or excluded'}:{})});
 return artifacts.filter(a=>a.family==='root-plan').flatMap(plan=>{const specification=parent(plan,'specification');if(!specification)return [];
  const phases=ordered(artifacts.filter(a=>a.family==='phase'&&parent(a,'root-plan')?.path===plan.path),plan.data.phase_index).map(phase=>({id:phase.id,path:phase.path,title:phase.title,status:phase.status,order:Number(phase.data.order),
   tasks:ordered(artifacts.filter(a=>a.family==='task'&&parent(a,'phase')?.path===phase.path&&parent(a,'root-plan')?.path===plan.path),phase.data.task_index).map(task=>{
    const categories:TaskCategory[]=[{kind:'artifacts',items:[]},{kind:'knowledge',items:[]},{kind:'project-files',items:[]}];
    for(const a of artifacts){if(a.path===task.path)continue;const bound=parent(a,'task');if(bound?.path===task.path&&a.data.plan_id===plan.id)categories[0].items.push(item(a));}
    for(const ref of task.references){const category=ref.kind==='note'?categories[1]:ref.kind==='project-file'?categories[2]:categories[0];const sourceScope=(ref as Reference&{sourceScope?:string}).sourceScope??'workspace';
     category.items.push({id:ref.label,label:ref.label,type:ref.kind,sourceScope,path:ref.label,availability:ref.contentRef?'available':'unavailable',contentRef:ref.contentRef,...(!ref.contentRef?{reason:ref.reason??'Declared reference unavailable or excluded'}:{})});
    }
    for(const category of categories){const seen=new Set<string>();category.items=category.items.filter(i=>{const key=i.type+'\0'+i.path;if(seen.has(key))return false;seen.add(key);return true});}
    const metadata=[recordedTimestamp(task.data.date_created,'date_created','Task creation date',task.path),recordedTimestamp(task.data.last_updated,'last_updated','Task metadata update date',task.path)].filter((t):t is RecordedTimestamp=>t!==null);
    return {...(Array.isArray(task.data.repository_ids)?{repositoryIds:task.data.repository_ids as string[]}:{}),id:task.id,path:task.path,planId:plan.id,phaseId:phase.id,title:task.title,purpose:String(task.data.goal??(task.data.truth_basis as Record<string,unknown>|undefined)?.purpose??''),status:task.status,order:Number(task.data.order),timing:aggregateTaskTiming(task.id,plan.id,[],metadata),elapsedEstimate:taskElapsedEstimate(task,artifacts,relationships),categories};
   })}));
  return [{id:plan.id,path:plan.path,specificationId:specification.id,title:plan.title,status:plan.status,ordering:'canonical' as const,phases}];
 });
}

export function taskElapsedEstimate(task:Artifact,artifacts:Artifact[],relationships:Relationship[]):import('../shared/contracts.ts').ElapsedEstimate {
 const basis='Elapsed wall-clock estimate from recorded start to acceptance; not active work time';const candidates=artifacts.filter(a=>a.family==='accepted-task-result'&&a.data.plan_id===task.data.plan_id&&a.data.task_id===task.id&&relationships.some(r=>r.source===a.path&&r.target===task.path&&r.field==='task_id'));const unavailable=(reason:string)=>({state:'unavailable' as const,totalMs:null,endpoints:null,basis,sources:candidates.map(a=>a.path),reason});if(candidates.length!==1)return unavailable('Exact accepted task association absent or ambiguous');const a=candidates[0],start=a.data.started_at,end=a.data.accepted_at;if(a.schemaVersion!==3||!utcTimestamp(start)||!utcTimestamp(end)||Date.parse(end)<Date.parse(start))return unavailable('UTC start and acceptance endpoints absent, invalid, or reversed');return {state:'available',totalMs:Date.parse(end)-Date.parse(start),endpoints:{startedAt:start,acceptedAt:end},basis,sources:[a.path]};
}
