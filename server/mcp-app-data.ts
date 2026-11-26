import type {
  Artifact,
  Snapshot,
  SpecLifecycleSummary,
  TimelinePlan,
  Workspace,
} from '../shared/contracts.ts';
import {
  encodeSelection,
  selectionSchema,
  type SectionAnchor,
  type WorkspaceView,
} from '../shared/navigation.ts';
import type { PresentationDelivery } from '../shared/presentation.ts';
import type {
  FlowData,
  FlowNode,
  FlowProjection,
  FlowQuery,
  FlowRelation,
} from '../shared/semantic-flows.ts';
import { isLoopbackHttpUrl } from '../src/mcp-app/presentation-card.ts';
import type {
  AppQueryRequest,
  AppQueryResponse,
  ArtifactDetailData,
  AttentionItemSummary,
  DecisionItem,
  FlowEdgeData,
  FlowGraphData,
  FlowNodeData,
  GlobalLifecycleState,
  LifecycleStage,
  ObligationItem,
  OpenQuestionItem,
  PresentationCardBadge,
  PresentationCardData,
  PresentationCardHighlight,
  PresentationCardMetric,
  PresentationCardTab,
  RecentOutcomeSummary,
  TimelinePhaseData,
  TimelinePlanData,
  TimelineTaskData,
  WorkspaceContextData,
  WorkspaceSummaryItem,
} from '../src/mcp-app/types.ts';
import {
  buildSpecLifecycles,
  buildWorkspaceAttention,
  countBlockingOpenQuestions,
  emptyStageCounts,
  extractRecentOutcomesFromArtifacts,
} from './execution-status.ts';
import type { ObservationFacade } from './facade.ts';
import {
  buildPresentationCard,
  enforceAppQueryResponseBudget,
  MAX_PRESENTATION_PAYLOAD_BYTES,
  sanitizeArtifactDetail,
  sanitizeFlowGraph,
  sanitizeGlobalLifecycle,
  sanitizeLoopbackUrl,
  sanitizeText,
  sanitizeWorkspaceContext,
  scrubSecretsDeep,
  type BuildPresentationCardInput,
} from './mcp-app.ts';

export interface RuntimeDiscoverClient {
  discover(options?: {
    deadline?: number;
    signal?: AbortSignal;
  }): Promise<{ ok: true; handle: { origin: string } } | { ok: false; reason: string }>;
}

export interface PanePayloadArgs {
  workspaceId?: string;
  view?: WorkspaceView;
  section?: SectionAnchor;
  recordKey?: string;
  contentRef?: string;
  specificationId?: string;
  planId?: string;
  taskId?: string;
  modelId?: string;
  nodeId?: string;
  flowView?: 'business' | 'implementation';
  repositoryId?: string;
  itemKey?: string;
  commit?: string;
  path?: string;
  url?: string;
  delivery?: PresentationDelivery;
  skipDiscover?: boolean;
  suppressMissingWorkspaceError?: boolean;
}

export interface PanePayloadResult {
  state: 'available' | 'empty';
  effectiveWorkspaceId?: string;
  workspaces: Array<{ workspaceId: string; slug: string; state: string }>;
  url?: string;
  card: PresentationCardData;
  cardInput: BuildPresentationCardInput;
}

interface ListedWorkspaceRow {
  workspaceId: string;
  slug: string;
  state: string;
  reason?: string;
  counts?: {
    specifications: number | null;
    notes: number | null;
    rules: number | null;
    credentials: number | null;
  };
}

interface LoadedWorkspaceData {
  items: ListedWorkspaceRow[];
  selectedItem?: ListedWorkspaceRow;
  workspace?: Workspace;
  effectiveWorkspaceId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map(item => item.trim());
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('PRESENTATION_CANCELLED');
  }
}

async function loadWorkspaceData(
  facade: ObservationFacade,
  requestedWorkspaceId: string | undefined,
  signal: AbortSignal | undefined,
  options: { suppressMissingWorkspaceError?: boolean } = {},
): Promise<LoadedWorkspaceData> {
  checkAborted(signal);
  let items: ListedWorkspaceRow[] = [];
  if (typeof facade.listWorkspaces === 'function') {
    try {
      const listed = await facade.listWorkspaces({ limit: 25 });
      if (Array.isArray(listed?.data?.items)) {
        items = listed.data.items as ListedWorkspaceRow[];
      }
    } catch {
      items = [];
    }
  }
  checkAborted(signal);

  let selectedItem = requestedWorkspaceId
    ? items.find(w => w.workspaceId === requestedWorkspaceId)
    : items.find(w => w.state === 'available') ?? items[0];

  if (requestedWorkspaceId && items.length > 0 && !selectedItem && !options.suppressMissingWorkspaceError) {
    throw new Error('WORKSPACE_UNAVAILABLE');
  }

  let effectiveWorkspaceId = selectedItem?.workspaceId ?? requestedWorkspaceId;
  let workspace: Workspace | undefined;

  if (typeof facade.snapshot === 'function') {
    try {
      const snapshot: Snapshot = effectiveWorkspaceId
        ? await facade.snapshot(effectiveWorkspaceId)
        : await facade.snapshot();
      checkAborted(signal);
      if (Array.isArray(snapshot?.workspaces)) {
        if (items.length === 0) {
          items = snapshot.workspaces.map(w => ({
            workspaceId: w.id,
            slug: w.slug,
            state: w.available ? 'available' : 'unavailable',
            ...(w.reason ? { reason: w.reason } : {}),
            counts: w.counts,
          }));
          selectedItem = requestedWorkspaceId
            ? items.find(w => w.workspaceId === requestedWorkspaceId)
            : items.find(w => w.state === 'available') ?? items[0];
          effectiveWorkspaceId = selectedItem?.workspaceId ?? requestedWorkspaceId;
        }
        workspace = effectiveWorkspaceId
          ? snapshot.workspaces.find(w => w.id === effectiveWorkspaceId)
          : snapshot.workspaces.find(w => w.available) ?? snapshot.workspaces[0];

        if (requestedWorkspaceId && (!workspace || !workspace.available) && !options.suppressMissingWorkspaceError) {
          throw new Error('WORKSPACE_UNAVAILABLE');
        }
        if (workspace && !effectiveWorkspaceId) {
          effectiveWorkspaceId = workspace.id;
        }
      }
    } catch (error) {
      if (error instanceof Error && (error.message === 'WORKSPACE_UNAVAILABLE' || error.message === 'PRESENTATION_CANCELLED')) {
        throw error;
      }
      workspace = undefined;
    }
  }

  return { items, selectedItem, workspace, effectiveWorkspaceId };
}

function resolveArtifactTarget(
  workspace: Workspace | undefined,
  selectors: {
    recordKey?: string;
    specificationId?: string;
    planId?: string;
    taskId?: string;
  },
  options: { allowDefault?: boolean } = {},
): { artifact?: Artifact; sourceSpec?: Artifact; explicitTargetRequested: boolean } {
  const hasExplicit = Boolean(
    selectors.recordKey || selectors.specificationId || selectors.planId || selectors.taskId,
  );
  if (!workspace) {
    return { explicitTargetRequested: hasExplicit };
  }
  const allArtifacts = [...(workspace.artifacts ?? [])];
  for (const spec of workspace.specifications ?? []) {
    if (!allArtifacts.some(a => a.path === spec.path && a.id === spec.id)) {
      allArtifacts.push(spec);
    }
  }

  let artifact: Artifact | undefined;
  if (selectors.recordKey) {
    artifact = allArtifacts.find(a => a.recordKey === selectors.recordKey);
  } else if (selectors.specificationId) {
    artifact =
      allArtifacts.find(
        a =>
          (a.family === 'specification' || a.family === 'outline-specification') &&
          a.id === selectors.specificationId,
      ) ?? allArtifacts.find(a => a.id === selectors.specificationId);
  } else if (selectors.planId) {
    artifact =
      allArtifacts.find(
        a => (a.family === 'root-plan' || a.family === 'task-plan') && a.id === selectors.planId,
      ) ?? allArtifacts.find(a => a.id === selectors.planId);
  } else if (selectors.taskId) {
    artifact =
      allArtifacts.find(a => a.family === 'task' && a.id === selectors.taskId) ??
      allArtifacts.find(a => a.id === selectors.taskId);
  } else if (options.allowDefault) {
    const primarySpecId = workspace.specLifecycles?.[0]?.specificationId;
    artifact =
      (primarySpecId ? allArtifacts.find(a => a.id === primarySpecId) : undefined) ??
      allArtifacts.find(a => a.family === 'specification' || a.family === 'outline-specification') ??
      allArtifacts.find(a => a.family === 'task-plan');
  }

  let sourceSpec: Artifact | undefined;
  if (artifact) {
    if (artifact.family === 'specification' || artifact.family === 'outline-specification') {
      sourceSpec = artifact;
    } else if (artifact.family === 'root-plan' || artifact.family === 'task-plan') {
      const specId = asString(artifact.data.source_spec_id);
      if (specId) {
        sourceSpec = allArtifacts.find(
          a => (a.family === 'specification' || a.family === 'outline-specification') && a.id === specId,
        );
      }
    } else if (artifact.family === 'phase' || artifact.family === 'task') {
      const planId = asString(artifact.data.plan_id);
      const plan = planId
        ? allArtifacts.find(a => a.family === 'root-plan' && a.id === planId)
        : undefined;
      const specId = plan ? asString(plan.data.source_spec_id) : undefined;
      if (specId) {
        sourceSpec = allArtifacts.find(
          a => (a.family === 'specification' || a.family === 'outline-specification') && a.id === specId,
        );
      }
    }
  }

  return { artifact, sourceSpec, explicitTargetRequested: hasExplicit };
}

const SUPERSEDED_STATUS_RE = /^(superseded|deprecated|retired|obsolete|archived)$/i;

export function inferArtifactLifecycleStage(
  artifact: Artifact | undefined,
  summary?: SpecLifecycleSummary,
): LifecycleStage {
  if (summary) return summary.stage;
  if (!artifact) return 'drafting';
  const status = (artifact.status ?? '').trim().toLowerCase();
  if (artifact.lifecycle === 'archived' || SUPERSEDED_STATUS_RE.test(status)) {
    return 'archived';
  }
  const blockingCount = countBlockingOpenQuestions(artifact.data);
  if (blockingCount > 0 || status === 'blocked' || status === 'stopped') {
    return 'blocked';
  }
  if (artifact.family === 'task-plan') {
    const outcome = isRecord(artifact.data.outcome) ? artifact.data.outcome : undefined;
    const assessment = asString(outcome?.controller_assessment)?.toLowerCase();
    if (status === 'completed' || assessment === 'accepted') return 'accepted';
    if (status === 'active') return 'executing';
    if (status === 'verified') return 'settled';
    return 'drafting';
  }
  if (status === 'accepted') return 'accepted';
  if (status === 'reviewing' || status === 'completed' || status === 'implemented') return 'reviewing';
  if (status === 'in_progress' || status === 'executing' || status === 'active') return 'executing';
  if (status === 'verified' || status === 'settled') return 'settled';
  return 'drafting';
}

function findMatchingSummary(
  lifecycles: readonly SpecLifecycleSummary[],
  artifact: Artifact | undefined,
  sourceSpec: Artifact | undefined,
): SpecLifecycleSummary | undefined {
  if (!lifecycles.length) return undefined;
  if (sourceSpec) {
    const match = lifecycles.find(
      s => s.specificationPath === sourceSpec.path || s.specificationId === sourceSpec.id,
    );
    if (match) return match;
  }
  if (artifact) {
    return (
      lifecycles.find(s => s.specificationPath === artifact.path || s.specificationId === artifact.id) ??
      lifecycles.find(s => s.planPath === artifact.path || s.planId === artifact.id) ??
      lifecycles.find(s => s.activeTaskPath === artifact.path || s.activeTaskId === artifact.id)
    );
  }
  return lifecycles[0];
}

function buildGlobalLifecycle(
  loaded: LoadedWorkspaceData,
  selectedArtifact: Artifact | undefined,
  sourceSpec: Artifact | undefined,
): GlobalLifecycleState {
  const ws = loaded.workspace;
  const artifacts = ws?.artifacts ?? [];
  const specLifecycles = ws?.specLifecycles?.length
    ? ws.specLifecycles
    : artifacts.length > 0
      ? buildSpecLifecycles(artifacts, ws?.relationships ?? [])
      : [];
  const recentOutcomesRaw = ws?.attention?.recentOutcomes ?? extractRecentOutcomesFromArtifacts(artifacts);
  const attention =
    ws?.attention ??
    buildWorkspaceAttention({
      lifecycles: specLifecycles,
      taskPlans: artifacts.filter(a => a.family === 'task-plan'),
      recentOutcomes: recentOutcomesRaw,
      basis: 'detail',
    });

  const primarySpec = findMatchingSummary(specLifecycles, selectedArtifact, sourceSpec) ?? specLifecycles[0];
  const activeTaskPlan =
    (selectedArtifact?.family === 'task-plan' ? selectedArtifact : undefined) ??
    artifacts.find(a => a.family === 'task-plan' && a.lifecycle === 'active' && a.status === 'active') ??
    artifacts.find(a => a.family === 'task-plan' && a.lifecycle === 'active');

  const stage: LifecycleStage | undefined = primarySpec
    ? primarySpec.stage
    : activeTaskPlan
      ? inferArtifactLifecycleStage(activeTaskPlan)
      : undefined;

  const workspaces: WorkspaceSummaryItem[] = loaded.items.slice(0, 25).map(item => {
    const isCurrent = item.workspaceId === loaded.effectiveWorkspaceId;
    return {
      workspaceId: item.workspaceId,
      slug: item.slug || item.workspaceId,
      state: item.state === 'available' ? 'available' : 'unavailable',
      ...(item.reason ? { reason: item.reason } : {}),
      ...(item.counts?.specifications !== null && item.counts?.specifications !== undefined
        ? { specsCount: item.counts.specifications }
        : {}),
      ...(item.counts?.notes !== null && item.counts?.notes !== undefined
        ? { notesCount: item.counts.notes }
        : {}),
      ...(item.counts?.rules !== null && item.counts?.rules !== undefined
        ? { rulesCount: item.counts.rules }
        : {}),
      ...(isCurrent ? { inFlightCount: attention.inFlightCount, blockingCount: attention.blockingOpenQuestions } : {}),
    };
  });

  const attentionItems: AttentionItemSummary[] = attention.items.slice(0, 15).map(item => ({
    id: item.id,
    title: item.title,
    family: item.family,
    stage: item.stage,
    status: item.status,
    path: item.path,
    ...(item.recordKey ? { recordKey: item.recordKey } : {}),
    planId: item.planId,
    activeTaskId: item.activeTaskId,
    blockingOpenQuestions: item.blockingOpenQuestions,
    stageCounts: item.stageCounts,
    reason: item.reason,
    lastUpdated: item.lastUpdated,
  }));

  const recentOutcomes: RecentOutcomeSummary[] = attention.recentOutcomes.slice(0, 8).map(item => ({
    id: item.id,
    family: item.family,
    title: item.title,
    planId: item.planId,
    taskId: item.taskId,
    verdictOrStatus: item.verdictOrStatus,
    recordedAt: item.recordedAt,
    ...(item.recordKey ? { recordKey: item.recordKey } : {}),
  }));

  const blockingOpenQuestions = Math.max(
    attention.blockingOpenQuestions,
    primarySpec?.blockingOpenQuestions ?? 0,
  );
  const blockedTasksCount = primarySpec
    ? primarySpec.stageCounts.blocked
    : attention.blockedCount;

  return {
    ...(loaded.effectiveWorkspaceId ? { workspaceId: loaded.effectiveWorkspaceId } : {}),
    ...(ws?.slug ?? loaded.selectedItem?.slug ? { workspaceSlug: ws?.slug ?? loaded.selectedItem?.slug } : {}),
    ...(primarySpec
      ? {
          primarySpecId: primarySpec.specificationId,
          ...(primarySpec.specificationRecordKey ? { primarySpecRecordKey: primarySpec.specificationRecordKey } : {}),
          primarySpecTitle: primarySpec.title,
          primarySpecFamily: primarySpec.family,
          specStatus: primarySpec.specStatus,
          planId: primarySpec.planId,
          planStatus: primarySpec.planStatus,
          activePhaseId: primarySpec.activePhaseId,
          ...(primarySpec.activePhaseTitle ? { activePhaseTitle: primarySpec.activePhaseTitle } : {}),
          activeTaskId: primarySpec.activeTaskId,
          ...(primarySpec.activeTaskTitle ? { activeTaskTitle: primarySpec.activeTaskTitle } : {}),
          blockedTaskIds: primarySpec.blockedTaskIds,
          reviewTaskIds: primarySpec.reviewTaskIds,
          stageCounts: primarySpec.stageCounts,
          activeOwner: primarySpec.activeOwner,
          amendmentDivergence: primarySpec.amendmentDivergence,
          lastUpdated: primarySpec.lastUpdated,
          source: primarySpec.source,
        }
      : activeTaskPlan
        ? {
            primarySpecId: activeTaskPlan.id,
            ...(activeTaskPlan.recordKey ? { primarySpecRecordKey: activeTaskPlan.recordKey } : {}),
            primarySpecTitle: activeTaskPlan.title,
            primarySpecFamily: activeTaskPlan.family,
            planId: activeTaskPlan.id,
            planStatus: activeTaskPlan.status,
            lastUpdated: asString(activeTaskPlan.data.last_updated) ?? asString(activeTaskPlan.data.date_created) ?? null,
            source: 'artifacts',
          }
        : {}),
    ...(stage ? { stage } : {}),
    blockingOpenQuestions,
    blockedTasksCount,
    reviewingCount: attention.reviewingCount,
    inFlightCount: attention.inFlightCount,
    activeTaskPlansCount: attention.activeTaskPlans,
    ...(workspaces.length > 0 ? { workspaces } : {}),
    ...(attentionItems.length > 0 ? { attentionItems } : {}),
    ...(recentOutcomes.length > 0 ? { recentOutcomes } : {}),
  };
}

function normalizeObligationKind(raw: unknown): ObligationItem['kind'] {
  const k = (asString(raw) ?? 'requirement').toLowerCase();
  if (k.includes('interface')) return 'interface';
  if (k.includes('constraint')) return 'constraint';
  if (k.includes('accept')) return 'acceptance';
  if (k.includes('valid')) return 'validation';
  if (k.includes('req')) return 'requirement';
  return 'other';
}

function collectNodeLinksForSpec(spec: Artifact | undefined): {
  nodesByObligation: Map<string, string[]>;
  nodesByDecision: Map<string, string[]>;
  nodesByQuestion: Map<string, string[]>;
  nodeDecisions: Array<{ raw: Record<string, unknown>; nodeId: string }>;
  nodeQuestions: Array<{ raw: Record<string, unknown>; nodeId: string }>;
} {
  const nodesByObligation = new Map<string, string[]>();
  const nodesByDecision = new Map<string, string[]>();
  const nodesByQuestion = new Map<string, string[]>();
  const nodeDecisions: Array<{ raw: Record<string, unknown>; nodeId: string }> = [];
  const nodeQuestions: Array<{ raw: Record<string, unknown>; nodeId: string }> = [];

  const pushLink = (map: Map<string, string[]>, key: string, nodeId: string) => {
    const list = map.get(key) ?? [];
    if (!list.includes(nodeId)) {
      list.push(nodeId);
      map.set(key, list);
    }
  };

  if (!spec) {
    return { nodesByObligation, nodesByDecision, nodesByQuestion, nodeDecisions, nodeQuestions };
  }

  for (const flowKey of ['business_flow', 'implementation_flow'] as const) {
    const flow = isRecord(spec.data[flowKey]) ? spec.data[flowKey] : null;
    if (!flow || !Array.isArray(flow.nodes)) continue;
    for (const rawNode of flow.nodes) {
      if (!isRecord(rawNode)) continue;
      const nodeId = asString(rawNode.id);
      if (!nodeId) continue;

      for (const oblId of asStringList(rawNode.obligation_ids)) {
        pushLink(nodesByObligation, oblId, nodeId);
      }
      if (Array.isArray(rawNode.obligations)) {
        for (const inline of rawNode.obligations) {
          if (isRecord(inline) && asString(inline.id)) {
            pushLink(nodesByObligation, asString(inline.id)!, nodeId);
          }
        }
      }
      for (const ioKey of ['inputs', 'outputs'] as const) {
        if (Array.isArray(rawNode[ioKey])) {
          for (const io of rawNode[ioKey]) {
            if (isRecord(io)) {
              for (const oblId of asStringList(io.obligation_ids)) {
                pushLink(nodesByObligation, oblId, nodeId);
              }
            }
          }
        }
      }
      const ctx = isRecord(rawNode.context) ? rawNode.context : null;
      if (ctx && Array.isArray(ctx.decisions)) {
        for (const dec of ctx.decisions) {
          if (isRecord(dec)) {
            nodeDecisions.push({ raw: dec, nodeId });
            const decId = asString(dec.id) ?? asString(dec.title);
            if (decId) pushLink(nodesByDecision, decId, nodeId);
          }
        }
      }
      if (ctx && Array.isArray(ctx.questions)) {
        for (const q of ctx.questions) {
          if (isRecord(q)) {
            nodeQuestions.push({ raw: q, nodeId });
            const qKey = asString(q.id) ?? asString(q.uncertainty) ?? asString(q.question);
            if (qKey) pushLink(nodesByQuestion, qKey, nodeId);
          }
        }
      }
    }
  }

  return { nodesByObligation, nodesByDecision, nodesByQuestion, nodeDecisions, nodeQuestions };
}

function buildRawFlowGraph(
  spec: Artifact,
  mode: 'business' | 'implementation',
): FlowGraphData | undefined {
  const flowKey = mode === 'business' ? 'business_flow' : 'implementation_flow';
  const rawFlow = isRecord(spec.data[flowKey]) ? spec.data[flowKey] : null;
  if (!rawFlow || !Array.isArray(rawFlow.nodes) || rawFlow.nodes.length === 0) return undefined;

  const childCounts = new Map<string, number>();
  for (const item of rawFlow.nodes) {
    if (!isRecord(item)) continue;
    const parentId = asString(item.parent_id);
    if (parentId) {
      childCounts.set(parentId, (childCounts.get(parentId) ?? 0) + 1);
    }
  }

  const nodes: FlowNodeData[] = [];
  for (const item of rawFlow.nodes.slice(0, 128)) {
    if (!isRecord(item)) continue;
    const id = asString(item.id);
    if (!id) continue;
    const ctx = isRecord(item.context) ? item.context : null;
    const obligationIds = new Set<string>(asStringList(item.obligation_ids));
    if (Array.isArray(item.obligations)) {
      for (const obl of item.obligations) {
        if (isRecord(obl) && asString(obl.id)) obligationIds.add(asString(obl.id)!);
      }
    }
    const decisionIds = Array.isArray(ctx?.decisions)
      ? ctx.decisions
          .filter(isRecord)
          .map(d => asString(d.id) ?? asString(d.title))
          .filter((v): v is string => Boolean(v))
      : [];
    const questionIds = Array.isArray(ctx?.questions)
      ? ctx.questions
          .filter(isRecord)
          .map(q => asString(q.id) ?? asString(q.uncertainty))
          .filter((v): v is string => Boolean(v))
      : [];
    const evidenceCount = Array.isArray(ctx?.evidence) ? ctx.evidence.length : 0;
    const childCount = childCounts.get(id) ?? 0;
    const repositoryIds = asStringList(item.repository_ids);
    const parentId = asString(item.parent_id);

    nodes.push({
      id,
      title: asString(item.title) ?? id,
      kind: asString(item.kind) ?? 'action',
      ...(asString(item.summary) ? { summary: asString(item.summary) } : {}),
      ...(asString(item.semantic_state) ? { semanticState: asString(item.semantic_state) } : {}),
      ...(obligationIds.size > 0 ? { obligationIds: [...obligationIds] } : {}),
      ...(decisionIds.length > 0 ? { decisionIds } : {}),
      ...(questionIds.length > 0 ? { questionIds } : {}),
      ...(evidenceCount > 0 ? { evidenceCount } : {}),
      ...(childCount > 0 ? { childCount, expandable: true } : {}),
      ...(parentId ? { parentId } : {}),
      ...(repositoryIds.length > 0 ? { repositoryIds } : {}),
    });
  }

  const nodeIdSet = new Set(nodes.map(n => n.id));
  const edges: FlowEdgeData[] = [];
  if (Array.isArray(rawFlow.relations)) {
    for (const rawRel of rawFlow.relations.slice(0, 128)) {
      if (!isRecord(rawRel)) continue;
      const sourceId = asString(rawRel.source_id);
      const targetId = asString(rawRel.target_id);
      if (!sourceId || !targetId || !nodeIdSet.has(sourceId) || !nodeIdSet.has(targetId)) continue;
      edges.push({
        id: asString(rawRel.id) ?? `${sourceId}->${targetId}`,
        sourceId,
        targetId,
        kind: asString(rawRel.kind) ?? 'sequence',
        ...(asString(rawRel.label) ? { label: asString(rawRel.label) } : {}),
        ...(asString(rawRel.condition) ? { condition: asString(rawRel.condition) } : {}),
      });
    }
  }

  const sourceBasis = isRecord(rawFlow.source_basis) ? rawFlow.source_basis : null;
  const basisSummary = asString(sourceBasis?.summary) ?? asString(spec.data.purpose);
  return {
    mode,
    title: mode === 'business' ? 'Business Flow' : 'Implementation Flow',
    sourceId: spec.id,
    ...(basisSummary ? { basisSummary } : {}),
    availability: 'available',
    nodes,
    edges,
    ...(rawFlow.nodes.length > 128 || (Array.isArray(rawFlow.relations) && rawFlow.relations.length > 128)
      ? { truncated: true }
      : {}),
  };
}

function buildTaskPlanSteps(taskPlan: Artifact): {
  goal?: string;
  steps: Array<{ id: string; summary: string; sourceNodeIds?: string[] }>;
  outcomeSummary?: string;
  stepFlow: FlowGraphData;
} {
  const data = taskPlan.data;
  const goal = asString(data.goal) ?? taskPlan.title;
  const rawSteps = Array.isArray(data.steps) ? data.steps : [];
  const outcomeRec = isRecord(data.outcome) ? data.outcome : undefined;
  const outcomeSummary = asString(outcomeRec?.summary) ?? asString(outcomeRec?.controller_assessment);
  const repos = asStringList(data.repository_ids);

  const steps: Array<{ id: string; summary: string; sourceNodeIds?: string[] }> = [];
  const nodes: FlowNodeData[] = [
    {
      id: 'plan-goal',
      title: 'Goal & Authority',
      kind: 'behavior',
      summary: goal,
      ...(repos.length > 0 ? { repositoryIds: repos } : {}),
    },
  ];
  const edges: FlowEdgeData[] = [];

  let prevId = 'plan-goal';
  const usedIds = new Set<string>(['plan-goal', 'plan-outcome']);

  for (let index = 0; index < rawSteps.length && index < 64; index++) {
    const raw = rawSteps[index];
    const rec = isRecord(raw)
      ? raw
      : { summary: typeof raw === 'string' ? raw : `Step ${index + 1}` };
    const rawId = asString(rec.id) ?? `step-${index + 1}`;
    const nodeId = usedIds.has(rawId) ? `step-${index + 1}-${rawId}` : rawId;
    usedIds.add(nodeId);
    const summary = asString(rec.summary) ?? rawId;
    const sourceIds = asStringList(rec.source_ids);
    const sourceNodeIds = asStringList(rec.source_node_ids);

    steps.push({
      id: nodeId,
      summary,
      ...(sourceNodeIds.length > 0 ? { sourceNodeIds } : {}),
    });

    const stepCtx = isRecord(rec.context) ? rec.context : null;
    const decisionIds = Array.isArray(stepCtx?.decisions)
      ? stepCtx.decisions
          .filter(isRecord)
          .map(d => asString(d.id) ?? asString(d.title))
          .filter((v): v is string => Boolean(v))
      : [];
    const questionIds = Array.isArray(stepCtx?.questions)
      ? stepCtx.questions
          .filter(isRecord)
          .map(q => asString(q.id) ?? asString(q.uncertainty))
          .filter((v): v is string => Boolean(v))
      : [];

    nodes.push({
      id: nodeId,
      title: `${index + 1}. ${summary.split(/[.;\n]/)[0]?.trim().slice(0, 48) || rawId}`,
      kind: 'action',
      summary,
      ...(sourceIds.length > 0 ? { obligationIds: sourceIds } : {}),
      ...(decisionIds.length > 0 ? { decisionIds } : {}),
      ...(questionIds.length > 0 ? { questionIds } : {}),
      ...(repos.length > 0 ? { repositoryIds: repos } : {}),
    });

    edges.push({
      id: `edge-${prevId}-${nodeId}`,
      sourceId: prevId,
      targetId: nodeId,
      kind: 'sequence',
    });
    prevId = nodeId;
  }

  nodes.push({
    id: 'plan-outcome',
    title: outcomeSummary ? 'Verification & Outcome' : 'Verification & Guardrails',
    kind: 'group',
    ...(outcomeSummary ? { summary: outcomeSummary } : {}),
    ...(repos.length > 0 ? { repositoryIds: repos } : {}),
  });
  edges.push({
    id: `edge-${prevId}-plan-outcome`,
    sourceId: prevId,
    targetId: 'plan-outcome',
    kind: 'sequence',
  });

  return {
    goal,
    steps,
    ...(outcomeSummary ? { outcomeSummary } : {}),
    stepFlow: {
      mode: 'steps',
      title: taskPlan.title,
      sourceId: taskPlan.id,
      basisSummary: goal,
      availability: 'available',
      nodes,
      edges,
      ...(rawSteps.length > 64 ? { truncated: true } : {}),
    },
  };
}

function formatDurationMs(totalMs: number | null | undefined): string | null {
  if (typeof totalMs !== 'number' || !Number.isFinite(totalMs) || totalMs < 0) return null;
  if (totalMs < 1000) return `${Math.round(totalMs)}ms`;
  const seconds = Math.round(totalMs / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remSec = seconds % 60;
  if (minutes < 60) return remSec > 0 ? `${minutes}m ${remSec}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMin = minutes % 60;
  return remMin > 0 ? `${hours}h ${remMin}m` : `${hours}h`;
}

function mapTimelinePlan(plan: TimelinePlan): TimelinePlanData {
  return {
    id: plan.id,
    title: plan.title,
    status: plan.status,
    specificationId: plan.specificationId,
    ...(plan.stageCounts ? { stageCounts: plan.stageCounts } : {}),
    phases: plan.phases.slice(0, 20).map((phase): TimelinePhaseData => ({
      id: phase.id,
      title: phase.title,
      status: phase.status,
      order: phase.order,
      ...(phase.stageCounts ? { stageCounts: phase.stageCounts } : {}),
      tasks: phase.tasks.slice(0, 40).map((task): TimelineTaskData => {
        const latestReview = task.reviews?.[task.reviews.length - 1];
        const validationSummary = task.validation
          ?.map(v => v.summary || v.expected || v.kind || '')
          .filter(Boolean);
        const elapsedLabel = formatDurationMs(task.timing?.totalMs ?? task.elapsedEstimate?.totalMs);
        return {
          id: task.id,
          title: task.title,
          status: task.status,
          ...(task.acceptanceStatus ? { acceptanceStatus: task.acceptanceStatus } : {}),
          order: task.order,
          ...(task.objective ? { objective: task.objective } : {}),
          ...(task.steps?.length ? { steps: task.steps } : {}),
          ...(task.dependsOn?.length ? { dependsOn: task.dependsOn } : {}),
          ...(validationSummary?.length ? { validationSummary } : {}),
          ...(task.targetFiles?.length ? { targetFiles: task.targetFiles } : {}),
          ...(task.sourceFiles?.length ? { sourceFiles: task.sourceFiles } : {}),
          ...(task.bindingSummary !== undefined ? { bindingSummary: task.bindingSummary } : {}),
          ...(elapsedLabel ? { elapsedLabel } : {}),
          ...(task.reviewSummary !== undefined
            ? { reviewSummary: task.reviewSummary }
            : latestReview?.summary !== undefined
              ? { reviewSummary: latestReview.summary }
              : {}),
          ...(task.reviewStatus !== undefined
            ? { reviewVerdict: task.reviewStatus }
            : latestReview?.verdict !== undefined
              ? { reviewVerdict: latestReview.verdict }
              : {}),
          ...(task.acceptedResult?.acceptedAt ? { acceptedAt: task.acceptedResult.acceptedAt } : {}),
        };
      }),
    })),
  };
}

function buildArtifactDetail(
  workspace: Workspace | undefined,
  artifact: Artifact,
  sourceSpec: Artifact | undefined,
  summary: SpecLifecycleSummary | undefined,
): ArtifactDetailData {
  const hostSpec = sourceSpec ?? (artifact.family === 'specification' || artifact.family === 'outline-specification' ? artifact : undefined);
  const linkSource = hostSpec ?? artifact;
  const nodeLinks = collectNodeLinksForSpec(linkSource);

  // Obligations
  const rawObligations = [
    ...(Array.isArray(artifact.data.obligations) ? artifact.data.obligations : []),
    ...(Array.isArray(artifact.data.source_obligations) ? artifact.data.source_obligations : []),
    ...(hostSpec && hostSpec !== artifact && Array.isArray(hostSpec.data.obligations)
      ? hostSpec.data.obligations
      : []),
  ];
  const obligations: ObligationItem[] = [];
  const seenOblIds = new Set<string>();
  for (let i = 0; i < rawObligations.length && obligations.length < 80; i++) {
    const raw = rawObligations[i];
    if (!isRecord(raw)) continue;
    const id = asString(raw.id) ?? `OBL-${i + 1}`;
    if (seenOblIds.has(id)) continue;
    const text =
      asString(raw.text) ??
      asString(raw.statement) ??
      asString(raw.semantic) ??
      asString(raw.summary) ??
      asString(raw.description) ??
      asString(raw.requirement) ??
      asString(raw.constraint) ??
      asString(raw.title);
    if (!text) continue;
    seenOblIds.add(id);
    const rawKind = asString(raw.kind) ?? asString(raw.type);
    const linked = nodeLinks.nodesByObligation.get(id);
    obligations.push({
      id,
      kind: normalizeObligationKind(rawKind),
      ...(rawKind ? { rawKind } : {}),
      ...(asString(raw.title) ? { title: asString(raw.title) } : {}),
      ...(asString(raw.status) ? { status: asString(raw.status) } : {}),
      ...(asString(raw.severity) ? { severity: asString(raw.severity) } : {}),
      text,
      ...(linked?.length ? { linkedNodeIds: linked } : {}),
    });
  }

  // Decisions
  const rootCtx = isRecord(artifact.data.context) ? artifact.data.context : null;
  const hostCtx = hostSpec && hostSpec !== artifact && isRecord(hostSpec.data.context) ? hostSpec.data.context : null;
  const rawDecisions: Array<{ raw: Record<string, unknown>; nodeId?: string }> = [
    ...(Array.isArray(rootCtx?.decisions) ? rootCtx.decisions.filter(isRecord).map(raw => ({ raw })) : []),
    ...(Array.isArray(artifact.data.decisions) ? artifact.data.decisions.filter(isRecord).map(raw => ({ raw })) : []),
    ...(Array.isArray(hostCtx?.decisions) ? hostCtx.decisions.filter(isRecord).map(raw => ({ raw })) : []),
    ...(hostSpec && hostSpec !== artifact && Array.isArray(hostSpec.data.decisions)
      ? hostSpec.data.decisions.filter(isRecord).map(raw => ({ raw }))
      : []),
    ...nodeLinks.nodeDecisions,
  ];
  const decisions: DecisionItem[] = [];
  const decById = new Map<string, DecisionItem>();
  for (const { raw, nodeId } of rawDecisions) {
    const id = asString(raw.id) ?? asString(raw.title);
    const title = asString(raw.title) ?? id;
    if (!id || !title) continue;
    const existing = decById.get(id);
    if (existing) {
      if (nodeId) {
        existing.linkedNodeIds = existing.linkedNodeIds ?? [];
        if (!existing.linkedNodeIds.includes(nodeId)) existing.linkedNodeIds.push(nodeId);
      }
      continue;
    }
    if (decisions.length >= 40) continue;
    const obligationIds = asStringList(raw.obligation_ids);
    const linkedSet = new Set<string>(nodeLinks.nodesByDecision.get(id) ?? []);
    if (nodeId) linkedSet.add(nodeId);
    for (const oid of obligationIds) {
      for (const nid of nodeLinks.nodesByObligation.get(oid) ?? []) linkedSet.add(nid);
    }
    const alternatives = asStringList(raw.alternatives);
    const item: DecisionItem = {
      id,
      title,
      ...(asString(raw.rationale) ? { rationale: asString(raw.rationale) } : {}),
      ...(alternatives.length > 0 ? { alternatives } : {}),
      ...(obligationIds.length > 0 ? { obligationIds } : {}),
      ...(linkedSet.size > 0 ? { linkedNodeIds: [...linkedSet] } : {}),
    };
    decById.set(id, item);
    decisions.push(item);
  }

  // Open questions (classified into blocking | open | resolved)
  const rawQuestions: Array<{ raw: Record<string, unknown> | string; nodeId?: string }> = [
    ...(Array.isArray(rootCtx?.questions) ? rootCtx.questions.map(raw => ({ raw })) : []),
    ...(Array.isArray(artifact.data.open_questions) ? artifact.data.open_questions.map(raw => ({ raw })) : []),
    ...(Array.isArray(hostCtx?.questions) ? hostCtx.questions.map(raw => ({ raw })) : []),
    ...(hostSpec && hostSpec !== artifact && Array.isArray(hostSpec.data.open_questions)
      ? hostSpec.data.open_questions.map(raw => ({ raw }))
      : []),
    ...nodeLinks.nodeQuestions,
  ];
  const openQuestions: OpenQuestionItem[] = [];
  const qByKey = new Map<string, OpenQuestionItem>();
  for (let i = 0; i < rawQuestions.length; i++) {
    const entry = rawQuestions[i];
    if (typeof entry.raw === 'string') {
      const prompt = entry.raw.trim();
      if (!prompt) continue;
      const qId = `Q-${i + 1}`;
      if (qByKey.has(prompt) || openQuestions.length >= 50) continue;
      const item: OpenQuestionItem = { id: qId, prompt, bucket: 'blocking' };
      qByKey.set(prompt, item);
      openQuestions.push(item);
      continue;
    }
    if (!isRecord(entry.raw)) continue;
    const row = entry.raw;
    const prompt = asString(row.uncertainty) ?? asString(row.question) ?? asString(row.prompt) ?? asString(row.title);
    if (!prompt) continue;
    const qId = asString(row.id) ?? `Q-${i + 1}`;
    const dedupKey = asString(row.id) ?? prompt;
    const existing = qByKey.get(dedupKey);
    if (existing) {
      if (entry.nodeId) {
        existing.linkedNodeIds = existing.linkedNodeIds ?? [];
        if (!existing.linkedNodeIds.includes(entry.nodeId)) existing.linkedNodeIds.push(entry.nodeId);
      }
      continue;
    }
    if (openQuestions.length >= 50) continue;
    const status = asString(row.status);
    const resolution = asString(row.resolution);
    const isResolved =
      row.resolved === true ||
      Boolean(resolution) ||
      status === 'resolved' ||
      status === 'closed' ||
      status === 'answered';
    const bucket: OpenQuestionItem['bucket'] = isResolved
      ? 'resolved'
      : row.blocking === false
        ? 'open'
        : 'blocking';
    const linkedSet = new Set<string>(nodeLinks.nodesByQuestion.get(dedupKey) ?? []);
    if (entry.nodeId) linkedSet.add(entry.nodeId);
    const advisedOptions = asStringList(row.advised_options);
    const item: OpenQuestionItem = {
      id: qId,
      prompt,
      bucket,
      ...(asString(row.scope) ? { scope: asString(row.scope) } : {}),
      ...(asString(row.source) ? { source: asString(row.source) } : {}),
      ...(status ? { status } : {}),
      ...(asString(row.required_resolution) ? { requiredResolution: asString(row.required_resolution) } : {}),
      ...(advisedOptions.length > 0 ? { advisedOptions } : {}),
      ...(resolution ? { resolution } : {}),
      ...(linkedSet.size > 0 ? { linkedNodeIds: [...linkedSet] } : {}),
    };
    qByKey.set(dedupKey, item);
    openQuestions.push(item);
  }

  const businessFlow = hostSpec ? buildRawFlowGraph(hostSpec, 'business') : undefined;
  const implementationFlow = hostSpec ? buildRawFlowGraph(hostSpec, 'implementation') : undefined;

  let taskPlanGoal: string | undefined;
  let taskPlanSteps: ArtifactDetailData['taskPlanSteps'];
  let taskPlanOutcomeSummary: string | undefined;
  let stepFlow: FlowGraphData | undefined;
  if (artifact.family === 'task-plan') {
    const built = buildTaskPlanSteps(artifact);
    taskPlanGoal = built.goal;
    taskPlanSteps = built.steps;
    taskPlanOutcomeSummary = built.outcomeSummary;
    stepFlow = built.stepFlow;
  }

  const allTimelines = workspace?.timelines ?? [];
  const matchingTimelines = allTimelines
    .filter(t => {
      if (artifact.family === 'specification' || artifact.family === 'outline-specification') {
        return t.specificationId === artifact.id;
      }
      if (artifact.family === 'root-plan') return t.id === artifact.id;
      if (artifact.family === 'phase' || artifact.family === 'task') {
        return t.id === asString(artifact.data.plan_id);
      }
      return summary?.planId ? t.id === summary.planId : false;
    })
    .slice(0, 5)
    .map(mapTimelinePlan);

  const tags = asStringList(artifact.data.tags);
  const repositoryIds = asStringList(artifact.data.repository_ids);

  return {
    ...(artifact.recordKey ? { recordKey: artifact.recordKey } : {}),
    id: artifact.id,
    title: artifact.title,
    family: artifact.family,
    schemaVersion: artifact.schemaVersion,
    status: artifact.status,
    lifecycle: artifact.lifecycle,
    path: artifact.path,
    ...(asString(artifact.data.purpose) ? { purpose: asString(artifact.data.purpose) } : {}),
    ...(asString(artifact.data.initial_user_purpose)
      ? { initialUserPurpose: asString(artifact.data.initial_user_purpose) }
      : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(repositoryIds.length > 0 ? { repositoryIds } : {}),
    ...(obligations.length > 0 ? { obligations } : {}),
    ...(decisions.length > 0 ? { decisions } : {}),
    ...(openQuestions.length > 0 ? { openQuestions } : {}),
    ...(taskPlanGoal ? { taskPlanGoal } : {}),
    ...(taskPlanSteps?.length ? { taskPlanSteps } : {}),
    ...(taskPlanOutcomeSummary ? { taskPlanOutcomeSummary } : {}),
    ...(businessFlow ? { businessFlow } : {}),
    ...(implementationFlow ? { implementationFlow } : {}),
    ...(stepFlow ? { stepFlow } : {}),
    ...(matchingTimelines.length > 0 ? { timelines: matchingTimelines } : {}),
  };
}

function mapProjectionToFlowGraph(
  projection: FlowProjection,
  fallbackTitle: string,
): FlowGraphData {
  const nodes: FlowNodeData[] = projection.nodes.slice(0, 128).map((n: FlowNode) => {
    const ctx = n.context;
    const obligationIds = n.obligation_ids?.length
      ? n.obligation_ids
      : n.obligations?.map(o => o.id).filter(Boolean);
    const decisionIds = ctx?.decisions?.map(d => d.id).filter(Boolean);
    const questionIds = ctx?.questions?.map(q => q.id).filter(Boolean);
    return {
      id: n.id,
      title: n.title,
      kind: n.kind ?? 'action',
      ...(n.summary ? { summary: n.summary } : {}),
      ...(n.semantic_state ? { semanticState: n.semantic_state } : {}),
      ...(obligationIds?.length ? { obligationIds } : {}),
      ...(decisionIds?.length ? { decisionIds } : {}),
      ...(questionIds?.length ? { questionIds } : {}),
      ...(ctx?.evidence?.length ? { evidenceCount: ctx.evidence.length } : {}),
      ...(n.parent_id ? { parentId: n.parent_id } : {}),
      ...(n.repository_ids?.length ? { repositoryIds: n.repository_ids } : {}),
    };
  });
  const edges: FlowEdgeData[] = projection.relations.slice(0, 128).map((r: FlowRelation) => ({
    id: r.id,
    sourceId: r.source_id,
    targetId: r.target_id,
    kind: r.kind,
    ...(r.label ? { label: r.label } : {}),
    ...(r.condition ? { condition: r.condition } : {}),
  }));
  return {
    mode: projection.scope.view,
    title: projection.selected_detail?.title ?? fallbackTitle,
    ...(projection.scope.source_id ? { sourceId: projection.scope.source_id } : {}),
    ...(projection.scope.node_id ? { parentId: projection.scope.node_id } : {}),
    ...(projection.basis?.summary ? { basisSummary: projection.basis.summary } : {}),
    availability: projection.diagnostic ? 'unavailable' : projection.basis?.availability ?? 'available',
    nodes,
    edges,
    ...(projection.nodes.length > 128 || projection.relations.length > 128 ? { truncated: true } : {}),
  };
}

async function fetchSemanticFlow(
  facade: ObservationFacade,
  params: {
    workspaceId: string;
    modelId?: string;
    nodeId?: string;
    scope?: 'roots' | 'children' | 'detail';
    parentId?: string;
    specId?: string;
    flowView?: 'business' | 'implementation';
  },
  signal?: AbortSignal,
): Promise<{ ok: true; flow: FlowGraphData } | { ok: false; reason: string }> {
  if (typeof facade.getFlow !== 'function') {
    return { ok: false, reason: 'FLOW_UNAVAILABLE' };
  }
  try {
    if (params.specId && params.flowView) {
      const query: FlowQuery = {
        workspaceId: params.workspaceId,
        sourceKind: 'specification',
        sourceId: params.specId,
        view: params.flowView,
        operation: params.nodeId ? 'detail' : 'roots',
        ...(params.nodeId ? { nodeId: params.nodeId } : {}),
      };
      const obs = await facade.getFlow(query, signal);
      if (obs.state === 'unavailable' || !obs.data.projection) {
        return {
          ok: false,
          reason: safeQueryReason(obs.reason ?? obs.data.projection?.diagnostic?.code, 'FLOW_UNAVAILABLE'),
        };
      }
      return { ok: true, flow: mapProjectionToFlowGraph(obs.data.projection, params.specId) };
    }

    let modelId = params.modelId;
    let modelTitle = modelId ?? 'Semantic Model';
    if (!modelId) {
      const listed = await facade.getFlow(
        { workspaceId: params.workspaceId, sourceKind: 'semantic-model', view: 'model', operation: 'list' },
        signal,
      );
      if (listed.state === 'unavailable') {
        return {
          ok: false,
          reason: safeQueryReason(listed.reason ?? listed.data.projection?.diagnostic?.code, 'FLOW_UNAVAILABLE'),
        };
      }
      const models = listed.data.models ?? [];
      if (models.length === 0) {
        return {
          ok: true,
          flow: {
            mode: 'model',
            title: 'Semantic Models',
            availability: 'available',
            nodes: [],
            edges: [],
          },
        };
      }
      modelId = models[0].id;
      modelTitle = models[0].title || modelId;
      if (!params.nodeId && !params.parentId && params.scope === 'roots' && models.length > 1) {
        // Still try roots of first model; if empty, surface model list as root nodes
        const roots = await facade.getFlow(
          { workspaceId: params.workspaceId, sourceKind: 'semantic-model', sourceId: modelId, view: 'model', operation: 'roots' },
          signal,
        );
        if (roots.state !== 'unavailable' && roots.data.projection) {
          return { ok: true, flow: mapProjectionToFlowGraph(roots.data.projection, modelTitle) };
        }
        return {
          ok: true,
          flow: {
            mode: 'model',
            title: 'Semantic Models',
            availability: 'available',
            nodes: models.map(m => ({
              id: m.id,
              title: m.title,
              kind: 'group',
              ...(m.summary ? { summary: m.summary } : {}),
              expandable: true,
            })),
            edges: [],
          },
        };
      }
    }

    const op: FlowQuery['operation'] =
      params.scope === 'children' && (params.parentId || params.nodeId)
        ? 'children'
        : params.scope === 'detail' && params.nodeId
          ? 'detail'
          : params.nodeId
            ? 'detail'
            : 'roots';
    const targetNode = op === 'children' ? (params.parentId ?? params.nodeId) : op === 'detail' ? params.nodeId : undefined;
    const obs = await facade.getFlow(
      {
        workspaceId: params.workspaceId,
        sourceKind: 'semantic-model',
        sourceId: modelId,
        view: 'model',
        operation: op,
        ...(targetNode ? { nodeId: targetNode } : {}),
      },
      signal,
    );
    const data: FlowData = obs.data;
    if (obs.state === 'unavailable' || !data.projection) {
      return {
        ok: false,
        reason: safeQueryReason(obs.reason ?? data.projection?.diagnostic?.code, 'FLOW_UNAVAILABLE'),
      };
    }
    return { ok: true, flow: mapProjectionToFlowGraph(data.projection, modelTitle) };
  } catch (error) {
    return { ok: false, reason: safeQueryReason(error, 'FLOW_UNAVAILABLE') };
  }
}

function buildWorkspaceContext(
  workspace: Workspace | undefined,
  effectiveWorkspaceId: string | undefined,
  category: 'all' | 'agenda' | 'knowledge' | 'repositories' = 'all',
): WorkspaceContextData | undefined {
  if (!workspace || !effectiveWorkspaceId) return undefined;

  const includeAgenda = category === 'all' || category === 'agenda';
  const includeKnowledge = category === 'all' || category === 'knowledge';
  const includeRepos = category === 'all' || category === 'repositories';

  const agendas = includeAgenda
    ? (workspace.planning?.agendas?.length
        ? workspace.planning.agendas.map(rec => ({
            id: rec.artifact.id,
            title: rec.artifact.title,
            status: rec.artifact.status,
            ...(asString(rec.artifact.data.goal) ? { goal: asString(rec.artifact.data.goal) } : {}),
            ...(rec.links?.length ? { sprintCount: rec.links.length } : {}),
            ...(rec.members?.length ? { memberCount: rec.members.length } : {}),
            ...(rec.recordKey ?? rec.artifact.recordKey ? { recordKey: rec.recordKey ?? rec.artifact.recordKey } : {}),
          }))
        : workspace.artifacts
            .filter(a => a.family === 'agenda')
            .map(a => ({
              id: a.id,
              title: a.title,
              status: a.status,
              ...(asString(a.data.goal) ? { goal: asString(a.data.goal) } : {}),
              ...(a.recordKey ? { recordKey: a.recordKey } : {}),
            })))
        .slice(0, 15)
    : [];

  const sprints = includeAgenda
    ? (workspace.planning?.sprints?.length
        ? workspace.planning.sprints.map(rec => ({
            id: rec.artifact.id,
            title: rec.artifact.title,
            status: rec.artifact.status,
            ...(asString(rec.artifact.data.goal) ? { goal: asString(rec.artifact.data.goal) } : {}),
            ...(rec.members?.length ? { memberCount: rec.members.length } : {}),
            ...(rec.recordKey ?? rec.artifact.recordKey ? { recordKey: rec.recordKey ?? rec.artifact.recordKey } : {}),
          }))
        : workspace.artifacts
            .filter(a => a.family === 'sprint')
            .map(a => ({
              id: a.id,
              title: a.title,
              status: a.status,
              ...(asString(a.data.goal) ? { goal: asString(a.data.goal) } : {}),
              ...(a.recordKey ? { recordKey: a.recordKey } : {}),
            })))
        .slice(0, 15)
    : [];

  const notes = includeKnowledge
    ? (workspace.notes ?? []).slice(0, 25).map(n => ({
        id: n.id,
        title: n.title,
        status: n.status,
        tags: n.tags ?? [],
        ...(asString(n.metadata?.summary) ?? asString(n.metadata?.purpose) ?? asString(n.metadata?.description)
          ? {
              summary:
                asString(n.metadata?.summary) ??
                asString(n.metadata?.purpose) ??
                asString(n.metadata?.description),
            }
          : {}),
      }))
    : [];

  const repositories = includeRepos
    ? (workspace.repositories ?? []).slice(0, 20).map(r => ({
        id: r.id,
        available: r.available,
        ...(r.branch ? { branch: r.branch } : {}),
        ...(r.head ? { head: r.head } : {}),
        ...(typeof r.dirty === 'boolean' ? { dirty: r.dirty } : {}),
        ...(r.latestCommit?.subject ? { latestCommitSubject: r.latestCommit.subject } : {}),
        ...(r.reason ? { reason: r.reason } : {}),
      }))
    : [];

  return {
    workspaceId: effectiveWorkspaceId,
    agendas,
    sprints,
    notes,
    repositories,
  };
}

function sectionToTab(section: SectionAnchor | undefined): PresentationCardTab | undefined {
  switch (section) {
    case 'questions':
      return 'questions';
    case 'flows':
      return 'flows';
    case 'timeline':
    case 'phase':
    case 'task':
      return 'timeline';
    case 'overview':
    case 'requirements':
    case 'raw':
      return 'overview';
    default:
      return undefined;
  }
}

function chooseInitialTab(params: {
  section?: SectionAnchor;
  blockingOpenQuestions: number;
  stage?: LifecycleStage;
  view?: WorkspaceView;
  planId?: string;
  taskId?: string;
  artifact?: ArtifactDetailData;
}): PresentationCardTab {
  const fromSection = sectionToTab(params.section);
  if (fromSection) return fromSection;
  if (params.blockingOpenQuestions > 0) return 'questions';
  if (
    params.stage === 'executing' ||
    params.stage === 'reviewing' ||
    params.stage === 'accepted' ||
    Boolean(params.planId || params.taskId) ||
    (params.artifact !== undefined && ['root-plan', 'phase', 'task'].includes(params.artifact.family))
  ) {
    return 'timeline';
  }
  const hasFlowNodes = Boolean(
    params.artifact &&
      ((params.artifact.businessFlow?.nodes.length ?? 0) > 0 ||
        (params.artifact.implementationFlow?.nodes.length ?? 0) > 0 ||
        (params.artifact.stepFlow?.nodes.length ?? 0) > 0),
  );
  if (params.view === 'flows' || hasFlowNodes) return 'flows';
  if (params.artifact) return 'overview';
  return 'activity';
}

function buildSelectionUrl(
  origin: string,
  effectiveWorkspaceId: string | undefined,
  view: WorkspaceView,
  args: PanePayloadArgs,
  resolvedArtifact: Artifact | undefined,
): string {
  if (!effectiveWorkspaceId) return `${origin}/`;
  const candidate: Record<string, unknown> = {
    workspaceId: effectiveWorkspaceId,
    workspaceView: view,
  };
  if (args.section) candidate.section = args.section;
  if (view === 'flows') {
    if (args.modelId) candidate.modelId = args.modelId;
    if (args.nodeId && args.modelId) candidate.nodeId = args.nodeId;
  } else if (view !== 'repository') {
    const recKey = args.recordKey ?? resolvedArtifact?.recordKey;
    if (recKey) candidate.recordKey = recKey;
    if (args.flowView && recKey && view === 'specifications') {
      candidate.flowView = args.flowView;
      if (args.nodeId) candidate.nodeId = args.nodeId;
    }
  }
  try {
    const parsed = selectionSchema.safeParse(candidate);
    if (parsed.success) {
      return `${origin}/${encodeSelection(parsed.data)}`;
    }
  } catch {
    // Fall back to origin root if selection is not expressible as a browser URL hash
  }
  return `${origin}/`;
}

export async function buildPanePayload(
  facade: ObservationFacade,
  runtime: RuntimeDiscoverClient | undefined,
  args: PanePayloadArgs,
  signal?: AbortSignal,
): Promise<PanePayloadResult> {
  const loaded = await loadWorkspaceData(facade, args.workspaceId, signal, {
    suppressMissingWorkspaceError: args.suppressMissingWorkspaceError,
  });
  const effectiveWorkspaceId = loaded.effectiveWorkspaceId;
  const { artifact: resolvedArtifact, sourceSpec, explicitTargetRequested } = resolveArtifactTarget(
    loaded.workspace,
    args,
  );

  if (explicitTargetRequested && loaded.workspace && !resolvedArtifact && !args.suppressMissingWorkspaceError) {
    throw new Error('RECORD_UNAVAILABLE');
  }

  const defaultView: WorkspaceView = args.modelId
    ? 'flows'
    : resolvedArtifact
      ? ['agenda', 'sprint'].includes(resolvedArtifact.family)
        ? 'agenda'
        : 'specifications'
      : 'overview';
  const view = args.view ?? defaultView;

  const globalLifecycle = buildGlobalLifecycle(loaded, resolvedArtifact, sourceSpec);
  const matchingSummary = findMatchingSummary(
    loaded.workspace?.specLifecycles ?? [],
    resolvedArtifact,
    sourceSpec,
  );
  const artifactDetail = resolvedArtifact
    ? buildArtifactDetail(loaded.workspace, resolvedArtifact, sourceSpec, matchingSummary)
    : undefined;
  const workspaceContext = buildWorkspaceContext(loaded.workspace, effectiveWorkspaceId, 'all');

  let semanticFlow: FlowGraphData | undefined;
  if (effectiveWorkspaceId && (view === 'flows' || args.modelId || args.flowView)) {
    const flowRes = await fetchSemanticFlow(
      facade,
      {
        workspaceId: effectiveWorkspaceId,
        modelId: args.modelId,
        nodeId: args.nodeId,
        flowView: args.flowView,
        specId: args.flowView ? (sourceSpec?.id ?? resolvedArtifact?.id) : undefined,
      },
      signal,
    );
    if (flowRes.ok) {
      semanticFlow = flowRes.flow;
    } else if (args.modelId) {
      semanticFlow = {
        mode: 'model',
        title: args.modelId,
        sourceId: args.modelId,
        availability: 'unavailable',
        basisSummary: flowRes.reason,
        nodes: [],
        edges: [],
      };
    }
  }

  let safeUrl = sanitizeLoopbackUrl(args.url);
  if (!safeUrl && !args.skipDiscover && args.url === undefined && runtime) {
    try {
      const discovered = await runtime.discover({ signal });
      if (discovered.ok && isLoopbackHttpUrl(discovered.handle.origin)) {
        safeUrl = sanitizeLoopbackUrl(
          buildSelectionUrl(discovered.handle.origin, effectiveWorkspaceId, view, args, resolvedArtifact),
        );
      }
    } catch {
      safeUrl = undefined;
    }
  }

  const blockingOpenQuestions = artifactDetail
    ? (artifactDetail.openQuestions ?? []).filter(q => q.bucket === 'blocking').length
    : globalLifecycle.blockingOpenQuestions;
  const lifecycleStage: LifecycleStage | undefined = resolvedArtifact
    ? inferArtifactLifecycleStage(resolvedArtifact, matchingSummary)
    : globalLifecycle.stage;

  const initialTab = chooseInitialTab({
    section: args.section,
    blockingOpenQuestions,
    stage: lifecycleStage,
    view,
    planId: args.planId,
    taskId: args.taskId,
    artifact: artifactDetail,
  });

  const availableCount = loaded.items.filter(w => w.state === 'available').length;
  const hasContent = loaded.items.length > 0 || Boolean(effectiveWorkspaceId);
  const metrics: PresentationCardMetric[] = [];
  if (loaded.items.length > 0) {
    metrics.push({ label: 'Workspaces', value: loaded.items.length });
  }
  const counts = loaded.selectedItem?.counts ?? loaded.workspace?.counts;
  if (counts) {
    if (counts.specifications !== null) metrics.push({ label: 'Specs', value: counts.specifications });
    if (counts.notes !== null) metrics.push({ label: 'Notes', value: counts.notes });
    if (counts.rules !== null) metrics.push({ label: 'Rules', value: counts.rules });
  }

  const highlights: PresentationCardHighlight[] = loaded.items.slice(0, 5).map(w => ({
    label: w.slug || w.workspaceId,
    status: w.state,
    ...(w.counts && w.counts.specifications !== null
      ? { detail: `${w.counts.specifications} specs · ${w.counts.notes ?? 0} notes · ${w.counts.rules ?? 0} rules` }
      : {}),
  }));

  const badges: PresentationCardBadge[] = [];
  if (artifactDetail) {
    badges.push({ label: artifactDetail.family, tone: 'blue' });
  }
  if (globalLifecycle.inFlightCount > 0) {
    badges.push({ label: `${globalLifecycle.inFlightCount} in flight`, tone: 'cyan' });
  }

  const title = artifactDetail
    ? artifactDetail.title
    : loaded.selectedItem
      ? loaded.selectedItem.slug || loaded.selectedItem.workspaceId
      : effectiveWorkspaceId ?? 'WorkBundle';
  const subtitle = artifactDetail
    ? `${loaded.selectedItem?.slug ?? effectiveWorkspaceId ?? ''} · ${artifactDetail.id}`.replace(/^ · /, '')
    : loaded.items.length > 0
      ? `${availableCount} of ${loaded.items.length} registered workspace${loaded.items.length === 1 ? '' : 's'} available`
      : 'No registered workspaces discovered yet';
  const summary = artifactDetail?.purpose
    ?? artifactDetail?.taskPlanGoal
    ?? (hasContent
      ? 'Inspect lifecycle stages, flows, open questions, and execution timelines in this pane.'
      : 'Register a WorkBundle workspace to present specifications, plans, and flows here.');

  const cardInput: BuildPresentationCardInput = {
    title,
    subtitle,
    workspaceId: effectiveWorkspaceId,
    workspaceLabel: loaded.workspace?.slug ?? loaded.selectedItem?.slug,
    view,
    section: args.section,
    lifecycleStage,
    status: args.delivery?.status ?? (hasContent ? 'available' : 'empty'),
    summary,
    activePhase: globalLifecycle.activePhaseTitle ?? globalLifecycle.activePhaseId ?? undefined,
    activeTask: globalLifecycle.activeTaskTitle ?? globalLifecycle.activeTaskId ?? undefined,
    blockingOpenQuestions,
    stageCounts: globalLifecycle.stageCounts,
    ...(badges.length > 0 ? { badges } : {}),
    ...(metrics.length > 0 ? { metrics } : {}),
    ...(highlights.length > 0 ? { highlights } : {}),
    ...(safeUrl ? { url: safeUrl } : {}),
    ...(args.delivery ? { delivery: args.delivery } : {}),
    updatedAt: globalLifecycle.lastUpdated ?? undefined,
    empty: !hasContent,
    initialTab,
    ...(args.nodeId ? { focusedNodeId: args.nodeId } : {}),
    globalLifecycle,
    ...(artifactDetail ? { artifact: artifactDetail } : {}),
    ...(semanticFlow ? { semanticFlow } : {}),
    ...(workspaceContext ? { workspaceContext } : {}),
    capabilities: {
      interactiveQueries: true,
      ...(safeUrl ? { fullBrowserUrl: safeUrl } : {}),
    },
  };

  const card = buildPresentationCard(cardInput);
  return {
    state: hasContent ? 'available' : 'empty',
    ...(effectiveWorkspaceId ? { effectiveWorkspaceId } : {}),
    workspaces: loaded.items.map(w => ({
      workspaceId: w.workspaceId,
      slug: w.slug,
      state: w.state,
    })),
    ...(safeUrl ? { url: safeUrl } : {}),
    card,
    cardInput,
  };
}

const SAFE_QUERY_REASONS = new Set([
  'FLOW_UNAVAILABLE',
  'FLOW_READ_CANCELLED',
  'FLOW_REFERENCE_UNAVAILABLE',
  'WORKSPACE_UNAVAILABLE',
  'RECORD_UNAVAILABLE',
  'TARGET_UNAVAILABLE',
  'CONTENT_UNAVAILABLE',
  'OBSERVATION_UNAVAILABLE',
  'PRESENTATION_EXPIRED',
  'PRESENTATION_CANCELLED',
  'RUNTIME_UNAVAILABLE',
  'CHANNEL_NOT_OPEN',
  'CHANNEL_REVOKED',
  'REPOSITORY_UNAVAILABLE',
  'REPOSITORY_READ_CANCELLED',
]);

function safeQueryReason(value: unknown, fallback: string): string {
  const candidate = value instanceof Error ? value.message : typeof value === 'string' ? value : undefined;
  return candidate && SAFE_QUERY_REASONS.has(candidate) ? candidate : fallback;
}

function boundResponse<T extends AppQueryResponse>(response: T): T {
  const scrubbed = scrubSecretsDeep(response, 2048);
  return enforceAppQueryResponseBudget(scrubbed, MAX_PRESENTATION_PAYLOAD_BYTES);
}

export async function handleAppQuery(
  facade: ObservationFacade,
  runtime: RuntimeDiscoverClient | undefined,
  input: AppQueryRequest,
  signal?: AbortSignal,
): Promise<AppQueryResponse> {
  checkAborted(signal);
  switch (input.operation) {
    case 'workspace_overview': {
      try {
        const pane = await buildPanePayload(
          facade,
          runtime,
          { workspaceId: input.workspaceId, view: 'overview' },
          signal,
        );
        return boundResponse({
          ok: true,
          operation: 'workspace_overview',
          card: pane.card,
          ...(pane.card.globalLifecycle ? { globalLifecycle: pane.card.globalLifecycle } : {}),
          ...(pane.card.workspaceContext ? { workspaceContext: pane.card.workspaceContext } : {}),
        });
      } catch (error) {
        return {
          ok: false,
          operation: 'workspace_overview',
          reason: safeQueryReason(error, 'WORKSPACE_UNAVAILABLE'),
        };
      }
    }

    case 'artifact_detail': {
      try {
        const loaded = await loadWorkspaceData(facade, input.workspaceId, signal);
        const { artifact: resolvedArtifact, sourceSpec, explicitTargetRequested } = resolveArtifactTarget(
          loaded.workspace,
          input,
          { allowDefault: true },
        );
        if (!resolvedArtifact) {
          return {
            ok: false,
            operation: 'artifact_detail',
            reason: explicitTargetRequested ? 'RECORD_UNAVAILABLE' : 'TARGET_UNAVAILABLE',
          };
        }
        const globalLifecycle = sanitizeGlobalLifecycle(
          buildGlobalLifecycle(loaded, resolvedArtifact, sourceSpec),
        );
        const matchingSummary = findMatchingSummary(
          loaded.workspace?.specLifecycles ?? [],
          resolvedArtifact,
          sourceSpec,
        );
        const artifact = sanitizeArtifactDetail(
          buildArtifactDetail(loaded.workspace, resolvedArtifact, sourceSpec, matchingSummary),
        );
        const pane = await buildPanePayload(
          facade,
          runtime,
          {
            workspaceId: input.workspaceId,
            recordKey: input.recordKey ?? resolvedArtifact.recordKey,
            specificationId: !input.recordKey && !resolvedArtifact.recordKey ? input.specificationId : undefined,
            planId: !input.recordKey && !resolvedArtifact.recordKey ? input.planId : undefined,
            taskId: !input.recordKey && !resolvedArtifact.recordKey ? input.taskId : undefined,
            section: input.section as SectionAnchor | undefined,
          },
          signal,
        );
        return boundResponse({
          ok: true,
          operation: 'artifact_detail',
          card: pane.card,
          ...(artifact ? { artifact } : {}),
          ...(globalLifecycle ? { globalLifecycle } : {}),
        });
      } catch (error) {
        return {
          ok: false,
          operation: 'artifact_detail',
          reason: safeQueryReason(error, 'RECORD_UNAVAILABLE'),
        };
      }
    }

    case 'semantic_flow': {
      const flowRes = await fetchSemanticFlow(
        facade,
        {
          workspaceId: input.workspaceId,
          modelId: input.modelId,
          nodeId: input.nodeId,
          scope: input.scope,
          parentId: input.parentId,
        },
        signal,
      );
      if (!flowRes.ok) {
        return {
          ok: false,
          operation: 'semantic_flow',
          reason: flowRes.reason,
        };
      }
      const semanticFlow = sanitizeFlowGraph(flowRes.flow);
      return boundResponse({
        ok: true,
        operation: 'semantic_flow',
        ...(semanticFlow ? { semanticFlow } : {}),
      });
    }

    case 'workspace_context': {
      try {
        const loaded = await loadWorkspaceData(facade, input.workspaceId, signal);
        const rawContext = buildWorkspaceContext(
          loaded.workspace,
          loaded.effectiveWorkspaceId ?? input.workspaceId,
          input.category ?? 'all',
        );
        if (!rawContext) {
          return {
            ok: false,
            operation: 'workspace_context',
            reason: 'WORKSPACE_UNAVAILABLE',
          };
        }
        const workspaceContext = sanitizeWorkspaceContext(rawContext);
        return boundResponse({
          ok: true,
          operation: 'workspace_context',
          ...(workspaceContext ? { workspaceContext } : {}),
        });
      } catch (error) {
        return {
          ok: false,
          operation: 'workspace_context',
          reason: safeQueryReason(error, 'WORKSPACE_UNAVAILABLE'),
        };
      }
    }
  }
}
