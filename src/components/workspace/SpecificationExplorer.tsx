import {lazy,Suspense,useEffect,useState} from 'react';
import {AlertTriangle, ArrowDownLeft, ArrowLeft, ArrowUpRight, ChevronRight, FileText, Layers, Link2, Network} from 'lucide-react';
import type {Artifact, Workspace} from '../../../shared/contracts.ts';
import {countBy, keyed} from '../../dashboard.ts';
import {clearExploration, exactArtifact, type Selection} from '../../state.ts';
import {taskPlanContext} from '../../presentation.ts';
import {FlowReadSlot,flowDiagnosticMessage} from '../../semanticFlowState.ts';
import {api} from '../../api.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import TaskTimeline from '../TaskTimeline.tsx';
import {compareArtifacts} from '../../artifact-order.ts';
import {observed, statusTone} from '../dashboard/display.ts';
import {Badge, Chip, type Tone} from '../viz/Badge.tsx';
import {Clip} from '../viz/Clip.tsx';
import {Copyable} from '../viz/Copy.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {ArtifactRepositories,declaredRepositoryIds} from '../ArtifactRepositories.tsx';
import {Diagnostics} from './Diagnostics.tsx';

const SemanticFlowController=lazy(()=>import('../flows/SemanticFlowController.tsx'));
const declared=(value:string|null|undefined)=>value??'Not declared';
const purposeText=(artifact:Artifact)=>typeof artifact.data.purpose==='string'&&artifact.data.purpose.trim()?artifact.data.purpose:undefined;
const factKeys=['quality_gate','qualification','completion','acceptance_review','execution'];
const lifecycleTone=(lifecycle:string|null):Tone=>lifecycle==='active'?'cyan':lifecycle==='archived'?'blue':lifecycle==='superseded'?'purple':'muted';

function SourceNodeLinks({workspaceId,ids,source,onOpen}:{workspaceId:string;ids:unknown;source?:Artifact;onOpen:(id:string,view:'business'|'implementation')=>void}){
 const [slot]=useState(()=>new FlowReadSlot()),[busy,setBusy]=useState(''),[error,setError]=useState('');
 useEffect(()=>{setBusy('');setError('');return ()=>slot.cancel();},[workspaceId,source?.id,ids]);
 const open=async(id:string)=>{
  if(!source)return;const request=slot.begin();setBusy(id);setError('');
  try{const result=await api.flow({workspaceId,sourceKind:'specification',sourceId:source.id,operation:'node-view',nodeId:id},request.signal);if(!request.current())return;const p=result.data.projection;if(p?.diagnostic){setError(flowDiagnosticMessage(p));return;}if(!p?.node_view||p.node_view.node_id!==id)throw Error();onOpen(id,p.node_view.view);}
  catch{if(request.current())setError('Exact source node unavailable.');}finally{if(request.current())setBusy('');}
 };
 if(!Array.isArray(ids)||!ids.length)return null;
 return <div className="flow-cross-links" aria-label="Declared flow nodes" aria-busy={!!busy}>{ids.filter((id):id is string=>typeof id==='string').map(id=><button key={id} disabled={!source} onClick={()=>void open(id)}>{id}{busy===id&&<small>Loading…</small>}{!source&&<small>Exact source unavailable</small>}</button>)}{error&&<p role="alert" className="warning">{error}</p>}</div>;
}

/** Declared facts as badges; inside a button the clipped values reveal on hover or the row's keyboard focus. */
function ArtifactFacts({artifact:a,inButton=false,members=[]}:{artifact:Artifact;inButton?:boolean;members?:string[]}){
 return <div className="artifact-facts">
  <Badge tone={statusTone(a.status)} dot><span className="sr-only">Declared status: </span>{declared(a.status)}</Badge>
  <Chip><span className="sr-only">Lifecycle location: </span>{a.lifecycle}</Chip>
  <Chip mono><span className="sr-only">Type: </span>{a.artifactType}</Chip>
  <Chip mono>schema {a.schemaVersion}</Chip>
  {a.family==='specification'&&a.schemaVersion<2&&<Chip>Legacy specification</Chip>}
  {['specification','outline-specification','root-plan','phase','task','task-plan'].includes(a.family)&&<ArtifactRepositories ids={a.data.repository_ids} members={members}/>}
  {factKeys.filter(key=>a.data[key]!==undefined).map(key=><Clip key={key} className="fact-chip" text={key+': '+observed(a.data[key])} focusable={!inButton}/>)}
 </div>;
}

function SpecificationSummary({specifications}:{specifications:Artifact[]}){
 const lifecycles=countBy(specifications,a=>a.lifecycle),statuses=countBy(specifications,a=>a.status);
 return <div className="spec-summary">
  <div className="spec-summary-bar"><h3>Lifecycle location</h3><StackedBar legend label="Specifications by lifecycle location" segments={lifecycles.map(l=>({key:l.value??'\u0000',label:declared(l.value),value:l.count,tone:lifecycleTone(l.value)}))}/></div>
  <div><h3>Declared status</h3><ul className="status-counts" aria-label="Specifications by declared status">{statuses.map(s=><li key={s.value??'\u0000'}><Badge tone={statusTone(s.value)} dot>{declared(s.value)}</Badge><b className="mono">{s.count}</b></li>)}</ul></div>
 </div>;
}

function TaskPlanOutcome({artifact}:{artifact:Artifact}){
 const value=artifact.data.outcome;const outcome=value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
 return <HudPanel id="task-plan-outcome" title="Retained outcome" icon={FileText}>
  {outcome?<div className="disclosure-body">
   <p>{observed(outcome.summary)}</p>
   <dl className="planning-facts">
    <div><dt>Validation outcomes</dt><dd>{Array.isArray(outcome.validation_outcomes)&&outcome.validation_outcomes.length?<ul>{outcome.validation_outcomes.map((entry,i)=><li key={i}>{observed(entry)}</li>)}</ul>:'None declared'}</dd></div>
    <div><dt>Controller assessment</dt><dd>{observed(outcome.controller_assessment)}</dd></div>
    <div><dt>Knowledge disposition</dt><dd>{observed(outcome.knowledge_disposition)}</dd></div>
    {Array.isArray(outcome.advice)&&outcome.advice.length>0&&<div><dt>Advice</dt><dd><ul>{outcome.advice.map((entry,i)=><li key={i}>{observed(entry)}</li>)}</ul></dd></div>}
   </dl>
  </div>:<p className="empty">No retained outcome declared.</p>}
 </HudPanel>;
}

export function SpecificationExplorer({workspace:w,selection,navigate,onRead,refresh=''}:{workspace:Workspace;selection:Selection;navigate:(p:Partial<Selection>)=>void;onRead:(t:ViewerTarget)=>void;refresh?:string}){
 const roots=[...w.specifications,...w.artifacts.filter(a=>a.family==='task-plan')];
 const specification=exactArtifact(w.specifications,selection.specificationPath,selection.specificationFamily,selection.specificationId);
 const artifact=selection.artifactPath?exactArtifact(w.artifacts,selection.artifactPath,selection.artifactFamily):undefined;
 let context:ReturnType<typeof taskPlanContext>|undefined;
 if(artifact?.family==='task-plan'){try{context=taskPlanContext(w,artifact);}catch{/* Keep an unresolved declaration unavailable. */}}
 const hasSpecification=!!(selection.specificationId||selection.specificationPath||selection.specificationFamily);
 const invalidContext=artifact?.family==='task-plan'&&(!context||hasSpecification&&![context.root,context.source].some(owner=>owner&&owner.path===specification?.path));
 const unbound=artifact?.family==='task-plan'&&context?.root===null&&!hasSpecification;
 const root=context?.root??specification??(!hasSpecification?artifact:undefined);
 const explore=(a:Artifact,trail:string[]=selection.breadcrumbs)=>{
  if(a.family==='task-plan'){
   const context=taskPlanContext(w,a);
   navigate({...clearExploration,specificationId:context.root?.id??'',specificationPath:context.root?.path??'',specificationFamily:context.root?.family??'',artifactPath:a.path,artifactFamily:a.family,breadcrumbs:context.breadcrumbs});return;
  }
  let owner:Artifact|undefined=a;const seen=new Set<string>();
  while(owner&&!w.specifications.includes(owner)&&!seen.has(owner.path)){seen.add(owner.path);const edges=w.relationships.filter(r=>r.source===owner!.path&&['source_spec_id','plan_id','phase_id','task_id'].includes(r.field));const targets=[...new Set(edges.map(r=>r.target))];owner=targets.length===1?w.artifacts.find(item=>item.path===targets[0]):undefined;}
  const specOwner=owner&&w.specifications.includes(owner)?owner:undefined;
  const plan=w.timelines.find(p=>p.phases.some(ph=>ph.tasks.some(t=>t.path===a.path)));const phase=plan?.phases.find(ph=>ph.tasks.some(t=>t.path===a.path));const task=phase?.tasks.find(t=>t.path===a.path);
  navigate({...clearExploration,specificationId:specOwner?.id??'',specificationPath:specOwner?.path??'',specificationFamily:specOwner?.family??'',artifactPath:a.path,artifactFamily:a.family,breadcrumbs:[...trail.filter(p=>p!==a.path),a.path],itemRef:'',stageId:'',...(task?{taskId:task.id,taskPath:task.path,planPath:plan!.path,phasePath:phase!.path}:{})});
 };
 const openRoot=(a:Artifact)=>navigate({...clearExploration,...(a.family==='task-plan'?{artifactPath:a.path,artifactFamily:a.family}:{specificationId:a.id,specificationPath:a.path,specificationFamily:a.family}),breadcrumbs:[a.path]});
 if(!root||invalidContext)return <div className="workspace-view">
  <div className="page-heading view-heading"><h1>Specifications</h1></div>
  {(selection.specificationId||selection.specificationPath)&&!specification&&<p className="warning">Exact selected specification unavailable in this workspace.</p>}
  {selection.artifactFamily==='task-plan'&&<p className="warning">Exact selected task plan or its declared source unavailable in this workspace.</p>}
  <HudPanel id="specifications" title="Orchestration roots" icon={FileText} aside={<Badge tone="blue">{roots.length} roots</Badge>}>
   {w.specifications.length>0&&<SpecificationSummary specifications={w.specifications}/>}
   <div className="bounded-list specifications-list">{roots.length?[...roots].sort(compareArtifacts).map(a=><div className="specification-row" key={a.family+a.path}>
    <div className="grow spec-row-main">
     <span className="spec-row-title"><button className="specification-open" onClick={()=>openRoot(a)}><Clip text={a.title} className="catalog-title" focusable={false}/><ChevronRight size={18} aria-hidden="true"/></button><Copyable value={a.id} className="record-id"/></span>
     <span className="file-path">{a.family} · <Copyable value={a.path}/></span>
     <ArtifactFacts artifact={a} members={declaredRepositoryIds(w.metadata)}/>
     {purposeText(a)&&<Clip text={purposeText(a)!} className="spec-purpose"/>}
    </div>
   </div>):<p className="empty">No admitted orchestration roots available.</p>}</div>
  </HudPanel>
  <Diagnostics workspace={w}/>
 </div>;
 const selected=selection.artifactPath?artifact:root;
 if(!selected)return <div className="workspace-view"><button className="back-link" onClick={()=>navigate({artifactPath:'',artifactFamily:'',breadcrumbs:[root.path]})}><ArrowLeft size={16} aria-hidden="true"/> {root.title}</button><p className="warning">Exact related artifact unavailable.</p></div>;
 const relations=w.relationships.filter(r=>r.source===selected.path||r.target===selected.path);
 let timelineOwner=selected.family==='specification'?selected:root;
 if(['root-plan','phase','task'].includes(selected.family)){let path:string|undefined=selected.path;const seen=new Set<string>();while(path&&!seen.has(path)){seen.add(path);const spec=w.specifications.find(a=>a.path===path);if(spec){timelineOwner=spec;break;}path=w.relationships.find(r=>r.source===path&&['source_spec_id','plan_id','phase_id','task_id'].includes(r.field))?.target;}}
 const planPaths=new Set(w.relationships.filter(r=>r.target===timelineOwner.path&&r.field==='source_spec_id').map(r=>r.source));
 const plans=w.timelines.filter(p=>planPaths.has(p.path)||(p.specificationId===timelineOwner.id&&w.specifications.filter(a=>a.id===timelineOwner.id).length===1));
 const owners=new Set(selected.path===root.path?[root.path,...plans.flatMap(p=>[p.path,...p.phases.flatMap(ph=>[ph.path,...ph.tasks.map(t=>t.path)])])]:[selected.path]);
 const stages=Array.isArray(selected.data.stages)?selected.data.stages as Record<string,unknown>[]:[];
 const selectedTask=selected.family==='task'?selected:w.artifacts.find(a=>a.family==='task'&&a.path===selection.taskPath);
 const crumbs=[...new Set(context?.breadcrumbs??[root.path,...selection.breadcrumbs])];
 return <div className="workspace-view">
  <button className="back-link" onClick={()=>navigate({...clearExploration})}><ArrowLeft size={16} aria-hidden="true"/> Specifications</button>
  <nav className="context-breadcrumbs" aria-label={unbound?'Task plan context':'Specification context'}>{crumbs.map((path,i)=>{const a=w.artifacts.find(a=>a.path===path);return <span className="crumb" key={path}>
   {i>0&&<ChevronRight size={14} aria-hidden="true"/>}
   <button aria-current={path===selected.path?'page':undefined} onClick={()=>path===root.path?(context?(unbound?explore(root):openRoot(root)):navigate({artifactPath:'',artifactFamily:'',breadcrumbs:[root.path]})):a&&explore(a,selection.breadcrumbs.slice(0,i))}><Clip text={a?.title??path} focusable={false}/><small>{a?.family??'Unavailable'}</small></button>
  </span>;})}</nav>
  <div className="page-heading spec-heading">
   <h1>{selected.title}</h1>
   <p className="mono"><Copyable value={selected.id}/></p>
   <p className="file-path">{selected.family} · <Copyable value={selected.path}/></p>
   {context?.sourceUnavailable&&<p className="warning">Declared source specification unavailable.</p>}
   <ArtifactFacts artifact={selected} members={declaredRepositoryIds(w.metadata)}/>
   {selected.family!=='task-plan'&&purposeText(selected)&&<p className="spec-purpose-full" role="region" aria-label="Purpose" tabIndex={0}>{purposeText(selected)}</p>}
   {selected.contentRef&&<button onClick={()=>onRead({ref:selected.contentRef!,label:selected.title,type:selected.artifactType,scope:'workspace',workspaceId:w.id})}>Read {selected.family}</button>}
  </div>
  {selected.family==='task-plan'&&<TaskPlanOutcome artifact={selected}/>}
  {((selected.family==='specification'&&selected.schemaVersion>=2)||(selected.family==='task-plan'&&context?.source?.schemaVersion&&context.source.schemaVersion>=2))&&<Suspense fallback={<div className="flow-loading skeleton">Loading specification flows…</div>}><SemanticFlowController workspaceId={w.id} specification={selected.family==='specification'?selected:context!.source!} selection={selection} navigate={navigate} onRead={onRead} refresh={refresh} embedded/></Suspense>}
  {selected.family==='task-plan'&&selected.schemaVersion>=2&&<section className="hud-panel light-plan-steps"><header className="panel-head"><h2>Plan steps</h2></header><div className="disclosure-body"><p>{String(selected.data.goal??'')}</p><ol>{(Array.isArray(selected.data.steps)?selected.data.steps:[]).map((step:any)=><li key={step.id}><Copyable value={String(step.id)} className="mono"/><p>{String(step.summary??'')}</p><SourceNodeLinks workspaceId={w.id} ids={step.source_node_ids} source={context?.source??undefined} onOpen={(id,view)=>navigate({nodeId:id,flowView:view,flowParentId:''})}/></li>)}</ol></div></section>}
  {selectedTask&&Array.isArray(selectedTask.data.source_node_ids)&&selectedTask.data.source_node_ids.length>0&&<HudPanel id="task-flow-sources" title="Task flow nodes" icon={Network}><div className="disclosure-body"><SourceNodeLinks workspaceId={w.id} ids={selectedTask.data.source_node_ids} source={timelineOwner.family==='specification'?timelineOwner:undefined} onOpen={(id,view)=>navigate({...clearExploration,specificationId:timelineOwner.id,specificationPath:timelineOwner.path,specificationFamily:timelineOwner.family,breadcrumbs:[timelineOwner.path],nodeId:id,flowView:view})}/></div></HudPanel>}
  {selected.artifactType==='outline-specification'&&<HudPanel id="stages" title="Declared stages" icon={Layers} aside={<Badge tone="cyan">{stages.length} stages</Badge>}>
   {stages.length?<ol className="stage-track">{stages.map((stage,i)=>{const id=String(stage.id??stage.stage_id);const active=selection.stageId===id;return <li className={'stage'+(active?' is-active':'')} key={String(stage.id??stage.stage_id??i)}>
    <span className="stage-marker mono" aria-hidden="true">{i+1}</span>
    <div className="stage-body">
     <div className="stage-head"><strong>{observed(stage.title??stage.id??stage.stage_id)}</strong>
      <span className="stage-badges"><Badge tone={stage.execution_path===undefined?'muted':'cyan'}>Execution path: {stage.execution_path===undefined?'Not declared':observed(stage.execution_path)}</Badge><Badge tone={statusTone(typeof stage.disposition==='string'?stage.disposition:null)} dot>Disposition: {observed(stage.disposition)}</Badge></span>
     </div>
     {stage.intended_outcome!==undefined&&<p className="stage-outcome">{observed(stage.intended_outcome)}</p>}
     <div className="stage-actions">
      <button aria-pressed={active} onClick={()=>navigate({taskId:'',taskPath:'',planPath:'',phasePath:'',stageId:active?'':id})}>{active?'Clear stage selection':'Select stage'}</button>
      {relations.filter(r=>r.source===selected.path&&r.stageId===id).map(r=>{const a=w.artifacts.find(a=>a.path===r.target);return <p className="stage-link" key={r.field+r.target}><span className="mono">{r.field}</span> → <Copyable value={r.target} className="mono"/> {a?<button onClick={()=>explore(a)}>{a.title}</button>:<span className="warning">Target unavailable.</span>}</p>;})}
     </div>
     {stage.closure!==undefined&&<details className="stage-closure"><summary>Inline stage closure</summary><pre>{JSON.stringify(stage.closure,null,2)}</pre></details>}
    </div>
   </li>;})}</ol>:<p className="empty">No stages declared.</p>}
  </HudPanel>}
  {(selected.artifactType!=='outline-specification'&&selected.family==='specification'||['root-plan','phase','task'].includes(selected.family))&&<TaskTimeline repositoryMembers={declaredRepositoryIds(w.metadata)} plans={selected.family==='root-plan'?plans.filter(p=>p.path===selected.path):selected.family==='phase'?plans.filter(p=>p.phases.some(ph=>ph.path===selected.path)):selected.family==='task'?plans.filter(p=>p.phases.some(ph=>ph.tasks.some(t=>t.path===selected.path))):plans} selection={selection} navigate={navigate}/>}
  {selected.path!==root.path&&selected.family!=='task-plan'&&<details className="disclosure"><summary>Declared {selected.family} detail</summary><div className="disclosure-body"><pre>{JSON.stringify(selected.data,null,2)}</pre></div></details>}
  <HudPanel id="relations" title="Declared relations" icon={Network} aside={<Badge tone="muted">{relations.length} relations</Badge>}>
   <ul className="bounded-list relation-list">{relations.length?keyed(relations,r=>r.source+'\u0000'+r.field+'\u0000'+r.target+'\u0000'+(r.stageId??'')).map(({key,item:r})=>{const outgoing=r.source===selected.path;const path=outgoing?r.target:r.source;const a=w.artifacts.find(a=>a.path===path);return <li className="relation-row" key={key}>
    <Badge tone={outgoing?'cyan':'purple'}>{outgoing?<ArrowUpRight size={13} aria-hidden="true"/>:<ArrowDownLeft size={13} aria-hidden="true"/>}{outgoing?'Outgoing':'Incoming'}</Badge>
    <div className="relation-main">
     <strong className="mono">{r.field}{r.stageId&&<> · Stage <Copyable value={r.stageId}/></>}</strong>
     <span className="file-path"><Copyable value={r.source}/> → <Copyable value={r.target}/></span>
     {a?<><span className="relation-owner"><Clip text={a.title}/> · <Copyable value={a.id}/></span><ArtifactFacts artifact={a} members={declaredRepositoryIds(w.metadata)}/></>:<p className="warning">Related owner unavailable.</p>}
    </div>
    {a&&<button onClick={()=>explore(a)}>Explore {a.family}</button>}
   </li>;}):<li className="empty">No exact declared relations.</li>}</ul>
  </HudPanel>
  {selected.references.length>0&&<HudPanel id="references" title="Declared references" icon={Link2} aside={<Badge tone="muted">{selected.references.length} references</Badge>}>
   <ul className="bounded-list relation-list">{keyed(selected.references,r=>r.kind+'\u0000'+r.label+'\u0000'+(r.contentRef??'')).map(({key,item:r})=><li className="relation-row" key={key}>
    <Chip mono>{r.kind}</Chip>
    <div className="relation-main">{['project-file','note'].includes(r.kind)||w.artifacts.some(a=>a.id===r.label||a.path===r.label)||/^[^\s]+\/[^\s]+$/.test(r.label)?<Copyable value={r.label} className="catalog-title"/>:<Clip text={r.label} className="catalog-title"/>}<span className="muted">{r.sourceScope??'scope unavailable'}</span>{r.reason&&<p className="warning">{r.reason}</p>}</div>
    {r.artifactTarget&&<button onClick={()=>{const a=w.artifacts.find(a=>a.path===r.artifactTarget!.path&&a.family===r.artifactTarget!.family);if(a)explore(a);}}>Explore {r.artifactTarget.family}</button>}
    {r.repositoryTarget&&<button onClick={()=>navigate({...clearExploration,operation:'repository',...r.repositoryTarget})}>Read revision</button>}
    {r.contentRef&&<button onClick={()=>onRead({ref:r.contentRef!,label:r.label,type:r.kind,scope:r.sourceScope??'workspace',workspaceId:w.id})}>Read</button>}
   </li>)}</ul>
  </HudPanel>}
  {w.unresolved.filter(u=>owners.has(u.source)).length>0&&<HudPanel id="unresolved" title="Unresolved declared links" icon={AlertTriangle}>
   <ul className="bounded-list unresolved-list">{keyed(w.unresolved.filter(u=>u.source===selected.path),u=>u.source+'\u0000'+u.field+'\u0000'+u.targetId).map(({key,item:u})=><li key={key} className="warning"><AlertTriangle size={14} aria-hidden="true"/><span><span className="mono"><Copyable value={u.source}/> · {u.field} → <Copyable value={u.targetId}/></span>: {u.reason}</span></li>)}</ul>
  </HudPanel>}
 </div>;
}
