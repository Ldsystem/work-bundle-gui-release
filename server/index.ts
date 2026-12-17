import { flowQuerySchema } from '../shared/semantic-flows.ts';
import { parseObservation } from '../shared/observation.ts';
import { parseRepositoryQuery, repositoryReasons } from '../shared/repository.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';
import { Auth, PRESENT_SESSION_TTL_MS, SESSION_COOKIE_MAX_AGE_SECONDS } from './auth.ts';
import { type ReaderOptions } from './registry.ts';
import { ObservationFacade } from './facade.ts';
import {
 attachPresentation,
 cookieValue,
 DOCUMENT_REF_HEADER,
 PUBLISH_PATH,
 INTERACTION_PATH,
 CHANNEL_PATH,
 presentationDeadline,
 publishBodySchema,
 type HarnessResolution,
} from './presentation.ts';
import { CHANNEL_BOOT_PROOF_META, parseChannelPath } from '../shared/interaction.ts';
import { runtimeIdentitySchema, RUNTIME_IDENTITY_PATH } from '../shared/runtime.ts';
import { startRuntime, runtimeContextFromLaunch, inheritedLaunchContext, reportInheritedFailure, isDetachedLaunch, STARTUP_GRANT_REQUIRED } from './runtime.ts';
import { stateRootFromModule } from './state-paths.ts';
import { windowsPrivateState } from './windows-private-state.ts';
import { invocationRange } from '../shared/invocation-range.ts';
import { LIVE_TRACE_GRANT_FLAG, liveExecutionQueryParamsSchema } from '../shared/live-execution.ts';
import { decodeSelectionQuery, encodeSelectionQuery, isNonSensitiveView, workspaceIdSchema } from '../shared/navigation.ts';
import { LiveExecutionRegistry, type LiveExecutionAdapter } from './live-execution.ts';
import { AgyLiveExecutionAdapter } from './adapters/agy-live-adapter.ts';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const SAFE_PUBLISH_ERRORS=new Set([
 'OWNER_UNAVAILABLE',
 'PRESENTATION_EXPIRED',
 'PRESENTATION_CANCELLED',
 'WORKSPACE_UNAVAILABLE',
 'RECORD_UNAVAILABLE',
 'CONTENT_UNAVAILABLE',
 'VIEW_UNAVAILABLE',
 'TARGET_UNAVAILABLE',
]);

function injectChannelBootProof(html:Buffer,bootProof:string|null):Buffer {
 if(!bootProof)return html;
 const text=html.toString('utf8');
 const meta=`<meta name="${CHANNEL_BOOT_PROOF_META}" content="${bootProof}">`;
 const idx=text.search(/<\/head>/i);
 if(idx>=0)return Buffer.from(text.slice(0,idx)+meta+text.slice(idx),'utf8');
 return Buffer.from(meta+text,'utf8');
}

export function parseServerCliArgs(args:readonly string[]):{ok:true;liveTrace:boolean}|{ok:false;reason:string} {
 if(!args.includes('--grant-local-start'))return {ok:false,reason:STARTUP_GRANT_REQUIRED};
 let startCount=0,liveTraceCount=0;
 for(const arg of args){
  if(arg==='--grant-local-start')startCount+=1;
  else if(arg===LIVE_TRACE_GRANT_FLAG)liveTraceCount+=1;
  else return {ok:false,reason:'INVALID_ARGUMENTS'};
 }
 if(startCount!==1||liveTraceCount>1)return {ok:false,reason:'INVALID_ARGUMENTS'};
 return {ok:true,liveTrace:liveTraceCount===1};
}

export function createApp(options:ReaderOptions&{statePath?:string;clock?:()=>number;presentationStateRoot?:string;runtimeInstanceId?:string;watchDebounceMs?:number;reloadGraceMs?:number;liveTrace?:boolean;liveExecutionAdapters?:readonly LiveExecutionAdapter[];liveTraceBrainRoot?:string}={}) {
 const statePath=options.statePath??join(stateRootFromModule(import.meta.url),'gui.sqlite3');
 if(process.platform==='win32')windowsPrivateState(dirname(statePath),true,['','-journal','-wal','-shm'].map(suffix=>basename(statePath)+suffix));
 const runtimeInstanceId=options.runtimeInstanceId??'fixture-instance';
 const auth=new Auth(statePath,options.clock);const facade=new ObservationFacade(options);const reader=facade.reader;
 const liveTraceEnabled=options.liveTrace===true;
 const liveExecution=new LiveExecutionRegistry({
  liveTraceEnabled,
  adapters:liveTraceEnabled?(options.liveExecutionAdapters??[new AgyLiveExecutionAdapter({...(options.liveTraceBrainRoot?{brainRoot:options.liveTraceBrainRoot}:{}),clock:options.clock})]):[],
  clock:options.clock,
 });
 const json=(res:ServerResponse,status:number,data:unknown)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data))};
 const requireFullScope=(res:ServerResponse)=>json(res,401,{error:'AUTH_REQUIRED',scopeRequired:'full'});
 async function body(req:IncomingMessage):Promise<any>{if(!req.headers['content-type']?.startsWith('application/json'))throw new Error('JSON_REQUIRED');const chunks:Buffer[]=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>16384)throw new Error('BODY_LIMIT');chunks.push(chunk)}return JSON.parse(Buffer.concat(chunks).toString())}

 const server=createServer(async(req,res)=>{try{
  const host=req.headers.host??'';
  if(!/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host)){json(res,403,{error:'LOCAL_HOST_REQUIRED'});return}
  if(req.headers.origin&&req.headers.origin!=='http://'+host){json(res,403,{error:'ORIGIN_DENIED'});return}
  if(req.headers['sec-fetch-site']==='cross-site'){json(res,403,{error:'ORIGIN_DENIED'});return}
  const url=new URL(req.url??'/','http://'+host);const path=url.pathname;

  if(path===RUNTIME_IDENTITY_PATH){
   if(req.method!=='GET'){json(res,405,{error:'METHOD_NOT_ALLOWED'});return}
   json(res,200,runtimeIdentitySchema.parse({schema_version:1,pid:process.pid,instance_id:runtimeInstanceId}));
   return;
  }

  const fullToken=cookieValue(req,'wb_session');
  const presentToken=cookieValue(req,'wb_present_session');
  const user=auth.username(fullToken);
  let presentSess=!user?auth.presentationSession(presentToken,runtimeInstanceId):null;
  if(presentSess&&!presentation.isChannelLive(presentSess.channelId)){
   auth.revokePresentationSession(presentToken);
   presentSess=null;
  }

  if(path===INTERACTION_PATH){
   if(req.method!=='POST'){json(res,405,{error:'METHOD_NOT_ALLOWED'});return}
   if(!presentation.authorized(req)){json(res,403,{error:'PUBLISHER_DENIED'});return}
   const cancellation=new AbortController(),cancel=()=>cancellation.abort(),disconnected=()=>{if(!res.writableEnded)cancel();};
   req.once('aborted',cancel);res.once('close',disconnected);
   try{
    const input=await body(req);cancellation.signal.throwIfAborted();
    const result=await presentation.interact(input,typeof req.headers['x-wb-interaction-owner']==='string'?req.headers['x-wb-interaction-owner']:'',cancellation.signal);
    if(!cancellation.signal.aborted&&!res.destroyed)json(res,200,result);
   }catch(error){
    if(!cancellation.signal.aborted&&!res.destroyed){
     const code=error instanceof Error&&error.message==='OWNER_UNAVAILABLE'?'OWNER_UNAVAILABLE':'INTERACTION_UNAVAILABLE';
     json(res,400,{error:code});
    }
   }finally{req.off('aborted',cancel);res.off('close',disconnected);}
   return;
  }

  if(path===CHANNEL_PATH){
   if(req.method!=='POST'){json(res,405,{error:'METHOD_NOT_ALLOWED'});return}
   if(!presentation.authorized(req)){json(res,403,{error:'PUBLISHER_DENIED'});return}
   const cancellation=new AbortController(),cancel=()=>cancellation.abort(),disconnected=()=>{if(!res.writableEnded)cancel();};
   req.once('aborted',cancel);res.once('close',disconnected);
   try{
    const input=await body(req);cancellation.signal.throwIfAborted();
    const result=await presentation.createChannel(input,typeof req.headers['x-wb-interaction-owner']==='string'?req.headers['x-wb-interaction-owner']:'',cancellation.signal);
    if(!cancellation.signal.aborted&&!res.destroyed)json(res,200,result);
   }catch(error){
    if(!cancellation.signal.aborted&&!res.destroyed){
     const code=error instanceof Error&&error.message==='OWNER_UNAVAILABLE'?'OWNER_UNAVAILABLE':'CHANNEL_UNAVAILABLE';
     json(res,400,{error:code});
    }
   }finally{req.off('aborted',cancel);res.off('close',disconnected);}
   return;
  }

  if(path===PUBLISH_PATH){
   if(req.method!=='POST'){json(res,405,{error:'METHOD_NOT_ALLOWED'});return}
   if(!presentation.authorized(req)){json(res,403,{error:'PUBLISHER_DENIED'});return}
   const parsed=publishBodySchema.safeParse(await body(req));
   if(!parsed.success){json(res,400,{error:'INVALID_ARGUMENTS'});return}
   const payload='input' in parsed.data?parsed.data:{input:parsed.data,admittedSelection:undefined};
   const cancellation=new AbortController();const cancel=()=>cancellation.abort();const disconnected=()=>{if(!res.writableEnded)cancel()};
   req.once('aborted',cancel);res.once('close',disconnected);
   try{
    json(
     res,
     200,
     await presentation.present(
      payload.input,
      presentationDeadline(req.headers['x-wb-presentation-deadline']),
      cancellation.signal,
      typeof req.headers['x-wb-interaction-owner']==='string'?req.headers['x-wb-interaction-owner']:'',
      typeof req.headers['x-wb-presentation-channel']==='string'?req.headers['x-wb-presentation-channel']:'',
      payload.admittedSelection,
     ),
    );
   }catch(error){
    if(!res.destroyed){
     const code=error instanceof Error&&SAFE_PUBLISH_ERRORS.has(error.message)?error.message:'TARGET_UNAVAILABLE';
     json(res,400,{error:code});
    }
   }finally{req.off('aborted',cancel);res.off('close',disconnected)}
   return;
  }

  if(path==='/api/session'&&req.method==='GET'){
   if(user){
    json(res,200,{authenticated:true,authScope:'full',username:user,setupRequired:auth.setupRequired()});
   }else if(presentSess){
    json(res,200,{authenticated:true,authScope:'presentation',scopedWorkspaceId:presentSess.workspaceId,scopedChannelId:presentSess.channelId,setupRequired:auth.setupRequired()});
   }else{
    json(res,200,{authenticated:false,setupRequired:auth.setupRequired()});
   }
   return;
  }

  if(['/api/auth/setup','/api/auth/login'].includes(path)&&req.method==='POST'){
   const input=await body(req);
   if(typeof input.username!=='string'||typeof input.password!=='string'||input.password.length>1024){json(res,400,{error:'INVALID_ACCOUNT_INPUT'});return}
   if(path.endsWith('setup')){
    if(!auth.setupRequired()){json(res,409,{error:'ACCOUNT_EXISTS'});return}
    auth.create(input.username,input.password);
   }
   const session=auth.login(input.username,input.password);
   if(!session){json(res,401,{error:'INVALID_LOGIN'});return}
   if(presentToken)auth.revokePresentationSession(presentToken);
   res.setHeader('Set-Cookie',[
    `wb_session=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_COOKIE_MAX_AGE_SECONDS}`,
    'wb_present_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
   ]);
   json(res,200,{authenticated:true,authScope:'full',username:input.username,setupRequired:false});
   return;
  }

  if(path.startsWith('/api/')){
   if(!user&&!presentSess){json(res,401,{error:'AUTH_REQUIRED'});return}

   if(path==='/api/auth/logout'&&req.method==='POST'){
    auth.logout(fullToken);
    auth.revokePresentationSession(presentToken);
    presentation.logout(fullToken,presentToken);
    res.setHeader('Set-Cookie',[
     'wb_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
     'wb_present_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
    ]);
    json(res,200,{authenticated:false,setupRequired:auth.setupRequired()});
    return;
   }

   if(user){
    const touched=auth.touchSession(fullToken);
    if(touched?.extended&&fullToken){
     res.setHeader('Set-Cookie',`wb_session=${fullToken}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${touched.maxAgeSeconds}`);
    }
   }

   const isScopedPresentation=!user&&!!presentSess;
   const requestHarness=():HarnessResolution=>presentation.resolveHarnessForRequest(
    isScopedPresentation
     ?{scope:'presentation',presentChannelId:presentSess!.channelId}
     :{scope:'full',fullToken:fullToken??''},
    req.headers[DOCUMENT_REF_HEADER],
   );

   if(path==='/api/flow'&&req.method==='GET'){
    if(isScopedPresentation&&url.searchParams.get('workspaceId')!==presentSess!.workspaceId){requireFullScope(res);return}
    const cancellation=new AbortController();const cancel=()=>{if(!res.writableEnded)cancellation.abort()};req.once('aborted',cancel);res.once('close',cancel);
    try{
     const entries=[...url.searchParams];if(new Set(entries.map(([k])=>k)).size!==entries.length)throw Error();
     const query:Record<string,unknown>=Object.fromEntries(entries);
     for(const key of ['depth','limit','maxNodes','maxRelations','maxBytes'])if(query[key]!==undefined){if(typeof query[key]!=='string'||!/^\d+$/.test(query[key]))throw Error();query[key]=Number(query[key]);}
     const parsedFlow=flowQuerySchema.parse(query);
     if(isScopedPresentation&&parsedFlow.workspaceId!==presentSess!.workspaceId){requireFullScope(res);return}
     const result=await facade.getFlow(parsedFlow,cancellation.signal);
     if(!cancellation.signal.aborted&&!res.destroyed)json(res,200,result);
    }catch{if(!res.destroyed)json(res,400,{error:'FLOW_UNAVAILABLE'})}
    finally{req.off('aborted',cancel);res.off('close',cancel)}
    return;
   }

   if(path==='/api/snapshot'&&req.method==='GET'){
    let query;
    try{query=parseObservation(url.searchParams);}
    catch{json(res,400,{error:'INVALID_OBSERVATION'});return}
    if(isScopedPresentation){
     if(!query||query.view!=='workspace'||query.workspaceId!==presentSess!.workspaceId||!isNonSensitiveView(query.operation)){
      requireFullScope(res);
      return;
     }
     try{json(res,200,await facade.observe(query,{scopedWorkspaceId:presentSess!.workspaceId,harness:requestHarness()}));}
     catch{json(res,400,{error:'INVALID_OBSERVATION'});}
     return;
    }
    try{const harness=requestHarness();json(res,200,query?await facade.observe(query,{harness}):await facade.snapshot(undefined,{harness}))}
    catch{json(res,400,{error:'INVALID_OBSERVATION'})}
    return;
   }

   if((path.startsWith('/api/sprint-policy/')||path.startsWith('/api/sprint-history/'))&&req.method==='GET'){
    const match=/^\/api\/(sprint-policy|sprint-history)\/([^/]+)$/.exec(path);
    if(!match){json(res,404,{error:'WORKSPACE_UNAVAILABLE'});return}
    let workspaceId:string;
    try{workspaceId=decodeURIComponent(match[2])}catch{json(res,400,{error:'SPRINT_READ_UNAVAILABLE'});return}
    if(isScopedPresentation&&workspaceId!==presentSess!.workspaceId){requireFullScope(res);return}
    const cancellation=new AbortController();const cancel=()=>{if(!res.writableEnded)cancellation.abort()};req.once('aborted',cancel);res.once('close',cancel);
    try{
     if(match[1]==='sprint-policy'){if(url.search)throw new Error('INVALID_ARGUMENTS');json(res,200,await facade.getSprintPolicy(workspaceId,cancellation.signal))}
     else{
      const entries=[...url.searchParams];if(new Set(entries.map(([k])=>k)).size!==entries.length)throw new Error('INVALID_ARGUMENTS');
      const query=Object.fromEntries(entries);
      if(query.limit!==undefined){if(!/^[0-9]+$/.test(query.limit))throw new Error('INVALID_ARGUMENTS');(query as Record<string,unknown>).limit=Number(query.limit)}
      json(res,200,await facade.getSprintHistory(workspaceId,query,cancellation.signal));
     }
    }catch{if(!res.destroyed)json(res,400,{error:'SPRINT_READ_UNAVAILABLE'})}
    finally{req.off('aborted',cancel);res.off('close',cancel)}
    return;
   }

   if(path.startsWith('/api/record/')&&req.method==='GET'){
    const match=/^\/api\/record\/([^/]+)\/([a-f0-9]{64})$/.exec(path);
    if(!match){json(res,404,{error:'RECORD_UNAVAILABLE'});return}
    let workspaceId:string;
    try{workspaceId=decodeURIComponent(match[1])}catch{json(res,404,{error:'RECORD_UNAVAILABLE'});return}
    if(isScopedPresentation&&workspaceId!==presentSess!.workspaceId){requireFullScope(res);return}
    try{
     const result=await facade.getRecord(workspaceId,match[2],{useScopedCache:true,harness:requestHarness()});
     if(isScopedPresentation&&result.data.record.collection==='defects'){
      requireFullScope(res);
      return;
     }
     json(res,200,result);
    }catch{json(res,404,{error:'RECORD_UNAVAILABLE'})}
    return;
   }

   if(path.startsWith('/api/content/')&&req.method==='GET'){
    const requestedWs=url.searchParams.get('workspaceId')??undefined;
    if(isScopedPresentation&&requestedWs!==presentSess!.workspaceId){requireFullScope(res);return}
    const ref=path.slice(13);
    if(!/^[a-f0-9]{32}$/.test(ref)){json(res,404,{error:'CONTENT_UNAVAILABLE'});return}
    try{
     json(res,200,await facade.browserContent(ref,requestedWs,{...(isScopedPresentation?{excludeSensitive:true}:{}),useScopedCache:true,harness:requestHarness()}));
    }catch{json(res,404,{error:'CONTENT_UNAVAILABLE'})}
    return;
   }

   // All remaining API routes require full wb_session (strict Layer 2 isolation).
   if(isScopedPresentation){requireFullScope(res);return}

   if(path.startsWith('/api/storage/')&&req.method==='GET'){
    const match=/^\/api\/storage\/([^/]+)$/.exec(path);if(!match){json(res,404,{error:'WORKSPACE_UNAVAILABLE'});return}if(url.search){json(res,400,{error:'INVALID_ARGUMENTS'});return}
    const cancellation=new AbortController(),cancel=()=>{if(!res.writableEnded)cancellation.abort()};req.once('aborted',cancel);res.once('close',cancel);
    try{const value=await facade.getStorage(decodeURIComponent(match[1]),cancellation.signal);if(!cancellation.signal.aborted&&!res.destroyed)json(res,200,value)}catch{if(!cancellation.signal.aborted&&!res.destroyed)json(res,404,{error:'STORAGE_UNAVAILABLE'})}finally{req.off('aborted',cancel);res.off('close',cancel)}
    return;
   }

   if(path.startsWith('/api/remote/')&&req.method==='GET'){
    const match=/^\/api\/remote\/([^/]+)$/.exec(path);if(!match){json(res,404,{error:'WORKSPACE_UNAVAILABLE'});return}if(url.search){json(res,400,{error:'INVALID_ARGUMENTS'});return}
    let workspaceId:string;try{workspaceId=decodeURIComponent(match[1])}catch{json(res,400,{error:'INVALID_ARGUMENTS'});return}
    if(!workspaceIdSchema.safeParse(workspaceId).success){json(res,404,{error:'WORKSPACE_UNAVAILABLE'});return}
    const cancellation=new AbortController(),cancel=()=>{if(!res.writableEnded)cancellation.abort()};req.once('aborted',cancel);res.once('close',cancel);
    try{const value=await facade.getRemoteStatus(workspaceId,cancellation.signal);if(!cancellation.signal.aborted&&!res.destroyed)json(res,200,value)}catch{if(!cancellation.signal.aborted&&!res.destroyed)json(res,404,{error:'WORKSPACE_UNAVAILABLE'})}finally{req.off('aborted',cancel);res.off('close',cancel)}
    return;
   }

   if(path.startsWith('/api/execution-live/')&&req.method==='GET'){
    const match=/^\/api\/execution-live\/([^/]+)$/.exec(path);if(!match){json(res,404,{error:'WORKSPACE_UNAVAILABLE'});return}
    let workspaceId:string;try{workspaceId=decodeURIComponent(match[1])}catch{json(res,400,{error:'INVALID_ARGUMENTS'});return}
    if(!workspaceIdSchema.safeParse(workspaceId).success){json(res,404,{error:'WORKSPACE_UNAVAILABLE'});return}
    const entries=[...url.searchParams];if(new Set(entries.map(([k])=>k)).size!==entries.length){json(res,400,{error:'INVALID_ARGUMENTS'});return}
    const rawQuery:Record<string,unknown>=Object.fromEntries(entries);
    if(rawQuery.maxSteps!==undefined){if(typeof rawQuery.maxSteps!=='string'||!/^[0-9]+$/.test(rawQuery.maxSteps)){json(res,400,{error:'INVALID_ARGUMENTS'});return}rawQuery.maxSteps=Number(rawQuery.maxSteps)}
    const parsedQuery=liveExecutionQueryParamsSchema.safeParse(rawQuery);if(!parsedQuery.success){json(res,400,{error:'INVALID_ARGUMENTS'});return}
    const cancellation=new AbortController(),cancel=()=>{if(!res.writableEnded)cancellation.abort()};req.once('aborted',cancel);res.once('close',cancel);
    try{
     const admittedSnapshot=await reader.snapshot(workspaceId,'registry');
     const admittedWorkspace=admittedSnapshot.workspaces.find(w=>w.id===workspaceId&&w.available);
     const workspaceRoot=admittedWorkspace?reader.workspaceRoot(workspaceId,admittedSnapshot):undefined;
     if(!admittedWorkspace||!workspaceRoot){if(!cancellation.signal.aborted&&!res.destroyed)json(res,404,{error:'WORKSPACE_UNAVAILABLE'});return}
     const result=await liveExecution.observe({workspaceId,workspaceRoot,workspaceSlug:admittedWorkspace.slug,...parsedQuery.data,signal:cancellation.signal});
     if(!cancellation.signal.aborted&&!res.destroyed)json(res,200,result);
    }catch{if(!cancellation.signal.aborted&&!res.destroyed)json(res,404,{error:'WORKSPACE_UNAVAILABLE'})}
    finally{req.off('aborted',cancel);res.off('close',cancel)}
    return;
   }

   if(path==='/api/repository'&&req.method==='GET'){
    const cancellation=new AbortController();const cancel=()=>{if(!res.writableEnded)cancellation.abort()};req.once('aborted',cancel);res.once('close',cancel);
    try{const query=parseRepositoryQuery(url.searchParams);const data=await facade.getRepository(query,cancellation.signal);if(!cancellation.signal.aborted&&!res.destroyed)json(res,200,data)}
    catch(error){if(!cancellation.signal.aborted&&!res.destroyed){const code=error instanceof Error&&(repositoryReasons as readonly string[]).includes(error.message)?error.message:'INVALID_REPOSITORY_QUERY';json(res,code==='WORKSPACE_UNAVAILABLE'||code==='REPOSITORY_UNAVAILABLE'?404:400,{error:code})}}
    finally{req.off('aborted',cancel);res.off('close',cancel)}
    return;
   }

   if(path==='/api/invocations'&&req.method==='GET'){
    let range;try{const keys=[...url.searchParams.keys()];if(keys.length!==2||!keys.includes('from')||!keys.includes('to'))throw new Error('INVALID_RANGE');range=invocationRange(url.searchParams.get('from'),url.searchParams.get('to'))}catch{json(res,400,{error:'INVALID_RANGE'});return}
    const cancellation=new AbortController();const cancel=()=>{if(!res.writableEnded)cancellation.abort()};req.once('aborted',cancel);res.once('close',cancel);
    try{const data=await facade.browserInvocations(range,cancellation.signal);if(!cancellation.signal.aborted&&!res.destroyed)json(res,200,data)}finally{req.off('aborted',cancel);res.off('close',cancel)}
    return;
   }

   if(path.startsWith('/api/git/')&&req.method==='GET'){
    const match=/^\/api\/git\/([a-f0-9]{32})\/(history|revision|diff)$/.exec(path);if(!match){json(res,404,{error:'HISTORY_UNAVAILABLE'});return}
    try{const data=await facade.browserGit(match[1],{operation:match[2] as 'history'|'revision'|'diff',commit:url.searchParams.get('commit')??undefined,from:url.searchParams.get('from')??undefined,to:url.searchParams.get('to')??undefined},url.searchParams.get('workspaceId')??undefined);json(res,200,data)}catch{json(res,404,{error:'HISTORY_UNAVAILABLE'})}
    return;
   }

   if(path==='/api/preferences'){
    if(req.method==='GET'){json(res,200,auth.preferences(user!));return}
    if(req.method==='PUT'){const value=await body(req);const prefs:Record<string,string>={};for(const key of ['workspaceId','operation'])if(typeof value[key]==='string'&&value[key].length<128)prefs[key]=value[key];auth.savePreferences(user!,prefs);json(res,200,prefs);return}
   }

   json(res,404,{error:'NOT_FOUND'});
   return;
  }

  if(req.method!=='GET'){json(res,405,{error:'METHOD_NOT_ALLOWED'});return}
  const channelId=parseChannelPath(path);
  const isChannelRoute=channelId!==null;
  if(path.startsWith('/p/')&&!isChannelRoute){json(res,404,{error:'NOT_FOUND'});return}

  // Layer 2: Atomically burn single-use ?ticket=... on first GET /p/:channelId via 302 redirect
  // to clean /p/:channelId?<allowlisted-qs> with Cache-Control: no-store & Referrer-Policy: no-referrer.
  if(isChannelRoute&&url.searchParams.has('ticket')){
   const ticket=url.searchParams.get('ticket')??'';
   const stripped=new URLSearchParams(url.searchParams);
   stripped.delete('ticket');
   const parsedSelection=decodeSelectionQuery(stripped);
   const channelInfo=presentation.getChannelInfo(channelId);
   const effectiveSelection=parsedSelection??channelInfo?.pendingSelection??null;
   const cleanQuery=effectiveSelection?encodeSelectionQuery(effectiveSelection):'';
   const location='/p/'+channelId+cleanQuery;
   const redeemed=presentation.isChannelLive(channelId)
    ? auth.redeemPresentationTicket(ticket,channelId,runtimeInstanceId)
    : null;
   const headers:Record<string,string|string[]>={
    Location:location,
    'Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',
   };
   // Never downgrade an existing full wb_session, and clean up the unused presentation session immediately.
   if(redeemed){
    if(!user){
     headers['Set-Cookie']=`wb_present_session=${redeemed.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(PRESENT_SESSION_TTL_MS/1000)}`;
    }else{
     auth.revokePresentationSession(redeemed.token);
    }
   }
   res.writeHead(302,headers);
   res.end();
   return;
  }

  const file=path==='/'||isChannelRoute?'index.html':path.slice(1);
  if(file.includes('..')||file.includes('\\')||file.startsWith('.')||!/^[-a-zA-Z0-9_/.]+$/.test(file)){json(res,404,{error:'NOT_FOUND'});return}
  try{
   let content=await readFile(join(root,'dist',file));
   const ext=file.split('.').pop();
   if(isChannelRoute&&file==='index.html'){
    const bootProof=presentation.issueChannelBootProof(channelId);
    content=injectChannelBootProof(content,bootProof);
   }
   res.writeHead(200,{
    'Content-Type':ext==='js'?'text/javascript':ext==='css'?'text/css':ext==='svg'?'image/svg+xml':'text/html; charset=utf-8',
    ...(isChannelRoute?{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}:{}),
    'X-Content-Type-Options':'nosniff',
   });
   res.end(content);
  }catch{json(res,404,{error:'WEB_BUILD_UNAVAILABLE'})}
 }catch{json(res,400,{error:'REQUEST_FAILED'})}});

 const presentation=attachPresentation(server,auth,facade,options.presentationStateRoot??dirname(statePath),runtimeInstanceId,{
  ...(options.watchDebounceMs!==undefined?{watchDebounceMs:options.watchDebounceMs}:{}),
  ...(options.reloadGraceMs!==undefined?{reloadGraceMs:options.reloadGraceMs}:{}),
  ...(options.clock?{clock:options.clock}:{}),
 });

 return {server,auth,reader,facade,presentation,liveExecution,close:async()=>{await presentation.close();if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));auth.close()}};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const parsed=parseServerCliArgs(process.argv.slice(2));let result;
 if(!parsed.ok)result={ok:false as const,reason:parsed.reason};
 else if(parsed.liveTrace&&isDetachedLaunch())result={ok:false as const,reason:'INVALID_ARGUMENTS'};
 else try{const launch=inheritedLaunchContext(runtimeContextFromLaunch(import.meta.url));const factory:typeof createApp=parsed.liveTrace?(opts={})=>createApp({...opts,liveTrace:true}):createApp;result=await startRuntime(launch.context,launch.options,factory)}catch{result={ok:false as const,reason:'UNSAFE_RUNTIME_STATE'}}
 reportInheritedFailure(result);if(!isDetachedLaunch())process.stdout.write(JSON.stringify(result)+'\n');if(!result.ok)process.exitCode=1;
}
