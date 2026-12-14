import type {Artifact} from '../shared/contracts.ts';
import {
  FLOW_DEFAULTS,
  isFlowAdvisedOptionObject,
  type FlowAdvisedOption,
  type FlowBasis,
  type FlowEvidence,
  type FlowEvidenceReference,
  type FlowGap,
  type FlowKnowledge,
  type FlowNode,
  type FlowObservation,
  type FlowObligation,
  type FlowOptionTendency,
  type FlowProjection,
  type FlowRelation,
  type FlowView,
} from '../shared/semantic-flows.ts';

export type BadgeTone = 'cyan' | 'blue' | 'purple' | 'amber' | 'red' | 'green' | 'muted';

export const OPTION_TENDENCY_META: Record<FlowOptionTendency, {label: string; tone: BadgeTone}> = {
  fundamental: {label: 'One-time fundamental', tone: 'green'},
  'incremental-compromise': {label: 'Incremental compromise', tone: 'blue'},
  'transitional-compromise': {label: 'Transitional compromise', tone: 'amber'},
  'conservative-deferral': {label: 'Conservative deferral', tone: 'purple'},
  'convenience-tradeoff': {label: 'Convenience tradeoff', tone: 'red'},
};

export function normalizeAdvisedOptions(value: unknown): FlowAdvisedOption[] {
  if (!Array.isArray(value)) return [];
  const result: FlowAdvisedOption[] = [];
  for (const item of value) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed.length > 0) result.push(trimmed);
    } else if (isFlowAdvisedOptionObject(item)) {
      result.push({
        ...(item.id?.trim() ? {id: item.id.trim()} : {}),
        label: item.label.trim(),
        tendency: item.tendency,
        summary: item.summary.trim(),
        ...(item.tradeoffs?.trim() ? {tradeoffs: item.tradeoffs.trim()} : {}),
        ...(item.recommended !== undefined ? {recommended: item.recommended} : {}),
      });
    }
  }
  return result;
}

export interface NodeAttributeBadge {
  key: string;
  label: string;
  tone: BadgeTone;
}

export interface ResolvedObligation {
  id: string;
  kind: string;
  text: string;
  source: 'root' | 'node' | 'authority';
  origin?: 'root' | 'node';
  originNodeId?: string;
}

export interface ResolvedAuthority {
  id: string;
  constraint: string;
  path?: string;
  source: 'source_knowledge' | 'context' | 'truth_basis';
  origin?: 'root' | 'node';
  originNodeId?: string;
}

export interface ResolvedDecision {
  id: string;
  title: string;
  rationale: string;
  alternatives?: string[];
  obligation_ids?: string[];
  references?: FlowEvidenceReference[];
  scope: 'node' | 'linked';
  origin?: 'root' | 'node';
  originNodeId?: string;
}

export interface ResolvedQuestion {
  id?: string;
  uncertainty: string;
  scope?: string;
  source?: string;
  blocking?: boolean;
  required_resolution?: string;
  advised_options?: FlowAdvisedOption[];
  question?: string;
  status?: string;
  resolved?: boolean;
  resolution?: string;
  decision_id?: string;
  origin?: 'root' | 'node';
  originNodeId?: string;
}

export interface NodeLinkSummary {
  id: string;
  view: 'business' | 'implementation';
  title: string;
}

export type PlanNodeMeta =
  | {
      kind: 'goal';
      sourceSpecId: string | null;
      truthBasis?: Record<string, unknown>;
      methodology?: Record<string, unknown>;
      scope?: Record<string, unknown>;
      interfaces?: unknown;
      relatedArtifacts?: unknown;
    }
  | {
      kind: 'step';
      stepOrder: number;
      stepId: string;
    }
  | {
      kind: 'outcome';
      essentialChecks: string[];
      optionalDiagnostics: string[];
      stoppingConditions: string[];
      outcome?: Record<string, unknown>;
      products?: unknown;
      knowledgeDisposition?: Record<string, unknown>;
      semanticModelDisposition?: Record<string, unknown>;
    };

export interface ResolvedIoItem {
  direction: 'input' | 'output';
  id?: string;
  description: string;
  fromNodeId?: string;
}

export interface FlowBranchItem {
  id: string;
  parentNodeId: string;
  badgeKey: string;
  tone: BadgeTone;
  kindLabel: string;
  code?: string;
  title: string;
  summary: string;
}

export type OutlineFlowViewKind = 'stages' | 'modules' | 'flows';

export type OutlineFlowPathKind = 'primary' | 'alternative' | 'failure' | 'concurrency';

export type OutlineNodeMeta =
  | {
      kind: 'stage';
      disposition: string;
      executionPath: string | null;
      specificationId: string | null;
      taskPlanId: string | null;
      allocatedRules: string[];
      allocatedSkills: string[];
      reason: string | null;
    }
  | {
      kind: 'module';
      owns: string[];
      excludes: string[];
    }
  | {
      kind: 'flow';
      flowKind: OutlineFlowPathKind;
      steps: string[];
      stageIds: string[];
    }
  | {
      kind: 'flow-step';
      flowId: string;
      flowKind: OutlineFlowPathKind;
      stepOrder: number;
      stageIds: string[];
    };

export interface OutlineFlowChart {
  projection: FlowProjection;
  detailProjections: ReadonlyMap<string, FlowProjection>;
  attributesByNodeId: ReadonlyMap<string, ResolvedNodeAttributes>;
}

export interface OutlineFlowsViewChart extends OutlineFlowChart {
  flows: Array<{
    id: string;
    title: string;
    kind: OutlineFlowPathKind;
    stepCount: number;
    stageIds: string[];
    chart: OutlineFlowChart;
  }>;
}

export interface OutlineFlowModel {
  availableViews: Array<{id: OutlineFlowViewKind; label: string; count: number}>;
  views: {
    stages?: OutlineFlowChart;
    modules?: OutlineFlowChart;
    flows?: OutlineFlowsViewChart;
  };
}

export interface ResolvedNodeAttributes {
  obligations: ResolvedObligation[];
  authority: ResolvedAuthority[];
  decisions: ResolvedDecision[];
  knowledge: FlowKnowledge[];
  evidence: FlowEvidence[];
  questions: ResolvedQuestion[];
  observations: FlowObservation[];
  gaps: FlowGap[];
  references: FlowEvidenceReference[];
  ioItems?: ResolvedIoItem[];
  rationale?: string;
  alternatives?: string[];
  unresolvedIds: string[];
  specNodeLinks?: string[];
  planMeta?: PlanNodeMeta;
  outlineMeta?: OutlineNodeMeta;
  badges: NodeAttributeBadge[];
}

export interface SpecAttributeIndex {
  byNodeId: ReadonlyMap<string, ResolvedNodeAttributes>;
  nodeViewById: ReadonlyMap<string, 'business' | 'implementation'>;
  nodeIdsByObligationId: ReadonlyMap<string, NodeLinkSummary[]>;
  nodeIdsByDecisionId: ReadonlyMap<string, NodeLinkSummary[]>;
  nodeIdsByAuthorityId: ReadonlyMap<string, NodeLinkSummary[]>;
  unattached: {
    obligations: ResolvedObligation[];
    authority: ResolvedAuthority[];
    decisions: ResolvedDecision[];
    questions: ResolvedQuestion[];
  };
}

export interface TaskPlanFlowModel {
  projection: FlowProjection;
  detailProjections: ReadonlyMap<string, FlowProjection>;
  attributesByNodeId: ReadonlyMap<string, ResolvedNodeAttributes>;
  stepCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map(item => item.trim());
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mentionsToken(text: string | undefined, token: string): boolean {
  if (!text || !token) return false;
  return new RegExp(`(^|[^a-zA-Z0-9._-])${escapeRegExp(token)}($|[^a-zA-Z0-9._-])`).test(text);
}

function normalizeDecision(raw: Record<string, unknown>, scope: 'node' | 'linked'): ResolvedDecision | null {
  const id = asString(raw.id);
  const title = asString(raw.title) ?? id;
  const rationale = asString(raw.rationale) ?? '';
  if (!id && !title) return null;
  const alternatives = asStringList(raw.alternatives);
  const obligationIds = asStringList(raw.obligation_ids);
  const references = Array.isArray(raw.references) ? (raw.references.filter(isRecord) as unknown as FlowEvidenceReference[]) : undefined;
  return {
    id: id ?? title!,
    title: title ?? id!,
    rationale,
    ...(alternatives.length ? {alternatives} : {}),
    ...(obligationIds.length ? {obligation_ids: obligationIds} : {}),
    ...(references?.length ? {references} : {}),
    scope,
  };
}

function normalizeQuestion(raw: Record<string, unknown>): ResolvedQuestion | null {
  const uncertainty = asString(raw.uncertainty) ?? asString(raw.question) ?? asString(raw.title);
  if (!uncertainty) return null;
  const advised = normalizeAdvisedOptions(raw.advised_options);
  return {
    ...(asString(raw.id) ? {id: asString(raw.id)} : {}),
    uncertainty,
    ...(asString(raw.scope) ? {scope: asString(raw.scope)} : {}),
    ...(asString(raw.source) ? {source: asString(raw.source)} : {}),
    ...(typeof raw.blocking === 'boolean' ? {blocking: raw.blocking} : {}),
    ...(asString(raw.required_resolution) ? {required_resolution: asString(raw.required_resolution)} : {}),
    ...(advised.length ? {advised_options: advised} : {}),
    ...(asString(raw.question) ? {question: asString(raw.question)} : {}),
    ...(asString(raw.status) ? {status: asString(raw.status)} : {}),
    ...(typeof raw.resolved === 'boolean' ? {resolved: raw.resolved} : {}),
    ...(asString(raw.resolution) ? {resolution: asString(raw.resolution)} : {}),
    ...(asString(raw.decision_id) ? {decision_id: asString(raw.decision_id)} : {}),
  };
}

const NATURAL_ID_SEGMENT_RE = /\d+|\D+/g;

/**
 * Shared natural-ID comparator for open questions (`OQ-001` < `OQ-002` < `OQ-010`).
 * Items without an ID are placed at the end while preserving their relative insertion order.
 */
export function compareQuestionIds(a: {id?: unknown}, b: {id?: unknown}): number {
  const rawA = typeof a.id === 'string' ? a.id.trim() : '';
  const rawB = typeof b.id === 'string' ? b.id.trim() : '';
  if (!rawA && !rawB) return 0;
  if (!rawA) return 1;
  if (!rawB) return -1;

  const upperA = rawA.toUpperCase();
  const upperB = rawB.toUpperCase();
  const partsA = upperA.match(NATURAL_ID_SEGMENT_RE) ?? [upperA];
  const partsB = upperB.match(NATURAL_ID_SEGMENT_RE) ?? [upperB];
  const limit = Math.min(partsA.length, partsB.length);
  for (let i = 0; i < limit; i++) {
    const segA = partsA[i]!;
    const segB = partsB[i]!;
    if (segA === segB) continue;
    const isNumA = /^\d+$/.test(segA);
    const isNumB = /^\d+$/.test(segB);
    if (isNumA && isNumB) {
      const trimA = segA.replace(/^0+/, '') || '0';
      const trimB = segB.replace(/^0+/, '') || '0';
      if (trimA.length !== trimB.length) return trimA.length - trimB.length;
      if (trimA !== trimB) return trimA < trimB ? -1 : 1;
      continue;
    }
    return segA < segB ? -1 : 1;
  }
  if (partsA.length !== partsB.length) return partsA.length - partsB.length;
  if (upperA !== upperB) return upperA < upperB ? -1 : 1;
  return 0;
}

export function isQuestionResolved(q: {status?: unknown; resolved?: unknown; resolution?: unknown}): boolean {
  if (q.resolved === true) return true;
  if (typeof q.resolution === 'string' && q.resolution.trim().length > 0) return true;
  if (typeof q.status === 'string') {
    const normalized = q.status.trim().toLowerCase();
    if (normalized === 'resolved' || normalized === 'answered' || normalized === 'closed') return true;
  }
  return false;
}

function isBlockingOpenQuestion(q: ResolvedQuestion): boolean {
  return q.blocking !== false && !isQuestionResolved(q);
}

function normalizeFlowBasis(raw: unknown, fallbackRepos: string[], fallbackSummary: string): FlowBasis {
  if (isRecord(raw)) {
    const kind = asString(raw.kind);
    const availability = asString(raw.availability);
    const summary = asString(raw.summary);
    if (
      (kind === 'authored' || kind === 'semantic-model' || kind === 'codegraph' || kind === 'implementation' || kind === 'runtime') &&
      (availability === 'available' || availability === 'partial' || availability === 'unavailable') &&
      summary
    ) {
      return {
        kind,
        availability,
        summary,
        repository_ids: asStringList(raw.repository_ids),
        ...(asString(raw.model_id) ? {model_id: asString(raw.model_id)} : {}),
        ...(asString(raw.revision) ? {revision: asString(raw.revision)} : {}),
        ...(asString(raw.query) ? {query: asString(raw.query)} : {}),
        ...(Array.isArray(raw.references) ? {references: raw.references.filter(isRecord) as unknown as FlowEvidenceReference[]} : {}),
      };
    }
  }
  return {
    kind: 'authored',
    availability: 'available',
    summary: fallbackSummary,
    repository_ids: fallbackRepos,
  };
}

function collectIoItems(rawInputs: unknown, rawOutputs: unknown): ResolvedIoItem[] {
  const items: ResolvedIoItem[] = [];
  if (Array.isArray(rawInputs)) {
    for (const rawIn of rawInputs) {
      if (!isRecord(rawIn)) continue;
      const description = asString(rawIn.description);
      if (!description) continue;
      const fromNodeId = isRecord(rawIn.from) ? asString(rawIn.from.node_id) : undefined;
      items.push({direction: 'input', description, ...(fromNodeId ? {fromNodeId} : {})});
    }
  }
  if (Array.isArray(rawOutputs)) {
    for (const rawOut of rawOutputs) {
      if (!isRecord(rawOut)) continue;
      const description = asString(rawOut.description) ?? asString(rawOut.id);
      if (!description) continue;
      const id = asString(rawOut.id);
      items.push({direction: 'output', ...(id ? {id} : {}), description});
    }
  }
  return items;
}

function sentenceCaseKind(raw: string | undefined, fallback: string): string {
  const clean = asString(raw);
  if (!clean) return fallback;
  const spaced = clean.replace(/[-_]+/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function gapKindLabel(kind: FlowGap['kind'] | string | undefined): string {
  switch (kind) {
    case 'behavior-correction':
      return 'Behavior gap';
    case 'redundancy-reduction':
      return 'Redundancy gap';
    case 'node-or-branch-addition':
      return 'Addition gap';
    default:
      return 'Gap';
  }
}

/**
 * Extracts derived branch card items for a single clicked attribute badge on a flowchart node.
 * Keeps canonical node payloads untouched while surfacing underlying requirements, decisions,
 * authority, gaps, questions, I/O contracts, and verification details directly on the canvas.
 */
export function resolveBranchItemsForBadge(
  nodeId: string,
  badgeKey: string,
  attrs: ResolvedNodeAttributes | undefined,
  parentNode?: FlowNode,
): FlowBranchItem[] {
  if (!attrs) return [];
  const items: FlowBranchItem[] = [];
  const push = (entry: Omit<FlowBranchItem, 'id' | 'parentNodeId' | 'badgeKey'>) => {
    items.push({
      id: `${nodeId}::${badgeKey}::${items.length}`,
      parentNodeId: nodeId,
      badgeKey,
      ...entry,
    });
  };

  switch (badgeKey) {
    case 'reqs':
      for (const o of attrs.obligations) {
        push({
          tone: 'blue',
          kindLabel: sentenceCaseKind(o.kind, 'Requirement'),
          code: o.id,
          title: o.text || o.id,
          summary: '',
        });
      }
      break;
    case 'decs':
      for (const d of attrs.decisions) {
        push({
          tone: 'purple',
          kindLabel: 'Decision',
          code: d.id,
          title: d.title,
          summary: d.rationale && d.rationale !== d.title ? d.rationale : '',
        });
      }
      break;
    case 'auth':
      for (const a of attrs.authority) {
        push({
          tone: 'cyan',
          kindLabel: 'Authority',
          code: a.id,
          title: a.constraint,
          summary: a.path ?? '',
        });
      }
      break;
    case 'gaps':
      for (const g of attrs.gaps) {
        push({
          tone: 'amber',
          kindLabel: gapKindLabel(g.kind),
          code: g.id,
          title: g.summary,
          summary: g.obligation_ids?.length ? g.obligation_ids.join(', ') : '',
        });
      }
      break;
    case 'blocking-q': {
      const blocking = attrs.questions.filter(isBlockingOpenQuestion);
      const list = blocking.length > 0 ? blocking : attrs.questions;
      for (const q of list) {
        push({
          tone: 'red',
          kindLabel: 'Blocking Q',
          ...(q.id ? {code: q.id} : {}),
          title: q.question ?? q.uncertainty,
          summary: q.required_resolution ?? (q.scope ? `Scope: ${q.scope}` : ''),
        });
      }
      break;
    }
    case 'questions':
      for (const q of attrs.questions) {
        const resolved = isQuestionResolved(q);
        const blocking = isBlockingOpenQuestion(q);
        push({
          tone: resolved ? 'green' : blocking ? 'red' : 'amber',
          kindLabel: resolved ? 'Resolved Q' : blocking ? 'Blocking Q' : 'Question',
          ...(q.id ? {code: q.id} : {}),
          title: q.question ?? q.uncertainty,
          summary: resolved
            ? q.resolution ?? (q.decision_id ? `Decision: ${q.decision_id}` : q.scope ? `Scope: ${q.scope}` : '')
            : q.required_resolution ?? (q.scope ? `Scope: ${q.scope}` : ''),
        });
      }
      break;
    case 'spec-links':
      for (const linkId of attrs.specNodeLinks ?? []) {
        push({
          tone: 'green',
          kindLabel: 'Spec link',
          code: linkId,
          title: linkId,
          summary: 'Linked specification flow node',
        });
      }
      break;
    case 'io': {
      const io = attrs.ioItems?.length ? attrs.ioItems : collectIoItems(parentNode?.inputs, parentNode?.outputs);
      for (const entry of io) {
        if (entry.direction === 'input') {
          push({
            tone: 'muted',
            kindLabel: 'Input',
            ...(entry.fromNodeId ? {code: `from ${entry.fromNodeId}`} : {}),
            title: entry.description,
            summary: '',
          });
        } else {
          push({
            tone: 'muted',
            kindLabel: 'Output',
            ...(entry.id ? {code: entry.id} : {}),
            title: entry.description,
            summary: '',
          });
        }
      }
      break;
    }
    case 'write-scope':
      if (attrs.planMeta?.kind === 'goal') {
        for (const targetPath of asStringList(attrs.planMeta.scope?.write)) {
          push({
            tone: 'muted',
            kindLabel: 'Write target',
            title: targetPath,
            summary: '',
          });
        }
      }
      break;
    case 'checks':
      if (attrs.planMeta?.kind === 'outcome') {
        attrs.planMeta.essentialChecks.forEach((text, i) => {
          push({
            tone: 'blue',
            kindLabel: 'Essential check',
            code: `CHK-${i + 1}`,
            title: text,
            summary: '',
          });
        });
      }
      break;
    case 'stops':
      if (attrs.planMeta?.kind === 'outcome') {
        attrs.planMeta.stoppingConditions.forEach((text, i) => {
          push({
            tone: 'amber',
            kindLabel: 'Stop guard',
            code: `STOP-${i + 1}`,
            title: text,
            summary: '',
          });
        });
      }
      break;
    case 'outcome':
      if (attrs.planMeta?.kind === 'outcome' && attrs.planMeta.outcome) {
        const outcomeRec = attrs.planMeta.outcome;
        const summaryText = asString(outcomeRec.summary);
        if (summaryText) {
          push({
            tone: 'green',
            kindLabel: 'Outcome',
            title: summaryText,
            summary: '',
          });
        }
        const assessment = asString(outcomeRec.controller_assessment);
        if (assessment) {
          push({
            tone: 'green',
            kindLabel: 'Assessment',
            title: assessment,
            summary: '',
          });
        }
        for (const validation of asStringList(outcomeRec.validation_outcomes)) {
          push({
            tone: 'green',
            kindLabel: 'Validation',
            title: validation,
            summary: '',
          });
        }
      }
      break;
  }

  return items;
}

function buildNodeBadges(input: {
  obligations: readonly ResolvedObligation[];
  decisions: readonly ResolvedDecision[];
  authority: readonly ResolvedAuthority[];
  gaps: readonly FlowGap[];
  questions: readonly ResolvedQuestion[];
  ioCount: number;
  specLinksCount?: number;
}): NodeAttributeBadge[] {
  const badges: NodeAttributeBadge[] = [];
  if (input.obligations.length > 0) {
    badges.push({key: 'reqs', label: plural(input.obligations.length, 'req'), tone: 'blue'});
  }
  if (input.decisions.length > 0) {
    badges.push({key: 'decs', label: plural(input.decisions.length, 'dec'), tone: 'purple'});
  }
  if (input.authority.length > 0) {
    badges.push({key: 'auth', label: `${input.authority.length} auth`, tone: 'cyan'});
  }
  if (input.gaps.length > 0) {
    badges.push({key: 'gaps', label: plural(input.gaps.length, 'gap'), tone: 'amber'});
  }
  const blockingQuestions = input.questions.filter(isBlockingOpenQuestion).length;
  const openQuestions = input.questions.filter(q => !isQuestionResolved(q)).length;
  const resolvedQuestions = input.questions.length - openQuestions;
  if (blockingQuestions > 0) {
    badges.push({key: 'blocking-q', label: `${blockingQuestions} blocking Q`, tone: 'red'});
  } else if (openQuestions > 0) {
    badges.push({key: 'questions', label: `${openQuestions} Q`, tone: 'amber'});
  } else if (resolvedQuestions > 0) {
    badges.push({key: 'questions', label: `${resolvedQuestions} resolved Q`, tone: 'green'});
  }
  if (input.specLinksCount && input.specLinksCount > 0) {
    badges.push({key: 'spec-links', label: `${input.specLinksCount} spec`, tone: 'green'});
  }
  if (input.ioCount > 0) {
    badges.push({key: 'io', label: `${input.ioCount} I/O`, tone: 'muted'});
  }
  return badges;
}

function indexSpecAuthority(specData: Record<string, unknown>) {
  const obligationsById = new Map<string, ResolvedObligation>();
  const authorityById = new Map<string, ResolvedAuthority>();
  const contextDecisions: ResolvedDecision[] = [];
  const contextQuestions: ResolvedQuestion[] = [];
  const contextKnowledgeByObligation = new Map<string, FlowKnowledge[]>();
  const seenDecisionIds = new Set<string>();
  const seenQuestionKeys = new Set<string>();

  const pushDecision = (dec: ResolvedDecision | null) => {
    if (!dec || seenDecisionIds.has(dec.id)) return;
    seenDecisionIds.add(dec.id);
    contextDecisions.push(dec);
  };

  const pushQuestion = (q: ResolvedQuestion | null) => {
    if (!q) return;
    const key = q.id ? `id:${q.id.trim().toUpperCase()}` : `txt:${q.uncertainty.trim().toLowerCase()}`;
    if (seenQuestionKeys.has(key)) return;
    seenQuestionKeys.add(key);
    contextQuestions.push(q);
  };

  if (Array.isArray(specData.obligations)) {
    for (const item of specData.obligations) {
      if (!isRecord(item)) continue;
      const id = asString(item.id);
      const text = asString(item.text) ?? asString(item.constraint);
      if (!id || !text) continue;
      obligationsById.set(id, {
        id,
        kind: asString(item.kind) ?? 'requirement',
        text,
        source: 'root',
        origin: 'root',
      });
    }
  }

  if (Array.isArray(specData.source_knowledge)) {
    specData.source_knowledge.forEach((item, index) => {
      if (!isRecord(item)) return;
      const id = asString(item.id) ?? `AUTH-${String(index + 1).padStart(3, '0')}`;
      const constraint = asString(item.constraint) ?? asString(item.text);
      const path = asString(item.path);
      if (!constraint) return;
      authorityById.set(id, {
        id,
        constraint,
        ...(path ? {path} : {}),
        source: 'source_knowledge',
        origin: 'root',
      });
    });
  }

  const indexContextBlock = (
    ctx: Record<string, unknown> | null,
    origin: 'root' | 'node',
    originNodeId?: string,
  ) => {
    if (!ctx) return;
    if (Array.isArray(ctx.decisions)) {
      for (const item of ctx.decisions) {
        if (!isRecord(item)) continue;
        const dec = normalizeDecision(item, 'linked');
        if (dec) {
          pushDecision({
            ...dec,
            origin,
            ...(originNodeId ? {originNodeId} : {}),
          });
        }
      }
    }
    if (Array.isArray(ctx.questions)) {
      for (const item of ctx.questions) {
        if (!isRecord(item)) continue;
        const q = normalizeQuestion(item);
        if (q) {
          pushQuestion({
            ...q,
            origin,
            ...(originNodeId ? {originNodeId} : {}),
          });
        }
      }
    }
    if (Array.isArray(ctx.knowledge)) {
      for (const item of ctx.knowledge) {
        if (!isRecord(item)) continue;
        const k = item as unknown as FlowKnowledge;
        const oblId = asString(item.obligation_id);
        if (item.classification === 'authority' && oblId && !authorityById.has(oblId)) {
          const summary = asString(item.summary) ?? asString(k.reference?.path) ?? asString(k.reference?.id);
          if (summary) {
            authorityById.set(oblId, {
              id: oblId,
              constraint: summary,
              ...(asString(k.reference?.path) ? {path: asString(k.reference?.path)} : {}),
              source: 'context',
              origin,
              ...(originNodeId ? {originNodeId} : {}),
            });
          }
        }
        if (oblId) {
          const list = contextKnowledgeByObligation.get(oblId) ?? [];
          list.push(k);
          contextKnowledgeByObligation.set(oblId, list);
        }
      }
    }
  };

  const topContext = isRecord(specData.context) ? specData.context : null;
  indexContextBlock(topContext, 'root');

  const indexFlowNodes = (flow: unknown) => {
    if (!isRecord(flow) || !Array.isArray(flow.nodes)) return;
    for (const rawNode of flow.nodes) {
      if (!isRecord(rawNode)) continue;
      const nodeId = asString(rawNode.id);
      if (!nodeId) continue;
      if (Array.isArray(rawNode.obligations)) {
        for (const item of rawNode.obligations) {
          if (!isRecord(item)) continue;
          const id = asString(item.id);
          const text = asString(item.text) ?? asString(item.constraint);
          if (!id || !text || obligationsById.has(id)) continue;
          obligationsById.set(id, {
            id,
            kind: asString(item.kind) ?? 'requirement',
            text,
            source: 'node',
            origin: 'node',
            originNodeId: nodeId,
          });
        }
      }
      const nodeCtx = isRecord(rawNode.context) ? rawNode.context : null;
      indexContextBlock(nodeCtx, 'node', nodeId);
    }
  };

  indexFlowNodes(specData.business_flow);
  indexFlowNodes(specData.implementation_flow);
  contextQuestions.sort(compareQuestionIds);

  return {obligationsById, authorityById, contextDecisions, contextQuestions, contextKnowledgeByObligation};
}

function collectNodeObligationIds(
  node: Record<string, unknown>,
  gapsForNode: readonly FlowGap[],
): {orderedIds: string[]; inlineObligations: Map<string, ResolvedObligation>} {
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  const addId = (id: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  };

  for (const id of asStringList(node.obligation_ids)) addId(id);

  const inlineObligations = new Map<string, ResolvedObligation>();
  if (Array.isArray(node.obligations)) {
    for (const item of node.obligations) {
      if (!isRecord(item)) continue;
      const id = asString(item.id);
      const text = asString(item.text) ?? asString(item.constraint);
      if (!id || !text) continue;
      inlineObligations.set(id, {
        id,
        kind: asString(item.kind) ?? 'requirement',
        text,
        source: 'node',
      });
      addId(id);
    }
  }

  if (Array.isArray(node.inputs)) {
    for (const input of node.inputs) {
      if (isRecord(input)) {
        for (const id of asStringList(input.obligation_ids)) addId(id);
      }
    }
  }
  if (Array.isArray(node.outputs)) {
    for (const output of node.outputs) {
      if (isRecord(output)) {
        for (const id of asStringList(output.obligation_ids)) addId(id);
      }
    }
  }
  for (const gap of gapsForNode) {
    for (const id of gap.obligation_ids ?? []) addId(id);
  }

  return {orderedIds, inlineObligations};
}

/**
 * Indexes node-scoped requirements, decisions, knowledge authority, questions, observations, and gaps
 * across both specification flows without leaking unrelated spec-level items across nodes.
 */
export function buildSpecAttributeIndex(specData: Record<string, unknown>): SpecAttributeIndex {
  const indexed = indexSpecAuthority(specData);
  const byNodeId = new Map<string, ResolvedNodeAttributes>();
  const nodeViewById = new Map<string, 'business' | 'implementation'>();
  const nodeIdsByObligationId = new Map<string, NodeLinkSummary[]>();
  const nodeIdsByDecisionId = new Map<string, NodeLinkSummary[]>();
  const nodeIdsByAuthorityId = new Map<string, NodeLinkSummary[]>();

  const bf = isRecord(specData.business_flow) ? specData.business_flow : null;
  const imp = isRecord(specData.implementation_flow) ? specData.implementation_flow : null;
  const bfObservations = (Array.isArray(bf?.observations) ? bf!.observations.filter(isRecord) : []) as unknown as FlowObservation[];
  const bfGaps = (Array.isArray(bf?.gaps) ? bf!.gaps.filter(isRecord) : []) as unknown as FlowGap[];

  const relationEndpointsByNode = new Map<string, Set<string>>();
  const addFlowRelations = (flow: Record<string, unknown> | null) => {
    if (!flow || !Array.isArray(flow.relations)) return;
    for (const rel of flow.relations) {
      if (!isRecord(rel)) continue;
      const rid = asString(rel.id);
      const src = asString(rel.source_id);
      const tgt = asString(rel.target_id);
      if (!rid) continue;
      if (src) {
        const s = relationEndpointsByNode.get(src) ?? new Set<string>();
        s.add(rid);
        relationEndpointsByNode.set(src, s);
      }
      if (tgt) {
        const s = relationEndpointsByNode.get(tgt) ?? new Set<string>();
        s.add(rid);
        relationEndpointsByNode.set(tgt, s);
      }
    }
  };
  addFlowRelations(bf);
  addFlowRelations(imp);

  const attachedObligationIds = new Set<string>();
  const attachedAuthorityIds = new Set<string>();
  const attachedDecisionIds = new Set<string>();
  const attachedQuestionIds = new Set<string>();

  const addReverseLink = (map: Map<string, NodeLinkSummary[]>, id: string, link: NodeLinkSummary) => {
    const existing = map.get(id) ?? [];
    if (!existing.some(entry => entry.id === link.id)) {
      existing.push(link);
      map.set(id, existing);
    }
  };

  const processNodes = (flow: Record<string, unknown> | null, view: 'business' | 'implementation') => {
    if (!flow || !Array.isArray(flow.nodes)) return;
    for (const rawNode of flow.nodes) {
      if (!isRecord(rawNode)) continue;
      const nodeId = asString(rawNode.id);
      if (!nodeId) continue;
      const nodeTitle = asString(rawNode.title) ?? nodeId;
      nodeViewById.set(nodeId, view);
      const linkSummary: NodeLinkSummary = {id: nodeId, view, title: nodeTitle};

      const targets = new Set<string>([nodeId, ...(relationEndpointsByNode.get(nodeId) ?? [])]);
      const directGapIds = new Set(asStringList(rawNode.gap_ids));
      const gaps = bfGaps.filter(
        g => directGapIds.has(g.id) || (Array.isArray(g.targets) && g.targets.some(t => t.ids.some(id => targets.has(id)))),
      );
      const gapObservationIds = new Set(gaps.flatMap(g => g.observation_ids ?? []));
      const observations = bfObservations.filter(
        o => gapObservationIds.has(o.id) || (Array.isArray(o.targets) && o.targets.some(t => t.ids.some(id => targets.has(id)))),
      );

      const {orderedIds, inlineObligations} = collectNodeObligationIds(rawNode, gaps);
      const obligations: ResolvedObligation[] = [];
      const authority: ResolvedAuthority[] = [];
      const unresolvedIds: string[] = [];
      const ownedIdSet = new Set<string>();

      const businessTargetIds = new Set(asStringList(rawNode.business_target_ids));
      for (const id of orderedIds) {
        ownedIdSet.add(id);
        const inline = inlineObligations.get(id);
        const indexedObl = indexed.obligationsById.get(id);
        const auth = indexed.authorityById.get(id);
        if (indexedObl?.origin === 'root') {
          obligations.push(indexedObl);
          attachedObligationIds.add(id);
          addReverseLink(nodeIdsByObligationId, id, linkSummary);
        } else if (inline) {
          obligations.push({
            ...inline,
            origin: 'node',
            originNodeId: nodeId,
          });
          attachedObligationIds.add(id);
          addReverseLink(nodeIdsByObligationId, id, linkSummary);
        } else if (indexedObl) {
          obligations.push(indexedObl);
          attachedObligationIds.add(id);
          addReverseLink(nodeIdsByObligationId, id, linkSummary);
        } else if (auth) {
          authority.push(auth);
          attachedAuthorityIds.add(id);
          addReverseLink(nodeIdsByAuthorityId, id, linkSummary);
        } else {
          unresolvedIds.push(id);
        }
      }

      const nodeCtx = isRecord(rawNode.context) ? rawNode.context : null;
      const knowledge: FlowKnowledge[] = [];
      const seenKnowledgeKeys = new Set<string>();
      const pushKnowledge = (k: FlowKnowledge) => {
        const key = `${k.classification}:${k.obligation_id ?? ''}:${k.reference?.path ?? k.reference?.id ?? k.summary ?? ''}`;
        if (!seenKnowledgeKeys.has(key)) {
          seenKnowledgeKeys.add(key);
          knowledge.push(k);
        }
      };

      if (nodeCtx && Array.isArray(nodeCtx.knowledge)) {
        for (const rawK of nodeCtx.knowledge) {
          if (!isRecord(rawK)) continue;
          const k = rawK as unknown as FlowKnowledge;
          const oblId = asString(rawK.obligation_id);
          if (rawK.classification === 'authority') {
            const authId = oblId ?? `AUTH-${asString(k.reference?.id) ?? asString(k.reference?.path) ?? 'NODE'}`;
            const knownAuth = indexed.authorityById.get(authId);
            if (knownAuth && !authority.some(a => a.id === knownAuth.id)) {
              authority.push(knownAuth);
              attachedAuthorityIds.add(knownAuth.id);
              addReverseLink(nodeIdsByAuthorityId, knownAuth.id, linkSummary);
            } else if (!knownAuth && !authority.some(a => a.id === authId)) {
              const constraint = asString(rawK.summary) ?? asString(k.reference?.id) ?? asString(k.reference?.path) ?? authId;
              authority.push({
                id: authId,
                constraint,
                ...(asString(k.reference?.path) ? {path: asString(k.reference?.path)} : {}),
                source: 'context',
              });
            }
          } else {
            pushKnowledge(k);
          }
        }
      }

      for (const id of orderedIds) {
        for (const k of indexed.contextKnowledgeByObligation.get(id) ?? []) {
          if (k.classification !== 'authority') pushKnowledge(k);
        }
      }

      const decisions: ResolvedDecision[] = [];
      const seenDecisionIds = new Set<string>();
      if (nodeCtx && Array.isArray(nodeCtx.decisions)) {
        for (const rawDec of nodeCtx.decisions) {
          if (!isRecord(rawDec)) continue;
          const dec = normalizeDecision(rawDec, 'node');
          if (dec && !seenDecisionIds.has(dec.id)) {
            seenDecisionIds.add(dec.id);
            decisions.push({
              ...dec,
              origin: 'node',
              originNodeId: nodeId,
            });
            attachedDecisionIds.add(dec.id);
            addReverseLink(nodeIdsByDecisionId, dec.id, linkSummary);
          }
        }
      }
      for (const dec of indexed.contextDecisions) {
        if (seenDecisionIds.has(dec.id)) continue;
        const matchesObligation = dec.obligation_ids?.some(id => ownedIdSet.has(id)) ?? false;
        const matchesUnscopedTargetNode =
          (!dec.obligation_ids || dec.obligation_ids.length === 0) &&
          dec.origin === 'node' &&
          dec.originNodeId !== undefined &&
          businessTargetIds.has(dec.originNodeId);
        if (matchesObligation || matchesUnscopedTargetNode) {
          seenDecisionIds.add(dec.id);
          decisions.push(dec);
          attachedDecisionIds.add(dec.id);
          addReverseLink(nodeIdsByDecisionId, dec.id, linkSummary);
        }
      }

      const evidence: FlowEvidence[] =
        nodeCtx && Array.isArray(nodeCtx.evidence) ? (nodeCtx.evidence.filter(isRecord) as unknown as FlowEvidence[]) : [];
      const references: FlowEvidenceReference[] =
        nodeCtx && Array.isArray(nodeCtx.references)
          ? (nodeCtx.references.filter(isRecord) as unknown as FlowEvidenceReference[])
          : [];

      const questions: ResolvedQuestion[] = [];
      const seenQ = new Set<string>();
      const pushQ = (q: ResolvedQuestion | null) => {
        if (!q) return;
        const key = q.id ? `id:${q.id.trim().toUpperCase()}` : `txt:${q.uncertainty.trim().toLowerCase()}`;
        if (!seenQ.has(key)) {
          seenQ.add(key);
          questions.push(q);
          if (q.id) attachedQuestionIds.add(q.id);
        }
      };
      if (nodeCtx && Array.isArray(nodeCtx.questions)) {
        for (const rawQ of nodeCtx.questions) {
          if (isRecord(rawQ)) {
            const normalized = normalizeQuestion(rawQ);
            if (normalized) pushQ({...normalized, origin: 'node', originNodeId: nodeId});
          }
        }
      }
      for (const q of indexed.contextQuestions) {
        if (q.origin === 'node' && q.originNodeId === nodeId) continue;
        const textBlob = [q.scope, q.uncertainty, q.question, q.required_resolution].filter(Boolean).join(' ');
        const matchesDecision = q.decision_id !== undefined && seenDecisionIds.has(q.decision_id);
        if (mentionsToken(textBlob, nodeId) || [...ownedIdSet].some(id => mentionsToken(textBlob, id)) || matchesDecision) {
          pushQ(q);
        }
      }
      questions.sort(compareQuestionIds);

      const ioItems = collectIoItems(rawNode.inputs, rawNode.outputs);
      const ioCount = ioItems.length;
      const badges = buildNodeBadges({obligations, decisions, authority, gaps, questions, ioCount});

      byNodeId.set(nodeId, {
        obligations,
        authority,
        decisions,
        knowledge,
        evidence,
        questions,
        observations,
        gaps,
        references,
        ...(ioItems.length ? {ioItems} : {}),
        ...(nodeCtx && asString(nodeCtx.rationale) ? {rationale: asString(nodeCtx.rationale)} : {}),
        ...(nodeCtx && asStringList(nodeCtx.alternatives).length ? {alternatives: asStringList(nodeCtx.alternatives)} : {}),
        unresolvedIds,
        badges,
      });
    }
  };

  processNodes(bf, 'business');
  processNodes(imp, 'implementation');

  return {
    byNodeId,
    nodeViewById,
    nodeIdsByObligationId,
    nodeIdsByDecisionId,
    nodeIdsByAuthorityId,
    unattached: {
      obligations: [...indexed.obligationsById.values()].filter(
        o => o.origin === 'root' && !attachedObligationIds.has(o.id),
      ),
      authority: [...indexed.authorityById.values()].filter(
        a => a.origin === 'root' && !attachedAuthorityIds.has(a.id),
      ),
      decisions: indexed.contextDecisions.filter(
        d => d.origin === 'root' && !attachedDecisionIds.has(d.id),
      ),
      questions: indexed.contextQuestions
        .filter(q => q.origin === 'root' && (!q.id || !attachedQuestionIds.has(q.id)))
        .sort(compareQuestionIds),
    },
  };
}

/**
 * Resolves attributes for `projection.selected_detail` in `SemanticFlowDetail`.
 * Filters `global_authority` strictly to the selected node's declared obligations/gaps/I/O IDs
 * instead of dumping all spec-wide obligations onto every node.
 */
export function resolveProjectionNodeAttributes(
  projection: FlowProjection,
  specIndex?: SpecAttributeIndex | null,
): ResolvedNodeAttributes | undefined {
  const detail = projection.selected_detail;
  if (!detail) return undefined;

  const indexed = specIndex?.byNodeId.get(detail.id);
  if (indexed) {
    const obsById = new Map<string, FlowObservation>();
    for (const o of indexed.observations) obsById.set(o.id, o);
    for (const o of projection.observations ?? []) obsById.set(o.id, o);
    const gapById = new Map<string, FlowGap>();
    for (const g of indexed.gaps) gapById.set(g.id, g);
    for (const g of projection.gaps ?? []) gapById.set(g.id, g);
    return {
      ...indexed,
      observations: [...obsById.values()],
      gaps: [...gapById.values()],
    };
  }

  const ownedIds = new Set<string>(detail.obligation_ids ?? []);
  for (const input of detail.inputs ?? []) {
    for (const id of input.obligation_ids ?? []) ownedIds.add(id);
  }
  for (const output of detail.outputs ?? []) {
    for (const id of output.obligation_ids ?? []) ownedIds.add(id);
  }
  for (const gap of projection.gaps ?? []) {
    for (const id of gap.obligation_ids ?? []) ownedIds.add(id);
  }

  const obligations: ResolvedObligation[] = [];
  const authority: ResolvedAuthority[] = [];
  const seenOblIds = new Set<string>();
  const seenAuthIds = new Set<string>();
  const resolvedIds = new Set<string>();

  const pushGlobalEntry = (entry: FlowObligation) => {
    resolvedIds.add(entry.id);
    if (entry.constraint !== undefined && entry.text === undefined) {
      if (!seenAuthIds.has(entry.id)) {
        seenAuthIds.add(entry.id);
        authority.push({
          id: entry.id,
          constraint: entry.constraint,
          ...(entry.path ? {path: entry.path} : {}),
          source: 'source_knowledge',
        });
      }
      return;
    }
    if (!seenOblIds.has(entry.id)) {
      seenOblIds.add(entry.id);
      obligations.push({
        id: entry.id,
        kind: entry.kind ?? 'requirement',
        text: entry.text ?? entry.constraint ?? entry.id,
        source: 'root',
      });
    }
  };

  for (const entry of detail.obligations ?? []) {
    seenOblIds.add(entry.id);
    resolvedIds.add(entry.id);
    obligations.push({
      id: entry.id,
      kind: entry.kind ?? 'requirement',
      text: entry.text ?? entry.constraint ?? entry.id,
      source: 'node',
    });
  }

  if (ownedIds.size > 0) {
    for (const entry of projection.global_authority ?? []) {
      if (ownedIds.has(entry.id)) pushGlobalEntry(entry);
    }
  }

  const nodeKnowledge: FlowKnowledge[] = [];
  for (const k of detail.context?.knowledge ?? []) {
    if (k.classification === 'authority') {
      const authId = k.obligation_id ?? `AUTH-${k.reference?.id ?? k.reference?.path ?? 'NODE'}`;
      if (!seenAuthIds.has(authId)) {
        seenAuthIds.add(authId);
        authority.push({
          id: authId,
          constraint: k.summary ?? k.reference?.id ?? k.reference?.path ?? authId,
          ...(k.reference?.path ? {path: k.reference.path} : {}),
          source: 'context',
        });
      }
    } else {
      nodeKnowledge.push(k);
    }
  }

  const decisions: ResolvedDecision[] = (detail.context?.decisions ?? []).map(d => ({...d, scope: 'node' as const}));
  const questions: ResolvedQuestion[] = (detail.context?.questions ?? [])
    .map(q => {
      const advised = normalizeAdvisedOptions(q.advised_options as readonly unknown[]);
      return {
        ...q,
        ...(advised.length ? {advised_options: advised} : {advised_options: undefined}),
      };
    })
    .sort(compareQuestionIds);
  const observations = projection.observations ?? [];
  const gaps = projection.gaps ?? [];
  const unresolvedIds = [...ownedIds].filter(id => !resolvedIds.has(id));
  const ioItems = collectIoItems(detail.inputs, detail.outputs);
  const ioCount = ioItems.length;

  return {
    obligations,
    authority,
    decisions,
    knowledge: nodeKnowledge,
    evidence: detail.context?.evidence ?? [],
    questions,
    observations,
    gaps,
    references: detail.context?.references ?? [],
    ...(ioItems.length ? {ioItems} : {}),
    ...(detail.context?.rationale ? {rationale: detail.context.rationale} : {}),
    ...(detail.context?.alternatives?.length ? {alternatives: detail.context.alternatives} : {}),
    unresolvedIds,
    badges: buildNodeBadges({obligations, decisions, authority, gaps, questions, ioCount}),
  };
}

function toFlowNode(raw: Record<string, unknown>, boundary = false): FlowNode | null {
  const id = asString(raw.id);
  const title = asString(raw.title) ?? id;
  const summary = asString(raw.summary) ?? title;
  if (!id || !title || !summary) return null;
  const kindRaw = asString(raw.kind);
  const kind =
    kindRaw === 'repository' ||
    kindRaw === 'capability' ||
    kindRaw === 'component' ||
    kindRaw === 'group' ||
    kindRaw === 'behavior' ||
    kindRaw === 'action'
      ? kindRaw
      : undefined;
  const semanticRaw = asString(raw.semantic_state);
  const semantic_state = semanticRaw === 'authored-current' || semanticRaw === 'proposed' ? semanticRaw : undefined;
  return {
    id,
    title,
    summary,
    repository_ids: asStringList(raw.repository_ids),
    ...(kind ? {kind} : {}),
    ...(asString(raw.parent_id) ? {parent_id: asString(raw.parent_id)} : {}),
    ...(isRecord(raw.entity_ref) && asString(raw.entity_ref.model_id) && asString(raw.entity_ref.node_id)
      ? {entity_ref: {model_id: asString(raw.entity_ref.model_id)!, node_id: asString(raw.entity_ref.node_id)!}}
      : {}),
    ...(semantic_state ? {semantic_state} : {}),
    ...(boundary ? {boundary: true} : {}),
    ...(Array.isArray(raw.inputs) ? {inputs: raw.inputs as FlowNode['inputs']} : {}),
    ...(Array.isArray(raw.outputs) ? {outputs: raw.outputs as FlowNode['outputs']} : {}),
    ...(isRecord(raw.context) ? {context: raw.context as unknown as FlowNode['context']} : {}),
    ...(Array.isArray(raw.obligations) ? {obligations: raw.obligations as FlowObligation[]} : {}),
    ...(asStringList(raw.obligation_ids).length ? {obligation_ids: asStringList(raw.obligation_ids)} : {}),
    ...(asStringList(raw.business_target_ids).length ? {business_target_ids: asStringList(raw.business_target_ids)} : {}),
    ...(asStringList(raw.gap_ids).length ? {gap_ids: asStringList(raw.gap_ids)} : {}),
    ...(Array.isArray(raw.source_refs) ? {source_refs: raw.source_refs as FlowNode['source_refs']} : {}),
  };
}

function toFlowRelation(raw: Record<string, unknown>): FlowRelation | null {
  const id = asString(raw.id);
  const source_id = asString(raw.source_id);
  const target_id = asString(raw.target_id);
  const kind = asString(raw.kind) ?? 'flow';
  if (!id || !source_id || !target_id) return null;
  return {
    id,
    source_id,
    target_id,
    kind,
    ...(asString(raw.label) ? {label: asString(raw.label)} : {}),
    ...(asString(raw.condition) ? {condition: asString(raw.condition)} : {}),
    ...(asStringList(raw.obligation_ids).length ? {obligation_ids: asStringList(raw.obligation_ids)} : {}),
  };
}

function buildCrossViewLinks(specData: Record<string, unknown>, view: 'business' | 'implementation', visibleIds: Set<string>) {
  const bf = isRecord(specData.business_flow) ? specData.business_flow : null;
  const imp = isRecord(specData.implementation_flow) ? specData.implementation_flow : null;
  if (!bf || !imp || !Array.isArray(imp.nodes)) return [];
  const bfNodeIds = new Set(Array.isArray(bf.nodes) ? bf.nodes.filter(isRecord).map(n => asString(n.id)).filter(Boolean) : []);
  const bfRelEndpoints = new Map<string, [string, string]>();
  if (Array.isArray(bf.relations)) {
    for (const rel of bf.relations) {
      if (isRecord(rel) && asString(rel.id) && asString(rel.source_id) && asString(rel.target_id)) {
        bfRelEndpoints.set(asString(rel.id)!, [asString(rel.source_id)!, asString(rel.target_id)!]);
      }
    }
  }
  const bfGaps = new Map<string, FlowGap>();
  if (Array.isArray(bf.gaps)) {
    for (const gap of bf.gaps) {
      if (isRecord(gap) && asString(gap.id)) bfGaps.set(asString(gap.id)!, gap as unknown as FlowGap);
    }
  }

  const out: NonNullable<FlowProjection['cross_view_links']> = [];
  for (const action of imp.nodes) {
    if (!isRecord(action)) continue;
    const actionId = asString(action.id);
    if (!actionId) continue;
    const pairs: Array<[string, string | undefined]> = [];
    for (const target of asStringList(action.business_target_ids)) pairs.push([target, undefined]);
    for (const gapId of asStringList(action.gap_ids)) {
      const gap = bfGaps.get(gapId);
      if (gap) {
        for (const group of gap.targets ?? []) {
          for (const id of group.ids ?? []) pairs.push([id, gapId]);
        }
      }
    }
    for (const [target, gapId] of pairs) {
      const targetNodes = bfNodeIds.has(target)
        ? [target]
        : bfRelEndpoints.has(target)
          ? [...new Set(bfRelEndpoints.get(target)!)]
          : [];
      for (const bfNodeId of targetNodes) {
        if (view === 'business' && visibleIds.has(bfNodeId)) {
          out.push({
            source_view: 'business',
            source_node_id: bfNodeId,
            target_view: 'implementation',
            target_node_id: actionId,
            ...(gapId ? {gap_id: gapId} : {}),
          });
        } else if (view === 'implementation' && visibleIds.has(actionId)) {
          out.push({
            source_view: 'implementation',
            source_node_id: actionId,
            target_view: 'business',
            target_node_id: bfNodeId,
            ...(gapId ? {gap_id: gapId} : {}),
          });
        }
      }
    }
  }
  return out;
}

/** Builds a schema-aligned client-side seed projection from `spec.data` for instant flowchart display. */
export function buildSpecFlowProjection(
  workspaceId: string,
  spec: Artifact,
  view: 'business' | 'implementation',
  parentId = '',
): FlowProjection | null {
  const flow = isRecord(spec.data[view === 'business' ? 'business_flow' : 'implementation_flow'])
    ? (spec.data[view === 'business' ? 'business_flow' : 'implementation_flow'] as Record<string, unknown>)
    : null;
  if (!flow || !Array.isArray(flow.nodes) || flow.nodes.length === 0) return null;

  const allNodesById = new Map<string, Record<string, unknown>>();
  for (const item of flow.nodes) {
    if (isRecord(item) && asString(item.id)) allNodesById.set(asString(item.id)!, item);
  }

  const normalizedParent = parentId || undefined;
  const levelNodes: FlowNode[] = [];
  const levelIds = new Set<string>();
  for (const raw of allNodesById.values()) {
    const rawParent = asString(raw.parent_id);
    if (rawParent === normalizedParent) {
      const node = toFlowNode(raw, false);
      if (node) {
        levelNodes.push(node);
        levelIds.add(node.id);
      }
    }
  }

  const allRelations = (Array.isArray(flow.relations) ? flow.relations.filter(isRecord).map(toFlowRelation).filter(Boolean) : []) as FlowRelation[];
  const visibleRelations: FlowRelation[] = [];
  const visibleMap = new Map<string, FlowNode>(levelNodes.map(n => [n.id, n]));

  for (const rel of allRelations) {
    const srcIn = levelIds.has(rel.source_id);
    const tgtIn = levelIds.has(rel.target_id);
    if (!srcIn && !tgtIn) continue;
    if (!srcIn) {
      const raw = allNodesById.get(rel.source_id);
      const boundary = raw ? toFlowNode(raw, true) : null;
      if (!boundary) continue;
      if (!visibleMap.has(boundary.id)) visibleMap.set(boundary.id, boundary);
    }
    if (!tgtIn) {
      const raw = allNodesById.get(rel.target_id);
      const boundary = raw ? toFlowNode(raw, true) : null;
      if (!boundary) continue;
      if (!visibleMap.has(boundary.id)) visibleMap.set(boundary.id, boundary);
    }
    visibleRelations.push(rel);
  }

  const indexedAuthority = indexSpecAuthority(spec.data);
  const globalAuthority: FlowObligation[] = [];
  const seenGlobalIds = new Set<string>();
  for (const obl of indexedAuthority.obligationsById.values()) {
    if (seenGlobalIds.has(obl.id)) continue;
    seenGlobalIds.add(obl.id);
    globalAuthority.push({
      id: obl.id,
      kind: obl.kind,
      text: obl.text,
    });
  }
  for (const auth of indexedAuthority.authorityById.values()) {
    if (seenGlobalIds.has(auth.id)) continue;
    seenGlobalIds.add(auth.id);
    globalAuthority.push({
      id: auth.id,
      ...(auth.path ? {path: auth.path} : {}),
      constraint: auth.constraint,
    });
  }

  const bf = isRecord(spec.data.business_flow) ? spec.data.business_flow : null;
  const fallbackRepos = asStringList(spec.data.repository_ids);
  const basis = normalizeFlowBasis(
    bf?.source_basis,
    fallbackRepos,
    asString(spec.data.purpose) ?? spec.title,
  );

  const visibleIdSet = new Set(visibleMap.keys());
  const crossViewLinks = buildCrossViewLinks(spec.data, view, visibleIdSet);
  const observations = (Array.isArray(bf?.observations) ? bf!.observations.filter(isRecord) : []) as unknown as FlowObservation[];
  const gaps = (Array.isArray(bf?.gaps) ? bf!.gaps.filter(isRecord) : []) as unknown as FlowGap[];

  return {
    artifact_type: 'semantic-projection',
    schema_version: 2,
    generation: `seed:${spec.id}:${spec.data.__digest ?? spec.lifecycle}`,
    limits: {
      max_nodes: FLOW_DEFAULTS.maxNodes,
      max_relations: FLOW_DEFAULTS.maxRelations,
      max_bytes: FLOW_DEFAULTS.maxBytes,
    },
    scope: {
      workspace_id: workspaceId,
      source_kind: 'specification',
      source_id: spec.id,
      view,
      operation: normalizedParent ? 'children' : 'roots',
      ...(normalizedParent ? {node_id: normalizedParent} : {}),
    },
    basis,
    nodes: [...visibleMap.values()].slice(0, FLOW_DEFAULTS.maxNodes),
    relations: visibleRelations.slice(0, FLOW_DEFAULTS.maxRelations),
    coverage: {
      observations: 'complete',
      children: 'complete',
      relations: 'complete',
      tasks: 'unloaded',
    },
    ...(observations.length ? {observations} : {}),
    ...(gaps.length ? {gaps} : {}),
    ...(crossViewLinks.length ? {cross_view_links: crossViewLinks} : {}),
    global_authority: globalAuthority,
  };
}

/** Builds a seed detail projection when a node is selected before `api.flow(detail)` responds. */
export function buildSeedDetailProjection(
  baseProjection: FlowProjection,
  spec: Artifact,
  nodeId: string,
  specIndex?: SpecAttributeIndex | null,
): FlowProjection | null {
  const view = baseProjection.scope.view === 'implementation' ? 'implementation' : 'business';
  const flow = isRecord(spec.data[view === 'business' ? 'business_flow' : 'implementation_flow'])
    ? (spec.data[view === 'business' ? 'business_flow' : 'implementation_flow'] as Record<string, unknown>)
    : null;
  const rawNode = Array.isArray(flow?.nodes)
    ? flow!.nodes.find(n => isRecord(n) && asString(n.id) === nodeId)
    : undefined;
  const detailNode = (isRecord(rawNode) ? toFlowNode(rawNode, false) : null) ?? baseProjection.nodes.find(n => n.id === nodeId);
  if (!detailNode) return null;

  const attrs = specIndex?.byNodeId.get(nodeId);
  const crossLinks = buildCrossViewLinks(spec.data, view, new Set([nodeId]));

  return {
    ...baseProjection,
    scope: {
      ...baseProjection.scope,
      operation: 'detail',
      node_id: nodeId,
    },
    selected_detail: detailNode,
    ...(attrs?.observations.length ? {observations: attrs.observations} : {}),
    ...(attrs?.gaps.length ? {gaps: attrs.gaps} : {}),
    ...(crossLinks.length ? {cross_view_links: crossLinks} : {}),
  };
}

function summarizeStepTitle(stepId: string, summary: string, index: number): string {
  const cleanedSummary = summary.replace(/\s+/g, ' ').trim();
  const clause = cleanedSummary.split(/[.;\n]/)[0]?.trim() ?? '';
  if (clause.length > 0 && clause.length <= 48) {
    return `${index + 1}. ${clause}`;
  }
  const slugWords = stepId
    .replace(/^step[-_]?/i, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
  return slugWords ? `${index + 1}. ${slugWords}` : `Step ${index + 1}`;
}

/**
 * Builds an interactive flowchart + node attribute model for `task-plan` (`schemaVersion >= 2`)
 * connecting Goal & Authority -> ordered Steps -> Verification & Outcome.
 */
export function buildTaskPlanFlowModel(
  workspaceId: string,
  taskPlan: Artifact,
  sourceSpec?: Artifact,
): TaskPlanFlowModel {
  const data = taskPlan.data;
  const repos = asStringList(data.repository_ids);
  const sourceSpecId = typeof data.source_spec_id === 'string' ? data.source_spec_id : null;
  const specAuthority = sourceSpec && sourceSpec.schemaVersion >= 2 ? indexSpecAuthority(sourceSpec.data) : null;

  const rawSteps = Array.isArray(data.steps) ? data.steps : [];
  const usedIds = new Set<string>(['plan-goal', 'plan-outcome']);
  const stepEntries = rawSteps.map((raw, index) => {
    const rec = isRecord(raw) ? raw : {summary: typeof raw === 'string' ? raw : `Step ${index + 1}`};
    const rawId = asString(rec.id) ?? `step-${index + 1}`;
    const nodeId = usedIds.has(rawId) ? `step-${index + 1}-${rawId}` : rawId;
    usedIds.add(nodeId);
    const summary = asString(rec.summary) ?? rawId;
    return {index, rawId, nodeId, summary, rec};
  });

  const nodes: FlowNode[] = [];
  const relations: FlowRelation[] = [];
  const attributesByNodeId = new Map<string, ResolvedNodeAttributes>();

  // 1. Goal & Authority entry node
  const truthBasis = isRecord(data.truth_basis) ? data.truth_basis : undefined;
  const methodology = isRecord(data.methodology) ? data.methodology : undefined;
  const scope = isRecord(data.scope) ? data.scope : undefined;
  const planCtx = isRecord(data.context) ? data.context : null;

  const goalAuthority: ResolvedAuthority[] = [];
  const seenGoalAuth = new Set<string>();
  const decisionAuthority = asStringList(truthBasis?.decision_authority);
  decisionAuthority.forEach((item, index) => {
    const authMatch = specAuthority?.authorityById.get(item);
    if (authMatch) {
      if (!seenGoalAuth.has(authMatch.id)) {
        seenGoalAuth.add(authMatch.id);
        goalAuthority.push(authMatch);
      }
    } else {
      const id = /^AUTH-[0-9]+[A-Z]?$/.test(item) ? item : `Authority ${index + 1}`;
      if (!seenGoalAuth.has(id)) {
        seenGoalAuth.add(id);
        goalAuthority.push({id, constraint: item, source: 'truth_basis'});
      }
    }
  });

  const goalDecisions: ResolvedDecision[] = [];
  if (planCtx && Array.isArray(planCtx.decisions)) {
    for (const rawDec of planCtx.decisions) {
      if (isRecord(rawDec)) {
        const dec = normalizeDecision(rawDec, 'node');
        if (dec) goalDecisions.push(dec);
      }
    }
  }
  const goalQuestions: ResolvedQuestion[] = [];
  if (planCtx && Array.isArray(planCtx.questions)) {
    for (const rawQ of planCtx.questions) {
      if (isRecord(rawQ)) {
        const q = normalizeQuestion(rawQ);
        if (q) goalQuestions.push(q);
      }
    }
  }
  goalQuestions.sort(compareQuestionIds);
  const goalKnowledge = planCtx && Array.isArray(planCtx.knowledge) ? (planCtx.knowledge.filter(isRecord) as unknown as FlowKnowledge[]) : [];
  const goalEvidence = planCtx && Array.isArray(planCtx.evidence) ? (planCtx.evidence.filter(isRecord) as unknown as FlowEvidence[]) : [];
  const goalRefs =
    planCtx && Array.isArray(planCtx.references) ? (planCtx.references.filter(isRecord) as unknown as FlowEvidenceReference[]) : [];

  const goalSummary = asString(data.goal) ?? taskPlan.title;
  const goalBadges = buildNodeBadges({
    obligations: [],
    decisions: goalDecisions,
    authority: goalAuthority,
    gaps: [],
    questions: goalQuestions,
    ioCount: 0,
  });
  const writePathsCount = Array.isArray(scope?.write) ? scope.write.length : 0;
  if (writePathsCount > 0 && goalBadges.length < 4) {
    goalBadges.push({key: 'write-scope', label: plural(writePathsCount, 'write target'), tone: 'muted'});
  }

  const goalNode: FlowNode = {
    id: 'plan-goal',
    kind: 'behavior',
    title: 'Goal & Authority',
    summary: goalSummary,
    repository_ids: repos,
    ...(planCtx ? {context: planCtx as unknown as FlowNode['context']} : {}),
  };
  nodes.push(goalNode);
  attributesByNodeId.set('plan-goal', {
    obligations: [],
    authority: goalAuthority,
    decisions: goalDecisions,
    knowledge: goalKnowledge,
    evidence: goalEvidence,
    questions: goalQuestions,
    observations: [],
    gaps: [],
    references: goalRefs,
    ...(planCtx && asString(planCtx.rationale) ? {rationale: asString(planCtx.rationale)} : {}),
    ...(planCtx && asStringList(planCtx.alternatives).length ? {alternatives: asStringList(planCtx.alternatives)} : {}),
    unresolvedIds: [],
    planMeta: {
      kind: 'goal',
      sourceSpecId,
      ...(truthBasis ? {truthBasis} : {}),
      ...(methodology ? {methodology} : {}),
      ...(scope ? {scope} : {}),
      ...(data.interfaces !== undefined ? {interfaces: data.interfaces} : {}),
      ...(data.related_artifacts !== undefined ? {relatedArtifacts: data.related_artifacts} : {}),
    },
    badges: goalBadges,
  });

  // 2. Step nodes
  for (const step of stepEntries) {
    const sourceIds = asStringList(step.rec.source_ids);
    const specNodeLinks = asStringList(step.rec.source_node_ids);
    const stepCtx = isRecord(step.rec.context) ? step.rec.context : null;

    const obligations: ResolvedObligation[] = [];
    const authority: ResolvedAuthority[] = [];
    const unresolvedIds: string[] = [];
    const ownedIds = new Set<string>(sourceIds);

    for (const id of sourceIds) {
      const obl = specAuthority?.obligationsById.get(id);
      const auth = specAuthority?.authorityById.get(id);
      if (obl) {
        obligations.push(obl);
      } else if (auth) {
        authority.push(auth);
      } else if (sourceSpecId) {
        unresolvedIds.push(id);
      } else {
        obligations.push({id, kind: 'requirement', text: id, source: 'node'});
      }
    }

    const decisions: ResolvedDecision[] = [];
    const seenDecIds = new Set<string>();
    if (stepCtx && Array.isArray(stepCtx.decisions)) {
      for (const rawDec of stepCtx.decisions) {
        if (!isRecord(rawDec)) continue;
        const dec = normalizeDecision(rawDec, 'node');
        if (dec && !seenDecIds.has(dec.id)) {
          seenDecIds.add(dec.id);
          decisions.push(dec);
        }
      }
    }
    const linkedNodeIds = new Set<string>(specNodeLinks);
    if (specAuthority) {
      for (const dec of specAuthority.contextDecisions) {
        if (seenDecIds.has(dec.id)) continue;
        const matchesObligation = dec.obligation_ids?.some(id => ownedIds.has(id)) ?? false;
        const matchesLinkedNode =
          dec.origin === 'node' && dec.originNodeId !== undefined && linkedNodeIds.has(dec.originNodeId);
        if (matchesObligation || matchesLinkedNode) {
          seenDecIds.add(dec.id);
          decisions.push(dec);
        }
      }
    }

    const knowledge: FlowKnowledge[] = [];
    if (stepCtx && Array.isArray(stepCtx.knowledge)) {
      for (const rawK of stepCtx.knowledge) {
        if (!isRecord(rawK)) continue;
        const k = rawK as unknown as FlowKnowledge;
        if (rawK.classification === 'authority') {
          const authId = asString(rawK.obligation_id) ?? `AUTH-${asString(k.reference?.id) ?? 'STEP'}`;
          if (!authority.some(a => a.id === authId)) {
            authority.push({
              id: authId,
              constraint: asString(rawK.summary) ?? asString(k.reference?.path) ?? authId,
              ...(asString(k.reference?.path) ? {path: asString(k.reference?.path)} : {}),
              source: 'context',
            });
          }
        } else {
          knowledge.push(k);
        }
      }
    }

    const questions: ResolvedQuestion[] = [];
    const seenStepQ = new Set<string>();
    const pushStepQ = (q: ResolvedQuestion | null) => {
      if (!q) return;
      const key = q.id ? `id:${q.id.trim().toUpperCase()}` : `txt:${q.uncertainty.trim().toLowerCase()}`;
      if (!seenStepQ.has(key)) {
        seenStepQ.add(key);
        questions.push(q);
      }
    };
    if (stepCtx && Array.isArray(stepCtx.questions)) {
      for (const rawQ of stepCtx.questions) {
        if (isRecord(rawQ)) pushStepQ(normalizeQuestion(rawQ));
      }
    }
    if (specAuthority) {
      for (const q of specAuthority.contextQuestions) {
        const textBlob = [q.scope, q.uncertainty, q.question, q.required_resolution].filter(Boolean).join(' ');
        const matchesLinkedNode =
          (q.origin === 'node' && q.originNodeId !== undefined && linkedNodeIds.has(q.originNodeId)) ||
          specNodeLinks.some(nodeId => mentionsToken(textBlob, nodeId));
        const matchesObligation = [...ownedIds].some(id => mentionsToken(textBlob, id));
        const matchesDecision = q.decision_id !== undefined && seenDecIds.has(q.decision_id);
        if (matchesLinkedNode || matchesObligation || matchesDecision) {
          pushStepQ(q);
        }
      }
    }
    questions.sort(compareQuestionIds);

    const evidence = stepCtx && Array.isArray(stepCtx.evidence) ? (stepCtx.evidence.filter(isRecord) as unknown as FlowEvidence[]) : [];
    const references =
      stepCtx && Array.isArray(stepCtx.references) ? (stepCtx.references.filter(isRecord) as unknown as FlowEvidenceReference[]) : [];

    const badges = buildNodeBadges({
      obligations,
      decisions,
      authority,
      gaps: [],
      questions,
      ioCount: 0,
      specLinksCount: specNodeLinks.length,
    });

    nodes.push({
      id: step.nodeId,
      kind: 'action',
      title: summarizeStepTitle(step.rawId, step.summary, step.index),
      summary: step.summary,
      repository_ids: repos,
      ...(obligations.length ? {obligation_ids: sourceIds} : {}),
      ...(stepCtx ? {context: stepCtx as unknown as FlowNode['context']} : {}),
    });

    attributesByNodeId.set(step.nodeId, {
      obligations,
      authority,
      decisions,
      knowledge,
      evidence,
      questions,
      observations: [],
      gaps: [],
      references,
      ...(stepCtx && asString(stepCtx.rationale) ? {rationale: asString(stepCtx.rationale)} : {}),
      ...(stepCtx && asStringList(stepCtx.alternatives).length ? {alternatives: asStringList(stepCtx.alternatives)} : {}),
      unresolvedIds,
      ...(specNodeLinks.length ? {specNodeLinks} : {}),
      planMeta: {
        kind: 'step',
        stepOrder: step.index + 1,
        stepId: step.rawId,
      },
      badges,
    });
  }

  // 3. Verification & Outcome terminal node
  const essentialChecks = asStringList(data.essential_checks);
  const optionalDiagnostics = asStringList(data.optional_diagnostics);
  const stoppingConditions = asStringList(data.stopping_conditions);
  const outcomeRec = isRecord(data.outcome) ? data.outcome : undefined;
  const knowledgeDisposition = isRecord(data.knowledge_disposition) ? data.knowledge_disposition : undefined;
  const semanticModelDisposition = isRecord(data.semantic_model_disposition) ? data.semantic_model_disposition : undefined;
  const outcomeSummary = asString(outcomeRec?.summary);
  const hasRetainedOutcome = Boolean(outcomeSummary || asString(outcomeRec?.controller_assessment));

  const outcomeBadges: NodeAttributeBadge[] = [];
  if (essentialChecks.length > 0) {
    outcomeBadges.push({key: 'checks', label: plural(essentialChecks.length, 'check'), tone: 'blue'});
  }
  if (stoppingConditions.length > 0) {
    outcomeBadges.push({key: 'stops', label: plural(stoppingConditions.length, 'stop guard'), tone: 'amber'});
  }
  if (hasRetainedOutcome) {
    outcomeBadges.push({key: 'outcome', label: asString(data.status) ?? 'outcome', tone: 'green'});
  }

  const outcomeSummaryParts: string[] = [];
  if (essentialChecks.length > 0) {
    outcomeSummaryParts.push(plural(essentialChecks.length, 'essential check'));
  }
  if (stoppingConditions.length > 0) {
    outcomeSummaryParts.push(plural(stoppingConditions.length, 'stopping condition'));
  }
  const outcomeNode: FlowNode = {
    id: 'plan-outcome',
    kind: 'group',
    title: hasRetainedOutcome ? 'Verification & Outcome' : 'Verification & Guardrails',
    summary:
      outcomeSummary ??
      (outcomeSummaryParts.length > 0 ? outcomeSummaryParts.join(' · ') : 'Checks and stopping conditions'),
    repository_ids: repos,
  };
  nodes.push(outcomeNode);
  attributesByNodeId.set('plan-outcome', {
    obligations: [],
    authority: [],
    decisions: [],
    knowledge: [],
    evidence: [],
    questions: [],
    observations: [],
    gaps: [],
    references: [],
    unresolvedIds: [],
    planMeta: {
      kind: 'outcome',
      essentialChecks,
      optionalDiagnostics,
      stoppingConditions,
      ...(outcomeRec ? {outcome: outcomeRec} : {}),
      ...(data.products !== undefined ? {products: data.products} : {}),
      ...(knowledgeDisposition ? {knowledgeDisposition} : {}),
      ...(semanticModelDisposition ? {semanticModelDisposition} : {}),
    },
    badges: outcomeBadges,
  });

  // 4. Directed step pipeline edges
  if (stepEntries.length === 0) {
    relations.push({
      id: 'rel-plan-direct',
      source_id: 'plan-goal',
      target_id: 'plan-outcome',
      kind: 'verifies',
      label: hasRetainedOutcome ? 'outcome' : 'checks',
    });
  } else {
    relations.push({
      id: 'rel-plan-start',
      source_id: 'plan-goal',
      target_id: stepEntries[0]!.nodeId,
      kind: 'starts',
      label: 'executes',
    });
    for (let i = 0; i < stepEntries.length - 1; i++) {
      relations.push({
        id: `rel-step-${i + 1}`,
        source_id: stepEntries[i]!.nodeId,
        target_id: stepEntries[i + 1]!.nodeId,
        kind: 'sequence',
        label: 'next',
      });
    }
    relations.push({
      id: 'rel-plan-outcome',
      source_id: stepEntries[stepEntries.length - 1]!.nodeId,
      target_id: 'plan-outcome',
      kind: 'verifies',
      label: hasRetainedOutcome ? 'outcome' : 'checks',
    });
  }

  const projection: FlowProjection = {
    artifact_type: 'semantic-projection',
    schema_version: 2,
    generation: 'task-plan',
    limits: {
      max_nodes: FLOW_DEFAULTS.maxNodes,
      max_relations: FLOW_DEFAULTS.maxRelations,
      max_bytes: FLOW_DEFAULTS.maxBytes,
    },
    scope: {
      workspace_id: workspaceId,
      source_kind: 'specification',
      source_id: sourceSpecId ?? taskPlan.id,
      view: 'implementation',
      operation: 'roots',
    },
    basis: {
      kind: 'authored',
      availability: 'available',
      summary: goalSummary,
      repository_ids: repos,
    },
    nodes,
    relations,
    coverage: {
      observations: 'complete',
      children: 'complete',
      relations: 'complete',
      tasks: 'complete',
    },
    global_authority: [],
  };

  const detailProjections = new Map<string, FlowProjection>();
  for (const node of nodes) {
    detailProjections.set(node.id, {
      ...projection,
      scope: {
        ...projection.scope,
        operation: 'detail',
        node_id: node.id,
      },
      selected_detail: node,
    });
  }

  return {
    projection,
    detailProjections,
    attributesByNodeId,
    stepCount: stepEntries.length,
  };
}

function normalizeOutlineFlowKind(raw: unknown): OutlineFlowPathKind {
  const value = asString(raw)?.toLowerCase();
  if (value === 'alternative' || value === 'failure' || value === 'concurrency') return value;
  return 'primary';
}

function outlineFlowKindTone(kind: OutlineFlowPathKind): BadgeTone {
  switch (kind) {
    case 'failure':
      return 'red';
    case 'concurrency':
      return 'purple';
    case 'alternative':
      return 'cyan';
    default:
      return 'blue';
  }
}

function outlineDispositionTone(disposition: string): BadgeTone {
  switch (disposition) {
    case 'accepted':
      return 'green';
    case 'selected':
      return 'blue';
    case 'omitted':
      return 'muted';
    default:
      return 'amber';
  }
}

/** Counts top-level flowable outline elements (stages, modules, business flows) for tab count badges. */
export function outlineFlowNodeCount(outline: Artifact | undefined): number {
  if (!outline || outline.family !== 'outline-specification') return 0;
  const stages = Array.isArray(outline.data.stages) ? outline.data.stages.length : 0;
  const modules = Array.isArray(outline.data.modules) ? outline.data.modules.length : 0;
  const flows = Array.isArray(outline.data.business_flow_outline) ? outline.data.business_flow_outline.length : 0;
  return stages + modules + flows;
}

function makeOutlineProjection(
  workspaceId: string,
  outline: Artifact,
  generationSuffix: string,
  view: 'business' | 'implementation',
  summary: string,
  repos: string[],
  nodes: FlowNode[],
  relations: FlowRelation[],
  attributesByNodeId: Map<string, ResolvedNodeAttributes>,
): OutlineFlowChart {
  const projection: FlowProjection = {
    artifact_type: 'semantic-projection',
    schema_version: 2,
    generation: `outline:${outline.id}:${generationSuffix}:${outline.data.__digest ?? outline.lifecycle}`,
    limits: {
      max_nodes: FLOW_DEFAULTS.maxNodes,
      max_relations: FLOW_DEFAULTS.maxRelations,
      max_bytes: FLOW_DEFAULTS.maxBytes,
    },
    scope: {
      workspace_id: workspaceId,
      source_kind: 'specification',
      source_id: outline.id,
      view,
      operation: 'roots',
    },
    basis: {
      kind: 'authored',
      availability: 'available',
      summary,
      repository_ids: repos,
    },
    nodes,
    relations,
    coverage: {
      observations: 'complete',
      children: 'complete',
      relations: 'complete',
      tasks: 'complete',
    },
    global_authority: [],
  };
  const detailProjections = new Map<string, FlowProjection>();
  for (const node of nodes) {
    detailProjections.set(node.id, {
      ...projection,
      scope: {
        ...projection.scope,
        operation: 'detail',
        node_id: node.id,
      },
      selected_detail: node,
    });
  }
  return {projection, detailProjections, attributesByNodeId};
}

/** Projects outline-specification stages, modules, contracts, and business flows into interactive chart views. */
export function buildOutlineFlowModel(workspaceId: string, outline: Artifact): OutlineFlowModel {
  const data = outline.data;
  const rootRepos = asStringList(data.repository_ids);
  const purposeSummary = asString(data.purpose) ?? outline.title;

  const obligationsById = new Map<string, ResolvedObligation>();
  if (Array.isArray(data.outcomes)) {
    for (const raw of data.outcomes) {
      if (!isRecord(raw)) continue;
      const id = asString(raw.id);
      const text = asString(raw.statement);
      if (id && text) obligationsById.set(id, {id, kind: 'requirement', text, source: 'root'});
    }
  }
  if (Array.isArray(data.boundaries)) {
    for (const raw of data.boundaries) {
      if (!isRecord(raw)) continue;
      const id = asString(raw.id);
      const text = asString(raw.statement);
      if (id && text) obligationsById.set(id, {id, kind: 'constraint', text, source: 'root'});
    }
  }

  const rootAuthority: ResolvedAuthority[] = [];
  if (Array.isArray(data.source_knowledge)) {
    data.source_knowledge.forEach((raw, index) => {
      if (!isRecord(raw)) return;
      const constraint = asString(raw.constraint);
      if (!constraint) return;
      rootAuthority.push({
        id: asString(raw.id) ?? `AUTH-${String(index + 1).padStart(3, '0')}`,
        ...(asString(raw.path) ? {path: asString(raw.path)} : {}),
        constraint,
        source: 'source_knowledge',
      });
    });
  }

  const allQuestions: ResolvedQuestion[] = [];
  if (Array.isArray(data.open_questions)) {
    for (const raw of data.open_questions) {
      if (!isRecord(raw)) continue;
      const q = normalizeQuestion(raw);
      if (q) allQuestions.push(q);
    }
  }
  allQuestions.sort(compareQuestionIds);

  const matchScopedQuestions = (tokens: readonly string[]): ResolvedQuestion[] => {
    const matched: ResolvedQuestion[] = [];
    for (const q of allQuestions) {
      const hay = [q.scope, q.uncertainty, q.required_resolution].filter(Boolean).join(' ');
      if (tokens.some(token => mentionsToken(hay, token))) {
        matched.push(q);
      }
    }
    return matched;
  };

  interface ParsedContract {
    id: string;
    kind: string;
    ownerStageId: string;
    consumerStageIds: string[];
    producerModuleId?: string;
    consumerModuleIds: string[];
    statement: string;
    sourceIds: string[];
  }
  const contractsById = new Map<string, ParsedContract>();
  const parsedContracts: ParsedContract[] = [];
  if (Array.isArray(data.contracts)) {
    for (const raw of data.contracts) {
      if (!isRecord(raw)) continue;
      const id = asString(raw.id);
      const ownerStageId = asString(raw.owner_stage_id);
      const statement = asString(raw.statement);
      if (!id || !ownerStageId || !statement) continue;
      const item: ParsedContract = {
        id,
        kind: asString(raw.kind) ?? 'contract',
        ownerStageId,
        consumerStageIds: asStringList(raw.consumer_stage_ids),
        ...(asString(raw.producer_module_id) ? {producerModuleId: asString(raw.producer_module_id)} : {}),
        consumerModuleIds: asStringList(raw.consumer_module_ids),
        statement,
        sourceIds: asStringList(raw.source_ids),
      };
      contractsById.set(id, item);
      parsedContracts.push(item);
    }
  }

  const rawStages = Array.isArray(data.stages) ? data.stages.filter(isRecord) : [];
  const rawModules = Array.isArray(data.modules) ? data.modules.filter(isRecord) : [];
  const rawFlows = Array.isArray(data.business_flow_outline) ? data.business_flow_outline.filter(isRecord) : [];

  const availableViews: OutlineFlowModel['availableViews'] = [];
  const views: OutlineFlowModel['views'] = {};

  // 1. Stages & Contracts chart
  if (rawStages.length > 0) {
    const stageNodes: FlowNode[] = [];
    const stageIds = new Set<string>();
    const stageAttrs = new Map<string, ResolvedNodeAttributes>();

    for (const raw of rawStages) {
      const id = asString(raw.id);
      if (!id) continue;
      stageIds.add(id);
      const title = asString(raw.title) ?? id;
      const summary = asString(raw.intended_outcome) ?? title;
      const disposition = asString(raw.disposition) ?? 'proposed';
      const executionPath = asString(raw.execution_path) ?? null;
      const specificationId = asString(raw.specification_id) ?? null;
      const taskPlanId = asString(raw.task_plan_id) ?? null;
      const reason = asString(raw.reason) ?? null;
      const sourceIds = asStringList(raw.source_ids);
      const allocatedRules = asStringList(raw.allocated_rules);
      const allocatedSkills = asStringList(raw.allocated_skills);

      const producedIds = new Set<string>(asStringList(raw.produces_contract_ids));
      const consumedIds = new Set<string>(asStringList(raw.consumes_contract_ids));
      for (const c of parsedContracts) {
        if (c.ownerStageId === id) producedIds.add(c.id);
        if (c.consumerStageIds.includes(id)) consumedIds.add(c.id);
      }

      const outputs = [...producedIds]
        .map(cid => contractsById.get(cid))
        .filter((c): c is ParsedContract => Boolean(c))
        .map(c => ({
          id: c.id,
          description: `${c.kind}: ${c.statement}`,
          ...(c.sourceIds.length ? {obligation_ids: c.sourceIds} : {}),
        }));
      const inputs = [...consumedIds]
        .map(cid => contractsById.get(cid))
        .filter((c): c is ParsedContract => Boolean(c))
        .map(c => ({
          description: `${c.id} (${c.kind}): ${c.statement}`,
          from: {node_id: c.ownerStageId, output_id: c.id},
          ...(c.sourceIds.length ? {obligation_ids: c.sourceIds} : {}),
        }));

      const obligations: ResolvedObligation[] = [];
      const unresolvedIds: string[] = [];
      for (const sid of sourceIds) {
        const obl = obligationsById.get(sid);
        if (obl) obligations.push(obl);
        else unresolvedIds.push(sid);
      }

      const questions = matchScopedQuestions([id, ...producedIds, ...consumedIds]);
      const ioItems = collectIoItems(inputs, outputs);
      const badges: NodeAttributeBadge[] = [
        {key: 'disposition', label: disposition, tone: outlineDispositionTone(disposition)},
        ...buildNodeBadges({
          obligations,
          decisions: [],
          authority: [],
          gaps: [],
          questions,
          ioCount: ioItems.length,
        }),
      ].slice(0, 4);

      stageNodes.push({
        id,
        kind: 'capability',
        title,
        summary,
        repository_ids: rootRepos,
        ...(disposition === 'proposed' ? {semantic_state: 'proposed'} : {}),
        ...(sourceIds.length ? {obligation_ids: sourceIds} : {}),
        ...(inputs.length ? {inputs} : {}),
        ...(outputs.length ? {outputs} : {}),
      });
      stageAttrs.set(id, {
        obligations,
        authority: rootAuthority,
        decisions: [],
        knowledge: [],
        evidence: [],
        questions,
        observations: [],
        gaps: [],
        references: [],
        ioItems,
        unresolvedIds,
        outlineMeta: {
          kind: 'stage',
          disposition,
          executionPath,
          specificationId,
          taskPlanId,
          allocatedRules,
          allocatedSkills,
          reason,
        },
        badges,
      });
    }

    const stageEdgeMap = new Map<string, {source: string; target: string; contractIds: string[]}>();
    for (const c of parsedContracts) {
      if (!stageIds.has(c.ownerStageId)) continue;
      for (const consumerId of c.consumerStageIds) {
        if (!stageIds.has(consumerId) || consumerId === c.ownerStageId) continue;
        const pairKey = `${c.ownerStageId}->${consumerId}`;
        const existing = stageEdgeMap.get(pairKey);
        if (existing) {
          if (!existing.contractIds.includes(c.id)) existing.contractIds.push(c.id);
        } else {
          stageEdgeMap.set(pairKey, {source: c.ownerStageId, target: consumerId, contractIds: [c.id]});
        }
      }
    }

    const stageRelations: FlowRelation[] = [];
    if (stageEdgeMap.size > 0) {
      let idx = 0;
      for (const edge of stageEdgeMap.values()) {
        idx += 1;
        stageRelations.push({
          id: `rel-stage-ctr-${idx}`,
          source_id: edge.source,
          target_id: edge.target,
          kind: 'contract',
          label: edge.contractIds.join(', '),
        });
      }
    } else if (stageNodes.length > 1) {
      for (let i = 0; i < stageNodes.length - 1; i++) {
        stageRelations.push({
          id: `rel-stage-seq-${i + 1}`,
          source_id: stageNodes[i]!.id,
          target_id: stageNodes[i + 1]!.id,
          kind: 'sequence',
          label: 'next stage',
        });
      }
    }

    views.stages = makeOutlineProjection(
      workspaceId,
      outline,
      'stages',
      'business',
      purposeSummary,
      rootRepos,
      stageNodes,
      stageRelations,
      stageAttrs,
    );
    availableViews.push({id: 'stages', label: 'Stages & Contracts', count: stageNodes.length});
  }

  // 2. Modules & Contracts chart
  if (rawModules.length > 0) {
    const modNodes: FlowNode[] = [];
    const modIds = new Set<string>();
    const modAttrs = new Map<string, ResolvedNodeAttributes>();

    for (const raw of rawModules) {
      const id = asString(raw.id);
      if (!id) continue;
      modIds.add(id);
      const title = asString(raw.title) ?? id;
      const summary = asString(raw.responsibility) ?? title;
      const owns = asStringList(raw.owns);
      const excludes = asStringList(raw.excludes);
      const repoId = asString(raw.repository_id);
      const repos = repoId ? [repoId] : rootRepos;

      const produced = parsedContracts.filter(c => c.producerModuleId === id);
      const consumed = parsedContracts.filter(c => c.consumerModuleIds.includes(id));

      const outputs = produced.map(c => ({
        id: c.id,
        description: `${c.kind}: ${c.statement}`,
        ...(c.sourceIds.length ? {obligation_ids: c.sourceIds} : {}),
      }));
      const inputs = consumed.map(c => ({
        description: `${c.id} (${c.kind}): ${c.statement}`,
        ...(c.producerModuleId ? {from: {node_id: c.producerModuleId, output_id: c.id}} : {}),
        ...(c.sourceIds.length ? {obligation_ids: c.sourceIds} : {}),
      }));

      const obligations: ResolvedObligation[] = [];
      const seenOblIds = new Set<string>();
      for (const c of [...produced, ...consumed]) {
        for (const sid of c.sourceIds) {
          if (seenOblIds.has(sid)) continue;
          const obl = obligationsById.get(sid);
          if (obl) {
            seenOblIds.add(sid);
            obligations.push(obl);
          }
        }
      }

      const questions = matchScopedQuestions([id, ...produced.map(c => c.id), ...consumed.map(c => c.id)]);
      const ioItems = collectIoItems(inputs, outputs);
      const badges: NodeAttributeBadge[] = [
        ...(owns.length ? [{key: 'owns', label: plural(owns.length, 'owned area'), tone: 'cyan' as BadgeTone}] : []),
        ...buildNodeBadges({
          obligations,
          decisions: [],
          authority: [],
          gaps: [],
          questions,
          ioCount: ioItems.length,
        }),
      ].slice(0, 4);

      modNodes.push({
        id,
        kind: 'component',
        title,
        summary,
        repository_ids: repos,
        ...(inputs.length ? {inputs} : {}),
        ...(outputs.length ? {outputs} : {}),
      });
      modAttrs.set(id, {
        obligations,
        authority: rootAuthority,
        decisions: [],
        knowledge: [],
        evidence: [],
        questions,
        observations: [],
        gaps: [],
        references: [],
        ioItems,
        unresolvedIds: [],
        outlineMeta: {
          kind: 'module',
          owns,
          excludes,
        },
        badges,
      });
    }

    const modEdgeMap = new Map<string, {source: string; target: string; contractIds: string[]}>();
    for (const c of parsedContracts) {
      if (!c.producerModuleId || !modIds.has(c.producerModuleId)) continue;
      for (const consumerId of c.consumerModuleIds) {
        if (!modIds.has(consumerId) || consumerId === c.producerModuleId) continue;
        const pairKey = `${c.producerModuleId}->${consumerId}`;
        const existing = modEdgeMap.get(pairKey);
        if (existing) {
          if (!existing.contractIds.includes(c.id)) existing.contractIds.push(c.id);
        } else {
          modEdgeMap.set(pairKey, {source: c.producerModuleId, target: consumerId, contractIds: [c.id]});
        }
      }
    }

    const modRelations: FlowRelation[] = [];
    let idx = 0;
    for (const edge of modEdgeMap.values()) {
      idx += 1;
      modRelations.push({
        id: `rel-mod-ctr-${idx}`,
        source_id: edge.source,
        target_id: edge.target,
        kind: 'contract',
        label: edge.contractIds.join(', '),
      });
    }

    views.modules = makeOutlineProjection(
      workspaceId,
      outline,
      'modules',
      'implementation',
      purposeSummary,
      rootRepos,
      modNodes,
      modRelations,
      modAttrs,
    );
    availableViews.push({id: 'modules', label: 'Modules & Contracts', count: modNodes.length});
  }

  // 3. Business Flows chart (all flows + individual focused flow charts)
  if (rawFlows.length > 0) {
    const allFlowNodes: FlowNode[] = [];
    const allFlowRelations: FlowRelation[] = [];
    const allFlowAttrs = new Map<string, ResolvedNodeAttributes>();
    const flowEntries: OutlineFlowsViewChart['flows'] = [];

    for (const raw of rawFlows) {
      const id = asString(raw.id);
      if (!id) continue;
      const title = asString(raw.title) ?? id;
      const flowKind = normalizeOutlineFlowKind(raw.kind);
      const summary = asString(raw.summary) ?? title;
      const steps = asStringList(raw.steps);
      const stageIds = asStringList(raw.stage_ids);

      const singleNodes: FlowNode[] = [];
      const singleRelations: FlowRelation[] = [];
      const singleAttrs = new Map<string, ResolvedNodeAttributes>();

      const flowQuestions = matchScopedQuestions([id, ...stageIds]);
      const headerBadges: NodeAttributeBadge[] = [
        {key: 'flow-kind', label: flowKind, tone: outlineFlowKindTone(flowKind)},
        ...(stageIds.length ? [{key: 'stages', label: plural(stageIds.length, 'stage'), tone: 'muted' as BadgeTone}] : []),
        ...buildNodeBadges({
          obligations: [],
          decisions: [],
          authority: [],
          gaps: [],
          questions: flowQuestions,
          ioCount: 0,
        }),
      ].slice(0, 4);

      const headerNode: FlowNode = {
        id,
        kind: 'behavior',
        title,
        summary,
        repository_ids: rootRepos,
      };
      const headerAttr: ResolvedNodeAttributes = {
        obligations: [],
        authority: rootAuthority,
        decisions: [],
        knowledge: [],
        evidence: [],
        questions: flowQuestions,
        observations: [],
        gaps: [],
        references: [],
        unresolvedIds: [],
        outlineMeta: {
          kind: 'flow',
          flowKind,
          steps,
          stageIds,
        },
        badges: headerBadges,
      };
      singleNodes.push(headerNode);
      singleAttrs.set(id, headerAttr);
      allFlowNodes.push(headerNode);
      allFlowAttrs.set(id, headerAttr);

      let prevId = id;
      steps.forEach((stepText, stepIdx) => {
        const stepNodeId = `${id}::step-${stepIdx + 1}`;
        const stepNode: FlowNode = {
          id: stepNodeId,
          kind: 'action',
          title: summarizeStepTitle(`step-${stepIdx + 1}`, stepText, stepIdx),
          summary: stepText,
          repository_ids: rootRepos,
        };
        const stepAttr: ResolvedNodeAttributes = {
          obligations: [],
          authority: [],
          decisions: [],
          knowledge: [],
          evidence: [],
          questions: [],
          observations: [],
          gaps: [],
          references: [],
          unresolvedIds: [],
          outlineMeta: {
            kind: 'flow-step',
            flowId: id,
            flowKind,
            stepOrder: stepIdx + 1,
            stageIds,
          },
          badges: [{key: 'step', label: `Step ${stepIdx + 1}`, tone: outlineFlowKindTone(flowKind)}],
        };
        singleNodes.push(stepNode);
        singleAttrs.set(stepNodeId, stepAttr);
        allFlowNodes.push(stepNode);
        allFlowAttrs.set(stepNodeId, stepAttr);

        const rel: FlowRelation = {
          id: `rel-${id}-${stepIdx + 1}`,
          source_id: prevId,
          target_id: stepNodeId,
          kind: stepIdx === 0 ? 'starts' : 'sequence',
          label: stepIdx === 0 ? flowKind : 'next',
        };
        singleRelations.push(rel);
        allFlowRelations.push(rel);
        prevId = stepNodeId;
      });

      const singleChart = makeOutlineProjection(
        workspaceId,
        outline,
        `flow-${id}`,
        'business',
        summary,
        rootRepos,
        singleNodes,
        singleRelations,
        singleAttrs,
      );
      flowEntries.push({
        id,
        title,
        kind: flowKind,
        stepCount: steps.length,
        stageIds,
        chart: singleChart,
      });
    }

    const combinedChart = makeOutlineProjection(
      workspaceId,
      outline,
      'flows-all',
      'business',
      purposeSummary,
      rootRepos,
      allFlowNodes,
      allFlowRelations,
      allFlowAttrs,
    );
    views.flows = {
      ...combinedChart,
      flows: flowEntries,
    };
    availableViews.push({id: 'flows', label: 'Business Flows', count: flowEntries.length});
  }

  return {availableViews, views};
}
