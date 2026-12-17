import {admitRepositoryHistorySelection} from './repository-history.ts';
import { createHash, randomBytes } from 'node:crypto';
import { SnapshotReader, unloadedInvocations, type ReaderOptions } from './registry.ts';
import { skillRecordKey, type SkillHarnessContext } from './skills.ts';
import { RepositoryService } from './repository.ts';
import { repositoryQuerySchema, repositoryDataSchema, type RepositoryQuery } from '../shared/repository.ts';
import {browserObservationSchema,type BrowserObservation} from '../shared/observation.ts';
import { emptyInvocations, readInvocations } from './invocations.ts';
import { invocationRange } from '../shared/invocation-range.ts';
import { readHistory, readRevision, readDiff } from './git.ts';
import { contentLinks, evidenceLinks, type AdmittedReference } from './references.ts';
import { buildPlanning,planningLink } from './planning.ts';
import { readSprintCore } from './sprint-history.ts';
import { frontmatter } from './safe-read.ts';
import { encodeSelection, encodeSelectionQuery, isNonSensitiveView, workspaceIdSchema, workspaceViewSchema, type Selection, type WorkspaceView } from '../shared/navigation.ts';
import { presentationTargetSchema, type PresentationTarget, type PresentationSelection, type PresentDestination } from '../shared/presentation.ts';
import {flowQuerySchema,type FlowData,type FlowQuery} from '../shared/semantic-flows.ts';
import {SemanticFlowReader,computeFlowFreshness,parseBasisRevisions} from './semantic-flows.ts';
import {admitRepository,runRepositoryGit} from './repository-git.ts';
import {validFlowTarget} from '../shared/navigation.ts';
import type { Snapshot, Workspace, Observation, RecordCollection, BoundedPage, Content,SprintPolicy,SprintHistoryPage,SprintHistoryQuery,SprintHistoryTarget,Artifact,InvocationRange,Invocations,PlanExecutionStatusSnapshot,WorkspaceRemoteViewData } from '../shared/contracts.ts';
export interface RecordSummary {recordKey:string;workspaceId:string;collection:RecordCollection;id:string;title:string;family?:string;path?:string;sourceScope:string;contentRef?:string;status?:string|null}
interface Row {summary:RecordSummary;detail:unknown}
export interface Page<T> {items:T[];nextCursor:string|null}
export interface TextPage {offset?:number;maxChars?:number}
export interface GitQuery extends TextPage,BoundedPage {operation:'history'|'revision'|'diff';commit?:string;from?:string;to?:string}
function integer(value:unknown,fallback:number,min:number,max:number):number {if(value===undefined)return fallback;if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw new Error('INVALID_BOUND');return value}
import {measureStorage} from './storage.ts';
export class ObservationFacade {
 readonly reader:SnapshotReader;readonly repositories:RepositoryService;private semantic:SemanticFlowReader;private allowed?:Set<string>;private cursors=new Map<string,{scope:string;offset:number}>();
 constructor(options:ReaderOptions={}){this.allowed=options.allowedWorkspaceIds===undefined?undefined:new Set(options.allowedWorkspaceIds);this.reader=new SnapshotReader(options);this.repositories=new RepositoryService(options.repository);this.semantic=new SemanticFlowReader(options.semantic?.read)}
 async getFlow(input:FlowQuery,signal?:AbortSignal):Promise<Observation<FlowData>>{
  const query=flowQuerySchema.parse(input),{snapshot}=await this.workspace(query.workspaceId,true),context=this.reader.repositoryContext(query.workspaceId,snapshot);if(!context)throw Error('WORKSPACE_UNAVAILABLE');
  let data=await this.semantic.read(context,query,signal);
  if(!data.projection?.diagnostic&&(query.operation==='reference'||query.operation==='resolve-link')){
   const resolved=data.projection?.resolved_link;
   const reference=query.operation==='resolve-link'&&resolved?{id:resolved.link_id,role:'task' as const,reference:resolved.reference.artifact,label:resolved.reference.artifact.id??'Task',stepId:resolved.reference.step_id}:data.references?.find(r=>r.id===query.referenceId);
   if(!reference)throw Error('FLOW_REFERENCE_UNAVAILABLE');
   if(reference.output)data={destination:await this.semantic.output(context,query,reference.output,signal)};
   else {
    // The intentional follow operation admits links through the existing artifact/viewer owner.
    const current=await this.workspace(query.workspaceId);if(this.reader.workspaceRoot(query.workspaceId,current.snapshot)!==context.workspaceRoot)throw Error('WORKSPACE_UNAVAILABLE');
    const admitted=this.admitted(current.workspace,current.snapshot),ref=reference.reference!;
    const files=new Map<string,AdmittedReference>();
    for(const artifact of current.workspace.artifacts)for(const file of artifact.references)if(file.kind==='project-file'&&file.contentRef)files.set(file.label+'\0'+file.contentRef,{path:file.label,contentRef:file.contentRef});
    let link=evidenceLinks({schema_version:2,evidence:[{...ref,relation:ref.relation??'observes'}]},query.workspaceId,this.reader.catalogFor(current.snapshot),current.workspace.artifacts,current.workspace.notes,admitted,[...files.values()])[0];
    if(ref.type==='source_note'&&ref.path){const notes=current.workspace.notes.filter(n=>n.path===ref.path);const note=notes.length===1?notes[0]:undefined;link={label:reference.label,workspaceId:query.workspaceId,...(note?.contentRef?{contentRef:note.contentRef}:{reason:'Declared note unavailable or excluded'})};}
    data={reference:{...link,label:reference.label}};
   }
  }
  if(query.sourceKind==='semantic-model'&&data.projection&&!data.projection.diagnostic&&data.projection.basis.availability!=='unavailable'&&(query.operation==='roots'||query.operation==='children'||query.operation==='detail')){
   const basisRevs=parseBasisRevisions(data.projection.basis);
   const repoIds=[...new Set([...data.projection.basis.repository_ids,...Object.keys(basisRevs)])];
   const memberById=new Map(context.members.map(m=>[m.id,m]));
   const heads=new Map<string,string|undefined>();
   await Promise.all(repoIds.map(async repoId=>{
    const member=memberById.get(repoId);
    if(!member?.root||member.admissionReason){heads.set(repoId,undefined);return;}
    try{
     const identity=await admitRepository(member.root,{expectedCommonDir:member.expectedCommonDir,signal,timeoutMs:2000});
     const head=(await runRepositoryGit(identity.root,['rev-parse','--verify','HEAD^{commit}'],{signal,timeoutMs:2000})).toString('utf8').trim().toLowerCase();
     heads.set(repoId,/^[a-f0-9]{7,64}$/.test(head)?head:undefined);
    }catch{
     heads.set(repoId,undefined);
    }
   }));
   data={...data,freshness:computeFlowFreshness(data.projection.basis,heads)};
  }
  const current=await this.workspace(query.workspaceId,true);signal?.throwIfAborted();if(this.reader.workspaceRoot(query.workspaceId,current.snapshot)!==context.workspaceRoot||this.reader.toolkitFor(current.snapshot)!==context.toolkit)throw Error('WORKSPACE_UNAVAILABLE');
  const unavailable=!!data.projection?.diagnostic||data.projection?.basis.availability==='unavailable';
  return this.envelope(data,{workspaceId:query.workspaceId,source:'core-semantic-projection'},unavailable?'unavailable':data.models&&!data.models.length?'empty':'available',data.projection?.diagnostic?.code??(unavailable?data.projection!.basis.summary:undefined));
 }
 async getStorage(workspaceId:string,signal?:AbortSignal){
  const {snapshot}=await this.workspace(workspaceId,true),root=this.reader.workspaceRoot(workspaceId,snapshot);if(!root)throw Error('WORKSPACE_UNAVAILABLE');
  const usage=await measureStorage(root,workspaceId,signal);
  const current=await this.workspace(workspaceId,true);signal?.throwIfAborted();
  if(this.reader.workspaceRoot(workspaceId,current.snapshot)!==root)throw Error('WORKSPACE_UNAVAILABLE');
  return usage;
 }
 async getRepository(input:RepositoryQuery,signal?:AbortSignal){const query=repositoryQuerySchema.safeParse(input);if(!query.success)throw new Error('INVALID_REPOSITORY_QUERY');const {snapshot}=await this.workspace(query.data.workspaceId,true);const context=this.reader.repositoryContext(query.data.workspaceId,snapshot);if(!context)throw new Error('WORKSPACE_UNAVAILABLE');const result=await this.repositories.read(query.data,context,signal);if(signal?.aborted)throw new Error('REPOSITORY_READ_CANCELLED');if(!repositoryDataSchema.safeParse(result.data).success)throw new Error('REPOSITORY_UNAVAILABLE');return result}
 async getExecutionStatus(workspaceId:string,options:{planId?:string;state?:'active'|'archived'}={},signal?:AbortSignal):Promise<Observation<PlanExecutionStatusSnapshot>>{
  if(options.planId!==undefined&&(typeof options.planId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(options.planId)))throw new Error('TARGET_UNAVAILABLE');
  if(options.state!==undefined&&options.state!=='active'&&options.state!=='archived')throw new Error('TARGET_UNAVAILABLE');
  const {snapshot}=await this.workspace(workspaceId,true),root=this.reader.workspaceRoot(workspaceId,snapshot),toolkit=this.reader.toolkitFor(snapshot);if(!root||!toolkit)throw new Error('WORKSPACE_UNAVAILABLE');
  const data=await this.reader.readExecutionStatus({toolkit,workspaceRoot:root,configRoot:this.reader.configRoot,workspaceId,...(options.planId?{planId:options.planId}:{}),...(options.state?{state:options.state}:{})},signal);
  const current=await this.workspace(workspaceId,true);signal?.throwIfAborted();
  if(this.reader.workspaceRoot(workspaceId,current.snapshot)!==root||this.reader.toolkitFor(current.snapshot)!==toolkit)throw new Error('WORKSPACE_UNAVAILABLE');
  return this.envelope(data,{workspaceId,source:'core-plan-execution-status'},data.state,data.reason);
 }
 async getRemoteStatus(workspaceId:string,signal?:AbortSignal):Promise<Observation<WorkspaceRemoteViewData>>{
  const {snapshot}=await this.workspace(workspaceId,true),root=this.reader.workspaceRoot(workspaceId,snapshot),toolkit=this.reader.toolkitFor(snapshot);if(!root||!toolkit)throw new Error('WORKSPACE_UNAVAILABLE');
  const data=await this.reader.readRemoteStatus({toolkit,configRoot:this.reader.configRoot,scope:'workspace',workspaceId},signal);
  const current=await this.workspace(workspaceId,true);signal?.throwIfAborted();
  if(this.reader.workspaceRoot(workspaceId,current.snapshot)!==root||this.reader.toolkitFor(current.snapshot)!==toolkit)throw new Error('WORKSPACE_UNAVAILABLE');
  return this.envelope(data,{workspaceId,source:'core-remote-status',dataFreshness:data.dataFreshness},data.state,data.reason);
 }
 private bindLifecycleRecordKeys(w:Workspace,keys:ReadonlyMap<string,string|undefined>):void{
  if(w.specLifecycles){
   for(const s of w.specLifecycles){
    const specKey=keys.get(s.specificationPath);if(specKey)s.specificationRecordKey=specKey;
    if(s.planPath){const planKey=keys.get(s.planPath);if(planKey)s.planRecordKey=planKey;}
    if(s.activeTaskPath){const taskKey=keys.get(s.activeTaskPath);if(taskKey)s.activeTaskRecordKey=taskKey;}
   }
  }
  if(w.attention){
   const lifecycleBySpec=new Map((w.specLifecycles??[]).map(s=>[s.specificationPath,s]));
   for(const item of w.attention.items){
    const key=keys.get(item.path);if(key)item.recordKey=key;
    const activeTaskKey=lifecycleBySpec.get(item.path)?.activeTaskRecordKey;if(activeTaskKey)item.activeTaskRecordKey=activeTaskKey;
   }
   for(const outcome of w.attention.recentOutcomes){
    if(outcome.path){const key=keys.get(outcome.path);if(key)outcome.recordKey=key;}
   }
  }
 }
 async snapshot(workspaceId?:string,options:{useScopedCache?:boolean;harness?:SkillHarnessContext}={}):Promise<Snapshot>{const snapshot=await this.reader.snapshot(workspaceId,undefined,options);for(const w of snapshot.workspaces){const admitted=this.admitted(w,snapshot),keys=new Map(admitted.map(a=>[a.path,a.recordKey]));for(const artifact of w.artifacts)artifact.recordKey=keys.get(artifact.path);this.bindLifecycleRecordKeys(w,keys);w.planning=buildPlanning(w.id,this.reader.catalogFor(snapshot),w.artifacts,w.notes,w.relationships,admitted,w.unresolved)}return snapshot}
 async observe(input:BrowserObservation,options:{scopedWorkspaceId?:string;harness?:SkillHarnessContext}={}):Promise<Snapshot>{
  const query=browserObservationSchema.parse(input);if(query.view==='workspace')this.grant(query.workspaceId);
  const scoped=options.scopedWorkspaceId;
  if(scoped!==undefined){
   if(query.view!=='workspace'||query.workspaceId!==scoped||!isNonSensitiveView(query.operation))throw new Error('AUTH_REQUIRED');
   const snapshot=await this.reader.snapshot(scoped,query,{scopedPresentation:true,...(options.harness!==undefined?{harness:options.harness}:{})});
   const scopedWorkspaces=snapshot.workspaces.filter(w=>w.id===scoped).map(w=>{
    if(w.projection==='detail'||w.projection==='agenda'){
     const admitted=this.admitted(w,snapshot,true),keys=new Map(admitted.map(a=>[a.path,a.recordKey]));
     for(const a of w.artifacts)a.recordKey=keys.get(a.path);
     this.bindLifecycleRecordKeys(w,keys);
     w.planning=buildPlanning(w.id,this.reader.catalogFor(snapshot),w.artifacts,w.notes,w.relationships,admitted,w.unresolved);
    }
    const sanitized:Workspace={
     ...w,
     repositories:[],
     latestCommit:null,
     remoteStatus:undefined,
    };
    return sanitized;
   });
   return {
    ...snapshot,
    request:query,
    workspaces:scopedWorkspaces,
    defects:[],
    invocations:unloadedInvocations(),
    remoteStatus:undefined,
   };
  }
  const snapshot=await this.reader.snapshot(undefined,query,options.harness!==undefined?{harness:options.harness}:{});
  for(const w of snapshot.workspaces)if(w.projection==='detail'||w.projection==='agenda'){
   const admitted=this.admitted(w,snapshot),keys=new Map(admitted.map(a=>[a.path,a.recordKey]));for(const a of w.artifacts)a.recordKey=keys.get(a.path);
   this.bindLifecycleRecordKeys(w,keys);
   if(w.projection==='detail'||w.projection==='agenda')w.planning=buildPlanning(w.id,this.reader.catalogFor(snapshot),w.artifacts,w.notes,w.relationships,admitted,w.unresolved);
  }
  snapshot.request=query;return snapshot;
 }
 private grant(id:string){if(!workspaceIdSchema.safeParse(id).success||this.allowed&&!this.allowed.has(id))throw new Error('WORKSPACE_UNAVAILABLE')}
 private async workspace(id:string,metadataOnly=false,useScopedCache=false,harness?:SkillHarnessContext){this.grant(id);const snapshot=metadataOnly?await this.reader.snapshot(id,'registry'):await this.snapshot(id,{...(useScopedCache?{useScopedCache:true}:{}),...(harness!==undefined?{harness}:{})});const workspace=snapshot.workspaces.find(w=>w.id===id);if(!workspace?.available)throw new Error('WORKSPACE_UNAVAILABLE');return {snapshot,workspace}}
 private envelope<T>(data:T,provenance:Record<string,unknown>,state:Observation<T>['state']='available',reason?:string):Observation<T>{return {state,provenance,...(reason?{reason}:{}),data}}
 private paginate<T>(items:T[],scope:string,page:BoundedPage={},max=100,defaultLimit=25):Page<T>{const limit=integer(page.limit,defaultLimit,1,max);let offset=0;if(page.cursor!==undefined){if(typeof page.cursor!=='string'||page.cursor.length>512)throw new Error('CURSOR_UNAVAILABLE');const bound=this.cursors.get(page.cursor);if(!bound||bound.scope!==scope)throw new Error('CURSOR_UNAVAILABLE');offset=bound.offset}let nextCursor:string|null=null;if(offset+limit<items.length){nextCursor=randomBytes(24).toString('hex');if(this.cursors.size>=1000)this.cursors.delete(this.cursors.keys().next().value!);this.cursors.set(nextCursor,{scope,offset:offset+limit})}return {items:items.slice(offset,offset+limit),nextCursor}}
 private rows(workspace:Workspace,snapshot:Snapshot):Row[]{
  const rows:Row[]=[],root=this.reader.workspaceRoot(workspace.id,snapshot);
  const add=(collection:RecordCollection,id:string,title:string,path:string,sourceScope:string,detail:unknown,contentRef?:string,family?:string,status?:string|null)=>{
   let identity:unknown[]=[workspace.id,root??null,family??collection,sourceScope,path];
   if(family==='task-plan'){
    // Scoped snapshots freshly admit canonical records and reject duplicate IDs.
    // Only task-plan keys follow identity across lifecycle paths; optional
    // source_spec associations do not supply a locator namespace.
    const definition=this.reader.catalogFor(snapshot)?.families.find(f=>f.name===family),artifact=detail as Artifact;
    if(!root||!definition||artifact.data[definition.identity.field]!==id)return;
    const namespace=definition.locator.variables.filter(name=>!['id','state'].includes(name)).sort().map(name=>[name,artifact.data[definition.relationships.bindings.find(binding=>binding.name===name)?.field??name]]);
    if(namespace.some(([,value])=>typeof value!=='string'||!value))return;
    identity=[workspace.id,root,family,sourceScope,id,namespace];
   }
   const recordKey=createHash('sha256').update(JSON.stringify(identity)).digest('hex');
   rows.push({summary:{recordKey,workspaceId:workspace.id,collection,id,title,path,sourceScope,...(contentRef?{contentRef}:{}),...(family?{family}:{}),...(status!==undefined?{status}:{})},detail});
  };
  for(const a of workspace.artifacts){add('artifacts',a.id,a.title,a.path,'workspace',a,a.contentRef,a.family,a.status);if(workspace.specifications.some(s=>s.path===a.path))add('specifications',a.id,a.title,a.path,'workspace',a,a.contentRef,a.family,a.status)}
  for(const n of workspace.notes)add('notes',n.id,n.title,n.path,'workspace',n,n.contentRef,undefined,n.status);
  for(const r of workspace.rules)add('rules',r.id,r.id,r.path,r.scope,r,r.contentRef,undefined,r.status);
  for(const s of workspace.skills?.skills??[]){rows.push({summary:{recordKey:skillRecordKey(s,s.scope==='workspace'?workspace.id:undefined),workspaceId:workspace.id,collection:'skills',id:s.id,title:s.name,path:s.path,sourceScope:s.scope,...(s.contentRef?{contentRef:s.contentRef}:{}),status:s.shadowed?'shadowed':null},detail:s});}
  for(const d of snapshot.defects)add('defects',d.id,d.id,d.path??[d.lifecycle,d.id].join('/'),'global',d,d.contentRef,undefined,d.status);
  return rows.sort((a,b)=>a.summary.recordKey.localeCompare(b.summary.recordKey));
 }
 private admitted(workspace:Workspace,snapshot:Snapshot,excludeSensitive=false):AdmittedReference[]{const paths=new Map<string,AdmittedReference>();for(const row of this.rows(workspace,snapshot)){if(excludeSensitive&&row.summary.collection==='defects')continue;if(row.summary.path&&row.summary.contentRef){const key=row.summary.collection==='skills'?'skill\0'+row.summary.recordKey:row.summary.path;const previous=paths.get(key);if(!previous||row.summary.collection!=='specifications')paths.set(key,{path:row.summary.path,contentRef:row.summary.contentRef,recordKey:row.summary.recordKey})}}for(const a of workspace.artifacts)for(const ref of a.references)if(ref.contentRef&&!paths.has(ref.label))paths.set(ref.label,{path:ref.label,contentRef:ref.contentRef});return [...paths.values()]}
 private links(content:Content,ref:string,workspace:Workspace,snapshot:Snapshot,excludeSensitive=false){
  const store=this.reader.storeFor(snapshot),source=store.location(ref);if(!source)return [];
  const admitted=this.admitted(workspace,snapshot,excludeSensitive);
  const targets=admitted.flatMap(a=>{const location=a.contentRef?store.location(a.contentRef):undefined;return location?.root===source.root?[{...a,path:location.path}]:[]});
  const links=contentLinks(content.text,source.path,workspace.id,targets);if(content.kind!=='note'){const a=workspace.artifacts.find(a=>a.contentRef===ref);if(a&&['agenda','sprint'].includes(a.family)){const p=workspace.planning;const record=[...(p?.agendas??[]),...(p?.sprints??[])].find(r=>r.artifact.path===a.path);return [...links,...[...(record?.links??[]),...(record?.members??[])].map(l=>({label:l.reference.type+':'+l.reference.id,workspaceId:workspace.id,contentRef:l.contentRef,recordKey:l.recordKey,reason:l.reason}))]}return links;}
  let metadata:Record<string,unknown>;try{metadata=frontmatter(content.text).data}catch{return [...links,{label:'Evidence',workspaceId:workspace.id,reason:'Invalid note metadata'}]}
  // Declared evidence paths are not registrations. Keep member labels for file
  // handles already admitted by ordinary artifact source/target declarations.
  const files=new Map<string,AdmittedReference>();
  for(const artifact of workspace.artifacts)for(const file of artifact.references)if(file.kind==='project-file'&&file.contentRef&&store.location(file.contentRef))files.set(file.label+'\0'+file.contentRef,{path:file.label,contentRef:file.contentRef});
  return [...links,...evidenceLinks(metadata,workspace.id,this.reader.catalogFor(snapshot),workspace.artifacts,workspace.notes,admitted,[...files.values()])];
 }
 private planningContent(ref:string,workspace:Workspace){const a=workspace.artifacts.find(a=>a.contentRef===ref&&['agenda','sprint'].includes(a.family));return a?{description:String(a.data.description??a.data.goal??''),metadata:a.data}: {}}
 private ensureContent(workspace:Workspace,snapshot:Snapshot,ref:string,excludeSensitive=false){if(!/^[a-f0-9]{32}$/.test(ref)||!this.admitted(workspace,snapshot,excludeSensitive).some(a=>a.contentRef===ref))throw new Error('CONTENT_UNAVAILABLE')}
 async listWorkspaces(page:BoundedPage={}){const snapshot=await this.snapshot();const items=snapshot.workspaces.map(w=>({workspaceId:w.id,slug:w.slug,state:w.available?'available':'unavailable',reason:w.reason,counts:w.counts}));return this.envelope(this.paginate(items,'workspaces:'+snapshot.revision,page),{source:'registered-device-bindings',capturedAt:snapshot.capturedAt},items.length?'available':'empty')}
 async getSprintPolicy(workspaceId:string,signal?:AbortSignal):Promise<Observation<SprintPolicy>> {
  const {snapshot}=await this.workspace(workspaceId,true),root=this.reader.workspaceRoot(workspaceId,snapshot),toolkit=this.reader.toolkitFor(snapshot);if(!root||!toolkit)throw new Error('SPRINT_READ_UNAVAILABLE');
  const policy=await readSprintCore({workspaceRoot:root,toolkit,configRoot:this.reader.configRoot},'policy',{},signal) as SprintPolicy;
  // Paths in core policy diagnostics describe private settings locations; the
  // UI needs the scoped outcome and bounded diagnostic, not those locators.
  const strip=(scope:SprintPolicy['global'])=>({present:scope.present,enabled:scope.enabled,valid:scope.valid,diagnostics:scope.diagnostics.map(d=>({code:d.code,message:d.code}))});
  return this.envelope({...policy,global:strip(policy.global),workspace:strip(policy.workspace),diagnostics:policy.diagnostics.map(d=>({code:d.code,message:d.code}))},{workspaceId,source:'core-sprint-policy'},policy.valid?'available':'unavailable',policy.valid?undefined:'Core sprint settings unavailable');
 }
 async getSprintHistory(workspaceId:string,query:SprintHistoryQuery={},signal?:AbortSignal):Promise<Observation<SprintHistoryPage>> {
  if(!query||typeof query!=='object'||Array.isArray(query)||Object.keys(query).some(k=>!['recordKey','stageId','activityKey','sprintId','limit','cursor'].includes(k)))throw new Error('TARGET_UNAVAILABLE');
  const limit=integer(query.limit,100,1,500);
  if(query.cursor!==undefined&&(typeof query.cursor!=='string'||query.cursor.length>512||!query.cursor))throw new Error('CURSOR_UNAVAILABLE');
  if(query.sprintId!==undefined&&(typeof query.sprintId!=='string'||!/^sprint-[a-z0-9][a-z0-9._-]*$/.test(query.sprintId)))throw new Error('TARGET_UNAVAILABLE');
  if(query.activityKey!==undefined&&(typeof query.activityKey!=='string'||!query.activityKey.trim()||query.activityKey.length>256||query.recordKey!==undefined||query.stageId!==undefined))throw new Error('TARGET_UNAVAILABLE');
  if(query.stageId!==undefined&&(!query.recordKey||typeof query.stageId!=='string'||!/^stage-[a-z0-9][a-z0-9-]*$/.test(query.stageId)))throw new Error('TARGET_UNAVAILABLE');
  const {snapshot,workspace}=await this.workspace(workspaceId),catalog=this.reader.catalogFor(snapshot);let target:SprintHistoryTarget|undefined;
  if(query.recordKey!==undefined){
   if(typeof query.recordKey!=='string'||!/^[a-f0-9]{64}$/.test(query.recordKey))throw new Error('RECORD_UNAVAILABLE');
   const row=this.rows(workspace,snapshot).find(r=>r.summary.recordKey===query.recordKey&&r.summary.collection==='artifacts');const artifact=row?.detail as Artifact|undefined;
   if(!artifact||!['agenda','sprint','specification','outline-specification','root-plan','phase','task'].includes(artifact.family))throw new Error('TARGET_UNAVAILABLE');
   const family=catalog?.families.find(f=>f.name===artifact.family);if(!family)throw new Error('TARGET_UNAVAILABLE');
   const bindings=Object.fromEntries(family.locator.variables.filter(v=>!['id','state'].includes(v)).map(name=>[name,artifact.data[family.relationships.bindings.find(b=>b.name===name)?.field??name] as string]));
   const reference={type:artifact.family,id:artifact.id,...(Object.keys(bindings).length?{bindings}:{})};
   if(query.stageId){if(artifact.family!=='outline-specification'||!Array.isArray(artifact.data.stages)||artifact.data.stages.filter(s=>s.id===query.stageId).length!==1)throw new Error('TARGET_UNAVAILABLE');target={type:'stage',outline:reference,stage_id:query.stageId}}
   else target={type:'artifact',reference};
  }else if(query.activityKey!==undefined)target={type:'activity',key:query.activityKey};
  const root=this.reader.workspaceRoot(workspaceId,snapshot),toolkit=this.reader.toolkitFor(snapshot);if(!root||!toolkit)throw new Error('SPRINT_READ_UNAVAILABLE');
  const data=await readSprintCore({workspaceRoot:root,toolkit,configRoot:this.reader.configRoot},'history',{target,sprintId:query.sprintId,limit,cursor:query.cursor},signal) as SprintHistoryPage;
  const admitted=this.admitted(workspace,snapshot);
  data.entries=data.entries.map(entry=>{if(entry.workspace_id!==workspaceId)throw new Error('SPRINT_READ_UNAVAILABLE');const refs=[...(entry.references??[]),...(entry.target.type==='artifact'?[entry.target.reference]:entry.target.type==='stage'?[entry.target.outline]:[]),...(entry.sprint_id?[{type:'sprint',id:entry.sprint_id}]:[])];return {...entry,links:refs.map(ref=>planningLink(ref,workspaceId,catalog,workspace.artifacts,workspace.notes,workspace.relationships,admitted,workspace.unresolved))}});
  const strip=(scope:SprintPolicy['global'])=>({present:scope.present,enabled:scope.enabled,valid:scope.valid,diagnostics:scope.diagnostics.map(d=>({code:d.code,message:d.code}))});
  data.effective_policy={...data.effective_policy,global:strip(data.effective_policy.global),workspace:strip(data.effective_policy.workspace),diagnostics:data.effective_policy.diagnostics.map(d=>({code:d.code,message:d.code}))};
  // Core reference observations contain physical paths; retain their bounded
  // resolution facts while admitted links carry the only navigable handles.
  data.reference_observations=(data.reference_observations??[]).map(value=>{const row=value as {entry_id?:string;references?:{type?:string;id?:string;status?:string;code?:string}[]};return {entry_id:row.entry_id,references:(row.references??[]).map(r=>({type:r.type,id:r.id,status:r.status,code:r.code}))}});
  return this.envelope(data,{workspaceId,source:'core-sprint-history',ordering:'recorded-sequence-ascending'},data.entries.length?'available':'empty');
 }
 async listRecords(workspaceId:string,collection:RecordCollection,page:BoundedPage&{family?:string}={},options:{harness?:SkillHarnessContext}={}){const {snapshot,workspace}=await this.workspace(workspaceId,false,false,options.harness);if(!['specifications','artifacts','notes','rules','skills','defects'].includes(collection))throw new Error('COLLECTION_UNAVAILABLE');if(page.family!==undefined&&(collection!=='artifacts'||!snapshot.contracts.families.some(f=>f.family===page.family)))throw new Error('FAMILY_UNAVAILABLE');const items=this.rows(workspace,snapshot).filter(r=>r.summary.collection===collection&&(page.family===undefined||r.summary.family===page.family)).map(r=>r.summary);const unavailable=collection==='rules'&&workspace.counts.rules===null||collection==='skills'&&workspace.counts.skills===null||collection==='notes'&&workspace.counts.notes===null||collection==='defects'&&snapshot.diagnostics.some(d=>d.code==='DEFECT_INDEX_UNAVAILABLE');return this.envelope(this.paginate(items,JSON.stringify([workspaceId,collection,page.family,snapshot.revision]),page),{workspaceId,collection,source:collection==='defects'?'global':collection==='skills'?'host-skill-adapter':'canonical-derived-observation'},unavailable?'unavailable':items.length?'available':'empty',unavailable?'Projection unavailable':undefined)}
 async getRecord(workspaceId:string,recordKey:string,options:{useScopedCache?:boolean;harness?:SkillHarnessContext}={}){const {snapshot,workspace}=await this.workspace(workspaceId,false,options.useScopedCache===true,options.harness);if(!/^[a-f0-9]{64}$/.test(recordKey))throw new Error('RECORD_UNAVAILABLE');const rows=this.rows(workspace,snapshot),row=rows.find(r=>r.summary.recordKey===recordKey);if(!row)throw new Error('RECORD_UNAVAILABLE');const keys=new Map(rows.filter(r=>r.summary.collection==='artifacts').map(r=>[r.summary.path,r.summary.recordKey]));const path=row.summary.path;const relationships=workspace.relationships.filter(r=>r.source===path||r.target===path).map(r=>({...r,sourceKey:keys.get(r.source),targetKey:keys.get(r.target)}));const unresolved=workspace.unresolved.filter(r=>r.source===path);const task=workspace.timelines.flatMap(p=>p.phases.flatMap(ph=>ph.tasks)).find(t=>t.path===path);return this.envelope({record:row.summary,detail:row.detail,...(['agenda','sprint'].includes(row.summary.family??'')?{planning:[...(workspace.planning?.agendas??[]),...(workspace.planning?.sprints??[])].find(r=>r.artifact.path===path)}:{}),relationships:this.paginate(relationships,recordKey+':relations:'+snapshot.revision),unresolved:this.paginate(unresolved,recordKey+':unresolved:'+snapshot.revision),...(task?{categories:task.categories.map(category=>({kind:category.kind,items:this.paginate(category.items,recordKey+':category:'+category.kind+':'+snapshot.revision)})),elapsedEstimate:task.elapsedEstimate,timing:task.timing}:{})},{workspaceId,sourceScope:row.summary.sourceScope,collection:row.summary.collection})}
 async getInvocations(workspaceId:string,section:'frequency'|'latency'|'failures',page:BoundedPage={},range?:InvocationRange){const applied=range===undefined?null:invocationRange(range.from,range.to);const {snapshot,workspace}=await this.workspace(workspaceId,true);if(!['frequency','latency','failures'].includes(section))throw new Error('SECTION_UNAVAILABLE');const root=this.reader.workspaceRoot(workspaceId,snapshot);const data=root?await readInvocations(this.reader.configRoot,root,applied??undefined):{...emptyInvocations('Device binding unavailable','Selected-workspace retained rows only'),range:applied};const items=data[section];return this.envelope(this.paginate(items as unknown[],JSON.stringify([workspace.id,'invocations',section,applied,snapshot.revision,data]),page),{workspaceId,scope:'selected-workspace-retained-rows',retainedCount:data.frequency.reduce((sum,row)=>sum+row.count,0),window:data.window,range:applied,overall:data.overall,aggregation:data.aggregation},data.state==='unavailable'?'unavailable':items.length?'available':'empty',data.reason)}
 /** Global rows for the browser dashboard's range-scoped latency; restricted readers get the same unloaded value as the snapshot. */
 async browserInvocations(range:InvocationRange,signal?:AbortSignal):Promise<Invocations>{const applied=invocationRange(range.from,range.to);return this.reader.globalInvocations?readInvocations(this.reader.configRoot,undefined,applied,signal):{...unloadedInvocations(),range:applied}}
 async browserContent(contentRef:string,workspaceId?:string,options:{excludeSensitive?:boolean;useScopedCache?:boolean;harness?:SkillHarnessContext}={}):Promise<Content>{const excludeSensitive=options.excludeSensitive===true;if(!/^[a-f0-9]{32}$/.test(contentRef)){if(workspaceId===undefined&&excludeSensitive)throw new Error('AUTH_REQUIRED');throw new Error('CONTENT_UNAVAILABLE');}let snapshot:Snapshot,workspace:Workspace|undefined;if(workspaceId!==undefined){const selected=await this.workspace(workspaceId,false,options.useScopedCache===true,options.harness);snapshot=selected.snapshot;workspace=selected.workspace}else{if(excludeSensitive)throw new Error('AUTH_REQUIRED');snapshot=await this.snapshot(undefined,options.harness!==undefined?{harness:options.harness}:{});workspace=snapshot.workspaces.find(w=>w.available&&this.admitted(w,snapshot).some(a=>a.contentRef===contentRef));if(!workspace){const globalSkill=snapshot.skills?.skills.find(s=>s.scope==='global'&&s.contentRef===contentRef);if(globalSkill){const content=await this.reader.storeFor(snapshot).get(contentRef);return {...content,links:[]};}}}if(!workspace)throw new Error('CONTENT_UNAVAILABLE');this.grant(workspace.id);this.ensureContent(workspace,snapshot,contentRef,excludeSensitive);const content=await this.reader.storeFor(snapshot).get(contentRef);return {...content,...this.planningContent(contentRef,workspace),links:this.links(content,contentRef,workspace,snapshot,excludeSensitive)}}
 async getContent(workspaceId:string,contentRef:string,page:TextPage={},options:{harness?:SkillHarnessContext}={}){const {snapshot,workspace}=await this.workspace(workspaceId,false,false,options.harness);this.ensureContent(workspace,snapshot,contentRef);const content=await this.reader.storeFor(snapshot).get(contentRef);const offset=integer(page.offset,0,0,Number.MAX_SAFE_INTEGER),maxChars=integer(page.maxChars,16384,1,65536);return this.envelope({...content,...this.planningContent(contentRef,workspace),text:content.text.slice(offset,offset+maxChars),totalChars:content.text.length,nextOffset:offset+maxChars<content.text.length?offset+maxChars:null,links:this.links(content,contentRef,workspace,snapshot)},{workspaceId,source:'admitted-content'})}
 async browserGit(contentRef:string,query:GitQuery,workspaceId?:string){const snapshot=workspaceId?(await this.workspace(workspaceId)).snapshot:await this.snapshot();const workspace=snapshot.workspaces.find(w=>this.admitted(w,snapshot).some(a=>a.contentRef===contentRef));if(!workspace)throw new Error('HISTORY_UNAVAILABLE');this.ensureContent(workspace,snapshot,contentRef);const file=this.reader.storeFor(snapshot).project(contentRef);return query.operation==='history'?readHistory(file):query.operation==='revision'?readRevision(file,query.commit??''):readDiff(file,query.from??'',query.to??'')}
 async getGit(workspaceId:string,contentRef:string,query:GitQuery){const {snapshot,workspace}=await this.workspace(workspaceId);this.ensureContent(workspace,snapshot,contentRef);const file=this.reader.storeFor(snapshot).project(contentRef),provenance={workspaceId,source:'exact-member-file',repositoryId:file.repositoryId};if(query.operation==='history'){if(query.commit!==undefined||query.from!==undefined||query.to!==undefined||query.offset!==undefined||query.maxChars!==undefined)throw new Error('INVALID_GIT_QUERY');const history=await readHistory(file);return this.envelope({...history,commits:this.paginate(history.commits,JSON.stringify([workspaceId,contentRef,history]),query,50,20)},provenance,history.state,history.reason)}if(!['revision','diff'].includes(query.operation)||query.cursor!==undefined||query.limit!==undefined)throw new Error('INVALID_GIT_QUERY');const sha=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);if(query.operation==='revision'?(!sha(query.commit)||query.from!==undefined||query.to!==undefined):(!sha(query.from)||!sha(query.to)||query.commit!==undefined))throw new Error('INVALID_GIT_QUERY');const offset=integer(query.offset,0,0,Number.MAX_SAFE_INTEGER),maxChars=integer(query.maxChars,16384,1,65536);if(query.operation==='revision'){const r=await readRevision(file,query.commit!);const text=r.text??'';return this.envelope({...r,text:r.text===null?null:text.slice(offset,offset+maxChars),totalChars:text.length,nextOffset:offset+maxChars<text.length?offset+maxChars:null},provenance,r.state,r.reason)}const d=await readDiff(file,query.from!,query.to!),length=Math.max(d.original?.length??0,d.modified?.length??0);return this.envelope({...d,original:d.original?.slice(offset,offset+maxChars)??null,modified:d.modified?.slice(offset,offset+maxChars)??null,totalChars:length,nextOffset:offset+maxChars<length?offset+maxChars:null},provenance,d.state,d.reason)}
 private localOrigin(origin:string):string {let url:URL;try{url=new URL(origin)}catch{throw new Error('ORIGIN_UNAVAILABLE')}if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new Error('ORIGIN_UNAVAILABLE');return url.origin}
 private recordSelection(workspace:Workspace,snapshot:Snapshot,recordKey:string,selection:Selection):Row {
  const rows=this.rows(workspace,snapshot),row=rows.find(r=>r.summary.recordKey===recordKey);if(!row)throw new Error('RECORD_UNAVAILABLE');
  const artifacts=rows.filter(r=>r.summary.collection==='artifacts'),keys=new Map(artifacts.map(r=>[r.summary.path,r.summary.recordKey]));
  const taskPath=row.summary.family==='task'?row.summary.path:workspace.relationships.find(r=>r.source===row.summary.path&&r.field==='task_id')?.target;if(taskPath)selection.taskKey=keys.get(taskPath);
  let path=row.summary.path;for(let i=0;i<4&&path;i++){const parent=artifacts.find(r=>r.summary.path===path);if(parent?.summary.family==='specification'){selection.specificationKey=parent.summary.recordKey;break}path=workspace.relationships.find(r=>r.source===path&&['source_spec_id','plan_id','phase_id','task_id'].includes(r.field))?.target}
  return row;
 }
 async deepLink(workspaceId:string,target:{recordKey?:string;contentRef?:string},origin='http://127.0.0.1:4311'){
  if(!!target.recordKey===!!target.contentRef)throw new Error('TARGET_UNAVAILABLE');const {snapshot,workspace}=await this.workspace(workspaceId),localOrigin=this.localOrigin(origin),selection:Selection={workspaceId,...target};
  if(target.recordKey)this.recordSelection(workspace,snapshot,target.recordKey,selection);else this.ensureContent(workspace,snapshot,target.contentRef!);
  return this.envelope({url:localOrigin+'/'+encodeSelection(selection),selection},{workspaceId,source:'authenticated-local-gui'});
 }
 /** Admission only: presentation delivery is owned by the server/page adapter. */
 async presentDestination(workspaceId:string,view:WorkspaceView,target:PresentationTarget={},origin='http://127.0.0.1:4311',signal?:AbortSignal):Promise<Observation<PresentDestination>> {
  if(!workspaceIdSchema.safeParse(workspaceId).success)throw new Error('WORKSPACE_UNAVAILABLE');
  if(!workspaceViewSchema.safeParse(view).success)throw new Error('VIEW_UNAVAILABLE');
  const parsedTarget=presentationTargetSchema.safeParse(target);if(!parsedTarget.success)throw new Error('TARGET_UNAVAILABLE');
  if(!validFlowTarget({...parsedTarget.data,workspaceView:view}))throw Error('TARGET_UNAVAILABLE');
  const localOrigin=this.localOrigin(origin);if(new URL(localOrigin).hostname==='[::1]')throw new Error('ORIGIN_UNAVAILABLE');
  const cleanTarget=Object.fromEntries(Object.entries(parsedTarget.data).filter(([,v])=>v!==undefined)) as PresentationTarget;
  const selection:PresentationSelection={workspaceId,workspaceView:view,...cleanTarget};
  if(view==='remote'){
   if(selection.recordKey||selection.contentRef||selection.repositoryId||selection.itemKey||selection.commit||selection.path||selection.modelId||selection.nodeId||selection.flowView)throw new Error('TARGET_UNAVAILABLE');
   await this.workspace(workspaceId,true);signal?.throwIfAborted();
   return this.envelope({url:localOrigin+'/'+encodeSelectionQuery(selection),selection},{workspaceId,source:'authenticated-local-gui'});
  }
  if(view==='flows'){
   if(selection.recordKey||selection.contentRef)throw Error('TARGET_UNAVAILABLE');
   if(selection.modelId){const result=await this.getFlow({workspaceId,sourceKind:'semantic-model',sourceId:selection.modelId,view:'model',operation:selection.nodeId?'detail':'roots',...(selection.nodeId?{nodeId:selection.nodeId}:{})},signal);if(result.state==='unavailable')throw Error('TARGET_UNAVAILABLE');}
   else await this.workspace(workspaceId,true);
   return this.envelope({url:localOrigin+'/'+encodeSelectionQuery(selection),selection},{workspaceId,source:'authenticated-local-gui'});
  }
  if(view==='repository'){
   if(selection.recordKey||selection.contentRef)throw new Error('TARGET_UNAVAILABLE');
   const {snapshot}=await this.workspace(workspaceId,true),context=this.reader.repositoryContext(workspaceId,snapshot);if(!context)throw new Error('WORKSPACE_UNAVAILABLE');
   if(selection.repositoryId){
    const member=context.members.find(member=>member.id===selection.repositoryId);if(!member)throw new Error('REPOSITORY_UNAVAILABLE');
    await admitRepositoryHistorySelection(context,member,selection.itemKey,{signal});
    if(selection.commit){
     const query:RepositoryQuery=selection.path?(selection.path.endsWith('/')?{workspaceId,repositoryId:selection.repositoryId,operation:'tree',commit:selection.commit,directory:selection.path.slice(0,-1),limit:1}:{workspaceId,repositoryId:selection.repositoryId,operation:'blob',commit:selection.commit,path:selection.path,maxChars:1}):{workspaceId,repositoryId:selection.repositoryId,operation:'commit',commit:selection.commit,limit:1};
     const admitted=await this.repositories.read(query,context,signal);if(admitted.state==='unavailable')throw new Error('TARGET_UNAVAILABLE');
    }
   }
   signal?.throwIfAborted();return this.envelope({url:localOrigin+'/'+encodeSelectionQuery(selection),selection},{workspaceId,source:'authenticated-local-gui'});
  }
  if(selection.repositoryId||selection.itemKey||selection.commit||selection.path)throw new Error('TARGET_UNAVAILABLE');
  if(!selection.recordKey&&!selection.contentRef){
   await this.workspace(workspaceId,true);signal?.throwIfAborted();
   return this.envelope({url:localOrigin+'/'+encodeSelectionQuery(selection),selection},{workspaceId,source:'authenticated-local-gui'});
  }
  const {snapshot,workspace}=await this.workspace(workspaceId);
  if(selection.recordKey){
   const row=this.recordSelection(workspace,snapshot,selection.recordKey,selection);
   const views:Record<RecordCollection,WorkspaceView>={artifacts:'specifications',specifications:'specifications',notes:'knowledge',rules:'rules',skills:'skills',defects:'overview'};
   if((['agenda','sprint'].includes(row.summary.family??'')?'agenda':views[row.summary.collection])!==view)throw new Error('VIEW_UNAVAILABLE');
   if(selection.flowView){if(row.summary.family!=='specification')throw Error('TARGET_UNAVAILABLE');const result=await this.getFlow({workspaceId,sourceKind:'specification',sourceId:row.summary.id,view:selection.flowView,operation:selection.nodeId?'detail':'roots',...(selection.nodeId?{nodeId:selection.nodeId}:{})},signal);if(result.state==='unavailable')throw Error('TARGET_UNAVAILABLE');}
  }else if(selection.contentRef)this.ensureContent(workspace,snapshot,selection.contentRef);
  return this.envelope({url:localOrigin+'/'+encodeSelectionQuery(selection),selection},{workspaceId,source:'authenticated-local-gui'});
 }
}
