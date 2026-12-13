import type {FlowQuery,FlowData} from '../shared/semantic-flows.ts';
import type {Observation,RemoteInvalidationEvent,WorkspaceInvalidationEvent} from '../shared/contracts.ts';
import type { Artifact, Content, Snapshot, PlanningLink, Workspace } from '../shared/contracts.ts';
import { encodeSelection, selectionSchema, type Selection as OpaqueSelection } from '../shared/navigation.ts';
import type { RecordObservation } from './api.ts';
import type { ViewerTarget } from './components/ReadOnlyViewer.tsx';
import { exactArtifact, initialSelection, type Selection } from './state.ts';
import { BrowserToolDispatcher, LIVE_PAGE_EXPIRY_META } from '../libraries/browser-tool-dispatcher.ts';
import { SocketMcpTransport } from '../libraries/socket-transport.ts';
import { io } from 'socket.io-client';
import { presentationDeliverySchema, presentationSelectionSchema, type PresentationClient, type PresentationDelivery, type PresentationSelection } from '../shared/presentation.ts';
import {CHANNEL_BOOT_PROOF_META,CHANNEL_ROUTE_PREFIX,channelBootProofSchema,channelIdSchema,interactionId,parseChannelPath,type InteractionState} from '../shared/interaction.ts';
import type {RecordSummary} from '../server/facade.ts';

/** The admitted record chooses its view; authored reference labels do not. */
export function planningRecordFragment(link:PlanningLink):string {if(!link.recordKey)throw new Error('TARGET_UNAVAILABLE');return encodeSelection({workspaceId:link.workspaceId,recordKey:link.recordKey})}

/** Null or absent source_spec_id is unbound, while retaining any direct outline
 * stage association. Exact source links retain their optional outline context;
 * the retained plan outcome does not settle that outline. */
export function taskPlanContext(w:Workspace,plan:Artifact):{root:Artifact|null;source:Artifact|null;breadcrumbs:string[];sourceUnavailable?:boolean} {
 const links=w.relationships.filter(relation=>relation.source===plan.path&&relation.field==='source_spec_id');
 const directGroups=w.relationships.filter(relation=>relation.target===plan.path&&relation.field==='stages.task_plan_id');
 const directOutline=directGroups.length===1?exactArtifact(w.specifications,directGroups[0].source,'outline-specification'):undefined;
 if(plan.data.source_spec_id==null){if(links.length)throw new Error('TARGET_UNAVAILABLE');return {root:directOutline??null,source:null,breadcrumbs:[...(directOutline?[directOutline.path]:[]),plan.path]};}
 if(typeof plan.data.source_spec_id!=='string')throw new Error('TARGET_UNAVAILABLE');
 if(links.length!==1)return {root:directOutline??null,source:null,breadcrumbs:[...(directOutline?[directOutline.path]:[]),plan.path],sourceUnavailable:true};
 const source=exactArtifact(w.specifications,links[0].target,'specification');
 if(!source||source.id!==plan.data.source_spec_id)return {root:directOutline??null,source:null,breadcrumbs:[...(directOutline?[directOutline.path]:[]),plan.path],sourceUnavailable:true};
 const groups=w.relationships.filter(relation=>relation.target===source.path&&relation.field==='stages.specification_id');
 const outline=groups.length===1?exactArtifact(w.specifications,groups[0].source,'outline-specification'):groups.length===0?directOutline:undefined;
 const root=outline??source;
 return {root,source,breadcrumbs:[...(outline?[outline.path]:[]),source.path,plan.path]};
}

export interface ResolvedPresentation { selection:Selection; viewer:ViewerTarget|null }
export interface PresentationReaders {
 flow?:(query:FlowQuery,signal:AbortSignal)=>Promise<Observation<FlowData>>;
 record:(workspaceId:string,key:string,signal:AbortSignal)=>Promise<RecordObservation>;
 content:(ref:string,signal:AbortSignal,workspaceId?:string)=>Promise<Content>;
}
/** Read server-injected route-boot custody proof from <meta name="wb-channel-proof"> on /p/:channelId documents. */
export function readChannelBootProof(doc:Pick<Document,'querySelector'>|null=typeof document!=='undefined'?document:null):string|undefined {
 const meta=doc?.querySelector?.(`meta[name="${CHANNEL_BOOT_PROOF_META}"]`);
 const content=meta?.getAttribute?.('content')?.trim();
 if(!content)return undefined;
 return channelBootProofSchema.safeParse(content).success?content:undefined;
}

/** Leave a /p/:channelId route cleanly back to / without leaving the user trapped on a revoked channel URL. */
export function leaveRevokedChannelRoute(
 loc:Pick<Location,'pathname'>|null=typeof window!=='undefined'?window.location:null,
 hist:Pick<History,'replaceState'>|null=typeof window!=='undefined'?window.history:null,
):boolean {
 if(!loc||!hist||!parseChannelPath(loc.pathname))return false;
 hist.replaceState(null,'','/');
 return true;
}

function snapshotRecordByKey(w:Workspace,key:string):RecordSummary|undefined {
 const matches=w.artifacts.filter(artifact=>artifact.recordKey===key);
 if(matches.length!==1)return undefined;
 const artifact=matches[0]!;
 return {
  recordKey:key,
  workspaceId:w.id,
  collection:'artifacts',
  id:artifact.id,
  title:artifact.title,
  family:artifact.family,
  path:artifact.path,
  sourceScope:'workspace',
  ...(artifact.contentRef?{contentRef:artifact.contentRef}:{}),
  ...(artifact.status!==undefined?{status:artifact.status}:{}),
 };
}

/** One exact target resolver for both old links and live presentation. Admission
 * completes before its caller changes navigation or opens the existing viewer. */
export async function resolvePresentation(input:OpaqueSelection,snapshot:Snapshot,readers:PresentationReaders,signal:AbortSignal):Promise<ResolvedPresentation> {
 const opaque=selectionSchema.parse(input);
 const w=snapshot.workspaces.find(workspace=>workspace.id===opaque.workspaceId);
 if(!w?.available)throw new Error('WORKSPACE_UNAVAILABLE');
 if(opaque.workspaceView==='remote'){if(opaque.recordKey||opaque.contentRef||opaque.specificationKey||opaque.taskKey||opaque.repositoryId||opaque.itemKey||opaque.commit||opaque.path||opaque.modelId||opaque.nodeId||opaque.flowView)throw new Error('TARGET_UNAVAILABLE');return {selection:{...initialSelection,view:'workspace',workspaceId:w.id,operation:'remote',section:opaque.section??''},viewer:null};}
 if(opaque.workspaceView==='flows'){if(opaque.modelId){if(!readers.flow)throw Error('TARGET_UNAVAILABLE');const flow=await readers.flow({workspaceId:w.id,sourceKind:'semantic-model',sourceId:opaque.modelId,view:'model',operation:opaque.nodeId?'detail':'roots',...(opaque.nodeId?{nodeId:opaque.nodeId}:{})},signal);if(flow.state==='unavailable')throw Error('TARGET_UNAVAILABLE');}return {selection:{...initialSelection,view:'workspace',workspaceId:w.id,operation:'flows',section:opaque.section??'',modelId:opaque.modelId??'',nodeId:opaque.nodeId??''},viewer:null};}
 if(opaque.workspaceView==='repository')return {selection:{...initialSelection,view:'workspace',workspaceId:w.id,operation:'repository',section:opaque.section??'',repositoryId:opaque.repositoryId??'',itemKey:opaque.itemKey??'',commit:opaque.commit??'',path:opaque.path??''},viewer:null};
 const keys=[...new Set([opaque.recordKey,opaque.specificationKey,opaque.taskKey].filter((key):key is string=>!!key))];
 // Reuse already-admitted artifact recordKeys present in the fresh snapshot before falling back to sequential /api/record reads.
 const records:RecordSummary[]=[];
 for(const key of keys){
  signal.throwIfAborted();
  const fromSnapshot=snapshotRecordByKey(w,key);
  if(fromSnapshot){
   records.push(fromSnapshot);
   continue;
  }
  const result=await readers.record(w.id,key,signal);
  if(result.state!=='available'||result.data.record.workspaceId!==w.id||result.data.record.recordKey!==key)throw new Error('TARGET_UNAVAILABLE');
  records.push(result.data.record);
 }
 signal.throwIfAborted();
 const lookup=(key:string|undefined)=>key?records.find(record=>record.recordKey===key):undefined;
 const record=lookup(opaque.recordKey),spec=lookup(opaque.specificationKey),task=lookup(opaque.taskKey);
 const planningRecord=record&&['agenda','sprint'].includes(record.family??'');
 const recordView=planningRecord?'agenda':record?({artifacts:'specifications',specifications:'specifications',notes:'knowledge',rules:'rules',credentials:'credentials',defects:'overview'} as const)[record.collection]:undefined;
 if(opaque.workspaceView&&((recordView&&recordView!==opaque.workspaceView)||((spec||task)&&opaque.workspaceView!=='specifications')))throw new Error('VIEW_INCOMPATIBLE');
 if(spec&&!['artifacts','specifications'].includes(spec.collection)||task&&task.family!=='task')throw new Error('TARGET_UNAVAILABLE');
 let next:Selection={...initialSelection,view:'workspace',workspaceId:w.id,operation:opaque.workspaceView??'overview',section:opaque.section??'',recordKey:opaque.recordKey??'',specificationKey:opaque.specificationKey??'',taskKey:opaque.taskKey??'',itemRef:opaque.contentRef??'',nodeId:opaque.nodeId??'',flowView:opaque.flowView??'business'};
 if(planningRecord){
  if(!record?.path||!exactArtifact(w.artifacts,record.path,record.family??''))throw new Error('TARGET_UNAVAILABLE');
  next={...next,operation:'agenda',agendaTab:record.family==='sprint'?'sprints':'entries',artifactPath:record.path,artifactFamily:record.family??''};
 }else if(record?.collection==='artifacts'&&record.family==='task-plan'){
  const plan=exactArtifact(w.artifacts,record.path??'',record.family);
  if(!plan||plan.id!==record.id||task)throw new Error('TARGET_UNAVAILABLE');
  const context=taskPlanContext(w,plan);
  if(spec&&![context.root,context.source].some(owner=>owner&&owner.path===spec.path&&owner.family===spec.family))throw new Error('TARGET_UNAVAILABLE');
  next={...next,operation:'specifications',specificationId:context.root?.id??'',specificationPath:context.root?.path??'',specificationFamily:context.root?.family??'',artifactPath:plan.path,artifactFamily:plan.family,breadcrumbs:context.breadcrumbs};
 }else if(record?.collection==='artifacts'||record?.collection==='specifications'||spec||task){
  let path=spec?.path??record?.path??task?.path;
  let root=spec?exactArtifact(w.specifications,spec.path??'',spec.family??''):undefined;
  const seen=new Set<string>();
  while(path&&!root&&!seen.has(path)){
   seen.add(path);root=exactArtifact(w.specifications,path,'');
   path=w.relationships.find(relation=>relation.source===path&&['source_spec_id','plan_id','phase_id','task_id'].includes(relation.field))?.target;
  }
  if(!root)throw new Error('TARGET_UNAVAILABLE');
  if(record?.path&&!exactArtifact(w.artifacts,record.path,record.family??''))throw new Error('TARGET_UNAVAILABLE');
  next={...next,operation:'specifications',specificationId:root.id,specificationPath:root.path,specificationFamily:root.family,artifactPath:record?.path===root.path?'':record?.path??'',artifactFamily:record?.family??'',breadcrumbs:[root.path,...(record?.path&&record.path!==root.path?[record.path]:[])]};
  const taskPath=task?.path??(record?.family==='task'?record.path:undefined);
  const matches=taskPath?w.timelines.flatMap(plan=>plan.phases.flatMap(phase=>phase.tasks.filter(selected=>selected.path===taskPath).map(selected=>({plan,phase,selected})))):[];
  if(taskPath&&matches.length!==1)throw new Error('TARGET_UNAVAILABLE');
  if(matches.length){const {plan,phase,selected}=matches[0];next={...next,taskId:selected.id,taskPath:selected.path,phasePath:phase.path,planPath:plan.path};}
 }else if(record?.collection==='notes'){
  // The scene owns note display and currently selects by ID. Refuse an ambiguous
  // ID rather than letting its first matching label/path open a sibling note.
  const notes=w.notes.filter(note=>note.id===record.id);
  if(notes.length!==1||notes[0].path!==record.path||notes[0].contentRef!==record.contentRef)throw new Error('TARGET_UNAVAILABLE');
  next={...next,operation:'knowledge',noteId:record.id};
 }
 else if(record?.collection==='rules')next={...next,operation:'rules'};
 else if(record?.collection==='credentials')next={...next,operation:'credentials'};
 if(opaque.flowView){if(!record||record.family!=='specification'||!readers.flow)throw Error('TARGET_UNAVAILABLE');const flow=await readers.flow({workspaceId:w.id,sourceKind:'specification',sourceId:record.id,view:opaque.flowView,operation:opaque.nodeId?'detail':'roots',...(opaque.nodeId?{nodeId:opaque.nodeId}:{})},signal);if(flow.state==='unavailable')throw Error('TARGET_UNAVAILABLE');}
 const ref=opaque.contentRef??(record&&['notes','rules','defects'].includes(record.collection)?record.contentRef:undefined);
 let viewer:ViewerTarget|null=null;
 if(ref){
  const content=await readers.content(ref,signal,w.id);signal.throwIfAborted();
  // Still admit the content before applying the selection. Exact note records
  // use the existing scene viewer; explicit different content retains its viewer.
  if(record?.collection!=='notes'||ref!==record.contentRef)viewer={ref,label:record?.title??content.title,type:record?.collection??content.kind,scope:record?.sourceScope??'workspace',workspaceId:w.id};
 }
 return {selection:next,viewer};
}

export interface NavigationRequest {signal:AbortSignal; check:()=>void}
/** Latest navigation owns admission and commit. A transport that completes after
 * cancellation cannot reach commit; cancellation also releases a stalled caller. */
export class LatestNavigation {
 private generation=0;
 private active:AbortController|null=null;
 cancel(reason='NAVIGATION_SUPERSEDED'):void {this.generation++;this.active?.abort(new Error(reason));this.active=null;}
 async run<T>(load:(request:NavigationRequest)=>Promise<T>,commit:(value:T,request:NavigationRequest)=>void|Promise<void>,options:{signal?:AbortSignal;expiresAt?:number}={}):Promise<T> {
  this.cancel();const generation=this.generation;const controller=new AbortController();this.active=controller;
  const check=()=>{controller.signal.throwIfAborted();if(generation!==this.generation)throw new Error('NAVIGATION_SUPERSEDED');if(options.expiresAt!==undefined&&Date.now()>=options.expiresAt)throw new Error('COMMAND_EXPIRED');};
  const abort=()=>controller.abort(new Error('COMMAND_CANCELLED'));
  if(options.signal?.aborted)abort();else options.signal?.addEventListener('abort',abort,{once:true});
  const timer=options.expiresAt===undefined?undefined:setTimeout(()=>controller.abort(new Error('COMMAND_EXPIRED')),Math.max(0,options.expiresAt-Date.now()));
  let onAbort!:()=>void;
  const canceled=new Promise<never>((_,reject)=>{onAbort=()=>reject(controller.signal.reason);controller.signal.addEventListener('abort',onAbort,{once:true});});
  const request={signal:controller.signal,check};
  try{
   check();const value=await Promise.race([load(request),canceled]);check();
   await Promise.race([Promise.resolve(commit(value,request)),canceled]);check();return value;
  }finally{
   if(timer!==undefined)clearTimeout(timer);options.signal?.removeEventListener('abort',abort);controller.signal.removeEventListener('abort',onAbort);
   if(this.active===controller)this.active=null;
  }
 }
}

export const DEFAULT_SOCKET_OPTIONS={
 autoConnect:false,
 transports:['websocket'] as string[],
 reconnection:true,
 reconnectionAttempts:8,
 reconnectionDelay:1000,
 reconnectionDelayMax:15000,
 randomizationFactor:0.3,
};

const PRESERVED_CHANNEL_REASONS=new Set([
 'CHANNEL_REVOKED',
 'CHANNEL_OCCUPIED',
 'CHANNEL_UNAVAILABLE',
 'CHANNEL_ROUTE_REQUIRED',
 'CHANNEL_TAKEN_OVER',
]);
const DEFAULT_RELOAD_RETRY_DELAY_MS=350;
const DEFAULT_RELOAD_RETRY_ATTEMPTS=2;

export type PageSummary=Omit<PresentationClient,'clientId'>|null;
export interface PresentationPageOptions {
 summary:()=>PageSummary;
 apply:(selection:PresentationSelection,request:{signal:AbortSignal;expiresAt:number})=>Promise<PresentationDelivery>;
 cancel:()=>void;
 state?:(state:InteractionState)=>void;
 onPendingSelection?:(selection:PresentationSelection)=>void;
 onWorkspaceInvalidated?:(event:WorkspaceInvalidationEvent)=>void;
 onRemoteInvalidated?:(event:RemoteInvalidationEvent)=>void;
 onReconnect?:()=>void;
 channelId?:string;
 routePath?:string;
 bootProof?:string;
 reloadRetryDelayMs?:number;
 reloadRetryAttempts?:number;
}
export interface PresentationPageConnection {
 update:()=>void;
 subscribeWorkspace:(workspaceId:string)=>void;
 unsubscribeWorkspace:(workspaceId:string)=>void;
 approve:(requestRef:string,approved:boolean)=>Promise<void>;
 takeoverChannel:()=>Promise<InteractionState>;
 detach:()=>Promise<void>;
 dispose:()=>Promise<void>;
}
/** GUI-specific composition; the reusable dispatcher and transport remain free of
 * workspace policy. A lost connection sends no buffered commands or navigation. */
export async function connectPresentationPage(options:PresentationPageOptions,socket=io(DEFAULT_SOCKET_OPTIONS)):Promise<PresentationPageConnection> {
 let context='',pending:{requestRef:string;challenge:string}|undefined,controlled=false,disposed=false,preparation=0,connectCount=0,channelRevoked=false;
 let dispatcherMounted=false,mountGeneration=0,initialAttachDone=false,attachGeneration=0;
 let retryTimer:ReturnType<typeof setTimeout>|null=null;
 let lastPublicState:InteractionState={status:'available'};
 let preservedChannelError:{channelId?:string;reason:string;movedToAnotherTab?:boolean}|null=null;
 const subscribedWorkspaces=new Set<string>();
 const clearRetryTimer=()=>{if(retryTimer!==null){clearTimeout(retryTimer);retryTimer=null;}};

 const state=(raw:InteractionState)=>{
  let value=raw;
  if(value.status==='controlled'){
   preservedChannelError=null;
  }else if(value.reason&&PRESERVED_CHANNEL_REASONS.has(value.reason)){
   if(value.reason==='CHANNEL_REVOKED')channelRevoked=true;
   preservedChannelError={
    channelId:value.channelId??options.channelId,
    reason:value.reason,
    ...(value.reason==='CHANNEL_TAKEN_OVER'||value.movedToAnotherTab?{movedToAnotherTab:true}:{}),
   };
   if(preservedChannelError.movedToAnotherTab&&!value.movedToAnotherTab){
    value={...value,movedToAnotherTab:true};
   }
  }else if(value.status==='available'&&!value.reason&&preservedChannelError){
   // Never let a late interaction:state / interaction.ready() overwrite a channel error or takeover status.
   value={
    ...value,
    mode:'channel',
    ...(preservedChannelError.channelId?{channelId:preservedChannelError.channelId}:{}),
    reason:preservedChannelError.reason,
    ...(preservedChannelError.movedToAnotherTab?{movedToAnotherTab:true}:{}),
   };
  }
  if(controlled&&value.status!=='controlled')options.cancel();
  controlled=value.status==='controlled';
  if(value.status!=='awaiting-approval'){pending=undefined;preparation++;}
  options.state?.(value);
 };

 const prepareInteraction=async(requestRef:string)=>{
  if(disposed||!context||!socket.connected||!interactionId.safeParse(requestRef).success)return {status:'unavailable'};
  const generation=++preparation;
  try{const result=await socket.timeout(5000).emitWithAck('interaction:prepare',{context,requestRef});
   if(result.status!=='awaiting-approval'||typeof result.challenge!=='string'||disposed||generation!==preparation)return {status:'unavailable'};
   pending={requestRef,challenge:result.challenge};return {status:'awaiting-approval'};
  }catch{return {status:'unavailable'};}
 };

 let dispatcher:BrowserToolDispatcher|null=null;
 let transport:SocketMcpTransport|null=null;
 let mountPromise:Promise<void>|null=null;
 const closeDispatcher=async(targetDispatcher:BrowserToolDispatcher|null,targetTransport:SocketMcpTransport|null)=>{
  // Close SocketMcpTransport first (detaching listeners without calling socket.disconnect()) so
  // BrowserToolDispatcher.dispose() -> unregister() never attempts sendToolListChanged() on a disconnected socket.
  if(targetTransport)await targetTransport.close().catch(()=>{});
  if(targetDispatcher)await targetDispatcher.dispose().catch(()=>{});
 };
 const mountDispatcher=async()=>{
  if(disposed||(dispatcherMounted&&dispatcher))return;
  if(mountPromise)return mountPromise;
  const gen=++mountGeneration;
  const run=(async()=>{
   const previousDispatcher=dispatcher;dispatcher=null;
   const previousTransport=transport;transport=null;
   dispatcherMounted=false;
   await closeDispatcher(previousDispatcher,previousTransport);
   if(disposed||gen!==mountGeneration)return;
   const next=new BrowserToolDispatcher({name:'work-bundle-gui-page',version:'0.1.0'});
   next.register('wb_gui_apply_presentation',{inputSchema:presentationSelectionSchema,outputSchema:presentationDeliverySchema},async(selection,reqContext)=>{
    const expiry=reqContext.mcpReq._meta?.[LIVE_PAGE_EXPIRY_META];
    const delivery=typeof expiry==='number'&&Number.isFinite(expiry)?await options.apply(selection,{signal:reqContext.mcpReq.signal,expiresAt:Math.min(expiry,Date.now()+5000)}):{status:'rejected' as const,reason:'PRESENTATION_EXPIRED'};
    return {content:[{type:'text',text:JSON.stringify(delivery)}],structuredContent:delivery};
   });
   const nextTransport=new SocketMcpTransport(socket);
   await next.connect(nextTransport);
   if(disposed||gen!==mountGeneration){await closeDispatcher(next,nextTransport);return;}
   dispatcher=next;
   transport=nextTransport;
   dispatcherMounted=true;
  })();
  mountPromise=run;
  try{await run;}finally{if(mountPromise===run)mountPromise=null;}
 };

 const update=()=>{if(socket.connected)socket.emit('presentation:state',options.summary());};

 const attachChannel=async(takeover:boolean,retriesLeft:number,baseState:InteractionState):Promise<InteractionState>=>{
  const targetChannel=options.channelId;
  const routePath=options.routePath;
  if(disposed||!context||!socket.connected||!targetChannel||!channelIdSchema.safeParse(targetChannel).success){
   return {status:'unavailable',reason:'CHANNEL_UNAVAILABLE'};
  }
  if(routePath!==CHANNEL_ROUTE_PREFIX+targetChannel){
   const routeErr:InteractionState={...baseState,status:'available',mode:'channel',channelId:targetChannel,reason:'CHANNEL_ROUTE_REQUIRED'};
   state(routeErr);
   return routeErr;
  }
  if(channelRevoked){
   const revokedErr:InteractionState={...baseState,status:'available',mode:'channel',channelId:targetChannel,reason:'CHANNEL_REVOKED'};
   state(revokedErr);
   return revokedErr;
  }
  clearRetryTimer();
  const activeContext=context;
  const gen=++attachGeneration;
  const bootProof=options.bootProof??readChannelBootProof();
  const payload:Record<string,unknown>={
   context:activeContext,
   channelId:targetChannel,
   routePath,
   ...(bootProof?{bootProof}:{}),
   ...(takeover?{takeover:true}:{}),
  };
  try{
   const result=(await socket.timeout(5000).emitWithAck('interaction:attach-channel',payload)) as InteractionState|undefined;
   if(disposed||context!==activeContext||gen!==attachGeneration)return result??{status:'unavailable',reason:'CHANNEL_UNAVAILABLE'};
   if(result?.status==='controlled'||(result?.status==='available'&&result.mode==='channel'&&!result.reason&&result.channelId===targetChannel)){
    initialAttachDone=true;
    preservedChannelError=null;
    state(result);
    update();
    if(result.pendingSelection)options.onPendingSelection?.(result.pendingSelection);
    return result;
   }
   const reason=result?.reason??'CHANNEL_UNAVAILABLE';
   if(reason==='CHANNEL_OCCUPIED'&&!takeover&&retriesLeft>0){
    const delay=options.reloadRetryDelayMs??DEFAULT_RELOAD_RETRY_DELAY_MS;
    return await new Promise<InteractionState>(resolve=>{
     retryTimer=setTimeout(()=>{
      retryTimer=null;
      if(disposed||context!==activeContext||gen!==attachGeneration){
       resolve({status:'unavailable',reason:'CHANNEL_OCCUPIED'});
       return;
      }
      void attachChannel(false,retriesLeft-1,baseState).then(resolve);
     },delay);
    });
   }
   initialAttachDone=true;
   if(reason==='CHANNEL_REVOKED')channelRevoked=true;
   const errorState:InteractionState={
    ...baseState,
    status:'available',
    mode:'channel',
    channelId:targetChannel,
    reason,
    ...(reason==='CHANNEL_TAKEN_OVER'?{movedToAnotherTab:true}:{}),
   };
   state(errorState);
   return errorState;
  }catch{
   if(disposed||context!==activeContext||gen!==attachGeneration)return {status:'unavailable',reason:'CHANNEL_UNAVAILABLE'};
   initialAttachDone=true;
   const unavailableState:InteractionState={...baseState,status:'available',mode:'channel',channelId:targetChannel,reason:'CHANNEL_UNAVAILABLE'};
   state(unavailableState);
   return unavailableState;
  }
 };

 // The server routes only a public reference over this exact authenticated
 // socket. Private proof stays in this closure; approval remains a human action.
 socket.on('interaction:request',value=>{if(value&&Object.keys(value).join(',')==='requestRef')void prepareInteraction(value.requestRef);});
 socket.on('interaction:document',value=>{
  if(typeof value?.context==='string'){
   context=value.context;
   const {context:_private,...publicState}=value;
   lastPublicState=publicState;
   const targetChannel=options.channelId;
   const routePath=options.routePath;
   if(channelRevoked){
    state({...publicState,status:'available',mode:'channel',...(targetChannel?{channelId:targetChannel}:{}),reason:'CHANNEL_REVOKED'});
    return;
   }
   if(preservedChannelError?.reason==='CHANNEL_TAKEN_OVER'){
    // Never silently auto-steal back on reconnect after another tab explicitly took over.
    state({...publicState,status:'available',mode:'channel',...(targetChannel?{channelId:targetChannel}:{}),reason:'CHANNEL_TAKEN_OVER',movedToAnotherTab:true});
    return;
   }
   state(publicState);
   if(targetChannel&&!disposed&&socket.connected&&channelIdSchema.safeParse(targetChannel).success&&routePath===CHANNEL_ROUTE_PREFIX+targetChannel){
    const retries=initialAttachDone?0:(options.reloadRetryAttempts??DEFAULT_RELOAD_RETRY_ATTEMPTS);
    void attachChannel(false,retries,publicState);
   }
  }
 });
 socket.on('interaction:state',state);
 socket.on('workspace:invalidated',value=>{
  if(disposed||!value||typeof value!=='object')return;
  const event=value as {workspaceId?:unknown;revision?:unknown};
  if(typeof event.workspaceId==='string'&&event.workspaceId&&typeof event.revision==='string'&&event.revision){
   options.onWorkspaceInvalidated?.({workspaceId:event.workspaceId,revision:event.revision});
  }
 });
 socket.on('remote:invalidated',value=>{
  if(disposed||!value||typeof value!=='object')return;
  const event=value as {scope?:unknown;revision?:unknown};
  if(event.scope==='remote'&&typeof event.revision==='string'&&event.revision){
   options.onRemoteInvalidated?.({scope:'remote',revision:event.revision});
  }
 });
 const onConnect=()=>{
  connectCount++;
  if(!dispatcherMounted)void mountDispatcher().catch(()=>{});
  update();
  if(subscribedWorkspaces.size>0){
   socket.emit('workspace:subscribe',{workspaceIds:[...subscribedWorkspaces].slice(0,32)});
  }
  if(connectCount>1)options.onReconnect?.();
 };
 const onDisconnect=()=>{clearRetryTimer();dispatcherMounted=false;context='';pending=undefined;options.cancel();state({status:'disconnected'});};
 const onConnectError=(error:unknown)=>{
  const message=error instanceof Error?error.message:typeof error==='string'?error:'';
  if(message==='AUTH_REQUIRED'){clearRetryTimer();socket.disconnect();state({status:'disconnected'});}
 };
 const onReconnectAttempt=()=>{if(!disposed)void mountDispatcher().catch(()=>{});};
 socket.on('connect',onConnect);
 socket.on('disconnect',onDisconnect);
 socket.on('connect_error',onConnectError);
 socket.io?.on?.('reconnect_attempt',onReconnectAttempt);
 try{await mountDispatcher();socket.connect();}
 catch{socket.disconnect();const activeDispatcher=dispatcher as BrowserToolDispatcher|null;const activeTransport=transport as SocketMcpTransport|null;dispatcher=null;transport=null;dispatcherMounted=false;await closeDispatcher(activeDispatcher,activeTransport);throw new Error('PAGE_UNAVAILABLE');}
 return {
  update,
  subscribeWorkspace:(workspaceId:string)=>{
   if(disposed||!workspaceId||subscribedWorkspaces.has(workspaceId)||subscribedWorkspaces.size>=32)return;
   subscribedWorkspaces.add(workspaceId);
   if(socket.connected)socket.emit('workspace:subscribe',{workspaceId});
  },
  unsubscribeWorkspace:(workspaceId:string)=>{
   if(disposed||!workspaceId||!subscribedWorkspaces.delete(workspaceId))return;
   if(socket.connected)socket.emit('workspace:unsubscribe',{workspaceId});
  },
  approve:async(requestRef,approved)=>{if(!pending||pending.requestRef!==requestRef||!context)throw Error('ATTACHMENT_UNAVAILABLE');const proof=pending;const result=await socket.timeout(5000).emitWithAck('interaction:approve',{context,requestRef,challenge:proof.challenge,approved});if(result.status!=='confirmed')throw Error('ATTACHMENT_UNAVAILABLE');if(pending===proof)pending=undefined;},
  takeoverChannel:async()=>{
   if(disposed||!context||!socket.connected||!options.channelId||channelRevoked){
    return {status:'unavailable',reason:channelRevoked?'CHANNEL_REVOKED':'CHANNEL_UNAVAILABLE'};
   }
   return attachChannel(true,0,lastPublicState);
  },
  detach:async()=>{clearRetryTimer();options.cancel();const result=await socket.timeout(5000).emitWithAck('interaction:detach',{context});if(result.status!=='detached')throw Error('PAGE_UNAVAILABLE');if(options.channelId){channelRevoked=true;preservedChannelError={channelId:options.channelId,reason:'CHANNEL_REVOKED'};}},
  dispose:async()=>{
   disposed=true;clearRetryTimer();preparation++;attachGeneration++;mountGeneration++;context='';pending=undefined;subscribedWorkspaces.clear();options.cancel();
   socket.off('connect',onConnect);socket.off('disconnect',onDisconnect);socket.off('connect_error',onConnectError);
   socket.io?.off?.('reconnect_attempt',onReconnectAttempt);
   const currentDispatcher=dispatcher;dispatcher=null;
   const currentTransport=transport;transport=null;
   dispatcherMounted=false;
   await closeDispatcher(currentDispatcher,currentTransport);
   socket.disconnect();
  },
 };
}
