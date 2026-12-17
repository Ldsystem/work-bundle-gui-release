import {useEffect,useRef,useState} from 'react';
import {AlertTriangle,ArrowRightLeft,Ban,Check,CloudOff,Copy,Link2,Link2Off,LogOut,MonitorPause,Radio,RouteOff,ShieldAlert,ShieldCheck,Unplug,X} from 'lucide-react';
import type {InteractionState} from '../../shared/interaction.ts';

export interface InteractionStatusProps {
 state:InteractionState;
 workspaceName?:string;
 scopedPresentation?:boolean;
 approve:(requestRef:string,approved:boolean)=>Promise<void>;
 detach:()=>Promise<void>;
 takeover?:()=>Promise<void>;
 leaveChannel?:()=>void;
 onRequireFullSignIn?:()=>void;
}

export interface ChannelNoticeDescriptor {
 reason:'CHANNEL_OCCUPIED'|'CHANNEL_TAKEN_OVER'|'CHANNEL_REVOKED'|'CHANNEL_UNAVAILABLE'|'CHANNEL_ROUTE_REQUIRED';
 tone:'warning'|'error';
 title:string;
 message:string;
 canTakeover:boolean;
 canLeave:boolean;
}

export type ConnectionStateId=
 |'controlled'
 |'available'
 |'awaiting-approval'
 |'CHANNEL_OCCUPIED'
 |'CHANNEL_TAKEN_OVER'
 |'CHANNEL_REVOKED'
 |'CHANNEL_ROUTE_REQUIRED'
 |'CHANNEL_UNAVAILABLE'
 |'disconnected'
 |'unavailable';

export type ConnectionTone='controlled'|'available'|'warning'|'error'|'disconnected'|'unavailable';

interface ConnectionVisual {
 icon:typeof Link2;
 tone:ConnectionTone;
}

const CONNECTION_VISUALS:Record<ConnectionStateId,ConnectionVisual>={
 controlled:{icon:Radio,tone:'controlled'},
 available:{icon:Link2,tone:'available'},
 'awaiting-approval':{icon:ShieldAlert,tone:'warning'},
 CHANNEL_OCCUPIED:{icon:MonitorPause,tone:'warning'},
 CHANNEL_TAKEN_OVER:{icon:ArrowRightLeft,tone:'warning'},
 CHANNEL_REVOKED:{icon:Ban,tone:'error'},
 CHANNEL_ROUTE_REQUIRED:{icon:RouteOff,tone:'error'},
 CHANNEL_UNAVAILABLE:{icon:CloudOff,tone:'error'},
 disconnected:{icon:Unplug,tone:'disconnected'},
 unavailable:{icon:Link2Off,tone:'unavailable'},
};

export function resolveConnectionState(state:InteractionState,notice:ChannelNoticeDescriptor|null=describeChannelNotice(state)):ConnectionStateId {
 if(state.status==='controlled')return 'controlled';
 if(state.status==='awaiting-approval'&&!!state.prompt)return 'awaiting-approval';
 if(notice)return notice.reason;
 if(state.status==='awaiting-approval')return 'awaiting-approval';
 if(state.status==='available')return 'available';
 if(state.status==='disconnected')return 'disconnected';
 return 'unavailable';
}

export function describeChannelNotice(state:InteractionState):ChannelNoticeDescriptor|null {
 if(state.status==='controlled')return null;
 if(state.reason==='CHANNEL_OCCUPIED'){
  return {
   reason:'CHANNEL_OCCUPIED',
   tone:'warning',
   title:'Active in another tab',
   message:'This presentation channel is currently controlled in another browser tab. Take over only if you want live agent presentations routed to this tab instead.',
   canTakeover:true,
   canLeave:true,
  };
 }
 if(state.reason==='CHANNEL_TAKEN_OVER'||state.movedToAnotherTab===true){
  return {
   reason:'CHANNEL_TAKEN_OVER',
   tone:'warning',
   title:'Moved to another tab',
   message:'Live agent control for this channel moved to another tab. You can take over in this tab or leave the channel.',
   canTakeover:true,
   canLeave:true,
  };
 }
 if(state.reason==='CHANNEL_REVOKED'){
  return {
   reason:'CHANNEL_REVOKED',
   tone:'error',
   title:'Channel revoked',
   message:'This presentation channel was permanently revoked and will not reconnect on reload.',
   canTakeover:false,
   canLeave:true,
  };
 }
 if(state.reason==='CHANNEL_ROUTE_REQUIRED'){
  return {
   reason:'CHANNEL_ROUTE_REQUIRED',
   tone:'error',
   title:'Channel route required',
   message:'This tab could not verify channel route custody. Open the exact /p/:channelId URL issued by your agent.',
   canTakeover:false,
   canLeave:true,
  };
 }
 if(state.reason==='CHANNEL_UNAVAILABLE'){
  return {
   reason:'CHANNEL_UNAVAILABLE',
   tone:'error',
   title:'Channel unavailable',
   message:'This presentation channel is unavailable or expired. Request a new presentation link from your agent.',
   canTakeover:false,
   canLeave:true,
  };
 }
 return null;
}

export function ChannelStatusBanner({
 state,
 busy=false,
 takeover,
 leaveChannel,
}:{
 state:InteractionState;
 busy?:boolean;
 takeover?:()=>Promise<void>;
 leaveChannel?:()=>void;
}){
 const notice=describeChannelNotice(state);
 if(!notice)return null;
 return <div className={'channel-status-banner is-'+notice.tone} role={notice.tone==='error'?'alert':'status'} data-channel-reason={notice.reason}>
  <div className="channel-status-banner-copy">
   <AlertTriangle size={16} aria-hidden="true"/>
   <div>
    <strong>{notice.title}</strong>
    <p>{notice.message}</p>
   </div>
  </div>
  <div className="channel-status-banner-actions">
   {notice.canTakeover&&takeover&&<button type="button" className="primary" disabled={busy} onClick={()=>void takeover()}><ArrowRightLeft size={14} aria-hidden="true"/> Take over in this tab</button>}
   {notice.canLeave&&leaveChannel&&<button type="button" disabled={busy} onClick={leaveChannel}><LogOut size={14} aria-hidden="true"/> Leave channel</button>}
  </div>
 </div>;
}

export function InteractionStatus({
 state,
 workspaceName,
 scopedPresentation=false,
 approve,
 detach,
 takeover,
 leaveChannel,
 onRequireFullSignIn,
}:InteractionStatusProps){
 const [open,setOpen]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[copied,setCopied]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const prompt=state.prompt,consent=state.status==='awaiting-approval'&&!!prompt;
 const isChannel=state.mode==='channel'||!!state.channelId;
 const notice=describeChannelNotice(state);
 const scopeLabel=workspaceName||state.workspaceId;
 useEffect(()=>{if(consent||open){if(!dialog.current?.open)dialog.current?.showModal();}else dialog.current?.close();},[consent,open]);
 useEffect(()=>{setError('');setCopied(false);},[state.reference,prompt?.requestRef,state.channelId,state.reason]);
 const act=async(operation:()=>Promise<void>)=>{setBusy(true);setError('');try{await operation();setOpen(false);}catch{setError('Connection changed. Copy a fresh page reference or retry.');}finally{setBusy(false);}};
 const dismiss=()=>{if(consent&&prompt)void act(()=>approve(prompt.requestRef,false));else setOpen(false);trigger.current?.focus();};
 const connectionState=resolveConnectionState(state,notice);
 const visual=CONNECTION_VISUALS[connectionState];
 const Icon=visual.icon;
 const label=connectionState==='controlled'
  ?(isChannel?(scopeLabel?`Agent Live · ${scopeLabel}`:'Agent Live'):(scopeLabel?`Connected · ${scopeLabel}`:'Connected'))
  :connectionState==='awaiting-approval'?'Approval needed'
  :notice?notice.title
  :connectionState==='available'?(scopedPresentation?'Scoped Presentation':'Connect agent')
  :connectionState==='disconnected'?'Agent disconnected'
  :'Agent unavailable';
 const titleHint=connectionState==='controlled'
  ?(isChannel?'Manage active presentation channel':'Manage connected agent')
  :connectionState==='awaiting-approval'?'Review agent connection request'
  :connectionState==='CHANNEL_OCCUPIED'||connectionState==='CHANNEL_TAKEN_OVER'?'Open options to take over or leave'
  :connectionState==='CHANNEL_REVOKED'?'Open details to leave this channel'
  :connectionState==='CHANNEL_ROUTE_REQUIRED'?'Open the issued /p/:channelId link'
  :connectionState==='CHANNEL_UNAVAILABLE'?'Channel expired or unavailable'
  :connectionState==='available'?(scopedPresentation?'View scoped agent connection details':'Pair an agent with this tab')
  :connectionState==='disconnected'?'Open agent connection details'
  :'Reload to refresh agent connection';
 const title=`${label} — ${titleHint}`;

 return <div className="interaction-status" data-wb-document-ref={state.documentRef} data-wb-page-reference={state.reference} data-wb-channel-id={state.channelId} data-wb-interaction-mode={state.mode} data-wb-interaction-reason={state.reason} data-wb-workspace-id={state.workspaceId}>
  <button ref={trigger} type="button" className={'header-badge interaction-trigger is-'+visual.tone} data-connection-state={connectionState} aria-label={label} title={title} aria-haspopup="dialog" onClick={()=>setOpen(true)}><span className="badge-icon"><Icon size={15} aria-hidden="true"/><i className="interaction-status-dot" aria-hidden="true"/></span><span className="badge-details"><span><span className="interaction-label">{label}</span></span></span></button>
  <dialog ref={dialog} className="interaction-dialog" aria-labelledby="interaction-title" onCancel={e=>{e.preventDefault();dismiss();}} onClose={()=>{setOpen(false);trigger.current?.focus();}}>
   <header className="interaction-dialog-head"><span className="interaction-mark"><ShieldCheck size={22} aria-hidden="true"/></span><h2 id="interaction-title">{consent?'Allow this agent to present?':notice?notice.title:state.status==='controlled'&&isChannel?'Agent Live channel':'Agent connection'}</h2><button type="button" className="icon-button" aria-label="Close agent connection" disabled={busy} onClick={dismiss}><X size={18}/></button></header>
   <div className="interaction-dialog-body">
    {!isChannel&&!scopedPresentation&&<ol className="interaction-flow" aria-label="Connection steps">{['Page reference','Your approval','Connected'].map((text,index)=><li key={text} className={(index===0&&!!state.reference||index===1&&consent||index===2&&state.status==='controlled')?'is-current':''}><span>{index+1}</span>{text}</li>)}</ol>}
    {scopedPresentation&&<p className="interaction-scoped-note">This tab is running in <strong>Scoped Presentation</strong> mode (read-only access to one workspace).{onRequireFullSignIn&&<> <button type="button" className="link-button" onClick={()=>{setOpen(false);onRequireFullSignIn();}}>Sign in for Full Console</button></>}</p>}
    {consent&&prompt?<>
     <p>This agent can navigate read-only views in this tab for the workspace below. It cannot edit workspace records.</p>
     <dl className="kv-list"><div><dt>Agent</dt><dd className="mono">{prompt.owner}</dd></div><div><dt>Workspace</dt><dd className="mono">{prompt.workspaceId}</dd></div><div><dt>Until</dt><dd>{new Date(prompt.expiresAt).toLocaleTimeString()}</dd></div></dl>
     <p className="interaction-note">Approve only a request you started. An agent must leave this decision to you.</p>
    </>:state.status==='controlled'?<>
     <p>{isChannel?'This dedicated presentation tab is connected to one agent. Disconnecting permanently revokes this channel URL.':'This tab is connected to one agent.'}</p>
     <dl className="kv-list">
      <div><dt>Agent</dt><dd className="mono">{state.owner}</dd></div>
      {state.channelId&&<div><dt>Channel</dt><dd className="mono">/p/{state.channelId}</dd></div>}
      {scopeLabel&&<div><dt>Workspace</dt><dd className="mono">{scopeLabel}{workspaceName&&state.workspaceId&&workspaceName!==state.workspaceId?` (${state.workspaceId})`:''}</dd></div>}
      <div><dt>Until</dt><dd>{state.expiresAt&&new Date(state.expiresAt).toLocaleTimeString()}</dd></div>
     </dl>
    </>:notice?<>
     <p className={notice.tone==='error'?'warning':'interaction-note'}>{notice.message}</p>
     {state.channelId&&<dl className="kv-list"><div><dt>Channel</dt><dd className="mono">/p/{state.channelId}</dd></div>{scopeLabel&&<div><dt>Workspace</dt><dd className="mono">{scopeLabel}</dd></div>}</dl>}
    </>:scopedPresentation?<>
     <p>Manual page-reference pairing requires Full Console sign-in.</p>
    </>:state.reference?<>
     <p>Copy this tab’s reference to your agent. Review its request here before connecting.</p>
     <button type="button" className="interaction-copy" onClick={async()=>{try{await navigator.clipboard.writeText(state.reference!);setCopied(true);}catch{setError('Copy failed. Select and copy the reference below.');}}}>{copied?<Check size={16}/>:<Copy size={16}/>} {copied?'Reference copied':'Copy page reference'}</button>
     <details><summary>Inspect public reference</summary><textarea aria-label="Public page reference" readOnly value={state.reference} onFocus={e=>e.currentTarget.select()}/></details>
    </>:<p>The agent connection is unavailable. Reload this tab to get a fresh page reference.</p>}
    {error&&<p className="warning" role="alert">{error}</p>}
   </div>
   <footer className="interaction-dialog-actions">
    {consent&&prompt?<>
     <button type="button" disabled={busy} onClick={()=>void act(()=>approve(prompt.requestRef,false))}>Decline</button>
     <button type="button" className="primary" disabled={busy} onClick={e=>{if(e.nativeEvent.isTrusted)void act(()=>approve(prompt.requestRef,true));}}>Allow presentation</button>
    </>:state.status==='controlled'?<>
     <button type="button" disabled={busy} onClick={()=>void act(detach)}><Unplug size={16}/> Disconnect agent</button>
    </>:notice?<>
     {notice.canLeave&&leaveChannel&&<button type="button" disabled={busy} onClick={()=>{setOpen(false);leaveChannel();}}><LogOut size={15}/> Leave channel</button>}
     {notice.canTakeover&&takeover&&<button type="button" className="primary" disabled={busy} onClick={()=>void act(takeover)}><ArrowRightLeft size={15}/> Take over in this tab</button>}
     {!notice.canLeave&&!notice.canTakeover&&<button type="button" onClick={dismiss}>Done</button>}
    </>:<button type="button" onClick={dismiss}>Done</button>}
   </footer>
  </dialog>
 </div>;
}
