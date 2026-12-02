import {Network} from 'lucide-react';
import {RepositoryController} from './components/repository/RepositoryController.tsx';
import {LiveRefresh,LIVE_REFRESH_KEY,readLivePreference,observationFor,observationReady,canRenderProgressively,refreshControl,WorkspaceInvalidationBus,WorkspaceInvalidationContext} from './refresh.tsx';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LayoutDashboard, FolderOpen, FileText, BookOpen, ShieldCheck, KeyRound, LogOut, Moon, RefreshCw, Sun, Terminal, Clock3, ListTodo, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { Session, Snapshot, Workspace as WorkspaceData } from '../shared/contracts.ts';
import { api, ApiError } from './api.ts';
import { readSelection, repositoryOptions, selectionHash, reconcileSnapshot, RefreshLoop, type Selection, type Operation, exactArtifact, clearExploration, admittedSelection, QUICK_OPERATIONS } from './state.ts';
import Dashboard from './components/dashboard/Dashboard.tsx';
import { Clip } from './components/viz/Clip.tsx';
import StoragePanel from './components/StoragePanel.tsx';
import { CredentialsView } from './components/workspace/CredentialsView.tsx';
import { Overview } from './components/workspace/Overview.tsx';
import { RemoteView } from './components/workspace/RemoteView.tsx';
import { SpecificationExplorer } from './components/workspace/SpecificationExplorer.tsx';
import { RulesView } from './components/workspace/RulesView.tsx';
import { WorkspaceConsole } from './components/workspace/WorkspaceConsole.tsx';
import AgendaView from './components/AgendaView.tsx';
import ReadOnlyViewer, { type ViewerTarget } from './components/ReadOnlyViewer.tsx';
import { encodeSelection } from '../shared/navigation.ts';
import { useTheme } from './theme.ts';
import type { PresentationSelection, PresentationDelivery } from '../shared/presentation.ts';
import { connectPresentationPage, LatestNavigation, resolvePresentation, type NavigationRequest, type ResolvedPresentation } from './presentation.ts';
import {InteractionStatus} from './components/InteractionStatus.tsx';
import {InFlightSidebarPanel} from './components/InFlightSidebarPanel.tsx';
import {parseChannelPath,type InteractionState} from '../shared/interaction.ts';
const SemanticFlowController=lazy(()=>import('./components/flows/SemanticFlowController.tsx'));
const KnowledgeScene=lazy(()=>import('./components/KnowledgeScene.tsx'));
const operationMeta:Record<(typeof QUICK_OPERATIONS)[number],{label:string;icon:typeof FileText}>={flows:{label:'Business flow',icon:Network},overview:{label:'Overview',icon:LayoutDashboard},specifications:{label:'Specifications',icon:FileText},knowledge:{label:'Knowledge base',icon:BookOpen},agenda:{label:'Agenda',icon:ListTodo},rules:{label:'Visible Rules',icon:ShieldCheck},credentials:{label:'Credentials',icon:KeyRound}};
const operations:{id:Operation;label:string;icon:typeof FileText}[]=QUICK_OPERATIONS.map(id=>({id,...operationMeta[id]}));

export type LayoutMode='operational'|'focused';
export type RailPreference='auto'|'expanded'|'collapsed';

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

function Clock(){const [now,setNow]=useState(new Date());useEffect(()=>{const timer=setInterval(()=>setNow(new Date()),1000);return ()=>clearInterval(timer);},[]);const offset=-now.getTimezoneOffset();const utc='UTC'+(offset<0?'-':'+')+String(Math.floor(Math.abs(offset)/60)).padStart(2,'0')+':'+String(Math.abs(offset)%60).padStart(2,'0');return <section className="clock-panel hud-panel" aria-labelledby="clock-title"><div className="clock-face"><h2 id="clock-title"><Clock3 size={14} aria-hidden="true"/> System time</h2><time className="clock-time" dateTime={now.toISOString()}>{now.toLocaleTimeString(undefined,{hourCycle:'h23'})}</time><p className="clock-date">{now.toLocaleDateString(undefined,{weekday:'short',year:'numeric',month:'long',day:'numeric'})}</p></div><dl className="clock-tiles"><div><dt>Time zone</dt><dd><Clip text={Intl.DateTimeFormat().resolvedOptions().timeZone}/></dd></div><div><dt>Offset</dt><dd><Clip text={utc}/></dd></div></dl></section>;}
function Workspace({workspace,selection,navigate,onRead,refresh}:{workspace:WorkspaceData|undefined;selection:Selection;navigate:(p:Partial<Selection>)=>void;onRead:(t:ViewerTarget)=>void;refresh:string}){
 if(!workspace)return <div className="hud-panel panel-state"><p>Select a registered workspace.</p></div>;
 if(!workspace.available)return <div className="hud-panel panel-state"><h1>{workspace.slug}</h1><p className="warning">Unavailable · {workspace.reason??'Workspace unavailable.'}</p></div>;
 switch(selection.operation){case 'flows':return <Suspense fallback={<div className="flow-loading skeleton">Loading business flow…</div>}><SemanticFlowController workspaceId={workspace.id} selection={selection} navigate={navigate} onRead={onRead} refresh={refresh}/></Suspense>;case 'repository':return <RepositoryController key={workspace.id} workspaceId={workspace.id} repositoryIds={repositoryOptions(workspace)} selection={selection} navigate={navigate} refresh={refresh}/>;case 'remote':return <RemoteView key={workspace.id} workspace={workspace} refresh={refresh}/>;case 'agenda':return <AgendaView key={workspace.id} workspace={workspace} selection={selection} navigate={navigate} onRead={onRead}/>;case 'specifications':return <SpecificationExplorer workspace={workspace} selection={selection} navigate={navigate} onRead={onRead} refresh={refresh} section={selection.section||undefined}/>;case 'knowledge':return <Suspense fallback={<div className="scene-loading skeleton">Loading knowledge scene…</div>}><KnowledgeScene key={workspace.id} notes={workspace.notes} knowledgeLanguage={workspace.knowledgeLanguage} noteId={selection.noteId} mode={selection.knowledgeView} focusedTag={selection.knowledgeTag} diagnostics={workspace.diagnostics} navigate={patch=>navigate(patch)}/></Suspense>;case 'rules':return <RulesView workspace={workspace} onRead={onRead}/>;case 'credentials':return <CredentialsView workspace={workspace}/>;default:return <Overview workspace={workspace} navigate={navigate} refresh={refresh}/>;}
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
   <button type="button" className="live-toggle" aria-label="Live loading" aria-pressed={live} title={live?'Live updates active — click to pause (Manual)':'Paused (Manual) — click to resume live updates'} onClick={toggle}>
    <i className="dot" aria-hidden="true"/>
    <span>{failed?'Refresh failed':live?'Live':'Paused'}</span>
    {capturedAt&&<time className="mono live-time" dateTime={capturedAt}><span className="sr-only">, last capture </span>{new Date(capturedAt).toLocaleTimeString(undefined,{hourCycle:'h23'})}</time>}
   </button>
  </div>
 </div>;
}
export function OperationalSidebar({
 scope,
 workspaces,
 workspace,
 refresh,
 navigate,
}:{
 scope:'dashboard'|'workspace';
 workspaces:readonly WorkspaceData[];
 workspace:WorkspaceData|undefined;
 refresh:string;
 navigate:(p:Partial<Selection>)=>void;
}){
 return <aside className="common-sidebar operational-sidebar" aria-label="Operational telemetry">
  <Clock/>
  <InFlightSidebarPanel scope={scope} workspaces={workspaces} workspace={scope==='workspace'?workspace:undefined} navigate={navigate}/>
  <StoragePanel key={workspace?.id??'none'} workspaceId={workspace?.available?workspace.id:undefined} refresh={refresh}/>
 </aside>;
}


export default function App(){
 const [live,setLive]=useState(()=>{try{return readLivePreference(window.localStorage)}catch{return true}});const liveRef=useRef(live);liveRef.current=live;const refreshLoop=useRef<RefreshLoop<Snapshot>|null>(null);
 const [invalidationBus]=useState(()=>new WorkspaceInvalidationBus());
 const [railPref,setRailPref]=useState<RailPreference>('auto');
 const [session,setSession]=useState<Session|null>(null);const [sessionError,setSessionError]=useState('');const [snapshot,setSnapshot]=useState<Snapshot|null>(null);const [loading,setLoading]=useState(false);const [inFlight,setInFlight]=useState(false);const pendingLoad=useRef<AbortSignal|null>(null);const [error,setError]=useState('');
 const [selection,setSelection]=useState(()=>readSelection(window.location.hash));const selectionRef=useRef(selection);selectionRef.current=selection;
 const [routeHash,setRouteHash]=useState(()=>window.location.hash);const [navigation]=useState(()=>new LatestNavigation());
 const sessionRef=useRef(session);sessionRef.current=session;const snapshotRef=useRef(snapshot);snapshotRef.current=snapshot;
 const [interactionState,setInteractionState]=useState<InteractionState>({status:'unavailable'});
 const page=useRef<Awaited<ReturnType<typeof connectPresentationPage>>|null>(null);
 const pendingCommit=useRef<{value:ResolvedPresentation;fragment:string;request:NavigationRequest;resolve:()=>void;reject:(error:unknown)=>void;abort:()=>void}|null>(null);
 const [viewer,setViewer]=useState<ViewerTarget|null>(null);const [username,setUsername]=useState('');const [password,setPassword]=useState('');const [loginBusy,setLoginBusy]=useState(false);const main=useRef<HTMLElement>(null);const scrolls=useRef(new Map<string,number>());
 const [linkBusy,setLinkBusy]=useState(false);const [linkError,setLinkError]=useState('');const resolvedHash=useRef('');
 const toggleRail=useCallback(()=>{setRailPref(prev=>railCollapsedForMode(layoutModeFor(selectionRef.current),prev)?'expanded':'collapsed');},[]);
 const navigate=useCallback((patch:Partial<Selection>)=>{navigation.cancel();setLinkBusy(false);const next={...selectionRef.current,...(patch.operation&&patch.operation!==selectionRef.current.operation?clearExploration:{}),recordKey:'',specificationKey:'',taskKey:'',...patch};window.location.hash=selectionHash(next);},[navigation]);
 const read=useCallback((target:ViewerTarget)=>{navigation.cancel();setLinkBusy(false);setViewer(target);},[navigation]);
 const closeViewer=useCallback(()=>{navigation.cancel();setLinkBusy(false);setViewer(null);},[navigation]);
 const commitPresentation=useCallback((value:ResolvedPresentation,request:NavigationRequest,fragment:string)=>new Promise<void>((resolve,reject)=>{
  request.check();const abort=()=>{if(pendingCommit.current?.request===request)pendingCommit.current=null;reject(request.signal.reason);};
  pendingCommit.current={value,fragment,request,resolve,reject,abort};request.signal.addEventListener('abort',abort,{once:true});
  if(window.location.hash!==fragment)window.history.pushState(null,'',fragment);
  resolvedHash.current=fragment;selectionRef.current=value.selection;setRouteHash(fragment);setSelection(value.selection);setViewer(value.viewer);setLinkBusy(false);setLinkError('');
 }),[]);
 useEffect(()=>{const changed=()=>{navigation.cancel();resolvedHash.current='';const fragment=window.location.hash;setRouteHash(fragment);const opaque=admittedSelection(fragment);if(opaque?.workspaceView==='repository'||selectionRef.current.operation==='repository'||!opaque&&!fragment.startsWith('#wb=')){setSelection(readSelection(fragment));setViewer(null);}setLinkBusy(false);};window.addEventListener('hashchange',changed);return ()=>window.removeEventListener('hashchange',changed);},[navigation]);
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
 const query=observationFor(selection,routeHash);const queryKey=JSON.stringify(query);const ready=observationReady(snapshot,query);const canRender=canRenderProgressively(snapshot,query);
 const scrollKey=selection.view+':'+selection.workspaceId+':'+selection.operation;
 useEffect(()=>{const element=main.current;if(element)element.scrollTop=scrolls.current.get(scrollKey)??0;return ()=>{if(element)scrolls.current.set(scrollKey,element.scrollTop);};},[scrollKey]);
 useLayoutEffect(()=>{const w=snapshot?.workspaces.find(w=>w.id===selection.workspaceId);const a=selection.artifactPath?exactArtifact(w?.artifacts??[],selection.artifactPath,selection.artifactFamily):exactArtifact(w?.specifications??[],selection.specificationPath,selection.specificationFamily,selection.specificationId);document.title='WorkBundle · '+(selection.view==='dashboard'?'Dashboard':a?.title??(selection.operation==='repository'?'Repository':selection.operation==='remote'?'Remote':selection.operation==='overview'?'Overview':operations.find(o=>o.id===selection.operation)?.label)??w?.slug??'Workspace');},[snapshot?.workspaces,selection.view,selection.operation,selection.workspaceId,selection.specificationPath,selection.specificationFamily,selection.specificationId,selection.artifactPath,selection.artifactFamily]);
 useLayoutEffect(()=>{const pending=pendingCommit.current;if(!pending||pending.value.selection!==selection||pending.value.viewer!==viewer)return;pendingCommit.current=null;pending.request.signal.removeEventListener('abort',pending.abort);try{pending.request.check();if(window.location.hash!==pending.fragment)throw new Error('PRESENTATION_SUPERSEDED');pending.resolve();}catch(error){pending.reject(error);}},[selection,viewer]);
 useEffect(()=>{if(document.activeElement===document.body)main.current?.focus({preventScroll:true});},[selection.view,selection.workspaceId,selection.operation,selection.specificationPath,selection.artifactPath]);
 useEffect(()=>{const controller=new AbortController();void api.session(controller.signal).then(setSession,()=>{if(!controller.signal.aborted)setSessionError('Local read service unavailable. Start the GUI service and reload this page.');});return ()=>controller.abort();},[]);
 useEffect(()=>{const expired=()=>{navigation.cancel('AUTH_REQUIRED');setLinkBusy(false);setSession({authenticated:false,setupRequired:false});setSnapshot(null);setViewer(null);resolvedHash.current='';setError('Session expired. Sign in again.');};window.addEventListener('wb-auth-expired',expired);return ()=>window.removeEventListener('wb-auth-expired',expired);},[navigation]);
 useEffect(()=>{if(!session?.authenticated)return;setLoading(true);
  const loop=new RefreshLoop({
   automatic:liveRef.current,
   load:signal=>{pendingLoad.current=signal;setInFlight(true);return api.snapshot(signal,query).finally(()=>{if(pendingLoad.current===signal){pendingLoad.current=null;setInFlight(false);}});},
   commit:next=>{setSnapshot(old=>reconcileSnapshot(old,next));setLoading(false);setError('');},
   fail:e=>{setLoading(false);if(e instanceof ApiError&&e.status===401){setSession({authenticated:false,setupRequired:false});setSnapshot(null);setViewer(null);setError('Session expired. Sign in again.');}else setError('Observation refresh failed. Retaining the last available data. Use Refresh now to retry.');},
   schedule:()=>null,
   cancel:()=>{},
  });
  refreshLoop.current=loop;const visibility=()=>loop.setActive(!document.hidden);document.addEventListener('visibilitychange',visibility);visibility();if(!liveRef.current)loop.refresh();return ()=>{document.removeEventListener('visibilitychange',visibility);loop.dispose();if(refreshLoop.current===loop)refreshLoop.current=null;};
 },[session?.authenticated,queryKey]);
 useEffect(()=>{refreshLoop.current?.setAutomatic(live);try{window.localStorage.setItem(LIVE_REFRESH_KEY,String(live))}catch{}},[live]);
 useEffect(()=>{
  if(!session?.authenticated||!live||selection.view!=='workspace'||!selection.workspaceId)return;
  return invalidationBus.subscribe(selection.workspaceId,()=>{
   if(liveRef.current&&!document.hidden)refreshLoop.current?.refresh();
  });
 },[session?.authenticated,live,selection.view,selection.workspaceId,invalidationBus]);
 useEffect(()=>{
  if(!session?.authenticated||!snapshot||!ready)return;
  const fragment=routeHash;const opaque=admittedSelection(fragment);if(!opaque){setLinkError(fragment.startsWith('#wb=')?'Deep link unavailable.':'');setLinkBusy(false);return;}if(resolvedHash.current===fragment)return;
  const controller=new AbortController();setLinkBusy(true);setLinkError('');
  let request:NavigationRequest|undefined;
  void navigation.run(async active=>{request=active;return resolvePresentation(opaque,snapshotRef.current!,api,active.signal);},(value,active)=>commitPresentation(value,active,fragment),{signal:controller.signal})
   .catch(()=>{if(controller.signal.aborted||request?.signal.aborted)return;setLinkError('Deep link unavailable. The exact target or its owner could not be admitted.');})
   .finally(()=>{if(!controller.signal.aborted&&!request?.signal.aborted)setLinkBusy(false);});
  return ()=>controller.abort();
 },[session?.authenticated,!!snapshot,ready,routeHash,navigation,commitPresentation]);
 const applyPresentation=useCallback(async(input:PresentationSelection,options:{signal:AbortSignal;expiresAt:number}):Promise<PresentationDelivery>=>{
  if(!sessionRef.current?.authenticated)return {status:'rejected',reason:'AUTH_REQUIRED'};
  setLinkBusy(true);setLinkError('');let request:NavigationRequest|undefined;
  try{
   await navigation.run(async active=>{
    request=active;const exactTarget=!!(input.recordKey||input.specificationKey||input.taskKey||input.contentRef);
    const current=await api.snapshot(active.signal,{view:'workspace',workspaceId:input.workspaceId,operation:input.workspaceView??'overview',detail:exactTarget});active.check();
    const value=await resolvePresentation(input,current,api,active.signal);
    const ordinarySession=await api.session(active.signal);active.check();
    if(!ordinarySession.authenticated||!sessionRef.current?.authenticated)throw new Error('AUTH_REQUIRED');
    return {value,current};
   },({value,current},active)=>{active.check();setSnapshot(old=>reconcileSnapshot(old,current));return commitPresentation(value,active,encodeSelection(input));},options);
   return {status:'applied'};
  }catch(error){
   const reason=error instanceof ApiError&&error.status===401?'AUTH_REQUIRED':error instanceof Error?({COMMAND_EXPIRED:'PRESENTATION_EXPIRED',COMMAND_CANCELLED:'PRESENTATION_CANCELLED',NAVIGATION_SUPERSEDED:'PRESENTATION_SUPERSEDED',VIEW_INCOMPATIBLE:'VIEW_UNAVAILABLE',AUTH_REQUIRED:'AUTH_REQUIRED',WORKSPACE_UNAVAILABLE:'WORKSPACE_UNAVAILABLE'} as Record<string,string>)[error.message]??'TARGET_UNAVAILABLE':'TARGET_UNAVAILABLE';
   return {status:'rejected',reason};
  }finally{if(!request?.signal.aborted)setLinkBusy(false);}
 },[navigation,commitPresentation]);
 useEffect(()=>{
  if(!session?.authenticated)return;let disposed=false;
  const pathname=typeof window!=='undefined'?window.location.pathname:'/';
  const channelId=parseChannelPath(pathname);
  void connectPresentationPage({
   summary:()=>({workspaceId:selectionRef.current.workspaceId,workspaceView:selectionRef.current.operation}),
   apply:applyPresentation,
   state:setInteractionState,
   cancel:()=>{navigation.cancel('PAGE_UNAVAILABLE');setLinkBusy(false);},
   ...(channelId?{channelId,routePath:pathname}:{}),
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
 },[session?.authenticated,applyPresentation,navigation,invalidationBus]);
 useEffect(()=>{page.current?.update();},[selection.view,selection.workspaceId,selection.operation]);
 const workspace=snapshot?.workspaces.find(w=>w.id===selection.workspaceId);const selectedView=selection.view==='workspace';
 const layoutMode=layoutModeFor(selection);const railCollapsed=railCollapsedForMode(layoutMode,railPref);
 if(!session||!session.authenticated)return <div className="login-page"><Backdrop/><div className="login-panel hud-panel"><Brand/><h1>{session?.setupRequired?'Create your local account':'Sign in'}</h1>{sessionError&&<p role="alert" className="warning">{sessionError}</p>}{error&&<p role="alert" className="warning">{error}</p>}{!session&&!sessionError?<div className="skeleton">Connecting to local service…</div>:session?.setupRequired?<p>Use the local account CLI to create your account, then reload. Account state belongs only to this GUI.</p>:session&&<form onSubmit={async e=>{e.preventDefault();setLoginBusy(true);setError('');try{const result=await api.login(username,password);setPassword('');setSession(result);}catch{setError('Sign-in failed. Check your local username and password.');}finally{setLoginBusy(false);}}}><label>Username<input autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} required/></label><label>Password<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label><button className="primary" disabled={loginBusy}>{loginBusy?'Signing in…':'Sign in'}</button></form>}<p className="muted">Local authenticated observation. Workspace and toolkit data are read-only.</p></div></div>;
 const bodyClasses=['app-body',selectedView?'workspace-layout':'dashboard-layout',layoutMode==='focused'?'is-focused':'is-operational',selectedView&&railCollapsed?'is-rail-collapsed':''].filter(Boolean).join(' ');
 return <LiveRefresh value={live}><WorkspaceInvalidationContext value={invalidationBus}><div className="application"><a className="skip-link" href="#main" onClick={e=>{e.preventDefault();main.current?.focus();}}>Skip to content</a><Backdrop/><header className="app-header"><Brand/>{selectedView&&<button type="button" className="icon-button header-rail-toggle" aria-expanded={!railCollapsed} aria-label={railCollapsed?'Expand navigation rail':'Collapse navigation rail'} title={(railCollapsed?'Expand':'Collapse')+' navigation rail ([)'} onClick={toggleRail}>{railCollapsed?<PanelLeftOpen size={16} aria-hidden="true"/>:<PanelLeftClose size={16} aria-hidden="true"/>}</button>}<nav aria-label="Primary navigation"><a href={selectionHash({...selection,view:'dashboard'})} onClick={e=>{if(!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey){e.preventDefault();navigate({view:'dashboard'});}}} aria-current={!selectedView?'page':undefined}><LayoutDashboard size={17} aria-hidden="true"/> Dashboard</a><a href={selectionHash({...selection,view:'workspace'})} onClick={e=>{if(!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey){e.preventDefault();navigate({view:'workspace'});}}} aria-current={selectedView?'page':undefined}><FolderOpen size={17} aria-hidden="true"/> Workspace</a></nav><div className="header-actions"><LiveIndicator capturedAt={snapshot?.capturedAt} failed={!!error} live={live} inFlight={inFlight} toggle={()=>{setLive(value=>!value);setLoading(false)}} refresh={()=>{setLoading(true);refreshLoop.current?.refresh()}}/><InteractionStatus state={interactionState} approve={async(ref,approved)=>{if(!page.current)throw Error();await page.current.approve(ref,approved);}} detach={async()=>{if(!page.current)throw Error();await page.current.detach();}}/><ThemeToggle/><div className="account-group" role="group" aria-label="Account"><span className="header-user">{session.username}</span><button className="icon-button" aria-label="Sign out" onClick={async()=>{navigation.cancel('AUTH_REQUIRED');await api.logout();setSession({authenticated:false,setupRequired:false});setSnapshot(null);setViewer(null);}}><LogOut size={16} aria-hidden="true"/></button></div></div></header>
  <div className={bodyClasses}>
   {selectedView&&<WorkspaceConsole workspaces={snapshot?.workspaces} workspace={workspace} selection={selection} collapsed={railCollapsed} onToggleCollapse={toggleRail} navigate={navigate}/>}
   <main ref={main} id="main" tabIndex={-1} className="main-content" aria-busy={!ready||loading||linkBusy}>{(linkBusy||linkError)&&<div style={{position:'fixed',right:16,bottom:16,maxWidth:'min(460px, calc(100vw - 32px))',padding:'10px 14px',background:'var(--surface)',border:'1px solid var(--border)',borderRadius:6,zIndex:'var(--layer-viewer)'}}>{linkBusy&&<p role="status">Resolving admitted destination…</p>}{linkError&&<p role="alert" className="warning">{linkError}</p>}</div>}{error&&<p role="status" className="refresh-warning">{error}</p>}{!snapshot||!canRender?<div className="content-loading skeleton"><h1>Reading selected observations…</h1></div>:selectedView?<Workspace workspace={workspace} selection={selection} navigate={navigate} onRead={read} refresh={snapshot.revision}/>:<Dashboard snapshot={snapshot} navigate={navigate} onRead={read}/>}</main>
   {layoutMode==='operational'&&<OperationalSidebar scope={selectedView?'workspace':'dashboard'} workspaces={snapshot?.workspaces??[]} workspace={workspace} refresh={snapshot?.revision??''} navigate={navigate}/>}
  </div>
  {viewer&&<div className="global-viewer-container"><ReadOnlyViewer target={{...viewer,workspaceId:viewer.workspaceId??(selection.workspaceId||undefined)}} onClose={closeViewer}/></div>}
 </div></WorkspaceInvalidationContext></LiveRefresh>;
}
