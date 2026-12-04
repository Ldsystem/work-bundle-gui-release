import {useCallback,useEffect,useState,type MouseEvent,type ReactNode} from 'react';
import {
 BookOpen,
 CheckCircle2,
 ChevronDown,
 ChevronRight,
 Code2,
 Cpu,
 FileText,
 GitBranch,
 Search,
 ShieldCheck,
 X,
} from 'lucide-react';
import type {TimelinePlan,TimelineTask} from '../../shared/contracts.ts';
import {fetchLiveExecution} from '../api.ts';
import {exactTask,elapsedLabel,type Selection} from '../state.ts';
import {formatTimestamp} from '../format.ts';
import ReadOnlyViewer from './ReadOnlyViewer.tsx';
import {ArtifactRepositories} from './ArtifactRepositories.tsx';
import LiveWorkersPanel from './LiveWorkersPanel.tsx';
import {statusTone} from './dashboard/display.ts';
import {Badge,Chip,type Tone} from './viz/Badge.tsx';
import {Clip} from './viz/Clip.tsx';
import {Copyable,CopyButton} from './viz/Copy.tsx';
import {StackedBar} from './viz/StackedBar.tsx';
import {
 TASK_DRAWER_TABS,
 TASK_STATUS_FILTERS,
 computeStageCounts,
 defaultDrawerTab,
 filterPlanTasks,
 progressSummary,
 stageCountForFilter,
 stageProgressSegments,
 type TaskDrawerTab,
 type TaskStatusFilter,
} from './taskTimelineModel.ts';

const categoryLabels={artifacts:'Artifacts',knowledge:'Knowledge notes','project-files':'Project files'} as const;
const categoryIcons={artifacts:FileText,knowledge:BookOpen,'project-files':Code2} as const;
const pathId=(value:string)=>Array.from(value,c=>c.codePointAt(0)!.toString(16)).join('-');

function acceptanceTone(status:TimelineTask['acceptanceStatus']):Tone {
 switch(status){
  case 'accepted':return 'green';
  case 'blocked':return 'red';
  case 'in-progress':return 'cyan';
  case 'completed':return 'blue';
  default:return 'muted';
 }
}

function bindingLabel(task:TimelineTask):string|null {
 if(task.bindingSummary)return task.bindingSummary;
 const b=task.executionBinding;
 if(b){
  const owner=b.currentOwner?`${b.currentOwner} · `:'';
  return `${owner}${b.repositoryId} (${b.ownershipState})`;
 }
 return task.runtimeProgress?.owner??null;
}

export interface TaskTimelineProps {
 repositoryMembers?:string[];
 plans:TimelinePlan[];
 selection:Selection;
 navigate:(patch:Partial<Selection>)=>void;
 renderLiveWorkers?:(task:TimelineTask)=>ReactNode;
 initialTab?:TaskDrawerTab;
 scopedPresentation?:boolean;
 onRequireFullSignIn?:()=>void;
}

export interface TaskTimelineViewProps extends TaskTimelineProps {
 statusFilter:TaskStatusFilter;
 onStatusFilterChange:(filter:TaskStatusFilter)=>void;
 searchQuery:string;
 onSearchQueryChange:(value:string)=>void;
 activeTab:TaskDrawerTab;
 onTabChange:(tab:TaskDrawerTab)=>void;
}

function TaskDrawer({
 task,
 selection,
 navigate,
 activeTab,
 onTabChange,
 renderLiveWorkers,
 scopedPresentation=false,
 onRequireFullSignIn,
}:{
 task:TimelineTask;
 selection:Selection;
 navigate:(patch:Partial<Selection>)=>void;
 activeTab:TaskDrawerTab;
 onTabChange:(tab:TaskDrawerTab)=>void;
 renderLiveWorkers?:(task:TimelineTask)=>ReactNode;
 scopedPresentation?:boolean;
 onRequireFullSignIn?:()=>void;
}){
 const idBase='task-details-'+pathId(task.path);
 const category=task.categories.find(c=>c.kind===selection.category);
 const item=category?.items.find(i=>i.contentRef===selection.itemRef&&i.contentRef);
 const steps=task.steps??[];
 const criteria=[...(task.completionCriteria??[]),...(task.acceptance??[])];
 const dependsOn=task.dependsOn??[];
 const validation=task.validation??[];
 const targetFiles=task.targetFiles??[];
 const sourceFiles=task.sourceFiles??[];
 const reviews=task.reviews??[];
 const categoryTotal=task.categories.reduce((sum,group)=>sum+group.items.length,0);
 const binding=task.executionBinding;

 const tabBadge=(tabId:TaskDrawerTab):number|null=>{
  if(tabId==='overview')return steps.length||null;
  if(tabId==='validation')return (validation.length+targetFiles.length+categoryTotal)||null;
  if(tabId==='reviews')return (reviews.length+(task.acceptedResult?1:0))||null;
  return null;
 };

 return <section className="hud-panel task-tree task-drawer" id={idBase} aria-label={'Expanded task '+task.id} data-testid="task-tree">
  <div className="task-drawer-tabs" role="tablist" aria-label="Task details">
   {TASK_DRAWER_TABS.map(tab=>{
    const active=activeTab===tab.id;
    const count=tabBadge(tab.id);
    return <button
     key={tab.id}
     type="button"
     role="tab"
     id={idBase+'-tab-'+tab.id}
     aria-selected={active}
     aria-controls={idBase+'-panel-'+tab.id}
     className={'task-drawer-tab'+(active?' is-active':'')}
     onClick={()=>onTabChange(tab.id)}
    >
     <span>{tab.label}</span>
     {count!==null&&<span className="task-tab-count mono">{count}</span>}
    </button>;
   })}
  </div>

  {activeTab==='overview'&&<div className="task-drawer-panel" role="tabpanel" id={idBase+'-panel-overview'} aria-labelledby={idBase+'-tab-overview'}>
   <div className="task-drawer-section">
    <h4>Objective &amp; purpose</h4>
    <p className="task-drawer-prose">{task.objective||task.purpose||'No objective or purpose declared.'}</p>
    {task.objective&&task.purpose&&task.objective!==task.purpose&&<p className="task-drawer-prose muted">{task.purpose}</p>}
   </div>

   <div className="task-drawer-section">
    <h4>Steps {steps.length>0&&<span className="mono muted">{steps.length}</span>}</h4>
    {steps.length?<ol className="task-steps-list">{steps.map((step,index)=><li key={index}>{step}</li>)}</ol>:<p className="muted">No explicit steps declared.</p>}
   </div>

   <div className="task-drawer-section">
    <h4>Completion criteria &amp; acceptance {criteria.length>0&&<span className="mono muted">{criteria.length}</span>}</h4>
    {criteria.length?<ul className="task-criteria-list">{criteria.map((entry,index)=><li key={index}><CheckCircle2 size={14} aria-hidden="true"/><span>{entry}</span></li>)}</ul>:<p className="muted">No completion criteria declared.</p>}
   </div>

   {dependsOn.length>0&&<div className="task-drawer-section">
    <h4>Dependencies</h4>
    <div className="task-chip-row">{dependsOn.map(dep=><span key={dep} className="chip mono"><Copyable value={dep} label={'Copy dependency '+dep}/></span>)}</div>
   </div>}

   <div className="task-drawer-meta-grid">
    <div className="task-drawer-meta-card">
     <h4>Execution binding</h4>
     {binding?<div className="task-meta-tiles">
      <div className="task-meta-tile"><span className="task-meta-label">Execution</span><div className="task-meta-value mono"><Copyable value={binding.executionId}/></div></div>
      <div className="task-meta-tile"><span className="task-meta-label">Repository</span><div className="task-meta-value mono">{binding.repositoryId}</div></div>
      <div className="task-meta-tile"><span className="task-meta-label">Ownership</span><div className="task-meta-value"><Badge tone={statusTone(binding.ownershipState)}>{binding.ownershipState}</Badge></div></div>
      <div className="task-meta-tile"><span className="task-meta-label">Owner</span><div className="task-meta-value mono">{binding.currentOwner??'Unassigned'}</div></div>
      <div className="task-meta-tile"><span className="task-meta-label">Checkout</span><div className="task-meta-value">{binding.checkoutPresence} · {binding.lifecycleStatus}</div></div>
     </div>:task.bindingSummary?<p>{task.bindingSummary}</p>:<p className="muted">No active execution binding recorded.</p>}
    </div>

    <div className="task-drawer-meta-card">
     <h4>Timing &amp; elapsed</h4>
     <p className="task-elapsed-value">
      <b className={task.elapsedEstimate?.state==='available'&&task.elapsedEstimate.totalMs!==null?'mono':'muted'}>{elapsedLabel(task.elapsedEstimate)}</b>
     </p>
     {task.elapsedEstimate?.endpoints&&<p className="mono muted task-endpoints">{formatTimestamp(task.elapsedEstimate.endpoints.startedAt)} → {formatTimestamp(task.elapsedEstimate.endpoints.acceptedAt)}</p>}
     {(task.timing.timestamps.length>0||task.elapsedEstimate?.basis)&&<details className="task-timing-disclosure">
      <summary>Timing basis &amp; timestamps ({task.timing.timestamps.length})</summary>
      {task.elapsedEstimate?.basis&&<p className="muted">{task.elapsedEstimate.basis}</p>}
      {task.timing.timestamps.length>0&&<ul className="task-timestamps-list">{task.timing.timestamps.map((stamp,i)=><li key={stamp.field+stamp.value+i} className="mono">{stamp.field} ({stamp.meaning}): {formatTimestamp(stamp.value)} · {stamp.precision}{stamp.timezone?' · '+stamp.timezone:''}</li>)}</ul>}
     </details>}
    </div>
   </div>
  </div>}

  {activeTab==='validation'&&<div className="task-drawer-panel" role="tabpanel" id={idBase+'-panel-validation'} aria-labelledby={idBase+'-tab-validation'}>
   <div className="task-drawer-section">
    <h4>Validation checks {validation.length>0&&<span className="mono muted">{validation.length}</span>}</h4>
    {validation.length?<ul className="task-validation-list">{validation.map((entry,index)=><li key={(entry.id??entry.summary)+index} className="task-validation-item">
     <div className="task-validation-head">
      {entry.id&&<span className="chip mono">{entry.id}</span>}
      {entry.kind&&<span className="chip">{entry.kind}</span>}
      {entry.mechanism&&<span className="chip mono">{entry.mechanism}</span>}
     </div>
     <p>{entry.summary}</p>
     {entry.expected&&<p className="muted">Expected: {entry.expected}</p>}
    </li>)}</ul>:<p className="muted">No validation entries declared.</p>}
   </div>

   {(targetFiles.length>0||sourceFiles.length>0)&&<div className="task-drawer-files-grid">
    {targetFiles.length>0&&<div className="task-drawer-section">
     <h4>Target files <span className="mono muted">{targetFiles.length}</span></h4>
     <ul className="task-files-list">{targetFiles.map(file=><li key={file} className="mono"><Copyable value={file} label={'Copy target file '+file}/></li>)}</ul>
    </div>}
    {sourceFiles.length>0&&<div className="task-drawer-section">
     <h4>Source files <span className="mono muted">{sourceFiles.length}</span></h4>
     <ul className="task-files-list">{sourceFiles.map(file=><li key={file} className="mono"><Copyable value={file} label={'Copy source file '+file}/></li>)}</ul>
    </div>}
   </div>}

   <div className="task-drawer-section">
    <h4>Associated records &amp; files</h4>
    <div className="task-categories-box">
     {(['artifacts','knowledge','project-files'] as const).map(kind=>{
      const group=task.categories.find(c=>c.kind===kind);
      const open=selection.category===kind;
      const Icon=categoryIcons[kind];
      return <div key={kind} className="tree-category">
       <button type="button" className="category-toggle" aria-expanded={open} aria-controls={'task-category-'+pathId(task.path)+'-'+kind} onClick={()=>navigate({category:open?'':kind,itemRef:''})}>
        <Icon size={16} aria-hidden="true"/>
        <span>{categoryLabels[kind]}</span>
        <span className="count mono">{group?.items.length??0}</span>
        {open?<ChevronDown size={16} aria-hidden="true"/>:<ChevronRight size={16} aria-hidden="true"/>}
       </button>
       {open&&<div className="category-items" id={'task-category-'+pathId(task.path)+'-'+kind} data-testid={'category-'+kind}>
        {!group?.items.length?<p className="empty">No exact {categoryLabels[kind].toLowerCase()} association is declared.</p>:group.items.map((entry,i)=><div key={entry.id+entry.path+i} className={'item-row '+(selection.itemRef===entry.contentRef?'selected':'')}>
         <div className="grow">
          <span className="task-item-heading">
           <button type="button" className="task-item-open" disabled={!entry.contentRef||entry.availability!=='available'} onClick={()=>navigate({itemRef:entry.contentRef??''})}><Clip text={entry.label} focusable={false}/></button>
           {(entry.label===entry.path||entry.label===entry.id)&&<CopyButton value={entry.label===entry.path?entry.path:entry.id} label={entry.label===entry.path?'Copy path '+entry.path:'Copy item ID '+entry.id}/>}
           <button type="button" className="task-item-open task-item-chevron" aria-label={'Open '+entry.label} tabIndex={-1} disabled={!entry.contentRef||entry.availability!=='available'} onClick={()=>navigate({itemRef:entry.contentRef??''})}><ChevronRight size={17} aria-hidden="true"/></button>
          </span>
          {entry.id!==entry.label&&entry.id!==entry.path&&<Copyable value={entry.id} className="record-id"/>}
          <Clip className="item-meta" text={entry.type+' · '+entry.sourceScope+(entry.availability!=='available'?' · '+entry.availability:'')}/>
          {entry.path!==entry.label&&<Copyable value={entry.path} className="file-path"/>}
          {entry.reason&&<span className="warning">{entry.reason}</span>}
         </div>
        </div>)}
       </div>}
      </div>;
     })}
     {selection.itemRef&&!item&&<p className="warning">Selected item is no longer in this task category.</p>}
     {item?.contentRef&&<ReadOnlyViewer target={{ref:item.contentRef,label:item.label,type:item.type,scope:item.sourceScope,workspaceId:selection.workspaceId}} scopedPresentation={scopedPresentation} onRequireFullSignIn={onRequireFullSignIn} onClose={()=>navigate({itemRef:''})}/>}
    </div>
   </div>
  </div>}

  {activeTab==='reviews'&&<div className="task-drawer-panel" role="tabpanel" id={idBase+'-panel-reviews'} aria-labelledby={idBase+'-tab-reviews'}>
   <div className="task-drawer-section">
    <h4>Review &amp; acceptance summary</h4>
    <div className="task-chip-row">
     <Badge tone={acceptanceTone(task.acceptanceStatus)} dot>Acceptance: {task.acceptanceStatus??'pending'}</Badge>
     {task.reviewStatus&&<Badge tone={statusTone(task.reviewStatus)} dot>Review: {task.reviewStatus}</Badge>}
    </div>
    {task.reviewSummary&&<p className="task-drawer-prose">{task.reviewSummary}</p>}
   </div>

   <div className="task-drawer-section">
    <h4>Implementation reviews {reviews.length>0&&<span className="mono muted">{reviews.length}</span>}</h4>
    {reviews.length?<ul className="task-reviews-list">{reviews.map(rev=><li key={rev.id+rev.path} className="task-review-card">
     <div className="task-review-head">
      <strong className="mono"><Copyable value={rev.id}/></strong>
      <Badge tone={statusTone(rev.verdict)} dot>{rev.verdict??'pending'}</Badge>
      <span className="chip mono">{rev.findingsCount} finding{rev.findingsCount===1?'':'s'}</span>
      {rev.lastUpdated&&<time className="muted mono" dateTime={rev.lastUpdated}>{formatTimestamp(rev.lastUpdated)}</time>}
     </div>
     {rev.summary&&<p>{rev.summary}</p>}
     <span className="file-path"><Copyable value={rev.path}/></span>
    </li>)}</ul>:<p className="muted">No implementation reviews recorded for this task.</p>}
   </div>

   <div className="task-drawer-section">
    <h4>Accepted task result</h4>
    {task.acceptedResult?<div className="task-accepted-card">
     <div className="task-review-head">
      <ShieldCheck size={15} aria-hidden="true"/>
      <strong className="mono"><Copyable value={task.acceptedResult.id}/></strong>
      <Badge tone="green" dot>Accepted</Badge>
     </div>
     <div className="task-meta-tiles">
      <div className="task-meta-tile is-wide"><span className="task-meta-label">Path</span><div className="task-meta-value mono"><Copyable value={task.acceptedResult.path}/></div></div>
      {task.acceptedResult.startedAt&&<div className="task-meta-tile"><span className="task-meta-label">Started</span><div className="task-meta-value mono">{formatTimestamp(task.acceptedResult.startedAt)}</div></div>}
      {task.acceptedResult.acceptedAt&&<div className="task-meta-tile"><span className="task-meta-label">Accepted</span><div className="task-meta-value mono">{formatTimestamp(task.acceptedResult.acceptedAt)}</div></div>}
      {task.acceptedResult.productSha256&&<div className="task-meta-tile is-wide"><span className="task-meta-label">Product SHA</span><div className="task-meta-value mono"><Copyable value={task.acceptedResult.productSha256}/></div></div>}
      {task.acceptedResult.knowledgeAction&&<div className="task-meta-tile"><span className="task-meta-label">Knowledge action</span><div className="task-meta-value">{task.acceptedResult.knowledgeAction}</div></div>}
     </div>
    </div>:<p className="muted">No accepted task result recorded yet.</p>}
   </div>
  </div>}

  {activeTab==='live'&&<div className="task-drawer-panel" role="tabpanel" id={idBase+'-panel-live'} aria-labelledby={idBase+'-tab-live'}>
   {renderLiveWorkers?renderLiveWorkers(task):<div className="task-live-placeholder">
    <Cpu size={18} aria-hidden="true"/>
    <div>
     <h4>On-demand live worker telemetry</h4>
     <p className="muted">Opt-in worker status and redacted thinking traces are disabled by default. Launch the local GUI server with <code className="mono">--grant-live-trace</code> to inspect live host workers on demand.</p>
    </div>
   </div>}
  </div>}
 </section>;
}

/** Pure, hook-free renderer for HTML/CSS phase & task timelines (directly testable in node:test). */
export function TaskTimelineView({
 plans,
 selection,
 navigate,
 repositoryMembers=[],
 renderLiveWorkers,
 scopedPresentation=false,
 onRequireFullSignIn,
 statusFilter,
 onStatusFilterChange,
 searchQuery,
 onSearchQueryChange,
 activeTab,
 onTabChange,
}:TaskTimelineViewProps){
 if(!plans.length)return <div className="empty">No plan is linked to this specification.</div>;
 const selected=exactTask(plans,selection);
 const close=()=>navigate({taskId:'',taskPath:'',taskKey:'',category:'',itemRef:''});

 const allTasks=plans.flatMap(plan=>plan.phases.flatMap(ph=>ph.tasks));
 const aggregateCounts=computeStageCounts(allTasks);
 const hasActiveFilter=statusFilter!=='all'||searchQuery.trim().length>0;

 return <div className="timelines">
  <div className="timeline-toolbar" role="region" aria-label="Task filters">
   <div className="timeline-filter-chips" role="group" aria-label="Filter tasks by status">
    {TASK_STATUS_FILTERS.map(chip=>{
     const count=stageCountForFilter(aggregateCounts,chip.id);
     const active=statusFilter===chip.id;
     return <button
      key={chip.id}
      type="button"
      className={'timeline-filter-chip'+(active?' selected':'')}
      aria-pressed={active}
      onClick={()=>onStatusFilterChange(chip.id)}
     >
      <span>{chip.label}</span>
      <span className="mono timeline-chip-count">{count}</span>
     </button>;
    })}
   </div>
   <label className="timeline-search">
    <Search size={14} aria-hidden="true"/>
    <span className="sr-only">Filter tasks</span>
    <input
     type="search"
     placeholder="Filter tasks, files, or owners…"
     value={searchQuery}
     onChange={e=>onSearchQueryChange(e.target.value)}
    />
    {searchQuery&&<button type="button" className="icon-button timeline-search-clear" aria-label="Clear task filter" onClick={()=>onSearchQueryChange('')}><X size={13} aria-hidden="true"/></button>}
   </label>
  </div>

  {plans.map(plan=>{
   const filtered=filterPlanTasks(plan,statusFilter,searchQuery,selected?.path??'');
   const planProgress=progressSummary(filtered.counts);
   const headingId='timeline-'+pathId(plan.path);
   return <section key={plan.path} className="hud-panel timeline-plan" aria-labelledby={headingId}>
    <header className="panel-head timeline-plan-head">
     <div className="timeline-plan-title">
      <h3 id={headingId}><GitBranch size={15} aria-hidden="true"/><Clip text={plan.title}/></h3>
      <p className="timeline-meta mono"><Copyable value={plan.id}/> · <Copyable value={plan.path}/></p>
     </div>
     <div className="panel-aside timeline-plan-stats">
      <span className="timeline-progress-text mono">{planProgress.done}/{planProgress.total} done ({planProgress.percent}%)</span>
      <Badge tone={statusTone(plan.status)} dot>declared status: {plan.status??'not declared'}</Badge>
     </div>
    </header>
    {filtered.counts.total>0&&<div className="timeline-plan-progress">
     <div className="timeline-stage-tiles" role="group" aria-label={'Stage breakdown for '+plan.title}>
      <div className="timeline-stage-tile tone-blue">
       <span className="timeline-stage-label">Total</span>
       <strong className="timeline-stage-count mono">{filtered.counts.total}</strong>
      </div>
      {stageProgressSegments(filtered.counts).map(seg=>(
       <div key={seg.key} className={'timeline-stage-tile tone-'+seg.tone+(seg.value===0?' is-zero':'')}>
        <span className="timeline-stage-label">{seg.label}</span>
        <strong className="timeline-stage-count mono">{seg.value}</strong>
       </div>
      ))}
     </div>
     <StackedBar thin legend label={'Task progress for '+plan.title} segments={stageProgressSegments(filtered.counts)}/>
    </div>}

    <div className="timeline-lanes" role="region" aria-label={'Task timeline for '+plan.title}>
     {!plan.phases.length||!filtered.counts.total?<p className="empty">No tasks are declared in this plan.</p>:!filtered.matchedTasks&&hasActiveFilter?<p className="empty">No tasks match the current filter in this plan.</p>:filtered.phases.map(({phase,counts:phaseCounts,tasks:phaseTasks},phaseIndex)=>{
      if(hasActiveFilter&&!phaseTasks.length)return null;
      const phaseProgress=progressSummary(phaseCounts);
      const phaseTone=statusTone(phase.status);
      return <section key={phase.path} className={'timeline-phase-lane tone-'+phaseTone} aria-label={'Phase '+phase.title}>
       <header className="timeline-phase-head">
        <div className="timeline-phase-identity">
         <span className="timeline-phase-index mono" aria-hidden="true">{String(phaseIndex+1).padStart(2,'0')}</span>
         <span className="timeline-phase-dot" aria-hidden="true"/>
         <h4>{phase.title}</h4>
         <Badge tone={phaseTone} dot>{phase.status??'status not declared'}</Badge>
        </div>
        <div className="timeline-phase-rollup">
         <span className="mono muted">{phaseProgress.done}/{phaseProgress.total} done</span>
         {phaseCounts.blocked>0&&<Badge tone="red">{phaseCounts.blocked} blocked</Badge>}
         {phaseCounts.total>0&&<div className="timeline-phase-bar"><StackedBar thin label={'Phase progress for '+phase.title} segments={stageProgressSegments(phaseCounts)}/></div>}
        </div>
       </header>

       <div className="timeline-task-list">
        {!phaseTasks.length?<p className="timeline-phase-empty muted">No tasks declared in this phase.</p>:phaseTasks.map(task=>{
         const open=selected?.path===task.path;
         const declaredTone=statusTone(task.status);
         const cardTone=task.acceptanceStatus&&task.acceptanceStatus!=='pending'?acceptanceTone(task.acceptanceStatus):declaredTone;
         const ownerSummary=bindingLabel(task);
         const toggle=()=>open?close():navigate({taskId:task.id,taskPath:task.path,taskKey:'',planPath:plan.path,phasePath:phase.path,category:'',itemRef:''});
         const clickSummary=(event:MouseEvent<HTMLDivElement>)=>{
          const target=event.target as HTMLElement;
          if(event.defaultPrevented||typeof target.closest!=='function'||target.closest('button,a,input,textarea,select,summary,[role="button"],[role="tab"],.copyable,.copy-control,.task-tree'))return;
          if(target.ownerDocument.getSelection()?.toString())return;
          toggle();
         };
         return <div key={task.path} className={'timeline-task-row tone-'+cardTone+(open?' timeline-selected-row':'')}>
          <div className={'task-card tone-'+cardTone+(open?' selected':'')} onClick={clickSummary}>
           <div className="task-card-header">
            <button
             type="button"
             className="task-summary"
             onClick={toggle}
             aria-expanded={open}
             aria-controls={'task-details-'+pathId(task.path)}
             data-testid={'task-'+task.id}
             data-task-path={task.path}
            >
             <span className="task-name">
              <strong>{task.title}</strong>
              {open?<ChevronDown size={17} aria-hidden="true"/>:<ChevronRight size={17} aria-hidden="true"/>}
             </span>
            </button>
           </div>

           <div className="task-card-meta">
            <span className="record-id"><Copyable value={task.id}/> · <Copyable value={task.path}/></span>
            <div className="task-card-badges">
             <Badge tone={declaredTone} dot>Declared status: {task.status??'not declared'}</Badge>
             {task.acceptanceStatus&&task.acceptanceStatus!=='pending'&&<Badge tone={acceptanceTone(task.acceptanceStatus)} dot>{task.acceptanceStatus}</Badge>}
             {task.reviewStatus&&<Chip>Review: {task.reviewStatus}</Chip>}
             {ownerSummary&&<Chip mono>{ownerSummary}</Chip>}
             {task.runtimeProgress?.note&&<Chip>{task.runtimeProgress.note}</Chip>}
            </div>
            {task.repositoryIds!==undefined&&<ArtifactRepositories ids={task.repositoryIds} members={repositoryMembers}/>}
           </div>

           {(task.objective||task.purpose)&&<p className="task-card-summary">{task.objective||task.purpose}</p>}

           {open&&<TaskDrawer
            task={task}
            selection={selection}
            navigate={navigate}
            activeTab={activeTab}
            onTabChange={onTabChange}
            renderLiveWorkers={renderLiveWorkers}
            scopedPresentation={scopedPresentation}
            onRequireFullSignIn={onRequireFullSignIn}
           />}
          </div>
         </div>;
        })}
       </div>
      </section>;
     })}
    </div>
   </section>;
  })}

  {(selection.taskPath||selection.taskId)&&!selected&&<p className="warning">Exact task unavailable in this specification.</p>}
 </div>;
}

function TaskLiveWorkersSlot({workspaceId,taskId,active}:{workspaceId:string;taskId:string;active:boolean}){
 const load=useCallback((signal:AbortSignal)=>fetchLiveExecution(workspaceId,{taskId},signal),[workspaceId,taskId]);
 return <LiveWorkersPanel taskId={taskId} active={active} load={load}/>;
}

export default function TaskTimeline(props:TaskTimelineProps){
 const [statusFilter,setStatusFilter]=useState<TaskStatusFilter>('all');
 const [searchQuery,setSearchQuery]=useState('');
 const [activeTab,setActiveTab]=useState<TaskDrawerTab>(()=>props.initialTab??defaultDrawerTab(props.selection));

 useEffect(()=>{
  if(props.selection.category||props.selection.itemRef)setActiveTab('validation');
 },[props.selection.taskPath,props.selection.category,props.selection.itemRef]);

 const workspaceId=props.selection.workspaceId;
 const scopedPresentation=props.scopedPresentation===true;
 const onRequireFullSignIn=props.onRequireFullSignIn;
 const scopedRenderLiveWorkers=useCallback(
  ()=><div className="task-live-placeholder" data-testid="scoped-live-workers-gate">
   <Cpu size={18} aria-hidden="true"/>
   <div>
    <h4>Live worker telemetry requires Full Console sign-in</h4>
    <p className="muted">Scoped Presentation mode suppresses live worker telemetry requests.</p>
    {onRequireFullSignIn&&<button type="button" className="link-button" onClick={onRequireFullSignIn}>Sign in for Full Console</button>}
   </div>
  </div>,
  [onRequireFullSignIn],
 );
 const defaultRenderLiveWorkers=useCallback(
  (task:TimelineTask)=><TaskLiveWorkersSlot workspaceId={workspaceId} taskId={task.id} active={activeTab==='live'}/>,
  [workspaceId,activeTab],
 );
 const renderLiveWorkers=props.renderLiveWorkers??(scopedPresentation?scopedRenderLiveWorkers:workspaceId?defaultRenderLiveWorkers:undefined);

 return <TaskTimelineView
  {...props}
  renderLiveWorkers={renderLiveWorkers}
  statusFilter={statusFilter}
  onStatusFilterChange={setStatusFilter}
  searchQuery={searchQuery}
  onSearchQueryChange={setSearchQuery}
  activeTab={activeTab}
  onTabChange={setActiveTab}
 />;
}
