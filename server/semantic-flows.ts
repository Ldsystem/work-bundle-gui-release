import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {pythonVersion} from './toolchain.ts';
import {contractValidator} from './orchestration.ts';
import {assertFlowScope,flowLimits,type FlowBasis,type FlowData,type FlowFreshness,type FlowFreshnessRepo,type FlowProjection,type FlowQuery,type FlowReference,type FlowEvidenceReference} from '../shared/semantic-flows.ts';

const HEX_SHA_RE=/^[a-f0-9]{7,64}$/;
export function parseBasisRevisions(basis:FlowBasis):Record<string,string>{
 const result:Record<string,string>={};
 if(basis.repository_revisions&&typeof basis.repository_revisions==='object'){
  for(const [repoId,rev] of Object.entries(basis.repository_revisions)){
   if(typeof rev!=='string')continue;
   const norm=rev.trim().toLowerCase();
   if(HEX_SHA_RE.test(norm))result[repoId]=norm;
  }
 }
 const legacy=typeof basis.revision==='string'?basis.revision.trim():'';
 if(legacy){
  for(const match of legacy.matchAll(/([A-Za-z0-9][A-Za-z0-9._-]*)\s*[@:]\s*([a-fA-F0-9]{7,64})\b/g)){
   const repoId=match[1],norm=match[2].toLowerCase();
   if(!(repoId in result))result[repoId]=norm;
  }
  const declaredRepos=new Set(basis.repository_ids);
  for(const match of legacy.matchAll(/([A-Za-z0-9][A-Za-z0-9._-]*)\s+([a-fA-F0-9]{7,64})\b/g)){
   const repoId=match[1],norm=match[2].toLowerCase();
   if(declaredRepos.has(repoId)&&!(repoId in result))result[repoId]=norm;
  }
  if(basis.repository_ids.length===1){
   const singleRepo=basis.repository_ids[0];
   if(!(singleRepo in result)&&/^[a-fA-F0-9]{7,64}$/.test(legacy))result[singleRepo]=legacy.toLowerCase();
  }
 }
 return result;
}
function sameHexPrefix(left:string,right:string):boolean{
 return left===right||left.startsWith(right)||right.startsWith(left);
}
export function computeFlowFreshness(basis:FlowBasis,heads:ReadonlyMap<string,string|undefined>):FlowFreshness{
 const parsed=parseBasisRevisions(basis);
 const repoIds=[...new Set([...basis.repository_ids,...Object.keys(parsed)])];
 const repositories:FlowFreshnessRepo[]=repoIds.map(repositoryId=>{
  const basisRevision=parsed[repositoryId];
  const rawHead=heads.get(repositoryId);
  const headRevision=typeof rawHead==='string'&&HEX_SHA_RE.test(rawHead.trim().toLowerCase())?rawHead.trim().toLowerCase():undefined;
  if(!basisRevision)return {repositoryId,state:'unavailable',...(headRevision?{headRevision}:{}),reason:'No basis revision recorded'};
  if(!headRevision)return {repositoryId,basisRevision,state:'unavailable',reason:'Repository HEAD unavailable'};
  if(sameHexPrefix(headRevision,basisRevision))return {repositoryId,basisRevision,headRevision,state:'current'};
  return {repositoryId,basisRevision,headRevision,state:'behind'};
 });
 const behindCount=repositories.filter(r=>r.state==='behind').length;
 const state:FlowFreshness['state']=behindCount>0?'behind':repositories.length>0&&repositories.every(r=>r.state==='current')?'current':'unavailable';
 return {state,behindCount,repositories};
}

export interface FlowReadContext {workspaceRoot:string;workspaceId:string;toolkit:string;configRoot:string}
export type FlowCoreRead=(context:FlowReadContext,query:FlowQuery,signal?:AbortSignal)=>Promise<unknown>;
const run=promisify(execFile);
const CORE_TIMEOUT_MS=10000,CORE_MAX_BYTES=8*1024*1024;
export const nativeFlowRead:FlowCoreRead=async(context,query,signal)=>{
 const command=query.operation==='list'?'list-semantic-models':query.sourceKind==='semantic-model'?'read-semantic-model':'read-spec-flow';
 const args=['run','--python',pythonVersion(),'--script',join(context.toolkit,'scripts/orch.py'),command,'--workspace-root',context.workspaceRoot,'--config-root',context.configRoot];
 if(query.operation!=='list'){
  args.push('--id',query.sourceId!,'--scope',query.operation==='reference'?'detail':query.operation);
  if(query.sourceKind==='specification'&&query.view)args.push('--view',query.view);
  for(const [key,flag] of [['nodeId','--node-id'],['depth','--depth'],['limit','--limit'],['cursor','--cursor'],['maxNodes','--max-nodes'],['maxRelations','--max-relations'],['maxBytes','--max-bytes'],['linkMode','--link-mode'],['linkId','--link-id']] as const)if(query[key]!==undefined)args.push(flag,String(query[key]));
 }
 const {stdout}=await run('uv',args,{cwd:context.workspaceRoot,signal,timeout:CORE_TIMEOUT_MS,maxBuffer:CORE_MAX_BYTES,killSignal:'SIGKILL',env:{...process.env,WORK_BUNDLE_INVOCATION_LOG:'0'}});
 return query.operation==='list'?stdout.split('\n').filter(line=>line.trim()).map(line=>JSON.parse(line)):JSON.parse(stdout);
};
function referenceId(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,32)}
/** Only references actually returned in this selected detail can be followed. */
export function flowReferences(projection:FlowProjection,nodeId=projection.scope.node_id):FlowReference[]{
 const result=new Map<string,FlowReference>();
 const add=(reference:FlowEvidenceReference,role:'evidence'|'task'='evidence',stepId?:string)=>{
  const value={reference,role,...(stepId?{stepId}:{})},id=referenceId(value);
  result.set(id,{id,...value,label:reference.type+': '+(reference.id??reference.path??'Unavailable')+(stepId?' · '+stepId:'')});
 };
 const visit=(value:unknown):void=>{
  if(!value||typeof value!=='object')return;
  if(Array.isArray(value)){value.forEach(visit);return;}
  const row=value as Record<string,unknown>;
  if(typeof row.type==='string'&&(typeof row.id==='string'||typeof row.path==='string')){add(row as unknown as FlowEvidenceReference);return;}
  for(const [key,item] of Object.entries(row))if(key!=='inputs')visit(item);
 };
 visit(projection.selected_detail);visit(projection.observations);visit(projection.global_authority);
 for(const input of projection.selected_detail?.inputs??[])if(input.from){const value={role:'output' as const,output:input.from},id=referenceId(value);result.set(id,{id,...value,label:input.from.node_id+' / '+input.from.output_id});}
 return [...result.values()];
}
export function unavailableFlow(query:FlowQuery,summary='No authored semantic model is declared.'):FlowProjection {
 return {artifact_type:'semantic-projection',schema_version:2,generation:'unavailable',limits:flowLimits(query),scope:{workspace_id:query.workspaceId,source_kind:query.sourceKind,...(query.sourceId?{source_id:query.sourceId}:{}),view:query.view??'business',operation:query.operation==='list'||query.operation==='reference'?'roots':query.operation,...(query.nodeId?{node_id:query.nodeId}:{})},basis:{kind:'authored',availability:'unavailable',repository_ids:[],summary},nodes:[],relations:[],coverage:{observations:'unavailable',children:'unavailable',relations:'unavailable',tasks:'unloaded'},...(query.sourceKind==='specification'?{global_authority:[]}:{})};
}
export class SemanticFlowReader {
 constructor(private core:FlowCoreRead=nativeFlowRead){}
 async read(context:FlowReadContext,query:FlowQuery,signal?:AbortSignal):Promise<FlowData>{
  signal?.throwIfAborted();
  try{
   if(query.operation==='list'){
    const rows=await this.core(context,query,signal);
    if(!Array.isArray(rows))throw Error('FLOW_UNAVAILABLE');
    const models=rows.map(row=>{if(!row||typeof row!=='object'||!/^model-[a-z0-9][a-z0-9-]*$/.test(row.id)||typeof row.title!=='string'||row.workspace_id!==undefined&&row.workspace_id!==context.workspaceId)throw Error('FLOW_UNAVAILABLE');return {id:row.id as string,title:row.title as string,...(typeof row.summary==='string'?{summary:row.summary}:{})};});
    if(new Set(models.map(m=>m.id)).size!==models.length)throw Error('FLOW_UNAVAILABLE');
    return {models};
   }
   if(!query.sourceId)return {projection:unavailableFlow(query),references:[]};
   const projection=await this.core(context,query,signal) as FlowProjection;
   if(!await contractValidator(context.toolkit,'references/assets/orchestration/contract/semantic-projection-v2.schema.json').then(validate=>validate(projection)))throw Error('FLOW_UNAVAILABLE');
   assertFlowScope(projection,query);signal?.throwIfAborted();
   if(Buffer.byteLength(JSON.stringify(projection),'utf8')>projection.limits.max_bytes)throw Error('FLOW_UNAVAILABLE');
   return {projection,references:projection.diagnostic?[]:flowReferences(projection)};
  }catch{throw Error(signal?.aborted?'FLOW_READ_CANCELLED':'FLOW_UNAVAILABLE')}
 }
 async output(context:FlowReadContext,query:FlowQuery,output:{node_id:string;output_id:string},signal?:AbortSignal){
  for(const view of query.sourceKind==='specification'?['business','implementation'] as const:['model'] as const){
   try{const data=await this.read(context,{...query,operation:'detail',nodeId:output.node_id,view,referenceId:undefined,cursor:undefined},signal);
    if(data.projection?.selected_detail?.outputs?.some(o=>o.id===output.output_id))return {view,nodeId:output.node_id,outputId:output.output_id};
   }catch{signal?.throwIfAborted();}
  }
  throw Error('FLOW_REFERENCE_UNAVAILABLE');
 }
}
