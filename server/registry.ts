import { homedir } from 'node:os';
import { isAbsolute, resolve, join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { parse } from 'yaml';
import { safeRead, safeDirectory, ContentStore } from './safe-read.ts';
import { loadCatalog, readOrchestration, buildTimelines, buildActivityRoots, indexedActivity, readPlanIndexSummary, type SourceMember, type Catalog } from './orchestration.ts';
import { buildSpecLifecycles, buildWorkspaceAttention, extractRecentOutcomesFromArtifacts, readPlanExecutionStatus, type PlanExecutionStatusContext, type PlanExecutionStatusReader } from './execution-status.ts';
import {activityTimestamp,projectionFor,type BrowserObservation} from '../shared/observation.ts';
import { readRules, readNotes, readDefects, markDuplicateRules } from './indexes.ts';
import { emptyInvocations, readInvocations } from './invocations.ts';
import {
 projectRemoteStatusSummary,
 readRemoteStatus,
 stripRemoteObservedAt,
 unavailableRemoteStatus,
 type RemoteStatusContext,
 type RemoteStatusReader,
} from './remote-status.ts';
import { remoteAuthorityHost, runRepositoryGit } from './repository-git.ts';
import { parseRawRemoteExecutionMarker } from '../shared/repository.ts';
import type { RepositoryContext, RepositoryMember, RepositoryServiceOptions } from './repository.ts';
import type { Snapshot, Workspace, Repository, Diagnostic, Rule, KnowledgeIndexCompatibility, KnowledgeLanguagePolicy, KnowledgeLanguageProfileId, RemoteExecutionMarker, LiveSkillHarnessId, SkillsCollection } from '../shared/contracts.ts';
import type {FlowCoreRead} from './semantic-flows.ts';
import { assembleSkillsCollection, harnessCacheKey, scanGlobalSkills, scanWorkspaceSkills, type HostSkillAdapter, type ScannedSkill, type SkillHarnessContext, type SkillsScanResult } from './skills.ts';
export const unloadedInvocations=()=>emptyInvocations('Invocation observations are not loaded for this view','Retained observations only');
export const unloadedRemoteStatus=()=>projectRemoteStatusSummary(unavailableRemoteStatus('global',null,'Remote status is not loaded for restricted views'));
export interface ReaderOptions {
 configRoot?:string;store?:ContentStore;ttlMs?:number;allowedWorkspaceIds?:readonly string[];
 /** MCP admission uses current device bindings; browser locator observations keep their TTL. */
 deviceBoundOnly?:boolean;
 repository?:RepositoryServiceOptions;
 semantic?:{read?:FlowCoreRead};
 executionStatus?:PlanExecutionStatusReader;
 remoteStatus?:RemoteStatusReader;
 getHarness?:()=>LiveSkillHarnessId|undefined;
 homeDir?:string;
 skillAdapters?:readonly HostSkillAdapter[];
}
function registryIdentities(raw:any,id?:string):Set<string>{return new Set([id,raw?.id,raw?.workspace_id,raw?.slug,raw?.name,...(Array.isArray(raw?.aliases)?raw.aliases:[])].filter((value):value is string=>typeof value==='string'&&value.length>0))}
export function screenedMetadata(value:unknown,remote=false,inRemoteExecution=false):unknown {
 if(typeof value==='string')return remote||/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value)||/^[^/\s]+@[^/\s]+:/.test(value)?remoteAuthorityHost(value):value;
 if(Array.isArray(value))return value.map(item=>screenedMetadata(item,remote,inRemoteExecution)).filter(item=>item!==undefined);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).flatMap(([key,item])=>{const enteringRemoteExec=!remote&&key==='remote_execution';const nextInRemoteExec=inRemoteExecution||enteringRemoteExec;const nextRemote=remote||(!nextInRemoteExec&&/remote|origin|url|locator/i.test(key));const screened=screenedMetadata(item,nextRemote,nextInRemoteExec);return screened===undefined?[]:[[key,screened]]}));
 return value;
}
const KNOWLEDGE_LANGUAGE_TAG_RE=/^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$/;
const KNOWLEDGE_LANGUAGE_PROFILES:Record<KnowledgeLanguageProfileId,Omit<KnowledgeIndexCompatibility,'status'|'warning'>>={
 en:{profile:'en',embeddingModel:'BAAI/bge-small-en-v1.5',embeddingModelVersion:'v1.5',dimensions:384,ftsTokenizer:'unicode61'},
 zh:{profile:'zh',embeddingModel:'BAAI/bge-small-zh-v1.5',embeddingModelVersion:'v1.5',dimensions:512,ftsTokenizer:'trigram'},
 'ja-ko':{profile:'ja-ko',embeddingModel:'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2',embeddingModelVersion:'v2',dimensions:384,ftsTokenizer:'trigram'},
 other:{profile:'other',embeddingModel:'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2',embeddingModelVersion:'v2',dimensions:384,ftsTokenizer:'unicode61'},
};
export function resolveKnowledgeIndexCompatibility(language:string):KnowledgeIndexCompatibility {
 const primary=(language||'en').split('-',1)[0]?.toLowerCase()??'en';
 const key:KnowledgeLanguageProfileId=primary==='en'?'en':primary==='zh'?'zh':(primary==='ja'||primary==='ko')?'ja-ko':'other';
 return {status:'compatible',...KNOWLEDGE_LANGUAGE_PROFILES[key],warning:null};
}
function parseKnowledgeLanguageScope(container:unknown,scopeLabel:'Global'|'Workspace'):{present:boolean;valid:boolean;language?:string;diagnostics:Diagnostic[]}{
 if(!container||typeof container!=='object'||Array.isArray(container)||!('knowledge' in container))return {present:false,valid:true,diagnostics:[]};
 const block=(container as Record<string,unknown>).knowledge;
 if(!block||typeof block!=='object'||Array.isArray(block))return {present:true,valid:false,diagnostics:[{code:'WB_INFRASTRUCTURE_SCHEMA_INVALID',message:scopeLabel+' knowledge language settings failed validation'}]};
 const keys=Object.keys(block);
 const validKeys=keys.length===2&&keys.every(k=>k==='schema_version'||k==='language');
 const schemaVersion=(block as Record<string,unknown>).schema_version;
 const language=(block as Record<string,unknown>).language;
 if(!validKeys||schemaVersion!==1||typeof language!=='string'||!KNOWLEDGE_LANGUAGE_TAG_RE.test(language)){
  return {present:true,valid:false,diagnostics:[{code:'WB_INFRASTRUCTURE_SCHEMA_INVALID',message:scopeLabel+' knowledge language settings failed validation'}]};
 }
 return {present:true,valid:true,language,diagnostics:[]};
}
export function resolveKnowledgeLanguage(bootstrap:unknown,workspaceMetadata:unknown):KnowledgeLanguagePolicy {
 const globalScope=parseKnowledgeLanguageScope(bootstrap,'Global');
 const workspaceScope=parseKnowledgeLanguageScope(workspaceMetadata,'Workspace');
 let language='en';
 let source:KnowledgeLanguagePolicy['source']='default';
 if(workspaceScope.present&&workspaceScope.valid&&workspaceScope.language){language=workspaceScope.language;source='workspace';}
 else if(globalScope.present&&globalScope.valid&&globalScope.language){language=globalScope.language;source='global';}
 return {language,source,valid:globalScope.valid&&workspaceScope.valid,indexCompatibility:resolveKnowledgeIndexCompatibility(language),diagnostics:[...globalScope.diagnostics,...workspaceScope.diagnostics]};
}
function metadataProjection(raw:Record<string,any>):Record<string,unknown>{const result:Record<string,unknown>={};for(const key of ['metadata_version','authority','workspace','industry','prefer_subagent','control_plane','source_repositories','orchestration_control'])if(raw[key]!==undefined)result[key]=screenedMetadata(raw[key]);if(raw.workspace_resources){result.workspace_resources=Object.fromEntries(Object.entries(raw.workspace_resources).map(([key,v])=>[key,key==='credential_store'?{status:(v as any).status??null}:screenedMetadata(v)]))}if(raw.status!==undefined)result.status=raw.status;return result}
function directMemberPath(repo:any):string|undefined {
 const member=repo.workspace_binding;
 if(member?.type!=='member'||typeof member.name!=='string')return undefined;
 const direct=(value:unknown):value is string=>typeof value==='string'&&!!value&&value!=='.'&&value!=='..'&&!/[\/\\\x00-\x1f\x7f]/.test(value)&&!isAbsolute(value);
 if(!direct(member.name)||member.path!==undefined&&!direct(member.path))return undefined;
 return member.path??member.name;
}
/** New repository observations require the current v4 direct member and exact
 * device binding. The generic snapshot's historical locator support is separate. */
function repositoryMember(repo:any,binding:any,workspaceRoot:string,declarations:any[]):RepositoryMember {
 const remoteExecution=parseRawRemoteExecutionMarker(screenedMetadata(repo.remote_execution,false,true));
 const value:RepositoryMember={id:String(repo.id),defaultBranch:typeof repo.default_branch==='string'?repo.default_branch:undefined,remoteHost:remoteAuthorityHost(typeof repo.remote==='string'?repo.remote:repo.remote?.canonical??repo.remote?.url??repo.remote_url??repo.origin),...(remoteExecution?{remoteExecution}:{})};
 const child=directMemberPath(repo),local=binding?.repositories?.[repo.id];
 if(!child||declarations.filter(other=>other.id===repo.id||directMemberPath(other)===child).length!==1){value.admissionReason='REPOSITORY_IDENTITY_MISMATCH';return value}
 if(!local||typeof local.project_root!=='string'||!isAbsolute(local.project_root)){value.admissionReason='REPOSITORY_UNAVAILABLE';return value}
 // Compare the supplied binding path without following it. Only the declared
 // direct member is opened, after it agrees with that trusted binding.
 const declared=resolve(workspaceRoot,child);
 let canonical:string;
 try{const base=safeDirectory(workspaceRoot,'');const canonicalDeclared=resolve(base,child);if(resolve(local.project_root)!==declared&&resolve(local.project_root)!==canonicalDeclared){value.admissionReason='REPOSITORY_IDENTITY_MISMATCH';return value}canonical=safeDirectory(workspaceRoot,child)}catch{value.admissionReason='REPOSITORY_UNAVAILABLE';return value}
 if(typeof local.git_common_dir!=='string'||!isAbsolute(local.git_common_dir)||/[\\\x00-\x1f\x7f]/.test(local.git_common_dir)){value.admissionReason='REPOSITORY_UNAVAILABLE';return value}
 value.root=canonical;value.expectedCommonDir=local.git_common_dir;return value;
}
function unavailable(id:string,slug:string,reason:string):Workspace{return {id,slug,available:false,reason,metadata:{},repositories:[],specifications:[],artifacts:[],relationships:[],unresolved:[],timelines:[],notes:[],rules:[],counts:{specifications:null,notes:null,rules:null,skills:null},specificationCounts:null,latestSpec:null,latestCommit:null,activity:[],diagnostics:[]}}
async function repository(id:string,path:unknown,remoteExecution?:RemoteExecutionMarker):Promise<Repository>{const marker=remoteExecution?{remoteExecution}:{};if(typeof path!=='string'||!isAbsolute(path))return {id,available:false,reason:'No device-local source binding',...marker};try{safeDirectory(path,'');const run=async(args:string[])=>(await runRepositoryGit(path,args,{maxBytes:65536})).toString('utf8').trim();if(realpathSync(await run(['rev-parse','--show-toplevel']))!==realpathSync(path))throw new Error('SOURCE_ROOT_MISMATCH');const [branch,head,status,log]=await Promise.all([run(['branch','--show-current']),run(['rev-parse','HEAD']).catch(()=>''),run(['status','--porcelain','--untracked-files=normal']),run(['show','-s','--no-show-signature','--format=%H%x00%cI%x00%s','HEAD']).catch(()=>'')]);const [idCommit,date,subject]=log.split('\0');return {id,available:true,branch,head,dirty:status.length>0,latestCommit:idCommit&&date?{id:idCommit,date,subject,repositoryId:id}:undefined,...marker};}catch{return {id,available:false,reason:'Source repository unavailable',...marker}}}
const MAX_SCOPED_CACHE_ENTRIES=64;
const WORKSPACE_READ_CONCURRENCY=6;
async function mapBounded<T,R>(items:readonly T[],limit:number,fn:(item:T)=>Promise<R>):Promise<R[]>{
 if(items.length===0)return [];
 const results=new Array<R>(items.length);
 let next=0;
 const workers=Math.min(limit,items.length);
 await Promise.all(Array.from({length:workers},async()=>{while(next<items.length){const index=next++;results[index]=await fn(items[index])}}));
 return results;
}
export class SnapshotReader {
 readonly store:ContentStore;readonly configRoot:string;private allowed?:Set<string>;private roots=new Map<string,string>();// scope roots are internal only
 private deviceBoundOnly:boolean;private contexts=new WeakMap<Snapshot,{store:ContentStore;roots:Map<string,string>;catalog?:Catalog;toolkit?:string;repositoryMembers?:Map<string,RepositoryMember[]>}>();
 private ttlMs:number;private cache=new Map<string,{at:number;value:Snapshot}>();private pending=new Map<string,Promise<Snapshot>>();private executionStatusReader:PlanExecutionStatusReader;private remoteStatusReader:RemoteStatusReader;
 private getHarness?:()=>LiveSkillHarnessId|undefined;private homeDir:string;private skillAdapters?:readonly HostSkillAdapter[];
 private scopedCache=new Map<string,{at:number;value:Snapshot;workspaceId?:string;harnessKey:string;scopedPresentation:boolean}>();
 private scopedPending=new Map<string,Promise<Snapshot>>();
 private sharedStoreInFlight=false;
 private unscopedInvalidationSeq=0;
 private globalInvalidationSeq=0;
 private dashboardInvalidationSeq=0;
 private workspaceInvalidationSeq=new Map<string,number>();
 /** Global invocation rows are readable only by an unrestricted browser reader. */
 get globalInvocations():boolean{return !(this.allowed||this.deviceBoundOnly)}
 constructor(options:ReaderOptions={}){this.deviceBoundOnly=options.deviceBoundOnly??false;this.allowed=options.allowedWorkspaceIds===undefined?undefined:new Set(options.allowedWorkspaceIds);this.store=options.store??new ContentStore();this.configRoot=options.configRoot??join(homedir(),'.work-bundle');this.ttlMs=options.ttlMs??3000;this.executionStatusReader=options.executionStatus??readPlanExecutionStatus;this.remoteStatusReader=options.remoteStatus??readRemoteStatus;this.getHarness=options.getHarness;this.homeDir=options.homeDir??homedir();this.skillAdapters=options.skillAdapters}
 private resolveHarness(explicit?:SkillHarnessContext):SkillHarnessContext{if(explicit!==undefined)return explicit;const harness=this.getHarness?.();return harness?{connected:true,harness}:{connected:false}}
 readExecutionStatus(context:PlanExecutionStatusContext,signal?:AbortSignal){return this.executionStatusReader(context,signal)}
 readRemoteStatus(context:RemoteStatusContext,signal?:AbortSignal){return this.remoteStatusReader(context,signal)}
 invalidate(workspaceId?:string):void{
  this.cache.clear();
  this.pending.clear();
  this.unscopedInvalidationSeq++;
  this.dashboardInvalidationSeq++;
  if(workspaceId===undefined){
   this.globalInvalidationSeq++;
   this.scopedCache.clear();
   this.scopedPending.clear();
   return;
  }
  this.workspaceInvalidationSeq.set(workspaceId,(this.workspaceInvalidationSeq.get(workspaceId)??0)+1);
  for(const [key,entry] of this.scopedCache){
   if(entry.workspaceId===undefined||entry.workspaceId===workspaceId)this.scopedCache.delete(key);
  }
  for(const key of this.scopedPending.keys()){
   try{
    const parsed=JSON.parse(key) as {workspaceId?:string|null;request?:{view?:string;workspaceId?:string}|string|null};
    const pendingWs=parsed.workspaceId??(parsed.request&&typeof parsed.request==='object'?parsed.request.workspaceId:undefined);
    const isDashboard=parsed.request&&typeof parsed.request==='object'&&parsed.request.view==='dashboard';
    if(isDashboard||pendingWs===workspaceId)this.scopedPending.delete(key);
   }catch{
    this.scopedPending.delete(key);
   }
  }
 }
 async snapshot(workspaceId?:string,request?:BrowserObservation|'registry',options:{scopedPresentation?:boolean;useScopedCache?:boolean;harness?:SkillHarnessContext}={}):Promise<Snapshot>{
  const scopedPresentation=options.scopedPresentation===true;
  const useScopedCache=options.useScopedCache===true;
  const resolution=this.resolveHarness(options.harness);
  const harnessKey=harnessCacheKey(resolution);
  const isBrowserObserve=workspaceId===undefined&&request!==undefined&&request!=='registry';
  const isScopedObserve=scopedPresentation&&request!==undefined&&request!=='registry';
  if(!this.deviceBoundOnly&&this.ttlMs>0&&(isBrowserObserve||isScopedObserve||(workspaceId!==undefined&&useScopedCache))){
   const reqWorkspaceId=workspaceId??(request!==undefined&&request!=='registry'&&request.view==='workspace'?request.workspaceId:undefined);
   const key=JSON.stringify({workspaceId:workspaceId??null,request:request??null,scopedPresentation,harness:harnessKey});
   // When browser /api/record or /api/content requests a detail snapshot for workspaceId,
   // reuse any already-warm detail observation for that exact workspace and resolved harness.
   if(workspaceId!==undefined&&useScopedCache&&request===undefined&&!scopedPresentation){
    const now=Date.now();
    for(const [entryKey,entry] of this.scopedCache){
     if(entry.workspaceId===workspaceId&&entry.harnessKey===harnessKey&&now-entry.at<this.ttlMs){
      const ws=entry.value.workspaces.find(w=>w.id===workspaceId);
      if(ws&&(!ws.projection||ws.projection==='detail')&&!entry.scopedPresentation){
       this.scopedCache.delete(entryKey);
       this.scopedCache.set(entryKey,entry);
       return entry.value;
      }
     }
    }
   }
   const cached=this.scopedCache.get(key);
   if(cached&&Date.now()-cached.at<this.ttlMs){
    this.scopedCache.delete(key);
    this.scopedCache.set(key,cached);
    return cached.value;
   }
   if(cached)this.scopedCache.delete(key);
   const inFlight=this.scopedPending.get(key);
   if(inFlight)return inFlight;
   const startGlobalSeq=this.globalInvalidationSeq;
   const startDashSeq=this.dashboardInvalidationSeq;
   const startWsSeq=reqWorkspaceId?(this.workspaceInvalidationSeq.get(reqWorkspaceId)??0):0;
   const context:{store:ContentStore;roots:Map<string,string>;catalog?:Catalog}={store:new ContentStore(),roots:new Map<string,string>()};
   const promise=this.read(context.store,context.roots,context,workspaceId,request,scopedPresentation,resolution).then(value=>{
    this.contexts.set(value,context);
    const valid=reqWorkspaceId
     ?startGlobalSeq===this.globalInvalidationSeq&&startWsSeq===(this.workspaceInvalidationSeq.get(reqWorkspaceId)??0)
     :startGlobalSeq===this.globalInvalidationSeq&&startDashSeq===this.dashboardInvalidationSeq;
    if(valid&&this.ttlMs>0){
     this.scopedCache.delete(key);
     this.scopedCache.set(key,{at:Date.now(),value,workspaceId:reqWorkspaceId,harnessKey,scopedPresentation});
     while(this.scopedCache.size>MAX_SCOPED_CACHE_ENTRIES){
      const oldestKey=this.scopedCache.keys().next().value;
      if(oldestKey===undefined)break;
      this.scopedCache.delete(oldestKey);
     }
    }
    return value;
   }).finally(()=>{if(this.scopedPending.get(key)===promise)this.scopedPending.delete(key)});
   this.scopedPending.set(key,promise);
   return promise;
  }
  if(this.deviceBoundOnly||workspaceId!==undefined||request!==undefined){
   // Scoped admission stays fresh without rebuilding unrelated workspace data.
   // Each read keeps its own roots and content refs during concurrent requests.
   const context:{store:ContentStore;roots:Map<string,string>;catalog?:Catalog}={store:new ContentStore(),roots:new Map<string,string>()};
   const value=await this.read(context.store,context.roots,context,workspaceId,request,scopedPresentation,resolution);this.contexts.set(value,context);return value;
  }
  if(this.ttlMs<=0){
   const sharedAvailable=harnessKey==='all'&&!this.sharedStoreInFlight;
   const context:{store:ContentStore;roots:Map<string,string>;catalog?:Catalog}=sharedAvailable?{store:this.store,roots:this.roots}:{store:new ContentStore(),roots:new Map<string,string>()};
   if(sharedAvailable)this.sharedStoreInFlight=true;
   try{const value=await this.read(context.store,context.roots,context,undefined,undefined,false,resolution);this.contexts.set(value,context);return value;}finally{if(sharedAvailable)this.sharedStoreInFlight=false;}
  }
  const cached=this.cache.get(harnessKey);
  if(cached&&Date.now()-cached.at<this.ttlMs)return cached.value;
  if(cached)this.cache.delete(harnessKey);
  const inFlight=this.pending.get(harnessKey);
  if(inFlight)return inFlight;
  const seq=this.unscopedInvalidationSeq;
  const sharedAvailable=harnessKey==='all'&&!this.sharedStoreInFlight;
  const context:{store:ContentStore;roots:Map<string,string>;catalog?:Catalog}=sharedAvailable?{store:this.store,roots:this.roots}:{store:new ContentStore(),roots:new Map<string,string>()};
  if(sharedAvailable)this.sharedStoreInFlight=true;
  const promise=this.read(context.store,context.roots,context,undefined,undefined,false,resolution).then(value=>{
   this.contexts.set(value,context);
   if(seq===this.unscopedInvalidationSeq&&this.ttlMs>0){
    this.cache.set(harnessKey,{at:Date.now(),value});
    while(this.cache.size>16){const oldest=this.cache.keys().next().value;if(oldest===undefined)break;this.cache.delete(oldest);}
   }
   return value;
  }).finally(()=>{if(sharedAvailable)this.sharedStoreInFlight=false;if(this.pending.get(harnessKey)===promise)this.pending.delete(harnessKey);});
  this.pending.set(harnessKey,promise);return promise;
 }
 private async read(store:ContentStore,roots:Map<string,string>,context:{catalog?:Catalog;toolkit?:string;repositoryMembers?:Map<string,RepositoryMember[]>},workspaceId?:string,request?:BrowserObservation|'registry',scopedPresentation=false,resolution:SkillHarnessContext={connected:false}):Promise<Snapshot>{store.clear();roots.clear();context.repositoryMembers=new Map();const diagnostics:Diagnostic[]=[];let bindingRoots:[string,string|null][]=[];let bootstrap:any,registry:any,toolkit:string,loaded:Awaited<ReturnType<typeof loadCatalog>>;try{bootstrap=parse(await safeRead(this.configRoot,'bootstrap.yaml'));toolkit=bootstrap.work_bundle_root;const raw=String(bootstrap.project_registry??'').replaceAll('$work_bundle_config_root',this.configRoot).replaceAll('${work_bundle_config_root}',this.configRoot);const registryPath=raw.startsWith('~/')?join(homedir(),raw.slice(2)):raw;if(!isAbsolute(registryPath))throw new Error();const parent=resolve(registryPath,'..');registry=parse(await safeRead(parent,registryPath.slice(parent.length+1)));if(!registry||typeof registry!=='object'||Array.isArray(registry)||registry.device_bindings!==undefined&&(!registry.device_bindings||typeof registry.device_bindings!=='object'||Array.isArray(registry.device_bindings)))throw new Error();bindingRoots=Object.entries(registry.device_bindings??{}).map(([id,binding])=>{const root=(binding as any)?.workspace_root;return [id,typeof root==='string'?root:null]});loaded=await loadCatalog(toolkit);context.catalog=loaded.catalog;context.toolkit=toolkit;}catch{return this.finish({workspaces:[],rules:[],defects:[],invocations:emptyInvocations('Bootstrap or current catalog unavailable','Retained observations only'),contracts:{catalog:'unavailable',families:[]},diagnostics:[{code:'BOOTSTRAP_UNAVAILABLE',message:'Bootstrap, registry, or installed current catalog unavailable'}]},roots,bindingRoots)}
  const readScope=async(root:string,path:string,scope:Rule['scope'],workspaceId?:string)=>{const result=await readRules(root,path,scope,store,workspaceId,scope!=='toolkit',request!==undefined);diagnostics.push(...result.diagnostics);return result};
  const dashboard=!scopedPresentation&&(request===undefined||request!=='registry'&&request.view==='dashboard');
  const needSkills=request===undefined||(request!=='registry'&&(request.view==='dashboard'||request.detail===true||request.operation==='overview'||request.operation==='skills'));
  const [toolkitRules,globalRules,defects,invocations,globalRemoteStatus,globalSkills]=await Promise.all([readScope(toolkit,'rules/index.yaml','toolkit'),readScope(this.configRoot,'rules/index.yaml','global'),dashboard?readDefects(this.configRoot,store):Promise.resolve({defects:[],diagnostics:[]}),dashboard&&this.globalInvocations?readInvocations(this.configRoot):Promise.resolve(unloadedInvocations()),dashboard?(this.globalInvocations?this.remoteStatusReader({toolkit,configRoot:this.configRoot,scope:'global'}).then(projectRemoteStatusSummary):Promise.resolve(unloadedRemoteStatus())):Promise.resolve(undefined),needSkills?scanGlobalSkills({homeDir:this.homeDir,resolution,adapters:this.skillAdapters}):Promise.resolve<SkillsScanResult>({entries:[],diagnostics:[],available:true})]);diagnostics.push(...defects.diagnostics);
  const boundOnly=this.deviceBoundOnly||workspaceId!==undefined&&request==='registry';
  const boundCandidates=Object.entries(registry.device_bindings??{}).map(([id,binding])=>{const b=binding as any;let localIdentityRoot:string|undefined;if(boundOnly&&(!this.allowed||this.allowed.has(id))&&typeof b?.workspace_root==='string'&&isAbsolute(b.workspace_root)){try{localIdentityRoot=safeDirectory(b.workspace_root,'')}catch{}}return {id,localIdentityRoot,slug:String(b?.slug??b?.name??id),root:b?.workspace_root,binding:b,portable:undefined as any}});const candidates=[...boundCandidates,...(boundOnly?[]:registry.projects??[]).map((p:any)=>({id:String(p.slug??p.name??'unavailable'),slug:String(p.name??p.slug??'Unavailable workspace'),root:p.workspace_root,binding:null,portable:p}))];
  const filteredCandidates=candidates.filter(c=>!this.allowed||this.allowed.has(c.id)&&!!c.binding).slice(0,boundOnly||workspaceId!==undefined?undefined:100);
  type Candidate=typeof filteredCandidates[number];
  type CandidateResult=|{kind:'skip'}|{kind:'unavailable';workspace:Workspace}|{kind:'workspace';id:string;root:string;members:RepositoryMember[];workspace:Workspace;diagnostics:Diagnostic[];skillScan?:SkillsScanResult};
  const readCandidate=async(c:Candidate,existingAvailableIds?:ReadonlySet<string>):Promise<CandidateResult>=>{
   if(workspaceId!==undefined&&c.binding&&c.id!==workspaceId)return {kind:'skip'};
   if(boundOnly&&(!/^[^\u0000-\u001f\u007f/\\]{1,128}$/.test(c.id)||!c.binding||typeof c.binding!=='object'||Array.isArray(c.binding)))return {kind:'unavailable',workspace:unavailable(c.id,c.slug,'Workspace device binding invalid')};
   if(boundOnly&&'localIdentityRoot' in c&&c.localIdentityRoot&&boundCandidates.some(other=>other.id!==c.id&&other.localIdentityRoot===c.localIdentityRoot))return {kind:'unavailable',workspace:unavailable(c.id,c.slug,'Workspace device binding ambiguous')};
   if(typeof c.root!=='string'||!isAbsolute(c.root))return {kind:'unavailable',workspace:unavailable(c.id,c.slug,'Workspace locator unavailable')};
   try{
    const raw=parse(await safeRead(c.root,'.work-bundle/project.yaml'));
    if(raw.metadata_version!==4||!raw.workspace?.id||!['single-repository','multi-repository','composite'].includes(raw.workspace.mode)||!Array.isArray(raw.source_repositories))throw new Error();
    if(c.binding&&raw.workspace.id!==c.id)throw new Error();
    const id=raw.workspace.id;
    if(workspaceId!==undefined&&id!==workspaceId)return {kind:'skip'};
    if(existingAvailableIds?.has(id))return {kind:'skip'};
    const kind=projectionFor(request,id);
    const binding=c.binding??registry.device_bindings?.[id];
    const localRoot=(repo:any):string|undefined=>{const local=binding?.repositories?.[repo.id]?.project_root;if(typeof local!=='string'||!isAbsolute(local))return undefined;const rel=relative(c.root as string,local);if(rel.startsWith('..')||isAbsolute(rel))return undefined;try{safeDirectory(c.root as string,rel);return local}catch{return undefined}};
    const summary=kind==='summary'||kind==='overview',catalogOnly=summary||kind==='specifications';
    const repositoryMembers=raw.source_repositories.map((repo:any)=>repositoryMember(repo,binding,c.root as string,raw.source_repositories));
    const knowledgeLanguage=resolveKnowledgeLanguage(bootstrap,raw);
    if(kind==='registry'){return {kind:'workspace',id,root:c.root,members:repositoryMembers,workspace:{...unavailable(id,String(raw.workspace.slug??c.slug),''),available:true,reason:undefined,projection:kind,metadata:metadataProjection(raw),knowledgeLanguage},diagnostics:[]};}
    const members:SourceMember[]=raw.source_repositories.flatMap((repo:any)=>{const local=localRoot(repo);return typeof local==='string'?[{id:String(repo.id),root:local,prefix:repo.workspace_binding?.type==='member'?String(repo.workspace_binding.name):''}]:[]});
    const graphLoaded=catalogOnly||kind==='detail'||kind==='agenda',notesLoaded=summary||kind==='detail'||kind==='knowledge'||kind==='agenda',rulesLoaded=summary||kind==='detail'||kind==='rules',skillsLoaded=needSkills&&(summary||kind==='detail'||kind==='skills');
    const selectedWorkspace=request!==undefined&&request!=='registry'&&request.view==='workspace'&&request.workspaceId===id;
    const loadExecutionStatus=selectedWorkspace&&(kind==='overview'||kind==='detail');
    const loadRemoteStatus=!scopedPresentation&&selectedWorkspace&&kind==='remote';
    const [graph,notes,localRules,repositories,ordering,planIndex,executionStatus,remoteStatus,localSkills]=await Promise.all([
     graphLoaded?readOrchestration(c.root,toolkit,loaded,store,members,id,{catalogOnly,includeTaskPlans:summary||kind==='specifications',expandFiles:kind==='detail'}):Promise.resolve({artifacts:[],relationships:[],unresolved:[],diagnostics:[],blockingQuestions:new Map<string,number>()}),
     notesLoaded?readNotes(c.root,store,kind!=='knowledge'&&kind!=='detail'):Promise.resolve({notes:[],diagnostics:[],available:false}),
     rulesLoaded?readRules(c.root,'.work-bundle/rules/index.yaml','workspace',store,id,true,request!==undefined):Promise.resolve({rules:[],available:false,diagnostics:[]}),
     !scopedPresentation&&(summary||kind==='detail')
      ? Promise.all(raw.source_repositories.map((repo:any)=>repository(String(repo.id),localRoot(repo),parseRawRemoteExecutionMarker(screenedMetadata(repo.remote_execution,false,true)))))
      : !scopedPresentation&&kind==='remote'
       ? Promise.resolve<Repository[]>(raw.source_repositories.map((repo:any):Repository=>{const marker=parseRawRemoteExecutionMarker(screenedMetadata(repo.remote_execution,false,true));const local=localRoot(repo);return {id:String(repo.id),available:typeof local==='string',...(typeof local!=='string'?{reason:'No device-local source binding'}:{}),...(marker?{remoteExecution:marker}:{})};}))
       : Promise.resolve<Repository[]>([]),
     summary?indexedActivity(c.root,loaded.catalog):Promise.resolve({date:undefined,incomplete:false}),
     graphLoaded?readPlanIndexSummary(c.root,loaded.catalog):Promise.resolve({spans:new Map<string,{start:string;end:string}>(),planHints:new Map(),recentOutcomes:[]}),
     loadExecutionStatus?this.executionStatusReader({toolkit,workspaceRoot:c.root,configRoot:this.configRoot,workspaceId:id,...(kind==='overview'?{state:'active' as const}:{}) }):Promise.resolve(undefined),
     loadRemoteStatus?this.remoteStatusReader({toolkit,configRoot:this.configRoot,scope:'workspace',workspaceId:id}):Promise.resolve(undefined),
     skillsLoaded?scanWorkspaceSkills({workspaceId:id,workspaceRoot:c.root,resolution,adapters:this.skillAdapters}):Promise.resolve<SkillsScanResult|undefined>(undefined),
    ]);
    let indexedActivityAt=ordering.date;
    if(summary)for(const note of notes.notes)for(const key of ['created_at','updated_at']){const date=note.metadata[key];if(typeof date==='string'&&Number.isFinite(activityTimestamp(date))&&(!indexedActivityAt||activityTimestamp(date)>activityTimestamp(indexedActivityAt)))indexedActivityAt=date;}
    const visible=markDuplicateRules([...toolkitRules.rules,...globalRules.rules,...localRules.rules]);const specifications=graph.artifacts.filter(a=>['specification','outline-specification'].includes(a.family));const activityRoots=graphLoaded?buildActivityRoots(graph.artifacts,planIndex.spans):undefined;
    const specLifecycles=graphLoaded?buildSpecLifecycles(graph.artifacts,graph.relationships,{executionStatus,blockingQuestionsByPath:graph.blockingQuestions,planIndexHints:kind==='detail'?undefined:planIndex.planHints}):undefined;
    const attentionBasis=kind==='detail'?'detail':kind==='overview'?'overview':'summary';
    const recentOutcomes=kind==='detail'?extractRecentOutcomesFromArtifacts(graph.artifacts):planIndex.recentOutcomes;
    const attention=graphLoaded&&specLifecycles?buildWorkspaceAttention({lifecycles:specLifecycles,taskPlans:graph.artifacts.filter(a=>a.family==='task-plan'),recentOutcomes,basis:attentionBasis}):undefined;
    const specCount={active:specifications.filter(a=>a.lifecycle==='active'&&a.status!=='superseded').length,archived:specifications.filter(a=>a.lifecycle==='archived').length,superseded:specifications.filter(a=>a.lifecycle!=='archived'&&a.status==='superseded').length,total:specifications.length};const dated=specifications.filter(a=>typeof a.data.last_updated==='string').sort((a,b)=>String(b.data.last_updated).localeCompare(String(a.data.last_updated))||a.id.localeCompare(b.id));const commits=repositories.flatMap(r=>r.latestCommit?[r.latestCommit]:[]).filter(r=>Number.isFinite(Date.parse(r.date))).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));const activity=new Map<string,number>();for(const s of specifications)if(typeof s.data.date_created==='string')activity.set(s.data.date_created,(activity.get(s.data.date_created)??0)+1);
    const workspaceSkills:SkillsCollection|undefined=skillsLoaded&&localSkills?assembleSkillsCollection({workspaceEntries:localSkills.entries,globalEntries:globalSkills.entries,resolution,store,diagnostics:[...globalSkills.diagnostics,...localSkills.diagnostics],available:globalSkills.available&&localSkills.available}):undefined;
    return {kind:'workspace',id,root:c.root,members:repositoryMembers,diagnostics:localRules.diagnostics,...(localSkills?{skillScan:localSkills}:{}),workspace:{id,slug:String(raw.workspace.slug??c.slug),available:true,...(request!==undefined?{projection:kind}:{}),...(indexedActivityAt?{indexedActivityAt}:{}),metadata:metadataProjection(raw),repositories,specifications,...(activityRoots?{activityRoots}:{}),...(specLifecycles?{specLifecycles}:{}),...(attention?{attention}:{}),...(executionStatus?{executionStatus}:{}),...(remoteStatus?{remoteStatus}:{}),artifacts:kind==='summary'?[]:graph.artifacts,relationships:graph.relationships,unresolved:graph.unresolved,timelines:kind==='detail'?buildTimelines(graph.artifacts,graph.relationships,executionStatus):[],notes:summary?[]:notes.notes,knowledgeLanguage,rules:visible,...(workspaceSkills?{skills:workspaceSkills}:{}),counts:{specifications:graphLoaded?specCount.total:null,notes:notes.available?notes.notes.length:null,rules:rulesLoaded&&toolkitRules.available&&globalRules.available&&localRules.available?visible.length:null,skills:workspaceSkills&&workspaceSkills.available?workspaceSkills.skills.length:null},specificationCounts:graphLoaded?specCount:null,latestSpec:dated[0]??null,latestCommit:commits[0]??null,activity:[...activity].sort(([a],[b])=>a.localeCompare(b)).map(([date,count])=>({date,count})),diagnostics:[...graph.diagnostics,...notes.diagnostics,...(ordering.incomplete?[{code:'ACTIVITY_INDEX_INCOMPLETE',message:'Activity ordering uses available derived index metadata; some indexes are unavailable.'}]:[]),...(rulesLoaded&&!localRules.available?[{code:'RULE_INDEX_UNAVAILABLE',message:'Workspace rule index unavailable'}]:[])]}};
   }catch{
    return {kind:'unavailable',workspace:unavailable(c.id,c.slug,'Workspace metadata unavailable, unsupported, or inconsistent with device binding')};
   }
  };
  const workspaces:Workspace[]=[];
  const workspaceSkillEntries:ScannedSkill[]=[];
  const workspaceSkillDiagnostics:Diagnostic[]=[];
  let workspaceSkillsAvailable=true;
  let loadedSkillWorkspaceCount=0;
  const commitResults=(results:readonly CandidateResult[])=>{
   for(const result of results){
    if(result.kind==='skip')continue;
    if(result.kind==='unavailable'){workspaces.push(result.workspace);continue;}
    if(workspaces.some(w=>w.id===result.id&&w.available))continue;
    context.repositoryMembers!.set(result.id,result.members);
    roots.set(result.id,result.root);
    diagnostics.push(...result.diagnostics);
    if(result.skillScan){
     loadedSkillWorkspaceCount++;
     workspaceSkillEntries.push(...result.skillScan.entries);
     workspaceSkillDiagnostics.push(...result.skillScan.diagnostics);
     if(!result.skillScan.available)workspaceSkillsAvailable=false;
    }
    workspaces.push(result.workspace);
   }
  };
  const boundQueue=filteredCandidates.filter(c=>!c.portable);
  const portableQueue=filteredCandidates.filter(c=>!!c.portable);
  commitResults(await mapBounded(boundQueue,WORKSPACE_READ_CONCURRENCY,c=>readCandidate(c)));
  if(portableQueue.length>0){
   const boundAvailableIds=new Set(workspaces.filter(w=>w.available).map(w=>w.id));
   const portableResults:Array<CandidateResult|undefined>=new Array(portableQueue.length);
   const portableToRead:Array<{index:number;candidate:Candidate}>=[];
   for(let i=0;i<portableQueue.length;i++){
    const c=portableQueue[i];
    const names=registryIdentities(c.portable);
    const matches=boundCandidates.filter(bound=>{if(typeof c.root==='string'&&c.root)return bound.root===c.root;const canonical=workspaces.find(w=>w.id===bound.id&&w.available)?.metadata.workspace;const identities=new Set([...registryIdentities(bound.binding,bound.id),...registryIdentities(canonical)]);return [...names].some(name=>identities.has(name))});
    if(matches.length===1)portableResults[i]={kind:'skip'};
    else if(matches.length>1)portableResults[i]={kind:'unavailable',workspace:unavailable(c.id,c.slug,'Workspace registry identity ambiguous')};
    else portableToRead.push({index:i,candidate:c});
   }
   await mapBounded(portableToRead,WORKSPACE_READ_CONCURRENCY,async({index,candidate})=>{portableResults[index]=await readCandidate(candidate,boundAvailableIds)});
   commitResults(portableResults as CandidateResult[]);
  }
  const snapshotSkills:SkillsCollection|undefined=needSkills?assembleSkillsCollection({workspaceEntries:workspaceSkillEntries,globalEntries:globalSkills.entries,resolution,store,diagnostics:[...globalSkills.diagnostics,...workspaceSkillDiagnostics],available:globalSkills.available&&workspaceSkillsAvailable,isolateWorkspaces:loadedSkillWorkspaceCount>1}):undefined;
  const rules=markDuplicateRules([...toolkitRules.rules,...globalRules.rules,...workspaces.flatMap(w=>w.rules.filter(r=>r.scope==='workspace'))]);return this.finish({workspaces:workspaceId===undefined?workspaces:workspaces.filter(w=>w.id===workspaceId),rules,...(snapshotSkills?{skills:snapshotSkills}:{}),defects:defects.defects,invocations,...(globalRemoteStatus?{remoteStatus:globalRemoteStatus}:{}),contracts:{catalog:loaded.catalog.catalog_id,families:loaded.catalog.families.filter(f=>f.anchor==='workspace_root').map(f=>({family:f.name,schema:f.schema.id}))},diagnostics},roots,bindingRoots);
 }
 toolkitFor(snapshot:Snapshot):string|undefined{return this.contexts.get(snapshot)?.toolkit}
 repositoryContext(id:string,snapshot:Snapshot):RepositoryContext|undefined {const context=this.contexts.get(snapshot),workspaceRoot=context?.roots.get(id);return workspaceRoot&&context?.toolkit&&context.catalog?{workspaceId:id,workspaceRoot,toolkit:context.toolkit,configRoot:this.configRoot,catalog:context.catalog,members:context.repositoryMembers?.get(id)??[]}:undefined}
 catalogFor(snapshot:Snapshot):Catalog|undefined{return this.contexts.get(snapshot)?.catalog}
 storeFor(snapshot:Snapshot):ContentStore{return this.contexts.get(snapshot)?.store??this.store}
 workspaceRoot(id:string,snapshot?:Snapshot):string|undefined{return (snapshot?this.contexts.get(snapshot)?.roots:this.roots)?.get(id)}
 private finish(data:Omit<Snapshot,'revision'|'capturedAt'>,roots:ReadonlyMap<string,string>,bindingRoots:readonly [string,string|null][]):Snapshot{
  // Include unavailable binding identities too, without admitting or exposing their locators.
  // Exclude wall-clock observedAt fields so unchanged workspaces keep a stable revision.
  const stable={
   ...data,
   ...(data.remoteStatus?{remoteStatus:stripRemoteObservedAt(data.remoteStatus)}:{}),
   workspaces:data.workspaces.map(w=>w.executionStatus||w.remoteStatus?{
    ...w,
    ...(w.executionStatus?{executionStatus:{...w.executionStatus,observedAt:undefined}}:{}),
    ...(w.remoteStatus?{remoteStatus:stripRemoteObservedAt(w.remoteStatus)}:{}),
   }:w),
  };
  const revision=createHash('sha256').update(JSON.stringify([stable,[...roots],bindingRoots])).digest('hex').slice(0,24);
  return {...data,revision,capturedAt:new Date().toISOString()};
 }
}
