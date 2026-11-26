import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { McpServer } from '@modelcontextprotocol/server';
import type { Observation } from '../shared/contracts.ts';
import type {
  AnyPresentationData,
  PresentationDelivery,
  PresentationInput,
} from '../shared/presentation.ts';
import {
  isLoopbackHttpUrl,
  PRESENTATION_CARD_STYLES,
} from '../src/mcp-app/presentation-card.ts';
import type {
  AppQueryResponse,
  ArtifactDetailData,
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
  TimelinePhaseData,
  TimelinePlanData,
  TimelineTaskData,
  WorkspaceContextData,
} from '../src/mcp-app/types.ts';

export const PRESENTATION_APP_URI = 'ui://work-bundle-gui/presentation' as const;
export const PRESENTATION_APP_MIME_TYPE = 'text/html;profile=mcp-app' as const;
export const PRESENTATION_APP_RESOURCE_META = {
  ui: { prefersBorder: false },
} as const;
export const PRESENTATION_TOOL_META = {
  ui: { resourceUri: PRESENTATION_APP_URI },
} as const;
export const PRESENTATION_PANE_META = {
  ui: { resourceUri: PRESENTATION_APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'WorkBundle' },
      { type: 'global', title: 'WorkBundle' },
    ],
  },
} as const;

const MAX_APP_HTML_BYTES = 2 * 1024 * 1024;
export const MAX_PRESENTATION_PAYLOAD_BYTES = 200 * 1024;
const SECRET_PATTERNS = [
  /wb_session\s*=\s*[^\s;,'"]+/gi,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /credentials\.ya?ml/gi,
];

const VALID_CARD_TABS = new Set<PresentationCardTab>(['activity', 'overview', 'flows', 'questions', 'timeline']);
const VALID_BADGE_TONES = new Set<BadgeTone>(['cyan', 'blue', 'green', 'amber', 'red', 'purple', 'muted']);
const VALID_LIFECYCLE_STAGES = new Set<LifecycleStage>([
  'drafting',
  'settled',
  'executing',
  'reviewing',
  'accepted',
  'blocked',
  'archived',
]);

export function scrubSecretText(value: string): string {
  let text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, '[REDACTED]');
  }
  return text;
}

export function sanitizeText(value: unknown, maxLength = 240): string | undefined {
  if (typeof value !== 'string') return undefined;
  let text = scrubSecretText(value);
  if (!text) return undefined;
  if (text.length > maxLength) {
    text = `${text.slice(0, Math.max(0, maxLength - 1))}…`;
  }
  return text;
}

export function sanitizeLoopbackUrl(value: unknown): string | undefined {
  if (!isLoopbackHttpUrl(value)) return undefined;
  const cleaned = scrubSecretText(value);
  return isLoopbackHttpUrl(cleaned) ? cleaned : undefined;
}

export function scrubSecretsDeep<T>(value: T, maxStringLength = 2048): T {
  if (typeof value === 'string') {
    const cleaned = scrubSecretText(value);
    return (cleaned.length > maxStringLength
      ? `${cleaned.slice(0, Math.max(0, maxStringLength - 1))}…`
      : cleaned) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map(item => scrubSecretsDeep(item, maxStringLength)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry !== undefined) {
        out[key] = scrubSecretsDeep(entry, maxStringLength);
      }
    }
    return out as T;
  }
  return value;
}

function escapeStyleContent(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

function escapeScriptContent(js: string): string {
  return js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
}

/** Build a self-contained single-file HTML document for the SEP-1865 MCP App iframe. */
export function buildPresentationAppDocument(scriptText: string, stylesText = PRESENTATION_CARD_STYLES): string {
  const safeCss = escapeStyleContent(stylesText);
  const safeJs = escapeScriptContent(scriptText);
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    '<title>WorkBundle Presentation</title>',
    `<style id="wb-mcp-app-styles">${safeCss}</style>`,
    '</head>',
    '<body>',
    '<main id="wb-mcp-app-root" aria-live="polite"></main>',
    safeJs ? `<script>${safeJs}</script>` : '',
    '</body>',
    '</html>',
  ].filter(Boolean).join('\n');
}

async function safeReadHtml(filePath: string): Promise<string | null> {
  try {
    const stat = await lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_APP_HTML_BYTES) return null;
    const fd = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const opened = await fd.stat();
      if (!opened.isFile() || opened.size > MAX_APP_HTML_BYTES || opened.ino !== stat.ino || opened.dev !== stat.dev) {
        return null;
      }
      return await fd.readFile('utf8');
    } finally {
      await fd.close();
    }
  } catch {
    return null;
  }
}

/**
 * Resolve and read the self-contained lib/server/mcp-app-presentation.html asset.
 * Prefers the compiled sibling asset in lib/server/ and falls back cleanly in dev/source runs.
 */
export async function renderPresentationCardHtml(options: { htmlPath?: string } = {}): Promise<string> {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = options.htmlPath
    ? [options.htmlPath]
    : [
        join(here, 'mcp-app-presentation.html'),
        resolve(here, '..', 'lib', 'server', 'mcp-app-presentation.html'),
      ];
  for (const candidate of candidates) {
    const html = await safeReadHtml(candidate);
    if (html !== null) return html;
  }
  return buildPresentationAppDocument('');
}

export interface BuildPresentationCardInput {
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
  delivery?: PresentationDelivery;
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

function sanitizeStageCounts(raw: PresentationCardStageCounts | undefined): PresentationCardStageCounts | undefined {
  if (!raw || typeof raw !== 'object' || !Number.isFinite(raw.total)) return undefined;
  return {
    total: Math.max(0, Math.floor(raw.total)),
    planned: Math.max(0, Math.floor(raw.planned ?? 0)),
    inProgress: Math.max(0, Math.floor(raw.inProgress ?? 0)),
    completed: Math.max(0, Math.floor(raw.completed ?? 0)),
    blocked: Math.max(0, Math.floor(raw.blocked ?? 0)),
    accepted: Math.max(0, Math.floor(raw.accepted ?? 0)),
  };
}

function sanitizeStringArray(raw: unknown, maxItems: number, maxLen: number): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw
    .slice(0, maxItems)
    .map(item => sanitizeText(item, maxLen))
    .filter((item): item is string => item !== undefined);
  return out.length > 0 ? out : undefined;
}

function sanitizeNonNegInt(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

export function sanitizeFlowGraph(raw: FlowGraphData | undefined): FlowGraphData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const mode = raw.mode === 'business' || raw.mode === 'implementation' || raw.mode === 'steps' || raw.mode === 'model'
    ? raw.mode
    : 'model';
  const nodes: FlowNodeData[] = (Array.isArray(raw.nodes) ? raw.nodes : [])
    .slice(0, 128)
    .map(node => {
      const id = sanitizeText(node?.id, 256);
      if (!id) return null;
      const out: FlowNodeData = {
        id,
        title: sanitizeText(node.title, 160) ?? id,
        kind: sanitizeText(node.kind, 48) ?? 'action',
      };
      const summary = sanitizeText(node.summary, 400);
      if (summary) out.summary = summary;
      const semanticState = sanitizeText(node.semanticState, 48);
      if (semanticState) out.semanticState = semanticState;
      const obligationIds = sanitizeStringArray(node.obligationIds, 32, 128);
      if (obligationIds) out.obligationIds = obligationIds;
      const decisionIds = sanitizeStringArray(node.decisionIds, 32, 128);
      if (decisionIds) out.decisionIds = decisionIds;
      const questionIds = sanitizeStringArray(node.questionIds, 32, 128);
      if (questionIds) out.questionIds = questionIds;
      if (typeof node.evidenceCount === 'number' && Number.isFinite(node.evidenceCount) && node.evidenceCount >= 0) {
        out.evidenceCount = Math.floor(node.evidenceCount);
      }
      if (typeof node.childCount === 'number' && Number.isFinite(node.childCount) && node.childCount >= 0) {
        out.childCount = Math.floor(node.childCount);
      }
      if (typeof node.expandable === 'boolean') out.expandable = node.expandable;
      const parentId = sanitizeText(node.parentId, 256);
      if (parentId) out.parentId = parentId;
      const repositoryIds = sanitizeStringArray(node.repositoryIds, 16, 128);
      if (repositoryIds) out.repositoryIds = repositoryIds;
      return out;
    })
    .filter((n): n is FlowNodeData => n !== null);

  const nodeIds = new Set(nodes.map(n => n.id));
  const edges: FlowEdgeData[] = (Array.isArray(raw.edges) ? raw.edges : [])
    .slice(0, 128)
    .map(edge => {
      const id = sanitizeText(edge?.id, 256);
      const sourceId = sanitizeText(edge?.sourceId, 256);
      const targetId = sanitizeText(edge?.targetId, 256);
      if (!id || !sourceId || !targetId || !nodeIds.has(sourceId) || !nodeIds.has(targetId)) return null;
      const out: FlowEdgeData = {
        id,
        sourceId,
        targetId,
        kind: sanitizeText(edge.kind, 48) ?? 'sequence',
      };
      const label = sanitizeText(edge.label, 120);
      if (label) out.label = label;
      const condition = sanitizeText(edge.condition, 200);
      if (condition) out.condition = condition;
      return out;
    })
    .filter((e): e is FlowEdgeData => e !== null);

  const breadcrumbs = Array.isArray(raw.breadcrumbs)
    ? raw.breadcrumbs
        .slice(0, 12)
        .map(b => {
          const id = sanitizeText(b?.id, 256);
          const label = sanitizeText(b?.label, 120);
          return id && label ? { id, label } : null;
        })
        .filter((b): b is { id: string; label: string } => b !== null)
    : undefined;

  const out: FlowGraphData = {
    mode,
    title: sanitizeText(raw.title, 160) ?? 'Flow',
    nodes,
    edges,
  };
  const sourceId = sanitizeText(raw.sourceId, 256);
  if (sourceId) out.sourceId = sourceId;
  const parentId = sanitizeText(raw.parentId, 256);
  if (parentId) out.parentId = parentId;
  if (breadcrumbs && breadcrumbs.length > 0) out.breadcrumbs = breadcrumbs;
  const basisSummary = sanitizeText(raw.basisSummary, 320);
  if (basisSummary) out.basisSummary = basisSummary;
  if (raw.availability === 'available' || raw.availability === 'partial' || raw.availability === 'unavailable') {
    out.availability = raw.availability;
  }
  const wasTruncated = raw.truncated === true || (Array.isArray(raw.nodes) && raw.nodes.length > 128) || (Array.isArray(raw.edges) && raw.edges.length > 128);
  if (wasTruncated) out.truncated = true;
  return out;
}

export function sanitizeGlobalLifecycle(raw: GlobalLifecycleState | undefined): GlobalLifecycleState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const cleaned = scrubSecretsDeep(raw, 512);
  const out: GlobalLifecycleState = {
    blockingOpenQuestions: sanitizeNonNegInt(cleaned.blockingOpenQuestions),
    blockedTasksCount: sanitizeNonNegInt(cleaned.blockedTasksCount),
    reviewingCount: sanitizeNonNegInt(cleaned.reviewingCount),
    inFlightCount: sanitizeNonNegInt(cleaned.inFlightCount),
    activeTaskPlansCount: sanitizeNonNegInt(cleaned.activeTaskPlansCount),
  };
  const copyStr = (key: 'workspaceId' | 'workspaceSlug' | 'primarySpecId' | 'primarySpecRecordKey' | 'primarySpecTitle' | 'primarySpecFamily' | 'activePhaseId' | 'activePhaseTitle' | 'activeTaskId' | 'activeTaskTitle' | 'activeOwner' | 'lastUpdated' | 'source', max = 160) => {
    const val = sanitizeText(cleaned[key], max);
    if (val) out[key] = val;
  };
  copyStr('workspaceId', 128);
  copyStr('workspaceSlug', 128);
  copyStr('primarySpecId', 128);
  copyStr('primarySpecRecordKey', 64);
  copyStr('primarySpecTitle', 160);
  copyStr('primarySpecFamily', 48);
  if (cleaned.stage && VALID_LIFECYCLE_STAGES.has(cleaned.stage)) out.stage = cleaned.stage;
  if (cleaned.specStatus !== undefined) out.specStatus = sanitizeText(cleaned.specStatus, 48) ?? null;
  if (cleaned.planId !== undefined) out.planId = sanitizeText(cleaned.planId, 128) ?? null;
  if (cleaned.planStatus !== undefined) out.planStatus = sanitizeText(cleaned.planStatus, 48) ?? null;
  copyStr('activePhaseId', 128);
  copyStr('activePhaseTitle', 160);
  copyStr('activeTaskId', 128);
  copyStr('activeTaskTitle', 160);
  if (cleaned.activeOwner !== undefined) out.activeOwner = sanitizeText(cleaned.activeOwner, 128) ?? null;
  if (typeof cleaned.amendmentDivergence === 'boolean' || cleaned.amendmentDivergence === null) {
    out.amendmentDivergence = cleaned.amendmentDivergence;
  }
  copyStr('lastUpdated', 64);
  copyStr('source', 64);

  const blockedTaskIds = sanitizeStringArray(cleaned.blockedTaskIds, 32, 128);
  if (blockedTaskIds) out.blockedTaskIds = blockedTaskIds;
  const reviewTaskIds = sanitizeStringArray(cleaned.reviewTaskIds, 32, 128);
  if (reviewTaskIds) out.reviewTaskIds = reviewTaskIds;
  const stageCounts = sanitizeStageCounts(cleaned.stageCounts);
  if (stageCounts) out.stageCounts = stageCounts;

  if (Array.isArray(cleaned.workspaces)) {
    out.workspaces = cleaned.workspaces.slice(0, 25).map(w => ({
      workspaceId: sanitizeText(w.workspaceId, 128) ?? 'unknown',
      slug: sanitizeText(w.slug, 128) ?? sanitizeText(w.workspaceId, 128) ?? 'unknown',
      state: w.state === 'available' ? 'available' : 'unavailable',
      ...(sanitizeText(w.reason, 200) ? { reason: sanitizeText(w.reason, 200) } : {}),
      ...(typeof w.specsCount === 'number' && Number.isFinite(w.specsCount) ? { specsCount: Math.max(0, Math.floor(w.specsCount)) } : {}),
      ...(typeof w.notesCount === 'number' && Number.isFinite(w.notesCount) ? { notesCount: Math.max(0, Math.floor(w.notesCount)) } : {}),
      ...(typeof w.rulesCount === 'number' && Number.isFinite(w.rulesCount) ? { rulesCount: Math.max(0, Math.floor(w.rulesCount)) } : {}),
      ...(typeof w.inFlightCount === 'number' && Number.isFinite(w.inFlightCount) ? { inFlightCount: Math.max(0, Math.floor(w.inFlightCount)) } : {}),
      ...(typeof w.blockingCount === 'number' && Number.isFinite(w.blockingCount) ? { blockingCount: Math.max(0, Math.floor(w.blockingCount)) } : {}),
    }));
  }

  if (Array.isArray(cleaned.attentionItems)) {
    out.attentionItems = cleaned.attentionItems.slice(0, 15).map(item => ({
      id: sanitizeText(item.id, 128) ?? 'unknown',
      title: sanitizeText(item.title, 160) ?? sanitizeText(item.id, 128) ?? 'Untitled',
      family: sanitizeText(item.family, 48) ?? 'specification',
      stage: VALID_LIFECYCLE_STAGES.has(item.stage) ? item.stage : 'drafting',
      ...(item.status !== undefined ? { status: sanitizeText(item.status, 48) ?? null } : {}),
      ...(sanitizeText(item.path, 256) ? { path: sanitizeText(item.path, 256) } : {}),
      ...(sanitizeText(item.recordKey, 64) ? { recordKey: sanitizeText(item.recordKey, 64) } : {}),
      ...(item.planId !== undefined ? { planId: sanitizeText(item.planId, 128) ?? null } : {}),
      ...(item.activeTaskId !== undefined ? { activeTaskId: sanitizeText(item.activeTaskId, 128) ?? null } : {}),
      blockingOpenQuestions: sanitizeNonNegInt(item.blockingOpenQuestions),
      stageCounts: sanitizeStageCounts(item.stageCounts) ?? { total: 0, planned: 0, inProgress: 0, completed: 0, blocked: 0, accepted: 0 },
      reason: sanitizeText(item.reason, 200) ?? '',
      ...(item.lastUpdated !== undefined ? { lastUpdated: sanitizeText(item.lastUpdated, 64) ?? null } : {}),
    }));
  }

  if (Array.isArray(cleaned.recentOutcomes)) {
    out.recentOutcomes = cleaned.recentOutcomes.slice(0, 8).map(item => ({
      id: sanitizeText(item.id, 128) ?? 'unknown',
      family: sanitizeText(item.family, 48) ?? 'accepted-task-result',
      title: sanitizeText(item.title, 160) ?? sanitizeText(item.id, 128) ?? 'Outcome',
      ...(item.planId !== undefined ? { planId: sanitizeText(item.planId, 128) ?? null } : {}),
      ...(item.taskId !== undefined ? { taskId: sanitizeText(item.taskId, 128) ?? null } : {}),
      verdictOrStatus: sanitizeText(item.verdictOrStatus, 48) ?? null,
      recordedAt: sanitizeText(item.recordedAt, 64) ?? null,
      ...(sanitizeText(item.recordKey, 64) ? { recordKey: sanitizeText(item.recordKey, 64) } : {}),
    }));
  }

  return out;
}

export function sanitizeArtifactDetail(raw: ArtifactDetailData | undefined): ArtifactDetailData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const cleaned = scrubSecretsDeep(raw, 1024);
  const id = sanitizeText(cleaned.id, 128);
  if (!id) return undefined;
  const out: ArtifactDetailData = {
    id,
    title: sanitizeText(cleaned.title, 160) ?? id,
    family: sanitizeText(cleaned.family, 48) ?? 'specification',
    status: sanitizeText(cleaned.status, 48) ?? null,
    lifecycle: sanitizeText(cleaned.lifecycle, 48) ?? 'active',
  };
  const recordKey = sanitizeText(cleaned.recordKey, 64);
  if (recordKey) out.recordKey = recordKey;
  if (typeof cleaned.schemaVersion === 'number' && Number.isFinite(cleaned.schemaVersion)) {
    out.schemaVersion = Math.floor(cleaned.schemaVersion);
  }
  const path = sanitizeText(cleaned.path, 256);
  if (path) out.path = path;
  const purpose = sanitizeText(cleaned.purpose, 400);
  if (purpose) out.purpose = purpose;
  const initialUserPurpose = sanitizeText(cleaned.initialUserPurpose, 400);
  if (initialUserPurpose) out.initialUserPurpose = initialUserPurpose;
  const tags = sanitizeStringArray(cleaned.tags, 16, 48);
  if (tags) out.tags = tags;
  const repositoryIds = sanitizeStringArray(cleaned.repositoryIds, 16, 128);
  if (repositoryIds) out.repositoryIds = repositoryIds;

  if (Array.isArray(cleaned.obligations)) {
    const validKinds = new Set(['requirement', 'interface', 'constraint', 'acceptance', 'validation', 'other']);
    const items: ObligationItem[] = [];
    for (const obl of cleaned.obligations.slice(0, 80)) {
      const oblId = sanitizeText(obl?.id, 128);
      const text = sanitizeText(obl?.text, 400);
      if (!oblId || !text) continue;
      const linkedNodeIds = sanitizeStringArray(obl.linkedNodeIds, 24, 256);
      items.push({
        id: oblId,
        kind: validKinds.has(obl.kind) ? obl.kind : 'other',
        ...(sanitizeText(obl.rawKind, 48) ? { rawKind: sanitizeText(obl.rawKind, 48) } : {}),
        ...(sanitizeText(obl.title, 120) ? { title: sanitizeText(obl.title, 120) } : {}),
        ...(sanitizeText(obl.status, 48) ? { status: sanitizeText(obl.status, 48) } : {}),
        ...(sanitizeText(obl.severity, 32) ? { severity: sanitizeText(obl.severity, 32) } : {}),
        text,
        ...(linkedNodeIds ? { linkedNodeIds } : {}),
      });
    }
    if (items.length > 0) out.obligations = items;
  }

  if (Array.isArray(cleaned.decisions)) {
    const items: DecisionItem[] = [];
    for (const dec of cleaned.decisions.slice(0, 40)) {
      const decId = sanitizeText(dec?.id, 128);
      const title = sanitizeText(dec?.title, 160) ?? decId;
      if (!decId || !title) continue;
      const alternatives = sanitizeStringArray(dec.alternatives, 8, 200);
      const obligationIds = sanitizeStringArray(dec.obligationIds, 16, 128);
      const linkedNodeIds = sanitizeStringArray(dec.linkedNodeIds, 24, 256);
      items.push({
        id: decId,
        title,
        ...(sanitizeText(dec.rationale, 400) ? { rationale: sanitizeText(dec.rationale, 400) } : {}),
        ...(alternatives ? { alternatives } : {}),
        ...(obligationIds ? { obligationIds } : {}),
        ...(linkedNodeIds ? { linkedNodeIds } : {}),
      });
    }
    if (items.length > 0) out.decisions = items;
  }

  if (Array.isArray(cleaned.openQuestions)) {
    const items: OpenQuestionItem[] = [];
    for (const q of cleaned.openQuestions.slice(0, 50)) {
      const qId = sanitizeText(q?.id, 128);
      const prompt = sanitizeText(q?.prompt, 400);
      if (!qId || !prompt) continue;
      const bucket = q.bucket === 'blocking' || q.bucket === 'open' || q.bucket === 'resolved' ? q.bucket : 'open';
      const advisedOptions = sanitizeStringArray(q.advisedOptions, 8, 200);
      const linkedNodeIds = sanitizeStringArray(q.linkedNodeIds, 24, 256);
      items.push({
        id: qId,
        prompt,
        bucket,
        ...(sanitizeText(q.scope, 96) ? { scope: sanitizeText(q.scope, 96) } : {}),
        ...(sanitizeText(q.source, 96) ? { source: sanitizeText(q.source, 96) } : {}),
        ...(sanitizeText(q.status, 48) ? { status: sanitizeText(q.status, 48) } : {}),
        ...(sanitizeText(q.requiredResolution, 240) ? { requiredResolution: sanitizeText(q.requiredResolution, 240) } : {}),
        ...(advisedOptions ? { advisedOptions } : {}),
        ...(sanitizeText(q.resolution, 320) ? { resolution: sanitizeText(q.resolution, 320) } : {}),
        ...(linkedNodeIds ? { linkedNodeIds } : {}),
      });
    }
    if (items.length > 0) out.openQuestions = items;
  }

  const taskPlanGoal = sanitizeText(cleaned.taskPlanGoal, 400);
  if (taskPlanGoal) out.taskPlanGoal = taskPlanGoal;
  if (Array.isArray(cleaned.taskPlanSteps)) {
    const steps = cleaned.taskPlanSteps
      .slice(0, 32)
      .map(s => {
        const sId = sanitizeText(s?.id, 128);
        const sSummary = sanitizeText(s?.summary, 320);
        if (!sId || !sSummary) return null;
        const sourceNodeIds = sanitizeStringArray(s.sourceNodeIds, 16, 256);
        return { id: sId, summary: sSummary, ...(sourceNodeIds ? { sourceNodeIds } : {}) };
      })
      .filter((s): s is { id: string; summary: string; sourceNodeIds?: string[] } => s !== null);
    if (steps.length > 0) out.taskPlanSteps = steps;
  }
  const taskPlanOutcomeSummary = sanitizeText(cleaned.taskPlanOutcomeSummary, 400);
  if (taskPlanOutcomeSummary) out.taskPlanOutcomeSummary = taskPlanOutcomeSummary;

  const businessFlow = sanitizeFlowGraph(cleaned.businessFlow);
  if (businessFlow) out.businessFlow = businessFlow;
  const implementationFlow = sanitizeFlowGraph(cleaned.implementationFlow);
  if (implementationFlow) out.implementationFlow = implementationFlow;
  const stepFlow = sanitizeFlowGraph(cleaned.stepFlow);
  if (stepFlow) out.stepFlow = stepFlow;

  if (Array.isArray(cleaned.timelines)) {
    const timelines: TimelinePlanData[] = [];
    for (const plan of cleaned.timelines.slice(0, 5)) {
      const planId = sanitizeText(plan?.id, 128);
      if (!planId) continue;
      const phases: TimelinePhaseData[] = [];
      for (const phase of (Array.isArray(plan.phases) ? plan.phases : []).slice(0, 20)) {
        const phaseId = sanitizeText(phase?.id, 128);
        if (!phaseId) continue;
        const tasks: TimelineTaskData[] = [];
        for (const task of (Array.isArray(phase.tasks) ? phase.tasks : []).slice(0, 40)) {
          const taskId = sanitizeText(task?.id, 128);
          if (!taskId) continue;
          const steps = sanitizeStringArray(task.steps, 20, 200);
          const dependsOn = sanitizeStringArray(task.dependsOn, 16, 128);
          const validationSummary = sanitizeStringArray(task.validationSummary, 15, 200);
          const targetFiles = sanitizeStringArray(task.targetFiles, 15, 200);
          const sourceFiles = sanitizeStringArray(task.sourceFiles, 15, 200);
          tasks.push({
            id: taskId,
            title: sanitizeText(task.title, 160) ?? taskId,
            status: sanitizeText(task.status, 48) ?? null,
            ...(sanitizeText(task.acceptanceStatus, 48) ? { acceptanceStatus: sanitizeText(task.acceptanceStatus, 48) } : {}),
            order: typeof task.order === 'number' && Number.isFinite(task.order) ? Math.floor(task.order) : 0,
            ...(sanitizeText(task.objective, 320) ? { objective: sanitizeText(task.objective, 320) } : {}),
            ...(steps ? { steps } : {}),
            ...(dependsOn ? { dependsOn } : {}),
            ...(validationSummary ? { validationSummary } : {}),
            ...(targetFiles ? { targetFiles } : {}),
            ...(sourceFiles ? { sourceFiles } : {}),
            ...(task.bindingSummary !== undefined ? { bindingSummary: sanitizeText(task.bindingSummary, 160) ?? null } : {}),
            ...(task.elapsedLabel !== undefined ? { elapsedLabel: sanitizeText(task.elapsedLabel, 64) ?? null } : {}),
            ...(task.reviewSummary !== undefined ? { reviewSummary: sanitizeText(task.reviewSummary, 320) ?? null } : {}),
            ...(task.reviewVerdict !== undefined ? { reviewVerdict: sanitizeText(task.reviewVerdict, 48) ?? null } : {}),
            ...(task.acceptedAt !== undefined ? { acceptedAt: sanitizeText(task.acceptedAt, 64) ?? null } : {}),
          });
        }
        phases.push({
          id: phaseId,
          title: sanitizeText(phase.title, 160) ?? phaseId,
          status: sanitizeText(phase.status, 48) ?? null,
          order: typeof phase.order === 'number' && Number.isFinite(phase.order) ? Math.floor(phase.order) : 0,
          ...(sanitizeStageCounts(phase.stageCounts) ? { stageCounts: sanitizeStageCounts(phase.stageCounts) } : {}),
          tasks,
        });
      }
      timelines.push({
        id: planId,
        title: sanitizeText(plan.title, 160) ?? planId,
        status: sanitizeText(plan.status, 48) ?? null,
        ...(sanitizeText(plan.specificationId, 128) ? { specificationId: sanitizeText(plan.specificationId, 128) } : {}),
        ...(sanitizeStageCounts(plan.stageCounts) ? { stageCounts: sanitizeStageCounts(plan.stageCounts) } : {}),
        phases,
      });
    }
    if (timelines.length > 0) out.timelines = timelines;
  }

  return out;
}

export function sanitizeWorkspaceContext(raw: WorkspaceContextData | undefined): WorkspaceContextData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const cleaned = scrubSecretsDeep(raw, 512);
  const workspaceId = sanitizeText(cleaned.workspaceId, 128);
  if (!workspaceId) return undefined;
  return {
    workspaceId,
    agendas: (Array.isArray(cleaned.agendas) ? cleaned.agendas : []).slice(0, 15).map(a => ({
      id: sanitizeText(a.id, 128) ?? 'unknown',
      title: sanitizeText(a.title, 160) ?? sanitizeText(a.id, 128) ?? 'Agenda',
      status: sanitizeText(a.status, 48) ?? null,
      ...(sanitizeText(a.goal, 240) ? { goal: sanitizeText(a.goal, 240) } : {}),
      ...(typeof a.sprintCount === 'number' && Number.isFinite(a.sprintCount) ? { sprintCount: Math.max(0, Math.floor(a.sprintCount)) } : {}),
      ...(typeof a.memberCount === 'number' && Number.isFinite(a.memberCount) ? { memberCount: Math.max(0, Math.floor(a.memberCount)) } : {}),
      ...(sanitizeText(a.recordKey, 64) ? { recordKey: sanitizeText(a.recordKey, 64) } : {}),
    })),
    sprints: (Array.isArray(cleaned.sprints) ? cleaned.sprints : []).slice(0, 15).map(s => ({
      id: sanitizeText(s.id, 128) ?? 'unknown',
      title: sanitizeText(s.title, 160) ?? sanitizeText(s.id, 128) ?? 'Sprint',
      status: sanitizeText(s.status, 48) ?? null,
      ...(sanitizeText(s.goal, 240) ? { goal: sanitizeText(s.goal, 240) } : {}),
      ...(typeof s.memberCount === 'number' && Number.isFinite(s.memberCount) ? { memberCount: Math.max(0, Math.floor(s.memberCount)) } : {}),
      ...(sanitizeText(s.recordKey, 64) ? { recordKey: sanitizeText(s.recordKey, 64) } : {}),
    })),
    notes: (Array.isArray(cleaned.notes) ? cleaned.notes : []).slice(0, 25).map(n => ({
      id: sanitizeText(n.id, 128) ?? 'unknown',
      title: sanitizeText(n.title, 160) ?? sanitizeText(n.id, 128) ?? 'Note',
      status: sanitizeText(n.status, 48) ?? null,
      tags: sanitizeStringArray(n.tags, 10, 48) ?? [],
      ...(sanitizeText(n.summary, 240) ? { summary: sanitizeText(n.summary, 240) } : {}),
    })),
    repositories: (Array.isArray(cleaned.repositories) ? cleaned.repositories : []).slice(0, 20).map(r => ({
      id: sanitizeText(r.id, 128) ?? 'unknown',
      available: Boolean(r.available),
      ...(sanitizeText(r.branch, 128) ? { branch: sanitizeText(r.branch, 128) } : {}),
      ...(sanitizeText(r.head, 64) ? { head: sanitizeText(r.head, 64) } : {}),
      ...(typeof r.dirty === 'boolean' ? { dirty: r.dirty } : {}),
      ...(sanitizeText(r.latestCommitSubject, 160) ? { latestCommitSubject: sanitizeText(r.latestCommitSubject, 160) } : {}),
      ...(sanitizeText(r.reason, 200) ? { reason: sanitizeText(r.reason, 200) } : {}),
    })),
  };
}

export function capFlowGraph(flow: FlowGraphData, limit: number): FlowGraphData {
  if (flow.nodes.length <= limit && flow.edges.length <= limit) return flow;
  const nodes = flow.nodes.slice(0, limit);
  const keep = new Set(nodes.map(n => n.id));
  const edges = flow.edges.filter(e => keep.has(e.sourceId) && keep.has(e.targetId)).slice(0, limit);
  return { ...flow, nodes, edges, truncated: true };
}

function capWorkspaceContext(context: WorkspaceContextData, limit: number): WorkspaceContextData {
  return {
    ...context,
    agendas: context.agendas.slice(0, limit),
    sprints: context.sprints.slice(0, limit),
    notes: context.notes.slice(0, limit),
    repositories: context.repositories.slice(0, limit),
  };
}

function trimArtifactHeavyCollections(artifact: ArtifactDetailData): ArtifactDetailData {
  return {
    ...artifact,
    ...(artifact.businessFlow ? { businessFlow: capFlowGraph(artifact.businessFlow, 48) } : {}),
    ...(artifact.implementationFlow ? { implementationFlow: capFlowGraph(artifact.implementationFlow, 48) } : {}),
    ...(artifact.stepFlow ? { stepFlow: capFlowGraph(artifact.stepFlow, 32) } : {}),
    ...(artifact.obligations ? { obligations: artifact.obligations.slice(0, 30) } : {}),
    ...(artifact.decisions ? { decisions: artifact.decisions.slice(0, 20) } : {}),
    ...(artifact.openQuestions ? { openQuestions: artifact.openQuestions.slice(0, 25) } : {}),
    ...(artifact.timelines
      ? {
          timelines: artifact.timelines.slice(0, 2).map(p => ({
            ...p,
            phases: p.phases.slice(0, 10).map(ph => ({ ...ph, tasks: ph.tasks.slice(0, 15) })),
          })),
        }
      : {}),
  };
}

function minimalArtifactSummary(artifact: ArtifactDetailData): ArtifactDetailData {
  return {
    id: artifact.id,
    title: artifact.title,
    family: artifact.family,
    status: artifact.status,
    lifecycle: artifact.lifecycle,
    ...(artifact.recordKey ? { recordKey: artifact.recordKey } : {}),
    ...(artifact.purpose ? { purpose: artifact.purpose } : {}),
  };
}

export function enforceCardBudget(card: PresentationCardData, maxBytes = MAX_PRESENTATION_PAYLOAD_BYTES): PresentationCardData {
  const fits = (candidate: PresentationCardData) => Buffer.byteLength(JSON.stringify(candidate), 'utf8') <= maxBytes;
  if (fits(card)) return card;

  const trimmed: PresentationCardData = { ...card };
  if (trimmed.workspaceContext) {
    trimmed.workspaceContext = capWorkspaceContext(trimmed.workspaceContext, 8);
    if (fits(trimmed)) return trimmed;
  }
  if (trimmed.semanticFlow) {
    trimmed.semanticFlow = capFlowGraph(trimmed.semanticFlow, 48);
    if (fits(trimmed)) return trimmed;
  }
  if (trimmed.artifact) {
    trimmed.artifact = trimArtifactHeavyCollections(trimmed.artifact);
    if (fits(trimmed)) return trimmed;
  }
  if (trimmed.artifact?.implementationFlow) {
    const { implementationFlow: _, ...rest } = trimmed.artifact;
    trimmed.artifact = rest;
    if (fits(trimmed)) return trimmed;
  }
  if (trimmed.artifact?.businessFlow) {
    const { businessFlow: _, ...rest } = trimmed.artifact;
    trimmed.artifact = rest;
    if (fits(trimmed)) return trimmed;
  }
  if (trimmed.semanticFlow) {
    delete trimmed.semanticFlow;
    if (fits(trimmed)) return trimmed;
  }
  if (trimmed.artifact?.timelines) {
    const { timelines: _, ...rest } = trimmed.artifact;
    trimmed.artifact = rest;
    if (fits(trimmed)) return trimmed;
  }
  if (trimmed.workspaceContext) {
    delete trimmed.workspaceContext;
    if (fits(trimmed)) return trimmed;
  }
  if (trimmed.artifact) {
    trimmed.artifact = minimalArtifactSummary(trimmed.artifact);
    if (fits(trimmed)) return trimmed;
  }
  if (trimmed.globalLifecycle?.attentionItems) {
    trimmed.globalLifecycle = {
      ...trimmed.globalLifecycle,
      attentionItems: trimmed.globalLifecycle.attentionItems.slice(0, 5),
      recentOutcomes: trimmed.globalLifecycle.recentOutcomes?.slice(0, 5),
      workspaces: trimmed.globalLifecycle.workspaces?.slice(0, 10),
    };
    if (fits(trimmed)) return trimmed;
  }
  if (trimmed.highlights) {
    delete trimmed.highlights;
    if (fits(trimmed)) return trimmed;
  }
  if (trimmed.artifact) {
    delete trimmed.artifact;
    if (fits(trimmed)) return trimmed;
  }
  if (trimmed.globalLifecycle) {
    delete trimmed.globalLifecycle;
  }
  return trimmed;
}

/** Enforce a strict serialized payload byte ceiling across all 4 wb_gui_app_query responses. */
export function enforceAppQueryResponseBudget<T extends AppQueryResponse>(
  response: T,
  maxBytes = MAX_PRESENTATION_PAYLOAD_BYTES,
): T {
  const fits = (candidate: T) => Buffer.byteLength(JSON.stringify(candidate), 'utf8') <= maxBytes;
  if (fits(response)) return response;

  const out: T = { ...response };
  if (out.card) {
    // Drop heavy duplicates from card first if top-level primary fields already carry them for artifact_detail.
    if (out.operation === 'artifact_detail' && out.artifact) {
      out.card = {
        ...out.card,
        ...(out.card.artifact ? { artifact: minimalArtifactSummary(out.card.artifact) } : {}),
        ...(out.card.semanticFlow ? { semanticFlow: undefined } : {}),
      };
    }
    const baseWithoutCard = { ...out, card: undefined };
    const overhead = Buffer.byteLength(JSON.stringify(baseWithoutCard), 'utf8');
    if (overhead < maxBytes) {
      out.card = enforceCardBudget(out.card, Math.max(8_192, maxBytes - overhead));
      if (fits(out)) return out;
    }
    if (out.operation === 'workspace_overview') {
      // workspace_overview reads out.card first; drop duplicate top-level fields if envelope still exceeds budget.
      delete out.workspaceContext;
      if (fits(out)) return out;
      delete out.globalLifecycle;
      if (fits(out)) return out;
    }
  }

  if (out.semanticFlow) {
    for (const limit of [48, 24, 10, 4, 0]) {
      out.semanticFlow = capFlowGraph(out.semanticFlow, limit);
      if (fits(out)) return out;
    }
  }

  if (out.workspaceContext) {
    for (const limit of [10, 4, 1, 0]) {
      out.workspaceContext = capWorkspaceContext(out.workspaceContext, limit);
      if (fits(out)) return out;
    }
  }

  if (out.artifact) {
    out.artifact = trimArtifactHeavyCollections(out.artifact);
    if (fits(out)) return out;
    if (out.artifact.implementationFlow) {
      const { implementationFlow: _, ...rest } = out.artifact;
      out.artifact = rest;
      if (fits(out)) return out;
    }
    if (out.artifact.businessFlow) {
      const { businessFlow: _, ...rest } = out.artifact;
      out.artifact = rest;
      if (fits(out)) return out;
    }
    if (out.artifact.timelines) {
      const { timelines: _, ...rest } = out.artifact;
      out.artifact = rest;
      if (fits(out)) return out;
    }
    out.artifact = minimalArtifactSummary(out.artifact);
    if (fits(out)) return out;
  }

  if (out.card) {
    out.card = enforceCardBudget(
      {
        title: out.card.title,
        ...(out.card.workspaceId ? { workspaceId: out.card.workspaceId } : {}),
        ...(out.card.view ? { view: out.card.view } : {}),
        ...(out.card.lifecycleStage ? { lifecycleStage: out.card.lifecycleStage } : {}),
        ...(out.card.capabilities ? { capabilities: out.card.capabilities } : {}),
        ...(out.card.url ? { url: out.card.url } : {}),
      },
      maxBytes,
    );
    if (fits(out)) return out;
  }

  if (out.globalLifecycle) {
    out.globalLifecycle = {
      ...out.globalLifecycle,
      attentionItems: out.globalLifecycle.attentionItems?.slice(0, 3),
      recentOutcomes: out.globalLifecycle.recentOutcomes?.slice(0, 3),
      workspaces: out.globalLifecycle.workspaces?.slice(0, 5),
    };
    if (fits(out)) return out;
    delete out.globalLifecycle;
  }

  return out;
}

/** Build a strictly non-secret, bounded PresentationCardData payload for MCP App structuredContent. */
export function buildPresentationCard(input: BuildPresentationCardInput): PresentationCardData {
  const safeUrl = sanitizeLoopbackUrl(input.url);
  const badges = input.badges
    ?.slice(0, 8)
    .map(badge => {
      const label = sanitizeText(badge.label, 48);
      const tone = badge.tone && VALID_BADGE_TONES.has(badge.tone) ? badge.tone : undefined;
      return label ? { label, ...(tone ? { tone } : {}) } : null;
    })
    .filter((item): item is PresentationCardBadge => item !== null);
  const metrics = input.metrics
    ?.slice(0, 8)
    .map(metric => {
      const label = sanitizeText(metric.label, 40);
      const value = typeof metric.value === 'number' && Number.isFinite(metric.value)
        ? metric.value
        : sanitizeText(metric.value, 64);
      return label && value !== undefined ? { label, value } : null;
    })
    .filter((item): item is PresentationCardMetric => item !== null);
  const highlights = input.highlights
    ?.slice(0, 8)
    .map(item => {
      const label = sanitizeText(item.label, 96);
      if (!label) return null;
      const detail = sanitizeText(item.detail, 160);
      const status = sanitizeText(item.status, 32);
      return {
        label,
        ...(detail ? { detail } : {}),
        ...(status ? { status } : {}),
      };
    })
    .filter((item): item is PresentationCardHighlight => item !== null);

  const card: PresentationCardData = {
    title: sanitizeText(input.title, 120) ?? 'WorkBundle Presentation',
  };
  const subtitle = sanitizeText(input.subtitle, 160);
  if (subtitle) card.subtitle = subtitle;
  const workspaceId = sanitizeText(input.workspaceId, 128);
  if (workspaceId) card.workspaceId = workspaceId;
  const workspaceLabel = sanitizeText(input.workspaceLabel, 128);
  if (workspaceLabel) card.workspaceLabel = workspaceLabel;
  const view = sanitizeText(input.view, 48);
  if (view) card.view = view;
  const section = sanitizeText(input.section, 48);
  if (section) card.section = section;
  const lifecycleStage = sanitizeText(input.lifecycleStage, 48);
  if (lifecycleStage) card.lifecycleStage = lifecycleStage;
  const status = sanitizeText(input.status, 48);
  if (status) card.status = status;
  const summary = sanitizeText(input.summary, 280);
  if (summary) card.summary = summary;
  const activePhase = sanitizeText(input.activePhase, 96);
  if (activePhase) card.activePhase = activePhase;
  const activeTask = sanitizeText(input.activeTask, 96);
  if (activeTask) card.activeTask = activeTask;
  if (typeof input.blockingOpenQuestions === 'number' && Number.isFinite(input.blockingOpenQuestions) && input.blockingOpenQuestions >= 0) {
    card.blockingOpenQuestions = Math.floor(input.blockingOpenQuestions);
  }
  const stageCounts = sanitizeStageCounts(input.stageCounts);
  if (stageCounts) card.stageCounts = stageCounts;
  if (badges && badges.length > 0) card.badges = badges;
  if (metrics && metrics.length > 0) card.metrics = metrics;
  if (highlights && highlights.length > 0) card.highlights = highlights;
  if (safeUrl) card.url = safeUrl;
  const deliveryStatus = sanitizeText(input.delivery?.status, 32);
  if (deliveryStatus) card.deliveryStatus = deliveryStatus;
  const deliveryReason = sanitizeText(input.delivery?.reason, 128);
  if (deliveryReason) card.deliveryReason = deliveryReason;
  const updatedAt = sanitizeText(input.updatedAt, 64);
  if (updatedAt) card.updatedAt = updatedAt;
  if (typeof input.empty === 'boolean') card.empty = input.empty;
  if (input.initialTab && VALID_CARD_TABS.has(input.initialTab)) card.initialTab = input.initialTab;
  const focusedNodeId = sanitizeText(input.focusedNodeId, 256);
  if (focusedNodeId) card.focusedNodeId = focusedNodeId;

  const globalLifecycle = sanitizeGlobalLifecycle(input.globalLifecycle);
  if (globalLifecycle) card.globalLifecycle = globalLifecycle;
  const artifact = sanitizeArtifactDetail(input.artifact);
  if (artifact) card.artifact = artifact;
  const semanticFlow = sanitizeFlowGraph(input.semanticFlow);
  if (semanticFlow) card.semanticFlow = semanticFlow;
  const workspaceContext = sanitizeWorkspaceContext(input.workspaceContext);
  if (workspaceContext) card.workspaceContext = workspaceContext;

  if (input.capabilities && typeof input.capabilities === 'object') {
    const safeBrowserUrl = sanitizeLoopbackUrl(input.capabilities.fullBrowserUrl);
    const interactiveQueries = typeof input.capabilities.interactiveQueries === 'boolean'
      ? input.capabilities.interactiveQueries
      : undefined;
    if (interactiveQueries !== undefined || safeBrowserUrl) {
      card.capabilities = {
        ...(interactiveQueries !== undefined ? { interactiveQueries } : {}),
        ...(safeBrowserUrl ? { fullBrowserUrl: safeBrowserUrl } : {}),
      };
    }
  }

  return enforceCardBudget(card);
}

const VIEW_TITLES: Record<string, string> = {
  overview: 'Workspace Overview',
  specifications: 'Specification & Plan',
  flows: 'Business & Implementation Flows',
  knowledge: 'Knowledge Base',
  agenda: 'Agenda & Sprints',
  rules: 'Visible Rules',
  credentials: 'Credential Metadata',
  repository: 'Repository Explorer',
};

/** Build a compact non-secret presentation card from an admitted wb_gui_present outcome. */
export function buildPresentationCardFromResult(
  input: PresentationInput,
  result: Observation<AnyPresentationData>,
  hydrated?: Partial<BuildPresentationCardInput>,
): PresentationCardData {
  const viewTitle = VIEW_TITLES[input.view] ?? `WorkBundle ${input.view}`;
  const delivery = result.data.delivery;
  const defaultSummary =
    delivery.reason === 'MCP_APP_PANE'
      ? 'Rendered directly in the WorkBundle presentation pane.'
      : delivery.status === 'applied'
        ? 'Presented in connected WorkBundle browser view.'
        : delivery.reason === 'CHANNEL_NOT_OPEN'
          ? 'Dedicated presentation channel ready. Open in Full Browser to auto-connect.'
          : delivery.reason === 'CHANNEL_REVOKED'
            ? 'Presentation channel was disconnected. Open a fresh channel or use Full Browser.'
            : 'Open in Full Browser to inspect the admitted destination.';
  const safeResultUrl = sanitizeLoopbackUrl(result.data.url);
  return buildPresentationCard({
    ...hydrated,
    title: hydrated?.title ?? viewTitle,
    workspaceId: hydrated?.workspaceId ?? input.workspaceId,
    view: hydrated?.view ?? input.view,
    section: hydrated?.section ?? input.section,
    status: delivery.status,
    summary: hydrated?.summary ?? defaultSummary,
    url: safeResultUrl,
    delivery,
    capabilities: {
      interactiveQueries: hydrated?.capabilities?.interactiveQueries ?? true,
      ...(safeResultUrl ? { fullBrowserUrl: safeResultUrl } : {}),
    },
  });
}

/** Register the SEP-1865 MCP App UI resource ui://work-bundle-gui/presentation on an McpServer. */
export function registerPresentationAppResource(
  server: McpServer,
  options: { htmlPath?: string } = {},
): void {
  server.registerResource(
    'work-bundle-gui-presentation',
    PRESENTATION_APP_URI,
    {
      title: 'WorkBundle Presentation',
      description: 'Read-only WorkBundle orchestration presentation card for Antigravity aux_pane and inline rendering.',
      mimeType: PRESENTATION_APP_MIME_TYPE,
      _meta: PRESENTATION_APP_RESOURCE_META,
    },
    async (uri) => {
      const html = await renderPresentationCardHtml(options);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: PRESENTATION_APP_MIME_TYPE,
            text: html,
            _meta: PRESENTATION_APP_RESOURCE_META,
          },
        ],
      };
    },
  );
}
