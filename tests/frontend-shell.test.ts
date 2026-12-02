import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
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
 layoutModeFor,
 railCollapsedForMode,
 shouldToggleRailKey,
 LiveIndicator,
} from '../src/App.tsx';
import {WorkspaceConsole} from '../src/components/workspace/WorkspaceConsole.tsx';
import {
 connectPresentationPage,
 DEFAULT_SOCKET_OPTIONS,
} from '../src/presentation.ts';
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

test('styles.css keeps focused topic views >=85% desktop width when rail collapsed, exposes always-visible header pills, and imports reader/timeline split CSS',()=>{
 const css=readFileSync(join(process.cwd(),'src/styles.css'),'utf8');
 assert.match(css,/@import\s+['"]\.\/styles-readers\.css['"];/);
 assert.match(css,/@import\s+['"]\.\/styles-timeline\.css['"];/);
 // Header badge details must be visibly rendered (not hidden at 0fr / opacity 0)
 assert.doesNotMatch(css,/\.badge-details\{[^}]*grid-template-columns\s*:\s*0fr/);
 // Focused collapsed rail grid uses a slim rail <= 56px with NO right sidebar column
 const match=css.match(/\.workspace-layout\.is-focused\.is-rail-collapsed\{[^}]*grid-template-columns\s*:\s*(\d+)px\s+minmax\(0,\s*1fr\)/);
 assert.ok(match,'expected .workspace-layout.is-focused.is-rail-collapsed grid rule');
 const railPx=Number(match[1]);
 for(const desktopWidth of [901,1024,1280,1440]){
  const contentRatio=(desktopWidth-railPx)/desktopWidth;
  assert.ok(contentRatio>=0.85,`expected >=85% content width at ${desktopWidth}px, got ${(contentRatio*100).toFixed(1)}%`);
 }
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

test('App.tsx and SprintTimeline.tsx retire 10-second polling timers in favor of event-driven invalidation',()=>{
 const appSrc=readFileSync(join(process.cwd(),'src/App.tsx'),'utf8');
 const sprintSrc=readFileSync(join(process.cwd(),'src/components/SprintTimeline.tsx'),'utf8');
 assert.doesNotMatch(appSrc,/setTimeout\(work,\s*10000\)/);
 assert.doesNotMatch(sprintSrc,/setTimeout\(work,\s*10000\)/);
 assert.match(appSrc,/refresh=\{snapshot\.revision\}/);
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
