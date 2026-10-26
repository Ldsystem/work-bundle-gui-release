import { randomBytes, timingSafeEqual } from 'node:crypto';
import { constants, mkdirSync, chmodSync, lstatSync, openSync, fstatSync, readFileSync, writeFileSync, closeSync, unlinkSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { LivePageBridge } from '../libraries/live-page-bridge.ts';
import { SocketMcpTransport } from '../libraries/socket-transport.ts';
import { presentationClientSchema, presentationDeliverySchema, presentationDataSchema, type PresentationClient, type PresentationInput, type PresentationData, type PresentDestination } from '../shared/presentation.ts';
import type { Observation } from '../shared/contracts.ts';
import type { ObservationFacade } from './facade.ts';
import type { Auth } from './auth.ts';

export const PUBLISH_PATH='/api/presentation/publish';
export function admitPresentation<T>(operation:()=>Promise<T>,deadline:number,signal?:AbortSignal):Promise<T>{if(signal?.aborted)return Promise.reject(new Error('PRESENTATION_CANCELLED'));if(!Number.isFinite(deadline)||deadline<=Date.now())return Promise.reject(new Error('PRESENTATION_EXPIRED'));return new Promise((resolve,reject)=>{const abort=()=>{cleanup();reject(new Error('PRESENTATION_CANCELLED'))};const timer=setTimeout(()=>{cleanup();reject(new Error('PRESENTATION_EXPIRED'))},deadline-Date.now());function cleanup(){clearTimeout(timer);signal?.removeEventListener('abort',abort)}signal?.addEventListener('abort',abort,{once:true});operation().then(value=>{cleanup();resolve(value)},error=>{cleanup();reject(error)})})}
export function presentationDeadline(value:string|string[]|undefined):number {const now=Date.now();if(value===undefined)return now+5000;if(typeof value!=='string'||!/^\d{13}$/.test(value))throw new Error('PRESENTATION_EXPIRED');const deadline=Number(value);if(!Number.isFinite(deadline)||deadline<=now)throw new Error('PRESENTATION_EXPIRED');return Math.min(deadline,now+5000)}
const reasons=new Set(['AUTH_REQUIRED','PAGE_UNAVAILABLE','CLIENT_UNAVAILABLE','CLIENT_AMBIGUOUS','PRESENTATION_EXPIRED','PRESENTATION_CANCELLED','PRESENTATION_SUPERSEDED','TARGET_UNAVAILABLE','WORKSPACE_UNAVAILABLE','RECORD_UNAVAILABLE','CONTENT_UNAVAILABLE','VIEW_UNAVAILABLE','PAGE_REJECTED']);
export function localOrigin(value:string):string {const url=new URL(value);if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||!url.port||Number(url.port)<1||Number(url.port)>65535)throw new Error('ORIGIN_UNAVAILABLE');return url.origin}
const sessionToken=(req:IncomingMessage)=>req.headers.cookie?.split(';').map(part=>part.trim()).find(part=>part.startsWith('wb_session='))?.slice(11);
export function socketRequestAllowed(req:IncomingMessage,auth:Auth):boolean {const host=req.headers.host??'';return /^(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host)&&req.headers.origin==='http://'+host&&req.headers['sec-fetch-site']!=='cross-site'&&!!auth.username(sessionToken(req))}
function privateDirectory(root:string,create=false){if(create){mkdirSync(root,{recursive:true,mode:0o700});const stat=lstatSync(root);if(stat.isSymbolicLink()||!stat.isDirectory()||stat.uid!==process.getuid?.())throw new Error('PUBLISHER_UNAVAILABLE');chmodSync(root,0o700)}const stat=lstatSync(root);if(stat.isSymbolicLink()||!stat.isDirectory()||(stat.mode&0o077)!==0||stat.uid!==process.getuid?.())throw new Error('PUBLISHER_UNAVAILABLE')}
function locator(root:string,origin:string){return join(root,'presentation-'+new URL(localOrigin(origin)).port+'.json')}
/** The private HTTP target is one numeric loopback address: refused connect sent no HTTP request. */
function connectionRefused(error:unknown,origin:string):boolean {const cause=error instanceof Error?(error as Error&{cause?:unknown}).cause:undefined;if(!cause||typeof cause!=='object')return false;const failure=cause as {code?:unknown;syscall?:unknown;address?:unknown;port?:unknown};return failure.code==='ECONNREFUSED'&&failure.syscall==='connect'&&failure.address==='127.0.0.1'&&failure.port===Number(new URL(origin).port)}
function readLocator(root:string,origin:string,instanceId:string):{origin:string;instance_id:string;capability:string}{privateDirectory(root);const path=locator(root,origin);const before=lstatSync(path);if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>1024||(before.mode&0o077)!==0||before.uid!==process.getuid?.())throw new Error('PUBLISHER_UNAVAILABLE');const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const after=fstatSync(fd);if(after.ino!==before.ino||after.dev!==before.dev)throw new Error('PUBLISHER_UNAVAILABLE');const data=JSON.parse(readFileSync(fd,'utf8'));if(data.instance_id!==instanceId||data.origin!==localOrigin(origin)||typeof data.capability!=='string'||!/^[a-f0-9]{64}$/.test(data.capability)||Object.keys(data).length!==3)throw new Error('PUBLISHER_UNAVAILABLE');return data}finally{closeSync(fd)}}
function writeLocator(root:string,origin:string,capability:string,instanceId:string){privateDirectory(root,true);const path=locator(root,origin),temporary=join(root,'.presentation-'+randomBytes(12).toString('hex')+'.tmp');try{try{const current=lstatSync(path);if(current.isSymbolicLink()||!current.isFile()||current.nlink!==1||current.uid!==process.getuid?.())throw new Error('PUBLISHER_UNAVAILABLE')}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}const fd=openSync(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{writeFileSync(fd,JSON.stringify({origin,instance_id:instanceId,capability}))}finally{closeSync(fd)}renameSync(temporary,path);return path}finally{try{unlinkSync(temporary)}catch{}}}

/** The capability never enters browser state, URLs, logs, or returned observations. */
export function attachPresentation(server:HttpServer,auth:Auth,facade:ObservationFacade,stateRoot:string,instanceId='fixture-instance'){
 const capability=randomBytes(32).toString('hex');let publishedOrigin:string|undefined,capabilityPath:string|undefined;let disposed=false;
 const tokens=new Map<string,string>();const summaries=new Map<string,PresentationClient|null>();
 const io=new Server(server,{transports:['websocket'],maxHttpBufferSize:16384,serveClient:false,allowRequest:(req,done)=>done(null,socketRequestAllowed(req,auth))});
 const connectionAuthenticated=({clientId}:{clientId:string})=>!!auth.username(tokens.get(clientId))&&!!io.sockets.sockets.get(clientId)?.connected;
 const bridge=new LivePageBridge<PresentationClient|null>({authenticateConnection:connectionAuthenticated,eligible:page=>!!page.summary&&connectionAuthenticated(page)});
 io.use((socket,next)=>socketRequestAllowed(socket.request,auth)?next():next(new Error('AUTH_REQUIRED')));
 io.on('connection',socket=>{const clientId=socket.id;tokens.set(clientId,sessionToken(socket.request)!);summaries.set(clientId,null);
  socket.on('presentation:state',(value:unknown)=>{if(!auth.username(tokens.get(clientId))){socket.disconnect(true);return}if(value===null){summaries.set(clientId,null);bridge.update(clientId,null);return}const parsed=presentationClientSchema.omit({clientId:true}).safeParse(value);if(parsed.success){const summary={clientId,...parsed.data};summaries.set(clientId,summary);bridge.update(clientId,summary)}});
  socket.on('disconnect',()=>{tokens.delete(clientId);summaries.delete(clientId);void bridge.disconnect(clientId)});
  const transport=new SocketMcpTransport(socket,{authorizeMessage:()=>!!auth.username(tokens.get(clientId))});
  socket.emit('presentation:ready',{clientId});void bridge.connect({clientId,summary:null,transport}).then(()=>bridge.update(clientId,summaries.get(clientId)??null)).catch(()=>socket.disconnect(true));
 });
 const expire=setInterval(()=>{for(const [clientId,token] of tokens)if(!auth.username(token))io.sockets.sockets.get(clientId)?.disconnect(true)},250);expire.unref();
 server.once('listening',()=>{const address=server.address();if(!address||typeof address==='string')return;publishedOrigin='http://127.0.0.1:'+address.port;capabilityPath=writeLocator(stateRoot,publishedOrigin,capability,instanceId)});
 function authorized(req:IncomingMessage){const value=req.headers.authorization;if(typeof value!=='string'||!/^Bearer [a-f0-9]{64}$/.test(value))return false;return timingSafeEqual(Buffer.from(value.slice(7),'hex'),Buffer.from(capability,'hex'))}
 async function present(input:PresentationInput,deadline=Date.now()+5000,signal?:AbortSignal):Promise<Observation<PresentationData>>{
  const remaining=()=>Math.max(0,deadline-Date.now());
  if(!Number.isFinite(deadline)||remaining()<=0)throw new Error('PRESENTATION_EXPIRED');
  const destination=await admitPresentation(()=>facade.presentDestination(input.workspaceId,input.view,{recordKey:input.recordKey,contentRef:input.contentRef,repositoryId:input.repositoryId,itemKey:input.itemKey,commit:input.commit,path:input.path},publishedOrigin!,signal),deadline,signal);
  const result=(delivery:PresentationData['delivery'],choices?:PresentationClient[])=>({...destination,data:{...destination.data,delivery,...(choices?{clients:choices}:{})}});
  if(signal?.aborted||remaining()<=0)return result({status:'not_delivered',reason:signal?.aborted?'PRESENTATION_CANCELLED':'PRESENTATION_EXPIRED'});
  let clients:PresentationClient[];
  try{clients=(await admitPresentation(()=>bridge.listEligible(),deadline,signal)).map(page=>page.summary!).slice(0,100)}catch{return result({status:'not_delivered',reason:signal?.aborted?'PRESENTATION_CANCELLED':'PRESENTATION_EXPIRED'})}
  const target=input.clientId?clients.find(page=>page.clientId===input.clientId):clients.length===1?clients[0]:undefined;
  if(!target)return result({status:'not_delivered',reason:input.clientId?'CLIENT_UNAVAILABLE':clients.length>1?'CLIENT_AMBIGUOUS':'PAGE_UNAVAILABLE'},clients.length>1&&!input.clientId?clients:undefined);
  if(signal?.aborted||remaining()<=0)return result({status:'not_delivered',reason:signal?.aborted?'PRESENTATION_CANCELLED':'PRESENTATION_EXPIRED'});
  const call=await bridge.call(target.clientId,'wb_gui_apply_presentation',destination.data.selection,{deadlineMs:Math.min(5000,remaining()),signal});
  if(call.status!=='completed')return result({status:call.status,reason:call.status==='unknown'?'APPLICATION_UNKNOWN':call.status==='rejected'?'PAGE_REJECTED':'CLIENT_UNAVAILABLE',clientId:target.clientId});
  const parsed=presentationDeliverySchema.safeParse(call.result?.structuredContent);if(!parsed.success||!['applied','rejected'].includes(parsed.data.status))return result({status:'unknown',reason:'APPLICATION_UNKNOWN',clientId:target.clientId});
  return result({status:parsed.data.status,clientId:target.clientId,...(parsed.data.reason?{reason:reasons.has(parsed.data.reason)?parsed.data.reason:'PAGE_REJECTED'}:{})});
 }
 function logout(token:string|undefined){for(const [clientId,current] of tokens)if(current===token)io.sockets.sockets.get(clientId)?.disconnect(true)}
 async function close(){if(disposed)return;disposed=true;clearInterval(expire);await bridge.dispose();await new Promise<void>(resolve=>io.close(()=>resolve()));if(capabilityPath&&publishedOrigin)try{if(readLocator(stateRoot,publishedOrigin,instanceId).capability===capability)unlinkSync(capabilityPath)}catch{}}
 return {authorized,present,logout,close};
}

export function createPresentationPublisher(stateRoot:string,origin:string,instanceId='fixture-instance'){const expected='http://127.0.0.1:'+new URL(localOrigin(origin)).port;return async(input:PresentationInput,destination:Observation<PresentDestination>,deadline=Date.now()+5000,signal?:AbortSignal):Promise<Observation<PresentationData>>=>{
 const fallback=(reason:string)=>({...destination,data:{...destination.data,delivery:{status:'not_delivered' as const,reason}}});
 let capability:string;try{capability=readLocator(stateRoot,expected,instanceId).capability}catch{return fallback('PUBLISHER_UNAVAILABLE')}
 const remaining=deadline-Date.now();if(signal?.aborted)return fallback('PRESENTATION_CANCELLED');if(remaining<=0)return fallback('PRESENTATION_EXPIRED');
 try{const response=await fetch(expected+PUBLISH_PATH,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+capability,'X-WB-Presentation-Deadline':String(deadline)},body:JSON.stringify(input),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(remaining)]):AbortSignal.timeout(remaining)});if(!response.ok){if(response.status===403||response.status===400)return fallback(response.status===403?'PUBLISHER_DENIED':'PUBLISHER_UNAVAILABLE');throw new Error('APPLICATION_UNKNOWN')}const output=await response.json();const parsed=presentationDataSchema.safeParse(output.data);if(!parsed.success)throw new Error('APPLICATION_UNKNOWN');return {...destination,data:{...destination.data,delivery:parsed.data.delivery,...(parsed.data.clients?{clients:parsed.data.clients}:{})}}}catch(error){if(connectionRefused(error,expected))return fallback('PUBLISHER_UNAVAILABLE');return {...destination,data:{...destination.data,delivery:{status:'unknown',reason:'APPLICATION_UNKNOWN'}}}}
 }}
