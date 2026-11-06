import { ChevronDown, ChevronRight, FileText, BookOpen, Code2, GitBranch } from 'lucide-react';
import {ArtifactRepositories} from './ArtifactRepositories.tsx';
import type {MouseEvent} from 'react';
import type { TimelinePlan, TimelineTask } from '../../shared/contracts.ts';
import { exactTask, elapsedLabel, type Selection } from '../state.ts';
import {formatTimestamp} from '../format.ts';
import ReadOnlyViewer from './ReadOnlyViewer.tsx';
import {statusTone} from './dashboard/display.ts';
import {Badge} from './viz/Badge.tsx';
import {Clip} from './viz/Clip.tsx';
import {Copyable,CopyButton} from './viz/Copy.tsx';
import {TIMELINE, layoutTimeline} from '../timelineLayout.ts';
const labels={artifacts:'Artifacts',knowledge:'Knowledge notes','project-files':'Project files'};
const icons={artifacts:FileText,knowledge:BookOpen,'project-files':Code2};
const {spine:SPINE,cardX:CARD_X,cardWidth:CARD_WIDTH,width:WIDTH}=TIMELINE;
const pathId=(value:string)=>Array.from(value,c=>c.codePointAt(0)!.toString(16)).join('-');
export default function TaskTimeline({plans,selection,navigate,repositoryMembers=[]}:{repositoryMembers?:string[];plans:TimelinePlan[];selection:Selection;navigate:(patch:Partial<Selection>)=>void}){
 if(!plans.length)return <div className="empty">No plan is linked to this specification.</div>;
 const selected=exactTask(plans,selection);
 const category=selected?.categories.find(c=>c.kind===selection.category);const item=category?.items.find(i=>i.contentRef===selection.itemRef&&i.contentRef);
 const close=()=>navigate({taskId:'',taskPath:'',taskKey:'',category:'',itemRef:''});
 const drawer=selected&&<section className="hud-panel task-tree" id={'task-details-'+pathId(selected.path)} aria-label={'Expanded task '+selected.id} data-testid="task-tree">
  {(['artifacts','knowledge','project-files'] as const).map(kind=>{const group=selected.categories.find(c=>c.kind===kind);const open=selection.category===kind;const Icon=icons[kind];return <div key={kind} className="tree-category"><button className="category-toggle" aria-expanded={open} aria-controls={'task-category-'+pathId(selected.path)+'-'+kind} onClick={()=>navigate({category:open?'':kind,itemRef:''})}><Icon size={17} aria-hidden="true"/><span>{labels[kind]}</span><span className="count mono">{group?.items.length??0}</span>{open?<ChevronDown size={17} aria-hidden="true"/>:<ChevronRight size={17} aria-hidden="true"/>}</button>{open&&<div className="category-items" id={'task-category-'+pathId(selected.path)+'-'+kind} data-testid={'category-'+kind}>{!group?.items.length?<p className="empty">No exact {labels[kind].toLowerCase()} association is declared.</p>:group.items.map((entry,i)=><div key={entry.id+entry.path+i} className={'item-row '+(selection.itemRef===entry.contentRef?'selected':'')}>
   <div className="grow"><span className="task-item-heading"><button className="task-item-open" disabled={!entry.contentRef||entry.availability!=='available'} onClick={()=>navigate({itemRef:entry.contentRef??''})}><Clip text={entry.label} focusable={false}/></button>{(entry.label===entry.path||entry.label===entry.id)&&<CopyButton value={entry.label===entry.path?entry.path:entry.id} label={entry.label===entry.path?'Copy path '+entry.path:'Copy item ID '+entry.id}/>}<button className="task-item-open task-item-chevron" aria-label={'Open '+entry.label} tabIndex={-1} disabled={!entry.contentRef||entry.availability!=='available'} onClick={()=>navigate({itemRef:entry.contentRef??''})}><ChevronRight size={18} aria-hidden="true"/></button></span>
   {entry.id!==entry.label&&entry.id!==entry.path&&<Copyable value={entry.id} className="record-id"/>}
   <Clip className="item-meta" text={entry.type+' · '+entry.sourceScope+(entry.availability!=='available'?' · '+entry.availability:'')}/>{entry.path!==entry.label&&<Copyable value={entry.path} className="file-path"/>}{entry.reason&&<span className="warning">{entry.reason}</span>}</div>
  </div>)}</div>}</div>;})}
  {selection.itemRef&&!item&&<p className="warning">Selected item is no longer in this task category.</p>}
  {item?.contentRef&&<ReadOnlyViewer target={{ref:item.contentRef,label:item.label,type:item.type,scope:item.sourceScope,workspaceId:selection.workspaceId}} onClose={()=>navigate({itemRef:''})}/>}
 </section>;
 return <div className="timelines">{plans.map(plan=>{
  const {rows,phases,height:total}=layoutTimeline(plan);
  const selectedRow=rows.find(row=>row.task.path===selected?.path);
  const phase=plan.phases.find(ph=>ph.tasks.some(task=>task.path===selected?.path));
  // The selected card is normal HTML with an auto-height drawer inside it. SVG segments
  // resume around its original row, so canonical ordering and phase coordinates stay intact.
  const card=(task:TimelineTask)=>{
   const open=selected?.path===task.path,tone=statusTone(task.status);
   const toggle=()=>open?close():navigate({taskId:task.id,taskPath:task.path,taskKey:'',planPath:plan.path,phasePath:plan.phases.find(ph=>ph.tasks.some(t=>t.path===task.path))?.path??'',category:'',itemRef:''});
   const clickSummary=(event:MouseEvent<HTMLDivElement>)=>{
    const target=event.target as HTMLElement;
    if(event.defaultPrevented||typeof target.closest!=='function'||target.closest('button,a,input,textarea,select,summary,[role="button"],.copyable,.copy-control,.task-tree'))return;
    if(target.ownerDocument.getSelection()?.toString())return;
    toggle();
   };
   return <div className={'task-card tone-'+tone+(open?' selected':'')} onClick={clickSummary}><button type="button" className="task-summary" onClick={toggle} aria-expanded={open} aria-controls={'task-details-'+pathId(task.path)} data-testid={'task-'+task.id} data-task-path={task.path}><span className="task-name"><strong>{task.title}</strong>{open?<ChevronDown size={18} aria-hidden="true"/>:<ChevronRight size={18} aria-hidden="true"/>}</span></button><span className="record-id"><Copyable value={task.id}/> · <Copyable value={task.path}/></span><ArtifactRepositories ids={task.repositoryIds} members={repositoryMembers}/><span className="task-purpose">{task.purpose||'Purpose not declared.'}</span><span className="task-facts"><span className={'badge tone-'+tone}><i className="dot" aria-hidden="true"/>Declared status: {task.status??'not declared'}</span><span className="elapsed">Start estimate → acceptance: <b className={task.elapsedEstimate?.state==='available'&&task.elapsedEstimate.totalMs!==null?'mono':'is-unavailable'}>{elapsedLabel(task.elapsedEstimate)}</b></span></span><span className="timing-basis">Wall-clock estimate including waiting and review. Basis: {task.elapsedEstimate?.basis??'Endpoints unavailable.'}</span>{task.elapsedEstimate?.endpoints&&<span className="timestamp mono">Recorded endpoints: {formatTimestamp(task.elapsedEstimate.endpoints.startedAt)} → {formatTimestamp(task.elapsedEstimate.endpoints.acceptedAt)}</span>}{task.timing.timestamps.map((stamp,i)=><span className="timestamp" key={stamp.field+stamp.value+i}>Metadata date · {stamp.field} ({stamp.meaning}): {formatTimestamp(stamp.value)} · {stamp.precision} precision · source timezone: {stamp.timezone??'unavailable'}</span>)}{open&&drawer}</div>;
  };
  const headingId='timeline-'+pathId(plan.path);
  const segment=(start:number,end:number)=><svg className="task-timeline" viewBox={`0 ${start} ${WIDTH} ${end-start}`} width="100%" preserveAspectRatio="xMinYMin meet" role="group" aria-label={'SVG task timeline for '+plan.title+(start?' continued':'')}>
   {phases.filter(phase=>phase.y<end&&phase.end>start).map(phase=><g key={phase.path} className={'phase-lane tone-'+statusTone(phase.status)}><rect className="phase-band" x="8" y={Math.max(phase.y,start)} width="984" height={Math.min(phase.end,end)-Math.max(phase.y,start)} rx="10"/><line className="phase-spine" x1={SPINE} x2={SPINE} y1={Math.max(phase.y+34,start)} y2={Math.min(phase.end,end)}/>{phase.y>=start&&<><circle className="phase-node" cx={SPINE} cy={phase.y+22} r="7"/><text className="phase-title" x={CARD_X} y={phase.y+27}>{phase.label}</text><text x="975" y={phase.y+27} textAnchor="end" className="phase-status">phase · {phase.status??'status not declared'}</text></>}</g>)}
   {rows.filter(row=>row.y>=start&&row.y<end&&row.task.path!==selected?.path).map(({task,y:rowY,height})=>{const tone=statusTone(task.status);return <g key={task.path} className={'task-row tone-'+tone}><line className="task-tick" x1={SPINE} x2={CARD_X} y1={rowY+22} y2={rowY+22}/><circle className="task-dot" cx={SPINE} cy={rowY+22} r="4.5"/><foreignObject x={CARD_X} y={rowY} width={CARD_WIDTH} height={height}>{card(task)}</foreignObject></g>;})}
   {!rows.length&&<text className="timeline-empty" x={CARD_X} y="76">No tasks are declared in this plan.</text>}
  </svg>;
  return <section key={plan.path} className="hud-panel timeline-plan" aria-labelledby={headingId}>
   <header className="panel-head"><h3 id={headingId}><GitBranch size={15} aria-hidden="true"/><Clip text={plan.title}/></h3><Badge tone={statusTone(plan.status)} dot>declared status: {plan.status??'not declared'}</Badge></header>
   <p className="timeline-meta mono"><Copyable value={plan.id}/> · <Copyable value={plan.path}/> · plan</p>
   <p className="muted timeline-basis">Plan order · Card width does not represent duration.</p>
   <div className="timeline-scroll">{selectedRow?<>{segment(0,selectedRow.y)}<div className={'timeline-selected-row tone-'+statusTone(phase?.status??null)}><svg className="timeline-selected-geometry" width="100%" height="100%" aria-hidden="true" focusable="false"><rect className="phase-band" x="0.8%" y="0" width="98.4%" height="100%" rx="10"/><line className="phase-spine" x1="3.4%" x2="3.4%" y1="0" y2="100%"/><g className={'task-row tone-'+statusTone(selectedRow.task.status)}><line className="task-tick" x1="3.4%" x2="5.6%" y1="22" y2="22"/><circle className="task-dot" cx="3.4%" cy="22" r="6"/></g></svg>{card(selectedRow.task)}</div>{selectedRow.y+selectedRow.height<total&&segment(selectedRow.y+selectedRow.height,total)}</>:segment(0,total)}</div>
  </section>;
 })}
 {(selection.taskPath||selection.taskId)&&!selected&&<p className="warning">Exact task unavailable in this specification.</p>}
 </div>;
}
