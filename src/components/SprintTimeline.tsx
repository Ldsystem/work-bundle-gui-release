import {useLiveRefresh,useWorkspaceInvalidation} from '../refresh.tsx';
import {useEffect,useRef,useState} from 'react';
import type {Observation,SprintEntry,SprintHistoryPage,SprintHistoryQuery,SprintPolicy,Workspace,PlanningLink} from '../../shared/contracts.ts';
import {api} from '../api.ts';
import {SprintHistoryReader,mergeSprintHistory} from '../state.ts';
import {formatTimestamp} from '../format.ts';
import {AdmittedMarkdown} from './ReadOnlyViewer.tsx';
import {planningRecordFragment} from '../presentation.ts';
import {History} from 'lucide-react';
import {Copyable} from './viz/Copy.tsx';
import {statusTone} from './dashboard/display.ts';
import {formatFieldLabel} from './StructuredYamlView.tsx';

function formatDiagnostic(d:{code?:string;message?:string}):string{
 const code=d.code?.trim()??'';
 const message=d.message?.trim()??'';
 if(!message)return code;
 if(!code||message===code)return message;
 return `${code}: ${message}`;
}

export function SprintHistoryContent({page,onOpen}:{page:SprintHistoryPage;onOpen?:(link:PlanningLink)=>void}){return <><div className="history-range"><span><b className="mono">{page.entries.length}</b> shown / <b className="mono">{page.total}</b> retained matches</span><span className="mono">Recorded range: {formatTimestamp(page.range.first_recorded_at)} to {formatTimestamp(page.range.last_recorded_at)}</span></div>{page.partial_history&&<p className="warning">Partial retained history. Entries were pruned or explicitly cleared.</p>}{page.limitations.map((text,i)=><p className="muted history-limitation" key={i}>{text}</p>)}<details className="history-retention"><summary>Retention observations</summary><dl>{Object.entries(page.retention).map(([key,value])=><div key={key}><dt>{formatFieldLabel(key)}</dt><dd className="mono">{value.toLocaleString()}</dd></div>)}</dl></details>{page.diagnostics.map((item,index)=><p className="warning" key={index}>{formatDiagnostic(item)}</p>)}{page.entries.length?<ol className="sprint-entries">{page.entries.map(entry=><TimelineEntry key={entry.id} entry={entry} observations={page.reference_observations??[]} onOpen={onOpen}/>)}</ol>:<p className="empty">No retained entries match this context. History may be absent or explicitly cleared; this does not establish that no activity was ever recorded.</p>}</>}
function TargetLabel({target}:{target:SprintEntry['target']}){switch(target.type){case 'workspace':return <>Workspace</>;case 'activity':return <>{target.label&&<>{target.label} (</>}<Copyable value={target.key} label="Copy activity key"/>{target.label&&')'}</>;case 'stage':return <><Copyable value={target.outline.id} label="Copy outline ID"/> / <Copyable value={target.stage_id} label="Copy stage ID"/></>;case 'artifact':return <>{target.reference.type} / <Copyable value={target.reference.id} label="Copy artifact ID"/></>}}
function TimelineEntry({entry,observations,onOpen}:{entry:SprintEntry;observations:unknown[];onOpen?:(link:PlanningLink)=>void}){return <li className={"sprint-entry tone-"+statusTone(entry.display_status??null)}><div className="entry-heading"><strong>{entry.kind}</strong><span className="entry-author">{entry.author?.role??'Author not supplied'}{entry.author?.label?' · '+entry.author.label:''}</span>{entry.display_status&&<span className={"badge annotation-status tone-"+statusTone(entry.display_status)}><i className="dot" aria-hidden="true"/>Authored status: {entry.display_status}</span>}</div><p className="entry-context"><TargetLabel target={entry.target}/>{entry.sprint_id&&<> · Sprint <Copyable value={entry.sprint_id} label="Copy sprint ID"/></>}</p><div className="entry-times"><span>Recorded <time dateTime={entry.recorded_at} title={entry.recorded_at}>{formatTimestamp(entry.recorded_at)}</time></span>{entry.observed_at&&<span>Author observed <time dateTime={entry.observed_at} title={entry.observed_at}>{formatTimestamp(entry.observed_at)}</time></span>}</div><AdmittedMarkdown content={{kind:'artifact',title:entry.kind,text:entry.text}}/>{observations.flatMap(value=>{if(!value||typeof value!=='object')return [];const row=value as {entry_id?:unknown;references?:unknown};if(row.entry_id!==entry.id||!Array.isArray(row.references))return [];return row.references.map((value,index)=>{if(!value||typeof value!=='object')return null;const ref=value as Record<string,unknown>;return <p className="entry-reference-observation muted" key={index}>Reference observation: {['type','id','status','code'].map(key=>typeof ref[key]==='string'?ref[key]:'').filter(Boolean).join(' · ')}</p>})})}{entry.links?.map((link,i)=><div className="entry-reference" key={i}><span className="mono">{link.reference.type}: <Copyable value={link.reference.id} label="Copy linked reference ID"/></span>{link.reason?<span className="warning">{link.reason}</span>:link.recordKey&&onOpen?<button onClick={()=>onOpen(link)}>Explore reference</button>:null}</div>)}</li>}
export function timelineQuery(scope:'context'|'workspace'|'activity',{recordKey,stageId,sprintId}:{recordKey?:string;stageId?:string;sprintId?:string},activity:string):SprintHistoryQuery {return {...(scope==='activity'?{activityKey:activity}:scope==='workspace'?{}:{...(recordKey?{recordKey}:{}),...(stageId?{stageId}:{})}),...(scope==='context'&&sprintId?{sprintId}:{}),limit:100};}
export default function SprintTimeline({workspace,recordKey,stageId,sprintId,contextLabel}:{workspace:Workspace;recordKey?:string;stageId?:string;sprintId?:string;contextLabel?:string}){
 const [scope,setScope]=useState<'context'|'workspace'|'activity'>('context');const [activity,setActivity]=useState('');const [activityDraft,setActivityDraft]=useState('');
 const [policy,setPolicy]=useState<Observation<SprintPolicy>|null>(null);const [page,setPage]=useState<SprintHistoryPage|null>(null);const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [policyError,setPolicyError]=useState('');
 const reader=useRef<SprintHistoryReader|null>(null);const live=useLiveRefresh();const liveRef=useRef(live);liveRef.current=live;
 const scopeReady=scope!=='activity'||!!activity;
 const scopeReadyRef=useRef(scopeReady);scopeReadyRef.current=scopeReady;
 useEffect(()=>{reader.current?.setActive(live&&!document.hidden&&scopeReady)},[live,scopeReady]);
 const query=timelineQuery(scope,{recordKey,stageId,sprintId},activity);
 const queryKey=JSON.stringify(query);
 useEffect(()=>{
  setPage(null);setError('');setPolicy(null);setPolicyError('');
  const observer=new SprintHistoryReader({
   policy:signal=>api.sprintPolicy(workspace.id,signal),
   history:(cursor,signal)=>api.sprintEntries(workspace.id,{...query,...(cursor?{cursor}:{})},signal),
   onPolicy:setPolicy,
   onPolicyError:setPolicyError,
   onPage:(next,append)=>setPage(old=>append?mergeSprintHistory(old,next,true):mergeSprintHistory(old,next)),
   onError:setError,
   onBusy:setBusy,
   schedule:()=>null,
   cancel:()=>{},
  });
  reader.current=observer;
  const visibility=()=>observer.setActive(liveRef.current&&!document.hidden&&scopeReadyRef.current);
  visibility();document.addEventListener('visibilitychange',visibility);
  return ()=>{document.removeEventListener('visibilitychange',visibility);observer.dispose();reader.current=null};
 },[workspace.id,queryKey]);
 useWorkspaceInvalidation(workspace.id,()=>{
  const observer=reader.current;
  if(!observer||!liveRef.current||document.hidden||!scopeReadyRef.current)return;
  observer.setActive(false);
  observer.setActive(true);
 },{enabled:scopeReady});
 const open=(link:PlanningLink)=>{if(link.recordKey)window.location.hash=planningRecordFragment(link)};
 return <section className="hud-panel sprint-history" aria-label="Contextual authored timeline"><header className="panel-head"><h2><History size={15} aria-hidden="true"/>Authored updates</h2></header><div className="history-controls"><label>Context<select value={scope} onChange={e=>setScope(e.target.value as typeof scope)}>{recordKey?<option value="context">{contextLabel??(stageId?'Selected stage':'Selected artifact')}</option>:<option value="context">{contextLabel??(sprintId?'Selected sprint group':'Workspace')}</option>}<option value="workspace">Workspace-wide history</option><option value="activity">Caller activity key</option></select></label>{scope==='activity'&&<form onSubmit={e=>{e.preventDefault();setActivity(activityDraft)}}><label>Exact activity key<input value={activityDraft} maxLength={256} onChange={e=>setActivityDraft(e.target.value)} required/></label><button>Use activity</button></form>}<button disabled={busy||scope==='activity'&&!activity} onClick={()=>void reader.current?.read()}>Read retained history</button>{busy&&<button onClick={()=>reader.current?.cancel()}>Cancel</button>}<span className="history-busy-slot" role="status">{busy?'Reading history…':''}</span></div><div className="status-slot history-status-slot" aria-live="polite">{policyError&&<p className="warning">{policyError}</p>}{policy?.state==='unavailable'&&<p className="warning">Optional history policy unavailable: {policy.reason}</p>}{policy?.state==='available'&&!policy.data.enabled&&<p className="warning">Automatic history reads are disabled by {policy.data.global.enabled?'workspace':'global'} policy.</p>}{policy?.data.diagnostics?.map((d,i)=><p key={i} className="warning">{formatDiagnostic(d)}</p>)}{error&&<p role="alert" className="warning">{error} <button disabled={busy} onClick={()=>void reader.current?.read()}>Retry fresh history</button></p>}</div><div className="history-content" aria-busy={busy}>{page?<SprintHistoryContent page={page} onOpen={open}/>:<p className="empty">{busy?'Reading retained observations…':'No history has been read for this context.'}</p>}</div><footer className="history-footer panel-foot"><span>Oldest first</span><button disabled={busy||!page?.next_cursor} onClick={()=>void reader.current?.read(page?.next_cursor??undefined)}>Load later entries</button></footer></section>
}
