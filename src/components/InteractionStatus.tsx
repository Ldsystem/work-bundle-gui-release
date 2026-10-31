import {useEffect,useRef,useState} from 'react';
import {Link2,Unplug,Copy,Check,ShieldCheck,X} from 'lucide-react';
import type {InteractionState} from '../../shared/interaction.ts';

export function InteractionStatus({state,approve,detach}:{state:InteractionState;approve:(requestRef:string,approved:boolean)=>Promise<void>;detach:()=>Promise<void>}){
 const [open,setOpen]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[copied,setCopied]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const prompt=state.prompt,consent=state.status==='awaiting-approval'&&!!prompt;
 useEffect(()=>{if(consent||open){if(!dialog.current?.open)dialog.current?.showModal();}else dialog.current?.close();},[consent,open]);
 useEffect(()=>{setError('');setCopied(false);},[state.reference,prompt?.requestRef]);
 const act=async(operation:()=>Promise<void>)=>{setBusy(true);setError('');try{await operation();setOpen(false);}catch{setError('Connection changed. Copy a fresh page reference and try again.');}finally{setBusy(false);}};
 const dismiss=()=>{if(consent&&prompt)void act(()=>approve(prompt.requestRef,false));else setOpen(false);trigger.current?.focus();};
 const label=state.status==='controlled'?'Connected':consent?'Approval needed':state.status==='available'?'Connect agent':'Agent offline';
 return <div className="interaction-status" data-wb-document-ref={state.documentRef} data-wb-page-reference={state.reference}>
  <button ref={trigger} className={'header-badge interaction-trigger '+(state.status==='controlled'?'is-controlled':'')} aria-label={label} aria-haspopup="dialog" onClick={()=>setOpen(true)}><span className="badge-icon"><Link2 size={15} aria-hidden="true"/></span><span className="badge-details"><span><span className="interaction-label">{label}<i aria-hidden="true"/></span></span></span></button>
  <dialog ref={dialog} className="interaction-dialog" aria-labelledby="interaction-title" onCancel={e=>{e.preventDefault();dismiss();}} onClose={()=>{setOpen(false);trigger.current?.focus();}}>
   <header className="interaction-dialog-head"><span className="interaction-mark"><ShieldCheck size={22} aria-hidden="true"/></span><h2 id="interaction-title">{consent?'Allow this agent to present?':'Agent connection'}</h2><button className="icon-button" aria-label="Close agent connection" disabled={busy} onClick={dismiss}><X size={18}/></button></header>
   <div className="interaction-dialog-body">
    <ol className="interaction-flow" aria-label="Connection steps">{['Page reference','Your approval','Connected'].map((text,index)=><li key={text} className={(index===0&&!!state.reference||index===1&&consent||index===2&&state.status==='controlled')?'is-current':''}><span>{index+1}</span>{text}</li>)}</ol>
    {consent&&prompt?<><p>This agent can navigate read-only views in this tab for the workspace below. It cannot edit workspace records.</p><dl className="kv-list"><div><dt>Agent</dt><dd className="mono">{prompt.owner}</dd></div><div><dt>Workspace</dt><dd className="mono">{prompt.workspaceId}</dd></div><div><dt>Until</dt><dd>{new Date(prompt.expiresAt).toLocaleTimeString()}</dd></div></dl><p className="interaction-note">Approve only a request you started. An agent must leave this decision to you.</p></>:state.status==='controlled'?<><p>This tab is connected to one agent.</p><dl className="kv-list"><div><dt>Agent</dt><dd className="mono">{state.owner}</dd></div><div><dt>Workspace</dt><dd className="mono">{state.workspaceId}</dd></div><div><dt>Until</dt><dd>{state.expiresAt&&new Date(state.expiresAt).toLocaleTimeString()}</dd></div></dl></>:state.reference?<><p>Copy this tab’s reference to your agent. Review its request here before connecting.</p><button className="interaction-copy" onClick={async()=>{try{await navigator.clipboard.writeText(state.reference!);setCopied(true);}catch{setError('Copy failed. Select and copy the reference below.');}}}>{copied?<Check size={16}/>:<Copy size={16}/>} {copied?'Reference copied':'Copy page reference'}</button><details><summary>Inspect public reference</summary><textarea aria-label="Public page reference" readOnly value={state.reference} onFocus={e=>e.currentTarget.select()}/></details></>:<p>The agent connection is unavailable. Reload this tab to get a fresh page reference.</p>}
    {error&&<p className="warning" role="alert">{error}</p>}
   </div>
   <footer className="interaction-dialog-actions">{consent&&prompt?<><button disabled={busy} onClick={()=>void act(()=>approve(prompt.requestRef,false))}>Decline</button><button className="primary" disabled={busy} onClick={e=>{if(e.nativeEvent.isTrusted)void act(()=>approve(prompt.requestRef,true));}}>Allow presentation</button></>:state.status==='controlled'?<button disabled={busy} onClick={()=>void act(detach)}><Unplug size={16}/> Disconnect agent</button>:<button onClick={dismiss}>Done</button>}</footer>
  </dialog>
 </div>;
}
