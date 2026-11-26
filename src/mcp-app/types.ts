/**
 * Shared non-secret data contracts between WorkBundle GUI MCP server (server/mcp-app*.ts)
 * and the self-contained SEP-1865 MCP App iframe bundle (src/mcp-app/*).
 */

export type LifecycleStage =
  | 'drafting'
  | 'settled'
  | 'executing'
  | 'reviewing'
  | 'accepted'
  | 'blocked'
  | 'archived';

export type PresentationCardTab = 'activity' | 'overview' | 'flows' | 'questions' | 'timeline';

export type BadgeTone = 'cyan' | 'blue' | 'green' | 'amber' | 'red' | 'purple' | 'muted';

export interface PresentationCardBadge {
  label: string;
  tone?: BadgeTone;
}

export interface PresentationCardMetric {
  label: string;
  value: string | number;
}

export interface PresentationCardHighlight {
  label: string;
  detail?: string;
  status?: string;
}

export interface PresentationCardStageCounts {
  total: number;
  planned: number;
  inProgress: number;
  completed: number;
  blocked: number;
  accepted: number;
}

export interface WorkspaceSummaryItem {
  workspaceId: string;
  slug: string;
  state: 'available' | 'unavailable';
  reason?: string;
  specsCount?: number;
  notesCount?: number;
  rulesCount?: number;
  inFlightCount?: number;
  blockingCount?: number;
}

export interface AttentionItemSummary {
  id: string;
  title: string;
  family: string;
  stage: LifecycleStage;
  status?: string | null;
  path?: string;
  recordKey?: string;
  planId?: string | null;
  activeTaskId?: string | null;
  blockingOpenQuestions: number;
  stageCounts: PresentationCardStageCounts;
  reason: string;
  lastUpdated?: string | null;
}

export interface RecentOutcomeSummary {
  id: string;
  family: string;
  title: string;
  planId?: string | null;
  taskId?: string | null;
  verdictOrStatus: string | null;
  recordedAt: string | null;
  recordKey?: string;
}

export interface GlobalLifecycleState {
  workspaceId?: string;
  workspaceSlug?: string;
  primarySpecId?: string;
  primarySpecRecordKey?: string;
  primarySpecTitle?: string;
  primarySpecFamily?: string;
  stage?: LifecycleStage;
  specStatus?: string | null;
  planId?: string | null;
  planStatus?: string | null;
  activePhaseId?: string | null;
  activePhaseTitle?: string | null;
  activeTaskId?: string | null;
  activeTaskTitle?: string | null;
  blockingOpenQuestions: number;
  blockedTasksCount: number;
  reviewingCount: number;
  inFlightCount: number;
  activeTaskPlansCount: number;
  blockedTaskIds?: string[];
  reviewTaskIds?: string[];
  stageCounts?: PresentationCardStageCounts;
  activeOwner?: string | null;
  amendmentDivergence?: boolean | null;
  lastUpdated?: string | null;
  source?: string;
  workspaces?: WorkspaceSummaryItem[];
  attentionItems?: AttentionItemSummary[];
  recentOutcomes?: RecentOutcomeSummary[];
}

export interface ObligationItem {
  id: string;
  kind: 'requirement' | 'interface' | 'constraint' | 'acceptance' | 'validation' | 'other';
  rawKind?: string;
  title?: string;
  status?: string;
  severity?: string;
  text: string;
  linkedNodeIds?: string[];
}

export interface DecisionItem {
  id: string;
  title: string;
  rationale?: string;
  alternatives?: string[];
  obligationIds?: string[];
  linkedNodeIds?: string[];
}

export interface OpenQuestionItem {
  id: string;
  prompt: string;
  bucket: 'blocking' | 'open' | 'resolved';
  scope?: string;
  source?: string;
  status?: string;
  requiredResolution?: string;
  advisedOptions?: string[];
  resolution?: string;
  linkedNodeIds?: string[];
}

export interface FlowNodeData {
  id: string;
  title: string;
  kind: string;
  summary?: string;
  semanticState?: string;
  obligationIds?: string[];
  decisionIds?: string[];
  questionIds?: string[];
  evidenceCount?: number;
  childCount?: number;
  expandable?: boolean;
  parentId?: string;
  repositoryIds?: string[];
}

export interface FlowEdgeData {
  id: string;
  sourceId: string;
  targetId: string;
  kind: string;
  label?: string;
  condition?: string;
}

export interface FlowGraphData {
  mode: 'business' | 'implementation' | 'steps' | 'model';
  title: string;
  sourceId?: string;
  parentId?: string;
  breadcrumbs?: Array<{ id: string; label: string }>;
  basisSummary?: string;
  availability?: 'available' | 'partial' | 'unavailable';
  nodes: FlowNodeData[];
  edges: FlowEdgeData[];
  truncated?: boolean;
}

export interface TimelineTaskData {
  id: string;
  title: string;
  status: string | null;
  acceptanceStatus?: string;
  order: number;
  objective?: string;
  steps?: string[];
  dependsOn?: string[];
  validationSummary?: string[];
  targetFiles?: string[];
  sourceFiles?: string[];
  bindingSummary?: string | null;
  elapsedLabel?: string | null;
  reviewSummary?: string | null;
  reviewVerdict?: string | null;
  acceptedAt?: string | null;
}

export interface TimelinePhaseData {
  id: string;
  title: string;
  status: string | null;
  order: number;
  stageCounts?: PresentationCardStageCounts;
  tasks: TimelineTaskData[];
}

export interface TimelinePlanData {
  id: string;
  title: string;
  status: string | null;
  specificationId?: string;
  stageCounts?: PresentationCardStageCounts;
  phases: TimelinePhaseData[];
}

export interface ArtifactDetailData {
  recordKey?: string;
  id: string;
  title: string;
  family: string;
  schemaVersion?: number;
  status: string | null;
  lifecycle: string;
  path?: string;
  purpose?: string;
  initialUserPurpose?: string;
  tags?: string[];
  repositoryIds?: string[];
  obligations?: ObligationItem[];
  decisions?: DecisionItem[];
  openQuestions?: OpenQuestionItem[];
  taskPlanGoal?: string;
  taskPlanSteps?: Array<{ id: string; summary: string; sourceNodeIds?: string[] }>;
  taskPlanOutcomeSummary?: string;
  businessFlow?: FlowGraphData;
  implementationFlow?: FlowGraphData;
  stepFlow?: FlowGraphData;
  timelines?: TimelinePlanData[];
}

export interface WorkspaceContextData {
  workspaceId: string;
  agendas: Array<{
    id: string;
    title: string;
    status: string | null;
    goal?: string;
    sprintCount?: number;
    memberCount?: number;
    recordKey?: string;
  }>;
  sprints: Array<{
    id: string;
    title: string;
    status: string | null;
    goal?: string;
    memberCount?: number;
    recordKey?: string;
  }>;
  notes: Array<{
    id: string;
    title: string;
    status: string | null;
    tags: string[];
    summary?: string;
  }>;
  repositories: Array<{
    id: string;
    available: boolean;
    branch?: string;
    head?: string;
    dirty?: boolean;
    latestCommitSubject?: string;
    reason?: string;
  }>;
}

export interface PresentationCardData {
  title: string;
  subtitle?: string;
  workspaceId?: string;
  workspaceLabel?: string;
  view?: string;
  section?: string;
  lifecycleStage?: string;
  status?: string;
  summary?: string;
  activePhase?: string;
  activeTask?: string;
  blockingOpenQuestions?: number;
  stageCounts?: PresentationCardStageCounts;
  badges?: PresentationCardBadge[];
  metrics?: PresentationCardMetric[];
  highlights?: PresentationCardHighlight[];
  url?: string;
  deliveryStatus?: string;
  deliveryReason?: string;
  updatedAt?: string;
  empty?: boolean;
  initialTab?: PresentationCardTab;
  focusedNodeId?: string;
  globalLifecycle?: GlobalLifecycleState;
  artifact?: ArtifactDetailData;
  semanticFlow?: FlowGraphData;
  workspaceContext?: WorkspaceContextData;
  capabilities?: {
    interactiveQueries?: boolean;
    fullBrowserUrl?: string;
  };
}

export type AppQueryRequest =
  | {
      operation: 'workspace_overview';
      workspaceId?: string;
    }
  | {
      operation: 'artifact_detail';
      workspaceId: string;
      recordKey?: string;
      specificationId?: string;
      planId?: string;
      taskId?: string;
      section?: string;
    }
  | {
      operation: 'semantic_flow';
      workspaceId: string;
      modelId?: string;
      nodeId?: string;
      scope?: 'roots' | 'children' | 'detail';
      parentId?: string;
    }
  | {
      operation: 'workspace_context';
      workspaceId: string;
      category?: 'all' | 'agenda' | 'knowledge' | 'repositories';
    };

export interface AppQueryResponse {
  ok: boolean;
  operation: AppQueryRequest['operation'];
  reason?: string;
  card?: PresentationCardData;
  globalLifecycle?: GlobalLifecycleState;
  artifact?: ArtifactDetailData;
  semanticFlow?: FlowGraphData;
  workspaceContext?: WorkspaceContextData;
}
