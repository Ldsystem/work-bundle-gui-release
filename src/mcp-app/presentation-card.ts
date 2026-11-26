/**
 * Self-contained SEP-1865 MCP App (protocolVersion 2026-01-26) client & DOM renderer
 * for WorkBundle GUI presentation cards. Zero external runtime dependencies and
 * zero DOM string-injection sinks of untrusted data.
 */

import { PRESENTATION_CARD_STYLES } from './styles.ts';
import type {
  AppQueryRequest,
  AppQueryResponse,
  ArtifactDetailData,
  AttentionItemSummary,
  BadgeTone,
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
  PresentationCardStageCounts,
  PresentationCardTab,
  RecentOutcomeSummary,
  TimelinePhaseData,
  TimelinePlanData,
  TimelineTaskData,
  WorkspaceContextData,
  WorkspaceSummaryItem,
} from './types.ts';
import {
  createDefaultPresentationUiState,
  isHydratedCard,
  renderHydratedApp,
  renderLegacyFlatCard,
  type PresentationUiState,
  type PresentationViewCallbacks,
} from './views.ts';

export { PRESENTATION_CARD_STYLES };
export type {
  AppQueryRequest,
  AppQueryResponse,
  ArtifactDetailData,
  AttentionItemSummary,
  BadgeTone,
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
  PresentationCardStageCounts,
  PresentationCardTab,
  RecentOutcomeSummary,
  TimelinePhaseData,
  TimelinePlanData,
  TimelineTaskData,
  WorkspaceContextData,
  WorkspaceSummaryItem,
};

export const MCP_APP_PROTOCOL_VERSION = '2026-01-26' as const;
export const MCP_APP_INFO = {
  name: 'work-bundle-gui-presentation',
  version: '0.2.0',
} as const;

const MAX_IN_FLIGHT_TOOL_CALLS = 4;

export type JsonRpcId = string | number;

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcSuccessResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result: Record<string, unknown>;
}

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcMessage =
  | JsonRpcRequest
  | JsonRpcNotification
  | JsonRpcSuccessResponse
  | JsonRpcErrorResponse;

export interface SafeAreaInsets {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

export interface HostContext {
  theme?: 'light' | 'dark' | string;
  displayMode?: string;
  locale?: string;
  timeZone?: string;
  platform?: string;
  safeAreaInsets?: SafeAreaInsets;
  styles?: {
    variables?: Record<string, string>;
  };
  containerDimensions?: {
    width?: number;
    height?: number;
    maxWidth?: number;
    maxHeight?: number;
  };
}

export interface HostCapabilities {
  openLinks?: Record<string, unknown> | boolean;
  serverTools?: Record<string, unknown> | boolean;
  message?: Record<string, unknown> | boolean;
  updateModelContext?: Record<string, unknown> | boolean;
  [key: string]: unknown;
}

export type PresentationAppPhase =
  | 'connecting'
  | 'idle'
  | 'loading'
  | 'ready'
  | 'cancelled'
  | 'error'
  | 'torn-down';

export interface PresentationAppState {
  phase: PresentationAppPhase;
  toolInput: Record<string, unknown> | null;
  card: PresentationCardData | null;
  cancelReason: string | null;
  errorMessage: string | null;
  lastLinkStatus: string | null;
}

export interface DomStyleLike {
  setProperty(name: string, value: string): void;
  colorScheme?: string;
}

export interface DomElementLike {
  tagName?: string;
  id?: string;
  className: string;
  textContent: string | null;
  disabled?: boolean;
  value?: string;
  open?: boolean;
  hidden?: boolean | string;
  tabIndex?: number;
  selected?: boolean;
  style?: DomStyleLike;
  setAttribute(name: string, value: string): void;
  getAttribute?(name: string): string | null;
  removeAttribute?(name: string): void;
  appendChild<T extends DomElementLike>(child: T): T;
  replaceChildren(...nodes: DomElementLike[]): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  focus?: () => void;
  scrollIntoView?: (options?: unknown) => void;
  getBoundingClientRect?: () => { width: number; height: number };
  scrollWidth?: number;
  scrollHeight?: number;
}

export interface DomDocumentLike {
  documentElement?: {
    setAttribute(name: string, value: string): void;
    style: DomStyleLike;
  };
  head?: DomElementLike | null;
  body?: DomElementLike | null;
  createElement(tagName: string): DomElementLike;
  createElementNS?(namespaceURI: string, qualifiedName: string): DomElementLike;
  getElementById?(id: string): DomElementLike | null;
}

export interface MessageEventLike {
  source: unknown;
  data: unknown;
  origin?: string;
}

export interface MessageTargetLike {
  postMessage(message: unknown, targetOrigin: string): void;
}

export interface ResizeObserverLike {
  observe(target: DomElementLike): void;
  disconnect(): void;
}

export interface PresentationAppEnv {
  parent: MessageTargetLike;
  document: DomDocumentLike;
  root: DomElementLike;
  addMessageListener(listener: (event: MessageEventLike) => void): void;
  removeMessageListener(listener: (event: MessageEventLike) => void): void;
  createResizeObserver?: (callback: () => void) => ResizeObserverLike;
  targetOrigin?: string;
}

export interface PresentationAppClient {
  start(): void;
  dispose(): void;
  openLink(url: string): boolean;
  reportSize(width?: number, height?: number): void;
  callServerTool(name: string, args?: Record<string, unknown>): Promise<Record<string, unknown>>;
  sendMessage(text: string): Promise<boolean>;
  updateModelContext(text: string): Promise<boolean>;
  getState(): PresentationAppState;
  getHostContext(): HostContext;
  getHostCapabilities(): HostCapabilities;
  isInitialized(): boolean;
  isDisposed(): boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asNullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  return asString(value);
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.map(asString).filter((s): s is string => s !== undefined);
  return out;
}

/** Validate that a URL is strictly a loopback HTTP URL (http://127.0.0.1 or http://localhost) with no embedded credentials. */
export function isLoopbackHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return false;
  if (/[\u0000-\u001f\u007f]/.test(value) || value.trim() !== value) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:') return false;
  if (parsed.username !== '' || parsed.password !== '') return false;
  const host = parsed.hostname.toLowerCase();
  return host === '127.0.0.1' || host === 'localhost';
}

/** Validate a JSON-RPC 2.0 frame payload before dispatching. */
export function isValidJsonRpcMessage(payload: unknown): payload is JsonRpcMessage {
  if (!isRecord(payload) || payload.jsonrpc !== '2.0') return false;
  const hasId = typeof payload.id === 'string' || (typeof payload.id === 'number' && Number.isFinite(payload.id));
  if (typeof payload.method === 'string' && payload.method.length > 0) {
    if (payload.params !== undefined && !isRecord(payload.params)) return false;
    return true;
  }
  if (!hasId) return false;
  const hasResult = isRecord(payload.result);
  const hasError = isRecord(payload.error) && typeof payload.error.code === 'number' && typeof payload.error.message === 'string';
  return hasResult !== hasError;
}

function normalizeStageCounts(value: unknown): PresentationCardStageCounts | undefined {
  if (!isRecord(value)) return undefined;
  const total = asNumber(value.total);
  if (total === undefined) return undefined;
  return {
    total,
    planned: asNumber(value.planned) ?? 0,
    inProgress: asNumber(value.inProgress) ?? 0,
    completed: asNumber(value.completed) ?? 0,
    blocked: asNumber(value.blocked) ?? 0,
    accepted: asNumber(value.accepted) ?? 0,
  };
}

const ALLOWED_BADGE_TONES = new Set(['cyan', 'blue', 'green', 'amber', 'red', 'purple', 'muted']);
const ALLOWED_TABS = new Set<PresentationCardTab>(['activity', 'overview', 'flows', 'questions', 'timeline']);
const ALLOWED_STAGES = new Set<LifecycleStage>([
  'drafting',
  'settled',
  'executing',
  'reviewing',
  'accepted',
  'blocked',
  'archived',
]);
const ALLOWED_FLOW_MODES = new Set<FlowGraphData['mode']>(['business', 'implementation', 'steps', 'model']);
const ALLOWED_OBLIGATION_KINDS = new Set<ObligationItem['kind']>([
  'requirement',
  'interface',
  'constraint',
  'acceptance',
  'validation',
  'other',
]);
const ALLOWED_QUESTION_BUCKETS = new Set<OpenQuestionItem['bucket']>(['blocking', 'open', 'resolved']);

function asLifecycleStage(value: unknown): LifecycleStage | undefined {
  const s = asString(value);
  return s && ALLOWED_STAGES.has(s as LifecycleStage) ? (s as LifecycleStage) : undefined;
}

function normalizeFlowGraph(value: unknown): FlowGraphData | undefined {
  if (!isRecord(value)) return undefined;
  const modeRaw = asString(value.mode);
  const mode: FlowGraphData['mode'] =
    modeRaw && ALLOWED_FLOW_MODES.has(modeRaw as FlowGraphData['mode'])
      ? (modeRaw as FlowGraphData['mode'])
      : 'business';
  const nodes: FlowNodeData[] = [];
  if (Array.isArray(value.nodes)) {
    for (const raw of value.nodes) {
      if (!isRecord(raw)) continue;
      const id = asString(raw.id);
      if (!id) continue;
      nodes.push({
        id,
        title: asString(raw.title) ?? id,
        kind: asString(raw.kind) ?? 'node',
        summary: asString(raw.summary),
        semanticState: asString(raw.semanticState),
        obligationIds: asStringArray(raw.obligationIds),
        decisionIds: asStringArray(raw.decisionIds),
        questionIds: asStringArray(raw.questionIds),
        evidenceCount: asNumber(raw.evidenceCount),
        childCount: asNumber(raw.childCount),
        expandable: typeof raw.expandable === 'boolean' ? raw.expandable : undefined,
        parentId: asString(raw.parentId),
        repositoryIds: asStringArray(raw.repositoryIds),
      });
    }
  }
  const edges: FlowEdgeData[] = [];
  if (Array.isArray(value.edges)) {
    for (const raw of value.edges) {
      if (!isRecord(raw)) continue;
      const sourceId = asString(raw.sourceId);
      const targetId = asString(raw.targetId);
      if (!sourceId || !targetId) continue;
      edges.push({
        id: asString(raw.id) ?? `${sourceId}->${targetId}`,
        sourceId,
        targetId,
        kind: asString(raw.kind) ?? 'relates',
        label: asString(raw.label),
        condition: asString(raw.condition),
      });
    }
  }
  const breadcrumbs: Array<{ id: string; label: string }> = [];
  if (Array.isArray(value.breadcrumbs)) {
    for (const b of value.breadcrumbs) {
      if (!isRecord(b)) continue;
      const id = asString(b.id);
      if (!id) continue;
      breadcrumbs.push({ id, label: asString(b.label) ?? id });
    }
  }
  const availability = asString(value.availability);
  return {
    mode,
    title: asString(value.title) ?? 'Flowchart',
    sourceId: asString(value.sourceId),
    parentId: asString(value.parentId),
    breadcrumbs: breadcrumbs.length > 0 ? breadcrumbs : undefined,
    basisSummary: asString(value.basisSummary),
    availability:
      availability === 'available' || availability === 'partial' || availability === 'unavailable'
        ? availability
        : undefined,
    nodes,
    edges,
    truncated: typeof value.truncated === 'boolean' ? value.truncated : undefined,
  };
}

function normalizeGlobalLifecycle(value: unknown): GlobalLifecycleState | undefined {
  if (!isRecord(value)) return undefined;
  const workspaces: WorkspaceSummaryItem[] = [];
  if (Array.isArray(value.workspaces)) {
    for (const w of value.workspaces) {
      if (!isRecord(w)) continue;
      const workspaceId = asString(w.workspaceId);
      if (!workspaceId) continue;
      workspaces.push({
        workspaceId,
        slug: asString(w.slug) ?? workspaceId,
        state: w.state === 'unavailable' ? 'unavailable' : 'available',
        reason: asString(w.reason),
        specsCount: asNumber(w.specsCount),
        notesCount: asNumber(w.notesCount),
        rulesCount: asNumber(w.rulesCount),
        inFlightCount: asNumber(w.inFlightCount),
        blockingCount: asNumber(w.blockingCount),
      });
    }
  }

  const attentionItems: AttentionItemSummary[] = [];
  if (Array.isArray(value.attentionItems)) {
    for (const item of value.attentionItems) {
      if (!isRecord(item)) continue;
      const id = asString(item.id);
      if (!id) continue;
      attentionItems.push({
        id,
        title: asString(item.title) ?? id,
        family: asString(item.family) ?? 'artifact',
        stage: asLifecycleStage(item.stage) ?? 'drafting',
        status: asNullableString(item.status),
        path: asString(item.path),
        recordKey: asString(item.recordKey),
        planId: asNullableString(item.planId),
        activeTaskId: asNullableString(item.activeTaskId),
        blockingOpenQuestions: asNumber(item.blockingOpenQuestions) ?? 0,
        stageCounts: normalizeStageCounts(item.stageCounts) ?? {
          total: 0,
          planned: 0,
          inProgress: 0,
          completed: 0,
          blocked: 0,
          accepted: 0,
        },
        reason: asString(item.reason) ?? '',
        lastUpdated: asNullableString(item.lastUpdated),
      });
    }
  }

  const recentOutcomes: RecentOutcomeSummary[] = [];
  if (Array.isArray(value.recentOutcomes)) {
    for (const o of value.recentOutcomes) {
      if (!isRecord(o)) continue;
      const id = asString(o.id);
      if (!id) continue;
      recentOutcomes.push({
        id,
        family: asString(o.family) ?? 'artifact',
        title: asString(o.title) ?? id,
        planId: asNullableString(o.planId),
        taskId: asNullableString(o.taskId),
        verdictOrStatus: asNullableString(o.verdictOrStatus) ?? null,
        recordedAt: asNullableString(o.recordedAt) ?? null,
        recordKey: asString(o.recordKey),
      });
    }
  }

  return {
    workspaceId: asString(value.workspaceId),
    workspaceSlug: asString(value.workspaceSlug),
    primarySpecId: asString(value.primarySpecId),
    primarySpecRecordKey: asString(value.primarySpecRecordKey),
    primarySpecTitle: asString(value.primarySpecTitle),
    primarySpecFamily: asString(value.primarySpecFamily),
    stage: asLifecycleStage(value.stage),
    specStatus: asNullableString(value.specStatus),
    planId: asNullableString(value.planId),
    planStatus: asNullableString(value.planStatus),
    activePhaseId: asNullableString(value.activePhaseId),
    activePhaseTitle: asNullableString(value.activePhaseTitle),
    activeTaskId: asNullableString(value.activeTaskId),
    activeTaskTitle: asNullableString(value.activeTaskTitle),
    blockingOpenQuestions: asNumber(value.blockingOpenQuestions) ?? 0,
    blockedTasksCount: asNumber(value.blockedTasksCount) ?? 0,
    reviewingCount: asNumber(value.reviewingCount) ?? 0,
    inFlightCount: asNumber(value.inFlightCount) ?? 0,
    activeTaskPlansCount: asNumber(value.activeTaskPlansCount) ?? 0,
    blockedTaskIds: asStringArray(value.blockedTaskIds),
    reviewTaskIds: asStringArray(value.reviewTaskIds),
    stageCounts: normalizeStageCounts(value.stageCounts),
    activeOwner: asNullableString(value.activeOwner),
    amendmentDivergence:
      typeof value.amendmentDivergence === 'boolean' || value.amendmentDivergence === null
        ? value.amendmentDivergence
        : undefined,
    lastUpdated: asNullableString(value.lastUpdated),
    source: asString(value.source),
    workspaces: Array.isArray(value.workspaces) ? workspaces : undefined,
    attentionItems: Array.isArray(value.attentionItems) ? attentionItems : undefined,
    recentOutcomes: Array.isArray(value.recentOutcomes) ? recentOutcomes : undefined,
  };
}

function normalizeArtifactDetail(value: unknown): ArtifactDetailData | undefined {
  if (!isRecord(value)) return undefined;
  const id = asString(value.id);
  if (!id) return undefined;

  const obligations: ObligationItem[] = [];
  if (Array.isArray(value.obligations)) {
    for (const o of value.obligations) {
      if (!isRecord(o)) continue;
      const oId = asString(o.id);
      const text = asString(o.text);
      if (!oId || !text) continue;
      const rawKind = asString(o.kind);
      const kind: ObligationItem['kind'] =
        rawKind && ALLOWED_OBLIGATION_KINDS.has(rawKind as ObligationItem['kind'])
          ? (rawKind as ObligationItem['kind'])
          : 'other';
      obligations.push({
        id: oId,
        kind,
        rawKind: asString(o.rawKind),
        title: asString(o.title),
        status: asString(o.status),
        severity: asString(o.severity),
        text,
        linkedNodeIds: asStringArray(o.linkedNodeIds),
      });
    }
  }

  const decisions: DecisionItem[] = [];
  if (Array.isArray(value.decisions)) {
    for (const d of value.decisions) {
      if (!isRecord(d)) continue;
      const dId = asString(d.id);
      if (!dId) continue;
      decisions.push({
        id: dId,
        title: asString(d.title) ?? dId,
        rationale: asString(d.rationale),
        alternatives: asStringArray(d.alternatives),
        obligationIds: asStringArray(d.obligationIds),
        linkedNodeIds: asStringArray(d.linkedNodeIds),
      });
    }
  }

  const openQuestions: OpenQuestionItem[] = [];
  if (Array.isArray(value.openQuestions)) {
    for (const q of value.openQuestions) {
      if (!isRecord(q)) continue;
      const qId = asString(q.id);
      const prompt = asString(q.prompt);
      if (!qId || !prompt) continue;
      const bucketRaw = asString(q.bucket);
      const bucket: OpenQuestionItem['bucket'] =
        bucketRaw && ALLOWED_QUESTION_BUCKETS.has(bucketRaw as OpenQuestionItem['bucket'])
          ? (bucketRaw as OpenQuestionItem['bucket'])
          : 'open';
      openQuestions.push({
        id: qId,
        prompt,
        bucket,
        scope: asString(q.scope),
        source: asString(q.source),
        status: asString(q.status),
        requiredResolution: asString(q.requiredResolution),
        advisedOptions: asStringArray(q.advisedOptions),
        resolution: asString(q.resolution),
        linkedNodeIds: asStringArray(q.linkedNodeIds),
      });
    }
  }

  const taskPlanSteps: Array<{ id: string; summary: string; sourceNodeIds?: string[] }> = [];
  if (Array.isArray(value.taskPlanSteps)) {
    for (const s of value.taskPlanSteps) {
      if (!isRecord(s)) continue;
      const sId = asString(s.id);
      const summary = asString(s.summary);
      if (!sId || !summary) continue;
      taskPlanSteps.push({
        id: sId,
        summary,
        sourceNodeIds: asStringArray(s.sourceNodeIds),
      });
    }
  }

  const timelines: TimelinePlanData[] = [];
  if (Array.isArray(value.timelines)) {
    for (const plan of value.timelines) {
      if (!isRecord(plan)) continue;
      const pId = asString(plan.id);
      if (!pId) continue;
      const phases: TimelinePhaseData[] = [];
      if (Array.isArray(plan.phases)) {
        for (const ph of plan.phases) {
          if (!isRecord(ph)) continue;
          const phId = asString(ph.id);
          if (!phId) continue;
          const tasks: TimelineTaskData[] = [];
          if (Array.isArray(ph.tasks)) {
            for (const t of ph.tasks) {
              if (!isRecord(t)) continue;
              const tId = asString(t.id);
              if (!tId) continue;
              tasks.push({
                id: tId,
                title: asString(t.title) ?? tId,
                status: asNullableString(t.status) ?? null,
                acceptanceStatus: asString(t.acceptanceStatus),
                order: asNumber(t.order) ?? tasks.length,
                objective: asString(t.objective),
                steps: asStringArray(t.steps),
                dependsOn: asStringArray(t.dependsOn),
                validationSummary: asStringArray(t.validationSummary),
                targetFiles: asStringArray(t.targetFiles),
                sourceFiles: asStringArray(t.sourceFiles),
                bindingSummary: asNullableString(t.bindingSummary),
                elapsedLabel: asNullableString(t.elapsedLabel),
                reviewSummary: asNullableString(t.reviewSummary),
                reviewVerdict: asNullableString(t.reviewVerdict),
                acceptedAt: asNullableString(t.acceptedAt),
              });
            }
          }
          phases.push({
            id: phId,
            title: asString(ph.title) ?? phId,
            status: asNullableString(ph.status) ?? null,
            order: asNumber(ph.order) ?? phases.length,
            stageCounts: normalizeStageCounts(ph.stageCounts),
            tasks,
          });
        }
      }
      timelines.push({
        id: pId,
        title: asString(plan.title) ?? pId,
        status: asNullableString(plan.status) ?? null,
        specificationId: asString(plan.specificationId),
        stageCounts: normalizeStageCounts(plan.stageCounts),
        phases,
      });
    }
  }

  return {
    recordKey: asString(value.recordKey),
    id,
    title: asString(value.title) ?? id,
    family: asString(value.family) ?? 'artifact',
    schemaVersion: asNumber(value.schemaVersion),
    status: asNullableString(value.status) ?? null,
    lifecycle: asString(value.lifecycle) ?? 'drafting',
    path: asString(value.path),
    purpose: asString(value.purpose),
    initialUserPurpose: asString(value.initialUserPurpose),
    tags: asStringArray(value.tags),
    repositoryIds: asStringArray(value.repositoryIds),
    obligations: Array.isArray(value.obligations) ? obligations : undefined,
    decisions: Array.isArray(value.decisions) ? decisions : undefined,
    openQuestions: Array.isArray(value.openQuestions) ? openQuestions : undefined,
    taskPlanGoal: asString(value.taskPlanGoal),
    taskPlanSteps: Array.isArray(value.taskPlanSteps) ? taskPlanSteps : undefined,
    taskPlanOutcomeSummary: asString(value.taskPlanOutcomeSummary),
    businessFlow: normalizeFlowGraph(value.businessFlow),
    implementationFlow: normalizeFlowGraph(value.implementationFlow),
    stepFlow: normalizeFlowGraph(value.stepFlow),
    timelines: Array.isArray(value.timelines) ? timelines : undefined,
  };
}

function normalizeWorkspaceContext(value: unknown): WorkspaceContextData | undefined {
  if (!isRecord(value)) return undefined;
  const workspaceId = asString(value.workspaceId);
  if (!workspaceId) return undefined;

  const agendas: WorkspaceContextData['agendas'] = [];
  if (Array.isArray(value.agendas)) {
    for (const a of value.agendas) {
      if (!isRecord(a)) continue;
      const id = asString(a.id);
      if (!id) continue;
      agendas.push({
        id,
        title: asString(a.title) ?? id,
        status: asNullableString(a.status) ?? null,
        goal: asString(a.goal),
        sprintCount: asNumber(a.sprintCount),
        memberCount: asNumber(a.memberCount),
        recordKey: asString(a.recordKey),
      });
    }
  }

  const sprints: WorkspaceContextData['sprints'] = [];
  if (Array.isArray(value.sprints)) {
    for (const s of value.sprints) {
      if (!isRecord(s)) continue;
      const id = asString(s.id);
      if (!id) continue;
      sprints.push({
        id,
        title: asString(s.title) ?? id,
        status: asNullableString(s.status) ?? null,
        goal: asString(s.goal),
        memberCount: asNumber(s.memberCount),
        recordKey: asString(s.recordKey),
      });
    }
  }

  const notes: WorkspaceContextData['notes'] = [];
  if (Array.isArray(value.notes)) {
    for (const n of value.notes) {
      if (!isRecord(n)) continue;
      const id = asString(n.id);
      if (!id) continue;
      notes.push({
        id,
        title: asString(n.title) ?? id,
        status: asNullableString(n.status) ?? null,
        tags: asStringArray(n.tags) ?? [],
        summary: asString(n.summary),
      });
    }
  }

  const repositories: WorkspaceContextData['repositories'] = [];
  if (Array.isArray(value.repositories)) {
    for (const r of value.repositories) {
      if (!isRecord(r)) continue;
      const id = asString(r.id);
      if (!id) continue;
      repositories.push({
        id,
        available: r.available === true,
        branch: asString(r.branch),
        head: asString(r.head),
        dirty: typeof r.dirty === 'boolean' ? r.dirty : undefined,
        latestCommitSubject: asString(r.latestCommitSubject),
        reason: asString(r.reason),
      });
    }
  }

  return { workspaceId, agendas, sprints, notes, repositories };
}

function normalizeRawPresentationCard(
  rawCard: Record<string, unknown>,
  safeUrl: string | undefined,
  fallbackSelection: Record<string, unknown> | null,
  fallbackDelivery: Record<string, unknown> | null,
): PresentationCardData {
  const badges: PresentationCardBadge[] = [];
  if (Array.isArray(rawCard.badges)) {
    for (const b of rawCard.badges) {
      if (!isRecord(b)) continue;
      const label = asString(b.label);
      if (!label) continue;
      const toneRaw = asString(b.tone);
      const tone: PresentationCardBadge['tone'] =
        toneRaw && ALLOWED_BADGE_TONES.has(toneRaw) ? (toneRaw as PresentationCardBadge['tone']) : 'muted';
      badges.push({ label, tone });
    }
  }

  const metrics: PresentationCardMetric[] = [];
  if (Array.isArray(rawCard.metrics)) {
    for (const m of rawCard.metrics) {
      if (!isRecord(m)) continue;
      const label = asString(m.label);
      const value =
        typeof m.value === 'number' && Number.isFinite(m.value) ? m.value : asString(m.value);
      if (label && value !== undefined) {
        metrics.push({ label, value });
      }
    }
  }

  const highlights: PresentationCardHighlight[] = [];
  if (Array.isArray(rawCard.highlights)) {
    for (const h of rawCard.highlights) {
      if (!isRecord(h)) continue;
      const label = asString(h.label);
      if (!label) continue;
      const entry: PresentationCardHighlight = { label };
      const detail = asString(h.detail);
      const status = asString(h.status);
      if (detail) entry.detail = detail;
      if (status) entry.status = status;
      highlights.push(entry);
    }
  }

  const initialTabRaw = asString(rawCard.initialTab);
  const initialTab: PresentationCardTab | undefined =
    initialTabRaw && ALLOWED_TABS.has(initialTabRaw as PresentationCardTab)
      ? (initialTabRaw as PresentationCardTab)
      : undefined;

  let capabilities: PresentationCardData['capabilities'];
  if (isRecord(rawCard.capabilities)) {
    const fullUrlCandidate = asString(rawCard.capabilities.fullBrowserUrl);
    const fullBrowserUrl = isLoopbackHttpUrl(fullUrlCandidate) ? fullUrlCandidate : undefined;
    const interactiveQueries =
      typeof rawCard.capabilities.interactiveQueries === 'boolean'
        ? rawCard.capabilities.interactiveQueries
        : undefined;
    if (interactiveQueries !== undefined || fullBrowserUrl !== undefined) {
      capabilities = {
        ...(interactiveQueries !== undefined ? { interactiveQueries } : {}),
        ...(fullBrowserUrl !== undefined ? { fullBrowserUrl } : {}),
      };
    }
  }

  return {
    title: asString(rawCard.title) ?? 'WorkBundle Presentation',
    subtitle: asString(rawCard.subtitle),
    workspaceId: asString(rawCard.workspaceId) ?? asString(fallbackSelection?.workspaceId),
    workspaceLabel: asString(rawCard.workspaceLabel),
    view: asString(rawCard.view) ?? asString(fallbackSelection?.workspaceView),
    section: asString(rawCard.section),
    lifecycleStage: asString(rawCard.lifecycleStage),
    status: asString(rawCard.status),
    summary: asString(rawCard.summary),
    activePhase: asString(rawCard.activePhase),
    activeTask: asString(rawCard.activeTask),
    blockingOpenQuestions: asNumber(rawCard.blockingOpenQuestions),
    stageCounts: normalizeStageCounts(rawCard.stageCounts),
    badges: badges.length > 0 ? badges : undefined,
    metrics: metrics.length > 0 ? metrics : undefined,
    highlights: highlights.length > 0 ? highlights : undefined,
    url: safeUrl,
    deliveryStatus: asString(rawCard.deliveryStatus) ?? asString(fallbackDelivery?.status),
    deliveryReason: asString(rawCard.deliveryReason) ?? asString(fallbackDelivery?.reason),
    updatedAt: asString(rawCard.updatedAt),
    empty: typeof rawCard.empty === 'boolean' ? rawCard.empty : undefined,
    initialTab,
    focusedNodeId: asString(rawCard.focusedNodeId),
    globalLifecycle: normalizeGlobalLifecycle(rawCard.globalLifecycle),
    artifact: normalizeArtifactDetail(rawCard.artifact),
    semanticFlow: normalizeFlowGraph(rawCard.semanticFlow),
    workspaceContext: normalizeWorkspaceContext(rawCard.workspaceContext),
    capabilities,
  };
}

/** Extract a safe PresentationCardData payload from an MCP CallToolResult or notification params. */
export function extractPresentationCard(toolResult: unknown): PresentationCardData | null {
  if (!isRecord(toolResult)) return null;
  const structured = isRecord(toolResult.structuredContent) ? toolResult.structuredContent : toolResult;
  const rawCard = isRecord(structured.presentationCard)
    ? structured.presentationCard
    : isRecord(structured.data) && isRecord(structured.data.presentationCard)
      ? structured.data.presentationCard
      : isRecord(structured.card)
        ? structured.card
        : null;

  const fallbackData = isRecord(structured.data) ? structured.data : null;
  const fallbackSelection = fallbackData && isRecord(fallbackData.selection) ? fallbackData.selection : null;
  const fallbackDelivery = fallbackData && isRecord(fallbackData.delivery) ? fallbackData.delivery : null;
  const candidateUrl =
    asString(rawCard?.url) ??
    asString(fallbackData?.url) ??
    asString(structured.url);
  const safeUrl = isLoopbackHttpUrl(candidateUrl) ? candidateUrl : undefined;

  if (!rawCard) {
    if (!fallbackData && !fallbackSelection) return null;
    const view = asString(fallbackSelection?.workspaceView) ?? asString(structured.view);
    const workspaceId = asString(fallbackSelection?.workspaceId) ?? asString(structured.workspaceId);
    return {
      title: view ? `WorkBundle ${view}` : 'WorkBundle Presentation',
      workspaceId,
      view,
      url: safeUrl,
      deliveryStatus: asString(fallbackDelivery?.status),
      deliveryReason: asString(fallbackDelivery?.reason),
    };
  }

  return normalizeRawPresentationCard(rawCard, safeUrl, fallbackSelection, fallbackDelivery);
}

/** Extract a safe AppQueryResponse payload from a wb_gui_app_query CallToolResult. */
export function extractAppQueryResponse(toolResult: unknown): AppQueryResponse | null {
  if (!isRecord(toolResult)) return null;
  const structured = isRecord(toolResult.structuredContent) ? toolResult.structuredContent : toolResult;
  const op = asString(structured.operation);
  if (
    op !== 'workspace_overview' &&
    op !== 'artifact_detail' &&
    op !== 'semantic_flow' &&
    op !== 'workspace_context'
  ) {
    return null;
  }
  const rawCard = isRecord(structured.card) ? structured.card : null;
  const candidateCardUrl = rawCard ? asString(rawCard.url) : undefined;
  const card = rawCard
    ? normalizeRawPresentationCard(rawCard, isLoopbackHttpUrl(candidateCardUrl) ? candidateCardUrl : undefined, null, null)
    : undefined;
  return {
    ok: structured.ok === true,
    operation: op,
    reason: asString(structured.reason),
    card,
    globalLifecycle: normalizeGlobalLifecycle(structured.globalLifecycle),
    artifact: normalizeArtifactDetail(structured.artifact),
    semanticFlow: normalizeFlowGraph(structured.semanticFlow),
    workspaceContext: normalizeWorkspaceContext(structured.workspaceContext),
  };
}

const CSS_VAR_NAME_RE = /^--[a-zA-Z0-9_-]{1,64}$/;

/** Apply SEP-1865 hostContext theme, CSS variables, safeAreaInsets, and displayMode safely. */
export function applyHostContext(doc: DomDocumentLike, context: HostContext): void {
  const rootEl = doc.documentElement;
  if (!rootEl) return;

  if (context.theme === 'light' || context.theme === 'dark') {
    rootEl.setAttribute('data-theme', context.theme);
    rootEl.style.setProperty('color-scheme', context.theme);
  }
  if (typeof context.displayMode === 'string' && context.displayMode.trim()) {
    rootEl.setAttribute('data-display-mode', context.displayMode.trim());
  }
  if (context.styles?.variables && isRecord(context.styles.variables)) {
    for (const [name, value] of Object.entries(context.styles.variables)) {
      if (CSS_VAR_NAME_RE.test(name) && typeof value === 'string' && value.length <= 256 && !/[;{}]/.test(value)) {
        rootEl.style.setProperty(name, value);
      }
    }
  }
  if (context.safeAreaInsets && isRecord(context.safeAreaInsets)) {
    const sides = ['top', 'right', 'bottom', 'left'] as const;
    for (const side of sides) {
      const px = context.safeAreaInsets[side];
      if (typeof px === 'number' && Number.isFinite(px) && px >= 0 && px <= 256) {
        rootEl.style.setProperty(`--safe-area-inset-${side}`, `${px}px`);
      }
    }
  }
}

function createTextEl(doc: DomDocumentLike, tag: string, className: string, text: string): DomElementLike {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}

/** Render the presentation card using safe DOM primitives only (textContent, never string-injected markup). */
export function renderPresentationCard(
  doc: DomDocumentLike,
  root: DomElementLike,
  state: PresentationAppState,
  options?: {
    onOpenLink?: (url: string) => void;
    uiState?: PresentationUiState;
    hostCapabilities?: HostCapabilities;
    callbacks?: Partial<PresentationViewCallbacks>;
  },
): void {
  if (state.phase !== 'ready' || !state.card) {
    const card = doc.createElement('section');
    card.className = 'wb-card';
    card.setAttribute('data-phase', state.phase);

    if (state.phase === 'connecting') {
      card.appendChild(createTextEl(doc, 'h2', 'wb-card-title', 'WorkBundle'));
      card.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'Connecting to host…'));
      root.replaceChildren(card);
      return;
    }

    if (state.phase === 'loading') {
      const view = asString(state.toolInput?.view);
      const workspaceId = asString(state.toolInput?.workspaceId);
      card.appendChild(createTextEl(doc, 'h2', 'wb-card-title', 'Loading presentation…'));
      const detail = [workspaceId ? `Workspace: ${workspaceId}` : null, view ? `View: ${view}` : null]
        .filter(Boolean)
        .join(' · ');
      card.appendChild(createTextEl(doc, 'p', 'wb-card-muted', detail || 'Waiting for WorkBundle tool result.'));
      root.replaceChildren(card);
      return;
    }

    if (state.phase === 'cancelled') {
      card.appendChild(createTextEl(doc, 'h2', 'wb-card-title', 'Presentation cancelled'));
      card.appendChild(
        createTextEl(doc, 'p', 'wb-card-muted', state.cancelReason ?? 'The active presentation request was cancelled.'),
      );
      root.replaceChildren(card);
      return;
    }

    if (state.phase === 'error') {
      card.appendChild(createTextEl(doc, 'h2', 'wb-card-title', 'Presentation unavailable'));
      card.appendChild(
        createTextEl(doc, 'p', 'wb-card-muted', state.errorMessage ?? 'An error occurred while updating this view.'),
      );
      root.replaceChildren(card);
      return;
    }

    if (state.phase === 'torn-down') {
      card.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'Presentation view closed.'));
      root.replaceChildren(card);
      return;
    }

    card.appendChild(createTextEl(doc, 'h2', 'wb-card-title', 'WorkBundle'));
    card.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'Ready for orchestration presentation.'));
    root.replaceChildren(card);
    return;
  }

  const data = state.card;
  if (!isHydratedCard(data)) {
    renderLegacyFlatCard(doc, root, data, state.lastLinkStatus, isLoopbackHttpUrl, options?.onOpenLink);
    return;
  }

  const uiState = options?.uiState ?? createDefaultPresentationUiState(data);
  const noop = () => undefined;
  const callbacks: PresentationViewCallbacks = {
    isLoopbackHttpUrl,
    onOpenLink: options?.onOpenLink ?? noop,
    onTabChange: options?.callbacks?.onTabChange ?? noop,
    onSelectWorkspace: options?.callbacks?.onSelectWorkspace ?? noop,
    onRefresh: options?.callbacks?.onRefresh ?? noop,
    onSelectArtifact: options?.callbacks?.onSelectArtifact ?? noop,
    onSelectActivitySubView: options?.callbacks?.onSelectActivitySubView ?? noop,
    onFilterObligations: options?.callbacks?.onFilterObligations ?? noop,
    onFilterQuestions: options?.callbacks?.onFilterQuestions ?? noop,
    onFilterTimeline: options?.callbacks?.onFilterTimeline ?? noop,
    onFlowModeChange: options?.callbacks?.onFlowModeChange ?? noop,
    onSelectFlowNode: options?.callbacks?.onSelectFlowNode ?? noop,
    onDrillDownFlow: options?.callbacks?.onDrillDownFlow ?? noop,
    onFlowZoomChange: options?.callbacks?.onFlowZoomChange ?? noop,
    onJumpToFlowNode: options?.callbacks?.onJumpToFlowNode ?? noop,
    onDiscussQuestion: options?.callbacks?.onDiscussQuestion ?? noop,
  };

  renderHydratedApp(
    doc,
    root,
    data,
    uiState,
    options?.hostCapabilities ?? {},
    state.lastLinkStatus,
    callbacks,
  );
}

interface PendingRpcRequest {
  kind: 'tool' | 'message' | 'context';
  resolve: (value: Record<string, unknown>) => void;
  reject: (reason: Error) => void;
}

/** Create a SEP-1865 (2026-01-26) MCP App postMessage protocol client bound strictly to env.parent. */
export function createPresentationAppClient(env: PresentationAppEnv): PresentationAppClient {
  const targetOrigin = env.targetOrigin ?? '*';
  let nextRequestId = 1;
  let initializeRequestId: JsonRpcId | null = null;
  let initialized = false;
  let disposed = false;
  let hostContext: HostContext = {};
  let hostCapabilities: HostCapabilities = {};
  let resizeObserver: ResizeObserverLike | null = null;
  let lastSize: { width: number; height: number } | null = null;
  const openLinkRequestIds = new Set<JsonRpcId>();
  const pendingRequests = new Map<JsonRpcId, PendingRpcRequest>();

  const state: PresentationAppState = {
    phase: 'connecting',
    toolInput: null,
    card: null,
    cancelReason: null,
    errorMessage: null,
    lastLinkStatus: null,
  };

  let uiState: PresentationUiState = createDefaultPresentationUiState(null);

  function post(message: JsonRpcMessage): void {
    if (disposed) return;
    env.parent.postMessage(message, targetOrigin);
  }

  function countInFlightToolCalls(): number {
    let count = 0;
    for (const pending of pendingRequests.values()) {
      if (pending.kind === 'tool') count += 1;
    }
    return count;
  }

  function measureAndReportSize(explicitWidth?: number, explicitHeight?: number): void {
    if (disposed || !initialized) return;
    let width = explicitWidth;
    let height = explicitHeight;
    if (width === undefined || height === undefined) {
      const rect = env.root.getBoundingClientRect?.();
      width = width ?? Math.ceil(rect?.width ?? env.root.scrollWidth ?? 0);
      height = height ?? Math.ceil(rect?.height ?? env.root.scrollHeight ?? 0);
    }
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) return;
    if (lastSize && lastSize.width === width && lastSize.height === height) return;
    lastSize = { width, height };
    post({
      jsonrpc: '2.0',
      method: 'ui/notifications/size-changed',
      params: { width, height },
    });
  }

  function sendRpcRequest(
    kind: PendingRpcRequest['kind'],
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (disposed || !initialized) {
      return Promise.reject(new Error('Presentation client is not initialized.'));
    }
    if (kind === 'tool' && countInFlightToolCalls() >= MAX_IN_FLIGHT_TOOL_CALLS) {
      return Promise.reject(new Error(`Too many concurrent server tool calls (max ${MAX_IN_FLIGHT_TOOL_CALLS}).`));
    }
    const id = nextRequestId++;
    return new Promise((resolve, reject) => {
      pendingRequests.set(id, { kind, resolve, reject });
      post({
        jsonrpc: '2.0',
        id,
        method,
        params,
      });
    });
  }

  function callServerTool(name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return sendRpcRequest('tool', 'tools/call', { name, arguments: args });
  }

  async function sendMessage(text: string): Promise<boolean> {
    if (disposed || !initialized || !hostCapabilities.message) return false;
    const trimmed = text.trim();
    if (!trimmed) return false;
    try {
      const result = await sendRpcRequest('message', 'ui/message', {
        role: 'user',
        content: [{ type: 'text', text: trimmed }],
      });
      return result.isError !== true;
    } catch {
      return false;
    }
  }

  async function updateModelContext(text: string): Promise<boolean> {
    if (disposed || !initialized || !hostCapabilities.updateModelContext) return false;
    const trimmed = text.trim();
    if (!trimmed) return false;
    try {
      const result = await sendRpcRequest('context', 'ui/update-model-context', {
        content: [{ type: 'text', text: trimmed }],
      });
      return result.isError !== true;
    } catch {
      return false;
    }
  }

  function activeWorkspaceId(): string | undefined {
    return state.card?.globalLifecycle?.workspaceId ?? state.card?.workspaceId;
  }

  async function runAppQuery(req: AppQueryRequest): Promise<void> {
    if (disposed || !initialized) return;
    uiState = { ...uiState, queryLoading: true, queryError: null };
    render();
    try {
      const rawResult = await callServerTool('wb_gui_app_query', req as unknown as Record<string, unknown>);
      if (disposed) return;
      const parsed = extractAppQueryResponse(rawResult);
      if (!parsed || !parsed.ok) {
        uiState = {
          ...uiState,
          queryLoading: false,
          queryError: parsed?.reason ?? 'Unable to load requested WorkBundle data.',
        };
        render();
        return;
      }

      if (parsed.operation === 'workspace_overview') {
        const nextCard: PresentationCardData = parsed.card
          ? parsed.card
          : {
              ...(state.card ?? { title: 'WorkBundle' }),
              workspaceId: parsed.globalLifecycle?.workspaceId ?? req.workspaceId,
              globalLifecycle: parsed.globalLifecycle ?? state.card?.globalLifecycle,
              artifact: parsed.artifact,
              semanticFlow: parsed.semanticFlow,
              workspaceContext: parsed.workspaceContext,
            };
        state.card = nextCard;
        uiState = {
          ...createDefaultPresentationUiState(nextCard),
          queryLoading: false,
          queryError: null,
        };
      } else if (parsed.operation === 'artifact_detail') {
        const prev = state.card ?? { title: parsed.artifact?.title ?? 'Artifact' };
        const nextCard: PresentationCardData = {
          ...prev,
          ...(parsed.globalLifecycle ? { globalLifecycle: parsed.globalLifecycle } : {}),
          ...(parsed.artifact ? { artifact: parsed.artifact, title: parsed.artifact.title } : {}),
        };
        state.card = nextCard;
        const targetTab: PresentationCardTab =
          req.operation === 'artifact_detail' && req.taskId
            ? 'timeline'
            : (parsed.artifact?.openQuestions?.some(q => q.bucket === 'blocking') ? 'questions' : 'overview');
        uiState = {
          ...uiState,
          activeTab: targetTab,
          selectedFlowNodeId: null,
          queryLoading: false,
          queryError: null,
        };
      } else if (parsed.operation === 'semantic_flow') {
        const prev = state.card ?? { title: 'Semantic Flow' };
        state.card = {
          ...prev,
          semanticFlow: parsed.semanticFlow ?? prev.semanticFlow,
        };
        uiState = {
          ...uiState,
          activeTab: 'flows',
          selectedFlowMode: 'model',
          selectedFlowNodeId:
            req.operation === 'semantic_flow'
              ? (req.nodeId ?? parsed.semanticFlow?.nodes[0]?.id ?? null)
              : null,
          queryLoading: false,
          queryError: null,
        };
      } else if (parsed.operation === 'workspace_context') {
        const prev = state.card ?? { title: 'WorkBundle' };
        state.card = {
          ...prev,
          workspaceContext: parsed.workspaceContext ?? prev.workspaceContext,
        };
        uiState = { ...uiState, queryLoading: false, queryError: null };
      }

      render();
    } catch (err) {
      if (disposed) return;
      uiState = {
        ...uiState,
        queryLoading: false,
        queryError: err instanceof Error ? err.message : 'Query failed.',
      };
      render();
    }
  }

  function buildViewCallbacks(): Partial<PresentationViewCallbacks> {
    return {
      onTabChange: tab => {
        uiState = { ...uiState, activeTab: tab };
        render();
        void updateModelContext(`User switched MCP App tab to ${tab}.`);
      },
      onSelectWorkspace: workspaceId => {
        void runAppQuery({ operation: 'workspace_overview', workspaceId });
      },
      onRefresh: () => {
        const wsId = activeWorkspaceId();
        if (state.card?.artifact?.recordKey && wsId) {
          void runAppQuery({
            operation: 'artifact_detail',
            workspaceId: wsId,
            recordKey: state.card.artifact.recordKey,
          });
        } else {
          void runAppQuery({ operation: 'workspace_overview', ...(wsId ? { workspaceId: wsId } : {}) });
        }
      },
      onSelectArtifact: target => {
        const wsId = activeWorkspaceId();
        if (!wsId) return;
        void runAppQuery({
          operation: 'artifact_detail',
          workspaceId: wsId,
          ...(target.recordKey ? { recordKey: target.recordKey } : {}),
          ...(target.planId ? { planId: target.planId } : {}),
          ...(target.taskId ? { taskId: target.taskId } : {}),
          ...(target.section ? { section: target.section } : {}),
        });
      },
      onSelectActivitySubView: category => {
        uiState = { ...uiState, activitySubView: category };
        render();
        const wsId = activeWorkspaceId();
        if (category !== 'summary' && wsId && !state.card?.workspaceContext) {
          void runAppQuery({ operation: 'workspace_context', workspaceId: wsId, category });
        }
      },
      onFilterObligations: kind => {
        uiState = { ...uiState, obligationKindFilter: kind };
        render();
      },
      onFilterQuestions: bucket => {
        uiState = { ...uiState, questionBucketFilter: bucket };
        render();
      },
      onFilterTimeline: status => {
        uiState = { ...uiState, timelineStatusFilter: status };
        render();
      },
      onFlowModeChange: mode => {
        uiState = { ...uiState, selectedFlowMode: mode, selectedFlowNodeId: null };
        render();
        const wsId = activeWorkspaceId();
        if (mode === 'model' && !state.card?.semanticFlow && wsId) {
          void runAppQuery({ operation: 'semantic_flow', workspaceId: wsId, scope: 'roots' });
        }
      },
      onSelectFlowNode: nodeId => {
        uiState = { ...uiState, selectedFlowNodeId: nodeId };
        render();
      },
      onDrillDownFlow: parentId => {
        const wsId = activeWorkspaceId();
        if (!wsId) return;
        const graph = state.card?.semanticFlow;
        void runAppQuery({
          operation: 'semantic_flow',
          workspaceId: wsId,
          ...(graph?.sourceId ? { modelId: graph.sourceId } : {}),
          scope: parentId ? 'children' : 'roots',
          ...(parentId ? { parentId } : {}),
        });
      },
      onFlowZoomChange: zoom => {
        uiState = { ...uiState, flowZoom: zoom };
        render();
      },
      onJumpToFlowNode: nodeId => {
        const art = state.card?.artifact;
        let nextMode: FlowGraphData['mode'] = uiState.selectedFlowMode;
        if (art?.businessFlow?.nodes.some(n => n.id === nodeId)) nextMode = 'business';
        else if (art?.implementationFlow?.nodes.some(n => n.id === nodeId)) nextMode = 'implementation';
        else if (art?.stepFlow?.nodes.some(n => n.id === nodeId)) nextMode = 'steps';
        else if (state.card?.semanticFlow?.nodes.some(n => n.id === nodeId)) nextMode = 'model';
        uiState = {
          ...uiState,
          activeTab: 'flows',
          selectedFlowMode: nextMode,
          selectedFlowNodeId: nodeId,
        };
        render();
      },
      onDiscussQuestion: question => {
        const artifactLabel = state.card?.artifact?.title ?? state.card?.title ?? 'WorkBundle';
        const prompt = `Regarding ${artifactLabel} (${question.id}): ${question.prompt}`;
        void sendMessage(prompt);
      },
    };
  }

  function render(): void {
    renderPresentationCard(env.document, env.root, state, {
      onOpenLink: url => {
        openLink(url);
      },
      uiState,
      hostCapabilities,
      callbacks: buildViewCallbacks(),
    });
    measureAndReportSize();
  }

  function mergeHostContext(patch: HostContext): void {
    hostContext = {
      ...hostContext,
      ...patch,
      safeAreaInsets: patch.safeAreaInsets
        ? { ...hostContext.safeAreaInsets, ...patch.safeAreaInsets }
        : hostContext.safeAreaInsets,
      styles: patch.styles
        ? {
            variables: {
              ...hostContext.styles?.variables,
              ...patch.styles.variables,
            },
          }
        : hostContext.styles,
    };
    applyHostContext(env.document, hostContext);
  }

  function openLink(url: string): boolean {
    if (disposed || !initialized) return false;
    if (!isLoopbackHttpUrl(url)) {
      state.lastLinkStatus = 'Blocked non-loopback URL.';
      render();
      return false;
    }
    const id = nextRequestId++;
    openLinkRequestIds.add(id);
    post({
      jsonrpc: '2.0',
      id,
      method: 'ui/open-link',
      params: { url },
    });
    return true;
  }

  function cleanup(): void {
    if (disposed) return;
    disposed = true;
    env.removeMessageListener(onMessage);
    resizeObserver?.disconnect();
    resizeObserver = null;
    openLinkRequestIds.clear();
    for (const pending of pendingRequests.values()) {
      pending.reject(new Error('Presentation client disposed.'));
    }
    pendingRequests.clear();
  }

  function handleIncomingRequest(message: JsonRpcRequest): void {
    if (message.method === 'ping') {
      post({ jsonrpc: '2.0', id: message.id, result: {} });
      return;
    }
    if (message.method === 'ui/resource-teardown') {
      post({ jsonrpc: '2.0', id: message.id, result: {} });
      state.phase = 'torn-down';
      renderPresentationCard(env.document, env.root, state);
      cleanup();
      return;
    }
    post({
      jsonrpc: '2.0',
      id: message.id,
      error: { code: -32601, message: `Method not found: ${message.method}` },
    });
  }

  function handleIncomingNotification(message: JsonRpcNotification): void {
    const params = message.params ?? {};
    switch (message.method) {
      case 'ui/notifications/tool-input': {
        state.toolInput = isRecord(params.arguments) ? params.arguments : params;
        state.cancelReason = null;
        state.errorMessage = null;
        if (!state.card) {
          state.phase = 'loading';
        }
        render();
        return;
      }
      case 'ui/notifications/tool-result': {
        const isError = params.isError === true;
        const card = extractPresentationCard(params);
        if (isError && !card) {
          state.phase = 'error';
          state.errorMessage = 'Tool reported an unavailable presentation state.';
          render();
          return;
        }
        state.card = card;
        state.phase = card ? 'ready' : 'idle';
        state.cancelReason = null;
        state.errorMessage = null;
        state.lastLinkStatus = null;
        uiState = createDefaultPresentationUiState(card);
        render();
        return;
      }
      case 'ui/notifications/tool-cancelled': {
        state.phase = 'cancelled';
        state.cancelReason = asString(params.reason) ?? null;
        render();
        return;
      }
      case 'ui/notifications/host-context-changed': {
        mergeHostContext(params as HostContext);
        measureAndReportSize();
        return;
      }
      default:
        return;
    }
  }

  function handleIncomingResponse(message: JsonRpcSuccessResponse | JsonRpcErrorResponse): void {
    if (initializeRequestId !== null && message.id === initializeRequestId) {
      initializeRequestId = null;
      if ('error' in message) {
        state.phase = 'error';
        state.errorMessage = message.error.message || 'MCP App initialization failed.';
        render();
        return;
      }
      initialized = true;
      if (isRecord(message.result.hostCapabilities)) {
        hostCapabilities = message.result.hostCapabilities as HostCapabilities;
      }
      if (isRecord(message.result.hostContext)) {
        mergeHostContext(message.result.hostContext as HostContext);
      }
      post({
        jsonrpc: '2.0',
        method: 'ui/notifications/initialized',
        params: {},
      });
      if (state.phase === 'connecting') {
        state.phase = state.card ? 'ready' : 'idle';
      }
      render();
      return;
    }

    const pending = pendingRequests.get(message.id);
    if (pending) {
      pendingRequests.delete(message.id);
      if ('error' in message) {
        pending.reject(new Error(message.error.message || 'JSON-RPC request failed.'));
      } else {
        pending.resolve(message.result);
      }
      return;
    }

    if (openLinkRequestIds.has(message.id)) {
      openLinkRequestIds.delete(message.id);
      if ('error' in message) {
        state.lastLinkStatus = 'Host declined opening link.';
        render();
      } else if (isRecord(message.result) && message.result.isError === true) {
        state.lastLinkStatus = 'Unable to open browser link.';
        render();
      }
    }
  }

  function onMessage(event: MessageEventLike): void {
    if (disposed) return;
    // Strict frame source validation: reject spoofed or foreign window messages.
    if (event.source !== env.parent) return;
    if (!isValidJsonRpcMessage(event.data)) return;

    const message = event.data;
    if ('method' in message) {
      if ('id' in message) {
        handleIncomingRequest(message);
      } else {
        handleIncomingNotification(message);
      }
    } else {
      handleIncomingResponse(message);
    }
  }

  function start(): void {
    if (disposed) return;
    env.addMessageListener(onMessage);
    if (env.createResizeObserver) {
      resizeObserver = env.createResizeObserver(() => {
        measureAndReportSize();
      });
      resizeObserver.observe(env.root);
    }
    render();
    initializeRequestId = nextRequestId++;
    post({
      jsonrpc: '2.0',
      id: initializeRequestId,
      method: 'ui/initialize',
      params: {
        protocolVersion: MCP_APP_PROTOCOL_VERSION,
        appInfo: MCP_APP_INFO,
        appCapabilities: {},
      },
    });
  }

  return {
    start,
    dispose: cleanup,
    openLink,
    reportSize: measureAndReportSize,
    callServerTool,
    sendMessage,
    updateModelContext,
    getState: () => ({ ...state }),
    getHostContext: () => ({ ...hostContext }),
    getHostCapabilities: () => ({ ...hostCapabilities }),
    isInitialized: () => initialized,
    isDisposed: () => disposed,
  };
}

/** Browser entrypoint boot: attaches styles, mounts #wb-mcp-app-root, and starts SEP-1865 handshake. */
export function bootPresentationApp(): PresentationAppClient | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;

  if (document.head && !document.getElementById('wb-mcp-app-styles')) {
    const style = document.createElement('style');
    style.id = 'wb-mcp-app-styles';
    style.textContent = PRESENTATION_CARD_STYLES;
    document.head.appendChild(style);
  }

  let root = document.getElementById('wb-mcp-app-root');
  if (!root && document.body) {
    root = document.createElement('main');
    root.id = 'wb-mcp-app-root';
    document.body.appendChild(root);
  }
  if (!root) return null;

  const client = createPresentationAppClient({
    parent: window.parent,
    document: document as unknown as DomDocumentLike,
    root: root as unknown as DomElementLike,
    addMessageListener: listener => window.addEventListener('message', listener as unknown as EventListener),
    removeMessageListener: listener => window.removeEventListener('message', listener as unknown as EventListener),
    createResizeObserver:
      typeof ResizeObserver !== 'undefined'
        ? callback => {
            const observer = new ResizeObserver(() => callback());
            return {
              observe: target => observer.observe(target as unknown as Element),
              disconnect: () => observer.disconnect(),
            };
          }
        : undefined,
  });

  client.start();
  return client;
}

if (
  typeof window !== 'undefined' &&
  typeof document !== 'undefined' &&
  typeof (globalThis as Record<string, unknown>).__WB_MCP_APP_NO_AUTOBOOT__ === 'undefined'
) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      bootPresentationApp();
    });
  } else {
    bootPresentationApp();
  }
}
