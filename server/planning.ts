import type {Artifact,Note,PlanningLink,PlanningProgress,PlanningProjection,TypedPlanningReference,Relationship,Unresolved} from '../shared/contracts.ts';
import type {Catalog} from './orchestration.ts';
import {evidenceLinks,type AdmittedReference} from './references.ts';

export function planningProgress(target:Artifact|undefined,artifacts:readonly Artifact[],relationships:readonly Relationship[],unresolved:readonly Unresolved[]=[]):PlanningProgress {
 if(!target)return {acceptedResults:[],closures:[],currentAmendment:null};
 const selected=new Set([target.path]);
 // Follow only exact already-resolved canonical child-to-parent edges.
 for(let depth=0;depth<4;depth++)for(const r of relationships)if(['source_spec_id','plan_id','phase_id','task_id'].includes(r.field)&&selected.has(r.target))selected.add(r.source);
 if(target.family==='outline-specification')for(const r of relationships)if(r.source===target.path&&(r.field==='stages.specification_id'||r.field==='stages.task_plan_id')){
  selected.add(r.target);for(let depth=0;depth<4;depth++)for(const p of relationships)if(['source_spec_id','plan_id','phase_id','task_id'].includes(p.field)&&selected.has(p.target))selected.add(p.source);
 }
 const acceptedResults=artifacts.filter(a=>a.family==='accepted-task-result'&&selected.has(a.path));
 const closures=artifacts.filter(a=>a.family==='final-workflow-review'&&selected.has(a.path)&&a.data.verdict==='accept');
 // A retained acceptance record is a historical fact even when the current task
 // has moved. The public read API does not expose current authority equivalence;
 // unknown stays null rather than being inferred from authored task status.
 const currentAmendment=null;
 return {acceptedResults:[...acceptedResults],closures:[...closures],currentAmendment,unresolved:unresolved.filter(r=>selected.has(r.source))};
}
export function planningLink(reference:unknown,workspaceId:string,catalog:Catalog|undefined,artifacts:readonly Artifact[],notes:readonly Note[],relationships:readonly Relationship[],admitted:readonly AdmittedReference[],unresolved:readonly Unresolved[]=[]):PlanningLink {
 const row=reference&&typeof reference==='object'&&!Array.isArray(reference)?reference as Record<string,unknown>:{};
 const ref:TypedPlanningReference={type:typeof row.type==='string'?row.type:'unknown',id:typeof row.id==='string'?row.id:'unavailable',...(row.bindings&&typeof row.bindings==='object'?{bindings:row.bindings as Record<string,string>}:{})};
 const link=evidenceLinks({schema_version:2,evidence:[{...row,relation:'observes'}]},workspaceId,catalog,artifacts,notes,admitted,[])[0];
 const artifact=link?.contentRef?artifacts.find(a=>a.contentRef===link.contentRef):undefined;
 return {reference:ref,workspaceId,state:link?.contentRef?'available':'unavailable',...(link?.contentRef?{contentRef:link.contentRef}:{}),...(link?.recordKey?{recordKey:link.recordKey}:{}),...(artifact?{artifact}:{}),...(!link?.contentRef?{reason:link?.reason??'Invalid planning reference'}:{}),progress:planningProgress(artifact,artifacts,relationships,unresolved)};
}
export function buildPlanning(workspaceId:string,catalog:Catalog|undefined,artifacts:readonly Artifact[],notes:readonly Note[],relationships:readonly Relationship[],admitted:readonly AdmittedReference[]=artifacts.map(a=>({path:a.path,contentRef:a.contentRef})),unresolved:readonly Unresolved[]=[]):PlanningProjection {
 const record=(artifact:Artifact)=>({artifact,recordKey:admitted.find(a=>a.path===artifact.path)?.recordKey,links:(Array.isArray(artifact.data.links)?artifact.data.links:[]).map(ref=>{const {relation,...identity}=ref;return {...planningLink(identity,workspaceId,catalog,artifacts,notes,relationships,admitted,unresolved),...(typeof relation==='string'?{relation}:{})}}),members:(Array.isArray(artifact.data.members)?artifact.data.members:[]).map(ref=>planningLink(ref,workspaceId,catalog,artifacts,notes,relationships,admitted,unresolved))});
 return {agendas:artifacts.filter(a=>a.family==='agenda').map(record),sprints:artifacts.filter(a=>a.family==='sprint').map(record)};
}
