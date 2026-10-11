import { ChevronDown, ChevronRight, FileText, BookOpen, Code2 } from 'lucide-react';
import type { TimelinePlan, TimelineTask } from '../../shared/contracts.ts';
import type { Selection } from '../state.ts';
import ReadOnlyViewer from './ReadOnlyViewer.tsx';
const labels={artifacts:'Orchestration artifacts / evidence',knowledge:'Knowledge notes','project-files':'Project files'};
const icons={artifacts:FileText,knowledge:BookOpen,'project-files':Code2};
const duration=(ms:number)=>ms<1000?ms+' ms':ms<60000?(ms/1000).toFixed(1)+' s':ms<3600000?(ms/60000).toFixed(1)+' min':(ms/3600000).toFixed(2)+' h';
export default function TaskTimeline({plans,selection,navigate}:{plans:TimelinePlan[];selection:Selection;navigate:(patch:Partial<Selection>)=>void}){
 if(!plans.length)return <div className="empty">No full plan is associated with this specification. Lightweight and unplanned specifications have no fabricated task timeline.</div>;
 const selected=plans.flatMap(p=>p.phases.flatMap(ph=>ph.tasks)).find(t=>t.id===selection.taskId);
 const category=selected?.categories.find(c=>c.kind===selection.category);const item=category?.items.find(i=>i.contentRef===selection.itemRef&&i.contentRef);
 return <div className="timelines">{plans.map(plan=>{
  let y=20;const rows:{task:TimelineTask;y:number;height:number}[]=[];const phases:{id:string;label:string;y:number;status:string|null}[]=[];
  for(const phase of plan.phases){phases.push({id:phase.id,label:phase.title,y,status:phase.status});y+=56;for(const task of phase.tasks){const height=146+task.timing.timestamps.length*24;rows.push({task,y,height});y+=height+16;}}
  return <section key={plan.id} className="panel timeline-plan"><header className="section-heading"><div><h3>{plan.title}</h3><p>{plan.id} · plan · declared status: {plan.status??'not declared'}</p></div></header><p className="muted timeline-basis">Canonical phase / task order. Card widths do not imply duration.</p>
   <div className="timeline-scroll"><svg className="task-timeline" viewBox={'0 0 1000 '+Math.max(120,y)} width="100%" height={Math.max(120,y)} role="group" aria-label={'SVG task timeline for '+plan.title}>
    {phases.map(phase=><g key={phase.id} className="phase-divider"><line x1="18" x2="982" y1={phase.y+38} y2={phase.y+38}/><text x="24" y={phase.y+22}>{phase.label}</text><text x="975" y={phase.y+22} textAnchor="end" className="phase-status">phase · {phase.status??'status not declared'}</text></g>)}
    {rows.map(({task,y:rowY,height})=><foreignObject key={task.id} x="20" y={rowY} width="960" height={height}><button className={'task-card '+(selection.taskId===task.id?'selected':'')} onClick={()=>navigate({taskId:selection.taskId===task.id?'':task.id,category:'',itemRef:''})} aria-expanded={selection.taskId===task.id} data-testid={'task-'+task.id}><span className="task-name"><strong>{task.title}</strong>{selection.taskId===task.id?<ChevronDown size={18}/>:<ChevronRight size={18}/>}</span><span className="record-id">{task.id}</span><span className="task-purpose">{task.purpose||'Purpose not declared.'}</span><span className="task-facts"><span>Declared status: {task.status??'not declared'}</span><span>Total elapsed: {task.timing.totalMs===null?'unavailable':duration(task.timing.totalMs)} ({task.timing.state})</span></span><span className="timing-basis">Basis: {task.timing.basis}</span>{task.timing.timestamps.map((stamp,i)=><span className="timestamp" key={stamp.field+stamp.value+i}>{stamp.field} ({stamp.meaning}): {stamp.value} · {stamp.precision} precision · timezone: {stamp.timezone??'unavailable'}</span>)}</button></foreignObject>)}
    {!rows.length&&<text x="24" y="85">No tasks are declared in this plan.</text>}
   </svg></div>
  </section>;
 })}
 {selected&&<section className="panel task-tree" aria-label={'Expanded task '+selected.id} data-testid="task-tree"><header className="section-heading"><div><h3>{selected.title}</h3><p>{selected.id} · Exact task associations</p></div></header>
  {(['artifacts','knowledge','project-files'] as const).map(kind=>{const group=selected.categories.find(c=>c.kind===kind);const open=selection.category===kind;const Icon=icons[kind];return <div key={kind} className="tree-category"><button className="category-toggle" aria-expanded={open} onClick={()=>navigate({category:open?'':kind,itemRef:''})}><Icon size={17} aria-hidden="true"/><span>{labels[kind]}</span><span className="count">{group?.items.length??0}</span>{open?<ChevronDown size={17}/>:<ChevronRight size={17}/>}</button>{open&&<div className="category-items" data-testid={'category-'+kind}>{!group?.items.length?<p className="empty">No exact {labels[kind].toLowerCase()} association is declared.</p>:group.items.map((entry,i)=><button key={entry.id+entry.path+i} className={'item-row '+(selection.itemRef===entry.contentRef?'selected':'')} disabled={!entry.contentRef||entry.availability!=='available'} onClick={()=>navigate({itemRef:entry.contentRef??''})}><span className="grow"><strong>{entry.label}</strong><span className="record-id">{entry.id}</span><span>{entry.type} · {entry.sourceScope} · {entry.availability}</span><span className="file-path">{entry.path}</span>{entry.reason&&<span className="warning">{entry.reason}</span>}</span><ChevronRight size={18} aria-hidden="true"/></button>)}</div>}</div>;})}
  {selection.itemRef&&!item&&<p className="warning">Selected item is no longer in this task category.</p>}
  {item?.contentRef&&<ReadOnlyViewer target={{ref:item.contentRef,label:item.label,type:item.type,scope:item.sourceScope}} onClose={()=>navigate({itemRef:''})}/>}
 </section>}
 </div>;
}
