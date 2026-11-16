export type Availability = 'available' | 'unavailable';
export interface Diagnostic { code: string; message: string; source?: string }
export interface Content { title: string; text: string; kind: 'artifact' | 'note' | 'project-file' | 'rule'; path?: string; repositoryId?: string; historyAvailable?: boolean; links?: ContentLink[]; description?:string; metadata?:Record<string,unknown> }
export interface Reference { label: string; kind: string; sourceScope?:string; contentRef?: string; reason?: string;artifactTarget?:{path:string;family:string};repositoryTarget?:{repositoryId:string;path:string;commit:string} }
export interface Artifact { recordKey?:string; id: string; family: string; artifactType: string; title: string; schemaVersion: number; status: string | null; lifecycle: string; path: string; contentRef?: string; data: Record<string,unknown>; references: Reference[] }
export interface Relationship { source: string; target: string; field: string; stageId?: string }
export interface Unresolved { source: string; field: string; targetId: string; reason: string }
export interface Rule { id:string;scope:'toolkit'|'global'|'workspace';workspaceId?:string;path:string;status:string|null;appliesWhen:unknown;metadata:Record<string,unknown>;contentRef?:string;diagnostics:string[] }
export interface Defect { id:string;status:string|null;lifecycle?:string;severity:string|null;deviation:string|null;action:string|null;path?:string;contentRef?:string }
export interface Note { id:string;title:string;path:string;status:string|null;tags:string[];relations:{target:string;type:string}[];contentRef?:string;metadata:Record<string,unknown> }
export interface Repository { id:string;available:boolean;reason?:string;branch?:string;head?:string;dirty?:boolean;latestCommit?:{id:string;date:string;subject:string;repositoryId:string} }
export interface SpecificationCounts { active:number;archived:number;superseded:number;total:number }
export interface ActivityRoot { id:string;title:string;family:'specification'|'outline-specification'|'task-plan';status:string|null;lifecycle:string;path:string;startDate:string;endDate:string;sourceSpecId?:string|null }
export interface Workspace { id:string;slug:string;available:boolean;reason?:string;projection?:import('./observation.ts').ProjectionKind;indexedActivityAt?:string;metadata:Record<string,unknown>;repositories:Repository[];specifications:Artifact[];activityRoots?:ActivityRoot[];artifacts:Artifact[];relationships:Relationship[];unresolved:Unresolved[];timelines:TimelinePlan[];planning?:PlanningProjection;notes:Note[];rules:Rule[];counts:{specifications:number|null;notes:number|null;rules:number|null;credentials:number|null};specificationCounts:SpecificationCounts|null;latestSpec:Artifact|null;latestCommit:Repository['latestCommit']|null;activity:{date:string;count:number}[];credentials:{state:Availability;reason:string;entries:Record<string,unknown>[];generatedAt?:string};diagnostics:Diagnostic[] }
export interface InvocationRange { from:string;to:string }
/** `activity` always covers the full retained window; the other sections follow `range` (null = full window). */
export interface Invocations { state:Availability;reason?:string;window:{from:string|null;to:string|null};range:InvocationRange|null;activity:{date:string;count:number}[];overall:{samples:number;medianMs:number|null};frequency:{surface:string;command:string;count:number}[];latency:{command:string;samples:number;medianMs:number|null}[];failures:{surface:string;command:string;time:string;code:string|null;message:string|null}[];aggregation:string }
export interface Snapshot { revision:string;capturedAt:string;request?:import('./observation.ts').BrowserObservation;workspaces:Workspace[];rules:Rule[];defects:Defect[];invocations:Invocations;contracts:{catalog:string;families:{family:string;schema:string}[]};diagnostics:Diagnostic[] }
export interface Session { authenticated:boolean;username?:string;setupRequired:boolean }
export interface Preferences { workspaceId?:string;operation?:string }
export interface RecordedTimestamp { value:string; field:string; meaning:string; source:string; precision:'date'|'second'|'millisecond'; timezone:string|null }
export interface ExecutionInterval { taskId:string; planId:string; source:string; start:RecordedTimestamp; end:RecordedTimestamp|null; completeness:'complete'|'partial' }
export interface TaskTiming { state:'available'|'partial'|'unavailable'; totalMs:number|null; basis:string; intervals:ExecutionInterval[]; timestamps:RecordedTimestamp[]; sources:string[] }
export interface TaskItem { id:string; label:string; type:string; sourceScope:string; path:string; availability:Availability; contentRef?:string; reason?:string }
export interface TaskCategory { kind:'artifacts'|'knowledge'|'project-files'; items:TaskItem[] }
export interface TimelineTask { repositoryIds?:string[]; id:string; path:string; planId:string; phaseId:string; title:string; purpose:string; status:string|null; order:number; timing:TaskTiming;elapsedEstimate?:ElapsedEstimate; categories:TaskCategory[] }
export interface TimelinePhase { id:string; path:string; title:string; status:string|null; order:number; tasks:TimelineTask[] }
export interface TimelinePlan { id:string; path:string; specificationId:string; title:string; status:string|null; ordering:'canonical'; phases:TimelinePhase[] }
export interface GitCommit { id:string; date:string; subject:string }
export interface GitHistory { state:Availability; reason?:string; repositoryId:string; path:string; commits:GitCommit[] }
export interface GitRevision { state:Availability; reason?:string; repositoryId:string; path:string; commit:string|null; text:string|null }
export interface GitDiff { state:Availability; reason?:string; repositoryId:string; path:string; from:string|null; to:string|null; original:string|null; modified:string|null }

export interface ContentLink {label:string;workspaceId:string;contentRef?:string;recordKey?:string;reason?:string}
export interface ElapsedEstimate {state:Availability;totalMs:number|null;endpoints:{startedAt:string;acceptedAt:string}|null;basis:string;sources:string[];reason?:string}
export interface Observation<T> {state:Availability|'empty';provenance:Record<string,unknown>;reason?:string;data:T}
export interface BoundedPage {limit?:number;cursor?:string}
export type { RepositoryQuery, RepositoryData, RepositorySummary, RepositoryInventory, RepositoryItem, RepositoryCheckout, RepositoryLog, CommitDetail, RepositoryTree, RepositoryBlob } from './repository.ts';
export type RecordCollection = 'specifications'|'artifacts'|'notes'|'rules'|'defects'|'credentials';
export interface TypedPlanningReference {type:string;id:string;bindings?:Record<string,string>}
export interface PlanningProgress {acceptedResults:Artifact[];closures:Artifact[];currentAmendment:boolean|null;unresolved?:Unresolved[]}
export interface PlanningLink {relation?:string;reference:TypedPlanningReference;workspaceId:string;state:Availability;reason?:string;contentRef?:string;recordKey?:string;artifact?:Artifact;progress:PlanningProgress}
export interface PlanningRecord {artifact:Artifact;recordKey?:string;links:PlanningLink[];members:PlanningLink[]}
export interface PlanningProjection {agendas:PlanningRecord[];sprints:PlanningRecord[]}
export interface SprintPolicyScope {present:boolean;enabled:boolean;valid:boolean;diagnostics:Diagnostic[]}
export interface SprintPolicy {enabled:boolean;valid:boolean;global:SprintPolicyScope;workspace:SprintPolicyScope;diagnostics:Diagnostic[]}
export type SprintHistoryTarget = {type:'workspace'}|{type:'artifact';reference:TypedPlanningReference}|{type:'stage';outline:TypedPlanningReference;stage_id:string}|{type:'activity';key:string;label?:string};
export interface SprintEntry {schema_version:1;id:string;workspace_id:string;recorded_at:string;kind:'comment'|'summary'|'progress';text:string;target:SprintHistoryTarget;sprint_id?:string;author?:{role:'user'|'agent';label?:string};observed_at?:string;display_status?:string;references?:TypedPlanningReference[];links?:PlanningLink[]}
export interface SprintHistoryPage {entries:SprintEntry[];count:number;total:number;next_cursor:string|null;range:{first_recorded_at:string|null;last_recorded_at:string|null};retention:Record<string,number>;partial_history:boolean;limitations:string[];effective_policy:SprintPolicy;diagnostics:Diagnostic[];reference_observations?:unknown[]}
export interface SprintHistoryQuery {recordKey?:string;stageId?:string;activityKey?:string;sprintId?:string;limit?:number;cursor?:string}
