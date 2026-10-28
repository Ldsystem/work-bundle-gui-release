import {useLiveRefresh} from '../refresh.tsx';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { X, FileText, GitBranch, Link2, Lock } from 'lucide-react';
import type { Content, ContentLink, GitHistory, GitRevision, GitDiff } from '../../shared/contracts.ts';
import { api, ApiError } from '../api.ts';
import { RefreshLoop } from '../state.ts';
import {formatTimestamp} from '../format.ts';
import {parseMarkdownDocument} from '../markdown.ts';
import DocumentMetadata from './DocumentMetadata.tsx';
import { Clip } from './viz/Clip.tsx';
import {Copyable,CopyButton} from './viz/Copy.tsx';
import {useViewerDrag} from './viewerDrag.ts';
const CodeViewer=lazy(()=>import('./CodeViewer.tsx'));
export interface ViewerTarget { ref:string; label:string; type:string; scope:string;workspaceId?:string }

export function AdmittedMarkdown({content}:{content:Content}){const document=content.description!==undefined?{body:content.description,metadata:content.metadata??null,raw:content.text}:parseMarkdownDocument(content.text);return <><DocumentMetadata key={(content.path??'')+'\u0000'+content.title} {...document}/><article className="markdown-content" data-testid="markdown-viewer"><Markdown skipHtml remarkPlugins={[remarkGfm]} urlTransform={url=>/^https?:\/\//i.test(url)?url:''} components={{img:({alt})=><span className="muted">[Image: {alt??'unavailable'}]</span>,a:({href,children})=>href&&/^https?:\/\//i.test(href)?<a href={href} target="_blank" rel="noreferrer noopener">{children}</a>:<span>{children}</span>}}>{document.body}</Markdown></article></>;}
export function AdmittedLinks({links,busy,onFollow}:{links:ContentLink[];busy:boolean;onFollow:(link:ContentLink)=>void}){return <section className="admitted-links" aria-label="Admitted content links"><h4><Link2 size={14} aria-hidden="true"/>Links <span className="mono muted">{links.length}</span></h4>{links.map((link,i)=><div className="link-row" key={link.workspaceId+(link.contentRef??link.recordKey??link.label)+i}><div className="grow"><Clip text={link.label} className="link-label"/>{link.reason&&<p className="warning">{link.reason}</p>}</div>{!link.reason&&(link.contentRef||link.recordKey)&&<button disabled={busy} onClick={()=>onFollow(link)}>Open</button>}</div>)}</section>;}

export default function ReadOnlyViewer({target,onClose,scene=false}:{target:ViewerTarget;onClose:()=>void;scene?:boolean}){
 const live=useLiveRefresh();const liveRef=useRef(live);liveRef.current=live;const contentLoop=useRef<RefreshLoop<{value:Content;retained:GitHistory|null}>|null>(null);useEffect(()=>contentLoop.current?.setAutomatic(live),[live]);
 const [activeTarget,setActiveTarget]=useState(target);const [back,setBack]=useState<{target:ViewerTarget;mode:'current'|'revision'|'diff';to:string;from:string}[]>([]);const [linkBusy,setLinkBusy]=useState(false);const [linkError,setLinkError]=useState('');const linkRequest=useRef<AbortController|null>(null);const restore=useRef<{mode:'current'|'revision'|'diff';to:string;from:string}|null>(null);
 useEffect(()=>{linkRequest.current?.abort();setActiveTarget(target);setBack([]);setLinkError('');return ()=>linkRequest.current?.abort();},[target.ref,target.workspaceId]);
 const [content,setContent]=useState<Content|null>(null);const [error,setError]=useState('');const [history,setHistory]=useState<GitHistory|null>(null);
 const [to,setTo]=useState('');const [from,setFrom]=useState('');const [mode,setMode]=useState<'current'|'revision'|'diff'>('current');
 const [revision,setRevision]=useState<GitRevision|null>(null);const [diff,setDiff]=useState<GitDiff|null>(null);const [gitBusy,setGitBusy]=useState(false);
 const shell=useRef<HTMLDivElement>(null);const close=useRef<HTMLButtonElement>(null);const drag=useViewerDrag(shell,!scene);
 useEffect(()=>{const before=document.activeElement as HTMLElement|null;close.current?.focus({preventScroll:scene});return ()=>{if(before?.isConnected)before.focus();};},[]);
 useEffect(()=>{
  setContent(null);setError('');setHistory(null);setMode(restore.current?.mode??'current');setTo(restore.current?.to??'');setFrom(restore.current?.from??'');restore.current=null;setRevision(null);setDiff(null);
  const loop=new RefreshLoop({automatic:liveRef.current,
   load:async(signal:AbortSignal)=>{const value=await api.content(activeTarget.ref,signal,activeTarget.workspaceId);const retained=value.kind==='project-file'&&value.historyAvailable?await api.history(activeTarget.ref,signal,activeTarget.workspaceId).catch(e=>{if(signal.aborted)throw e;return {state:'unavailable' as const,reason:'History unavailable.',repositoryId:value.repositoryId??'',path:value.path??'',commits:[]};}):null;return {value,retained};},
   commit:({value,retained})=>{setContent(old=>old&&JSON.stringify(old)===JSON.stringify(value)?old:value);setError('');setHistory(retained);if(retained){setTo(old=>old||retained.commits[0]?.id||'');setFrom(old=>old||retained.commits[1]?.id||retained.commits[0]?.id||'');}},
   fail:e=>setError(e instanceof ApiError&&e.status===401?'Session expired. Sign in again.':'Content refresh unavailable. Retaining the last admitted content. Reopen to retry.'),
   schedule:work=>setTimeout(work,10000),cancel:timer=>clearTimeout(timer as ReturnType<typeof setTimeout>)
  });
  contentLoop.current=loop;const visibility=()=>loop.setActive(!document.hidden);document.addEventListener('visibilitychange',visibility);visibility();if(!liveRef.current)loop.refresh();
  return ()=>{document.removeEventListener('visibilitychange',visibility);loop.dispose();if(contentLoop.current===loop)contentLoop.current=null;};
 },[activeTarget.ref,activeTarget.workspaceId]);
 useEffect(()=>{
  if(mode==='current'||!to||(mode==='diff'&&!from)){setGitBusy(false);return;}const controller=new AbortController();setGitBusy(true);
  const work=mode==='revision'?api.revision(activeTarget.ref,to,controller.signal,activeTarget.workspaceId).then(v=>{if(!controller.signal.aborted)setRevision(v);}):api.diff(activeTarget.ref,from,to,controller.signal,activeTarget.workspaceId).then(v=>{if(!controller.signal.aborted)setDiff(v);});
  void work.catch(()=>{if(!controller.signal.aborted)setError('Requested Git content unavailable.');}).finally(()=>{if(!controller.signal.aborted)setGitBusy(false);});return ()=>controller.abort();
 },[activeTarget.ref,to,from,mode]);
 const follow=async(link:ContentLink)=>{
  if(link.reason||!link.contentRef&&!link.recordKey)return;linkRequest.current?.abort();const controller=new AbortController();linkRequest.current=controller;setLinkBusy(true);setLinkError('');
  try{const record=!link.contentRef&&link.recordKey?await api.record(link.workspaceId,link.recordKey,controller.signal):undefined;const ref=link.contentRef??record?.data.record.contentRef;if(!ref)throw new Error('Content unavailable');if(controller.signal.aborted)return;setBack(old=>[...old,{target:activeTarget,mode,to,from}]);setActiveTarget({ref,label:record?.data.record.title??link.label,type:record?.data.record.collection??'content',scope:record?.data.record.sourceScope??activeTarget.scope,workspaceId:link.workspaceId});}
  catch{if(!controller.signal.aborted)setLinkError('Admitted link unavailable.');}finally{if(!controller.signal.aborted)setLinkBusy(false);}
 };
 const goBack=()=>{linkRequest.current?.abort();setLinkBusy(false);setLinkError('');const prior=back.at(-1);if(!prior)return;restore.current=prior;setActiveTarget(prior.target);setBack(old=>old.slice(0,-1));};
 const md=content?.description!==undefined||/\.(md|markdown)$/i.test(content?.path??activeTarget.label);
 const stop=(event:React.SyntheticEvent)=>event.stopPropagation();
 return <div ref={shell} className={'viewer-shell '+(scene?'scene-viewer':'timeline-viewer')+(drag.dragging?' is-dragging':'')} style={drag.style} role="dialog" aria-modal="false" aria-label={activeTarget.label+' read-only viewer'} data-testid="shared-viewer" onPointerDown={stop} onPointerUp={stop} onClick={stop} onDoubleClick={stop} onWheel={stop} onKeyDownCapture={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onClose();}}} onKeyDown={e=>{
  e.stopPropagation();if(e.key==='Escape'){e.preventDefault();onClose();}if(e.key==='Tab'){
   const controls=Array.from(shell.current?.querySelectorAll<HTMLElement>('button:not(:disabled),select:not(:disabled),a[href],input,[tabindex="0"]')??[]).filter(v=>v.offsetParent!==null);const first=controls[0],last=controls.at(-1);
   if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
  }
 }}>
  <header className={'viewer-header'+(scene?'':' is-draggable')} {...drag.handle}><span className="viewer-icon" aria-hidden="true"><FileText size={16}/></span><div className="grow"><h3>{content?.title??activeTarget.label}</h3><p className="viewer-kind"><span className="chip mono">{activeTarget.type}</span><span className="chip">{activeTarget.scope}</span></p></div><button ref={close} className="icon-button" aria-label="Close viewer" onClick={onClose}><X size={18} aria-hidden="true"/></button></header>
  <div className={'viewer-body'+(content&&(mode!=='current'||!md)?' code-layout':'')} aria-busy={!content&&!error||linkBusy}>
   {back.length>0&&<button className="back-link" onClick={goBack}>Back to {back.at(-1)!.target.label}</button>}{linkBusy&&<p role="status">Resolving admitted link…</p>}{linkError&&<p role="alert" className="warning">{linkError}</p>}
   {error&&<p role="alert" className="warning">{error}</p>}
   {!content&&!error&&<div className="skeleton viewer-loading">Loading admitted content…</div>}
   {content&&<>
    {content.path&&<p className="file-path">{content.repositoryId&&<><Copyable value={content.repositoryId} label="Copy repository ID"/> / </>}<Copyable value={content.path} label="Copy content path"/></p>}
    {content.kind==='project-file'&&<section className="git-controls" aria-label="File history">
     <h4><GitBranch size={15} aria-hidden="true"/> History</h4>
     {!content.historyAvailable?<p>History unavailable for this file.</p>:!history?<p>Reading file history…</p>:history.state==='unavailable'?<p>{history.reason??'History unavailable.'}</p>:<>
      <div className="viewer-tabs"><button aria-pressed={mode==='current'} onClick={()=>setMode('current')}>Current</button><button disabled={!to} aria-pressed={mode==='revision'} onClick={()=>setMode('revision')}>Revision</button><button disabled={!from||!to} aria-pressed={mode==='diff'} onClick={()=>setMode('diff')}>Diff</button></div>
      <label>Revision<select aria-label="Git revision" value={to} onChange={e=>setTo(e.target.value)}>{history.commits.map(c=><option key={c.id} value={c.id}>{c.id.slice(0,10)} · {c.subject} · {formatTimestamp(c.date)}</option>)}</select></label>
      {mode==='diff'&&<label>Compare from<select aria-label="Diff from revision" value={from} onChange={e=>setFrom(e.target.value)}>{history.commits.map(c=><option key={c.id} value={c.id}>{c.id.slice(0,10)} · {c.subject}</option>)}</select>{from&&<CopyButton value={from} label="Copy diff source commit ID"/>}</label>}
      {to&&<p className="commit-ref">Selected commit: <Copyable value={to} className="mono" label="Copy selected commit ID"/></p>}
      {!history.commits.length&&<p>No recorded history for this admitted file.</p>}
     </>}
    </section>}
    {gitBusy?<div className="skeleton viewer-loading">Reading exact Git revision…</div>:mode==='revision'?revision?.state==='available'&&revision.text!==null?<><p className="commit-ref"><Copyable value={revision.repositoryId} className="mono" label="Copy repository ID"/> · {revision.commit&&<Copyable value={revision.commit} className="mono" label="Copy revision commit ID"/>}</p><Suspense fallback={<div className="viewer-loading">Loading code viewer…</div>}><CodeViewer path={content.path??content.title} text={revision.text}/></Suspense></>:<p>{revision?.reason??'Revision unavailable.'}</p>:mode==='diff'?diff?.state==='available'&&diff.original!==null&&diff.modified!==null?<><p className="commit-ref"><Copyable value={diff.repositoryId} className="mono" label="Copy repository ID"/> · {diff.from&&<Copyable value={diff.from} className="mono" label="Copy diff source commit ID"/>} → {diff.to&&<Copyable value={diff.to} className="mono" label="Copy diff target commit ID"/>}</p><Suspense fallback={<div className="viewer-loading">Loading diff viewer…</div>}><CodeViewer path={content.path??content.title} text={diff.modified} original={diff.original}/></Suspense></>:<p>{diff?.reason??'Diff unavailable.'}</p>:md?<AdmittedMarkdown content={content}/>:<Suspense fallback={<div className="viewer-loading">Loading code viewer…</div>}><CodeViewer text={content.text} path={content.path??content.title}/></Suspense>}
    {!!content.links?.length&&<AdmittedLinks links={content.links} busy={linkBusy} onFollow={link=>void follow(link)}/>}
   </>}
  </div>
  <footer className="viewer-footer"><span className="viewer-mode"><Lock size={12} aria-hidden="true"/>Read-only{scene?' · Anchored to selected note':''}</span><button onClick={onClose}>Close</button></footer>
 </div>;
}
