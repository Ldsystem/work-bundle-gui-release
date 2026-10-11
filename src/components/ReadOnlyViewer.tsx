import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { X, FileText, GitBranch } from 'lucide-react';
import type { Content, GitHistory, GitRevision, GitDiff } from '../../shared/contracts.ts';
import { api, ApiError } from '../api.ts';
import { RefreshLoop } from '../state.ts';
const CodeViewer=lazy(()=>import('./CodeViewer.tsx'));
export interface ViewerTarget { ref:string; label:string; type:string; scope:string }

export default function ReadOnlyViewer({target,onClose,scene=false}:{target:ViewerTarget;onClose:()=>void;scene?:boolean}){
 const [content,setContent]=useState<Content|null>(null);const [error,setError]=useState('');const [history,setHistory]=useState<GitHistory|null>(null);
 const [to,setTo]=useState('');const [from,setFrom]=useState('');const [mode,setMode]=useState<'current'|'revision'|'diff'>('current');
 const [revision,setRevision]=useState<GitRevision|null>(null);const [diff,setDiff]=useState<GitDiff|null>(null);const [gitBusy,setGitBusy]=useState(false);
 const shell=useRef<HTMLDivElement>(null);const close=useRef<HTMLButtonElement>(null);
 useEffect(()=>{const before=document.activeElement as HTMLElement|null;close.current?.focus({preventScroll:scene});return ()=>{if(before?.isConnected)before.focus();};},[]);
 useEffect(()=>{
  setContent(null);setError('');setHistory(null);setMode('current');setTo('');setFrom('');setRevision(null);setDiff(null);
  const loop=new RefreshLoop({
   load:async(signal:AbortSignal)=>{const value=await api.content(target.ref,signal);const retained=value.kind==='project-file'&&value.historyAvailable?await api.history(target.ref,signal).catch(e=>{if(signal.aborted)throw e;return {state:'unavailable' as const,reason:'History unavailable.',repositoryId:value.repositoryId??'',path:value.path??'',commits:[]};}):null;return {value,retained};},
   commit:({value,retained})=>{setContent(old=>old&&JSON.stringify(old)===JSON.stringify(value)?old:value);setError('');setHistory(retained);if(retained){setTo(old=>old||retained.commits[0]?.id||'');setFrom(old=>old||retained.commits[1]?.id||retained.commits[0]?.id||'');}},
   fail:e=>setError(e instanceof ApiError&&e.status===401?'Session expired. Sign in again.':'Content refresh unavailable. Retaining the last admitted content while retrying.'),
   schedule:work=>setTimeout(work,10000),cancel:timer=>clearTimeout(timer as ReturnType<typeof setTimeout>)
  });
  const visibility=()=>loop.setActive(!document.hidden);document.addEventListener('visibilitychange',visibility);visibility();
  return ()=>{document.removeEventListener('visibilitychange',visibility);loop.dispose();};
 },[target.ref]);
 useEffect(()=>{
  if(mode==='current'||!to||(mode==='diff'&&!from)){setGitBusy(false);return;}const controller=new AbortController();setGitBusy(true);
  const work=mode==='revision'?api.revision(target.ref,to,controller.signal).then(v=>{if(!controller.signal.aborted)setRevision(v);}):api.diff(target.ref,from,to,controller.signal).then(v=>{if(!controller.signal.aborted)setDiff(v);});
  void work.catch(()=>{if(!controller.signal.aborted)setError('Requested Git content unavailable.');}).finally(()=>{if(!controller.signal.aborted)setGitBusy(false);});return ()=>controller.abort();
 },[target.ref,to,from,mode]);
 const md=/\.(md|markdown)$/i.test(content?.path??target.label);
 const stop=(event:React.SyntheticEvent)=>event.stopPropagation();
 return <div ref={shell} className={'viewer-shell '+(scene?'scene-viewer':'timeline-viewer')} role="dialog" aria-modal="false" aria-label={target.label+' read-only viewer'} data-testid="shared-viewer" onPointerDown={stop} onPointerUp={stop} onClick={stop} onDoubleClick={stop} onWheel={stop} onKeyDownCapture={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onClose();}}} onKeyDown={e=>{
  e.stopPropagation();if(e.key==='Escape'){e.preventDefault();onClose();}if(e.key==='Tab'){
   const controls=Array.from(shell.current?.querySelectorAll<HTMLElement>('button:not(:disabled),select:not(:disabled),a[href],input,[tabindex="0"]')??[]).filter(v=>v.offsetParent!==null);const first=controls[0],last=controls.at(-1);
   if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
  }
 }}>
  <header className="viewer-header"><FileText size={18} aria-hidden="true"/><div className="grow"><h3>{content?.title??target.label}</h3><p>{target.type} · {target.scope}</p></div><button ref={close} className="icon-button" aria-label="Close viewer" onClick={onClose}><X size={18}/></button></header>
  <div className="viewer-body" aria-busy={!content&&!error}>
   {error&&<p role="alert" className="warning">{error}</p>}
   {!content&&!error&&<div className="skeleton viewer-loading">Loading admitted content…</div>}
   {content&&<>
    {content.path&&<p className="file-path">{content.repositoryId?content.repositoryId+' / ':''}{content.path}</p>}
    {content.kind==='project-file'&&<section className="git-controls" aria-label="File history">
     <h4><GitBranch size={15} aria-hidden="true"/> File history{content.repositoryId?' · '+content.repositoryId:''}</h4>
     {!content.historyAvailable?<p>History unavailable for this file.</p>:!history?<p>Reading file history…</p>:history.state==='unavailable'?<p>{history.reason??'History unavailable.'}</p>:<>
      <div className="viewer-tabs"><button aria-pressed={mode==='current'} onClick={()=>setMode('current')}>Current</button><button disabled={!to} aria-pressed={mode==='revision'} onClick={()=>setMode('revision')}>Revision</button><button disabled={!from||!to} aria-pressed={mode==='diff'} onClick={()=>setMode('diff')}>Diff</button></div>
      <label>Revision<select aria-label="Git revision" value={to} onChange={e=>setTo(e.target.value)}>{history.commits.map(c=><option key={c.id} value={c.id}>{c.id.slice(0,10)} · {c.subject} · {c.date}</option>)}</select></label>
      {mode==='diff'&&<label>Compare from<select aria-label="Diff from revision" value={from} onChange={e=>setFrom(e.target.value)}>{history.commits.map(c=><option key={c.id} value={c.id}>{c.id.slice(0,10)} · {c.subject}</option>)}</select></label>}
      {to&&<p className="commit-id">Selected commit: {to}</p>}
      {!history.commits.length&&<p>No recorded history for this admitted file.</p>}
     </>}
    </section>}
    {gitBusy?<div className="skeleton viewer-loading">Reading exact Git revision…</div>:mode==='revision'?revision?.state==='available'&&revision.text!==null?<><p className="commit-id">{revision.repositoryId} · {revision.commit}</p><Suspense fallback={<div className="viewer-loading">Loading code viewer…</div>}><CodeViewer path={content.path??content.title} text={revision.text}/></Suspense></>:<p>{revision?.reason??'Revision unavailable.'}</p>:mode==='diff'?diff?.state==='available'&&diff.original!==null&&diff.modified!==null?<><p className="commit-id">{diff.repositoryId} · {diff.from} → {diff.to}</p><Suspense fallback={<div className="viewer-loading">Loading diff viewer…</div>}><CodeViewer path={content.path??content.title} text={diff.modified} original={diff.original}/></Suspense></>:<p>{diff?.reason??'Diff unavailable.'}</p>:md?<article className="markdown-content" data-testid="markdown-viewer"><Markdown skipHtml remarkPlugins={[remarkGfm]} urlTransform={url=>/^https?:\/\//i.test(url)||url.startsWith('#')?url:''} components={{img:({alt})=><span className="muted">[Image: {alt??'unavailable'}]</span>,a:({href,children})=>href?<a href={href} target="_blank" rel="noreferrer noopener">{children}</a>:<span>{children}</span>}}>{content.text}</Markdown></article>:<Suspense fallback={<div className="viewer-loading">Loading code viewer…</div>}><CodeViewer text={content.text} path={content.path??content.title}/></Suspense>}
   </>}
  </div>
  <footer className="viewer-footer"><span>Read-only{scene?' · Anchored to selected note':''}</span><button onClick={onClose}>Close</button></footer>
 </div>;
}
