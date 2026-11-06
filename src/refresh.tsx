import {createContext,useContext} from 'react';
import type {BrowserObservation} from '../shared/observation.ts';
import type {Snapshot} from '../shared/contracts.ts';
import {admittedSelection,type Selection} from './state.ts';
export const LiveRefresh=createContext(false);
export const useLiveRefresh=()=>useContext(LiveRefresh);
export const LIVE_REFRESH_KEY='workbundle.liveRefresh';
/** Header refresh icon: live mode loads on its own (not a trigger); manual mode loads on click. Spins only while a load is in flight. */
export function refreshControl({live,inFlight}:{live:boolean;inFlight:boolean}):{trigger:boolean;spinning:boolean;label:string;title:string}{
 const label=inFlight?'Loading…':'Refresh now';
 return live?{trigger:false,spinning:inFlight,label:inFlight?label:'Live loading is on',title:'Live loading is on'}:{trigger:true,spinning:inFlight,label,title:inFlight?label:'Refresh now'};
}
export function readLivePreference(storage:Pick<Storage,'getItem'>):boolean{try{return storage.getItem(LIVE_REFRESH_KEY)==='true';}catch{return false;}}
export function observationFor(selection:Selection,fragment:string):BrowserObservation{
 const opaque=admittedSelection(fragment);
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
