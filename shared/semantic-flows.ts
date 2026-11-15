import * as z from 'zod/v4';
import {workspaceIdSchema} from './navigation.ts';
import type {ContentLink} from './contracts.ts';

const id=z.string().min(1).max(256).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
export const flowCoverageSchema=z.enum(['complete','partial','unloaded','unavailable']);
export type FlowCoverage=z.output<typeof flowCoverageSchema>;
export type FlowView='model'|'business'|'implementation';
export type FlowOperation='list'|'roots'|'children'|'neighbors'|'detail'|'subtree'|'reference';
export const flowQuerySchema=z.strictObject({
 workspaceId:workspaceIdSchema,sourceKind:z.enum(['semantic-model','specification']),sourceId:id.optional(),
 view:z.enum(['model','business','implementation']),operation:z.enum(['list','roots','children','neighbors','detail','subtree','reference']),
 nodeId:id.optional(),depth:z.number().int().min(0).max(10).optional(),limit:z.number().int().min(1).max(100).optional(),
 cursor:z.string().min(1).max(4096).optional(),referenceId:z.string().regex(/^[a-f0-9]{32}$/).optional(),
}).superRefine((q,ctx)=>{
 const invalid=(message:string)=>ctx.addIssue({code:'custom',message});
 if(q.sourceKind==='semantic-model'?(q.view!=='model'||q.sourceId!==undefined&&!/^model-/.test(q.sourceId)):(q.view==='model'||!q.sourceId||!/^spec-/.test(q.sourceId)))invalid('Source and view disagree');
 if(q.operation==='list'&&(q.sourceKind!=='semantic-model'||q.sourceId||q.nodeId||q.cursor||q.depth||q.referenceId))invalid('List has no graph target');
 if(q.operation==='roots'&&(q.nodeId||q.referenceId))invalid('Roots has no node target');
 if(!['list','roots'].includes(q.operation)&&(!q.sourceId||!q.nodeId))invalid('Exact node required');
 if(q.operation==='reference'?!q.referenceId:q.referenceId!==undefined)invalid('Reference selector mismatch');
 if(q.depth!==undefined&&q.operation!=='subtree')invalid('Depth is only meaningful for subtree');
});
export type FlowQuery=z.output<typeof flowQuerySchema>;
export interface FlowEvidenceReference {type:string;id?:string;path?:string;relation?:string;bindings?:Record<string,string>}
export interface FlowBasis {kind:'authored'|'semantic-model'|'codegraph'|'implementation'|'runtime';availability:'available'|'partial'|'unavailable';summary:string;repository_ids:string[];model_id?:string;revision?:string;query?:string;references?:FlowEvidenceReference[]}
export interface FlowEvidence {reference:FlowEvidenceReference;role:'supporting'|'contradicting'|'context';summary?:string}
export interface FlowKnowledge extends FlowEvidence {classification:'authority'|'candidate'|'background'|'blocked';obligation_id?:string}
export interface FlowContext {
 evidence?:FlowEvidence[];knowledge?:FlowKnowledge[];references?:FlowEvidenceReference[];rationale?:string;alternatives?:string[];
 decisions?:{id:string;title:string;rationale:string;alternatives?:string[];obligation_ids?:string[];references?:FlowEvidenceReference[]}[];
 questions?:{id:string;uncertainty:string;scope:string;source:string;blocking:boolean;required_resolution:string;advised_options:string[]}[];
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
export interface FlowTaskMap {source_spec_id:string;coverage:FlowCoverage;entries:{node_id:string;direct:FlowTaskReference[];descendant:FlowTaskReference[]}[]}
export interface FlowProjection {
 artifact_type:'semantic-projection';schema_version:1;
 scope:{workspace_id:string;source_kind:'semantic-model'|'specification';source_id?:string;view:FlowView;operation:Exclude<FlowOperation,'list'|'reference'>;node_id?:string;depth?:number;limit?:number;cursor?:string};
 basis:FlowBasis;nodes:FlowNode[];relations:FlowRelation[];coverage:Record<'observations'|'children'|'relations'|'tasks',FlowCoverage>;
 selected_detail?:FlowNode;observations?:FlowObservation[];gaps?:FlowGap[];global_authority?:FlowObligation[];task_map?:FlowTaskMap;
 cross_view_links?:{source_view:'business'|'implementation';source_node_id:string;target_view:'business'|'implementation';target_node_id:string;gap_id?:string}[];
 next_cursor?:string;
}
export interface FlowReference {id:string;label:string;role:'evidence'|'task'|'output';reference?:FlowEvidenceReference;stepId?:string;output?:{node_id:string;output_id:string}}
export interface FlowModelSummary {id:string;title:string;summary?:string}
export interface FlowData {projection?:FlowProjection;models?:FlowModelSummary[];references?:FlowReference[];reference?:ContentLink;destination?:{view:FlowView;nodeId:string;outputId?:string}}

/** Transport identity checks supplement the core's canonical schema validation. */
export function assertFlowScope(p:FlowProjection,q:FlowQuery):void {
 if(!p||p.artifact_type!=='semantic-projection'||p.schema_version!==1||!p.scope||p.scope.workspace_id!==q.workspaceId||p.scope.source_kind!==q.sourceKind||p.scope.view!==q.view||p.scope.source_id!==q.sourceId||p.scope.operation!==(q.operation==='reference'?'detail':q.operation)||p.scope.node_id!==q.nodeId||!Array.isArray(p.nodes)||!Array.isArray(p.relations))throw Error('FLOW_UNAVAILABLE');
 const ids=new Set(p.nodes.map(n=>n.id));if(ids.size!==p.nodes.length||p.relations.some(r=>!ids.has(r.source_id)||!ids.has(r.target_id))||p.selected_detail&&p.selected_detail.id!==q.nodeId||p.task_map&&p.task_map.source_spec_id!==q.sourceId)throw Error('FLOW_UNAVAILABLE');
 if(p.scope.cursor!==undefined&&p.scope.cursor!==q.cursor||p.scope.depth!==undefined&&q.depth!==undefined&&p.scope.depth!==q.depth||p.scope.limit!==undefined&&q.limit!==undefined&&p.scope.limit!==q.limit||q.limit!==undefined&&p.nodes.filter(n=>!n.boundary).length>q.limit)throw Error('FLOW_UNAVAILABLE');
}
