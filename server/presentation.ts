import { randomBytes, timingSafeEqual } from 'node:crypto';
import { constants, mkdirSync, chmodSync, lstatSync, openSync, fstatSync, readFileSync, writeFileSync, closeSync, unlinkSync, renameSync } from 'node:fs';
import { basename, join } from 'node:path';
import { windowsPrivateState } from './windows-private-state.ts';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { LivePageBridge } from '../libraries/live-page-bridge.ts';
import { SocketMcpTransport } from '../libraries/socket-transport.ts';
import {
 presentationInputSchema,
 presentationClientSchema,
 presentationDeliverySchema,
 presentationDataSchema,
 presentationSelectionSchema,
 type PresentationClient,
 type PresentationInput,
 type PresentationData,
 type PresentationSelection,
 type PresentDestination,
} from '../shared/presentation.ts';
import * as z from 'zod/v4';
import type { LiveSkillHarnessId, Observation } from '../shared/contracts.ts';
import type { ObservationFacade } from './facade.ts';
import type { Auth } from './auth.ts';
import { FAST_RELOAD_GRACE_MS, InteractionBroker, OWNER_LEASE_MS, type ChannelHarnessResolution } from './interaction.ts';
import {
 CHANNEL_ROUTE_PREFIX,
 channelAttachRequestSchema,
 channelIdSchema,
 interactionRequestSchema,
 type InteractionRequest,
} from '../shared/interaction.ts';
import { encodeSelectionQuery, isNonSensitiveView, workspaceIdSchema } from '../shared/navigation.ts';
import { WorkspaceWatcher } from './workspace-watcher.ts';

export const PUBLISH_PATH='/api/presentation/publish';
export const INTERACTION_PATH='/api/presentation/interaction';
export const CHANNEL_PATH='/api/presentation/channel';
export const DOCUMENT_REF_HEADER='x-wb-document-ref';
export type RequestHarnessAuth=
 | { scope: 'full'; fullToken: string }
 | { scope: 'presentation'; presentChannelId: string };
export type HarnessResolution=ChannelHarnessResolution;
export interface InteractionClientOptions {
 now?:()=>number;
 getHarness?:()=>LiveSkillHarnessId|undefined;
}
const channelCreateSchema=z.strictObject({workspaceId:workspaceIdSchema});
const channelErrorReasons=new Set(['CHANNEL_REVOKED','CHANNEL_OCCUPIED','CHANNEL_ROUTE_REQUIRED','CHANNEL_UNAVAILABLE','AUTH_REQUIRED','PAGE_OWNED','PAGE_UNAVAILABLE']);

export const publishBodySchema=z.union([
 presentationInputSchema,
 z.strictObject({
  input:presentationInputSchema,
  admittedSelection:presentationSelectionSchema.optional(),
 }),
]);

function buildChannelUrl(origin:string,channelId:string,selection:PresentationSelection,ticket?:string):string {
 const query=encodeSelectionQuery(selection);
 return `${origin}${CHANNEL_ROUTE_PREFIX}${channelId}${query}${ticket?`&ticket=${encodeURIComponent(ticket)}`:''}`;
}

function selectionMatchesInput(input:PresentationInput,selection:PresentationSelection):boolean {
 return (
  selection.workspaceId===input.workspaceId &&
  selection.workspaceView===input.view &&
  selection.recordKey===input.recordKey &&
  selection.contentRef===input.contentRef &&
  selection.section===input.section &&
  selection.repositoryId===input.repositoryId &&
  selection.itemKey===input.itemKey &&
  selection.commit===input.commit &&
  selection.path===input.path &&
  selection.modelId===input.modelId &&
  selection.nodeId===input.nodeId &&
  selection.flowView===input.flowView
 );
}

const presentationInputSchemaForDiscovery=()=>z.toJSONSchema(presentationInputSchema);
export function admitPresentation<T>(operation:()=>Promise<T>,deadline:number,signal?:AbortSignal):Promise<T>{if(signal?.aborted)return Promise.reject(new Error('PRESENTATION_CANCELLED'));if(!Number.isFinite(deadline)||deadline<=Date.now())return Promise.reject(new Error('PRESENTATION_EXPIRED'));return new Promise((resolve,reject)=>{const abort=()=>{cleanup();reject(new Error('PRESENTATION_CANCELLED'))};const timer=setTimeout(()=>{cleanup();reject(new Error('PRESENTATION_EXPIRED'))},deadline-Date.now());function cleanup(){clearTimeout(timer);signal?.removeEventListener('abort',abort)}signal?.addEventListener('abort',abort,{once:true});operation().then(value=>{cleanup();resolve(value)},error=>{cleanup();reject(error)})})}
export function presentationDeadline(value:string|string[]|undefined):number {const now=Date.now();if(value===undefined)return now+5000;if(typeof value!=='string'||!/^\d{13}$/.test(value))throw new Error('PRESENTATION_EXPIRED');const deadline=Number(value);if(!Number.isFinite(deadline)||deadline<=now)throw new Error('PRESENTATION_EXPIRED');return Math.min(deadline,now+5000)}
const reasons=new Set(['AUTH_REQUIRED','PAGE_UNAVAILABLE','CLIENT_UNAVAILABLE','CLIENT_AMBIGUOUS','PRESENTATION_EXPIRED','PRESENTATION_CANCELLED','PRESENTATION_SUPERSEDED','TARGET_UNAVAILABLE','WORKSPACE_UNAVAILABLE','RECORD_UNAVAILABLE','CONTENT_UNAVAILABLE','VIEW_UNAVAILABLE','PAGE_REJECTED']);
export function localOrigin(value:string):string {const url=new URL(value);if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||!url.port||Number(url.port)<1||Number(url.port)>65535)throw new Error('ORIGIN_UNAVAILABLE');return url.origin}

export function cookieValue(req:IncomingMessage,name:string):string|undefined {
 const prefix=name+'=';
 return req.headers.cookie?.split(';').map(part=>part.trim()).find(part=>part.startsWith(prefix))?.slice(prefix.length);
}

type SocketAuthState =
 | { scope: 'full'; token: string }
 | { scope: 'presentation'; token: string; workspaceId: string; channelId: string };

function resolveSocketAuth(
 req:IncomingMessage,
 auth:Auth,
 instanceId?:string,
 isChannelLive?:(channelId:string)=>boolean,
):SocketAuthState|null {
 const host=req.headers.host??'';
 if(!/^(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host)||req.headers.origin!=='http://'+host||req.headers['sec-fetch-site']==='cross-site')return null;
 const fullToken=cookieValue(req,'wb_session');
 if(fullToken&&auth.username(fullToken))return {scope:'full',token:fullToken};
 const presentToken=cookieValue(req,'wb_present_session');
 if(presentToken){
  const sess=auth.presentationSession(presentToken,instanceId);
  if(sess&&(!isChannelLive||isChannelLive(sess.channelId))){
   return {scope:'presentation',token:presentToken,workspaceId:sess.workspaceId,channelId:sess.channelId};
  }
 }
 return null;
}

export function socketRequestAllowed(req:IncomingMessage,auth:Auth,instanceId?:string,isChannelLive?:(channelId:string)=>boolean):boolean {
 return resolveSocketAuth(req,auth,instanceId,isChannelLive)!==null;
}

function privateDirectory(root:string,create=false,files:string[]=[]){if(process.platform==='win32'){try{windowsPrivateState(root,create,files);return}catch{throw new Error('PUBLISHER_UNAVAILABLE')}}if(create){mkdirSync(root,{recursive:true,mode:0o700});const stat=lstatSync(root);if(stat.isSymbolicLink()||!stat.isDirectory()||stat.uid!==process.getuid?.())throw new Error('PUBLISHER_UNAVAILABLE');chmodSync(root,0o700)}const stat=lstatSync(root);if(stat.isSymbolicLink()||!stat.isDirectory()||(stat.mode&0o077)!==0||stat.uid!==process.getuid?.())throw new Error('PUBLISHER_UNAVAILABLE')}
function locator(root:string,origin:string){return join(root,'presentation-'+new URL(localOrigin(origin)).port+'.json')}
/** The private HTTP target is one numeric loopback address: refused connect sent no HTTP request. */
function connectionRefused(error:unknown,origin:string):boolean {const cause=error instanceof Error?(error as Error&{cause?:unknown}).cause:undefined;if(!cause||typeof cause!=='object')return false;const failure=cause as {code?:unknown;syscall?:unknown;address?:unknown;port?:unknown};return failure.code==='ECONNREFUSED'&&failure.syscall==='connect'&&failure.address==='127.0.0.1'&&failure.port===Number(new URL(origin).port)}
function readLocator(root:string,origin:string,instanceId:string):{origin:string;instance_id:string;capability:string}{const path=locator(root,origin);privateDirectory(root,false,[basename(path)]);const before=lstatSync(path,{bigint:true});if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||before.size>1024n||(process.platform!=='win32'&&((before.mode&0o077n)!==0n||Number(before.uid)!==process.getuid?.())))throw new Error('PUBLISHER_UNAVAILABLE');const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const after=fstatSync(fd,{bigint:true});if(!after.isFile()||after.nlink!==1n||after.ino!==before.ino||after.dev!==before.dev)throw new Error('PUBLISHER_UNAVAILABLE');const data=JSON.parse(readFileSync(fd,'utf8'));if(data.instance_id!==instanceId||data.origin!==localOrigin(origin)||typeof data.capability!=='string'||!/^[a-f0-9]{64}$/.test(data.capability)||Object.keys(data).length!==3)throw new Error('PUBLISHER_UNAVAILABLE');return data}finally{closeSync(fd)}}
function writeLocator(root:string,origin:string,capability:string,instanceId:string){const path=locator(root,origin);privateDirectory(root,true,[basename(path)]);const temporary=join(root,'.presentation-'+randomBytes(12).toString('hex')+'.tmp');try{try{const current=lstatSync(path);if(current.isSymbolicLink()||!current.isFile()||current.nlink!==1||(process.platform!=='win32'&&current.uid!==process.getuid?.()))throw new Error('PUBLISHER_UNAVAILABLE')}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}const fd=openSync(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{writeFileSync(fd,JSON.stringify({origin,instance_id:instanceId,capability}))}finally{closeSync(fd)}renameSync(temporary,path);return path}finally{try{unlinkSync(temporary)}catch{}}}

/** The capability never enters browser state, URLs, logs, or returned observations. */
export function attachPresentation(
 server:HttpServer,
 auth:Auth,
 facade:ObservationFacade,
 stateRoot:string,
 instanceId='fixture-instance',
 options:{watchDebounceMs?:number;reloadGraceMs?:number;clock?:()=>number}={},
){
 const capability=randomBytes(32).toString('hex');let publishedOrigin:string|undefined,capabilityPath:string|undefined;let disposed=false;
 const reloadGraceMs=options.reloadGraceMs??FAST_RELOAD_GRACE_MS;
 const socketAuth=new Map<string,SocketAuthState>();
 const summaries=new Map<string,PresentationClient|null>();
 const clientWatchGen=new Map<string,number>();const clientStateWorkspace=new Map<string,string|null>();const clientExplicitWorkspaces=new Map<string,Set<string>>();
 const interaction=new InteractionBroker(instanceId,options.clock??(()=>Date.now()),{
  onChannelRevoked:(channelId)=>{
   auth.revokePresentationSessionsForChannel(channelId);
   for(const [clientId,state] of socketAuth){
    if(state.scope==='presentation'&&state.channelId===channelId){
     watcher.unsubscribeClient(clientId);
     // Defer socket disconnect to next turn so synchronous interaction:state (CHANNEL_REVOKED)
     // and interaction:detach ack flush cleanly to the browser while auth is already revoked synchronously.
     const sock=io.sockets.sockets.get(clientId);
     if(sock)setImmediate(()=>{sock.disconnect(true);});
    }
   }
  },
 });
 const checkChannelLive=(channelId:string)=>interaction.isChannelLive(channelId);
 const io=new Server(server,{
  transports:['websocket'],
  maxHttpBufferSize:16384,
  serveClient:false,
  allowRequest:(req,done)=>done(null,socketRequestAllowed(req,auth,instanceId,checkChannelLive)),
 });
 const sessionAuthenticated=(clientId:string)=>{
  const state=socketAuth.get(clientId);
  if(!state)return false;
  if(state.scope==='full')return !!auth.username(state.token);
  return !!auth.presentationSession(state.token,instanceId)&&interaction.isChannelLive(state.channelId);
 };
 const connectionAuthenticated=({clientId}:{clientId:string})=>sessionAuthenticated(clientId)&&!!io.sockets.sockets.get(clientId)?.connected;
 const watcher=new WorkspaceWatcher({
  debounceMs:options.watchDebounceMs??250,
  configRoot:facade.reader.configRoot,
  onInvalidate(event,subscriberIds){
   if(disposed)return;
   facade.reader.invalidate(event.workspaceId);
   for(const clientId of subscriberIds){
    if(!connectionAuthenticated({clientId})){watcher.unsubscribeClient(clientId);io.sockets.sockets.get(clientId)?.disconnect(true);continue;}
    const authState=socketAuth.get(clientId);
    if(authState?.scope==='presentation'&&authState.workspaceId!==event.workspaceId)continue;
    io.sockets.sockets.get(clientId)?.emit('workspace:invalidated',event);
   }
  },
  onRemoteInvalidate(event){
   if(disposed)return;
   facade.reader.invalidate();
   for(const [clientId,socket] of io.sockets.sockets){
    if(!connectionAuthenticated({clientId})){watcher.unsubscribeClient(clientId);socket.disconnect(true);continue;}
    // Scoped wb_present_session sockets never receive remote:invalidated events.
    if(socketAuth.get(clientId)?.scope!=='full')continue;
    socket.emit('remote:invalidated',event);
   }
  },
 });
 async function admitWorkspaceRoot(workspaceId:string):Promise<string|undefined>{
  if(!workspaceIdSchema.safeParse(workspaceId).success)return undefined;
  try{
   const snapshot=await facade.reader.snapshot(workspaceId,'registry');
   if(!snapshot.workspaces.some(w=>w.id===workspaceId&&w.available))return undefined;
   return facade.reader.workspaceRoot(workspaceId,snapshot);
  }catch{return undefined;}
 }
 function syncClientWatch(clientId:string):void{
  if(disposed||!connectionAuthenticated({clientId})){watcher.unsubscribeClient(clientId);return;}
  const authState=socketAuth.get(clientId);
  const ids=new Set<string>();
  if(authState?.scope==='presentation'){
   const stateWs=clientStateWorkspace.get(clientId);
   const explicit=clientExplicitWorkspaces.get(clientId);
   if(stateWs===authState.workspaceId||explicit?.has(authState.workspaceId))ids.add(authState.workspaceId);
  }else{
   const stateWs=clientStateWorkspace.get(clientId);if(stateWs)ids.add(stateWs);
   for(const id of clientExplicitWorkspaces.get(clientId)??[])if(ids.size<32)ids.add(id);
  }
  const gen=(clientWatchGen.get(clientId)??0)+1;clientWatchGen.set(clientId,gen);
  if(ids.size===0){watcher.setClientWorkspaces(clientId,[]);return;}
  void Promise.all([...ids].map(async workspaceId=>({workspaceId,workspaceRoot:await admitWorkspaceRoot(workspaceId)}))).then(resolved=>{
   if(disposed||clientWatchGen.get(clientId)!==gen||!connectionAuthenticated({clientId}))return;
   watcher.setClientWorkspaces(clientId,resolved.filter((entry):entry is {workspaceId:string;workspaceRoot:string}=>typeof entry.workspaceRoot==='string'));
  });
 }
 const parseWatchIds=(value:unknown):string[]|null=>{
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const obj=value as Record<string,unknown>;const keys=Object.keys(obj);
  if(keys.length===1&&keys[0]==='workspaceId'){return workspaceIdSchema.safeParse(obj.workspaceId).success?[obj.workspaceId as string]:null;}
  if(keys.length===1&&keys[0]==='workspaceIds'&&Array.isArray(obj.workspaceIds)&&obj.workspaceIds.length<=32){
   const valid=obj.workspaceIds.every(id=>workspaceIdSchema.safeParse(id).success);
   return valid?[...new Set(obj.workspaceIds as string[])]:null;
  }
  return null;
 };
 const bridge=new LivePageBridge<PresentationClient|null>({authenticateConnection:connectionAuthenticated,eligible:page=>!!page.summary&&connectionAuthenticated(page)});
 io.use((socket,next)=>socketRequestAllowed(socket.request,auth,instanceId,checkChannelLive)?next():next(new Error('AUTH_REQUIRED')));
 io.on('connection',socket=>{
  const clientId=socket.id;
  const authState=resolveSocketAuth(socket.request,auth,instanceId,checkChannelLive);
  if(!authState){socket.disconnect(true);return;}
  socketAuth.set(clientId,authState);
  summaries.set(clientId,null);
  clientStateWorkspace.set(clientId,null);
  clientExplicitWorkspaces.set(clientId,new Set());

  const touchChannelHeartbeat=()=>{
   if(!sessionAuthenticated(clientId))return;
   if(interaction.heartbeat(clientId)&&authState.scope==='presentation'){
    auth.touchPresentationSession(authState.token);
   }
  };
  socket.conn.on('packet',(packet:{type?:string})=>{
   if(packet?.type==='pong')touchChannelHeartbeat();
  });
  socket.on('interaction:heartbeat',()=>{touchChannelHeartbeat();});

  socket.on('presentation:state',(value:unknown)=>{
   if(!sessionAuthenticated(clientId)){watcher.unsubscribeClient(clientId);socket.disconnect(true);return;}
   if(value===null){
    summaries.set(clientId,null);
    clientStateWorkspace.set(clientId,null);
    syncClientWatch(clientId);
    bridge.update(clientId,null);
    interaction.setSummaryReady(clientId,false);
    return;
   }
   const parsed=presentationClientSchema.omit({clientId:true}).safeParse(value);
   if(parsed.success){
    if(authState.scope==='presentation'&&parsed.data.workspaceId&&parsed.data.workspaceId!==authState.workspaceId)return;
    const summary={clientId,...parsed.data,...(authState.scope==='presentation'?{workspaceId:authState.workspaceId}:{})};
    summaries.set(clientId,summary);
    clientStateWorkspace.set(clientId,summary.workspaceId||null);
    syncClientWatch(clientId);
    bridge.update(clientId,summary);
    interaction.setSummaryReady(clientId,true);
    touchChannelHeartbeat();
   }
  });
  socket.on('workspace:subscribe',(value:unknown)=>{
   if(!sessionAuthenticated(clientId)){watcher.unsubscribeClient(clientId);socket.disconnect(true);return;}
   const ids=parseWatchIds(value);if(!ids)return;
   const current=clientExplicitWorkspaces.get(clientId)??new Set<string>();
   for(const id of ids){
    if(authState.scope==='presentation'&&id!==authState.workspaceId)continue;
    if(current.size<32)current.add(id);
   }
   clientExplicitWorkspaces.set(clientId,current);
   syncClientWatch(clientId);
  });
  socket.on('workspace:unsubscribe',(value:unknown)=>{
   if(!sessionAuthenticated(clientId)){watcher.unsubscribeClient(clientId);socket.disconnect(true);return;}
   if(value===undefined||value===null||(typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===0)){
    clientExplicitWorkspaces.set(clientId,new Set());syncClientWatch(clientId);return;
   }
   const ids=parseWatchIds(value);if(!ids)return;
   const current=clientExplicitWorkspaces.get(clientId);
   if(current)for(const id of ids)current.delete(id);
   syncClientWatch(clientId);
  });
  socket.on('disconnect',()=>{
   clientWatchGen.delete(clientId);
   clientStateWorkspace.delete(clientId);
   clientExplicitWorkspaces.delete(clientId);
   watcher.unsubscribeClient(clientId);
   interaction.disconnect(clientId);
   socketAuth.delete(clientId);
   summaries.delete(clientId);
   void bridge.disconnect(clientId);
  });
  let document:ReturnType<InteractionBroker['registerDocument']>;
  try{
   document=interaction.registerDocument(
    clientId,
    ()=>sessionAuthenticated(clientId),
    state=>socket.emit('interaction:state',state),
    requestRef=>socket.emit('interaction:request',{requestRef}),
    {requireSummary:true},
   );
  }catch{watcher.unsubscribeClient(clientId);socket.disconnect(true);return;}
  socket.on('interaction:prepare',(value:unknown,ack:unknown)=>{
   if(typeof ack!=='function')return;
   if(authState.scope!=='full'){ack({status:'unavailable',reason:'AUTH_REQUIRED'});return;}
   try{
    const v=value as Record<string,unknown>;
    if(!v||Object.keys(v).sort().join(',')!=='context,requestRef'||typeof v.context!=='string'||typeof v.requestRef!=='string')throw Error();
    ack(interaction.preparePage(clientId,v.context,v.requestRef));
   }catch{ack({status:'unavailable',reason:'ATTACHMENT_UNAVAILABLE'})}
  });
  socket.on('interaction:approve',(value:unknown,ack:unknown)=>{
   if(typeof ack!=='function')return;
   if(authState.scope!=='full'){ack({status:'unavailable',reason:'AUTH_REQUIRED'});return;}
   try{
    const v=value as Record<string,unknown>;
    if(!v||Object.keys(v).sort().join(',')!=='approved,challenge,context,requestRef'||typeof v.context!=='string'||typeof v.requestRef!=='string'||typeof v.challenge!=='string'||typeof v.approved!=='boolean')throw Error();
    interaction.approve(clientId,v.context,v.requestRef,v.challenge,v.approved);
    ack({status:'confirmed'});
   }catch{ack({status:'unavailable',reason:'ATTACHMENT_UNAVAILABLE'})}
  });
  socket.on('interaction:detach',(value:unknown,ack:unknown)=>{
   if(typeof ack!=='function')return;
   try{
    const v=value as Record<string,unknown>;
    if(!v||Object.keys(v).join(',')!=='context'||typeof v.context!=='string')throw Error();
    ack(interaction.detachPage(clientId,v.context));
   }catch{ack({status:'unavailable',reason:'PAGE_UNAVAILABLE'})}
  });
  socket.on('interaction:attach-channel',async(value:unknown,ack:unknown)=>{
   if(typeof ack!=='function')return;
   try{
    if(!connectionAuthenticated({clientId}))throw Error('AUTH_REQUIRED');
    if(!value||typeof value!=='object'||Array.isArray(value))throw Error('CHANNEL_UNAVAILABLE');
    const raw=value as Record<string,unknown>;
    const allowedKeys=new Set(['context','channelId','routePath','bootProof','takeover']);
    if(Object.keys(raw).some(k=>!allowedKeys.has(k)))throw Error('CHANNEL_UNAVAILABLE');
    const channelId=typeof raw.channelId==='string'?raw.channelId:'';
    const context=typeof raw.context==='string'?raw.context:'';
    const routePath=typeof raw.routePath==='string'?raw.routePath:'';
    const takeover=raw.takeover===true;
    if(raw.takeover!==undefined&&typeof raw.takeover!=='boolean')throw Error('CHANNEL_UNAVAILABLE');
    if(!context||!channelIdSchema.safeParse(channelId).success)throw Error('CHANNEL_UNAVAILABLE');
    // Scoped wb_present_session is pinned strictly to its own channelId.
    if(authState.scope==='presentation'&&channelId!==authState.channelId)throw Error('AUTH_REQUIRED');
    if(routePath!==CHANNEL_ROUTE_PREFIX+channelId)throw Error('CHANNEL_ROUTE_REQUIRED');
    // Validate bootProof shape (server-verified custody proof emitted ONLY on GET /p/:channelId).
    const parsed=channelAttachRequestSchema.safeParse(raw);
    const bootProof=parsed.success?parsed.data.bootProof:(typeof raw.bootProof==='string'?raw.bootProof:undefined);
    if(!takeover){
     const occupant=interaction.channelOccupant(channelId);
     if(occupant&&occupant!==clientId){
      // Fast-reload ~1s grace window: wait briefly for Tab 1's old socket to finish closing on F5/Cmd+R;
      // if Tab 1 stays genuinely live, fail truthfully with CHANNEL_OCCUPIED (never silent auto-steal).
      await interaction.waitForChannelRelease(channelId,reloadGraceMs);
      if(!connectionAuthenticated({clientId}))throw Error('AUTH_REQUIRED');
     }
    }
    const result=interaction.attachChannel(clientId,context,channelId,routePath,{bootProof,takeover});
    if(authState.scope==='presentation')auth.touchPresentationSession(authState.token);
    ack(result);
   }catch(error){
    const reason=error instanceof Error&&channelErrorReasons.has(error.message)?error.message:'CHANNEL_UNAVAILABLE';
    ack({status:'unavailable',reason});
   }
  });
  const transport=new SocketMcpTransport(socket,{authorizeMessage:()=>sessionAuthenticated(clientId)});
  socket.emit('presentation:ready',{clientId});
  socket.emit('interaction:document',document);
  void bridge.connect({clientId,summary:null,transport}).then(()=>{
   const currentSummary=summaries.get(clientId)??null;
   bridge.update(clientId,currentSummary);
   interaction.setSummaryReady(clientId,currentSummary!==null);
   interaction.ready(clientId);
  }).catch(()=>{watcher.unsubscribeClient(clientId);socket.disconnect(true)});
 });
 const expire=setInterval(()=>{
  for(const [clientId] of socketAuth){
   if(!sessionAuthenticated(clientId)){
    watcher.unsubscribeClient(clientId);
    interaction.logout(clientId);
    io.sockets.sockets.get(clientId)?.disconnect(true);
   }
  }
  interaction.sweep();
 },250);
 expire.unref();
 server.once('listening',()=>{const address=server.address();if(!address||typeof address==='string')return;publishedOrigin='http://127.0.0.1:'+address.port;try{capabilityPath=writeLocator(stateRoot,publishedOrigin,capability,instanceId)}catch{server.emit('error',new Error('PUBLISHER_UNAVAILABLE'))}});
 function authorized(req:IncomingMessage){const value=req.headers.authorization;if(typeof value!=='string'||!/^Bearer [a-f0-9]{64}$/.test(value))return false;return timingSafeEqual(Buffer.from(value.slice(7),'hex'),Buffer.from(capability,'hex'))}

 async function present(
  input:PresentationInput,
  deadline=Date.now()+5000,
  signal?:AbortSignal,
  ownerCredential='',
  channelId='',
  admittedSelection?:PresentationSelection,
 ):Promise<Observation<PresentationData>>{
  const remaining=()=>Math.max(0,deadline-Date.now());
  if(!Number.isFinite(deadline)||remaining()<=0)throw new Error('PRESENTATION_EXPIRED');
  let destination:Observation<PresentDestination>;
  if(admittedSelection&&selectionMatchesInput(input,admittedSelection)){
   // Reuse already-admitted selection from the 15s MCP admission step without a redundant uncached full-workspace scan inside the 5s publish cap.
   destination={
    state:'available',
    provenance:{workspaceId:input.workspaceId,source:'authenticated-local-gui'},
    data:{url:publishedOrigin!+'/'+encodeSelectionQuery(admittedSelection),selection:admittedSelection},
   };
  }else{
   destination=await admitPresentation(
    ()=>facade.presentDestination(
     input.workspaceId,
     input.view,
     {
      recordKey:input.recordKey,
      contentRef:input.contentRef,
      modelId:input.modelId,
      nodeId:input.nodeId,
      flowView:input.flowView,
      repositoryId:input.repositoryId,
      itemKey:input.itemKey,
      commit:input.commit,
      path:input.path,
      ...(input.section!==undefined?{section:input.section}:{}),
     },
     publishedOrigin!,
     signal,
    ),
    deadline,
    signal,
   );
  }
  const autoChannel=input.channelMode==='auto';
  const validChannel=autoChannel&&channelIdSchema.safeParse(channelId).success;
  const canonicalUrl=(ticket?:string)=>validChannel?buildChannelUrl(publishedOrigin!,channelId,destination.data.selection,ticket):destination.data.url;
  const result=(delivery:PresentationData['delivery'],choices?:PresentationClient[],ticket?:string)=>({
   ...destination,
   data:{...destination.data,url:canonicalUrl(ticket),delivery,...(choices?{clients:choices}:{})},
  });
  if(signal?.aborted||remaining()<=0)return result({status:'not_delivered',reason:signal?.aborted?'PRESENTATION_CANCELLED':'PRESENTATION_EXPIRED'});
  let ownership:ReturnType<InteractionBroker['target']>;
  if(autoChannel){
   if(interaction.isChannelAttaching(ownerCredential,channelId,input.workspaceId)){
    await interaction.waitForChannelReady(ownerCredential,channelId,input.workspaceId,Math.min(1500,remaining()),signal);
   }
   if(signal?.aborted||remaining()<=0)return result({status:'not_delivered',reason:signal?.aborted?'PRESENTATION_CANCELLED':'PRESENTATION_EXPIRED'});
   try{
    ownership=interaction.channelTarget(ownerCredential,channelId,input.workspaceId);
   }catch(error){
    const code=error instanceof Error?error.message:'CHANNEL_UNAVAILABLE';
    if(code==='OWNER_UNAVAILABLE')throw new Error('OWNER_UNAVAILABLE');
    if(code==='CHANNEL_NOT_OPEN'){
     try{interaction.setPendingSelection(ownerCredential,channelId,destination.data.selection);}catch{}
     // Layer 2: mint ~60s single-use ticket ONLY for the 7 non-sensitive views; omit for repository/remote.
     const ticket=isNonSensitiveView(input.view)
      ? auth.mintPresentationTicket({channelId,workspaceId:input.workspaceId,instanceId})
      : undefined;
     return result({status:'not_delivered',reason:'CHANNEL_NOT_OPEN'},undefined,ticket);
    }
    if(code==='CHANNEL_REVOKED')return {...destination,data:{...destination.data,delivery:{status:'not_delivered',reason:'CHANNEL_REVOKED'}}};
    return {...destination,data:{...destination.data,delivery:{status:'not_delivered',reason:'CHANNEL_UNAVAILABLE'}}};
   }
  }else{
   if(!input.pageHandle)return result({status:'not_delivered',reason:'PAGE_HANDLE_REQUIRED'});
   try{ownership=interaction.target(ownerCredential,input.pageHandle,input.workspaceId);}catch(error){
    if(error instanceof Error&&error.message==='OWNER_UNAVAILABLE')throw new Error('OWNER_UNAVAILABLE');
    return result({status:'not_delivered',reason:'PAGE_HANDLE_UNAVAILABLE'});
   }
  }
  // Enforce sensitive-view isolation on wb_present_session-only tabs before calling the browser.
  const targetAuth=socketAuth.get(ownership.clientId);
  if(targetAuth?.scope==='presentation'){
   if(!isNonSensitiveView(input.view)||targetAuth.workspaceId!==input.workspaceId){
    return result({status:'rejected',reason:'AUTH_REQUIRED',clientId:ownership.clientId});
   }
   auth.touchPresentationSession(targetAuth.token);
  }
  signal=signal?AbortSignal.any([signal,ownership.signal]):ownership.signal;
  let clients:PresentationClient[];
  try{clients=(await admitPresentation(()=>bridge.listEligible(),deadline,signal)).map(page=>page.summary!).slice(0,100)}catch{return result({status:'not_delivered',reason:signal?.aborted?'PRESENTATION_CANCELLED':'PRESENTATION_EXPIRED'})}
  const target=clients.find(page=>page.clientId===ownership.clientId);
  if(!target||!ownership.current())return result({status:'not_delivered',reason:autoChannel?'CHANNEL_NOT_OPEN':'PAGE_HANDLE_UNAVAILABLE'});
  if(signal?.aborted||remaining()<=0)return result({status:'not_delivered',reason:signal?.aborted?'PRESENTATION_CANCELLED':'PRESENTATION_EXPIRED'});
  const call=await bridge.call(target.clientId,'wb_gui_apply_presentation',destination.data.selection,{deadlineMs:Math.min(5000,remaining()),signal});
  if(!ownership.current())return result({status:call.status==='not_delivered'?'not_delivered':'unknown',reason:'OWNERSHIP_REVOKED'});
  if(call.status!=='completed')return result({status:call.status,reason:call.status==='unknown'?'APPLICATION_UNKNOWN':call.status==='rejected'?'PAGE_REJECTED':'CLIENT_UNAVAILABLE',clientId:target.clientId});
  const parsed=presentationDeliverySchema.safeParse(call.result?.structuredContent);
  if(!parsed.success||!['applied','rejected'].includes(parsed.data.status))return result({status:'unknown',reason:'APPLICATION_UNKNOWN',clientId:target.clientId});
  return result({status:parsed.data.status,clientId:target.clientId,...(parsed.data.reason?{reason:reasons.has(parsed.data.reason)?parsed.data.reason:'PAGE_REJECTED'}:{})});
 }

 async function createChannel(raw:unknown,credential:string,signal?:AbortSignal){
  signal?.throwIfAborted();
  const parsed=channelCreateSchema.parse(raw??{});
  await admitPresentation(()=>facade.presentDestination(parsed.workspaceId,'overview',{},publishedOrigin!,signal),Date.now()+5000,signal);
  signal?.throwIfAborted();
  return interaction.createChannel(credential,parsed.workspaceId);
 }

 async function interact(raw:unknown,credential:string,signal?:AbortSignal){
  signal?.throwIfAborted();const request=interactionRequestSchema.parse(raw);
  const admit=(workspaceId:string)=>admitPresentation(()=>facade.presentDestination(workspaceId,'overview',{},publishedOrigin!,signal),Date.now()+5000,signal);
  switch(request.operation){
   case 'register':return interaction.registerOwner(request.harness);
   case 'renew':return interaction.renew(credential,request.harness);
   case 'close':return interaction.closeOwner(credential);
   case 'prepare':await admit(request.workspaceId);signal?.throwIfAborted();return interaction.prepare(credential,request.reference,request.workspaceId);
   case 'status':{const result=interaction.status(credential,request.requestRef);if('page' in result&&result.page){await admit(result.page.workspaceId);signal?.throwIfAborted();return interaction.status(credential,request.requestRef);}return result;}
   case 'pages':{
    const result=interaction.pages(credential),admitted=new Map<string,boolean>();
    for(const page of result.pages){
     if(!admitted.has(page.workspaceId)){
      try{await admit(page.workspaceId);admitted.set(page.workspaceId,true);}
      catch{signal?.throwIfAborted();admitted.set(page.workspaceId,false);}
     }
    }
    signal?.throwIfAborted();
    return {...result,pages:interaction.pages(credential).pages.filter(page=>admitted.get(page.workspaceId))};
   }
   case 'detach':signal?.throwIfAborted();return interaction.detach(credential,request.pageHandle);
   case 'capabilities':{
    const target=interaction.capabilitiesTarget(credential,request.pageHandle);
    await admit(target.workspaceId);signal?.throwIfAborted();
    if(!target.current())throw Error('PAGE_HANDLE_UNAVAILABLE');
    return {
     status:'available',
     pageHandle:target.pageHandle,
     mode:target.mode,
     ...(target.channelId?{channelId:target.channelId}:{}),
     workspaceId:target.workspaceId,
     ready:target.ready,
     connectedAt:target.connectedAt,
     operations:[{name:'present',tool:'wb_gui_present',description:'Present an admitted workspace view or exact record/content/repository target.',inputSchema:presentationInputSchemaForDiscovery()}],
    };
   }
  }
 }

 function logout(fullToken:string|undefined,presentToken?:string|undefined){
  for(const [clientId,state] of socketAuth){
   const matches=(fullToken&&state.scope==='full'&&state.token===fullToken)||(presentToken&&state.scope==='presentation'&&state.token===presentToken);
   if(matches){
    watcher.unsubscribeClient(clientId);
    interaction.logout(clientId);
    io.sockets.sockets.get(clientId)?.disconnect(true);
   }
  }
 }

 function tokensEqual(left:string,right:string):boolean {
  const a=Buffer.from(left,'utf8'),b=Buffer.from(right,'utf8');
  return a.length>0&&a.length===b.length&&timingSafeEqual(a,b);
 }

 function resolveHarnessForRequest(caller:RequestHarnessAuth,documentRefHeader?:string|string[]):HarnessResolution {
  if(caller.scope==='presentation'){
   // Pin exclusively to the verified wb_present_session channelId; ignore any client-supplied header.
   return interaction.resolveChannelHarness(caller.presentChannelId);
  }
  if(typeof documentRefHeader!=='string'||!documentRefHeader)return {connected:false};
  const resolved=interaction.resolveDocumentHarness(documentRefHeader);
  if(!resolved.connected||!resolved.clientId)return {connected:false};
  const state=socketAuth.get(resolved.clientId);
  if(!state||state.scope!=='full'||!tokensEqual(state.token,caller.fullToken))return {connected:false};
  return {connected:true,...(resolved.harness?{harness:resolved.harness}:{})};
 }

 async function close(){if(disposed)return;disposed=true;clearInterval(expire);watcher.close();interaction.close();await bridge.dispose();await new Promise<void>(resolve=>io.close(()=>resolve()));if(capabilityPath&&publishedOrigin)try{if(readLocator(stateRoot,publishedOrigin,instanceId).capability===capability)unlinkSync(capabilityPath)}catch{}}

 return {
  authorized,
  present,
  createChannel,
  interact,
  logout,
  close,
  watcher,
  issueChannelBootProof:(channelId:string)=>interaction.issueChannelBootProof(channelId),
  isChannelLive:(channelId:string)=>interaction.isChannelLive(channelId),
  getChannelInfo:(channelId:string)=>interaction.getChannelInfo(channelId),
  resolveDocumentHarness:(documentRef:string)=>interaction.resolveDocumentHarness(documentRef),
  resolveChannelHarness:(channelId:string)=>interaction.resolveChannelHarness(channelId),
  resolveHarnessForRequest,
 };
}

function mergeServerUrlWithCallerOrigin(callerUrl:string,serverUrl:string):string {
 try{
  const caller=new URL(callerUrl);
  const server=new URL(serverUrl);
  server.protocol=caller.protocol;
  server.hostname=caller.hostname;
  server.port=caller.port;
  return server.toString();
 }catch{
  return serverUrl;
 }
}

const SAFE_PUBLISH_400_REASONS=new Set([
 'OWNER_UNAVAILABLE',
 'PRESENTATION_EXPIRED',
 'PRESENTATION_CANCELLED',
 'TARGET_UNAVAILABLE',
 'WORKSPACE_UNAVAILABLE',
 'RECORD_UNAVAILABLE',
 'CONTENT_UNAVAILABLE',
 'VIEW_UNAVAILABLE',
 'INVALID_ARGUMENTS',
]);

export function createPresentationPublisher(
 stateRoot:string,
 origin:string,
 instanceId='fixture-instance',
 ownerCredential?:()=>string|undefined,
 channelIdProvider?:(workspaceId:string)=>string|undefined,
){
 const expected='http://127.0.0.1:'+new URL(localOrigin(origin)).port;
 return async(input:PresentationInput,destination:Observation<PresentDestination>,deadline=Date.now()+5000,signal?:AbortSignal):Promise<Observation<PresentationData>>=>{
  const fallback=(reason:string)=>({...destination,data:{...destination.data,delivery:{status:'not_delivered' as const,reason}}});
  let capability:string;try{capability=readLocator(stateRoot,expected,instanceId).capability}catch{return fallback('PUBLISHER_UNAVAILABLE')}
  const remaining=deadline-Date.now();if(signal?.aborted)return fallback('PRESENTATION_CANCELLED');if(remaining<=0)return fallback('PRESENTATION_EXPIRED');
  try{
   const credential=ownerCredential?.();
   const channelId=input.channelMode==='auto'?channelIdProvider?.(input.workspaceId):undefined;
   const bodyPayload=destination.data.selection&&selectionMatchesInput(input,destination.data.selection)
    ? {input,admittedSelection:destination.data.selection}
    : input;
   const response=await fetch(expected+PUBLISH_PATH,{
    method:'POST',
    headers:{
     'Content-Type':'application/json',
     Authorization:'Bearer '+capability,
     'X-WB-Presentation-Deadline':String(deadline),
     ...(credential?{'X-WB-Interaction-Owner':credential}:{}),
     ...(channelId?{'X-WB-Presentation-Channel':channelId}:{}),
    },
    body:JSON.stringify(bodyPayload),
    signal:signal?AbortSignal.any([signal,AbortSignal.timeout(remaining)]):AbortSignal.timeout(remaining),
   });
   if(!response.ok){
    if(response.status===403)return fallback('PUBLISHER_DENIED');
    if(response.status===400){
     let code='PUBLISHER_UNAVAILABLE';
     try{
      const errBody=await response.json() as {error?:unknown};
      if(typeof errBody?.error==='string'&&SAFE_PUBLISH_400_REASONS.has(errBody.error))code=errBody.error;
     }catch{}
     return fallback(code);
    }
    throw new Error('APPLICATION_UNKNOWN');
   }
   const output=await response.json();
   const parsed=presentationDataSchema.safeParse(output.data);
   if(!parsed.success)throw new Error('APPLICATION_UNKNOWN');
   const nextUrl=input.channelMode==='auto'&&channelId&&(parsed.data.delivery.status==='applied'||parsed.data.delivery.reason==='CHANNEL_NOT_OPEN')
    ? mergeServerUrlWithCallerOrigin(destination.data.url,parsed.data.url)
    : destination.data.url;
   return {...destination,data:{...destination.data,url:nextUrl,delivery:parsed.data.delivery,...(parsed.data.clients?{clients:parsed.data.clients}:{})}};
  }catch(error){
   if(connectionRefused(error,expected))return fallback('PUBLISHER_UNAVAILABLE');
   return {...destination,data:{...destination.data,delivery:{status:'unknown',reason:'APPLICATION_UNKNOWN'}}};
  }
 };
}

interface AllocatedChannel {
 channelId:string;
 workspaceId:string;
 expiresAt:number;
 path:string;
}

/** One instance per isolated stdio adapter/runtime. Private provisioning never crosses tool I/O. */
export function createInteractionClient(stateRoot:string,origin:string,instanceId='fixture-instance',options:InteractionClientOptions={}) {
 const now=options.now??(()=>Date.now());
 const currentHarness=():LiveSkillHarnessId|undefined=>options.getHarness?.();
 let credential:string|undefined,ownerExpiresAt=0,lastSentHarness:LiveSkillHarnessId|undefined,registration:Promise<void>|undefined,harnessSync:Promise<boolean>|undefined,timer:ReturnType<typeof setInterval>|undefined,closed=false;
 const activeChannels=new Map<string,AllocatedChannel>();
 let lastWorkspaceId:string|undefined;
 const expected='http://127.0.0.1:'+new URL(localOrigin(origin)).port;

 function clearOwnerState(){
  credential=undefined;
  ownerExpiresAt=0;
  lastSentHarness=undefined;
  activeChannels.clear();
  lastWorkspaceId=undefined;
  if(timer){clearInterval(timer);timer=undefined;}
 }

 async function request(input:InteractionRequest,signal?:AbortSignal):Promise<any>{
  const capability=readLocator(stateRoot,expected,instanceId).capability;
  const response=await fetch(expected+INTERACTION_PATH,{
   method:'POST',
   headers:{'Content-Type':'application/json',Authorization:'Bearer '+capability,...(credential?{'X-WB-Interaction-Owner':credential}:{})},
   body:JSON.stringify(input),
   signal:signal?AbortSignal.any([signal,AbortSignal.timeout(5000)]):AbortSignal.timeout(5000),
  });
  if(!response.ok){
   let errCode='INTERACTION_UNAVAILABLE';
   try{
    const errBody=await response.json() as {error?:unknown};
    if(errBody?.error==='OWNER_UNAVAILABLE')errCode='OWNER_UNAVAILABLE';
   }catch{}
   throw Error(errCode);
  }
  return response.json();
 }

 async function syncHarness(signal?:AbortSignal):Promise<boolean>{
  if(closed)return false;
  if(registration)await registration.catch(()=>{});
  if(harnessSync)return harnessSync;
  const run=(async():Promise<boolean>=>{
   let updated=false;
   while(!closed&&credential){
    const harness=currentHarness();
    if(harness===undefined||harness===lastSentHarness)break;
    const sentCredential=credential;
    try{
     await request({operation:'renew',harness},signal);
     if(closed||credential!==sentCredential)break;
     ownerExpiresAt=now()+OWNER_LEASE_MS;
     lastSentHarness=harness;
     updated=true;
    }catch(error){
     if(error instanceof Error&&error.message==='OWNER_UNAVAILABLE'&&!closed&&credential===sentCredential){
      clearOwnerState();
     }
     break;
    }
   }
   return updated;
  })().finally(()=>{harnessSync=undefined;});
  harnessSync=run;
  return run;
 }

 async function register(){
  if(closed)throw Error('INTERACTION_UNAVAILABLE');
  // Clear stale credentials proactively when the local 30s owner lease window elapsed (e.g. laptop sleep/wake).
  if(credential&&ownerExpiresAt<=now()+2000)clearOwnerState();
  if(credential){
   const pendingHarness=currentHarness();
   if(pendingHarness!==undefined&&pendingHarness!==lastSentHarness){
    await syncHarness();
   }
   if(credential)return;
  }
  registration??=(async()=>{
   const harness=currentHarness();
   const result=await request({operation:'register',...(harness!==undefined?{harness}:{})});
   if(!/^[a-f0-9]{64}$/.test(result.credential))throw Error('INTERACTION_UNAVAILABLE');
   credential=result.credential;
   ownerExpiresAt=now()+OWNER_LEASE_MS;
   lastSentHarness=harness;
   if(closed){await request({operation:'close'}).catch(()=>{});clearOwnerState();return;}
   if(timer)clearInterval(timer);
   timer=setInterval(()=>{
    const sentCredential=credential;
    const nextHarness=currentHarness();
    void request({operation:'renew',...(nextHarness!==undefined?{harness:nextHarness}:{})}).then(()=>{
     if(closed||credential!==sentCredential)return;
     ownerExpiresAt=now()+OWNER_LEASE_MS;
     if(nextHarness!==undefined)lastSentHarness=nextHarness;
    }).catch(()=>{if(!closed&&credential===sentCredential)clearOwnerState();});
   },10000);
   timer.unref();
  })().finally(()=>{registration=undefined;});
  await registration;
  if(!credential)throw Error('INTERACTION_UNAVAILABLE');
  const latestHarness=currentHarness();
  if(latestHarness!==undefined&&latestHarness!==lastSentHarness){
   await syncHarness();
   if(!credential)throw Error('OWNER_UNAVAILABLE');
  }
 }

 async function createChannelOnce(workspaceId:string,signal?:AbortSignal,deadline=Date.now()+5000):Promise<AllocatedChannel>{
  await register();signal?.throwIfAborted();
  const remaining=deadline-Date.now();if(remaining<=0)throw Error('PRESENTATION_EXPIRED');
  const capability=readLocator(stateRoot,expected,instanceId).capability;
  const response=await fetch(expected+CHANNEL_PATH,{
   method:'POST',
   headers:{'Content-Type':'application/json',Authorization:'Bearer '+capability,'X-WB-Interaction-Owner':credential!},
   body:JSON.stringify({workspaceId}),
   signal:signal?AbortSignal.any([signal,AbortSignal.timeout(remaining)]):AbortSignal.timeout(remaining),
  });
  if(!response.ok){
   if(response.status===403)throw Error('PUBLISHER_DENIED');
   let errCode='CHANNEL_UNAVAILABLE';
   try{
    const errBody=await response.json() as {error?:unknown};
    if(errBody?.error==='OWNER_UNAVAILABLE')errCode='OWNER_UNAVAILABLE';
   }catch{}
   throw Error(errCode);
  }
  const data=await response.json() as {channelId?:unknown;workspaceId?:unknown;expiresAt?:unknown;path?:unknown};
  if(typeof data.channelId!=='string'||!channelIdSchema.safeParse(data.channelId).success||typeof data.expiresAt!=='number'||typeof data.path!=='string')throw Error('CHANNEL_UNAVAILABLE');
  const allocated:AllocatedChannel={
   channelId:data.channelId,
   workspaceId:typeof data.workspaceId==='string'&&data.workspaceId?data.workspaceId:workspaceId,
   expiresAt:data.expiresAt,
   path:data.path,
  };
  activeChannels.set(allocated.workspaceId,allocated);
  lastWorkspaceId=allocated.workspaceId;
  return allocated;
 }

 async function createChannel(workspaceId:string,signal?:AbortSignal,deadline=Date.now()+5000):Promise<AllocatedChannel>{
  try{
   return await createChannelOnce(workspaceId,signal,deadline);
  }catch(error){
   if(error instanceof Error&&error.message==='OWNER_UNAVAILABLE'){
    // Sleep/wake recovery: clear stale credential, re-register transparently, and allocate once.
    clearOwnerState();
    return createChannelOnce(workspaceId,signal,deadline);
   }
   throw error;
  }
 }

 const rawPublish=createPresentationPublisher(
  stateRoot,
  expected,
  instanceId,
  ()=>credential,
  workspaceId=>activeChannels.get(workspaceId)?.channelId,
 );

 async function publish(input:PresentationInput,destination:Observation<PresentDestination>,deadline=Date.now()+5000,signal?:AbortSignal):Promise<Observation<PresentationData>>{
  if(credential&&!signal?.aborted&&deadline>Date.now()&&currentHarness()!==undefined&&currentHarness()!==lastSentHarness){
   await syncHarness(signal);
  }
  if(input.channelMode==='auto'){
   if(signal?.aborted)return {...destination,data:{...destination.data,delivery:{status:'not_delivered',reason:'PRESENTATION_CANCELLED'}}};
   if(deadline<=Date.now())return {...destination,data:{...destination.data,delivery:{status:'not_delivered',reason:'PRESENTATION_EXPIRED'}}};
   const ensureChannel=async():Promise<Observation<PresentationData>|null>=>{
    // Server InteractionBroker is the single authority for sliding channel TTL/expiry;
    // expired/revoked channels return CHANNEL_REVOKED and are replaced in one round-trip below.
    if(!activeChannels.has(input.workspaceId)){
     try{await createChannel(input.workspaceId,signal,deadline);}
     catch(error){
      if(signal?.aborted)return {...destination,data:{...destination.data,delivery:{status:'not_delivered',reason:'PRESENTATION_CANCELLED'}}};
      if(error instanceof Error&&error.message==='PRESENTATION_EXPIRED')return {...destination,data:{...destination.data,delivery:{status:'not_delivered',reason:'PRESENTATION_EXPIRED'}}};
      if(error instanceof Error&&error.message==='PUBLISHER_DENIED')return {...destination,data:{...destination.data,delivery:{status:'not_delivered',reason:'PUBLISHER_DENIED'}}};
      if(error instanceof Error&&error.message==='CHANNEL_UNAVAILABLE')return {...destination,data:{...destination.data,delivery:{status:'not_delivered',reason:'CHANNEL_UNAVAILABLE'}}};
      return {...destination,data:{...destination.data,delivery:{status:'not_delivered',reason:connectionRefused(error,expected)?'PUBLISHER_UNAVAILABLE':'PUBLISHER_UNAVAILABLE'}}};
     }
    }
    return null;
   };
   const allocFailure=await ensureChannel();
   if(allocFailure)return allocFailure;
   let result=await rawPublish(input,destination,deadline,signal);
   // Sleep/wake owner recovery: stale credential detected on publish -> re-register & allocate fresh channel once.
   if(result.data.delivery.status==='not_delivered'&&result.data.delivery.reason==='OWNER_UNAVAILABLE'){
    clearOwnerState();
    const retryFailure=await ensureChannel();
    if(retryFailure)return retryFailure;
    result=await rawPublish(input,destination,deadline,signal);
   }
   // Single-round-trip CHANNEL_REVOKED recovery (DEC-3): keep old channel permanently unusable,
   // clear dead map entry, allocate fresh replacement channelId, return CHANNEL_NOT_OPEN + previousChannelRevoked: true.
   if(result.data.delivery.status==='not_delivered'&&result.data.delivery.reason==='CHANNEL_REVOKED'){
    activeChannels.delete(input.workspaceId);
    if(!signal?.aborted&&deadline>Date.now()){
     try{
      await createChannel(input.workspaceId,signal,deadline);
      const replaced=await rawPublish(input,destination,deadline,signal);
      if(replaced.data.delivery.status==='not_delivered'&&replaced.data.delivery.reason==='CHANNEL_NOT_OPEN'){
       return {
        ...replaced,
        data:{
         ...replaced.data,
         delivery:{...replaced.data.delivery,previousChannelRevoked:true},
        },
       };
      }
      return replaced;
     }catch{
      return result;
     }
    }
    return result;
   }
   if(result.data.delivery.status==='not_delivered'&&result.data.delivery.reason==='CHANNEL_UNAVAILABLE'){
    activeChannels.delete(input.workspaceId);
   }
   return result;
  }
  return rawPublish(input,destination,deadline,signal);
 }

 return {
  call:async(input:Exclude<InteractionRequest,{operation:'register'|'renew'|'close'}>,signal?:AbortSignal)=>{
   await register();signal?.throwIfAborted();
   try{
    return await request(input,signal);
   }catch(error){
    if(error instanceof Error&&error.message==='OWNER_UNAVAILABLE'){
     clearOwnerState();
     if(input.operation==='pages'||input.operation==='prepare'){
      await register();signal?.throwIfAborted();
      return request(input,signal);
     }
    }
    if(input.operation==='prepare'||input.operation==='detach')return {status:'unknown',reason:'INTERACTION_OUTCOME_UNKNOWN'};
    throw error;
   }
  },
  createChannel,
  activeChannel:(workspaceId?:string)=>workspaceId?activeChannels.get(workspaceId):(lastWorkspaceId?activeChannels.get(lastWorkspaceId):activeChannels.values().next().value),
  activeChannels:()=>activeChannels as ReadonlyMap<string,AllocatedChannel>,
  publish,
  syncHarness,
  close:async()=>{closed=true;const currentCred=credential;clearOwnerState();if(currentCred){credential=currentCred;await request({operation:'close'}).catch(()=>{});credential=undefined;}},
 };
}
