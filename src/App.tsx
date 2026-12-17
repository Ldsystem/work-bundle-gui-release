import {Network} from 'lucide-react';
import {RepositoryController} from './components/repository/RepositoryController.tsx';
import {LiveRefresh,LIVE_REFRESH_KEY,readLivePreference,observationFor,observationReady,canRenderProgressively,refreshControl,WorkspaceInvalidationBus,WorkspaceInvalidationContext} from './refresh.tsx';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LayoutDashboard, FolderOpen, FileText, BookOpen, ShieldCheck, Sparkles, Lock, LogOut, Moon, RefreshCw, Sun, Terminal, Clock3, ListTodo, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { Session, Snapshot, Workspace as WorkspaceData } from '../shared/contracts.ts';
import { api, ApiError } from './api.ts';
import { readSelectionFromLocation, repositoryOptions, selectionHash, reconcileSnapshot, RefreshLoop, type Selection, type Operation, exactArtifact, clearExploration, admittedSelectionFromLocation, QUICK_OPERATIONS, initialSelection } from './state.ts';
import Dashboard from './components/dashboard/Dashboard.tsx';
import { Clip } from './components/viz/Clip.tsx';
import StoragePanel from './components/StoragePanel.tsx';
import { SkillsView } from './components/workspace/SkillsView.tsx';
import { Overview } from './components/workspace/Overview.tsx';
import { RemoteView } from './components/workspace/RemoteView.tsx';
import { SpecificationExplorer } from './components/workspace/SpecificationExplorer.tsx';
import { RulesView } from './components/workspace/RulesView.tsx';
import { WorkspaceConsole } from './components/workspace/WorkspaceConsole.tsx';
import AgendaView from './components/AgendaView.tsx';
import ReadOnlyViewer, { type ViewerTarget } from './components/ReadOnlyViewer.tsx';
import { encodeSelectionQuery, isNonSensitiveView } from '../shared/navigation.ts';
import { useTheme } from './theme.ts';
import type { PresentationSelection, PresentationDelivery } from '../shared/presentation.ts';
import { connectPresentationPage, LatestNavigation, leaveRevokedChannelRoute, readChannelBootProof, resolvePresentation, type NavigationRequest, type ResolvedPresentation } from './presentation.ts';
import {ChannelStatusBanner,describeChannelNotice,InteractionStatus} from './components/InteractionStatus.tsx';
import {FullLoginDialog} from './components/FullLoginDialog.tsx';
import {InFlightSidebarPanel} from './components/InFlightSidebarPanel.tsx';
import {parseChannelPath,type InteractionState} from '../shared/interaction.ts';
const SemanticFlowController=lazy(()=>import('./components/flows/SemanticFlowController.tsx'));
const KnowledgeScene=lazy(()=>import('./components/KnowledgeScene.tsx'));
const operationMeta:Record<(typeof QUICK_OPERATIONS)[number],{label:string;icon:typeof FileText}>={flows:{label:'Business flow',icon:Network},overview:{label:'Overview',icon:LayoutDashboard},specifications:{label:'Specifications',icon:FileText},knowledge:{label:'Knowledge base',icon:BookOpen},agenda:{label:'Agenda',icon:ListTodo},rules:{label:'Visible Rules',icon:ShieldCheck},skills:{label:'Visible Skills',icon:Sparkles}};
const operations:{id:Operation;label:string;icon:typeof FileText}[]=QUICK_OPERATIONS.map(id=>({id,...operationMeta[id]}));

export type LayoutMode='operational'|'focused';
export type RailPreference='auto'|'expanded'|'collapsed';

/** Always root header navigation links at '/' so middle-clicking from /p/:channelId never duplicates the channel route. */
export function headerLinkHref(selection:Selection,targetView:'dashboard'|'workspace'):string{
 return '/'+selectionHash({...selection,view:targetView});
}

export function layoutModeFor(selection:Pick<Selection,'view'|'operation'>):LayoutMode{
 return selection.view==='dashboard'||selection.operation==='overview'?'operational':'focused';
}

export function railCollapsedForMode(mode:LayoutMode,preference:RailPreference):boolean{
 if(preference==='collapsed')return true;
 if(preference==='expanded')return false;
 return mode==='focused';
}

export function isEditableTarget(target:unknown):boolean{
 if(!target||typeof target!=='object')return false;
 const el=target as {tagName?:unknown;isContentEditable?:unknown;getAttribute?:(name:string)=>string|null;closest?:(selector:string)=>unknown};
 const tag=typeof el.tagName==='string'?el.tagName.toUpperCase():'';
 if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT')return true;
 if(el.isContentEditable===true)return true;
 if(typeof el.getAttribute==='function'){
  const ce=el.getAttribute('contenteditable');
  if(ce!==null&&ce.toLowerCase()!=='false')return true;
 }
 if(typeof el.closest==='function'&&el.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),.monaco-editor'))return true;
 return false;
}

export function shouldToggleRailKey(event:{key:string;ctrlKey:boolean;metaKey:boolean;altKey:boolean;defaultPrevented:boolean;target:unknown}):boolean{
 if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey)return false;
 if(event.key!=='[')return false;
 return !isEditableTarget(event.target);
}

export function AppNoticeStack({
 interactionState,
 takeoverBusy=false,
 takeover,
 leaveChannel,
 error='',
 linkBusy=false,
 linkError='',
}:{
 interactionState:InteractionState;
 takeoverBusy?:boolean;
 takeover?:()=>Promise<void>;
 leaveChannel?:()=>void;
 error?:string;
 linkBusy?:boolean;
 linkError?:string;
}){
 const hasNotice=!!describeChannelNotice(interactionState)||!!error||!!linkBusy||!!linkError;
 return <div className={'app-notice-stack'+(hasNotice?' has-notices':'')} role="region" aria-label="Notifications" aria-live="polite" aria-relevant="additions text">
  <ChannelStatusBanner state={interactionState} busy={takeoverBusy} takeover={takeover} leaveChannel={leaveChannel}/>
  {error&&<p role="status" className="app-notice-item refresh-warning">{error}</p>}
  {(linkBusy||linkError)&&<div className="app-notice-item link-status-notice">
   {linkBusy&&<p role="status">Resolving admitted destination…</p>}
   {linkError&&<p role="alert" className="warning">{linkError}</p>}
  </div>}
 </div>;
}

export function ScopedPresentationBadge({onSignIn}:{onSignIn:()=>void}){
 return <button type="button" className="scoped-presentation-badge" onClick={onSignIn} title="Sign in for Full Console access (all workspaces, Repository, Remote, and Storage)">
  <span className="scoped-presentation-icon" aria-hidden="true"><Lock size={14} aria-hidden="true"/></span>
  <span className="scoped-presentation-label">Scoped Presentation · Sign in for Full Console</span>
 </button>;
}

function ScopedFullSignInGate({feature,onSignIn}:{feature:string;onSignIn:()=>void}){
 return <div className="hud-panel panel-state scoped-gate-panel" data-testid="scoped-full-signin-gate">
  <h2>Full Console sign-in required</h2>
  <p>{feature} is outside Scoped Presentation access. Sign in with your local account to unlock the full console while keeping this page URL.</p>
  <button type="button" className="primary" onClick={onSignIn}>Sign in for Full Console</button>
 </div>;
}

function Clock(){const [now,setNow]=useState(new Date());useEffect(()=>{const timer=setInterval(()=>setNow(new Date()),1000);return ()=>clearInterval(timer);},[]);const offset=-now.getTimezoneOffset();const utc='UTC'+(offset<0?'-':'+')+String(Math.floor(Math.abs(offset)/60)).padStart(2,'0')+':'+String(Math.abs(offset)%60).padStart(2,'0');return <section className="clock-panel hud-panel" aria-labelledby="clock-title"><div className="clock-face"><h2 id="clock-title"><Clock3 size={14} aria-hidden="true"/> System time</h2><time className="clock-time" dateTime={now.toISOString()}>{now.toLocaleTimeString(undefined,{hourCycle:'h23'})}</time><p className="clock-date">{now.toLocaleDateString(undefined,{weekday:'short',year:'numeric',month:'long',day:'numeric'})}</p></div><dl className="clock-tiles"><div><dt>Time zone</dt><dd><Clip text={Intl.DateTimeFormat().resolvedOptions().timeZone}/></dd></div><div><dt>Offset</dt><dd><Clip text={utc}/></dd></div></dl></section>;}
function Workspace({
 workspace,
 selection,
 navigate,
 onRead,
 refresh,
 presentationRevision=0,
 scopedPresentation=false,
 onRequireFullSignIn,
}:{
 workspace:WorkspaceData|undefined;
 selection:Selection;
 navigate:(p:Partial<Selection>)=>void;
 onRead:(t:ViewerTarget)=>void;
 refresh:string;
 presentationRevision?:number;
 scopedPresentation?:boolean;
 onRequireFullSignIn?:()=>void;
}){
 if(scopedPresentation&&!isNonSensitiveView(selection.operation)){
  const label=selection.operation==='repository'?'Repository':'Remote execution';
  return <ScopedFullSignInGate feature={label} onSignIn={()=>onRequireFullSignIn?.()}/>;
 }
 if(!workspace)return <div className="hud-panel panel-state"><p>Select a registered workspace.</p></div>;
 if(!workspace.available)return <div className="hud-panel panel-state"><h1>{workspace.slug}</h1><p className="warning">Unavailable · {workspace.reason??'Workspace unavailable.'}</p></div>;
 switch(selection.operation){
  case 'flows':return <Suspense fallback={<div className="flow-loading skeleton">Loading business flow…</div>}><SemanticFlowController workspaceId={workspace.id} selection={selection} navigate={navigate} onRead={onRead} refresh={refresh}/></Suspense>;
  case 'repository':return <RepositoryController key={workspace.id} workspaceId={workspace.id} repositoryIds={repositoryOptions(workspace)} selection={selection} navigate={navigate} refresh={refresh}/>;
  case 'remote':return <RemoteView key={workspace.id} workspace={workspace} refresh={refresh}/>;
  case 'agenda':return <AgendaView key={workspace.id} workspace={workspace} selection={selection} navigate={navigate} onRead={onRead}/>;
  case 'specifications':return <SpecificationExplorer workspace={workspace} selection={selection} navigate={navigate} onRead={onRead} refresh={refresh} section={selection.section||undefined} presentationRevision={presentationRevision} scopedPresentation={scopedPresentation} onRequireFullSignIn={onRequireFullSignIn}/>;
  case 'knowledge':return <Suspense fallback={<div className="scene-loading skeleton">Loading knowledge scene…</div>}><KnowledgeScene key={workspace.id} notes={workspace.notes} knowledgeLanguage={workspace.knowledgeLanguage} noteId={selection.noteId} mode={selection.knowledgeView} focusedTag={selection.knowledgeTag} diagnostics={workspace.diagnostics} navigate={patch=>navigate(patch)}/></Suspense>;
  case 'rules':return <RulesView workspace={workspace} onRead={onRead}/>;
  case 'skills':return <SkillsView workspace={workspace} onRead={onRead}/>;
  default:return <Overview workspace={workspace} navigate={navigate} refresh={refresh} scopedPresentation={scopedPresentation} onRequireFullSignIn={onRequireFullSignIn}/>;
 }
}
function Brand(){return <div className="brand"><span className="brand-mark" aria-hidden="true"><Terminal size={20}/></span><span>WorkBundle</span></div>;}
function ThemeToggle(){const {scheme,toggle}=useTheme();const label=scheme==='dark'?'Switch to light theme':'Switch to dark theme';return <button className="icon-button" aria-label={label} title={label} onClick={toggle}>{scheme==='dark'?<Sun size={16} aria-hidden="true"/>:<Moon size={16} aria-hidden="true"/>}</button>;}
function Backdrop(){return <div className="app-backdrop" aria-hidden="true"/>;}
export function LiveIndicator({capturedAt,failed,live,inFlight,toggle,refresh}:{capturedAt?:string;failed:boolean;live:boolean;inFlight:boolean;toggle:()=>void;refresh:()=>void}){
 const control=refreshControl({live,inFlight});
 const stateClass=failed?'failed':live?'live':'manual';
 return <div className={'header-badge live-indicator is-'+stateClass+(live&&!failed?' pulse':'')} role="group" aria-label="Observation loading">
  <button type="button" className={'badge-icon live-refresh'+(control.spinning?' is-spinning':'')} aria-label={control.label} title={control.title} aria-disabled={!control.trigger||undefined} onClick={control.trigger?refresh:undefined}><RefreshCw size={14} aria-hidden="true"/></button>
  <div className="badge-details">
   <div>
    <button type="button" className="live-toggle" aria-label="Live loading" aria-pressed={live} title={live?'Live updates active — click to pause (Manual)':'Paused (Manual) — click to resume live updates'} onClick={toggle}>
     <i className="dot" aria-hidden="true"/>
     <span>{failed?'Refresh failed':live?'Live':'Paused'}</span>
     {capturedAt&&<time className="mono live-time" dateTime={capturedAt}><span className="sr-only">, last capture </span>{new Date(capturedAt).toLocaleTimeString(undefined,{hourCycle:'h23'})}</time>}
    </button>
   </div>
  </div>
 </div>;
}
export function OperationalSidebar({
 scope,
 workspaces,
 workspace,
 refresh,
 navigate,
 scopedPresentation=false,
}:{
 scope:'dashboard'|'workspace';
 workspaces:readonly WorkspaceData[];
 workspace:WorkspaceData|undefined;
 refresh:string;
 navigate:(p:Partial<Selection>)=>void;
 scopedPresentation?:boolean;
}){
 return <aside className="common-sidebar operational-sidebar" aria-label="Operational telemetry">
  <Clock/>
  <InFlightSidebarPanel scope={scope} workspaces={workspaces} workspace={scope==='workspace'?workspace:undefined} navigate={navigate}/>
  {!scopedPresentation&&<StoragePanel key={workspace?.id??'none'} workspaceId={workspace?.available?workspace.id:undefined} refresh={refresh}/>}
 </aside>;
}

const currentLocationKey=()=>window.location.pathname+window.location.search+window.location.hash;

export function consumeLocationChange(lastObserved:{current:string},nextKey:string):boolean{
 if(lastObserved.current===nextKey)return false;
 lastObserved.current=nextKey;
 return true;
}

export function pushSyncedHistory(
 lastObserved:{current:string},
 targetUrl:string,
 readKey:()=>string=currentLocationKey,
 hist:Pick<History,'pushState'>=window.history,
):void{
 if(readKey()!==targetUrl)hist.pushState(null,'',targetUrl);
 lastObserved.current=readKey();
}

export function replaceSyncedHistory(
 lastObserved:{current:string},
 targetUrl:string,
 readKey:()=>string=currentLocationKey,
 hist:Pick<History,'replaceState'>=window.history,
):void{
 hist.replaceState(null,'',targetUrl);
 lastObserved.current=readKey();
}

export function leaveSyncedChannelRoute(
 lastObserved:{current:string},
 loc:Pick<Location,'pathname'>|null=typeof window!=='undefined'?window.location:null,
 hist:Pick<History,'replaceState'>|null=typeof window!=='undefined'?window.history:null,
 readKey:()=>string=currentLocationKey,
):boolean{
 if(!leaveRevokedChannelRoute(loc,hist))return false;
 lastObserved.current=readKey();
 return true;
}

export function isTrustedInAppFlowSelection(next:Selection):boolean{
 return next.view==='workspace'&&next.operation==='flows'&&!next.recordKey&&!next.specificationKey&&!next.taskKey&&!next.itemRef;
}

export function connectionBindingKey(state:Pick<InteractionState,'status'|'harness'|'channelId'|'documentRef'>):string{
 return state.status==='controlled'?(state.harness??'undeclared')+':'+(state.channelId??'')+':'+(state.documentRef??''):'';
}

const readersForDocument=(documentRef:string|undefined)=>({
 flow:api.flow,
 record:(workspaceId:string,key:string,signal:AbortSignal)=>api.record(workspaceId,key,signal,documentRef),
 content:(ref:string,signal:AbortSignal,workspaceId?:string)=>api.content(ref,signal,workspaceId,documentRef),
});

export default function App(){
 const [live,setLive]=useState(()=>{try{return readLivePreference(window.localStorage)}catch{return true}});const liveRef=useRef(live);liveRef.current=live;const refreshLoop=useRef<RefreshLoop<Snapshot>|null>(null);
 const [invalidationBus]=useState(()=>new WorkspaceInvalidationBus());
 const [railPref,setRailPref]=useState<RailPreference>('auto');
 const [session,setSession]=useState<Session|null>(null);const [sessionError,setSessionError]=useState('');const [snapshot,setSnapshot]=useState<Snapshot|null>(null);const [loading,setLoading]=useState(false);const [inFlight,setInFlight]=useState(false);const pendingLoad=useRef<AbortSignal|null>(null);const [error,setError]=useState('');
 const [routePathname,setRoutePathname]=useState(()=>window.location.pathname);
 const [routeSearch,setRouteSearch]=useState(()=>window.location.search);
 const [routeHash,setRouteHash]=useState(()=>window.location.hash);
 const [selection,setSelection]=useState(()=>readSelectionFromLocation(window.location.search,window.location.hash));const selectionRef=useRef(selection);selectionRef.current=selection;
 const [presentationRevision,setPresentationRevision]=useState(0);
 const [navigation]=useState(()=>new LatestNavigation());
 const sessionRef=useRef(session);sessionRef.current=session;const snapshotRef=useRef(snapshot);snapshotRef.current=snapshot;
 const [interactionState,setInteractionState]=useState<InteractionState>({status:'unavailable'});
 const interactionStateRef=useRef(interactionState);interactionStateRef.current=interactionState;
 const page=useRef<Awaited<ReturnType<typeof connectPresentationPage>>|null>(null);
 const pendingCommit=useRef<{value:ResolvedPresentation;targetUrl:string;request:NavigationRequest;resolve:()=>void;reject:(error:unknown)=>void;abort:()=>void}|null>(null);
 const [viewer,setViewer]=useState<ViewerTarget|null>(null);const [username,setUsername]=useState('');const [password,setPassword]=useState('');const [loginBusy,setLoginBusy]=useState(false);const [showFullLogin,setShowFullLogin]=useState(false);const [fullLoginError,setFullLoginError]=useState('');const [takeoverBusy,setTakeoverBusy]=useState(false);const main=useRef<HTMLElement>(null);const scrolls=useRef(new Map<string,number>());
 const [linkBusy,setLinkBusy]=useState(false);const [linkError,setLinkError]=useState('');const resolvedLocation=useRef('');
 const lastObservedLocation=useRef(currentLocationKey());
 const pushHistory=useCallback((targetUrl:string)=>pushSyncedHistory(lastObservedLocation,targetUrl),[]);
 const replaceHistory=useCallback((targetUrl:string)=>replaceSyncedHistory(lastObservedLocation,targetUrl),[]);
 const leaveChannelRoute=useCallback(()=>leaveSyncedChannelRoute(lastObservedLocation),[]);
 const isScopedPresentation=session?.authenticated===true&&session.authScope==='presentation';
 const scopedWorkspaceId=isScopedPresentation?session.scopedWorkspaceId:undefined;

 const openFullLogin=useCallback(()=>{setFullLoginError('');setShowFullLogin(true);},[]);
 const resetToRootRoute=useCallback(()=>{
  if(leaveChannelRoute()){
   setRoutePathname('/');
   setRouteSearch('');
   setRouteHash('');
   resolvedLocation.current='';
  }
 },[leaveChannelRoute]);

 const toggleRail=useCallback(()=>{setRailPref(prev=>railCollapsedForMode(layoutModeFor(selectionRef.current),prev)?'expanded':'collapsed');},[]);

 const navigate=useCallback((patch:Partial<Selection>)=>{
  const currentSession=sessionRef.current;
  const scoped=currentSession?.authenticated===true&&currentSession.authScope==='presentation';
  const next={...selectionRef.current,...(patch.operation&&patch.operation!==selectionRef.current.operation?clearExploration:{}),recordKey:'',specificationKey:'',taskKey:'',...patch};
  if(scoped){
   const wrongWorkspace=!!currentSession.scopedWorkspaceId&&!!next.workspaceId&&next.workspaceId!==currentSession.scopedWorkspaceId;
   if(next.view==='dashboard'||!isNonSensitiveView(next.operation)||wrongWorkspace){
    openFullLogin();
    return;
   }
  }
  navigation.cancel();setLinkBusy(false);
  const nextHash=selectionHash(next);
  if(isTrustedInAppFlowSelection(next)){
   const pathname=window.location.pathname;
   const targetUrl=pathname+nextHash;
   pushHistory(targetUrl);
   resolvedLocation.current=targetUrl;
   selectionRef.current=next;
   setRoutePathname(pathname);
   setRouteSearch('');
   setRouteHash(nextHash);
   setViewer(null);
   setLinkError('');
   setSelection(next);
   return;
  }
  if(window.location.search){
   // Clear query string when manually navigating via hash so query-first parsing never overrides user clicks.
   pushHistory(window.location.pathname+nextHash);
   resolvedLocation.current='';
   setRoutePathname(window.location.pathname);
   setRouteSearch('');
   setRouteHash(nextHash);
   selectionRef.current=next;
   setSelection(next);
   setViewer(null);
  }else{
   window.location.hash=nextHash;
  }
 },[navigation,openFullLogin,pushHistory]);

 const read=useCallback((target:ViewerTarget)=>{navigation.cancel();setLinkBusy(false);setViewer(target);},[navigation]);
 const closeViewer=useCallback(()=>{navigation.cancel();setLinkBusy(false);setViewer(null);},[navigation]);

 const commitPresentation=useCallback((value:ResolvedPresentation,request:NavigationRequest,targetUrl:string)=>new Promise<void>((resolve,reject)=>{
  request.check();const abort=()=>{if(pendingCommit.current?.request===request)pendingCommit.current=null;reject(request.signal.reason);};
  const committedValue:ResolvedPresentation={selection:{...value.selection},viewer:value.viewer};
  pendingCommit.current={value:committedValue,targetUrl,request,resolve,reject,abort};request.signal.addEventListener('abort',abort,{once:true});
  pushHistory(targetUrl);
  resolvedLocation.current=targetUrl;
  selectionRef.current=committedValue.selection;
  setRoutePathname(window.location.pathname);
  setRouteSearch(window.location.search);
  setRouteHash(window.location.hash);
  setSelection(committedValue.selection);
  setViewer(committedValue.viewer);
  setPresentationRevision(n=>n+1);
  setLinkBusy(false);setLinkError('');
 }),[pushHistory]);

 useEffect(()=>{
  const changed=()=>{
   if(!consumeLocationChange(lastObservedLocation,currentLocationKey()))return;
   navigation.cancel();
   resolvedLocation.current='';
   const pathname=window.location.pathname,search=window.location.search,fragment=window.location.hash;
   setRoutePathname(pathname);setRouteSearch(search);setRouteHash(fragment);
   const opaque=admittedSelectionFromLocation(search,fragment);
   if(opaque?.workspaceView==='repository'||selectionRef.current.operation==='repository'||(!opaque&&!fragment.startsWith('#wb='))){
    setSelection(readSelectionFromLocation(search,fragment));
    setViewer(null);
   }
   setLinkBusy(false);
  };
  window.addEventListener('hashchange',changed);
  window.addEventListener('popstate',changed);
  return ()=>{window.removeEventListener('hashchange',changed);window.removeEventListener('popstate',changed);};
 },[navigation]);

 useEffect(()=>{
  const onKeyDown=(event:KeyboardEvent)=>{
   if(selectionRef.current.view!=='workspace')return;
   if(!shouldToggleRailKey(event))return;
   event.preventDefault();
   toggleRail();
  };
  window.addEventListener('keydown',onKeyDown);
  return ()=>window.removeEventListener('keydown',onKeyDown);
 },[toggleRail]);

 // Under Scoped Presentation, ensure observation queries never default to dashboard or a sensitive view.
 const effectiveSelection:Selection=isScopedPresentation&&scopedWorkspaceId
  ? {
     ...selection,
     view:'workspace',
     workspaceId:selection.workspaceId===scopedWorkspaceId?selection.workspaceId:scopedWorkspaceId,
     operation:isNonSensitiveView(selection.operation)?selection.operation:'overview',
    }
  : selection;
 const query=observationFor(effectiveSelection,routeHash,routeSearch);const queryKey=JSON.stringify(query);const ready=observationReady(snapshot,query);const canRender=canRenderProgressively(snapshot,query);
 const scrollKey=effectiveSelection.view+':'+effectiveSelection.workspaceId+':'+effectiveSelection.operation;
 useEffect(()=>{const element=main.current;if(element)element.scrollTop=scrolls.current.get(scrollKey)??0;return ()=>{if(element)scrolls.current.set(scrollKey,element.scrollTop);};},[scrollKey]);
 useLayoutEffect(()=>{const w=snapshot?.workspaces.find(w=>w.id===effectiveSelection.workspaceId);const a=effectiveSelection.artifactPath?exactArtifact(w?.artifacts??[],effectiveSelection.artifactPath,effectiveSelection.artifactFamily):exactArtifact(w?.specifications??[],effectiveSelection.specificationPath,effectiveSelection.specificationFamily,effectiveSelection.specificationId);document.title='WorkBundle · '+(effectiveSelection.view==='dashboard'?'Dashboard':a?.title??(effectiveSelection.operation==='repository'?'Repository':effectiveSelection.operation==='remote'?'Remote':effectiveSelection.operation==='overview'?'Overview':operations.find(o=>o.id===effectiveSelection.operation)?.label)??w?.slug??'Workspace');},[snapshot?.workspaces,effectiveSelection.view,effectiveSelection.operation,effectiveSelection.workspaceId,effectiveSelection.specificationPath,effectiveSelection.specificationFamily,effectiveSelection.specificationId,effectiveSelection.artifactPath,effectiveSelection.artifactFamily]);
 useLayoutEffect(()=>{const pending=pendingCommit.current;if(!pending||pending.value.selection!==selection||pending.value.viewer!==viewer)return;pendingCommit.current=null;pending.request.signal.removeEventListener('abort',pending.abort);try{pending.request.check();if(currentLocationKey()!==pending.targetUrl)throw new Error('PRESENTATION_SUPERSEDED');pending.resolve();}catch(error){pending.reject(error);}},[selection,viewer]);
 useEffect(()=>{if(document.activeElement===document.body)main.current?.focus({preventScroll:true});},[effectiveSelection.view,effectiveSelection.workspaceId,effectiveSelection.operation,effectiveSelection.specificationPath,effectiveSelection.artifactPath]);
 useEffect(()=>{const controller=new AbortController();void api.session(controller.signal).then(setSession,()=>{if(!controller.signal.aborted)setSessionError('Local read service unavailable. Start the GUI service and reload this page.');});return ()=>controller.abort();},[]);
 useEffect(()=>{
  const expired=()=>{
   navigation.cancel('AUTH_REQUIRED');
   setLinkBusy(false);
   setShowFullLogin(false);
   if(interactionStateRef.current.reason==='CHANNEL_REVOKED'||sessionRef.current?.authScope==='presentation'){
    resetToRootRoute();
   }
   setSession({authenticated:false,setupRequired:false});
   setSnapshot(null);setViewer(null);resolvedLocation.current='';
   setError('Session expired. Sign in again.');
  };
  window.addEventListener('wb-auth-expired',expired);
  return ()=>window.removeEventListener('wb-auth-expired',expired);
 },[navigation,resetToRootRoute]);

 const connectionBinding=connectionBindingKey(interactionState);
 useEffect(()=>{if(!session?.authenticated)return;setLoading(true);
  const loop=new RefreshLoop({
   automatic:liveRef.current,
   load:signal=>{pendingLoad.current=signal;setInFlight(true);return api.snapshot(signal,query,interactionStateRef.current.documentRef).finally(()=>{if(pendingLoad.current===signal){pendingLoad.current=null;setInFlight(false);}});},
   commit:next=>{setSnapshot(old=>reconcileSnapshot(old,next));setLoading(false);setError('');},
   fail:e=>{
    setLoading(false);
    if(e instanceof ApiError&&e.status===401){
     if(e.scopeRequired==='full'){
      setError('Full Console sign-in is required for that view.');
      return;
     }
     if(interactionStateRef.current.reason==='CHANNEL_REVOKED'||sessionRef.current?.authScope==='presentation'){
      resetToRootRoute();
     }
     setSession({authenticated:false,setupRequired:false});setSnapshot(null);setViewer(null);setError('Session expired. Sign in again.');
    }else setError('Observation refresh failed. Retaining the last available data. Use Refresh now to retry.');
   },
   schedule:()=>null,
   cancel:()=>{},
  });
  refreshLoop.current=loop;const visibility=()=>loop.setActive(!document.hidden);document.addEventListener('visibilitychange',visibility);visibility();if(!liveRef.current)loop.refresh();return ()=>{document.removeEventListener('visibilitychange',visibility);loop.dispose();if(refreshLoop.current===loop)refreshLoop.current=null;};
 },[session?.authenticated,session?.authScope,queryKey,connectionBinding,resetToRootRoute]);

 useEffect(()=>{refreshLoop.current?.setAutomatic(live);try{window.localStorage.setItem(LIVE_REFRESH_KEY,String(live))}catch{}},[live]);
 useEffect(()=>{
  if(!session?.authenticated||!live||effectiveSelection.view!=='workspace'||!effectiveSelection.workspaceId)return;
  return invalidationBus.subscribe(effectiveSelection.workspaceId,()=>{
   if(liveRef.current&&!document.hidden)refreshLoop.current?.refresh();
  });
 },[session?.authenticated,live,effectiveSelection.view,effectiveSelection.workspaceId,invalidationBus]);

 useEffect(()=>{
  if(!session?.authenticated||!snapshot||!ready)return;
  const targetUrl=routePathname+routeSearch+routeHash;
  const opaque=admittedSelectionFromLocation(routeSearch,routeHash);
  if(!opaque){setLinkError(routeHash.startsWith('#wb=')?'Deep link unavailable.':'');setLinkBusy(false);return;}
  if(resolvedLocation.current===targetUrl)return;
  const controller=new AbortController();setLinkBusy(true);setLinkError('');
  let request:NavigationRequest|undefined;
  void navigation.run(async active=>{request=active;return resolvePresentation(opaque,snapshotRef.current!,readersForDocument(interactionStateRef.current.documentRef),active.signal);},(value,active)=>commitPresentation(value,active,targetUrl),{signal:controller.signal})
   .catch(()=>{if(controller.signal.aborted||request?.signal.aborted)return;setLinkError('Deep link unavailable. The exact target or its owner could not be admitted.');})
   .finally(()=>{if(!controller.signal.aborted&&!request?.signal.aborted)setLinkBusy(false);});
  return ()=>controller.abort();
 },[session?.authenticated,!!snapshot,ready,routePathname,routeSearch,routeHash,navigation,commitPresentation]);

 const applyPresentation=useCallback(async(input:PresentationSelection,options:{signal:AbortSignal;expiresAt:number}):Promise<PresentationDelivery>=>{
  const activeSession=sessionRef.current;
  if(!activeSession?.authenticated)return {status:'rejected',reason:'AUTH_REQUIRED'};
  if(activeSession.authScope==='presentation'){
   if(!isNonSensitiveView(input.workspaceView??'overview')||(activeSession.scopedWorkspaceId&&input.workspaceId!==activeSession.scopedWorkspaceId)){
    return {status:'rejected',reason:'AUTH_REQUIRED'};
   }
  }
  setLinkBusy(true);setLinkError('');let request:NavigationRequest|undefined;
  try{
   await navigation.run(async active=>{
    request=active;const exactTarget=!!(input.recordKey||input.specificationKey||input.taskKey||input.contentRef);
    const docRef=interactionStateRef.current.documentRef;
    const current=await api.snapshot(active.signal,{view:'workspace',workspaceId:input.workspaceId,operation:input.workspaceView??'overview',detail:exactTarget},docRef);active.check();
    const value=await resolvePresentation(input,current,readersForDocument(docRef),active.signal);
    const ordinarySession=await api.session(active.signal);active.check();
    if(!ordinarySession.authenticated||!sessionRef.current?.authenticated)throw new Error('AUTH_REQUIRED');
    return {value,current};
   },({value,current},active)=>{
    active.check();
    setSnapshot(old=>reconcileSnapshot(old,current));
    const targetUrl=window.location.pathname+encodeSelectionQuery(input);
    return commitPresentation(value,active,targetUrl);
   },options);
   return {status:'applied'};
  }catch(error){
   const reason=error instanceof ApiError&&error.status===401?'AUTH_REQUIRED':error instanceof Error?({COMMAND_EXPIRED:'PRESENTATION_EXPIRED',COMMAND_CANCELLED:'PRESENTATION_CANCELLED',NAVIGATION_SUPERSEDED:'PRESENTATION_SUPERSEDED',VIEW_INCOMPATIBLE:'VIEW_UNAVAILABLE',AUTH_REQUIRED:'AUTH_REQUIRED',WORKSPACE_UNAVAILABLE:'WORKSPACE_UNAVAILABLE'} as Record<string,string>)[error.message]??'TARGET_UNAVAILABLE':'TARGET_UNAVAILABLE';
   return {status:'rejected',reason};
  }finally{if(!request?.signal.aborted)setLinkBusy(false);}
 },[navigation,commitPresentation]);

 useEffect(()=>{
  if(!session?.authenticated)return;let disposed=false;
  const pathname=routePathname;
  const channelId=parseChannelPath(pathname);
  const bootProof=channelId?readChannelBootProof():undefined;
  void connectPresentationPage({
   summary:()=>({workspaceId:selectionRef.current.workspaceId,workspaceView:selectionRef.current.operation}),
   apply:applyPresentation,
   state:setInteractionState,
   cancel:()=>{navigation.cancel('PAGE_UNAVAILABLE');setLinkBusy(false);},
   ...(channelId?{channelId,routePath:pathname,...(bootProof?{bootProof}:{})}:{}),
   onPendingSelection:pendingSel=>{
    if(disposed||window.location.search||window.location.hash)return;
    const targetUrl=window.location.pathname+encodeSelectionQuery(pendingSel);
    replaceHistory(targetUrl);
    resolvedLocation.current='';
    setRoutePathname(window.location.pathname);
    setRouteSearch(window.location.search);
    setRouteHash('');
    setSelection(readSelectionFromLocation(window.location.search,''));
   },
   onWorkspaceInvalidated:event=>{
    invalidationBus.emit(event);
    if(liveRef.current&&!document.hidden&&selectionRef.current.view==='dashboard'){
     refreshLoop.current?.refresh();
    }
   },
   onRemoteInvalidated:event=>{
    if(!liveRef.current||document.hidden)return;
    invalidationBus.emitRemote(event);
    if(selectionRef.current.view==='dashboard'||selectionRef.current.operation==='remote'){
     refreshLoop.current?.refresh();
    }
   },
   onReconnect:()=>{
    if(liveRef.current&&!document.hidden)refreshLoop.current?.refresh();
   },
  }).then(connection=>{
   if(disposed){void connection.dispose();return;}
   page.current=connection;
   invalidationBus.setTransport({
    subscribe:workspaceId=>connection.subscribeWorkspace(workspaceId),
    unsubscribe:workspaceId=>connection.unsubscribeWorkspace(workspaceId),
   });
  }).catch(()=>setInteractionState({status:'unavailable'}));
  return ()=>{disposed=true;invalidationBus.setTransport(null);navigation.cancel('AUTH_REQUIRED');const connection=page.current;page.current=null;if(connection)void connection.dispose();};
 },[session?.authenticated,session?.authScope,routePathname,applyPresentation,navigation,invalidationBus,replaceHistory]);

 useEffect(()=>{page.current?.update();},[effectiveSelection.view,effectiveSelection.workspaceId,effectiveSelection.operation]);

 const handleTakeover=useCallback(async()=>{
  if(!page.current)throw Error('CHANNEL_UNAVAILABLE');
  setTakeoverBusy(true);
  try{
   const result=await page.current.takeoverChannel();
   if(result.status==='unavailable')throw Error(result.reason??'CHANNEL_UNAVAILABLE');
  }finally{
   setTakeoverBusy(false);
  }
 },[]);

 const handleLeaveChannel=useCallback(()=>{
  navigation.cancel('PAGE_UNAVAILABLE');
  setLinkBusy(false);
  leaveChannelRoute();
  setRoutePathname('/');
  setRouteSearch('');
  setRouteHash('');
  resolvedLocation.current='';
  setInteractionState({status:'available'});
  if(sessionRef.current?.authScope==='presentation'){
   void api.logout().catch(()=>{});
   setSession({authenticated:false,setupRequired:false});
   setSnapshot(null);
   setViewer(null);
  }else{
   setSelection({...initialSelection,view:'dashboard'});
   setViewer(null);
  }
 },[navigation,leaveChannelRoute]);

 const workspace=snapshot?.workspaces.find(w=>w.id===effectiveSelection.workspaceId);const selectedView=effectiveSelection.view==='workspace';
 const interactionWorkspaceName=interactionState.workspaceId
  ? (snapshot?.workspaces.find(w=>w.id===interactionState.workspaceId)?.slug??interactionState.workspaceId)
  : workspace?.slug;
 const layoutMode=layoutModeFor(effectiveSelection);const railCollapsed=railCollapsedForMode(layoutMode,railPref);
 if(!session||!session.authenticated)return <div className="login-page"><Backdrop/><div className="login-panel hud-panel"><Brand/><h1>{session?.setupRequired?'Create your local account':'Sign in'}</h1><div className={'login-error-slot'+(sessionError||error?' is-active':'')} aria-live="assertive" aria-atomic="true">{sessionError&&<p role="alert" className="warning">{sessionError}</p>}{error&&<p role="alert" className="warning">{error}</p>}</div>{!session&&!sessionError?<div className="skeleton">Connecting to local service…</div>:session?.setupRequired?<p>Use the local account CLI to create your account, then reload. Account state belongs only to this GUI.</p>:session&&<form onSubmit={async e=>{e.preventDefault();setLoginBusy(true);setError('');try{const result=await api.login(username,password);setPassword('');setSession(result);}catch{setError('Sign-in failed. Check your local username and password.');}finally{setLoginBusy(false);}}}><label>Username<input autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} required/></label><label>Password<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label><button className="primary" disabled={loginBusy}>{loginBusy?'Signing in…':'Sign in'}</button></form>}<p className="muted">Local authenticated observation. Workspace and toolkit data are read-only.</p></div></div>;
 const bodyClasses=['app-body',selectedView?'workspace-layout':'dashboard-layout',layoutMode==='focused'?'is-focused':'is-operational',selectedView&&railCollapsed?'is-rail-collapsed':''].filter(Boolean).join(' ');
 return <LiveRefresh value={live}><WorkspaceInvalidationContext value={invalidationBus}><div className="application"><a className="skip-link" href="#main" onClick={e=>{e.preventDefault();main.current?.focus();}}>Skip to content</a><Backdrop/><header className="app-header"><Brand/>{selectedView&&<button type="button" className="icon-button header-rail-toggle" aria-expanded={!railCollapsed} aria-label={railCollapsed?'Expand navigation rail':'Collapse navigation rail'} title={(railCollapsed?'Expand':'Collapse')+' navigation rail ([)'} onClick={toggleRail}>{railCollapsed?<PanelLeftOpen size={16} aria-hidden="true"/>:<PanelLeftClose size={16} aria-hidden="true"/>}</button>}<nav aria-label="Primary navigation"><a href={headerLinkHref(effectiveSelection,'dashboard')} data-requires-full-auth={isScopedPresentation?'true':undefined} title={isScopedPresentation?'Sign in for Full Console to view Dashboard':undefined} onClick={e=>{if(!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey){e.preventDefault();if(isScopedPresentation)openFullLogin();else navigate({view:'dashboard'});}}} aria-current={!selectedView?'page':undefined}><LayoutDashboard size={17} aria-hidden="true"/> Dashboard</a><a href={headerLinkHref(effectiveSelection,'workspace')} onClick={e=>{if(!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey){e.preventDefault();navigate({view:'workspace'});}}} aria-current={selectedView?'page':undefined}><FolderOpen size={17} aria-hidden="true"/> Workspace</a></nav><div className="header-actions">{isScopedPresentation&&<ScopedPresentationBadge onSignIn={openFullLogin}/>}<LiveIndicator capturedAt={snapshot?.capturedAt} failed={!!error} live={live} inFlight={inFlight} toggle={()=>{setLive(value=>!value);setLoading(false)}} refresh={()=>{setLoading(true);refreshLoop.current?.refresh()}}/><InteractionStatus state={interactionState} workspaceName={interactionWorkspaceName} scopedPresentation={isScopedPresentation} approve={async(ref,approved)=>{if(!page.current)throw Error();await page.current.approve(ref,approved);}} detach={async()=>{if(!page.current)throw Error();await page.current.detach();}} takeover={handleTakeover} leaveChannel={handleLeaveChannel} onRequireFullSignIn={openFullLogin}/><ThemeToggle/><div className="account-group" role="group" aria-label="Account">{session.username&&<span className="header-user">{session.username}</span>}<button className="icon-button" aria-label="Sign out" onClick={async()=>{navigation.cancel('AUTH_REQUIRED');setShowFullLogin(false);await api.logout();resetToRootRoute();setSession({authenticated:false,setupRequired:false});setSnapshot(null);setViewer(null);}}><LogOut size={16} aria-hidden="true"/></button></div></div></header>
  <div className={bodyClasses}>
   {selectedView&&<WorkspaceConsole workspaces={snapshot?.workspaces} workspace={workspace} selection={effectiveSelection} collapsed={railCollapsed} onToggleCollapse={toggleRail} navigate={navigate} scopedPresentation={isScopedPresentation} scopedWorkspaceId={scopedWorkspaceId} onRequireFullSignIn={openFullLogin}/>}
   <main ref={main} id="main" tabIndex={-1} className="main-content" aria-busy={!ready||loading||linkBusy}>{!snapshot||!canRender?<div className="content-loading skeleton"><h1>Reading selected observations…</h1></div>:selectedView?<Workspace workspace={workspace} selection={effectiveSelection} navigate={navigate} onRead={read} refresh={snapshot.revision} presentationRevision={presentationRevision} scopedPresentation={isScopedPresentation} onRequireFullSignIn={openFullLogin}/>:<Dashboard snapshot={snapshot} navigate={navigate} onRead={read}/>}</main>
   {layoutMode==='operational'&&<OperationalSidebar scope={selectedView?'workspace':'dashboard'} workspaces={snapshot?.workspaces??[]} workspace={workspace} refresh={snapshot?.revision??''} navigate={navigate} scopedPresentation={isScopedPresentation}/>}
  </div>
  <AppNoticeStack interactionState={interactionState} takeoverBusy={takeoverBusy} takeover={handleTakeover} leaveChannel={handleLeaveChannel} error={error} linkBusy={linkBusy} linkError={linkError}/>
  {viewer&&<div className="global-viewer-container"><ReadOnlyViewer target={{...viewer,workspaceId:viewer.workspaceId??(viewer.type==='skill'&&viewer.scope==='global'&&!selectedView&&!isScopedPresentation?undefined:effectiveSelection.workspaceId||undefined)}} documentRef={interactionState.documentRef} scopedPresentation={isScopedPresentation} onRequireFullSignIn={openFullLogin} onClose={closeViewer}/></div>}
  {isScopedPresentation&&<FullLoginDialog open={showFullLogin} username={username} password={password} busy={loginBusy} error={fullLoginError} onUsernameChange={setUsername} onPasswordChange={setPassword} onClose={()=>setShowFullLogin(false)} onSubmit={async()=>{setLoginBusy(true);setFullLoginError('');try{const result=await api.login(username,password);setPassword('');setSession(result);setShowFullLogin(false);}catch{setFullLoginError('Sign-in failed. Check your local username and password.');}finally{setLoginBusy(false);}}}/>}
 </div></WorkspaceInvalidationContext></LiveRefresh>;
}
