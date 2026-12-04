import * as z from 'zod/v4';
import {workspaceIdSchema} from './navigation.ts';
import type {ContentLink} from './contracts.ts';

const id=z.string().min(1).max(256).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
export const flowCoverageSchema=z.enum(['complete','partial','unloaded','unavailable']);
export type FlowCoverage=z.output<typeof flowCoverageSchema>;
export type FlowView='model'|'business'|'implementation';
export type FlowOperation='list'|'roots'|'children'|'neighbors'|'detail'|'subtree'|'reference'|'task-links'|'resolve-link'|'node-view';
export const FLOW_DEFAULTS={limit:50,depth:1,maxNodes:128,maxRelations:128,maxBytes:65536} as const;
export interface FlowLimits {max_nodes:number;max_relations:number;max_bytes:number}
export const flowQuerySchema=z.strictObject({
 workspaceId:workspaceIdSchema,sourceKind:z.enum(['semantic-model','specification']),sourceId:id.optional(),
 view:z.enum(['model','business','implementation']).optional(),operation:z.enum(['list','roots','children','neighbors','detail','subtree','reference','task-links','resolve-link','node-view']),
 nodeId:id.optional(),depth:z.number().int().min(0).max(64).optional(),limit:z.number().int().min(1).max(256).optional(),
 maxNodes:z.number().int().min(2).max(256).optional(),maxRelations:z.number().int().min(1).max(256).optional(),maxBytes:z.number().int().min(1024).max(262144).optional(),
 cursor:z.string().min(1).max(4096).optional(),referenceId:z.string().regex(/^[a-f0-9]{32}$/).optional(),
 linkId:z.string().min(1).max(4096).optional(),linkMode:z.enum(['direct','descendant']).optional(),
}).superRefine((q,ctx)=>{
 const invalid=(message:string)=>ctx.addIssue({code:'custom',message});
 if(q.sourceKind==='semantic-model'?(q.view!=='model'||q.sourceId!==undefined&&!/^model-/.test(q.sourceId)):(q.view==='model'||!q.sourceId||!/^spec-/.test(q.sourceId)))invalid('Source and view disagree');
 if(q.operation==='node-view'?q.view!==undefined:q.view===undefined)invalid('Only node-view omits view');
 if(['task-links','resolve-link','node-view'].includes(q.operation)&&q.sourceKind!=='specification')invalid('Specification required');
 if(q.operation==='list'&&(q.sourceKind!=='semantic-model'||q.sourceId||q.nodeId||q.cursor||q.depth||q.referenceId))invalid('List has no graph target');
 if(q.operation==='roots'&&(q.nodeId||q.referenceId))invalid('Roots has no node target');
 if(!['list','roots'].includes(q.operation)&&(!q.sourceId||!q.nodeId))invalid('Exact node required');
 if(q.operation==='reference'?!q.referenceId:q.referenceId!==undefined)invalid('Reference selector mismatch');
 if(q.operation==='resolve-link'?!q.linkId:q.linkId!==undefined)invalid('Link selector mismatch');
 if(q.linkMode!==undefined&&!['task-links','resolve-link'].includes(q.operation))invalid('Link mode requires task links');
 if(q.cursor!==undefined&&['detail','reference','resolve-link','node-view'].includes(q.operation))invalid('This operation has no continuation');
 if(q.depth!==undefined&&q.operation!=='subtree')invalid('Depth is only meaningful for subtree');
});
export type FlowQuery=z.output<typeof flowQuerySchema>;
export interface FlowEvidenceReference {type:string;id?:string;path?:string;relation?:string;bindings?:Record<string,string>}
export interface FlowBasis {kind:'authored'|'semantic-model'|'codegraph'|'implementation'|'runtime';availability:'available'|'partial'|'unavailable';summary:string;repository_ids:string[];model_id?:string;revision?:string;repository_revisions?:Record<string,string>;query?:string;references?:FlowEvidenceReference[]}
export interface FlowEvidence {reference:FlowEvidenceReference;role:'supporting'|'contradicting'|'context';summary?:string}
export interface FlowKnowledge extends FlowEvidence {classification:'authority'|'candidate'|'background'|'blocked';obligation_id?:string}
export const FLOW_OPTION_TENDENCIES=['fundamental','incremental-compromise','transitional-compromise','conservative-deferral','convenience-tradeoff'] as const;
export type FlowOptionTendency=(typeof FLOW_OPTION_TENDENCIES)[number];
export interface FlowAdvisedOptionObject {id?:string;label:string;tendency:FlowOptionTendency;summary:string;tradeoffs?:string;recommended?:boolean}
export type FlowAdvisedOption=string|FlowAdvisedOptionObject;
export type AdvisedOptionTendency=FlowOptionTendency;
export type AdvisedOptionObject=FlowAdvisedOptionObject;
export type AdvisedOption=FlowAdvisedOption;
export interface FlowQuestion {id:string;uncertainty:string;scope:string;source:string;blocking:boolean;required_resolution:string;advised_options:FlowAdvisedOption[];status?:string;resolved?:boolean;resolution?:string;decision_id?:string}
export function isFlowAdvisedOptionObject(value:unknown):value is FlowAdvisedOptionObject {
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const v=value as Record<string,unknown>;
 if(typeof v.label!=='string'||v.label.trim().length===0)return false;
 if(typeof v.summary!=='string'||v.summary.trim().length===0)return false;
 if(typeof v.tendency!=='string'||!(FLOW_OPTION_TENDENCIES as readonly string[]).includes(v.tendency))return false;
 if(v.id!==undefined&&(typeof v.id!=='string'||v.id.trim().length===0))return false;
 if(v.tradeoffs!==undefined&&(typeof v.tradeoffs!=='string'||v.tradeoffs.trim().length===0))return false;
 if(v.recommended!==undefined&&typeof v.recommended!=='boolean')return false;
 return true;
}
export interface FlowContext {
 evidence?:FlowEvidence[];knowledge?:FlowKnowledge[];references?:FlowEvidenceReference[];rationale?:string;alternatives?:string[];
 decisions?:{id:string;title:string;rationale:string;alternatives?:string[];obligation_ids?:string[];references?:FlowEvidenceReference[]}[];
 /** Kept string[] in task-3 so unmodified src/specFlowModel.ts:1032 compiles cleanly; use FlowAdvisedOption / FlowQuestion for DEC-7 typed options. */
 questions?:{id:string;uncertainty:string;scope:string;source:string;blocking:boolean;required_resolution:string;advised_options:string[];status?:string;resolved?:boolean;resolution?:string;decision_id?:string}[];
}
export interface FlowObligation {id:string;kind?:string;text?:string;path?:string;constraint?:string;context?:FlowContext}
export interface FlowNode {
 id:string;title:string;summary:string;repository_ids:string[];kind?:'repository'|'capability'|'component'|'group'|'behavior'|'action';parent_id?:string;
 entity_ref?:{model_id:string;node_id:string};semantic_state?:'authored-current'|'proposed';boundary?:boolean;
 inputs?:{description:string;from?:{node_id:string;output_id:string};obligation_ids?:string[]}[];
 outputs?:{id:string;description:string;obligation_ids?:string[]}[];context?:FlowContext;obligations?:FlowObligation[];obligation_ids?:string[];
 business_target_ids?:string[];gap_ids?:string[];source_refs?:{kind:'codegraph';repository_id:string;source_node_id:string;reference:FlowEvidenceReference}[];
}
export interface FlowRelation {id:string;source_id:string;target_id:string;kind:string;label?:string;condition?:string;obligation_ids?:string[];context?:FlowContext}
export interface FlowTarget {kind:'node'|'relation'|'subflow';ids:string[]}
export interface FlowObservation {id:string;targets:FlowTarget[];statement:string;basis:FlowBasis}
export interface FlowGap {id:string;kind:'behavior-correction'|'redundancy-reduction'|'node-or-branch-addition';targets:FlowTarget[];summary:string;observation_ids?:string[];obligation_ids?:string[]}
export interface FlowTaskReference {artifact:FlowEvidenceReference;step_id?:string}
export interface FlowTaskLink {link_id:string;node_id:string;reference:FlowTaskReference}
export interface FlowTaskLinks {mode:'direct'|'descendant';entries:FlowTaskLink[]}
export interface FlowDiagnostic {code:'semantic.cursor'|'semantic.scope'|'semantic.source-changed'|'semantic.source-invalid'|'semantic.not-found'|'semantic.node-view-ambiguous'|'semantic.item-too-large'|'semantic.index-unavailable'|'semantic.link-unavailable'|'semantic.work-limit';message:string;retryable:boolean}
export interface FlowProjection {
 artifact_type:'semantic-projection';schema_version:2;generation:string;limits:FlowLimits;
 scope:{workspace_id:string;source_kind:'semantic-model'|'specification';source_id?:string;view:FlowView;operation:Exclude<FlowOperation,'list'|'reference'>;node_id?:string;depth?:number;limit?:number;cursor?:string;link_id?:string;link_mode?:'direct'|'descendant'};
 basis:FlowBasis;nodes:FlowNode[];relations:FlowRelation[];coverage:Record<'observations'|'children'|'relations'|'tasks',FlowCoverage>;
 selected_detail?:FlowNode;observations?:FlowObservation[];gaps?:FlowGap[];global_authority?:FlowObligation[];
 task_links?:FlowTaskLinks;resolved_link?:{link_id:string;reference:FlowTaskReference};node_view?:{node_id:string;view:'business'|'implementation'};diagnostic?:FlowDiagnostic;
 cross_view_links?:{source_view:'business'|'implementation';source_node_id:string;target_view:'business'|'implementation';target_node_id:string;gap_id?:string}[];
 next_cursor?:string;
}
export interface FlowReference {id:string;label:string;role:'evidence'|'task'|'output';reference?:FlowEvidenceReference;stepId?:string;output?:{node_id:string;output_id:string}}
export interface FlowModelSummary {id:string;title:string;summary?:string}
export interface FlowFreshnessRepo {repositoryId:string;basisRevision?:string;headRevision?:string;state:'current'|'behind'|'unavailable';reason?:string}
export interface FlowFreshness {state:'current'|'behind'|'unavailable';behindCount:number;repositories:FlowFreshnessRepo[]}
export interface FlowData {projection?:FlowProjection;models?:FlowModelSummary[];references?:FlowReference[];reference?:ContentLink;destination?:{view:FlowView;nodeId:string;outputId?:string};freshness?:FlowFreshness}

/** Transport identity checks supplement the core's canonical schema validation. */
export function assertFlowScope(p:FlowProjection,q:FlowQuery):void {
 if(!p||p.artifact_type!=='semantic-projection'||p.schema_version!==2||!p.generation||!p.scope||p.scope.workspace_id!==q.workspaceId||p.scope.source_kind!==q.sourceKind||(q.operation==='node-view'?!['business','implementation'].includes(p.scope.view):p.scope.view!==q.view)||p.scope.source_id!==q.sourceId||p.scope.operation!==(q.operation==='reference'?'detail':q.operation)||p.scope.node_id!==q.nodeId||!Array.isArray(p.nodes)||!Array.isArray(p.relations))throw Error('FLOW_UNAVAILABLE');
 const ids=new Set(p.nodes.map(n=>n.id));if(ids.size!==p.nodes.length||new Set(p.relations.map(r=>r.id)).size!==p.relations.length||p.relations.some(r=>!ids.has(r.source_id)||!ids.has(r.target_id))||p.selected_detail&&p.selected_detail.id!==q.nodeId)throw Error('FLOW_UNAVAILABLE');
 const limits=flowLimits(q);
 if(!p.limits||Object.entries(limits).some(([key,value])=>p.limits[key as keyof FlowLimits]!==value)||p.nodes.length>limits.max_nodes||p.relations.length>limits.max_relations)throw Error('FLOW_UNAVAILABLE');
 if(p.node_view&&(p.node_view.node_id!==q.nodeId||p.node_view.view!==p.scope.view)||p.resolved_link&&p.resolved_link.link_id!==q.linkId||p.task_links&&(p.task_links.mode!==(q.linkMode??'direct')||p.task_links.entries.length>(q.limit??FLOW_DEFAULTS.limit)))throw Error('FLOW_UNAVAILABLE');
 if(p.scope.link_id!==undefined&&p.scope.link_id!==q.linkId||p.scope.link_mode!==undefined&&p.scope.link_mode!==(q.linkMode??'direct'))throw Error('FLOW_UNAVAILABLE');
 if(p.scope.cursor!==undefined&&p.scope.cursor!==q.cursor||p.scope.depth!==undefined&&q.depth!==undefined&&p.scope.depth!==q.depth||p.scope.limit!==undefined&&q.limit!==undefined&&p.scope.limit!==q.limit||q.limit!==undefined&&p.nodes.filter(n=>!n.boundary).length>q.limit)throw Error('FLOW_UNAVAILABLE');
}
export function flowLimits(q:Pick<FlowQuery,'maxNodes'|'maxRelations'|'maxBytes'>):FlowLimits{return {max_nodes:q.maxNodes??FLOW_DEFAULTS.maxNodes,max_relations:q.maxRelations??FLOW_DEFAULTS.maxRelations,max_bytes:q.maxBytes??FLOW_DEFAULTS.maxBytes}}
