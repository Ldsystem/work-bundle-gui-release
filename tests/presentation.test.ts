import {privateFixtureDirectory} from './windows-private-fixtures.ts';
import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync,rmSync,lstatSync,writeFileSync,readFileSync } from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';
import { createServer } from 'node:http';
import { createApp } from '../server/index.ts';
import { Auth, SESSION_SLIDING_TTL_MS } from '../server/auth.ts';
import { CHANNEL_IDLE_TTL_MS, OWNER_LEASE_MS } from '../server/interaction.ts';
import { attachPresentation,createPresentationPublisher,createInteractionClient,PUBLISH_PATH,CHANNEL_PATH,INTERACTION_PATH } from '../server/presentation.ts';
import type { LiveSkillHarnessId } from '../shared/contracts.ts';
import { BrowserToolDispatcher } from '../libraries/browser-tool-dispatcher.ts';
import { SocketMcpTransport } from '../libraries/socket-transport.ts';
import { presentationSelectionSchema,presentationDeliverySchema } from '../shared/presentation.ts';
import { CHANNEL_BOOT_PROOF_META } from '../shared/interaction.ts';
import { encodeSelection,decodeSelection,encodeSelectionQuery,decodeSelectionQuery,PRESENTATION_SECTIONS } from '../shared/navigation.ts';
import { connectPresentationPage,resolvePresentation,taskPlanContext } from '../src/presentation.ts';
import { readSelection,selectionHash,initialSelection } from '../src/state.ts';
import { InteractionStatus } from '../src/components/InteractionStatus.tsx';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const distIndexPath=fileURLToPath(new URL('../dist/index.html',import.meta.url));
let restoreReadFile:(()=>void)|undefined;
// Isolated worktrees without a prior web build lack gitignored dist/index.html; serve src/index.html in-memory only when absent.
before(()=>{
 if(existsSync(distIndexPath))return;
 const fallbackHtml=readFileSync(new URL('../src/index.html',import.meta.url));
 const original=fsPromises.readFile;
 (fsPromises as any).readFile=(async(path:any,...rest:any[])=>{
  if(String(path)===distIndexPath&&!existsSync(distIndexPath)){
   const encoding=typeof rest[0]==='string'?rest[0]:rest[0]?.encoding;
   return encoding?fallbackHtml.toString(encoding as BufferEncoding):Buffer.from(fallbackHtml);
  }
  return (original as any)(path,...rest);
 }) as typeof original;
 syncBuiltinESMExports();
 restoreReadFile=()=>{fsPromises.readFile=original;syncBuiltinESMExports();};
});
after(()=>{restoreReadFile?.();restoreReadFile=undefined;});

async function fixture(opts:{reloadGraceMs?:number}={}){const root=privateFixtureDirectory('wb-present-');let now=100;const stateRoot=join(root,'private');const app=createApp({statePath:join(root,'gui.sqlite'),configRoot:join(root,'absent-config'),presentationStateRoot:stateRoot,clock:()=>now,reloadGraceMs:opts.reloadGraceMs??120});await new Promise<void>(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+(app.server.address() as {port:number}).port;app.auth.create('test','synthetic-long-password');const token=app.auth.login('test','synthetic-long-password')!;let resolutions=0;
 app.facade.presentDestination=async(workspaceId,view,target)=>{resolutions++;const selection={workspaceId,workspaceView:view,...(target?.section?{section:target.section}:{})};return {state:'available',provenance:{workspaceId,source:'authenticated-local-gui'},data:{url:origin+'/'+encodeSelectionQuery(selection),selection}}};
 const destination={state:'available' as const,provenance:{workspaceId:'wb-a'},data:{url:origin+'/?workspaceId=wb-a&view=overview',selection:{workspaceId:'wb-a',workspaceView:'overview' as const}}};let clientNowOffset=0;const owner=createInteractionClient(stateRoot,origin,'fixture-instance',{now:()=>Date.now()+clientNowOffset});let defaultHandle:string|undefined;const publish:ReturnType<typeof createPresentationPublisher>=(input,...rest)=>owner.publish({...input,...(!('clientId' in input)&&!input.pageHandle&&defaultHandle?{pageHandle:defaultHandle}:{})},...rest);const pages:Array<{dispatcher:BrowserToolDispatcher;socket:ReturnType<typeof io>}>=[];
 async function page(handler:(selection:any,context:any)=>Promise<any>|any=()=>({status:'applied'}),pair=true){const socket=io(origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:origin,Cookie:'wb_session='+token}});const dispatcher=new BrowserToolDispatcher({name:'test-page',version:'1'});dispatcher.register('wb_gui_apply_presentation',{inputSchema:presentationSelectionSchema,outputSchema:presentationDeliverySchema},async (selection,context)=>{const delivery=await handler(selection,context);return {content:[{type:'text',text:delivery.status}],structuredContent:delivery}});await dispatcher.connect(new SocketMcpTransport(socket));const document=new Promise<any>(resolve=>socket.once('interaction:document',resolve));const ready=new Promise<string>((resolve,reject)=>{socket.once('presentation:ready',({clientId})=>resolve(clientId));socket.once('connect_error',reject)});socket.on('connect',()=>socket.emit('presentation:state',{workspaceId:'wb-a',workspaceView:'overview'}));socket.connect();const clientId=await ready;pages.push({dispatcher,socket});await new Promise(r=>setTimeout(r,40));const doc=await document;let pageHandle:string|undefined;if(pair){const request=await owner.call({operation:'prepare',reference:doc.reference,workspaceId:'wb-a'});const proof=await socket.timeout(1000).emitWithAck('interaction:prepare',{context:doc.context,requestRef:request.requestRef});await socket.timeout(1000).emitWithAck('interaction:approve',{context:doc.context,requestRef:request.requestRef,challenge:proof.challenge,approved:true});const status=await owner.call({operation:'status',requestRef:request.requestRef});pageHandle=status.page.pageHandle;defaultHandle??=pageHandle;}return {clientId,socket,pageHandle,doc}}
 let appClosed=false;const closeApp=async()=>{if(!appClosed){appClosed=true;await app.close()}};
 return {app,closeApp,origin,token,stateRoot,destination,publish,page,owner,resolutions:()=>resolutions,advance:(ms:number)=>{now+=ms},advanceClient:(ms:number)=>{clientNowOffset+=ms},expire:()=>{now+=SESSION_SLIDING_TTL_MS},close:async()=>{await owner.close();for(const p of pages){p.socket.disconnect();await p.dispatcher.dispose();}await closeApp();rmSync(root,{recursive:true,force:true})}};
}

async function fetchChannelBootProof(origin:string,channelId:string,cookie?:string):Promise<{res:Response;html:string;bootProof:string|null}>{
 const res=await fetch(`${origin}/p/${channelId}`,cookie?{headers:{Cookie:cookie}}:undefined);
 const html=await res.text();
 const match=new RegExp(`<meta\\s+name="${CHANNEL_BOOT_PROOF_META}"\\s+content="([a-f0-9]{64})"`).exec(html);
 return {res,html,bootProof:match?match[1]:null};
}

test('native prepare reaches the real page listener and prompts without browser execution; approval remains separate',async()=>{
 const f=await fixture();const connections:Awaited<ReturnType<typeof connectPresentationPage>>[]=[];
 try{
  let effects=0;const states:any[][]=[[],[]];const requests:any[][]=[[],[]];
  const sockets=[0,1].map(()=>io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Cookie:'wb_session='+f.token}}));
  for(const [index,socket]of sockets.entries()){
   socket.on('interaction:request',value=>requests[index].push(value));
   const available=new Promise<void>(resolve=>socket.once('interaction:document',()=>resolve()));
   connections.push(await connectPresentationPage({summary:()=>({workspaceId:'wb-a',workspaceView:'overview'}),apply:async()=>{effects++;return {status:'applied'};},cancel:()=>{},state:state=>states[index].push(state)},socket));
   await available;
  }
  const prompt=new Promise<any>(resolve=>sockets[1].on('interaction:state',value=>{if(value.status==='awaiting-approval')resolve(value);}));
  const request=await f.owner.call({operation:'prepare',reference:states[1][0].reference,workspaceId:'wb-a'});
  assert.equal((await prompt).status,'awaiting-approval');
  // Round trip status also lets the private page acknowledgment settle.
  assert.equal((await f.owner.call({operation:'status',requestRef:request.requestRef})).status,'awaiting-approval');
  assert.deepEqual(requests[0],[]);assert.deepEqual(requests[1],[{requestRef:request.requestRef}]);
  assert.equal(states[0].some(state=>state.prompt),false);
  assert.equal(states[1].at(-1).prompt.workspaceId,'wb-a');
  assert.equal(effects,0);assert.deepEqual((await f.owner.call({operation:'pages'})).pages,[]);
  // Synthetic fixture approval tests the protocol, never live human consent.
  await connections[1].approve(request.requestRef,true);
  const ready=await f.owner.call({operation:'status',requestRef:request.requestRef});assert.equal(ready.status,'ready');
  assert.equal((await f.owner.publish({workspaceId:'wb-a',view:'agenda',pageHandle:ready.page.pageHandle},f.destination)).data.delivery.status,'applied');
  assert.equal(effects,1);
  await connections[1].detach();assert.deepEqual((await f.owner.call({operation:'pages'})).pages,[]);
 }finally{for(const connection of connections)await connection.dispose();await f.close();}
});

test('private publisher refuses wrong capabilities before targets; safe locator permissions and missing-page fallback',async()=>{const f=await fixture();try{const file=join(f.stateRoot,'presentation-'+new URL(f.origin).port+'.json');assert.equal(lstatSync(f.stateRoot).mode&0o777,0o700);assert.equal(lstatSync(file).mode&0o777,0o600);const denied=await fetch(f.origin+PUBLISH_PATH,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+'0'.repeat(64),Cookie:'wb_session='+f.token},body:JSON.stringify({workspaceId:'wb-a',view:'overview'})});assert.equal(denied.status,403);assert.equal(f.resolutions(),0);const missing=await f.publish({workspaceId:'wb-a',view:'overview'},f.destination);assert.deepEqual(missing.data.delivery,{status:'not_delivered',reason:'PAGE_HANDLE_REQUIRED'});assert.equal(JSON.stringify(missing).includes(f.token),false);
 // A locator with public mode or a symlink is never a publisher grant.
 writeFileSync(file,'{}',{mode:0o600});const unavailable=await f.publish({workspaceId:'wb-a',view:'overview'},f.destination);assert.equal(unavailable.data.delivery.status,'not_delivered');
 }finally{await f.close()}});

test('unpaired authenticated page is never selected implicitly or by public client ID',async()=>{const f=await fixture();try{let effects=0;const a=await f.page(()=>{effects++;return {status:'applied'}},false);for(const extra of [{},{clientId:a.clientId}]){const result=await f.publish({workspaceId:'wb-a',view:'knowledge',...extra},f.destination);assert.equal(result.data.delivery.status,'not_delivered');assert.equal(effects,0);}
 }finally{await f.close()}});

test('logout revokes exact socket and late results cannot upgrade returned unknown outcomes',async()=>{const f=await fixture();try{let finish:(value:any)=>void=()=>{};let entered:()=>void=()=>{};const started=new Promise<void>(r=>entered=r);await f.page(()=>{entered();return new Promise(r=>finish=r)});const pending=f.publish({workspaceId:'wb-a',view:'overview'},f.destination,Date.now()+150);await started;const unknown=await pending;assert.equal(unknown.data.delivery.status,'unknown');finish({status:'applied'});await new Promise(r=>setTimeout(r,20));assert.equal(unknown.data.delivery.status,'unknown');const response=await fetch(f.origin+'/api/auth/logout',{method:'POST',headers:{Cookie:'wb_session='+f.token}});assert.equal(response.status,200);const after=await f.publish({workspaceId:'wb-a',view:'overview'},f.destination);assert.equal(after.data.delivery.status,'not_delivered');
 }finally{await f.close()}});

test('expired sessions and disconnected pages never receive new effects',async()=>{const f=await fixture();try{let effects=0;const page=await f.page(()=>{effects++;return {status:'applied'}});f.expire();const expired=await f.publish({workspaceId:'wb-a',view:'overview'},f.destination);assert.equal(expired.data.delivery.status,'not_delivered');assert.equal(effects,0);page.socket.disconnect();const disconnected=await f.publish({workspaceId:'wb-a',view:'overview',pageHandle:page.pageHandle},f.destination);assert.equal(disconnected.data.delivery.status,'not_delivered');assert.equal(effects,0)}finally{await f.close()}});

import { McpServer } from '@modelcontextprotocol/server';
import { Client,InMemoryTransport } from '@modelcontextprotocol/client';
import { registerMcpTools } from '../server/mcp-tools.ts';
import type { ObservationFacade } from '../server/facade.ts';
async function mcp(facade:ObservationFacade,publish:ReturnType<typeof createPresentationPublisher>){const server=new McpServer({name:'test-agent',version:'1'});registerMcpTools(server,facade,{discover:async()=>({ok:true,handle:{schema_version:1,pid:1,instance_id:"fixture-instance",origin:"http://127.0.0.1:4311",installation_root:"/synthetic",config_root:"/synthetic-config"}}),ensure:async()=>({ok:false,reason:"RUNTIME_UNAVAILABLE"})},{granted:true,publish});const client=new Client({name:'test-caller',version:'1'});const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(b);await client.connect(a);return {client,close:async()=>{await client.close();await server.close()}}}

test('loopback aliases use only the same-port canonical private publisher and preserve destination origin',async()=>{const f=await fixture();try{let effects=0;await f.page(()=>{effects++;return {status:'applied'}});const port=new URL(f.origin).port;for(const alias of ['http://localhost:'+port,'http://[::1]:'+port]){const publish=createPresentationPublisher(f.stateRoot,alias);const destination={...f.destination,data:{...f.destination.data,url:alias+'/#selection'}};const result=await f.publish({workspaceId:'wb-a',view:'overview'},destination);assert.equal(result.data.delivery.status,'applied');assert.equal(result.data.url,destination.data.url)}assert.equal(effects,2)}finally{await f.close()}});

test('actual MCP cancellation during admission prevents private publication even after admission later resolves',async()=>{const f=await fixture();let resolveAdmission:(value:any)=>void=()=>{};let entered:()=>void=()=>{};const admissionStarted=new Promise<void>(resolve=>entered=resolve);let published=0;const facade={presentDestination:async()=>{entered();return new Promise(resolve=>resolveAdmission=resolve)}} as unknown as ObservationFacade;const connection=await mcp(facade,async(...args)=>{published++;return f.publish(...args)});try{const cancellation=new AbortController();const pending=connection.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'overview',pageHandle:((await f.owner.call({operation:'pages'})).pages[0]?.pageHandle??'a'.repeat(32))}},{signal:cancellation.signal});await admissionStarted;cancellation.abort();await assert.rejects(pending);resolveAdmission(f.destination);await new Promise(r=>setTimeout(r,30));assert.equal(published,0)}finally{await connection.close();await f.close()}});

test('actual MCP cancellation propagates through HTTP to the page SDK AbortSignal before its effect',async()=>{const f=await fixture();let entered:()=>void=()=>{},aborted:()=>void=()=>{};const started=new Promise<void>(resolve=>entered=resolve),pageAborted=new Promise<void>(resolve=>aborted=resolve);let effects=0;await f.page(async(_selection,context)=>{entered();await new Promise<void>(resolve=>context.mcpReq.signal.addEventListener('abort',()=>{aborted();resolve()},{once:true}));if(!context.mcpReq.signal.aborted)effects++;return {status:'rejected',reason:'PRESENTATION_CANCELLED'}});const facade={presentDestination:async()=>f.destination} as unknown as ObservationFacade;const connection=await mcp(facade,f.publish);try{const cancellation=new AbortController();const pending=connection.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'overview',pageHandle:(await f.owner.call({operation:'pages'})).pages[0].pageHandle}},{signal:cancellation.signal});await Promise.race([started,pending.then(()=>{throw Error('CALL_NOT_DISPATCHED')})]);cancellation.abort();await assert.rejects(pending);await Promise.race([pageAborted,new Promise((_,reject)=>setTimeout(()=>reject(new Error('PAGE_NOT_CANCELLED')),1000))]);assert.equal(effects,0)}finally{await connection.close();await f.close()}});

test('a refused TCP connection is not delivered while sent-then-lost and timeout outcomes stay unknown',async()=>{const f=await fixture();try{
 await new Promise<void>((resolve,reject)=>f.app.server.close(error=>error?reject(error):resolve()));const refused=await f.publish({workspaceId:'wb-a',view:'overview'},f.destination);assert.deepEqual(refused.data.delivery,{status:'not_delivered',reason:'PUBLISHER_UNAVAILABLE'});
 const request=globalThis.fetch;try{for(const code of ['ECONNRESET','UND_ERR_SOCKET']){globalThis.fetch=async()=>{throw new TypeError('fetch failed',{cause:Object.assign(new Error('connection lost'),{code,syscall:'read',address:'127.0.0.1',port:Number(new URL(f.origin).port)})})};const lost=await f.publish({workspaceId:'wb-a',view:'overview'},f.destination);assert.equal(lost.data.delivery.status,'unknown')}}finally{globalThis.fetch=request}
 }finally{await f.close()}});

test('private locator binds the selected runtime instance and cleanup preserves a replacement',async()=>{const f=await fixture();try{const path=join(f.stateRoot,'presentation-'+new URL(f.origin).port+'.json');const locator=JSON.parse(readFileSync(path,'utf8'));assert.deepEqual(Object.keys(locator).sort(),['capability','instance_id','origin']);assert.equal(locator.instance_id,'fixture-instance');let calls=0;await f.page(()=>{calls++;return {status:'applied'}});const wrong=createPresentationPublisher(f.stateRoot,f.origin,'replacement-instance');const refused=await wrong({workspaceId:'wb-a',view:'overview'},f.destination);assert.deepEqual(refused.data.delivery,{status:'not_delivered',reason:'PUBLISHER_UNAVAILABLE'});assert.equal(calls,0);assert.equal(JSON.stringify(refused).includes(locator.capability),false);writeFileSync(path,JSON.stringify({...locator,instance_id:'replacement-instance'}));await f.closeApp();assert.equal(JSON.parse(readFileSync(path,'utf8')).instance_id,'replacement-instance')}finally{await f.close()}});

import {execFileSync} from 'node:child_process';
import {realpathSync,mkdirSync} from 'node:fs';
import {ObservationFacade as RepositoryFacade} from '../server/facade.ts';
import {repositoryItemKey,type RepositoryContext} from '../server/repository.ts';
test('repository presentation admits bare item without graph/status/producer/history and reads only explicitly selected content',async()=>{
 const root=privateFixtureDirectory('wb-repository-present-');
 const git=(args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8',env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0'}}).trim();
 try{
  git(['init','-b','main']);writeFileSync(join(root,'file.ts'),'export const fixture = true;\n');git(['add','file.ts']);git(['-c','user.name=Synthetic','-c','user.email=synthetic@example.invalid','commit','-m','synthetic']);
  const commit=git(['rev-parse','HEAD']),context:RepositoryContext={workspaceId:'wb-a',workspaceRoot:root,toolkit:root,configRoot:root,catalog:{} as any,members:[{id:'member',root,expectedCommonDir:realpathSync(join(root,'.git')),defaultBranch:'main'}]};
  const facade=new RepositoryFacade({configRoot:join(root,'absent'),repository:{producer:async()=>assert.fail('presentation must not resolve producer')}});
  let metadataReads=0;facade.snapshot=async()=>assert.fail('repository presentation must not traverse the graph');
  facade.reader.snapshot=async(_id,projection)=>{assert.equal(projection,'registry');metadataReads++;return {workspaces:[{id:'wb-a',available:true}]} as any;};
  facade.reader.repositoryContext=()=>context;
  const reads:any[]=[];facade.repositories.read=async(query,_context,signal)=>{reads.push(query);assert.ok(!signal?.aborted);return {state:'available',provenance:{},data:{} as any};};
  const itemKey=repositoryItemKey(context,'member','refs/heads/main');
  const bare=await facade.presentDestination('wb-a','repository',{repositoryId:'member',itemKey});assert.equal(bare.data.selection.itemKey,itemKey);assert.equal(reads.length,0);assert.equal(metadataReads,1);
  await facade.presentDestination('wb-a','repository',{repositoryId:'member',itemKey,commit});assert.equal(reads.at(-1).operation,'commit');
  await facade.presentDestination('wb-a','repository',{repositoryId:'member',itemKey,commit,path:'src/'});assert.deepEqual(reads.at(-1),{workspaceId:'wb-a',repositoryId:'member',operation:'tree',commit,directory:'src',limit:1});
  await facade.presentDestination('wb-a','repository',{repositoryId:'member',itemKey,commit,path:'file.ts'});assert.equal(reads.at(-1).operation,'blob');assert.equal(reads.at(-1).maxChars,1);assert.ok(reads.every(q=>q.operation!=='log'));
  const count=reads.length;await assert.rejects(()=>facade.presentDestination('wb-a','repository',{repositoryId:'member',itemKey:'f'.repeat(64)}));assert.equal(reads.length,count);
  await assert.rejects(()=>facade.presentDestination('wb-a','overview',{repositoryId:'member'}));
 }finally{rmSync(root,{recursive:true,force:true})}
});

test('HTTP/socket owners isolate same-account documents and known foreign handles; detach preserves ordinary traffic',async()=>{
 const f=await fixture(),foreign=createInteractionClient(f.stateRoot,f.origin);
 try{
  let effects=0;const a=await f.page(()=>{effects++;return {status:'applied'}}),b=await f.page(()=>{effects++;return {status:'applied'}},false);
  const request=await foreign.call({operation:'prepare',reference:b.doc.reference,workspaceId:'wb-a'});
  const copied=await a.socket.timeout(1000).emitWithAck('interaction:prepare',{context:a.doc.context,requestRef:request.requestRef});assert.equal(copied.status,'unavailable');
  assert.equal((await foreign.call({operation:'status',requestRef:request.requestRef})).status,'awaiting-page');
  const proof=await b.socket.timeout(1000).emitWithAck('interaction:prepare',{context:b.doc.context,requestRef:request.requestRef});
  assert.equal((await foreign.call({operation:'pages'})).pages.length,0);
  const before=await foreign.publish({workspaceId:'wb-a',view:'rules',pageHandle:a.pageHandle},f.destination);assert.equal(before.data.delivery.status,'not_delivered');assert.equal(effects,0);
  // Synthetic fixture approval exercises the protocol, not the live human-consent claim.
  await b.socket.timeout(1000).emitWithAck('interaction:approve',{context:b.doc.context,requestRef:request.requestRef,challenge:proof.challenge,approved:true});
  const ready=await foreign.call({operation:'status',requestRef:request.requestRef});assert.equal(ready.status,'ready');
  assert.equal((await foreign.call({operation:'pages'})).pages.length,1);
  const caps=await foreign.call({operation:'capabilities',pageHandle:ready.page.pageHandle});assert.equal(caps.operations[0].tool,'wb_gui_present');
  const own=await foreign.publish({workspaceId:'wb-a',view:'rules',pageHandle:ready.page.pageHandle},f.destination);assert.equal(own.data.delivery.status,'applied');assert.equal(effects,1);
  const denied=await f.publish({workspaceId:'wb-a',view:'rules',pageHandle:ready.page.pageHandle},f.destination);assert.equal(denied.data.delivery.status,'not_delivered');assert.equal(effects,1);
  const exposed=JSON.stringify({request,ready,caps,own});assert.ok(!exposed.includes(proof.challenge));assert.ok(!exposed.includes(b.doc.context));
  await foreign.call({operation:'detach',pageHandle:ready.page.pageHandle});assert.equal(b.socket.connected,true);
  const normal=await fetch(f.origin+'/api/session',{headers:{Cookie:'wb_session='+f.token}}).then(r=>r.json());assert.equal(normal.authenticated,true);
  const revoked=await foreign.publish({workspaceId:'wb-a',view:'rules',pageHandle:ready.page.pageHandle},f.destination);assert.equal(revoked.data.delivery.status,'not_delivered');assert.equal(effects,1);
 }finally{await foreign.close();await f.close();}
});

test('revocation during a delivered call cancels its generation and cannot upgrade an unknown result',async()=>{
 const f=await fixture();let entered!:()=>void,finish!:(value:any)=>void;const started=new Promise<void>(r=>entered=r);
 try{const page=await f.page(()=>{entered();return new Promise(r=>finish=r)});const pending=f.publish({workspaceId:'wb-a',view:'rules',pageHandle:page.pageHandle},f.destination);await started;await f.owner.call({operation:'detach',pageHandle:page.pageHandle!});const result=await pending;assert.equal(result.data.delivery.status,'unknown');finish({status:'applied'});assert.equal(result.data.delivery.status,'unknown');assert.equal(page.socket.connected,true);}finally{await f.close();}
});

test('canceling attachment admission leaves no unreachable pending slot',async()=>{
 const f=await fixture();let enter!:()=>void,release!:()=>void;let observed!:()=>void;const entered=new Promise<void>(r=>enter=r),blocked=new Promise<void>(r=>release=r),canceled=new Promise<void>(r=>observed=r);
 try{const page=await f.page(()=>({status:'applied'}),false),original=f.app.facade.presentDestination;
  f.app.facade.presentDestination=async(_workspace,_view,_target,_origin,signal)=>{assert.ok(signal,'private admission must receive cancellation');signal.addEventListener('abort',observed,{once:true});enter();await blocked;return f.destination;};
  const controller=new AbortController(),pending=f.owner.call({operation:'prepare',reference:page.doc.reference,workspaceId:'wb-a'},controller.signal);
  await entered;controller.abort();await Promise.race([canceled,new Promise((_,reject)=>setTimeout(()=>reject(Error('CANCELLATION_NOT_PROPAGATED')),1000))]);await pending.catch(()=>{});release();await new Promise(r=>setTimeout(r,30));f.app.facade.presentDestination=original;
  for(let i=0;i<10;i++){const result=await f.owner.call({operation:'prepare',reference:page.doc.reference,workspaceId:'wb-a'});assert.equal(result.status,'awaiting-page','canceled admission must not consume a slot');}
 }finally{release?.();await f.close();}
});

test('a lost detach response remains unknown and is reconciled through owned-page discovery',async()=>{
 const f=await fixture();try{const page=await f.page(),nativeFetch=globalThis.fetch;
  const aborted=new AbortController();aborted.abort();await assert.rejects(f.owner.call({operation:'detach',pageHandle:page.pageHandle!},aborted.signal));assert.equal((await f.owner.call({operation:'pages'})).pages.length,1);
  try{globalThis.fetch=async(input,init)=>{const response=await nativeFetch(input,init);if(String(input).endsWith('/api/presentation/interaction')&&typeof init?.body==='string'&&JSON.parse(init.body).operation==='detach')throw Error('synthetic response loss');return response;};const result=await f.owner.call({operation:'detach',pageHandle:page.pageHandle!});assert.deepEqual(result,{status:'unknown',reason:'INTERACTION_OUTCOME_UNKNOWN'});}finally{globalThis.fetch=nativeFetch;}
  assert.equal((await f.owner.call({operation:'pages'})).pages.length,0);assert.equal(page.socket.connected,true);
 }finally{await f.close();}
});

import { stringify as stringifyYaml } from 'yaml';
import { specification } from './fixtures.ts';
import { resolve as resolvePath } from 'node:path';
test('workspace:invalidated broadcasts debounced notifications ONLY to authenticated subscribed sockets and cleans up watchers on disconnect/logout/expiry',async()=>{
 const root=privateFixtureDirectory('wb-watch-present-');
 const config=join(root,'config'),stateRoot=join(root,'private'),ws=join(root,'ws-a');
 let now=100;
 const write=(p:string,text:string)=>{mkdirSync(join(p,'..'),{recursive:true});writeFileSync(p,text);};
 const toolkit=process.env.WB_GUI_TEST_TOOLKIT_ROOT??resolvePath('../work-bundle-main');
 write(join(ws,'.work-bundle/project.yaml'),stringifyYaml({metadata_version:4,workspace:{id:'wb-a',slug:'wb-a',mode:'single-repository'},source_repositories:[]}));
 write(join(ws,'.work-bundle/orchestration/spec/active/spec-one.spec.md'),'---\n'+stringifyYaml(specification('spec-one'))+'---\n# Spec\n');
 mkdirSync(join(ws,'.work-bundle/runtime/execution/plan-1/task-1'),{recursive:true});
 write(join(config,'bootstrap.yaml'),stringifyYaml({work_bundle_root:toolkit,project_registry:'$work_bundle_config_root/registry/projects.yaml'}));
 write(join(config,'registry/projects.yaml'),stringifyYaml({projects:[],device_bindings:{'wb-a':{workspace_root:ws}}}));
 const app=createApp({statePath:join(root,'gui.sqlite'),configRoot:config,presentationStateRoot:stateRoot,clock:()=>now,ttlMs:0});
 await new Promise<void>(r=>app.server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+(app.server.address() as {port:number}).port;
 app.auth.create('test','synthetic-long-password');
 const tokenA=app.auth.login('test','synthetic-long-password')!;
 const tokenB=app.auth.login('test','synthetic-long-password')!;
 const sockets:Array<ReturnType<typeof io>>=[];
 try{
  // 1. Unauthenticated socket is refused and receives zero invalidation events
  const unauthEvents:unknown[]=[];
  const unauth=io(origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:origin}});
  sockets.push(unauth);
  unauth.on('workspace:invalidated',e=>unauthEvents.push(e));
  const unauthErr=new Promise<Error>(resolve=>unauth.once('connect_error',resolve));
  unauth.connect();
  assert.ok(await unauthErr);

  // 2. Authenticated socket A subscribes via presentation:state, socket B subscribes via workspace:subscribe
  const eventsA:Array<{workspaceId:string;revision:string}>=[];
  const eventsB:Array<{workspaceId:string;revision:string}>=[];
  const sockA=io(origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:origin,Cookie:'wb_session='+tokenA}});
  const sockB=io(origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:origin,Cookie:'wb_session='+tokenB}});
  sockets.push(sockA,sockB);
  sockA.on('workspace:invalidated',e=>eventsA.push(e));
  sockB.on('workspace:invalidated',e=>eventsB.push(e));
  const readyA=new Promise<void>(r=>sockA.once('presentation:ready',()=>r()));
  const readyB=new Promise<void>(r=>sockB.once('presentation:ready',()=>r()));
  sockA.connect();sockB.connect();
  await Promise.all([readyA,readyB]);

  sockA.emit('presentation:state',{workspaceId:'wb-a',workspaceView:'specifications'});
  sockB.emit('workspace:subscribe',{workspaceId:'wb-a'});
  // Allow async fresh registry admission to attach watchers
  await new Promise(r=>setTimeout(r,120));

  // Burst edits under orchestration coalesce into debounced invalidation for both authenticated sockets
  write(join(ws,'.work-bundle/orchestration/spec/active/spec-one.spec.md'),'---\n'+stringifyYaml({...specification('spec-one'),title:'Updated 1'})+'---\n# Spec\n');
  write(join(ws,'.work-bundle/orchestration/spec/active/spec-one.spec.md'),'---\n'+stringifyYaml({...specification('spec-one'),title:'Updated 2'})+'---\n# Spec\n');
  await new Promise(r=>setTimeout(r,450));
  assert.equal(eventsA.length,1,'authenticated socket A receives debounced invalidation');
  assert.equal(eventsB.length,1,'authenticated socket B receives debounced invalidation');
  assert.equal(eventsA[0].workspaceId,'wb-a');
  assert.match(eventsA[0].revision,/^[a-f0-9]{24}$/);
  assert.equal(eventsB[0].revision,eventsA[0].revision);
  assert.equal(unauthEvents.length,0,'unauthenticated socket must never receive workspace:invalidated');

  // Execution binding change also triggers invalidation
  write(join(ws,'.work-bundle/runtime/execution/plan-1/task-1/execution-binding.json'),JSON.stringify({state:'active'}));
  await new Promise(r=>setTimeout(r,450));
  assert.equal(eventsA.length,2);
  assert.notEqual(eventsA[1].revision,eventsA[0].revision);

  // 3. Logout of tokenA revokes socket A immediately; subsequent file change reaches only socket B
  const logoutRes=await fetch(origin+'/api/auth/logout',{method:'POST',headers:{Cookie:'wb_session='+tokenA}});
  assert.equal(logoutRes.status,200);
  write(join(ws,'.work-bundle/project.yaml'),stringifyYaml({metadata_version:4,workspace:{id:'wb-a',slug:'wb-a-renamed',mode:'single-repository'},source_repositories:[]}));
  await new Promise(r=>setTimeout(r,450));
  assert.equal(eventsA.length,2,'logged-out socket must receive zero further invalidations');
  assert.equal(eventsB.length,3,'remaining authenticated socket still receives invalidations');

  // 4. Session expiry blocks socket B even before sweep fires
  now+=SESSION_SLIDING_TTL_MS+1000;
  write(join(ws,'.work-bundle/orchestration/spec/active/spec-one.spec.md'),'---\n'+stringifyYaml({...specification('spec-one'),title:'After Expiry'})+'---\n# Spec\n');
  await new Promise(r=>setTimeout(r,450));
  assert.equal(eventsB.length,3,'expired-session socket must receive zero further invalidations');
  assert.equal(unauthEvents.length,0);
 }finally{
  for(const s of sockets)s.disconnect();
  await app.close();
  rmSync(root,{recursive:true,force:true});
 }
});

test('dedicated /p/:channelId enforces reconnect-safe route-boot custody, canonical query URLs, single-tab custody + fast-reload grace + takeover, single-round-trip CHANNEL_REVOKED replacement, and permanent revocation',async()=>{
 const f=await fixture({reloadGraceMs:120});
 const extraSockets:Array<ReturnType<typeof io>>=[];
 const dispatchers:BrowserToolDispatcher[]=[];
 try{
  // 1. Browser session alone cannot allocate a publisher channel (403 PUBLISHER_DENIED)
  const unauthAlloc=await fetch(f.origin+CHANNEL_PATH,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'wb_session='+f.token},body:JSON.stringify({workspaceId:'wb-a'})});
  assert.equal(unauthAlloc.status,403);

  // 2. First auto publish allocates opaque 32-hex channel and returns CHANNEL_NOT_OPEN with canonical /p/:channelId?<allowlisted-qs>&ticket=... (non-sensitive view)
  const firstSel={workspaceId:'wb-a',workspaceView:'specifications' as const,section:'requirements' as const};
  const firstDest={state:'available' as const,provenance:{workspaceId:'wb-a'},data:{url:f.origin+'/'+encodeSelectionQuery(firstSel),selection:firstSel}};
  const notOpen=await f.owner.publish({workspaceId:'wb-a',view:'specifications',section:'requirements',channelMode:'auto'},firstDest);
  assert.deepEqual(notOpen.data.delivery,{status:'not_delivered',reason:'CHANNEL_NOT_OPEN'});
  const channel=f.owner.activeChannel('wb-a')!;
  assert.ok(channel&&/^[a-f0-9]{32}$/.test(channel.channelId));
  assert.equal(channel.workspaceId,'wb-a');
  const firstUrl=new URL(notOpen.data.url);
  assert.equal(firstUrl.pathname,'/p/'+channel.channelId);
  assert.equal(firstUrl.hash,'');
  assert.ok(firstUrl.searchParams.get('ticket'),'non-sensitive view mints ~60s single-use ticket');
  const strippedParams=new URLSearchParams(firstUrl.searchParams);strippedParams.delete('ticket');
  assert.deepEqual(decodeSelectionQuery(strippedParams),firstSel);

  // 3. GET / NEVER emits route-boot custody proof; GET /p/:channelId emits <meta name="wb-channel-proof">, Cache-Control: no-store, Referrer-Policy: no-referrer
  const rootHtml=await (await fetch(f.origin+'/')).text();
  assert.equal(rootHtml.includes(CHANNEL_BOOT_PROOF_META),false,'GET / must never emit route-boot custody proof');
  const boot=await fetchChannelBootProof(f.origin,channel.channelId);
  assert.equal(boot.res.status,200);
  assert.match(boot.res.headers.get('content-type')??'',/text\/html/);
  assert.equal(boot.res.headers.get('cache-control'),'no-store');
  assert.equal(boot.res.headers.get('referrer-policy'),'no-referrer');
  assert.ok(boot.bootProof,'GET /p/:channelId must emit route-boot custody proof');
  const badPathRes=await fetch(f.origin+'/p/not-a-valid-channel');
  assert.equal(badPathRes.status,404);

  // 4. Unauthenticated socket on /p/:channelId is refused
  const unauthSock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin}});
  extraSockets.push(unauthSock);
  const unauthErr=new Promise<Error>(resolve=>unauthSock.once('connect_error',resolve));
  unauthSock.connect();
  assert.ok(await unauthErr);

  // 5. Ordinary authenticated / tab is NEVER hijacked and cannot spoof interaction:attach-channel without bootProof
  const ordinarySocket=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Cookie:'wb_session='+f.token}});
  extraSockets.push(ordinarySocket);
  const ordinaryDoc=new Promise<any>(resolve=>ordinarySocket.once('interaction:document',resolve));
  ordinarySocket.connect();
  const ordDocValue=await ordinaryDoc;
  const spoofMissingProof=await ordinarySocket.timeout(1000).emitWithAck('interaction:attach-channel',{context:ordDocValue.context,channelId:channel.channelId,routePath:'/p/'+channel.channelId});
  assert.deepEqual(spoofMissingProof,{status:'unavailable',reason:'CHANNEL_ROUTE_REQUIRED'});
  const spoofBadProof=await ordinarySocket.timeout(1000).emitWithAck('interaction:attach-channel',{context:ordDocValue.context,channelId:channel.channelId,routePath:'/p/'+channel.channelId,bootProof:'f'.repeat(64)});
  assert.deepEqual(spoofBadProof,{status:'unavailable',reason:'CHANNEL_ROUTE_REQUIRED'});

  // 6. Dedicated authenticated /p/:channelId tab attaches with bootProof (NO Referer header needed!) and receives presentations
  const receivedSelections:any[]=[];
  const openChannelTab=async(targetChannelId:string,bootProof:string,cookieHeader='wb_session='+f.token,opts:{takeover?:boolean;delaySummaryMs?:number}={})=>{
   const sock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Cookie:cookieHeader}});
   extraSockets.push(sock);
   const dispatcher=new BrowserToolDispatcher({name:'channel-page',version:'1'});
   dispatcher.register('wb_gui_apply_presentation',{inputSchema:presentationSelectionSchema,outputSchema:presentationDeliverySchema},async(sel)=>{receivedSelections.push(sel);return {content:[{type:'text',text:'applied'}],structuredContent:{status:'applied'}};});
   await dispatcher.connect(new SocketMcpTransport(sock));
   dispatchers.push(dispatcher);
   const docPromise=new Promise<any>(resolve=>sock.once('interaction:document',resolve));
   const stateEvents:any[]=[];
   sock.on('interaction:state',s=>stateEvents.push(s));
   sock.on('connect',()=>{
    if(opts.delaySummaryMs){setTimeout(()=>{if(sock.connected)sock.emit('presentation:state',{workspaceId:'wb-a',workspaceView:'overview'});},opts.delaySummaryMs);}
    else{sock.emit('presentation:state',{workspaceId:'wb-a',workspaceView:'overview'});}
   });
   sock.connect();
   const doc=await docPromise;
   const ack=await sock.timeout(2000).emitWithAck('interaction:attach-channel',{context:doc.context,channelId:targetChannelId,routePath:'/p/'+targetChannelId,bootProof,...(opts.takeover?{takeover:true}:{})});
   if(ack.status!=='unavailable'&&!opts.delaySummaryMs){
    await new Promise(r=>setTimeout(r,30));
   }
   return {sock,dispatcher,doc,ack,stateEvents};
  };

  const tab1=await openChannelTab(channel.channelId,boot.bootProof!);
  assert.equal(tab1.ack.mode,'channel');
  assert.equal(tab1.ack.channelId,channel.channelId);
  assert.equal(tab1.ack.workspaceId,'wb-a');
  assert.deepEqual(tab1.ack.pendingSelection,firstSel,'server-stored pendingSelection returned on attach');

  // Active auto-channel appears in wb_gui_list_pages with mode:'channel' & non-empty workspaceId!
  const listed=await f.owner.call({operation:'pages'});
  assert.equal(listed.pages.length,1);
  assert.equal(listed.pages[0].mode,'channel');
  assert.equal(listed.pages[0].channelId,channel.channelId);
  assert.equal(listed.pages[0].workspaceId,'wb-a');

  const delivered=await f.owner.publish({workspaceId:'wb-a',view:'specifications',section:'requirements',channelMode:'auto'},firstDest);
  assert.equal(delivered.data.delivery.status,'applied');
  assert.equal(new URL(delivered.data.url).pathname,'/p/'+channel.channelId);
  assert.equal(new URL(delivered.data.url).searchParams.get('ticket'),null,'applied live presentation URL has no ticket');
  assert.equal(receivedSelections.length,1);
  assert.equal(receivedSelections[0].section,'requirements');

  // 7. Genuine Tab 2 without takeover:true waits past grace window and receives CHANNEL_OCCUPIED (never silent auto-steal)
  const tab2=await openChannelTab(channel.channelId,boot.bootProof!);
  assert.deepEqual(tab2.ack,{status:'unavailable',reason:'CHANNEL_OCCUPIED'});
  assert.equal(tab1.sock.connected,true);

  // Explicit user-clicked takeover:true detaches Tab 1 with "Moved to another tab" (CHANNEL_TAKEN_OVER) and hands custody to Tab 2
  const takeoverAck=await tab2.sock.timeout(1000).emitWithAck('interaction:attach-channel',{context:tab2.doc.context,channelId:channel.channelId,routePath:'/p/'+channel.channelId,bootProof:boot.bootProof!,takeover:true});
  assert.equal(takeoverAck.status,'controlled');
  await new Promise(r=>setTimeout(r,20));
  assert.equal(tab1.stateEvents.at(-1)?.reason,'CHANNEL_TAKEN_OVER');
  assert.equal(tab1.stateEvents.at(-1)?.movedToAnotherTab,true);
  tab1.sock.disconnect();

  // 8. Fast-reload grace window: Tab 2 disconnects 30ms AFTER Tab 2-reloaded sends attach-channel -> attaches cleanly without CHANNEL_OCCUPIED!
  const reloadSock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Cookie:'wb_session='+f.token}});
  extraSockets.push(reloadSock);
  const reloadDisp=new BrowserToolDispatcher({name:'reloaded-page',version:'1'});
  reloadDisp.register('wb_gui_apply_presentation',{inputSchema:presentationSelectionSchema,outputSchema:presentationDeliverySchema},async(sel)=>{receivedSelections.push(sel);return {content:[{type:'text',text:'applied'}],structuredContent:{status:'applied'}};});
  await reloadDisp.connect(new SocketMcpTransport(reloadSock));
  dispatchers.push(reloadDisp);
  const reloadDocP=new Promise<any>(resolve=>reloadSock.once('interaction:document',resolve));
  reloadSock.on('connect',()=>reloadSock.emit('presentation:state',{workspaceId:'wb-a',workspaceView:'overview'}));
  reloadSock.connect();
  const reloadDoc=await reloadDocP;
  setTimeout(()=>{tab2.sock.disconnect();},30);
  const graceAck=await reloadSock.timeout(1000).emitWithAck('interaction:attach-channel',{context:reloadDoc.context,channelId:channel.channelId,routePath:'/p/'+channel.channelId,bootProof:boot.bootProof!});
  assert.equal(graceAck.status,'controlled','fast-reload within grace window must attach cleanly without CHANNEL_OCCUPIED');

  // 9. 1-click Disconnect permanently revokes old channel -> direct re-attach returns CHANNEL_REVOKED,
  //    AND next f.owner.publish replaces it in ONE round-trip returning CHANNEL_NOT_OPEN + previousChannelRevoked:true + fresh /p/:newChannelId?...!
  await reloadSock.timeout(1000).emitWithAck('interaction:detach',{context:reloadDoc.context});
  const afterDisconnectSock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Cookie:'wb_session='+f.token}});
  extraSockets.push(afterDisconnectSock);
  const adDoc=await new Promise<any>(resolve=>{afterDisconnectSock.once('interaction:document',resolve);afterDisconnectSock.connect();});
  const revokedAck=await afterDisconnectSock.timeout(1000).emitWithAck('interaction:attach-channel',{context:adDoc.context,channelId:channel.channelId,routePath:'/p/'+channel.channelId,bootProof:boot.bootProof!});
  assert.deepEqual(revokedAck,{status:'unavailable',reason:'CHANNEL_REVOKED'});

  const replacedPublish=await f.owner.publish({workspaceId:'wb-a',view:'specifications',section:'requirements',channelMode:'auto'},firstDest);
  assert.deepEqual(replacedPublish.data.delivery,{status:'not_delivered',reason:'CHANNEL_NOT_OPEN',previousChannelRevoked:true});
  const newChannel=f.owner.activeChannel('wb-a')!;
  assert.notEqual(newChannel.channelId,channel.channelId,'must allocate a fresh replacement channelId');
  assert.equal(new URL(replacedPublish.data.url).pathname,'/p/'+newChannel.channelId);

  // 10. Logout permanently revokes an active channel
  const ch2=await f.owner.createChannel('wb-a');
  const boot2=await fetchChannelBootProof(f.origin,ch2.channelId);
  await openChannelTab(ch2.channelId,boot2.bootProof!);
  const logoutRes=await fetch(f.origin+'/api/auth/logout',{method:'POST',headers:{Cookie:'wb_session='+f.token}});
  assert.equal(logoutRes.status,200);
  const freshToken=f.app.auth.login('test','synthetic-long-password')!;
  const postLogoutSock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Cookie:'wb_session='+freshToken}});
  extraSockets.push(postLogoutSock);
  const plDoc=await new Promise<any>(resolve=>{postLogoutSock.once('interaction:document',resolve);postLogoutSock.connect();});
  const postLogoutAck=await postLogoutSock.timeout(1000).emitWithAck('interaction:attach-channel',{context:plDoc.context,channelId:ch2.channelId,routePath:'/p/'+ch2.channelId,bootProof:boot2.bootProof!});
  assert.deepEqual(postLogoutAck,{status:'unavailable',reason:'CHANNEL_REVOKED'});
 }finally{
  for(const s of extraSockets)s.disconnect();
  for(const d of dispatchers)await d.dispose().catch(()=>{});
  await f.close();
 }
});

test('sleep/wake owner lease expiry recovers transparently, per-workspace channels isolate workspaces, and publish waits boundedly for attach readiness without redundant admission',async()=>{
 const f=await fixture();
 const sockets:Array<ReturnType<typeof io>>=[];
 const dispatchers:BrowserToolDispatcher[]=[];
 try{
  // 1. Per-workspace channel map allocates distinct channels for wb-a and wb-b
  const destA={state:'available' as const,provenance:{workspaceId:'wb-a'},data:{url:f.origin+'/?workspaceId=wb-a&view=overview',selection:{workspaceId:'wb-a',workspaceView:'overview' as const}}};
  const destB={state:'available' as const,provenance:{workspaceId:'wb-b'},data:{url:f.origin+'/?workspaceId=wb-b&view=specifications',selection:{workspaceId:'wb-b',workspaceView:'specifications' as const}}};
  const resA=await f.owner.publish({workspaceId:'wb-a',view:'overview',channelMode:'auto'},destA);
  const resB=await f.owner.publish({workspaceId:'wb-b',view:'specifications',channelMode:'auto'},destB);
  assert.equal(resA.data.delivery.reason,'CHANNEL_NOT_OPEN');
  assert.equal(resB.data.delivery.reason,'CHANNEL_NOT_OPEN');
  const chA=f.owner.activeChannel('wb-a')!;
  const chB=f.owner.activeChannel('wb-b')!;
  assert.notEqual(chA.channelId,chB.channelId);

  // 2. Zero redundant facade.presentDestination inside POST /api/presentation/publish when admittedSelection matches input!
  const beforeCount=f.resolutions();
  const resA2=await f.owner.publish({workspaceId:'wb-a',view:'overview',channelMode:'auto'},destA);
  assert.equal(resA2.data.delivery.reason,'CHANNEL_NOT_OPEN');
  assert.equal(f.resolutions(),beforeCount,'POST /api/presentation/publish must not re-run facade.presentDestination for matching admittedSelection');

  // 3. Sleep/wake simulation: advance server clock past 30s owner lease expiry -> publish clears stale credential and re-registers cleanly!
  f.advance(OWNER_LEASE_MS+5000);
  const afterSleep=await f.owner.publish({workspaceId:'wb-a',view:'overview',channelMode:'auto'},destA);
  assert.equal(afterSleep.data.delivery.reason,'CHANNEL_NOT_OPEN','must transparently re-register after 30s sleep instead of wedging on PUBLISHER_UNAVAILABLE');
  const freshChA=f.owner.activeChannel('wb-a')!;
  assert.notEqual(freshChA.channelId,chA.channelId);

  // 4. Bounded post-attach readiness wait: socket attaches BEFORE presentation:state arrives 60ms later -> publish waits and succeeds!
  const boot=await fetchChannelBootProof(f.origin,freshChA.channelId);
  const sock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Cookie:'wb_session='+f.token}});
  sockets.push(sock);
  const disp=new BrowserToolDispatcher({name:'delayed-summary',version:'1'});
  let applied=0;
  disp.register('wb_gui_apply_presentation',{inputSchema:presentationSelectionSchema,outputSchema:presentationDeliverySchema},async()=>{applied++;return {content:[{type:'text',text:'applied'}],structuredContent:{status:'applied'}};});
  await disp.connect(new SocketMcpTransport(sock));
  dispatchers.push(disp);
  const doc=await new Promise<any>(resolve=>{sock.once('interaction:document',resolve);sock.connect();});
  const attachAck=await sock.timeout(1000).emitWithAck('interaction:attach-channel',{context:doc.context,channelId:freshChA.channelId,routePath:'/p/'+freshChA.channelId,bootProof:boot.bootProof!});
  assert.equal(attachAck.status,'available','must stay available until presentation:state summary arrives');
  setTimeout(()=>{sock.emit('presentation:state',{workspaceId:'wb-a',workspaceView:'overview'});},60);
  const live=await f.owner.publish({workspaceId:'wb-a',view:'overview',channelMode:'auto'},destA);
  assert.equal(live.data.delivery.status,'applied','publish must wait boundedly for in-flight attach readiness');
  assert.equal(applied,1);

  // 5. Sliding active TTL past initial 2h window: createInteractionClient must NOT prematurely discard live channel!
  // Advance client clock past 2h while server channel stays alive via browser heartbeat -> delivers on exact same channelId!
  sock.emit('interaction:heartbeat');
  await new Promise(r=>setTimeout(r,20));
  f.advanceClient(CHANNEL_IDLE_TTL_MS+60_000);
  const livePast2h=await f.owner.publish({workspaceId:'wb-a',view:'overview',channelMode:'auto'},destA);
  assert.equal(livePast2h.data.delivery.status,'applied','active channel must keep delivering on the same channelId past the initial 2h TTL window');
  assert.equal(f.owner.activeChannel('wb-a')!.channelId,freshChA.channelId);
  assert.equal(new URL(livePast2h.data.url).pathname,'/p/'+freshChA.channelId);
  assert.equal(applied,2);
 }finally{
  for(const s of sockets)s.disconnect();
  for(const d of dispatchers)await d.dispose().catch(()=>{});
  await f.close();
 }
});

test('Layer 2 ticket omits sensitive views, never downgrades full wb_session, scopes Socket.IO, rejects sensitive live presents, and revokes on wb_gui_detach_page',async()=>{
 const f=await fixture();
 const sockets:Array<ReturnType<typeof io>>=[];
 const dispatchers:BrowserToolDispatcher[]=[];
 try{
  // 1. Sensitive views NEVER mint ?ticket=... on CHANNEL_NOT_OPEN
  for(const sensitiveView of ['repository','remote'] as const){
   const sel={workspaceId:'wb-a',workspaceView:sensitiveView};
   const dest={state:'available' as const,provenance:{workspaceId:'wb-a'},data:{url:f.origin+'/'+encodeSelectionQuery(sel),selection:sel}};
   const out=await f.owner.publish({workspaceId:'wb-a',view:sensitiveView,channelMode:'auto'},dest);
   assert.equal(out.data.delivery.reason,'CHANNEL_NOT_OPEN');
   assert.equal(new URL(out.data.url).searchParams.get('ticket'),null,`sensitive view ${sensitiveView} must never mint a ticket`);
  }

  // 2. Non-sensitive view mints ?ticket=...; redeeming with existing full wb_session NEVER downgrades full wb_session
  const nonSensSel={workspaceId:'wb-a',workspaceView:'specifications' as const,section:'questions' as const};
  const nonSensDest={state:'available' as const,provenance:{workspaceId:'wb-a'},data:{url:f.origin+'/'+encodeSelectionQuery(nonSensSel),selection:nonSensSel}};
  const handoff1=await f.owner.publish({workspaceId:'wb-a',view:'specifications',section:'questions',channelMode:'auto'},nonSensDest);
  const ticketUrl1=new URL(handoff1.data.url);
  assert.ok(ticketUrl1.searchParams.get('ticket'));
  const withFullSession=await fetch(ticketUrl1.toString(),{redirect:'manual',headers:{Cookie:'wb_session='+f.token}});
  assert.equal(withFullSession.status,302);
  assert.equal(withFullSession.headers.getSetCookie().some(c=>c.startsWith('wb_present_session=')),false,'must never downgrade an existing full wb_session');

  // 3. Unauthenticated browser redeems fresh ticket -> 302 to clean URL + HttpOnly SameSite=Strict wb_present_session
  const handoff2=await f.owner.publish({workspaceId:'wb-a',view:'specifications',section:'questions',channelMode:'auto'},nonSensDest);
  const ticketUrl2=new URL(handoff2.data.url);
  const channelId=f.owner.activeChannel('wb-a')!.channelId;
  const redeemed=await fetch(ticketUrl2.toString(),{redirect:'manual'});
  assert.equal(redeemed.status,302);
  assert.equal(redeemed.headers.get('location'),`/p/${channelId}?workspaceId=wb-a&view=specifications&section=questions`);
  assert.equal(redeemed.headers.get('cache-control'),'no-store');
  assert.equal(redeemed.headers.get('referrer-policy'),'no-referrer');
  const presentCookie=redeemed.headers.getSetCookie().find(c=>c.startsWith('wb_present_session='))!.split(';')[0]!;

  // 4. Connect scoped Socket.IO tab over wb_present_session
  const boot=await fetchChannelBootProof(f.origin,channelId,presentCookie);
  const sock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Cookie:presentCookie}});
  sockets.push(sock);
  const disp=new BrowserToolDispatcher({name:'scoped-page',version:'1'});
  let appliedViews:string[]=[];
  disp.register('wb_gui_apply_presentation',{inputSchema:presentationSelectionSchema,outputSchema:presentationDeliverySchema},async(sel)=>{appliedViews.push(sel.workspaceView);return {content:[{type:'text',text:'applied'}],structuredContent:{status:'applied'}};});
  await disp.connect(new SocketMcpTransport(sock));
  dispatchers.push(disp);
  const doc=await new Promise<any>(resolve=>{sock.once('interaction:document',resolve);sock.connect();});
  sock.emit('presentation:state',{workspaceId:'wb-a',workspaceView:'specifications'});

  // Scoped Socket.IO refuses interaction:prepare, interaction:approve, and foreign channel attach with AUTH_REQUIRED
  const prepAck=await sock.timeout(1000).emitWithAck('interaction:prepare',{context:doc.context,requestRef:'a'.repeat(32)});
  assert.deepEqual(prepAck,{status:'unavailable',reason:'AUTH_REQUIRED'});
  const approveAck=await sock.timeout(1000).emitWithAck('interaction:approve',{context:doc.context,requestRef:'a'.repeat(32),challenge:'b'.repeat(64),approved:true});
  assert.deepEqual(approveAck,{status:'unavailable',reason:'AUTH_REQUIRED'});
  const foreignCh=await f.owner.createChannel('wb-b');
  const foreignBoot=await fetchChannelBootProof(f.origin,foreignCh.channelId);
  const foreignAttach=await sock.timeout(1000).emitWithAck('interaction:attach-channel',{context:doc.context,channelId:foreignCh.channelId,routePath:'/p/'+foreignCh.channelId,bootProof:foreignBoot.bootProof!});
  assert.deepEqual(foreignAttach,{status:'unavailable',reason:'AUTH_REQUIRED'});

  // Attach own channel succeeds
  const ownAttach=await sock.timeout(1000).emitWithAck('interaction:attach-channel',{context:doc.context,channelId,routePath:'/p/'+channelId,bootProof:boot.bootProof!});
  assert.equal(ownAttach.status,'controlled');
  await new Promise(r=>setTimeout(r,30));

  // Live non-sensitive presentation succeeds on wb_present_session tab
  const liveOk=await f.owner.publish({workspaceId:'wb-a',view:'knowledge',channelMode:'auto'},{state:'available',provenance:{workspaceId:'wb-a'},data:{url:f.origin+'/?workspaceId=wb-a&view=knowledge',selection:{workspaceId:'wb-a',workspaceView:'knowledge'}}});
  assert.equal(liveOk.data.delivery.status,'applied');
  assert.deepEqual(appliedViews,['knowledge']);

  // Live sensitive presentation targeting repository/remote on wb_present_session-only tab is REJECTED with AUTH_REQUIRED without calling browser!
  for(const sensitiveView of ['repository','remote'] as const){
   const sensSel={workspaceId:'wb-a',workspaceView:sensitiveView};
   const rejected=await f.owner.publish({workspaceId:'wb-a',view:sensitiveView,channelMode:'auto'},{state:'available',provenance:{workspaceId:'wb-a'},data:{url:f.origin+'/'+encodeSelectionQuery(sensSel),selection:sensSel}});
   assert.equal(rejected.data.delivery.status,'rejected',sensitiveView);
   assert.equal(rejected.data.delivery.reason,'AUTH_REQUIRED',sensitiveView);
  }
  assert.deepEqual(appliedViews,['knowledge'],'browser must never receive sensitive view apply calls on a scoped tab');

  // wb_gui_detach_page permanently revokes channel AND revokes wb_present_session!
  const listed=await f.owner.call({operation:'pages'});
  const channelPage=listed.pages.find((p:any)=>p.channelId===channelId);
  assert.ok(channelPage);
  await f.owner.call({operation:'detach',pageHandle:channelPage.pageHandle});
  const sessAfterDetach=await fetch(f.origin+'/api/session',{headers:{Cookie:presentCookie}}).then(r=>r.json());
  assert.equal(sessAfterDetach.authenticated,false,'detach must permanently revoke bound wb_present_session');

  // Browser-initiated interaction:detach on a wb_present_session tab flushes both the { status:'detached' } ack and CHANNEL_REVOKED state before disconnecting!
  const handoff3=await f.owner.publish({workspaceId:'wb-a',view:'specifications',section:'questions',channelMode:'auto'},nonSensDest);
  const ch3Id=f.owner.activeChannel('wb-a')!.channelId;
  const redeemed3=await fetch(handoff3.data.url,{redirect:'manual'});
  const presentCookie3=redeemed3.headers.getSetCookie().find(c=>c.startsWith('wb_present_session='))!.split(';')[0]!;
  const boot3=await fetchChannelBootProof(f.origin,ch3Id,presentCookie3);
  const sock3=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Cookie:presentCookie3}});
  sockets.push(sock3);
  const stateEvents3:any[]=[];
  sock3.on('interaction:state',s=>stateEvents3.push(s));
  const doc3=await new Promise<any>(resolve=>{sock3.once('interaction:document',resolve);sock3.connect();});
  sock3.emit('presentation:state',{workspaceId:'wb-a',workspaceView:'specifications'});
  await sock3.timeout(1000).emitWithAck('interaction:attach-channel',{context:doc3.context,channelId:ch3Id,routePath:'/p/'+ch3Id,bootProof:boot3.bootProof!});
  const disconnected3=new Promise<void>(resolve=>sock3.once('disconnect',()=>resolve()));
  const detachAck=await sock3.timeout(1000).emitWithAck('interaction:detach',{context:doc3.context});
  assert.deepEqual(detachAck,{status:'detached'},'interaction:detach ack must flush cleanly before deferred disconnect');
  await Promise.race([disconnected3,new Promise((_,reject)=>setTimeout(()=>reject(new Error('SCOPED_SOCKET_NOT_DISCONNECTED')),1000))]);
  assert.equal(stateEvents3.some(s=>s.reason==='CHANNEL_REVOKED'),true,'CHANNEL_REVOKED state must reach browser before disconnect');
  const sess3After=await fetch(f.origin+'/api/session',{headers:{Cookie:presentCookie3}}).then(r=>r.json());
  assert.equal(sess3After.authenticated,false);
 }finally{
  for(const s of sockets)s.disconnect();
  for(const d of dispatchers)await d.dispose().catch(()=>{});
  await f.close();
 }
});

test('deep section anchors round-trip through navigation hash, resolvePresentation, and InteractionStatus renders Agent Live trigger with dialog Disconnect agent',async()=>{
 for(const section of PRESENTATION_SECTIONS){
  const encoded=encodeSelection({workspaceId:'wb-a',workspaceView:'specifications',section});
  assert.equal(decodeSelection(encoded)?.section,section);
  const sel=readSelection(encoded);
  assert.equal(sel.section,section);
  assert.equal(readSelection(selectionHash(sel)).section,section);
  const resolved=await resolvePresentation(decodeSelection(encoded)!,{revision:'r',capturedAt:'now',workspaces:[{id:'wb-a',slug:'A',available:true,specifications:[],artifacts:[],relationships:[],unresolved:[],timelines:[],notes:[],rules:[],repositories:[],metadata:{},counts:{specifications:0,notes:0,rules:0,skills:0},specificationCounts:null,latestSpec:null,latestCommit:null,activity:[],diagnostics:[]}],rules:[],defects:[],invocations:{state:'unavailable'},contracts:{catalog:'current',families:[]},diagnostics:[]} as any,{record:async()=>{throw Error('unexpected');},content:async()=>{throw Error('unexpected');}},new AbortController().signal);
  assert.equal(resolved.selection.section,section);
 }
 assert.equal(decodeSelection('#wb='+encodeURIComponent(JSON.stringify({workspaceId:'wb-a',workspaceView:'specifications',section:'invalid'}))),null);
 assert.equal(readSelection('#/workspace?workspace=wb-a&op=specifications&section=invalid').section,'');
 assert.equal(readSelection('#/workspace?workspace=wb-a&op=specifications&section=questions').section,'questions');
 assert.equal(initialSelection.section,'');

 const channelHtml=renderToStaticMarkup(createElement(InteractionStatus,{state:{status:'controlled',mode:'channel',channelId:'a'.repeat(32),owner:'agent-1',expiresAt:Date.now()+60000},approve:async()=>{},detach:async()=>{}}));
 assert.match(channelHtml,/Agent Live/);
 const dialogMatch=/<dialog[^>]*class="[^"]*\binteraction-dialog\b[^"]*"[^>]*>([\s\S]*?)<\/dialog>/.exec(channelHtml);
 assert.ok(dialogMatch,'expected .interaction-dialog markup');
 assert.match(dialogMatch[1],/<button[^>]*type="button"[^>]*>[\s\S]*?Disconnect agent<\/button>/);
 assert.doesNotMatch(channelHtml,/aria-label="Disconnect agent"/);
 assert.match(channelHtml,/data-wb-interaction-mode="channel"/);

 const revokedHtml=renderToStaticMarkup(createElement(InteractionStatus,{state:{status:'available',mode:'channel',channelId:'a'.repeat(32),reference:'wbgui1.test',reason:'CHANNEL_REVOKED'},approve:async()=>{},detach:async()=>{}}));
 assert.match(revokedHtml,/Channel revoked/);
 assert.match(revokedHtml,/permanently revoked/);

 const manualHtml=renderToStaticMarkup(createElement(InteractionStatus,{state:{status:'available',reference:'wbgui1.test'},approve:async()=>{},detach:async()=>{}}));
 assert.match(manualHtml,/Connect agent/);
 assert.match(manualHtml,/Copy page reference/);
});

test('remote view round-trips through navigation hash and presentation publishing while rejecting incompatible target selectors',async()=>{
 const encoded=encodeSelection({workspaceId:'wb-a',workspaceView:'remote'});
 assert.deepEqual(decodeSelection(encoded),{workspaceId:'wb-a',workspaceView:'remote'});
 assert.equal(readSelection(encoded).operation,'remote');
 const f=await fixture();
 try{
  let presented:any=null;
  await f.page(selection=>{presented=selection;return {status:'applied'};});
  const dest={state:'available' as const,provenance:{workspaceId:'wb-a'},data:{url:f.origin+'/'+encoded,selection:{workspaceId:'wb-a',workspaceView:'remote' as const}}};
  const out=await f.publish({workspaceId:'wb-a',view:'remote'},dest);
  assert.equal(out.data.delivery.status,'applied');
  assert.deepEqual(presented,{workspaceId:'wb-a',workspaceView:'remote'});
 }finally{await f.close();}
});

test('taskPlanContext and resolvePresentation treat null/undefined source_spec_id uniformly and resolve incoming stages.task_plan_id outline parents',async()=>{
 const outlineArt={
  id:'outline-direct',family:'outline-specification',artifactType:'outline-specification',title:'Direct Outline',
  schemaVersion:4,status:'verified',lifecycle:'active',
  path:'.work-bundle/orchestration/outline/active/outline-direct.outline.yaml',
  recordKey:'1'.repeat(64),contentRef:'a'.repeat(32),
  data:{artifact_type:'outline-specification',schema_version:4,id:'outline-direct',project:'wb',stages:[{id:'stage-1',execution_path:'lightweight',specification_id:null,task_plan_id:'task-plan-direct'}]},
  references:[],
 };
 const planNull={
  id:'task-plan-direct',family:'task-plan',artifactType:'task-plan',title:'Direct Task Plan',
  schemaVersion:3,status:'active',lifecycle:'active',
  path:'.work-bundle/orchestration/plan/active/task-plan-direct.task-plan.yaml',
  recordKey:'2'.repeat(64),contentRef:'b'.repeat(32),
  data:{artifact_type:'task-plan',schema_version:3,id:'task-plan-direct',project:'wb',source_spec_id:null},
  references:[],
 };
 const planUndefined={
  ...planNull,
  id:'task-plan-absent-source',
  path:'.work-bundle/orchestration/plan/active/task-plan-absent-source.task-plan.yaml',
  recordKey:'3'.repeat(64),
  data:{artifact_type:'task-plan',schema_version:3,id:'task-plan-absent-source',project:'wb'},
 };
 const baseWorkspace={
  id:'wb-a',slug:'A',available:true,specifications:[outlineArt],artifacts:[outlineArt,planNull,planUndefined],
  relationships:[
   {source:outlineArt.path,target:planNull.path,field:'stages.task_plan_id'},
   {source:outlineArt.path,target:planUndefined.path,field:'stages.task_plan_id'},
  ],
  unresolved:[],timelines:[],notes:[],rules:[],repositories:[],metadata:{},
  counts:{specifications:1,notes:0,rules:0,skills:0},specificationCounts:null,
  latestSpec:outlineArt,latestCommit:null,activity:[],diagnostics:[],
 } as any;

 const ctxNull=taskPlanContext(baseWorkspace,planNull);
 assert.equal(ctxNull.root?.id,'outline-direct');
 assert.equal(ctxNull.source,null);
 assert.deepEqual(ctxNull.breadcrumbs,[outlineArt.path,planNull.path]);

 const ctxUndefined=taskPlanContext(baseWorkspace,planUndefined);
 assert.equal(ctxUndefined.root?.id,'outline-direct');
 assert.equal(ctxUndefined.source,null);
 assert.deepEqual(ctxUndefined.breadcrumbs,[outlineArt.path,planUndefined.path]);

 const standaloneWorkspace={...baseWorkspace,relationships:[]};
 assert.deepEqual(taskPlanContext(standaloneWorkspace,planNull),{root:null,source:null,breadcrumbs:[planNull.path]});
 assert.deepEqual(taskPlanContext(standaloneWorkspace,planUndefined),{root:null,source:null,breadcrumbs:[planUndefined.path]});

 const conflictingWorkspace={...baseWorkspace,relationships:[{source:planNull.path,target:'.work-bundle/orchestration/spec/active/spec-ghost.spec.yaml',field:'source_spec_id'}]};
 assert.throws(()=>taskPlanContext(conflictingWorkspace,planNull),/TARGET_UNAVAILABLE/);

 const snapshot={revision:'r',capturedAt:'now',workspaces:[baseWorkspace],rules:[],defects:[],invocations:{state:'unavailable'},contracts:{catalog:'current',families:[]},diagnostics:[]} as any;
 for(const target of [planNull,planUndefined]){
  const resolved=await resolvePresentation(
   {workspaceId:'wb-a',workspaceView:'specifications',recordKey:target.recordKey},
   snapshot,
   {record:async()=>{throw Error('should resolve from fresh snapshot');},content:async()=>{throw Error('unexpected');}},
   new AbortController().signal,
  );
  assert.equal(resolved.selection.operation,'specifications');
  assert.equal(resolved.selection.specificationId,'outline-direct');
  assert.equal(resolved.selection.specificationFamily,'outline-specification');
  assert.equal(resolved.selection.artifactPath,target.path);
  assert.equal(resolved.selection.artifactFamily,'task-plan');
  assert.deepEqual(resolved.selection.breadcrumbs,[outlineArt.path,target.path]);
 }
});

test('createInteractionClient propagates lazy harness via register and in-place renew, and resolveHarnessForRequest verifies fullToken ownership and pins wb_present_session',async()=>{
 const root=privateFixtureDirectory('wb-present-harness-');
 const stateRoot=join(root,'private');
 const auth=new Auth(join(root,'gui.sqlite'));
 auth.create('test','synthetic-long-password');
 const tokenA=auth.login('test','synthetic-long-password')!;
 const tokenB=auth.login('test','synthetic-long-password')!;
 let origin='';
 const fakeFacade={
  reader:{configRoot:join(root,'absent'),invalidate:()=>{},snapshot:async()=>({workspaces:[]}),workspaceRoot:()=>undefined},
  presentDestination:async(workspaceId:string,view:any)=>({state:'available',provenance:{workspaceId},data:{url:origin+'/?workspaceId='+workspaceId+'&view='+view,selection:{workspaceId,workspaceView:view}}}),
 } as unknown as ObservationFacade;
 let presentation!:ReturnType<typeof attachPresentation>;
 const server=createServer(async(req,res)=>{
  const chunks:Buffer[]=[];for await(const c of req)chunks.push(c);
  const body=chunks.length?JSON.parse(Buffer.concat(chunks).toString('utf8')):{};
  const owner=typeof req.headers['x-wb-interaction-owner']==='string'?req.headers['x-wb-interaction-owner']:'';
  const send=(code:number,data:unknown)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
  if(!presentation.authorized(req)){send(403,{error:'PUBLISHER_DENIED'});return;}
  try{
   if(req.url===INTERACTION_PATH)send(200,await presentation.interact(body,owner));
   else if(req.url===CHANNEL_PATH)send(200,await presentation.createChannel(body,owner));
   else send(404,{error:'NOT_FOUND'});
  }catch(error){send(400,{error:error instanceof Error&&error.message==='OWNER_UNAVAILABLE'?'OWNER_UNAVAILABLE':'INTERACTION_UNAVAILABLE'});}
 });
 presentation=attachPresentation(server,auth,fakeFacade,stateRoot,'inst-harness',{reloadGraceMs:40});
 const sockets:Array<ReturnType<typeof io>>=[];
 const dispatchers:BrowserToolDispatcher[]=[];
 let clientA:ReturnType<typeof createInteractionClient>|undefined;
 let clientB:ReturnType<typeof createInteractionClient>|undefined;
 try{
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const port=(server.address() as {port:number}).port;
  origin='http://127.0.0.1:'+port;
  const locator=JSON.parse(readFileSync(join(stateRoot,'presentation-'+port+'.json'),'utf8'));

  // Reject 'general' on register and renew at the interaction schema boundary.
  const badReg=await fetch(origin+INTERACTION_PATH,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+locator.capability},body:JSON.stringify({operation:'register',harness:'general'})});
  assert.equal(badReg.status,400);

  let dynamicHarness:LiveSkillHarnessId|undefined;
  clientA=createInteractionClient(stateRoot,origin,'inst-harness',{getHarness:()=>dynamicHarness});
  clientB=createInteractionClient(stateRoot,origin,'inst-harness',{getHarness:()=>'antigravity'});

  // syncHarness before registration is a safe no-op (does not register prematurely).
  assert.equal(await clientA.syncHarness(),false);

  const chA=await clientA.createChannel('wb-a');
  const bootA=presentation.issueChannelBootProof(chA.channelId)!;

  const connectTab=async(cookie:string,channelId:string,bootProof:string,takeover=false)=>{
   const sock=io(origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:origin,Cookie:cookie}});
   sockets.push(sock);
   const disp=new BrowserToolDispatcher({name:'harness-page',version:'1'});
   await disp.connect(new SocketMcpTransport(sock));
   dispatchers.push(disp);
   const states:any[]=[];
   let resolveControlled:((state:any)=>void)|undefined;
   const controlledP=new Promise<any>(r=>{resolveControlled=r;});
   sock.on('interaction:state',s=>{states.push(s);if(s.status==='controlled')resolveControlled?.(s);});
   const docP=new Promise<any>(r=>sock.once('interaction:document',r));
   sock.on('connect',()=>sock.emit('presentation:state',{workspaceId:'wb-a',workspaceView:'skills'}));
   sock.connect();
   const doc=await docP;
   const ack=await sock.timeout(2000).emitWithAck('interaction:attach-channel',{context:doc.context,channelId,routePath:'/p/'+channelId,bootProof,...(takeover?{takeover:true}:{})});
   const controlled=ack.status==='controlled'?ack:ack.status==='available'?await Promise.race([controlledP,new Promise((_,rej)=>setTimeout(()=>rej(new Error('CONTROLLED_TIMEOUT')),1000))]):undefined;
   return {sock,doc,ack,controlled,states};
  };

  const tab1=await connectTab('wb_session='+tokenA,chA.channelId,bootA);
  assert.equal(tab1.ack.channelId,chA.channelId);
  assert.deepEqual(presentation.resolveHarnessForRequest({scope:'full',fullToken:tokenA},tab1.doc.documentRef),{connected:true});

  // In-place renew via syncHarness updates harness without revoking chA and pushes interaction:state to Tab 1.
  const updatedState=new Promise<any>(resolve=>{
   const check=(s:any)=>{if(s.status==='controlled'&&s.harness==='cursor'){tab1.sock.off('interaction:state',check);resolve(s);}};
   tab1.sock.on('interaction:state',check);
  });
  dynamicHarness='cursor';
  assert.equal(await clientA.syncHarness(),true);
  assert.equal(await clientA.syncHarness(),false);
  const pushed=await Promise.race([updatedState,new Promise((_,rej)=>setTimeout(()=>rej(new Error('HARNESS_STATE_TIMEOUT')),1000))]);
  assert.equal(pushed.harness,'cursor');
  assert.equal(presentation.isChannelLive(chA.channelId),true);

  // Full session checks fullToken ownership and rejects missing, array, or foreign-token headers.
  assert.deepEqual(presentation.resolveHarnessForRequest({scope:'full',fullToken:tokenA},tab1.doc.documentRef),{connected:true,harness:'cursor'});
  assert.deepEqual(presentation.resolveHarnessForRequest({scope:'full',fullToken:tokenA},undefined),{connected:false});
  assert.deepEqual(presentation.resolveHarnessForRequest({scope:'full',fullToken:tokenA},[tab1.doc.documentRef]),{connected:false});
  assert.deepEqual(presentation.resolveHarnessForRequest({scope:'full',fullToken:tokenB},tab1.doc.documentRef),{connected:false});

  // CHANNEL_OCCUPIED tab resolves disconnected; takeover switches resolution from Tab 1 to Tab 2.
  const tab2=await connectTab('wb_session='+tokenA,chA.channelId,bootA);
  assert.deepEqual(tab2.ack,{status:'unavailable',reason:'CHANNEL_OCCUPIED'});
  assert.deepEqual(presentation.resolveHarnessForRequest({scope:'full',fullToken:tokenA},tab2.doc.documentRef),{connected:false});
  const takeAck=await tab2.sock.timeout(1000).emitWithAck('interaction:attach-channel',{context:tab2.doc.context,channelId:chA.channelId,routePath:'/p/'+chA.channelId,bootProof:bootA,takeover:true});
  assert.equal(takeAck.status,'controlled');
  assert.equal(takeAck.harness,'cursor');
  assert.deepEqual(presentation.resolveHarnessForRequest({scope:'full',fullToken:tokenA},tab1.doc.documentRef),{connected:false});
  assert.deepEqual(presentation.resolveHarnessForRequest({scope:'full',fullToken:tokenA},tab2.doc.documentRef),{connected:true,harness:'cursor'});

  // Scoped wb_present_session pins exclusively to its own channelId (ignoring Tab 2's header),
  // and full wb_session cannot resolve a scoped socket's documentRef.
  const chB=await clientB.createChannel('wb-a');
  const ticket=auth.mintPresentationTicket({channelId:chB.channelId,workspaceId:'wb-a',instanceId:'inst-harness'});
  const redeemed=auth.redeemPresentationTicket(ticket,chB.channelId,'inst-harness')!;
  const bootB=presentation.issueChannelBootProof(chB.channelId)!;
  const scopedTab=await connectTab('wb_present_session='+redeemed.token,chB.channelId,bootB);
  assert.equal(scopedTab.controlled?.harness,'antigravity');
  assert.deepEqual(presentation.resolveHarnessForRequest({scope:'presentation',presentChannelId:chB.channelId},tab2.doc.documentRef),{connected:true,harness:'antigravity'});
  assert.deepEqual(presentation.resolveHarnessForRequest({scope:'full',fullToken:tokenA},scopedTab.doc.documentRef),{connected:false});

  // Revoking chB flips scoped resolution to disconnected.
  await scopedTab.sock.timeout(1000).emitWithAck('interaction:detach',{context:scopedTab.doc.context});
  assert.deepEqual(presentation.resolveHarnessForRequest({scope:'presentation',presentChannelId:chB.channelId}),{connected:false});

  // Logging out tokenA flips full-session resolution to disconnected.
  auth.logout(tokenA);
  presentation.logout(tokenA);
  assert.deepEqual(presentation.resolveHarnessForRequest({scope:'full',fullToken:tokenA},tab2.doc.documentRef),{connected:false});
 }finally{
  await clientA?.close();
  await clientB?.close();
  for(const s of sockets)s.disconnect();
  for(const d of dispatchers)await d.dispose().catch(()=>{});
  await presentation.close();
  if(server.listening)await new Promise<void>(r=>server.close(()=>r()));
  auth.close();
  rmSync(root,{recursive:true,force:true});
 }
});
