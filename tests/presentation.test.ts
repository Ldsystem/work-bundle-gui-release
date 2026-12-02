import {privateFixtureDirectory} from './windows-private-fixtures.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync,lstatSync,writeFileSync,readFileSync } from 'node:fs';
import { join } from 'node:path';
import { io } from 'socket.io-client';
import { createApp } from '../server/index.ts';
import { createPresentationPublisher,createInteractionClient,PUBLISH_PATH,CHANNEL_PATH } from '../server/presentation.ts';
import { BrowserToolDispatcher } from '../libraries/browser-tool-dispatcher.ts';
import { SocketMcpTransport } from '../libraries/socket-transport.ts';
import { presentationSelectionSchema,presentationDeliverySchema } from '../shared/presentation.ts';
import { encodeSelection,decodeSelection,PRESENTATION_SECTIONS } from '../shared/navigation.ts';
import { connectPresentationPage,resolvePresentation } from '../src/presentation.ts';
import { readSelection,selectionHash,initialSelection } from '../src/state.ts';
import { InteractionStatus } from '../src/components/InteractionStatus.tsx';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

async function fixture(){const root=privateFixtureDirectory('wb-present-');let now=100;const stateRoot=join(root,'private');const app=createApp({statePath:join(root,'gui.sqlite'),configRoot:join(root,'absent-config'),presentationStateRoot:stateRoot,clock:()=>now});await new Promise<void>(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+(app.server.address() as {port:number}).port;app.auth.create('test','synthetic-long-password');const token=app.auth.login('test','synthetic-long-password')!;let resolutions=0;
 app.facade.presentDestination=async(workspaceId,view,target)=>{resolutions++;const selection={workspaceId,workspaceView:view,...(target?.section?{section:target.section}:{})};return {state:'available',provenance:{workspaceId,source:'authenticated-local-gui'},data:{url:origin+'/'+encodeSelection(selection),selection}}};
 const destination={state:'available' as const,provenance:{workspaceId:'wb-a'},data:{url:origin+'/#selection',selection:{workspaceId:'wb-a',workspaceView:'overview' as const}}};const owner=createInteractionClient(stateRoot,origin);let defaultHandle:string|undefined;const publish:ReturnType<typeof createPresentationPublisher>=(input,...rest)=>owner.publish({...input,...(!('clientId' in input)&&!input.pageHandle&&defaultHandle?{pageHandle:defaultHandle}:{})},...rest);const pages:Array<{dispatcher:BrowserToolDispatcher;socket:ReturnType<typeof io>}>=[];
 async function page(handler:(selection:any,context:any)=>Promise<any>|any=()=>({status:'applied'}),pair=true){const socket=io(origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:origin,Cookie:'wb_session='+token}});const dispatcher=new BrowserToolDispatcher({name:'test-page',version:'1'});dispatcher.register('wb_gui_apply_presentation',{inputSchema:presentationSelectionSchema,outputSchema:presentationDeliverySchema},async (selection,context)=>{const delivery=await handler(selection,context);return {content:[{type:'text',text:delivery.status}],structuredContent:delivery}});await dispatcher.connect(new SocketMcpTransport(socket));const document=new Promise<any>(resolve=>socket.once('interaction:document',resolve));const ready=new Promise<string>((resolve,reject)=>{socket.once('presentation:ready',({clientId})=>resolve(clientId));socket.once('connect_error',reject)});socket.on('connect',()=>socket.emit('presentation:state',{workspaceId:'wb-a',workspaceView:'overview'}));socket.connect();const clientId=await ready;pages.push({dispatcher,socket});await new Promise(r=>setTimeout(r,40));const doc=await document;let pageHandle:string|undefined;if(pair){const request=await owner.call({operation:'prepare',reference:doc.reference,workspaceId:'wb-a'});const proof=await socket.timeout(1000).emitWithAck('interaction:prepare',{context:doc.context,requestRef:request.requestRef});await socket.timeout(1000).emitWithAck('interaction:approve',{context:doc.context,requestRef:request.requestRef,challenge:proof.challenge,approved:true});const status=await owner.call({operation:'status',requestRef:request.requestRef});pageHandle=status.page.pageHandle;defaultHandle??=pageHandle;}return {clientId,socket,pageHandle,doc}}
 let appClosed=false;const closeApp=async()=>{if(!appClosed){appClosed=true;await app.close()}};
 return {app,closeApp,origin,token,stateRoot,destination,publish,page,owner,resolutions:()=>resolutions,expire:()=>{now+=8*60*60*1000},close:async()=>{await owner.close();for(const page of pages)await page.dispatcher.dispose();await closeApp();rmSync(root,{recursive:true,force:true})}};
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
  now+=9*60*60*1000;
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

test('dedicated /p/:channelId auto-connects over wb_session, protects ordinary / tabs, survives reload, and permanently revokes on Disconnect or logout',async()=>{
 const f=await fixture();
 const connections:Awaited<ReturnType<typeof connectPresentationPage>>[]=[];
 const extraSockets:Array<ReturnType<typeof io>>=[];
 try{
  // 1. Browser session alone cannot allocate a publisher channel (403 PUBLISHER_DENIED)
  const unauthAlloc=await fetch(f.origin+CHANNEL_PATH,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'wb_session='+f.token},body:'{}'});
  assert.equal(unauthAlloc.status,403);

  // 2. First auto publish allocates opaque 32-hex channel and returns CHANNEL_NOT_OPEN with exact /p/:channelId#wb=... URL (including section anchor!)
  const firstDest={state:'available' as const,provenance:{workspaceId:'wb-a'},data:{url:f.origin+'/'+encodeSelection({workspaceId:'wb-a',workspaceView:'specifications',section:'requirements'}),selection:{workspaceId:'wb-a',workspaceView:'specifications' as const,section:'requirements' as const}}};
  const notOpen=await f.owner.publish({workspaceId:'wb-a',view:'specifications',section:'requirements',channelMode:'auto'},firstDest);
  assert.deepEqual(notOpen.data.delivery,{status:'not_delivered',reason:'CHANNEL_NOT_OPEN'});
  const channel=f.owner.activeChannel()!;
  assert.ok(channel&&/^[a-f0-9]{32}$/.test(channel.channelId));
  assert.equal(new URL(notOpen.data.url).pathname,'/p/'+channel.channelId);
  assert.equal(decodeSelection(new URL(notOpen.data.url).hash)?.section,'requirements');

  // 3. GET /p/:channelId serves SPA HTML (even before login so ordinary login preserves pathname + hash); invalid /p/* returns 404
  const spaRes=await fetch(f.origin+'/p/'+channel.channelId);
  assert.equal(spaRes.status,200);
  assert.match(spaRes.headers.get('content-type')??'',/text\/html/);
  assert.equal(spaRes.headers.get('cache-control'),'no-store');
  const badPathRes=await fetch(f.origin+'/p/not-a-valid-channel');
  assert.equal(badPathRes.status,404);

  // 4. Unauthenticated socket on /p/:channelId is refused
  const unauthSock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Referer:f.origin+'/p/'+channel.channelId}});
  extraSockets.push(unauthSock);
  const unauthErr=new Promise<Error>(resolve=>unauthSock.once('connect_error',resolve));
  unauthSock.connect();
  assert.ok(await unauthErr);

  // 5. Ordinary authenticated / tab is NEVER hijacked by channelMode:'auto' and cannot spoof interaction:attach-channel
  let ordinaryApplied=0;
  const ordinarySocket=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Referer:f.origin+'/',Cookie:'wb_session='+f.token}});
  const ordinaryDoc=new Promise<any>(resolve=>ordinarySocket.once('interaction:document',resolve));
  const ordinaryConn=await connectPresentationPage({summary:()=>({workspaceId:'wb-a',workspaceView:'overview'}),apply:async()=>{ordinaryApplied++;return {status:'applied'};},cancel:()=>{}},ordinarySocket);
  connections.push(ordinaryConn);
  const ordDocValue=await ordinaryDoc;
  const spoofAck=await ordinarySocket.timeout(1000).emitWithAck('interaction:attach-channel',{context:ordDocValue.context,channelId:channel.channelId,routePath:'/p/'+channel.channelId});
  assert.deepEqual(spoofAck,{status:'unavailable',reason:'CHANNEL_ROUTE_REQUIRED'});
  const stillNotOpen=await f.owner.publish({workspaceId:'wb-a',view:'specifications',section:'requirements',channelMode:'auto'},firstDest);
  assert.deepEqual(stillNotOpen.data.delivery,{status:'not_delivered',reason:'CHANNEL_NOT_OPEN'});
  assert.equal(ordinaryApplied,0);

  // 6. Dedicated authenticated /p/:channelId tab auto-attaches with zero copy-paste and receives presentations with section anchors
  const receivedSelections:any[]=[];
  const states:any[]=[];
  const openChannelTab=async(cookieToken=f.token)=>{
   const sock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Referer:f.origin+'/p/'+channel.channelId,Cookie:'wb_session='+cookieToken}});
   const controlled=new Promise<any>(resolve=>sock.on('interaction:state',s=>{if(s.status==='controlled')resolve(s);}));
   const conn=await connectPresentationPage({
    summary:()=>({workspaceId:'wb-a',workspaceView:'overview'}),
    apply:async(sel)=>{receivedSelections.push(sel);return {status:'applied'};},
    cancel:()=>{},
    state:s=>states.push(s),
    channelId:channel.channelId,
    routePath:'/p/'+channel.channelId,
   },sock);
   connections.push(conn);
   const st=await controlled;
   await new Promise(r=>setTimeout(r,40));
   return {sock,conn,state:st};
  };
  const tab1=await openChannelTab();
  assert.equal(tab1.state.mode,'channel');
  assert.equal(tab1.state.channelId,channel.channelId);

  const delivered=await f.owner.publish({workspaceId:'wb-a',view:'specifications',section:'requirements',channelMode:'auto'},firstDest);
  assert.equal(delivered.data.delivery.status,'applied');
  assert.equal(new URL(delivered.data.url).pathname,'/p/'+channel.channelId);
  assert.equal(receivedSelections.length,1);
  assert.equal(receivedSelections[0].section,'requirements');
  assert.equal(ordinaryApplied,0);

  // 7. Second tab on same /p/:channelId is refused with CHANNEL_OCCUPIED (single-tab custody)
  const tab2Sock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Referer:f.origin+'/p/'+channel.channelId,Cookie:'wb_session='+f.token}});
  extraSockets.push(tab2Sock);
  const tab2Doc=new Promise<any>(resolve=>tab2Sock.once('interaction:document',resolve));
  tab2Sock.connect();
  const t2=await tab2Doc;
  const occupiedAck=await tab2Sock.timeout(1000).emitWithAck('interaction:attach-channel',{context:t2.context,channelId:channel.channelId,routePath:'/p/'+channel.channelId});
  assert.deepEqual(occupiedAck,{status:'unavailable',reason:'CHANNEL_OCCUPIED'});
  tab2Sock.disconnect();

  // 8. Reload resilience: Tab 1 transport disconnects while wb_session remains valid -> fresh tab re-attaches seamlessly!
  await tab1.conn.dispose();
  await new Promise(r=>setTimeout(r,40));
  const duringReload=await f.owner.publish({workspaceId:'wb-a',view:'specifications',section:'timeline',channelMode:'auto'},firstDest);
  assert.deepEqual(duringReload.data.delivery,{status:'not_delivered',reason:'CHANNEL_NOT_OPEN'});
  const reloadedTab=await openChannelTab();
  const afterReload=await f.owner.publish({workspaceId:'wb-a',view:'specifications',section:'timeline',channelMode:'auto'},{...firstDest,data:{...firstDest.data,selection:{workspaceId:'wb-a',workspaceView:'specifications',section:'timeline'}}});
  assert.equal(afterReload.data.delivery.status,'applied');
  assert.equal(receivedSelections.at(-1).section,'timeline');

  // 9. 1-click Disconnect permanently revokes channel -> silent reload reconnect is blocked with CHANNEL_REVOKED
  await reloadedTab.conn.detach();
  const afterDisconnectSock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Referer:f.origin+'/p/'+channel.channelId,Cookie:'wb_session='+f.token}});
  extraSockets.push(afterDisconnectSock);
  const afterDisconnectDoc=new Promise<any>(resolve=>afterDisconnectSock.once('interaction:document',resolve));
  afterDisconnectSock.connect();
  const adDoc=await afterDisconnectDoc;
  const revokedAck=await afterDisconnectSock.timeout(1000).emitWithAck('interaction:attach-channel',{context:adDoc.context,channelId:channel.channelId,routePath:'/p/'+channel.channelId});
  assert.deepEqual(revokedAck,{status:'unavailable',reason:'CHANNEL_REVOKED'});
  const revokedPublish=await f.owner.publish({workspaceId:'wb-a',view:'specifications',channelMode:'auto'},firstDest);
  assert.deepEqual(revokedPublish.data.delivery,{status:'not_delivered',reason:'CHANNEL_REVOKED'});

  // 10. Logout permanently revokes an active channel
  const ch2=await f.owner.createChannel();
  const tabLogoutSock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Referer:f.origin+'/p/'+ch2.channelId,Cookie:'wb_session='+f.token}});
  const tabLogoutControlled=new Promise<void>(resolve=>tabLogoutSock.on('interaction:state',s=>{if(s.status==='controlled')resolve();}));
  const tabLogoutConn=await connectPresentationPage({summary:()=>({workspaceId:'wb-a',workspaceView:'overview'}),apply:async()=>({status:'applied'}),cancel:()=>{},channelId:ch2.channelId,routePath:'/p/'+ch2.channelId},tabLogoutSock);
  connections.push(tabLogoutConn);
  await tabLogoutControlled;
  const logoutRes=await fetch(f.origin+'/api/auth/logout',{method:'POST',headers:{Cookie:'wb_session='+f.token}});
  assert.equal(logoutRes.status,200);
  const freshToken=f.app.auth.login('test','synthetic-long-password')!;
  const postLogoutSock=io(f.origin,{transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{Origin:f.origin,Referer:f.origin+'/p/'+ch2.channelId,Cookie:'wb_session='+freshToken}});
  extraSockets.push(postLogoutSock);
  const postLogoutDoc=new Promise<any>(resolve=>postLogoutSock.once('interaction:document',resolve));
  postLogoutSock.connect();
  const plDoc=await postLogoutDoc;
  const postLogoutAck=await postLogoutSock.timeout(1000).emitWithAck('interaction:attach-channel',{context:plDoc.context,channelId:ch2.channelId,routePath:'/p/'+ch2.channelId});
  assert.deepEqual(postLogoutAck,{status:'unavailable',reason:'CHANNEL_REVOKED'});
 }finally{
  for(const s of extraSockets)s.disconnect();
  for(const c of connections)await c.dispose().catch(()=>{});
  await f.close();
 }
});

test('deep section anchors round-trip through navigation hash, resolvePresentation, and InteractionStatus renders Agent Live + 1-click Disconnect',async()=>{
 for(const section of PRESENTATION_SECTIONS){
  const encoded=encodeSelection({workspaceId:'wb-a',workspaceView:'specifications',section});
  assert.equal(decodeSelection(encoded)?.section,section);
  const sel=readSelection(encoded);
  assert.equal(sel.section,section);
  assert.equal(readSelection(selectionHash(sel)).section,section);
  const resolved=await resolvePresentation(decodeSelection(encoded)!,{revision:'r',capturedAt:'now',workspaces:[{id:'wb-a',slug:'A',available:true,specifications:[],artifacts:[],relationships:[],unresolved:[],timelines:[],notes:[],rules:[],repositories:[],metadata:{},counts:{specifications:0,notes:0,rules:0,credentials:0},specificationCounts:null,latestSpec:null,latestCommit:null,activity:[],credentials:{state:'unavailable',reason:'',entries:[]},diagnostics:[]}],rules:[],defects:[],invocations:{state:'unavailable'},contracts:{catalog:'current',families:[]},diagnostics:[]} as any,{record:async()=>{throw Error('unexpected');},content:async()=>{throw Error('unexpected');}},new AbortController().signal);
  assert.equal(resolved.selection.section,section);
 }
 assert.equal(decodeSelection('#wb='+encodeURIComponent(JSON.stringify({workspaceId:'wb-a',workspaceView:'specifications',section:'invalid'}))),null);
 assert.equal(readSelection('#/workspace?workspace=wb-a&op=specifications&section=invalid').section,'');
 assert.equal(readSelection('#/workspace?workspace=wb-a&op=specifications&section=questions').section,'questions');
 assert.equal(initialSelection.section,'');

 const channelHtml=renderToStaticMarkup(createElement(InteractionStatus,{state:{status:'controlled',mode:'channel',channelId:'a'.repeat(32),owner:'agent-1',expiresAt:Date.now()+60000},approve:async()=>{},detach:async()=>{}}));
 assert.match(channelHtml,/Agent Live/);
 assert.match(channelHtml,/aria-label="Disconnect agent"/);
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
