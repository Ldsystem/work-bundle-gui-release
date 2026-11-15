import {X} from 'lucide-react';
import type {FlowProjection,FlowReference,FlowView} from '../../../shared/semantic-flows.ts';
import {Copyable} from '../viz/Copy.tsx';
import {AdmittedMarkdown} from '../ReadOnlyViewer.tsx';

interface Props {projection:FlowProjection;references:FlowReference[];taskPage?:FlowProjection|null;taskBusy?:boolean;taskError?:string;onTasks:(mode:'direct'|'descendant',more?:boolean)=>void;onTask:(id:string)=>void;busy?:boolean;highlight?:{nodeId:string;outputId:string};onFollow:(id:string)=>void;onBrowse:(id:string)=>void;onSelect:(id:string)=>void;onView:(view:FlowView,nodeId:string)=>void;onEntity:(modelId:string,nodeId:string)=>void;onClose?:()=>void}
const markdown=(text:string)=><AdmittedMarkdown content={{title:'Context',kind:'artifact',text}}/>;
export function SemanticFlowDetail({projection:p,references,taskPage,taskBusy,taskError,onTasks,onTask,busy,highlight,onFollow,onBrowse,onSelect,onView,onEntity,onClose}:Props){
 const node=p.selected_detail;if(!node)return null;
 const context=node.context;
 const label=p.scope.view==='model'?'Authored responsibility':p.scope.view==='business'?'Expected behavior':'Proposed approach';
 const parentTitle=node.parent_id?(p.nodes.find(n=>n.id===node.parent_id)?.title??node.parent_id):'';
 const follow=(reference:unknown)=>{const found=references.find(r=>JSON.stringify(r.reference)===JSON.stringify(reference));return found?<button disabled={busy} onClick={()=>onFollow(found.id)}>Open reference</button>:null;};
 return <section className="flow-detail hud-panel" aria-label={'Details for '+node.title} aria-busy={busy}>
  <header className="flow-detail-head"><div><span className="muted">{label}</span><h2>{node.title}</h2><Copyable value={node.id} className="record-id" label="Copy semantic node ID"/></div><div className="flow-detail-actions"><button type="button" onClick={()=>onBrowse(node.id)}>Browse children</button>{onClose&&<button type="button" className="icon-button" aria-label="Close node details" title="Close details" onClick={onClose}><X size={15} aria-hidden="true"/></button>}</div></header>
  <div className="flow-detail-body">
   <p>{node.summary}</p>
   {node.semantic_state==='proposed'&&<span className="badge tone-amber">Proposed</span>}
   {!!node.repository_ids.length&&<div className="flow-repositories" aria-label="Involved repositories">{node.repository_ids.map(id=><Copyable key={id} value={id} className="chip mono" label="Copy repository ID"/>)}</div>}
   {node.parent_id&&<p className="flow-parent">Within <button className="link-button" onClick={()=>onSelect(node.parent_id!)}>{parentTitle}</button></p>}
   {node.entity_ref&&<button className="link-button" onClick={()=>onEntity(node.entity_ref!.model_id,node.entity_ref!.node_id)}>View authored component</button>}
   {(node.inputs?.length||node.outputs?.length)?<div className="flow-io">
    {!!node.inputs?.length&&<section><h3>Inputs</h3><ul>{node.inputs.map((input,i)=><li key={i}><p>{input.description}</p>{input.from&&<button className="link-button mono" disabled={busy||!references.some(r=>r.output?.node_id===input.from!.node_id&&r.output.output_id===input.from!.output_id)} onClick={()=>{const ref=references.find(r=>r.output?.node_id===input.from!.node_id&&r.output.output_id===input.from!.output_id);if(ref)onFollow(ref.id)}}>{input.from.node_id} / {input.from.output_id}</button>}{!!input.obligation_ids?.length&&<small>{input.obligation_ids.join(', ')}</small>}</li>)}</ul></section>}
    {!!node.outputs?.length&&<section><h3>Expected outputs</h3><ul>{node.outputs.map(output=><li className={highlight?.nodeId===node.id&&highlight.outputId===output.id?'is-highlighted':undefined} key={output.id}><Copyable value={output.id} className="mono"/><p>{output.description}</p>{!!output.obligation_ids?.length&&<small>{output.obligation_ids.join(', ')}</small>}</li>)}</ul></section>}
   </div>:null}
   {!!p.observations?.length&&<section><h3>Observed behavior</h3>{p.observations.map(o=><article className="flow-observation" key={o.id}><p>{o.statement}</p><p className="muted">{o.basis.summary}</p><small>{o.basis.kind} · {o.basis.availability}{o.basis.revision?' · '+o.basis.revision:''}</small>{o.basis.references?.map((ref,i)=><div key={i}>{follow(ref)}</div>)}</article>)}</section>}
   {p.coverage.observations!=='complete'&&<p className="flow-coverage muted">Observations: {p.coverage.observations}</p>}
   {!!p.gaps?.length&&<section><h3>Assessed gaps</h3>{p.gaps.map(g=><article className="flow-gap" key={g.id}><span className="badge tone-amber">{g.kind.replaceAll('-',' ')}</span><p>{g.summary}</p><small>{g.targets.map(t=>t.kind+': '+t.ids.join(', ')).join('; ')}</small></article>)}</section>}
   {!!p.cross_view_links?.length&&<section><h3>{p.scope.view==='business'?'Related approach':'Business targets'}</h3><div className="flow-cross-links">{p.cross_view_links.filter(l=>l.source_node_id===node.id).map((link,i)=><button key={i} onClick={()=>onView(link.target_view,link.target_node_id)}>{link.target_node_id}{link.gap_id&&<small>{link.gap_id}</small>}</button>)}</div></section>}
   {context&&<>
    {context.rationale&&<section><h3>Rationale</h3>{markdown(context.rationale)}</section>}
    {!!context.alternatives?.length&&<section><h3>Alternatives considered</h3><ul>{context.alternatives.map((alternative,i)=><li key={i}>{alternative}</li>)}</ul></section>}
    {!!context.references?.length&&<section><h3>Context references</h3>{context.references.map((ref,i)=><div className="flow-context" key={i}><span>{ref.type}: {ref.id??ref.path}</span>{follow(ref)}</div>)}</section>}
    {!!context.evidence?.length&&<section><h3>Evidence</h3>{context.evidence.map((e,i)=><article className="flow-context" key={i}><span className="chip">{e.role}</span>{e.summary&&markdown(e.summary)}{follow(e.reference)}</article>)}</section>}
    {!!context.knowledge?.length&&<section><h3>Knowledge</h3>{context.knowledge.map((k,i)=><article className="flow-context" key={i}><span className="chip">{k.classification}</span> <span className="chip">{k.role}</span>{k.obligation_id&&<small>{k.obligation_id}</small>}{k.summary&&markdown(k.summary)}{follow(k.reference)}</article>)}</section>}
    {!!context.decisions?.length&&<section><h3>Decisions</h3>{context.decisions.map(d=><article className="flow-context" key={d.id}><h4>{d.title}</h4>{markdown(d.rationale)}{d.alternatives?.length?<details><summary>Alternatives</summary><ul>{d.alternatives.map((a,i)=><li key={i}>{a}</li>)}</ul></details>:null}{d.references?.map((ref,i)=><div key={i}>{follow(ref)}</div>)}</article>)}</section>}
    {!!context.questions?.length&&<section><h3>Open questions</h3>{context.questions.map(q=><article className="flow-context" key={q.id}><h4>{q.uncertainty}</h4><p>{q.required_resolution}</p><small>{q.scope}{q.blocking?' · Blocking':''}</small>{!!q.advised_options.length&&<ul>{q.advised_options.map((o,i)=><li key={i}>{o}</li>)}</ul>}</article>)}</section>}
   </>}
   {!!node.source_refs?.length&&<section><h3>Captured source</h3>{node.source_refs.map((ref,i)=><div className="flow-context" key={i}><Copyable value={ref.source_node_id} className="mono"/><small>{ref.repository_id} · CodeGraph</small>{follow(ref.reference)}</div>)}</section>}
   {p.scope.source_kind==='specification'&&<section className="flow-related-work" aria-busy={taskBusy}><h3>Related work</h3>
    <div className="segmented" aria-label="Task link scope">{(['direct','descendant'] as const).map(mode=><button key={mode} disabled={taskBusy} aria-pressed={taskPage?.task_links?.mode===mode} onClick={()=>onTasks(mode)}>{mode==='direct'?'Direct links':'Descendant links'}</button>)}</div>
    {taskError&&<p className="flow-message warning" role="alert">{taskError}</p>}
    <small>Task links: {taskBusy?'loading':taskPage?.coverage.tasks??'unloaded'}</small>
    {taskPage?.task_links?.entries.length?<ul>{taskPage.task_links.entries.map(link=><li key={link.link_id}><button className="link-button" disabled={busy||taskBusy} onClick={()=>onTask(link.link_id)}>{link.reference.artifact.id}{link.reference.step_id?' / '+link.reference.step_id:''}</button>{taskPage.task_links!.mode==='descendant'&&<small>{link.node_id}</small>}</li>)}</ul>:<p className="muted">{taskPage?.coverage.tasks==='complete'?'No task links are declared in this scope.':taskPage?.coverage.tasks==='unavailable'?'Task links are unavailable.':'Select a link scope to load related work.'}</p>}
    {taskPage?.next_cursor&&<button disabled={taskBusy} onClick={()=>onTasks(taskPage.task_links!.mode,true)}>Load more task links</button>}
   </section>}
   {(p.global_authority?.length||node.obligations?.length||node.obligation_ids?.length)?<details className="flow-authority"><summary>Applicable obligations</summary>{!!node.obligation_ids?.length&&<p className="mono">{node.obligation_ids.join(', ')}</p>}{[...p.global_authority??[],...node.obligations??[]].map(a=><article key={a.id}><Copyable value={a.id} className="mono"/><p>{a.text??a.constraint}</p></article>)}</details>:null}
  </div>
 </section>;
}
