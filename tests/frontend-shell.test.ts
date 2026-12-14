import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {
 readLivePreference,
 observationReady,
 canRenderProgressively,
 WorkspaceInvalidationBus,
 LIVE_REFRESH_KEY,
} from '../src/refresh.tsx';
import {
 AppNoticeStack,
 headerLinkHref,
 layoutModeFor,
 railCollapsedForMode,
 shouldToggleRailKey,
 LiveIndicator,
 OperationalSidebar,
 ScopedPresentationBadge,
} from '../src/App.tsx';
import {
 FullLoginDialog,
 attachClosedByFallback,
 attachNativeAutofocus,
 handleFullLoginDialogCancel,
 handleFullLoginDialogClose,
} from '../src/components/FullLoginDialog.tsx';
import {WorkspaceConsole} from '../src/components/workspace/WorkspaceConsole.tsx';
import {Overview} from '../src/components/workspace/Overview.tsx';
import {ChannelStatusBanner,InteractionStatus} from '../src/components/InteractionStatus.tsx';
import TaskTimeline from '../src/components/TaskTimeline.tsx';
import {
 connectPresentationPage,
 DEFAULT_SOCKET_OPTIONS,
 readChannelBootProof,
} from '../src/presentation.ts';
import type {InteractionState} from '../shared/interaction.ts';
import {initialSelection} from '../src/state.ts';
import type {Snapshot,Workspace} from '../shared/contracts.ts';

test('readLivePreference defaults to Event-Driven Live (true) when unset or unavailable, and honors explicit Paused (false)',()=>{
 assert.equal(readLivePreference({getItem:()=>null}),true);
 assert.equal(readLivePreference({getItem:()=>'true'}),true);
 assert.equal(readLivePreference({getItem:()=>'false'}),false);
 assert.equal(readLivePreference({getItem:()=>{throw new Error('storage disabled')}}),true);
 assert.equal(LIVE_REFRESH_KEY,'workbundle.liveRefresh');
});

test('layoutModeFor separates Operational mode (Dashboard/Overview) from Focused Topic mode',()=>{
 assert.equal(layoutModeFor({...initialSelection,view:'dashboard'}),'operational');
 assert.equal(layoutModeFor({...initialSelection,view:'workspace',operation:'overview'}),'operational');
 for(const op of ['specifications','flows','knowledge','agenda','rules','credentials','repository','remote'] as const){
  assert.equal(layoutModeFor({...initialSelection,view:'workspace',operation:op}),'focused',op);
 }
});

test('railCollapsedForMode auto-collapses in focused topic views and expands in operational views unless explicitly overridden',()=>{
 assert.equal(railCollapsedForMode('operational','auto'),false);
 assert.equal(railCollapsedForMode('focused','auto'),true);
 assert.equal(railCollapsedForMode('focused','expanded'),false);
 assert.equal(railCollapsedForMode('operational','collapsed'),true);
});

test('shouldToggleRailKey toggles on plain "[" and ignores editable targets and modified shortcuts',()=>{
 const base={key:'[',ctrlKey:false,metaKey:false,altKey:false,defaultPrevented:false,target:{tagName:'DIV',isContentEditable:false}};
 assert.equal(shouldToggleRailKey(base),true);
 assert.equal(shouldToggleRailKey({...base,target:null}),true);
 assert.equal(shouldToggleRailKey({...base,key:']'}),false);
 assert.equal(shouldToggleRailKey({...base,ctrlKey:true}),false);
 assert.equal(shouldToggleRailKey({...base,metaKey:true}),false);
 assert.equal(shouldToggleRailKey({...base,altKey:true}),false);
 assert.equal(shouldToggleRailKey({...base,defaultPrevented:true}),false);
 for(const tagName of ['INPUT','TEXTAREA','SELECT','input']){
  assert.equal(shouldToggleRailKey({...base,target:{tagName,isContentEditable:false}}),false,tagName);
 }
 assert.equal(shouldToggleRailKey({...base,target:{tagName:'DIV',isContentEditable:true}}),false);
 assert.equal(shouldToggleRailKey({...base,target:{tagName:'DIV',getAttribute:(n:string)=>n==='contenteditable'?'true':null}}),false);
 assert.equal(shouldToggleRailKey({...base,target:{tagName:'DIV',closest:(s:string)=>s.includes('.monaco-editor')?{}:null}}),false);
});

test('LiveIndicator renders visible Live, Paused, and Refresh failed pills without hover-only hiding',()=>{
 const liveHtml=renderToStaticMarkup(createElement(LiveIndicator,{capturedAt:'2026-11-21T12:00:00Z',failed:false,live:true,inFlight:false,toggle:()=>{},refresh:()=>{}}));
 assert.match(liveHtml,/>Live</);
 assert.match(liveHtml,/aria-pressed="true"/);
 const pausedHtml=renderToStaticMarkup(createElement(LiveIndicator,{capturedAt:'2026-11-21T12:00:00Z',failed:false,live:false,inFlight:false,toggle:()=>{},refresh:()=>{}}));
 assert.match(pausedHtml,/>Paused</);
 assert.match(pausedHtml,/aria-pressed="false"/);
 assert.match(pausedHtml,/aria-label="Refresh now"/);
 const failedHtml=renderToStaticMarkup(createElement(LiveIndicator,{capturedAt:'2026-11-21T12:00:00Z',failed:true,live:true,inFlight:false,toggle:()=>{},refresh:()=>{}}));
 assert.match(failedHtml,/>Refresh failed</);
});

test('WorkspaceConsole renders collapsible left rail with topic navigation and workspace switcher',()=>{
 const ws={id:'wb-alpha',slug:'Alpha',available:true,metadata:{},repositories:[],specifications:[],artifacts:[],relationships:[],unresolved:[],timelines:[],notes:[],rules:[],counts:{specifications:1,notes:0,rules:0,credentials:0},specificationCounts:null,latestSpec:null,latestCommit:null,activity:[],credentials:{state:'unavailable',reason:'',entries:[]},diagnostics:[]} as Workspace;
 const expanded=renderToStaticMarkup(createElement(WorkspaceConsole,{
  workspaces:[ws],
  workspace:ws,
  selection:{...initialSelection,view:'workspace',workspaceId:'wb-alpha',operation:'specifications'},
  collapsed:false,
  onToggleCollapse:()=>{},
  navigate:()=>{},
 }));
 assert.match(expanded,/aria-expanded="true"/);
 assert.match(expanded,/Specifications/);
 assert.match(expanded,/Business flow/);
 assert.match(expanded,/Repository/);
 assert.match(expanded,/Remote/);
 assert.match(expanded,/data-operation="remote"/);
 assert.match(expanded,/Alpha/);

 const collapsed=renderToStaticMarkup(createElement(WorkspaceConsole,{
  workspaces:[ws],
  workspace:ws,
  selection:{...initialSelection,view:'workspace',workspaceId:'wb-alpha',operation:'specifications'},
  collapsed:true,
  onToggleCollapse:()=>{},
  navigate:()=>{},
 }));
 assert.match(collapsed,/is-collapsed/);
 assert.match(collapsed,/aria-expanded="false"/);
 assert.match(collapsed,/data-operation="specifications"/);
});

test('WorkspaceInvalidationBus ref-counts workspace subscriptions and delivers only matching events',()=>{
 const calls:Array<{op:'sub'|'unsub';workspaceId:string}>=[];
 const bus=new WorkspaceInvalidationBus();
 bus.setTransport({
  subscribe:workspaceId=>calls.push({op:'sub',workspaceId}),
  unsubscribe:workspaceId=>calls.push({op:'unsub',workspaceId}),
 });
 const receivedA:string[]=[];
 const receivedB:string[]=[];
 const offA1=bus.subscribe('wb-1',e=>receivedA.push('1:'+e.revision));
 const offA2=bus.subscribe('wb-1',e=>receivedA.push('2:'+e.revision));
 const offB=bus.subscribe('wb-2',e=>receivedB.push(e.revision));
 assert.deepEqual(calls,[{op:'sub',workspaceId:'wb-1'},{op:'sub',workspaceId:'wb-2'}]);
 assert.deepEqual(bus.watchedWorkspaceIds().sort(),['wb-1','wb-2']);

 bus.emit({workspaceId:'wb-1',revision:'rev-1'});
 assert.deepEqual(receivedA,['1:rev-1','2:rev-1']);
 assert.deepEqual(receivedB,[]);

 offA1();
 assert.deepEqual(calls,[{op:'sub',workspaceId:'wb-1'},{op:'sub',workspaceId:'wb-2'}],'second subscriber keeps watch alive');
 offA2();
 assert.deepEqual(calls,[{op:'sub',workspaceId:'wb-1'},{op:'sub',workspaceId:'wb-2'},{op:'unsub',workspaceId:'wb-1'}]);
 offB();
 assert.deepEqual(bus.watchedWorkspaceIds(),[]);

 const remoteEvents:string[]=[];
 const offRemote=bus.subscribeRemote(ev=>remoteEvents.push(ev.revision));
 assert.equal(bus.remoteListenerCount(),1);
 bus.emitRemote({scope:'remote',revision:'rem-1'});
 assert.deepEqual(remoteEvents,['rem-1']);
 offRemote();
 assert.equal(bus.remoteListenerCount(),0);
 bus.emitRemote({scope:'remote',revision:'rem-2'});
 assert.deepEqual(remoteEvents,['rem-1']);
});

test('DEFAULT_SOCKET_OPTIONS enables bounded reconnection and connectPresentationPage forwards workspace:invalidated and resubscribes on reconnect',async()=>{
 assert.equal(DEFAULT_SOCKET_OPTIONS.reconnection,true);
 assert.ok(typeof DEFAULT_SOCKET_OPTIONS.reconnectionAttempts==='number'&&DEFAULT_SOCKET_OPTIONS.reconnectionAttempts>0&&DEFAULT_SOCKET_OPTIONS.reconnectionAttempts<=20);
 assert.ok(typeof DEFAULT_SOCKET_OPTIONS.reconnectionDelayMax==='number'&&DEFAULT_SOCKET_OPTIONS.reconnectionDelayMax<=30000);

 class FakeSocket extends EventEmitter {
  connected=false;
  emitted:Array<{event:string;payload:unknown}>=[];
  io=new EventEmitter();
  override emit(event:string|symbol,...args:any[]):boolean{
   if(typeof event==='string'){this.emitted.push({event,payload:args[0]});}
   return true;
  }
  trigger(event:string,...args:any[]){return EventEmitter.prototype.emit.call(this,event,...args);}
  connect(){this.connected=true;this.trigger('connect');return this;}
  disconnect(){this.connected=false;this.trigger('disconnect');return this;}
  timeout(){return {emitWithAck:async()=>({status:'detached'})};}
 }
 const fake=new FakeSocket();
 const invalidated:Array<{workspaceId:string;revision:string}>=[];
 const remoteInvalidated:Array<{scope:string;revision:string}>=[];
 let reconnects=0;
 const page=await connectPresentationPage({
  summary:()=>({workspaceId:'wb-1',workspaceView:'specifications'}),
  apply:async()=>({status:'applied'}),
  cancel:()=>{},
  onWorkspaceInvalidated:e=>invalidated.push(e),
  onRemoteInvalidated:e=>remoteInvalidated.push(e),
  onReconnect:()=>{reconnects++;},
 },fake as any);

 page.subscribeWorkspace('wb-2');
 assert.ok(fake.emitted.some(e=>e.event==='workspace:subscribe'&&JSON.stringify(e.payload)===JSON.stringify({workspaceId:'wb-2'})));
 fake.trigger('workspace:invalidated',{workspaceId:'wb-2',revision:'r42'});
 fake.trigger('workspace:invalidated',{workspaceId:'',revision:'bad'});
 assert.deepEqual(invalidated,[{workspaceId:'wb-2',revision:'r42'}]);
 fake.trigger('remote:invalidated',{scope:'remote',revision:'rem-9'});
 fake.trigger('remote:invalidated',{scope:'other',revision:'bad'});
 assert.deepEqual(remoteInvalidated,[{scope:'remote',revision:'rem-9'}]);

 // Simulate disconnect + bounded reconnect
 fake.emitted.length=0;
 fake.connected=false;fake.trigger('disconnect');
 fake.io.emit('reconnect_attempt',1);
 fake.connected=true;fake.trigger('connect');
 assert.equal(reconnects,1);
 assert.ok(fake.emitted.some(e=>e.event==='workspace:subscribe'&&JSON.stringify(e.payload)===JSON.stringify({workspaceIds:['wb-2']})));

 page.unsubscribeWorkspace('wb-2');
 assert.ok(fake.emitted.some(e=>e.event==='workspace:unsubscribe'&&JSON.stringify(e.payload)===JSON.stringify({workspaceId:'wb-2'})));

 await page.dispose();
});

test('canRenderProgressively allows Overview at summary projection while keeping observationReady false and other unready views gated',()=>{
 const overviewQuery={view:'workspace',workspaceId:'wb-a',operation:'overview'} as const;
 assert.equal(canRenderProgressively(null,overviewQuery),false);

 const dashboardSnapshot={
  request:{view:'dashboard'},
  workspaces:[{id:'wb-a',available:true,projection:'summary'}],
 } as unknown as Snapshot;
 assert.equal(observationReady(dashboardSnapshot,overviewQuery),false);
 assert.equal(canRenderProgressively(dashboardSnapshot,overviewQuery),true);

 for(const projection of ['overview','detail'] as const){
  const snap={request:{view:'dashboard'},workspaces:[{id:'wb-a',available:true,projection}]} as unknown as Snapshot;
  assert.equal(observationReady(snap,overviewQuery),false);
  assert.equal(canRenderProgressively(snap,overviewQuery),true);
 }

 const registrySnapshot={
  request:{view:'dashboard'},
  workspaces:[{id:'wb-a',available:true,projection:'registry'}],
 } as unknown as Snapshot;
 assert.equal(canRenderProgressively(registrySnapshot,overviewQuery),false);

 const unavailableSummary={
  request:{view:'dashboard'},
  workspaces:[{id:'wb-a',available:false,projection:'summary',reason:'Unavailable'}],
 } as unknown as Snapshot;
 assert.equal(observationReady(unavailableSummary,overviewQuery),false);
 assert.equal(canRenderProgressively(unavailableSummary,overviewQuery),false);

 for(const query of [
  {view:'workspace',workspaceId:'wb-a',operation:'specifications'} as const,
  {view:'workspace',workspaceId:'wb-a',operation:'knowledge'} as const,
  {view:'workspace',workspaceId:'wb-a',operation:'rules'} as const,
  {view:'workspace',workspaceId:'wb-a',operation:'specifications',detail:true} as const,
 ]){
  assert.equal(observationReady(dashboardSnapshot,query),false);
  assert.equal(canRenderProgressively(dashboardSnapshot,query),false);
 }

 const overviewSnapshot={
  request:{view:'workspace',workspaceId:'wb-a',operation:'overview'},
  workspaces:[{id:'wb-a',available:true,projection:'overview'}],
 } as unknown as Snapshot;
 assert.equal(observationReady(overviewSnapshot,{view:'dashboard'}),false);
 assert.equal(canRenderProgressively(overviewSnapshot,{view:'dashboard'}),false);
 assert.equal(observationReady(overviewSnapshot,overviewQuery),true);
 assert.equal(canRenderProgressively(overviewSnapshot,overviewQuery),true);
});

test('headerLinkHref roots header links at "/" so middle-clicking never duplicates /p/:channelId',()=>{
 const sel={...initialSelection,view:'workspace' as const,workspaceId:'wb-1',operation:'specifications' as const};
 assert.match(headerLinkHref(sel,'dashboard'),/^\/#\/dashboard/);
 assert.match(headerLinkHref(sel,'workspace'),/^\/#\/workspace/);
 assert.doesNotMatch(headerLinkHref(sel,'dashboard'),/^\/p\//);
});

test('Scoped Presentation mode renders sign-in badge and suppresses StoragePanel, Overview repo reads, Live Workers, and sensitive nav items',()=>{
 const badgeHtml=renderToStaticMarkup(createElement(ScopedPresentationBadge,{onSignIn:()=>{}}));
 assert.match(badgeHtml,/Scoped Presentation · Sign in for Full Console/);

 const ws={
  id:'wb-scoped',
  slug:'Scoped WS',
  available:true,
  projection:'overview' as const,
  metadata:{},
  repositories:[{id:'repo-a',available:true,branch:'main',head:'abc1234',dirty:false}],
  specifications:[],
  artifacts:[],
  relationships:[],
  unresolved:[],
  timelines:[],
  notes:[],
  rules:[],
  counts:{specifications:1,notes:2,rules:3,credentials:0},
  specificationCounts:{active:1,archived:0,superseded:0,total:1},
  latestSpec:null,
  latestCommit:null,
  activity:[],
  credentials:{state:'unavailable' as const,reason:'Scoped',entries:[]},
  diagnostics:[],
 } as Workspace;

 // OperationalSidebar suppresses StoragePanel when scopedPresentation=true
 const scopedSidebar=renderToStaticMarkup(createElement(OperationalSidebar,{
  scope:'workspace',
  workspaces:[ws],
  workspace:ws,
  refresh:'r1',
  navigate:()=>{},
  scopedPresentation:true,
 }));
 assert.doesNotMatch(scopedSidebar,/Control-plane storage/);

 const fullSidebar=renderToStaticMarkup(createElement(OperationalSidebar,{
  scope:'workspace',
  workspaces:[ws],
  workspace:ws,
  refresh:'r1',
  navigate:()=>{},
  scopedPresentation:false,
 }));
 assert.match(fullSidebar,/Control-plane storage/);

 // Overview suppresses repository fetch & gates repo/remote actions under scopedPresentation
 const overviewHtml=renderToStaticMarkup(createElement(Overview,{
  workspace:ws,
  navigate:()=>{},
  refresh:'r1',
  scopedPresentation:true,
  onRequireFullSignIn:()=>{},
 }));
 assert.match(overviewHtml,/Repository details require Full Console sign-in\./);
 assert.match(overviewHtml,/data-requires-full-auth="true"/);

 // WorkspaceConsole marks sensitive views (repository, credentials, remote) as requiring full auth
 const consoleHtml=renderToStaticMarkup(createElement(WorkspaceConsole,{
  workspaces:[ws,{...ws,id:'wb-other',slug:'Other WS'}],
  workspace:ws,
  selection:{...initialSelection,view:'workspace',workspaceId:'wb-scoped',operation:'overview'},
  collapsed:false,
  navigate:()=>{},
  scopedPresentation:true,
  scopedWorkspaceId:'wb-scoped',
  onRequireFullSignIn:()=>{},
 }));
 assert.match(consoleHtml,/data-operation="repository"[^>]*data-requires-full-auth="true"/);
 assert.match(consoleHtml,/data-operation="credentials"[^>]*data-requires-full-auth="true"/);
 assert.match(consoleHtml,/data-operation="remote"[^>]*data-requires-full-auth="true"/);
 assert.match(consoleHtml,/Sign in for all workspaces/);

 // TaskTimeline gates Live Workers tab in scoped presentation mode without calling /api/execution-live
 const timelineHtml=renderToStaticMarkup(createElement(TaskTimeline,{
  plans:[{
   id:'plan-1',
   path:'plan.yaml',
   specificationId:'spec-1',
   title:'Plan 1',
   status:'verified',
   ordering:'canonical',
   phases:[{
    id:'phase-1',
    path:'phase.yaml',
    title:'Phase 1',
    status:'in-progress',
    order:1,
    tasks:[{
     id:'task-1',
     path:'task.yaml',
     planId:'plan-1',
     phaseId:'phase-1',
     title:'Task 1',
     purpose:'Purpose',
     status:'in-progress',
     order:1,
     timing:{state:'unavailable',totalMs:null,basis:'',intervals:[],timestamps:[],sources:[]},
     categories:[],
    }],
   }],
  }],
  selection:{...initialSelection,view:'workspace',workspaceId:'wb-scoped',taskId:'task-1',taskPath:'task.yaml',planPath:'plan.yaml',phasePath:'phase.yaml'},
  navigate:()=>{},
  initialTab:'live',
  scopedPresentation:true,
  onRequireFullSignIn:()=>{},
 }));
 assert.match(timelineHtml,/data-testid="scoped-live-workers-gate"/);
 assert.match(timelineHtml,/Live worker telemetry requires Full Console sign-in/);
});

test('InteractionStatus and ChannelStatusBanner render workspace scope, explicit takeover, and all channel error states',()=>{
 const baseProps={approve:async()=>{},detach:async()=>{},takeover:async()=>{},leaveChannel:()=>{}};
 const channelId='a'.repeat(32);

 const liveHtml=renderToStaticMarkup(createElement(InteractionStatus,{
  ...baseProps,
  workspaceName:'Workspace Alpha',
  state:{status:'controlled',mode:'channel',channelId,owner:'mcp-1',workspaceId:'wb-alpha',expiresAt:Date.now()+60000},
 }));
 assert.match(liveHtml,/Agent Live · Workspace Alpha/);

 const occupiedState:InteractionState={status:'available',mode:'channel',channelId,reason:'CHANNEL_OCCUPIED'};
 const occupiedStatus=renderToStaticMarkup(createElement(InteractionStatus,{...baseProps,state:occupiedState}));
 const occupiedBanner=renderToStaticMarkup(createElement(ChannelStatusBanner,{state:occupiedState,takeover:async()=>{},leaveChannel:()=>{}}));
 assert.match(occupiedStatus,/Active in another tab/);
 assert.match(occupiedStatus,/Take over in this tab/);
 assert.match(occupiedBanner,/Active in another tab/);
 assert.match(occupiedBanner,/Take over in this tab/);

 const takenOverState:InteractionState={status:'available',mode:'channel',channelId,reason:'CHANNEL_TAKEN_OVER',movedToAnotherTab:true};
 const takenOverBanner=renderToStaticMarkup(createElement(ChannelStatusBanner,{state:takenOverState,takeover:async()=>{},leaveChannel:()=>{}}));
 assert.match(takenOverBanner,/Moved to another tab/);
 assert.match(takenOverBanner,/Take over in this tab/);

 for(const [reason,expected] of [
  ['CHANNEL_REVOKED',/Channel revoked/],
  ['CHANNEL_UNAVAILABLE',/Channel unavailable/],
  ['CHANNEL_ROUTE_REQUIRED',/Channel route required/],
 ] as const){
  const st:InteractionState={status:'available',mode:'channel',channelId,reason};
  const statusHtml=renderToStaticMarkup(createElement(InteractionStatus,{...baseProps,state:st}));
  const bannerHtml=renderToStaticMarkup(createElement(ChannelStatusBanner,{state:st,leaveChannel:()=>{}}));
  assert.match(statusHtml,expected,reason);
  assert.match(bannerHtml,expected,reason);
  assert.match(bannerHtml,/Leave channel/,reason);
  assert.doesNotMatch(bannerHtml,/Take over in this tab/,reason);
 }
});

test('connectPresentationPage preserves multi-attempt reconnect, bootProof, fast-reload grace, explicit takeover, and sticky error status against interaction.ready()',async()=>{
 const channelId='b'.repeat(32);
 const bootProof='c'.repeat(64);
 assert.equal(readChannelBootProof({querySelector:()=>({getAttribute:()=>bootProof} as unknown as Element)}),bootProof);
 assert.equal(readChannelBootProof({querySelector:()=>({getAttribute:()=>'not-a-hex-proof'} as unknown as Element)}),undefined);

 class ChannelFakeSocket extends EventEmitter {
  connected=false;
  disconnectCalls=0;
  emitted:Array<{event:string;payload:unknown}>=[];
  attachRequests:Array<Record<string,unknown>>=[];
  attachHandler:(payload:Record<string,unknown>)=>Promise<InteractionState>;
  io=new EventEmitter();
  constructor(attachHandler:(payload:Record<string,unknown>)=>Promise<InteractionState>){
   super();
   this.attachHandler=attachHandler;
  }
  override emit(event:string|symbol,...args:any[]):boolean{
   if(typeof event==='string')this.emitted.push({event,payload:args[0]});
   return true;
  }
  trigger(event:string,...args:any[]){return EventEmitter.prototype.emit.call(this,event,...args);}
  connect(){this.connected=true;this.trigger('connect');return this;}
  disconnect(){this.disconnectCalls++;this.connected=false;this.trigger('disconnect');return this;}
  timeout(){
   return {
    emitWithAck:async(event:string,payload:any)=>{
     if(event==='interaction:attach-channel'){
      this.attachRequests.push(payload);
      return await this.attachHandler(payload);
     }
     return {status:'detached'};
    },
   };
  }
 }

 // 1. Persistent CHANNEL_OCCUPIED retries boundedly without takeover:true, preserves status across late interaction:state, and supports explicit takeoverChannel()
 const states:InteractionState[]=[];
 let occupiedResponses=0;
 const fake1=new ChannelFakeSocket(async payload=>{
  if(payload.takeover===true){
   return {status:'controlled',mode:'channel',channelId,owner:'mcp-1',workspaceId:'wb-1',expiresAt:Date.now()+60000};
  }
  occupiedResponses++;
  return {status:'unavailable',reason:'CHANNEL_OCCUPIED'};
 });
 const conn1=await connectPresentationPage({
  summary:()=>({workspaceId:'wb-1',workspaceView:'overview'}),
  apply:async()=>({status:'applied'}),
  cancel:()=>{},
  state:s=>states.push(s),
  channelId,
  routePath:'/p/'+channelId,
  bootProof,
  reloadRetryDelayMs:5,
  reloadRetryAttempts:2,
 },fake1 as any);

 fake1.trigger('interaction:document',{context:'ctx-1',status:'available',reference:'ref-1',documentRef:'d'.repeat(32)});
 await new Promise(r=>setTimeout(r,40));
 assert.equal(occupiedResponses,3,'initial attach + 2 bounded boot retries');
 assert.ok(fake1.attachRequests.every(r=>r.bootProof===bootProof&&r.takeover===undefined),'never auto-steals during reload grace');
 assert.equal(states.at(-1)?.reason,'CHANNEL_OCCUPIED');

 // Late interaction:state from interaction.ready() MUST NOT overwrite CHANNEL_OCCUPIED
 fake1.trigger('interaction:state',{status:'available',reference:'ref-1',documentRef:'d'.repeat(32)});
 assert.equal(states.at(-1)?.reason,'CHANNEL_OCCUPIED');

 // Multi-attempt reconnect must NOT call socket.disconnect()
 fake1.connected=false;fake1.trigger('disconnect');
 const disconnectsBefore=fake1.disconnectCalls;
 fake1.io.emit('reconnect_attempt',1);
 fake1.io.emit('reconnect_attempt',2);
 fake1.io.emit('reconnect_attempt',3);
 await new Promise(r=>setTimeout(r,15));
 assert.equal(fake1.disconnectCalls,disconnectsBefore,'failed reconnect attempts must never call socket.disconnect()');

 fake1.connected=true;fake1.trigger('connect');
 fake1.trigger('interaction:document',{context:'ctx-2',status:'available',reference:'ref-2',documentRef:'e'.repeat(32)});
 await new Promise(r=>setTimeout(r,20));
 assert.equal(states.at(-1)?.reason,'CHANNEL_OCCUPIED');

 // Explicit user-clicked takeover sends takeover:true + bootProof and transitions to controlled
 const taken=await conn1.takeoverChannel();
 assert.equal(taken.status,'controlled');
 assert.equal(fake1.attachRequests.at(-1)?.takeover,true);
 assert.equal(fake1.attachRequests.at(-1)?.bootProof,bootProof);
 assert.equal(states.at(-1)?.status,'controlled');

 // Receiving CHANNEL_TAKEN_OVER sets movedToAnotherTab and refuses silent auto-reattach on reconnect
 fake1.trigger('interaction:state',{status:'available',mode:'channel',channelId,reason:'CHANNEL_TAKEN_OVER',movedToAnotherTab:true});
 assert.equal(states.at(-1)?.reason,'CHANNEL_TAKEN_OVER');
 assert.equal(states.at(-1)?.movedToAnotherTab,true);
 const countBeforeReconnect=fake1.attachRequests.length;
 fake1.trigger('interaction:document',{context:'ctx-3',status:'available',reference:'ref-3',documentRef:'f'.repeat(32)});
 await new Promise(r=>setTimeout(r,20));
 assert.equal(fake1.attachRequests.length,countBeforeReconnect,'must not silently auto-steal back after CHANNEL_TAKEN_OVER');
 assert.equal(states.at(-1)?.reason,'CHANNEL_TAKEN_OVER');

 await conn1.dispose();

 // 2. Attach error/timeout is never swallowed — surfaces CHANNEL_UNAVAILABLE and preserves against interaction.ready()
 const states2:InteractionState[]=[];
 const fake2=new ChannelFakeSocket(async()=>{throw new Error('timeout');});
 const conn2=await connectPresentationPage({
  summary:()=>({workspaceId:'wb-1',workspaceView:'overview'}),
  apply:async()=>({status:'applied'}),
  cancel:()=>{},
  state:s=>states2.push(s),
  channelId,
  routePath:'/p/'+channelId,
  bootProof,
  reloadRetryDelayMs:5,
  reloadRetryAttempts:0,
 },fake2 as any);
 fake2.trigger('interaction:document',{context:'ctx-err',status:'available',reference:'ref-e',documentRef:'1'.repeat(32)});
 await new Promise(r=>setTimeout(r,20));
 assert.equal(states2.at(-1)?.reason,'CHANNEL_UNAVAILABLE');
 fake2.trigger('interaction:state',{status:'available',reference:'ref-e',documentRef:'1'.repeat(32)});
 assert.equal(states2.at(-1)?.reason,'CHANNEL_UNAVAILABLE');
 await conn2.dispose();
});

test('FullLoginDialog renders native <dialog> without redundant ARIA overrides, toggles closedby, and enforces cancel/close/Safari fallback semantics',()=>{
 const baseProps={
  open:true,
  username:'alice',
  password:'',
  busy:false,
  error:'',
  onUsernameChange:()=>{},
  onPasswordChange:()=>{},
  onSubmit:()=>{},
  onClose:()=>{},
 };
 const idleHtml=renderToStaticMarkup(createElement(FullLoginDialog,baseProps));
 assert.match(idleHtml,/<dialog[^>]*class="full-login-dialog"[^>]*aria-labelledby="full-login-title"[^>]*closedby="any"/);
 assert.doesNotMatch(idleHtml,/role="dialog"/);
 assert.doesNotMatch(idleHtml,/aria-modal=/);
 assert.match(idleHtml,/<header class="full-login-head">[\s\S]*id="full-login-title"[\s\S]*aria-label="Close sign in"/);
 assert.match(idleHtml,/<div class="full-login-body">[\s\S]*class="login-error-slot"[\s\S]*<form id="full-login-form"[\s\S]*<input[^>]*autofocus=""[^>]*autoComplete="username"/i);
 assert.match(idleHtml,/<footer class="full-login-actions">[\s\S]*type="button"[^>]*>Stay in Scoped Presentation<\/button>[\s\S]*type="submit" form="full-login-form" class="primary"[^>]*>Sign in<\/button>/);

 // Native autofocus ref helper writes DOM content attribute so showModal() focuses Username on every open
 const attrs=new Map<string,string>();
 attachNativeAutofocus({setAttribute:(name,value)=>attrs.set(name,value)});
 assert.equal(attrs.get('autofocus'),'');
 attachNativeAutofocus(null);

 const busyErrorHtml=renderToStaticMarkup(createElement(FullLoginDialog,{
  ...baseProps,
  busy:true,
  error:'Sign-in failed. Check your local username and password.',
 }));
 assert.match(busyErrorHtml,/closedby="none"/);
 assert.match(busyErrorHtml,/class="login-error-slot is-active"[^>]*aria-live="assertive"/);
 assert.match(busyErrorHtml,/role="alert"[^>]*>Sign-in failed\. Check your local username and password\./);
 assert.match(busyErrorHtml,/>Signing in…<\/button>/);

 // Cancel (Escape) dismisses when idle and blocks dismissal while signing in
 let closedCount=0;
 let prevented=0;
 handleFullLoginDialogCancel({preventDefault:()=>{prevented++;}},false,()=>{closedCount++;});
 assert.equal(prevented,1);
 assert.equal(closedCount,1);
 handleFullLoginDialogCancel({preventDefault:()=>{prevented++;}},true,()=>{closedCount++;});
 assert.equal(prevented,2);
 assert.equal(closedCount,1,'busy sign-in blocks Escape dismissal');

 // Native close resets returnValue and syncs open->false only when open && !busy
 const fakeDialog={returnValue:'stale'};
 handleFullLoginDialogClose(fakeDialog,{open:true,busy:false},()=>{closedCount++;});
 assert.equal(fakeDialog.returnValue,'');
 assert.equal(closedCount,2);
 fakeDialog.returnValue='stale-2';
 handleFullLoginDialogClose(fakeDialog,{open:false,busy:false},()=>{closedCount++;});
 assert.equal(fakeDialog.returnValue,'');
 assert.equal(closedCount,2,'already closed React state does not double-fire onClose');
 fakeDialog.returnValue='stale-3';
 handleFullLoginDialogClose(fakeDialog,{open:true,busy:true},()=>{closedCount++;});
 assert.equal(fakeDialog.returnValue,'');
 assert.equal(closedCount,2,'busy state prevents unexpected close sync');

 // Safari closedby fallback requires both pointerdown and pointerup outside dialog rect and respects busy
 const listeners=new Map<string,(e:any)=>void>();
 let fallbackCloses=0;
 let busyFlag=false;
 const detach=attachClosedByFallback({
  getBoundingClientRect:()=>({left:100,right:500,top:100,bottom:400}),
  addEventListener:(type,fn)=>listeners.set(type,fn),
  removeEventListener:(type,fn)=>{if(listeners.get(type)===fn)listeners.delete(type);},
  close:()=>{fallbackCloses++;},
 },()=>busyFlag);
 // Drag starting inside and releasing outside must NOT dismiss
 listeners.get('pointerdown')?.({clientX:200,clientY:200});
 listeners.get('pointerup')?.({clientX:20,clientY:20});
 assert.equal(fallbackCloses,0,'text-selection drag ending on backdrop must not close dialog');
 // Click fully outside while idle closes
 listeners.get('pointerdown')?.({clientX:20,clientY:20});
 listeners.get('pointerup')?.({clientX:24,clientY:22});
 assert.equal(fallbackCloses,1);
 // Click fully outside while busy does not close
 busyFlag=true;
 listeners.get('pointerdown')?.({clientX:20,clientY:20});
 listeners.get('pointerup')?.({clientX:20,clientY:20});
 assert.equal(fallbackCloses,1);
 detach();
 assert.equal(listeners.size,0);
});

test('AppNoticeStack hosts channel banner, refresh warning, and link notices in a fixed ARIA live region without inline styles',()=>{
 const emptyHtml=renderToStaticMarkup(createElement(AppNoticeStack,{
  interactionState:{status:'available'},
 }));
 assert.match(emptyHtml,/<div class="app-notice-stack" role="region" aria-label="Notifications" aria-live="polite"/);
 assert.doesNotMatch(emptyHtml,/style=/);

 const activeHtml=renderToStaticMarkup(createElement(AppNoticeStack,{
  interactionState:{status:'available',mode:'channel',channelId:'a'.repeat(32),reason:'CHANNEL_OCCUPIED'},
  takeover:async()=>{},
  leaveChannel:()=>{},
  error:'Observation refresh failed.',
  linkBusy:true,
  linkError:'Deep link unavailable.',
 }));
 assert.match(activeHtml,/class="app-notice-stack has-notices"/);
 assert.match(activeHtml,/Active in another tab/);
 assert.match(activeHtml,/class="app-notice-item refresh-warning">Observation refresh failed\./);
 assert.match(activeHtml,/Resolving admitted destination…/);
 assert.match(activeHtml,/Deep link unavailable\./);
 assert.doesNotMatch(activeHtml,/style=/);
});

test('shell and scroll containers establish containing blocks so .sr-only descendants cannot inflate root scroll height',()=>{
 const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');
 const ruleBody=(selector:string)=>{
  const escaped=selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const match=css.match(new RegExp(`(?:^|\\n)${escaped}\\{([^}]*)\\}`));
  assert.ok(match,`expected CSS rule for ${selector}`);
  return match[1];
 };
 const appRule=ruleBody('.application');
 assert.match(appRule,/\bposition:relative\b/);
 assert.match(appRule,/\bheight:100dvh\b/);
 assert.match(appRule,/\boverflow:hidden\b/);
 for(const selector of ['.app-body','.main-content','.common-sidebar','.workspace-console','.bounded-list','.hud-panel','.table-scroll','.stage-track','.timeline-scroll','.viewer-body','.row-list']){
  assert.match(ruleBody(selector),/\bposition:relative\b/,`${selector} must contain positioned .sr-only descendants`);
 }
});
