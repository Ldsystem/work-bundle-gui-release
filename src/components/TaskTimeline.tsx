import { ChevronDown, ChevronRight, FileText, BookOpen, Code2, GitBranch, ListTree } from 'lucide-react';
import type { TimelinePlan, TimelineTask } from '../../shared/contracts.ts';
import { exactTask, elapsedLabel, type Selection } from '../state.ts';
import {formatTimestamp} from '../format.ts';
import ReadOnlyViewer from './ReadOnlyViewer.tsx';
import {statusTone} from './dashboard/display.ts';
import {Badge} from './viz/Badge.tsx';
import {Clip} from './viz/Clip.tsx';
import {TIMELINE, layoutTimeline} from '../timelineLayout.ts';
const labels={artifacts:'Artifacts',knowledge:'Knowledge notes','project-files':'Project files'};
const icons={artifacts:FileText,knowledge:BookOpen,'project-files':Code2};
const {spine:SPINE,cardX:CARD_X,cardWidth:CARD_WIDTH,phaseHead:PHASE_HEAD,width:WIDTH}=TIMELINE;
export default function TaskTimeline({plans,selection,navigate}:{plans:TimelinePlan[];selection:Selection;navigate:(patch:Partial<Selection>)=>void}){
 if(!plans.length)return <div className="empty">No plan is linked to this specification.</div>;
 const selected=exactTask(plans,selection);
 const category=selected?.categories.find(c=>c.kind===selection.category);const item=category?.items.find(i=>i.contentRef===selection.itemRef&&i.contentRef);
 return <div className="timelines">{plans.map(plan=>{
  const {rows,phases,height:y}=layoutTimeline(plan);
  const headingId='timeline-'+plan.path.replace(/[^\w-]/g,'_');
  return <section key={plan.path} className="hud-panel timeline-plan" aria-labelledby={headingId}>
   <header className="panel-head"><h3 id={headingId}><GitBranch size={15} aria-hidden="true"/><Clip text={plan.title}/></h3><Badge tone={statusTone(plan.status)} dot>declared status: {plan.status??'not declared'}</Badge></header>
   <p className="timeline-meta"><Clip text={plan.id+' · '+plan.path+' · plan'} className="mono"/></p>
   <p className="muted timeline-basis">Plan order · Card width does not represent duration.</p>
   <div className="timeline-scroll"><svg className="task-timeline" viewBox={`0 0 ${WIDTH} ${y}`} width="100%" preserveAspectRatio="xMinYMin meet" role="group" aria-label={'SVG task timeline for '+plan.title}>
    {phases.map(phase=><g key={phase.path} className={'phase-lane tone-'+statusTone(phase.status)}><rect className="phase-band" x="8" y={phase.y} width="984" height={Math.max(PHASE_HEAD,phase.end-phase.y)} rx="10"/><line className="phase-spine" x1={SPINE} x2={SPINE} y1={phase.y+34} y2={phase.end}/><circle className="phase-node" cx={SPINE} cy={phase.y+22} r="7"/><text className="phase-title" x={CARD_X} y={phase.y+27}>{phase.label}</text><text x="975" y={phase.y+27} textAnchor="end" className="phase-status">phase · {phase.status??'status not declared'}</text></g>)}
    {rows.map(({task,y:rowY,height})=>{const open=selected?.path===task.path;const tone=statusTone(task.status);return <g key={task.path} className={'task-row tone-'+tone}><line className="task-tick" x1={SPINE} x2={CARD_X} y1={rowY+22} y2={rowY+22}/><circle className="task-dot" cx={SPINE} cy={rowY+22} r={open?6:4.5}/><foreignObject x={CARD_X} y={rowY} width={CARD_WIDTH} height={height}><button className={'task-card tone-'+tone+(open?' selected':'')} onClick={()=>navigate({taskId:open?'':task.id,taskPath:open?'':task.path,planPath:plan.path,phasePath:plan.phases.find(ph=>ph.tasks.some(t=>t.path===task.path))?.path??'',category:'',itemRef:''})} aria-expanded={open} data-testid={'task-'+task.id} data-task-path={task.path}><span className="task-name"><strong>{task.title}</strong>{open?<ChevronDown size={18} aria-hidden="true"/>:<ChevronRight size={18} aria-hidden="true"/>}</span><span className="record-id">{task.id} · {task.path}</span><span className="task-purpose">{task.purpose||'Purpose not declared.'}</span><span className="task-facts"><span className={'badge tone-'+tone}><i className="dot" aria-hidden="true"/>Declared status: {task.status??'not declared'}</span><span className="elapsed">Start estimate → acceptance: <b className={task.elapsedEstimate?.state==='available'&&task.elapsedEstimate.totalMs!==null?'mono':'is-unavailable'}>{elapsedLabel(task.elapsedEstimate)}</b></span></span><span className="timing-basis">Wall-clock estimate including waiting and review. Basis: {task.elapsedEstimate?.basis??'Endpoints unavailable.'}</span>{task.elapsedEstimate?.endpoints&&<span className="timestamp mono">Recorded endpoints: {formatTimestamp(task.elapsedEstimate.endpoints.startedAt)} → {formatTimestamp(task.elapsedEstimate.endpoints.acceptedAt)}</span>}{task.timing.timestamps.map((stamp,i)=><span className="timestamp" key={stamp.field+stamp.value+i}>Metadata date · {stamp.field} ({stamp.meaning}): {formatTimestamp(stamp.value)} · {stamp.precision} precision · source timezone: {stamp.timezone??'unavailable'}</span>)}</button></foreignObject></g>;})}
    {!rows.length&&<text className="timeline-empty" x={CARD_X} y="76">No tasks are declared in this plan.</text>}
   </svg></div>
  </section>;
 })}
 {(selection.taskPath||selection.taskId)&&!selected&&<p className="warning">Exact task unavailable in this specification.</p>}
 {selected&&<section className="hud-panel task-tree" aria-label={'Expanded task '+selected.id} data-testid="task-tree"><header className="panel-head"><h3><ListTree size={15} aria-hidden="true"/><Clip text={selected.title}/></h3><span className="mono muted">{selected.id}</span></header>
  {(['artifacts','knowledge','project-files'] as const).map(kind=>{const group=selected.categories.find(c=>c.kind===kind);const open=selection.category===kind;const Icon=icons[kind];return <div key={kind} className="tree-category"><button className="category-toggle" aria-expanded={open} onClick={()=>navigate({category:open?'':kind,itemRef:''})}><Icon size={17} aria-hidden="true"/><span>{labels[kind]}</span><span className="count mono">{group?.items.length??0}</span>{open?<ChevronDown size={17} aria-hidden="true"/>:<ChevronRight size={17} aria-hidden="true"/>}</button>{open&&<div className="category-items" data-testid={'category-'+kind}>{!group?.items.length?<p className="empty">No exact {labels[kind].toLowerCase()} association is declared.</p>:group.items.map((entry,i)=><button key={entry.id+entry.path+i} className={'item-row '+(selection.itemRef===entry.contentRef?'selected':'')} disabled={!entry.contentRef||entry.availability!=='available'} onClick={()=>navigate({itemRef:entry.contentRef??''})}><span className="grow"><strong>{entry.label}</strong>{entry.id!==entry.label&&entry.id!==entry.path&&<span className="record-id">{entry.id}</span>}<span className="item-meta">{entry.type} · {entry.sourceScope}{entry.availability!=='available'&&' · '+entry.availability}</span>{entry.path!==entry.label&&<span className="file-path">{entry.path}</span>}{entry.reason&&<span className="warning">{entry.reason}</span>}</span><ChevronRight size={18} aria-hidden="true"/></button>)}</div>}</div>;})}
  {selection.itemRef&&!item&&<p className="warning">Selected item is no longer in this task category.</p>}
  {item?.contentRef&&<ReadOnlyViewer target={{ref:item.contentRef,label:item.label,type:item.type,scope:item.sourceScope,workspaceId:selection.workspaceId}} onClose={()=>navigate({itemRef:''})}/>}
 </section>}
 </div>;
}
