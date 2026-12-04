import {createContext,useContext,useEffect,useRef} from 'react';
import type {BrowserObservation} from '../shared/observation.ts';
import type {RemoteInvalidationEvent,Snapshot,WorkspaceInvalidationEvent} from '../shared/contracts.ts';
import {admittedSelection,type Selection} from './state.ts';

export const LiveRefresh=createContext(true);
export const useLiveRefresh=()=>useContext(LiveRefresh);
export const LIVE_REFRESH_KEY='workbundle.liveRefresh';

export type WorkspaceInvalidationListener=(event:WorkspaceInvalidationEvent)=>void;
export type RemoteInvalidationListener=(event:RemoteInvalidationEvent)=>void;
export interface WorkspaceInvalidationTransport {
 subscribe:(workspaceId:string)=>void;
 unsubscribe:(workspaceId:string)=>void;
}

/** Ref-counted workspace and global remote invalidation bus shared across App, RemoteView, SprintTimeline, and ReadOnlyViewer. */
export class WorkspaceInvalidationBus {
 private listeners=new Map<string,Set<WorkspaceInvalidationListener>>();
 private remoteListeners=new Set<RemoteInvalidationListener>();
 private transport:WorkspaceInvalidationTransport|null=null;

 setTransport(transport:WorkspaceInvalidationTransport|null):void {
  this.transport=transport;
  if(transport){
   for(const workspaceId of this.listeners.keys())transport.subscribe(workspaceId);
  }
 }

 subscribe(workspaceId:string,listener:WorkspaceInvalidationListener):()=>void {
  if(!workspaceId)return ()=>{};
  let set=this.listeners.get(workspaceId);
  const first=!set;
  if(!set){set=new Set();this.listeners.set(workspaceId,set);}
  set.add(listener);
  if(first)this.transport?.subscribe(workspaceId);
  return ()=>{
   const current=this.listeners.get(workspaceId);
   if(!current)return;
   current.delete(listener);
   if(current.size===0){
    this.listeners.delete(workspaceId);
    this.transport?.unsubscribe(workspaceId);
   }
  };
 }

 subscribeRemote(listener:RemoteInvalidationListener):()=>void {
  this.remoteListeners.add(listener);
  return ()=>{this.remoteListeners.delete(listener);};
 }

 emit(event:WorkspaceInvalidationEvent):void {
  if(!event||typeof event.workspaceId!=='string'||!event.workspaceId||typeof event.revision!=='string')return;
  const set=this.listeners.get(event.workspaceId);
  if(!set)return;
  for(const listener of [...set])listener(event);
 }

 emitRemote(event:RemoteInvalidationEvent):void {
  if(!event||event.scope!=='remote'||typeof event.revision!=='string'||!event.revision)return;
  for(const listener of [...this.remoteListeners])listener(event);
 }

 watchedWorkspaceIds():string[] {
  return [...this.listeners.keys()];
 }

 remoteListenerCount():number {
  return this.remoteListeners.size;
 }
}

export const WorkspaceInvalidationContext=createContext<WorkspaceInvalidationBus|null>(null);

/** Subscribe to debounced Socket.IO workspace:invalidated pushes while Live mode is enabled. */
export function useWorkspaceInvalidation(
 workspaceId:string|undefined,
 onInvalidate:WorkspaceInvalidationListener,
 options:{enabled?:boolean}={},
):void {
 const live=useLiveRefresh();
 const bus=useContext(WorkspaceInvalidationContext);
 const enabled=options.enabled??true;
 const callbackRef=useRef(onInvalidate);
 callbackRef.current=onInvalidate;
 useEffect(()=>{
  if(!bus||!workspaceId||!live||!enabled)return;
  return bus.subscribe(workspaceId,event=>callbackRef.current(event));
 },[bus,workspaceId,live,enabled]);
}

/** Subscribe to config-root remote:invalidated pushes while Live mode is enabled. */
export function useRemoteInvalidation(
 onInvalidate:RemoteInvalidationListener,
 options:{enabled?:boolean}={},
):void {
 const live=useLiveRefresh();
 const bus=useContext(WorkspaceInvalidationContext);
 const enabled=options.enabled??true;
 const callbackRef=useRef(onInvalidate);
 callbackRef.current=onInvalidate;
 useEffect(()=>{
  if(!bus||!live||!enabled)return;
  return bus.subscribeRemote(event=>callbackRef.current(event));
 },[bus,live,enabled]);
}

/** Header refresh icon: live mode loads on push (not a trigger); paused/manual mode loads on click. Spins only while a load is in flight. */
export function refreshControl({live,inFlight}:{live:boolean;inFlight:boolean}):{trigger:boolean;spinning:boolean;label:string;title:string}{
 const label=inFlight?'Loading…':'Refresh now';
 return live?{trigger:false,spinning:inFlight,label:inFlight?label:'Live loading is on',title:'Live loading is on'}:{trigger:true,spinning:inFlight,label,title:inFlight?label:'Refresh now'};
}

/** Event-Driven Live is enabled by default unless explicitly set to 'false' (Paused/Manual). */
export function readLivePreference(storage:Pick<Storage,'getItem'>):boolean{
 try{return storage.getItem(LIVE_REFRESH_KEY)!=='false';}catch{return true;}
}

export function observationFor(selection:Selection,fragment:string,search=''):BrowserObservation{
 const opaque=admittedSelection(fragment,search);
 if(opaque)return {view:'workspace',workspaceId:opaque.workspaceId,operation:opaque.workspaceView??'overview',detail:!!(opaque.recordKey||opaque.specificationKey||opaque.taskKey||opaque.contentRef)};
 if(selection.view==='dashboard'||!selection.workspaceId)return {view:'dashboard'};
 return {view:'workspace',workspaceId:selection.workspaceId,operation:selection.operation,detail:selection.operation==='specifications'&&!!(selection.specificationId||selection.specificationPath||selection.artifactPath)};
}

export function observationReady(snapshot:Snapshot|null,query:BrowserObservation):boolean{
 if(!snapshot)return false;if(!snapshot.request)return true;
 if(query.view==='dashboard')return snapshot.request.view==='dashboard';
 if(snapshot.request.view!=='workspace'||snapshot.request.workspaceId!==query.workspaceId)return false;
 const workspace=snapshot.workspaces.find(w=>w.id===query.workspaceId);if(!workspace?.available)return true;
 const kind=workspace.projection;
 return kind==='detail'||(query.detail!==true&&snapshot.request.operation===query.operation);
}

export function canRenderProgressively(snapshot:Snapshot|null,query:BrowserObservation):boolean{
 if(observationReady(snapshot,query))return true;
 return query.view==='workspace'&&query.operation==='overview'&&!!snapshot?.workspaces.some(w=>w.id===query.workspaceId&&w.available&&(w.projection==='summary'||w.projection==='overview'||w.projection==='detail'));
}
