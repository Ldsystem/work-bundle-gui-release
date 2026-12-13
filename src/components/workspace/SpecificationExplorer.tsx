import {useEffect, useMemo, useState, type KeyboardEvent} from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  FileText,
  HelpCircle,
  Layers,
  Link2,
  ListChecks,
  Network,
  ShieldAlert,
} from 'lucide-react';
import type {Artifact, SpecLifecycleSummary, Workspace} from '../../../shared/contracts.ts';
import {countBy, keyed} from '../../dashboard.ts';
import {clearExploration, exactArtifact, type Selection} from '../../state.ts';
import {taskPlanContext} from '../../presentation.ts';
import {FlowReadSlot, flowDiagnosticMessage} from '../../semanticFlowState.ts';
import {
  buildSpecAttributeIndex,
  buildSpecFlowProjection,
  compareQuestionIds,
  isQuestionResolved,
  outlineFlowNodeCount,
  type SpecAttributeIndex,
} from '../../specFlowModel.ts';
import {api} from '../../api.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {OutlineFlow} from '../flows/OutlineFlow.tsx';
import SemanticFlowController from '../flows/SemanticFlowController.tsx';
import {TaskPlanFlow} from '../flows/TaskPlanFlow.tsx';
import TaskTimeline from '../TaskTimeline.tsx';
import {SpecLifecycleBanner, lifecycleStageLabel, lifecycleStageTone} from '../SpecLifecycleBanner.tsx';
import {StructuredValue, StructuredYamlView} from '../StructuredYamlView.tsx';
import {OpenQuestionsTabView, RequirementsTabView} from './SpecTabPanels.tsx';
import {compareArtifacts} from '../../artifact-order.ts';
import {orchestrationRoots} from '../../orchestration-roots.ts';
import {statusTone} from '../dashboard/display.ts';
import {Badge, Chip, type Tone} from '../viz/Badge.tsx';
import {Clip} from '../viz/Clip.tsx';
import {Copyable} from '../viz/Copy.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {ArtifactRepositories, declaredRepositoryIds} from '../ArtifactRepositories.tsx';
import {Diagnostics} from './Diagnostics.tsx';

export type SpecExplorerTab = 'flows' | 'overview' | 'requirements' | 'questions' | 'timeline';

export const SPEC_EXPLORER_TABS: readonly {id: SpecExplorerTab; label: string}[] = [
  {id: 'flows', label: 'Flowchart'},
  {id: 'overview', label: 'Overview & Scope'},
  {id: 'requirements', label: 'Requirements'},
  {id: 'questions', label: 'Open Questions'},
  {id: 'timeline', label: 'Plans & Timeline'},
] as const;

const declared = (value: string | null | undefined) => value ?? 'Not declared';
const purposeText = (artifact: Artifact): string | undefined => {
  for (const key of ['initial_user_purpose', 'purpose', 'goal'] as const) {
    const val = artifact.data[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return undefined;
};
const factKeys = ['quality_gate', 'qualification', 'completion', 'acceptance_review', 'execution'];
const lifecycleTone = (lifecycle: string | null): Tone =>
  lifecycle === 'active' ? 'cyan' : lifecycle === 'archived' ? 'blue' : lifecycle === 'superseded' ? 'purple' : 'muted';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Concise human-first scalar summary for artifact fact chips (never calls JSON.stringify). */
export function formatFactSummary(value: unknown): string {
  if (value === null || value === undefined) return 'Not declared';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number' || typeof value === 'string') return String(value);
  if (Array.isArray(value)) return `${value.length} item${value.length === 1 ? '' : 's'}`;
  if (isRecord(value)) {
    for (const key of ['verdict', 'status', 'result', 'state', 'disposition', 'isolation', 'mode', 'summary'] as const) {
      const candidate = value[key];
      if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
    }
    const keys = Object.keys(value).filter(k => !k.startsWith('__'));
    return keys.length ? `${keys.length} field${keys.length === 1 ? '' : 's'}` : 'Declared';
  }
  return 'Declared';
}

/** Map a deep-link section anchor onto a focused SpecificationExplorer tab. */
export function specTabForSection(section?: string): SpecExplorerTab | null {
  switch (section?.trim().toLowerCase()) {
    case 'overview':
      return 'overview';
    case 'requirements':
      return 'requirements';
    case 'questions':
      return 'questions';
    case 'timeline':
    case 'phase':
    case 'task':
      return 'timeline';
    case 'flows':
      return 'flows';
    default:
      return null;
  }
}

/** Determine initial tab from explicit section anchor or deep-link selection state. */
export function resolveInitialSpecTab(
  selection: Selection,
  selected: Artifact,
  section?: string,
): SpecExplorerTab {
  const fromSection = specTabForSection(section);
  if (fromSection) return fromSection;
  if (selection.nodeId) return 'flows';
  if (selection.taskPath || selection.taskId || selection.planPath || selection.phasePath) return 'timeline';
  if (selected.family === 'root-plan' || selected.family === 'phase' || selected.family === 'task') return 'timeline';
  if (
    (selected.family === 'specification' && selected.schemaVersion >= 2) ||
    (selected.family === 'task-plan' && selected.schemaVersion >= 2)
  ) {
    return 'flows';
  }
  return 'overview';
}

/** Find matching SpecLifecycleSummary for an opened specification or owned artifact. */
export function matchSpecLifecycle(
  workspace: Workspace,
  target: Artifact,
): SpecLifecycleSummary | undefined {
  const list = workspace.specLifecycles;
  if (!list?.length) return undefined;
  return (
    list.find(entry => entry.specificationPath === target.path) ??
    list.find(entry => entry.specificationId === target.id) ??
    list.find(entry => entry.planPath === target.path || entry.planId === target.id)
  );
}

function normalizeQuestionIdKey(rawId: unknown): string | null {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  return trimmed.length > 0 ? trimmed.toUpperCase() : null;
}

function collectFlowNodeQuestions(flow: unknown): Record<string, unknown>[] {
  if (!isRecord(flow) || !Array.isArray(flow.nodes)) return [];
  const rows: Record<string, unknown>[] = [];
  for (const node of flow.nodes) {
    if (!isRecord(node) || !isRecord(node.context) || !Array.isArray(node.context.questions)) continue;
    for (const q of node.context.questions) {
      if (isRecord(q)) rows.push(q);
    }
  }
  return rows;
}

const DECISION_OQ_PATTERN = /\b((?:OUT-)?OQ-\d+)(?:\s*:\s*([A-Za-z0-9_-]+))?/gi;

export function extractQuestions(artifact: Artifact): Record<string, unknown>[] {
  const context = isRecord(artifact.data.context) ? artifact.data.context : null;
  const fromContext = Array.isArray(context?.questions) ? context.questions : [];
  const fromTop = Array.isArray(artifact.data.open_questions) ? artifact.data.open_questions : [];
  const fromBusinessNodes = collectFlowNodeQuestions(artifact.data.business_flow);
  const fromImplNodes = collectFlowNodeQuestions(artifact.data.implementation_flow);

  const result: Record<string, unknown>[] = [];
  const byId = new Map<string, Record<string, unknown>>();
  const seenTextKeys = new Set<string>();

  for (const raw of [...fromContext, ...fromTop, ...fromBusinessNodes, ...fromImplNodes]) {
    if (!isRecord(raw)) continue;
    const idKey = normalizeQuestionIdKey(raw.id);
    if (idKey) {
      if (byId.has(idKey)) continue;
      const copy = {...raw};
      byId.set(idKey, copy);
      result.push(copy);
    } else {
      const text =
        (typeof raw.uncertainty === 'string' ? raw.uncertainty.trim() : '') ||
        (typeof raw.question === 'string' ? raw.question.trim() : '');
      const textKey = text.toLowerCase();
      if (textKey && seenTextKeys.has(textKey)) continue;
      if (textKey) seenTextKeys.add(textKey);
      result.push({...raw});
    }
  }

  for (const decision of extractDecisions(artifact)) {
    const decId = typeof decision.id === 'string' && decision.id.trim() ? decision.id.trim() : null;
    const rawTitle = typeof decision.title === 'string' ? decision.title.trim() : '';
    const rationale = typeof decision.rationale === 'string' ? decision.rationale.trim() : '';
    const obligationIds = Array.isArray(decision.obligation_ids)
      ? decision.obligation_ids.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];

    const matches: Array<{oqId: string; option?: string}> = [];
    const matchedIds = new Set<string>();
    const addMatch = (rawOqId: string, option?: string) => {
      const normalized = rawOqId.trim().toUpperCase();
      if (!normalized || matchedIds.has(normalized)) return;
      matchedIds.add(normalized);
      matches.push({oqId: normalized, ...(option ? {option} : {})});
    };

    for (const field of [decision.question_id, decision.resolves_question_id]) {
      if (typeof field === 'string' && /^(?:OUT-)?OQ-\d+$/i.test(field.trim())) {
        addMatch(field);
      }
    }

    for (const match of rawTitle.matchAll(DECISION_OQ_PATTERN)) {
      addMatch(match[1], match[2]);
    }
    if (matches.length === 0 && rationale) {
      for (const match of rationale.matchAll(DECISION_OQ_PATTERN)) {
        addMatch(match[1], match[2]);
      }
    }

    if (matches.length === 0) continue;

    const cleanedTitle = rawTitle.replace(/\s*\([^)]*\b(?:OUT-)?OQ-\d+[^)]*\)\s*$/i, '').trim() || rawTitle;

    for (const {oqId, option} of matches) {
      const existing = byId.get(oqId);
      if (existing) {
        if (isQuestionResolved(existing) && decId && !existing.decision_id) {
          existing.decision_id = decId;
        }
        continue;
      }

      const resolutionParts: string[] = [];
      if (option) resolutionParts.push(`Option ${option}`);
      if (rationale) resolutionParts.push(rationale);
      const resolutionText =
        resolutionParts.length > 0
          ? resolutionParts.join(' — ')
          : decId
            ? `Resolved in ${decId}`
            : 'Resolved';

      const derived: Record<string, unknown> = {
        id: oqId,
        status: 'resolved',
        resolved: true,
        blocking: false,
        uncertainty: cleanedTitle || oqId,
        resolution: resolutionText,
        source: decId ? `Decision ${decId}` : 'Decision',
        ...(decId ? {decision_id: decId} : {}),
        ...(obligationIds.length > 0 ? {scope: obligationIds.join(', ')} : {}),
        __derived_from_decision: true,
      };
      byId.set(oqId, derived);
      result.push(derived);
    }
  }

  result.sort(compareQuestionIds);
  return result;
}

function collectFlowNodeDecisions(flow: unknown): Record<string, unknown>[] {
  if (!isRecord(flow) || !Array.isArray(flow.nodes)) return [];
  const rows: Record<string, unknown>[] = [];
  for (const node of flow.nodes) {
    if (!isRecord(node) || !isRecord(node.context) || !Array.isArray(node.context.decisions)) continue;
    for (const d of node.context.decisions) {
      if (isRecord(d)) rows.push(d);
    }
  }
  return rows;
}

function collectFlowNodeObligations(flow: unknown): Record<string, unknown>[] {
  if (!isRecord(flow) || !Array.isArray(flow.nodes)) return [];
  const rows: Record<string, unknown>[] = [];
  for (const node of flow.nodes) {
    if (!isRecord(node) || !Array.isArray(node.obligations)) continue;
    for (const o of node.obligations) {
      if (isRecord(o)) rows.push(o);
    }
  }
  return rows;
}

export function extractDecisions(artifact: Artifact): Record<string, unknown>[] {
  const context = isRecord(artifact.data.context) ? artifact.data.context : null;
  const fromContext = Array.isArray(context?.decisions) ? context.decisions : [];
  const fromTop = Array.isArray(artifact.data.decisions) ? artifact.data.decisions : [];
  const fromBusinessNodes = collectFlowNodeDecisions(artifact.data.business_flow);
  const fromImplNodes = collectFlowNodeDecisions(artifact.data.implementation_flow);

  const result: Record<string, unknown>[] = [];
  const seenIds = new Set<string>();
  const seenTextKeys = new Set<string>();

  for (const raw of [...fromContext, ...fromTop, ...fromBusinessNodes, ...fromImplNodes]) {
    if (!isRecord(raw)) continue;
    const idKey = normalizeQuestionIdKey(raw.id);
    if (idKey) {
      if (seenIds.has(idKey)) continue;
      seenIds.add(idKey);
      result.push({...raw});
    } else {
      const title = typeof raw.title === 'string' ? raw.title.trim().toLowerCase() : '';
      const rationale = typeof raw.rationale === 'string' ? raw.rationale.trim().toLowerCase() : '';
      const textKey = `${title}\u0000${rationale}`;
      if ((title || rationale) && seenTextKeys.has(textKey)) continue;
      if (title || rationale) seenTextKeys.add(textKey);
      result.push({...raw});
    }
  }

  return result;
}

export function extractObligations(artifact: Artifact, parentSpec?: Artifact): Record<string, unknown>[] {
  const primary = Array.isArray(artifact.data.obligations) ? artifact.data.obligations : [];
  const source = Array.isArray(artifact.data.source_obligations) ? artifact.data.source_obligations : [];
  const fromBusinessNodes = collectFlowNodeObligations(artifact.data.business_flow);
  const fromImplNodes = collectFlowNodeObligations(artifact.data.implementation_flow);

  const result: Record<string, unknown>[] = [];
  const seenIds = new Set<string>();
  const seenTextKeys = new Set<string>();

  const pushObligation = (raw: unknown) => {
    if (!isRecord(raw)) return;
    const rawId =
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : typeof raw.source_id === 'string' && raw.source_id.trim()
          ? raw.source_id.trim()
          : null;
    const idKey = rawId ? rawId.toUpperCase() : null;
    const normalized: Record<string, unknown> =
      rawId && (typeof raw.id !== 'string' || !raw.id.trim()) ? {...raw, id: rawId} : {...raw};
    if (idKey) {
      if (seenIds.has(idKey)) return;
      seenIds.add(idKey);
      result.push(normalized);
    } else {
      const text =
        (typeof raw.text === 'string' ? raw.text.trim() : '') ||
        (typeof raw.semantic === 'string' ? raw.semantic.trim() : '') ||
        (typeof raw.statement === 'string' ? raw.statement.trim() : '');
      const textKey = text.toLowerCase();
      if (textKey && seenTextKeys.has(textKey)) return;
      if (textKey) seenTextKeys.add(textKey);
      result.push(normalized);
    }
  };

  for (const raw of [...primary, ...source, ...fromBusinessNodes, ...fromImplNodes]) {
    pushObligation(raw);
  }

  if (result.length === 0 && parentSpec && Array.isArray(artifact.data.source_ids)) {
    const parentObls = extractObligations(parentSpec);
    const parentById = new Map<string, Record<string, unknown>>();
    for (const obl of parentObls) {
      const key = normalizeQuestionIdKey(obl.id ?? obl.source_id);
      if (key && !parentById.has(key)) parentById.set(key, obl);
    }
    if (Array.isArray(parentSpec.data.source_knowledge)) {
      parentSpec.data.source_knowledge.forEach((item, index) => {
        if (!isRecord(item)) return;
        const id =
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim()
            : `AUTH-${String(index + 1).padStart(3, '0')}`;
        const key = id.toUpperCase();
        const text =
          (typeof item.constraint === 'string' && item.constraint.trim()) ||
          (typeof item.text === 'string' && item.text.trim()) ||
          '';
        if (text && !parentById.has(key)) {
          parentById.set(key, {
            id,
            kind: 'authority',
            text,
            ...(typeof item.path === 'string' && item.path.trim() ? {path: item.path.trim()} : {}),
          });
        }
      });
    }
    for (const rawId of artifact.data.source_ids) {
      const key = normalizeQuestionIdKey(rawId);
      if (!key) continue;
      const match = parentById.get(key);
      if (match) pushObligation(match);
    }
  }

  return result;
}

function SourceNodeLinks({
  workspaceId,
  ids,
  source,
  onOpen,
}: {
  workspaceId: string;
  ids: unknown;
  source?: Artifact;
  onOpen: (id: string, view: 'business' | 'implementation') => void;
}) {
  const [slot] = useState(() => new FlowReadSlot());
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setBusy('');
    setError('');
    return () => slot.cancel();
  }, [workspaceId, source?.id, ids]);
  const open = async (id: string) => {
    if (!source) return;
    const request = slot.begin();
    setBusy(id);
    setError('');
    try {
      const result = await api.flow(
        {workspaceId, sourceKind: 'specification', sourceId: source.id, operation: 'node-view', nodeId: id},
        request.signal,
      );
      if (!request.current()) return;
      const p = result.data.projection;
      if (p?.diagnostic) {
        setError(flowDiagnosticMessage(p));
        return;
      }
      if (!p?.node_view || p.node_view.node_id !== id) throw Error();
      onOpen(id, p.node_view.view);
    } catch {
      if (request.current()) setError('Exact source node unavailable.');
    } finally {
      if (request.current()) setBusy('');
    }
  };
  if (!Array.isArray(ids) || !ids.length) return null;
  return (
    <div className="flow-cross-links" aria-label="Declared flow nodes" aria-busy={!!busy}>
      {ids
        .filter((id): id is string => typeof id === 'string')
        .map(id => (
          <button key={id} disabled={!source} onClick={() => void open(id)}>
            {id}
            {busy === id && <small>Loading…</small>}
            {!source && <small>Exact source unavailable</small>}
          </button>
        ))}
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
    </div>
  );
}

/** Declared facts as concise badges — zero JSON.stringify dumps. */
function ArtifactFacts({
  artifact: a,
  inButton = false,
  members = [],
  lifecycle,
}: {
  artifact: Artifact;
  inButton?: boolean;
  members?: string[];
  lifecycle?: SpecLifecycleSummary;
}) {
  return (
    <div className="artifact-facts">
      <Badge tone={statusTone(a.status)} dot>
        <span className="sr-only">Declared status: </span>
        {declared(a.status)}
      </Badge>
      {lifecycle && (
        <Badge tone={lifecycleStageTone(lifecycle.stage)} dot>
          {lifecycleStageLabel(lifecycle.stage)}
        </Badge>
      )}
      {lifecycle && lifecycle.blockingOpenQuestions > 0 && (
        <Badge tone="red">
          <ShieldAlert size={11} aria-hidden="true" /> {lifecycle.blockingOpenQuestions} blocking
        </Badge>
      )}
      <Chip>
        <span className="sr-only">Lifecycle location: </span>
        {a.lifecycle}
      </Chip>
      <Chip mono>
        <span className="sr-only">Type: </span>
        {a.artifactType}
      </Chip>
      <Chip mono>schema {a.schemaVersion}</Chip>
      {a.family === 'specification' && a.schemaVersion < 2 && <Chip>Legacy specification</Chip>}
      {['specification', 'outline-specification', 'root-plan', 'phase', 'task', 'task-plan'].includes(a.family) && (
        <ArtifactRepositories ids={a.data.repository_ids} members={members} />
      )}
      {factKeys
        .filter(key => a.data[key] !== undefined)
        .map(key => (
          <Clip
            key={key}
            className="fact-chip"
            text={`${key.replaceAll('_', ' ')}: ${formatFactSummary(a.data[key])}`}
            focusable={!inButton}
          />
        ))}
    </div>
  );
}

function OrchestrationSummary({roots}: {roots: Artifact[]}) {
  const lifecycles = countBy(roots, a => a.lifecycle);
  const statuses = countBy(roots, a => a.status);
  return (
    <div className="spec-summary">
      <div className="spec-summary-bar">
        <h3>Lifecycle location</h3>
        <StackedBar
          legend
          label="Specifications and plans by lifecycle location"
          segments={lifecycles.map(l => ({
            key: l.value ?? '\u0000',
            label: declared(l.value),
            value: l.count,
            tone: lifecycleTone(l.value),
          }))}
        />
      </div>
      <div>
        <h3>Declared status</h3>
        <ul className="status-counts" aria-label="Specifications and plans by declared status">
          {statuses.map(s => (
            <li key={s.value ?? '\u0000'}>
              <Badge tone={statusTone(s.value)} dot>
                {declared(s.value)}
              </Badge>
              <b className="mono">{s.count}</b>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function TaskPlanOutcome({artifact}: {artifact: Artifact}) {
  const outcome = isRecord(artifact.data.outcome) ? artifact.data.outcome : null;
  const semanticModelDisposition = artifact.data.semantic_model_disposition ?? outcome?.semantic_model_disposition;
  return (
    <HudPanel id="task-plan-outcome" title="Retained outcome" icon={FileText}>
      {outcome || semanticModelDisposition !== undefined ? (
        <div className="disclosure-body">
          {outcome?.summary !== undefined && <StructuredValue value={outcome.summary} fieldKey="summary" />}
          <dl className="planning-facts">
            {outcome && (
              <>
                <div>
                  <dt>Validation outcomes</dt>
                  <dd>
                    {Array.isArray(outcome.validation_outcomes) && outcome.validation_outcomes.length ? (
                      <StructuredValue value={outcome.validation_outcomes} fieldKey="validation_outcomes" />
                    ) : (
                      'None declared'
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Controller assessment</dt>
                  <dd>
                    <StructuredValue value={outcome.controller_assessment} fieldKey="controller_assessment" />
                  </dd>
                </div>
                <div>
                  <dt>Knowledge disposition</dt>
                  <dd>
                    <StructuredValue value={outcome.knowledge_disposition} fieldKey="knowledge_disposition" />
                  </dd>
                </div>
              </>
            )}
            {semanticModelDisposition !== undefined && (
              <div>
                <dt>Semantic model disposition</dt>
                <dd>
                  <StructuredValue value={semanticModelDisposition} fieldKey="semantic_model_disposition" />
                </dd>
              </div>
            )}
            {outcome && Array.isArray(outcome.advice) && outcome.advice.length > 0 && (
              <div>
                <dt>Advice</dt>
                <dd>
                  <StructuredValue value={outcome.advice} fieldKey="advice" />
                </dd>
              </div>
            )}
          </dl>
        </div>
      ) : (
        <p className="empty">No retained outcome declared.</p>
      )}
    </HudPanel>
  );
}

export interface SpecificationExplorerProps {
  workspace: Workspace;
  selection: Selection;
  navigate: (p: Partial<Selection>) => void;
  onRead: (t: ViewerTarget) => void;
  refresh?: string;
  section?: string;
  presentationRevision?: number;
  scopedPresentation?: boolean;
  onRequireFullSignIn?: () => void;
}

export interface SpecificationExplorerViewProps extends SpecificationExplorerProps {
  activeTab?: SpecExplorerTab;
  onTabChange?: (tab: SpecExplorerTab) => void;
  specIndex?: SpecAttributeIndex | null;
}

function flowNodeCount(spec: Artifact | undefined, key: 'business_flow' | 'implementation_flow'): number {
  if (!spec) return 0;
  const flow = isRecord(spec.data[key]) ? spec.data[key] : null;
  return flow && Array.isArray(flow.nodes) ? flow.nodes.length : 0;
}

function resolveExplorerContext(w: Workspace, selection: Selection) {
  const roots = orchestrationRoots(w);
  const specification = exactArtifact(
    w.specifications,
    selection.specificationPath,
    selection.specificationFamily,
    selection.specificationId,
  );
  const artifact = selection.artifactPath
    ? exactArtifact(w.artifacts, selection.artifactPath, selection.artifactFamily)
    : undefined;

  let context: ReturnType<typeof taskPlanContext> | undefined;
  if (artifact?.family === 'task-plan') {
    try {
      context = taskPlanContext(w, artifact);
    } catch {
      /* Keep an unresolved declaration unavailable. */
    }
  }

  const hasSpecification = !!(selection.specificationId || selection.specificationPath || selection.specificationFamily);
  const invalidContext =
    artifact?.family === 'task-plan' &&
    (!context || (hasSpecification && ![context.root, context.source].some(owner => owner && owner.path === specification?.path)));
  const unbound = artifact?.family === 'task-plan' && context?.root === null && !hasSpecification;
  const root = context?.root ?? specification ?? (!hasSpecification ? artifact : undefined);
  const selected = root && !invalidContext ? (selection.artifactPath ? artifact : root) : undefined;
  return {roots, specification, artifact, context, invalidContext, unbound, root, selected};
}

function resolveTimelineOwner(w: Workspace, root: Artifact, selected: Artifact): Artifact {
  let owner = selected.family === 'specification' ? selected : root;
  if (['root-plan', 'phase', 'task'].includes(selected.family)) {
    let path: string | undefined = selected.path;
    const seen = new Set<string>();
    while (path && !seen.has(path)) {
      seen.add(path);
      const spec = w.specifications.find(a => a.path === path);
      if (spec) {
        owner = spec;
        break;
      }
      path = w.relationships.find(
        r => r.source === path && ['source_spec_id', 'plan_id', 'phase_id', 'task_id'].includes(r.field),
      )?.target;
    }
  }
  return owner;
}

function resolveFlowSource(
  timelineOwner: Artifact,
  selected: Artifact,
  context?: ReturnType<typeof taskPlanContext>,
): Artifact | undefined {
  if (selected.family === 'specification' && selected.schemaVersion >= 2) return selected;
  if (selected.family === 'task-plan' && context?.source?.schemaVersion && context.source.schemaVersion >= 2) {
    return context.source;
  }
  if (timelineOwner.family === 'specification' && timelineOwner.schemaVersion >= 2) return timelineOwner;
  return undefined;
}

/** Pure, hook-free presentation view for SpecificationExplorer (directly testable via plain calls and SSR). */
export function SpecificationExplorerView({
  workspace: w,
  selection,
  navigate,
  onRead,
  refresh = '',
  section,
  scopedPresentation = false,
  onRequireFullSignIn,
  activeTab: controlledTab,
  onTabChange,
  specIndex: providedSpecIndex,
}: SpecificationExplorerViewProps) {
  const {roots, specification, context, invalidContext, unbound, root, selected} = resolveExplorerContext(w, selection);
  const activeTab: SpecExplorerTab =
    controlledTab ?? (selected ? resolveInitialSpecTab(selection, selected, section) : 'overview');
  const setActiveTab = (next: SpecExplorerTab | ((current: SpecExplorerTab) => SpecExplorerTab)) => {
    if (!onTabChange) return;
    onTabChange(typeof next === 'function' ? next(activeTab) : next);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % SPEC_EXPLORER_TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + SPEC_EXPLORER_TABS.length) % SPEC_EXPLORER_TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = SPEC_EXPLORER_TABS.length - 1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const nextTab = SPEC_EXPLORER_TABS[nextIndex];
    if (!nextTab) return;
    setActiveTab(nextTab.id);
    const nextEl = event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`#spec-tab-${nextTab.id}`);
    nextEl?.focus();
    nextEl?.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
  };

  const explore = (a: Artifact, trail: string[] = selection.breadcrumbs) => {
    if (a.family === 'task-plan') {
      const ctx = taskPlanContext(w, a);
      navigate({
        ...clearExploration,
        specificationId: ctx.root?.id ?? '',
        specificationPath: ctx.root?.path ?? '',
        specificationFamily: ctx.root?.family ?? '',
        artifactPath: a.path,
        artifactFamily: a.family,
        breadcrumbs: ctx.breadcrumbs,
      });
      return;
    }
    let owner: Artifact | undefined = a;
    const seen = new Set<string>();
    while (owner && !w.specifications.includes(owner) && !seen.has(owner.path)) {
      seen.add(owner.path);
      const edges = w.relationships.filter(
        r => r.source === owner!.path && ['source_spec_id', 'plan_id', 'phase_id', 'task_id'].includes(r.field),
      );
      const targets = [...new Set(edges.map(r => r.target))];
      owner = targets.length === 1 ? w.artifacts.find(item => item.path === targets[0]) : undefined;
    }
    const specOwner = owner && w.specifications.includes(owner) ? owner : undefined;
    const plan = w.timelines.find(p => p.phases.some(ph => ph.tasks.some(t => t.path === a.path)));
    const phase = plan?.phases.find(ph => ph.tasks.some(t => t.path === a.path));
    const task = phase?.tasks.find(t => t.path === a.path);
    navigate({
      ...clearExploration,
      specificationId: specOwner?.id ?? '',
      specificationPath: specOwner?.path ?? '',
      specificationFamily: specOwner?.family ?? '',
      artifactPath: a.path,
      artifactFamily: a.family,
      breadcrumbs: [...trail.filter(p => p !== a.path), a.path],
      itemRef: '',
      stageId: '',
      ...(task ? {taskId: task.id, taskPath: task.path, planPath: plan!.path, phasePath: phase!.path} : {}),
    });
  };

  const openRoot = (a: Artifact) =>
    navigate({
      ...clearExploration,
      ...(a.family === 'task-plan'
        ? {artifactPath: a.path, artifactFamily: a.family}
        : {specificationId: a.id, specificationPath: a.path, specificationFamily: a.family}),
      breadcrumbs: [a.path],
    });

  if (!root || invalidContext) {
    return (
      <div className="workspace-view">
        <div className="page-heading view-heading">
          <h1>Specifications and plans</h1>
        </div>
        {(selection.specificationId || selection.specificationPath) && !specification && (
          <p className="warning">Exact selected specification unavailable in this workspace.</p>
        )}
        {selection.artifactFamily === 'task-plan' && (
          <p className="warning">Exact selected task plan or its declared source unavailable in this workspace.</p>
        )}
        <HudPanel id="specifications" title="Orchestration roots" icon={FileText} aside={<Badge tone="blue">{roots.length} roots</Badge>}>
          {roots.length > 0 && <OrchestrationSummary roots={roots} />}
          <div className="bounded-list specifications-list">
            {roots.length ? (
              [...roots].sort(compareArtifacts).map(a => (
                <div className="specification-row" key={a.family + a.path}>
                  <div className="grow spec-row-main">
                    <span className="spec-row-title">
                      <button className="specification-open" onClick={() => openRoot(a)}>
                        <Clip text={a.title} className="catalog-title" focusable={false} />
                        <ChevronRight size={18} aria-hidden="true" />
                      </button>
                      <Copyable value={a.id} className="record-id" />
                    </span>
                    <span className="file-path">
                      {a.family} · <Copyable value={a.path} />
                    </span>
                    <ArtifactFacts
                      artifact={a}
                      members={declaredRepositoryIds(w.metadata)}
                      lifecycle={matchSpecLifecycle(w, a)}
                    />
                    {purposeText(a) && <Clip text={purposeText(a)!} className="spec-purpose" />}
                  </div>
                </div>
              ))
            ) : (
              <p className="empty">No admitted orchestration roots available.</p>
            )}
          </div>
        </HudPanel>
        <Diagnostics workspace={w} />
      </div>
    );
  }

  if (!selected) {
    return (
      <div className="workspace-view">
        <button
          className="back-link"
          onClick={() => navigate({artifactPath: '', artifactFamily: '', breadcrumbs: [root.path]})}
        >
          <ArrowLeft size={16} aria-hidden="true" /> {root.title}
        </button>
        <p className="warning">Exact related artifact unavailable.</p>
      </div>
    );
  }

  const relations = w.relationships.filter(r => r.source === selected.path || r.target === selected.path);
  const timelineOwner = resolveTimelineOwner(w, root, selected);

  const planPaths = new Set(
    w.relationships.filter(r => r.target === timelineOwner.path && r.field === 'source_spec_id').map(r => r.source),
  );
  const plans = w.timelines.filter(
    p =>
      planPaths.has(p.path) ||
      (p.specificationId === timelineOwner.id && w.specifications.filter(a => a.id === timelineOwner.id).length === 1),
  );
  const filteredPlans =
    selected.family === 'root-plan'
      ? plans.filter(p => p.path === selected.path)
      : selected.family === 'phase'
        ? plans.filter(p => p.phases.some(ph => ph.path === selected.path))
        : selected.family === 'task'
          ? plans.filter(p => p.phases.some(ph => ph.tasks.some(t => t.path === selected.path)))
          : plans;

  const owners = new Set(
    selected.path === root.path
      ? [root.path, ...plans.flatMap(p => [p.path, ...p.phases.flatMap(ph => [ph.path, ...ph.tasks.map(t => t.path)])])]
      : [selected.path],
  );
  const stages = Array.isArray(selected.data.stages) ? (selected.data.stages as Record<string, unknown>[]) : [];
  const selectedTask =
    selected.family === 'task' ? selected : w.artifacts.find(a => a.family === 'task' && a.path === selection.taskPath);
  const crumbs = [...new Set(context?.breadcrumbs ?? [root.path, ...selection.breadcrumbs])];
  const lifecycleSummary = matchSpecLifecycle(w, timelineOwner) ?? matchSpecLifecycle(w, selected);

  const parentSpec =
    selected.family === 'specification'
      ? undefined
      : (context?.source ??
          (timelineOwner.family === 'specification' && timelineOwner.path !== selected.path
            ? timelineOwner
            : undefined));
  const obligations = extractObligations(selected, parentSpec);
  const questions = extractQuestions(selected);
  const decisions = extractDecisions(selected);
  const blockingQuestionCount =
    lifecycleSummary?.blockingOpenQuestions ??
    questions.filter(q => q.blocking === true && !isQuestionResolved(q)).length;
  const resolvedQuestionCount = questions.filter(q => isQuestionResolved(q)).length;
  const openQuestionCount = Math.max(0, questions.length - blockingQuestionCount - resolvedQuestionCount);
  const flowSource = resolveFlowSource(timelineOwner, selected, context);
  const specIndex = providedSpecIndex ?? (flowSource ? buildSpecAttributeIndex(flowSource.data) : null);
  const businessNodeCount = flowNodeCount(flowSource, 'business_flow');
  const implementationNodeCount = flowNodeCount(flowSource, 'implementation_flow');
  const stepNodeCount =
    selected.family === 'task-plan' && selected.schemaVersion >= 2 && Array.isArray(selected.data.steps)
      ? selected.data.steps.length
      : 0;
  const outlineFlowCount =
    selected.family === 'outline-specification' ? outlineFlowNodeCount(selected) : 0;

  const handleOpenPlan = (summary: SpecLifecycleSummary) => {
    setActiveTab('timeline');
    const matchedPlan = plans.find(p => p.id === summary.planId || (summary.planPath && p.path === summary.planPath));
    if (matchedPlan) {
      navigate({planPath: matchedPlan.path, phasePath: '', taskPath: '', taskId: ''});
    }
  };

  const handleOpenTask = (taskId: string) => {
    setActiveTab('timeline');
    for (const plan of plans) {
      for (const phase of plan.phases) {
        const task = phase.tasks.find(t => t.id === taskId);
        if (task) {
          navigate({planPath: plan.path, phasePath: phase.path, taskPath: task.path, taskId: task.id});
          return;
        }
      }
    }
    navigate({taskId});
  };

  const tabCounts: Partial<Record<SpecExplorerTab, number>> = {
    flows:
      selected.family === 'task-plan' && selected.schemaVersion >= 2
        ? stepNodeCount
        : selected.family === 'outline-specification'
          ? outlineFlowCount
          : businessNodeCount + implementationNodeCount,
    requirements: obligations.length,
    questions: questions.length,
    timeline: filteredPlans.reduce((sum, p) => sum + p.phases.reduce((ps, ph) => ps + ph.tasks.length, 0), 0),
  };

  const contextObj = isRecord(selected.data.context) ? selected.data.context : null;
  const openFlowNode = (nodeId: string, view: 'business' | 'implementation') => {
    setActiveTab('flows');
    navigate({
      ...(flowSource && flowSource.path !== timelineOwner.path
        ? {
            specificationId: flowSource.id,
            specificationPath: flowSource.path,
            specificationFamily: flowSource.family,
          }
        : {}),
      nodeId,
      flowView: view,
      flowParentId: '',
    });
  };

  return (
    <div className="workspace-view spec-focused-view">
      <button className="back-link" onClick={() => navigate({...clearExploration})}>
        <ArrowLeft size={16} aria-hidden="true" /> Specifications
      </button>

      <nav className="context-breadcrumbs" aria-label={unbound ? 'Task plan context' : 'Specification context'}>
        {crumbs.map((path, i) => {
          const a = w.artifacts.find(item => item.path === path);
          return (
            <span className="crumb" key={path}>
              {i > 0 && <ChevronRight size={14} aria-hidden="true" />}
              <button
                aria-current={path === selected.path ? 'page' : undefined}
                onClick={() =>
                  path === root.path
                    ? context
                      ? unbound
                        ? explore(root)
                        : openRoot(root)
                      : navigate({artifactPath: '', artifactFamily: '', breadcrumbs: [root.path]})
                    : a && explore(a, selection.breadcrumbs.slice(0, i))
                }
              >
                <Clip text={a?.title ?? path} focusable={false} />
                <small>{a?.family ?? 'Unavailable'}</small>
              </button>
            </span>
          );
        })}
      </nav>

      <div className="page-heading spec-heading">
        <h1>{selected.title}</h1>
        <p className="mono">
          <Copyable value={selected.id} />
        </p>
        <p className="file-path">
          {selected.family} · <Copyable value={selected.path} />
        </p>
        {context?.sourceUnavailable && <p className="warning">Declared source specification unavailable.</p>}
        <ArtifactFacts artifact={selected} members={declaredRepositoryIds(w.metadata)} />
        {selected.contentRef && (
          <button
            type="button"
            onClick={() =>
              onRead({
                ref: selected.contentRef!,
                label: selected.title,
                type: selected.artifactType,
                scope: 'workspace',
                workspaceId: w.id,
              })
            }
          >
            Read {selected.family}
          </button>
        )}
      </div>

      {lifecycleSummary && (
        <SpecLifecycleBanner
          summary={lifecycleSummary}
          onOpenPlan={handleOpenPlan}
          onOpenTask={handleOpenTask}
        />
      )}

      <div className="spec-tabs" role="tablist" aria-label="Specification reader sections">
        {SPEC_EXPLORER_TABS.map((tab, index) => {
          const isSelected = activeTab === tab.id;
          const count = tabCounts[tab.id];
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`spec-tab-${tab.id}`}
              aria-selected={isSelected}
              tabIndex={isSelected ? 0 : -1}
              className={isSelected ? 'spec-tab is-active' : 'spec-tab'}
              onClick={event => {
                setActiveTab(tab.id);
                event.currentTarget.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
              }}
              onKeyDown={event => handleTabKeyDown(event, index)}
            >
              <span>{tab.label}</span>
              {typeof count === 'number' && count > 0 && <span className="spec-tab-count mono">{count}</span>}
              {tab.id === 'questions' && blockingQuestionCount > 0 && (
                <Badge tone="red">{blockingQuestionCount} blocking</Badge>
              )}
            </button>
          );
        })}
      </div>

      {activeTab === 'overview' && (
        <div
          id="spec-panel-overview"
          role="tabpanel"
          aria-labelledby="spec-tab-overview"
          className="spec-tab-panel"
        >
          {selected.family === 'task-plan' && <TaskPlanOutcome artifact={selected} />}

          {selected.family === 'task-plan' && selected.schemaVersion >= 2 && (
            <section className="hud-panel light-plan-steps">
              <header className="panel-head">
                <h2>Plan steps</h2>
              </header>
              <div className="disclosure-body">
                {typeof selected.data.goal === 'string' && selected.data.goal.trim() && (
                  <p>{selected.data.goal}</p>
                )}
                <ol>
                  {(Array.isArray(selected.data.steps) ? selected.data.steps : []).map((step: unknown, index: number) => {
                    if (isRecord(step)) {
                      const stepId = typeof step.id === 'string' ? step.id : `step-${index + 1}`;
                      return (
                        <li key={stepId}>
                          <Copyable value={stepId} className="mono" />
                          {step.summary !== undefined && <StructuredValue value={step.summary} fieldKey="summary" />}
                          <SourceNodeLinks
                            workspaceId={w.id}
                            ids={step.source_node_ids}
                            source={context?.source ?? undefined}
                            onOpen={(id, view) => {
                              setActiveTab('flows');
                              navigate({nodeId: id, flowView: view, flowParentId: ''});
                            }}
                          />
                        </li>
                      );
                    }
                    return (
                      <li key={index}>
                        <StructuredValue value={step} />
                      </li>
                    );
                  })}
                </ol>
              </div>
            </section>
          )}

          {selected.artifactType === 'outline-specification' && (
            <HudPanel id="stages" title="Declared stages" icon={Layers} aside={<Badge tone="cyan">{stages.length} stages</Badge>}>
              {stages.length ? (
                <ol className="stage-track">
                  {stages.map((stage, i) => {
                    const id = String(stage.id ?? stage.stage_id ?? i);
                    const active = selection.stageId === id;
                    const producesContracts = Array.isArray(stage.produces_contract_ids)
                      ? stage.produces_contract_ids.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
                      : [];
                    const consumesContracts = Array.isArray(stage.consumes_contract_ids)
                      ? stage.consumes_contract_ids.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
                      : [];
                    return (
                      <li className={'stage' + (active ? ' is-active' : '')} key={id}>
                        <span className="stage-marker mono" aria-hidden="true">
                          {i + 1}
                        </span>
                        <div className="stage-body">
                          <div className="stage-head">
                            <strong>{formatFactSummary(stage.title ?? stage.id ?? stage.stage_id)}</strong>
                            <span className="stage-badges">
                              <Badge tone={stage.execution_path === undefined ? 'muted' : 'cyan'}>
                                Execution path:{' '}
                                {stage.execution_path === undefined
                                  ? 'Not declared'
                                  : formatFactSummary(stage.execution_path)}
                              </Badge>
                              <Badge tone={statusTone(typeof stage.disposition === 'string' ? stage.disposition : null)} dot>
                                Disposition: {formatFactSummary(stage.disposition)}
                              </Badge>
                            </span>
                          </div>
                          {stage.intended_outcome !== undefined && (
                            <p className="stage-outcome">{formatFactSummary(stage.intended_outcome)}</p>
                          )}
                          {(producesContracts.length > 0 || consumesContracts.length > 0) && (
                            <div className="stage-badges">
                              {producesContracts.map(cid => (
                                <Chip key={`prod-${cid}`} mono>
                                  produces {cid}
                                </Chip>
                              ))}
                              {consumesContracts.map(cid => (
                                <Chip key={`cons-${cid}`} mono>
                                  consumes {cid}
                                </Chip>
                              ))}
                            </div>
                          )}
                          <div className="stage-actions">
                            <button
                              type="button"
                              aria-pressed={active}
                              onClick={() =>
                                navigate({taskId: '', taskPath: '', planPath: '', phasePath: '', stageId: active ? '' : id})
                              }
                            >
                              {active ? 'Clear stage selection' : 'Select stage'}
                            </button>
                            {relations
                              .filter(r => r.source === selected.path && r.stageId === id)
                              .map(r => {
                                const targetArtifact = w.artifacts.find(item => item.path === r.target);
                                return (
                                  <p className="stage-link" key={r.field + r.target}>
                                    <span className="mono">{r.field}</span> → <Copyable value={r.target} className="mono" />{' '}
                                    {targetArtifact ? (
                                      <button type="button" onClick={() => explore(targetArtifact)}>
                                        {targetArtifact.title}
                                      </button>
                                    ) : (
                                      <span className="warning">Target unavailable.</span>
                                    )}
                                  </p>
                                );
                              })}
                          </div>
                          {stage.closure !== undefined && (
                            <details className="stage-closure">
                              <summary>Inline stage closure</summary>
                              <StructuredValue value={stage.closure} fieldKey="closure" />
                            </details>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="empty">No stages declared.</p>
              )}
            </HudPanel>
          )}

          <StructuredYamlView
            data={selected.data}
            family={selected.family}
            title={selected.title}
            excludeSectionIds={selected.family === 'specification' ? ['obligations', 'context', 'flows'] : undefined}
          />

          {selected.family === 'specification' && (
            <section
              className="structured-yaml-section is-graphic-section spec-overview-shortcuts"
              aria-label="Specification sections"
            >
              <h4 className="structured-section-heading">
                <span className="structured-section-title-group">
                  <Layers size={15} aria-hidden="true" />
                  <span>Specification sections</span>
                </span>
              </h4>
              <div className="spec-overview-jump-grid">
                <button type="button" className="spec-jump-card is-cyan" onClick={() => setActiveTab('flows')}>
                  <span className="sv-stage-icon is-cyan" aria-hidden="true">
                    <Network size={15} />
                  </span>
                  <div className="spec-jump-body">
                    <div className="spec-jump-head">
                      <strong>Flowchart</strong>
                      <Badge tone="cyan">{tabCounts.flows ?? 0} nodes</Badge>
                    </div>
                    <p>Inspect business and implementation flows.</p>
                  </div>
                  <ChevronRight size={16} className="spec-jump-arrow" aria-hidden="true" />
                </button>

                <button type="button" className="spec-jump-card is-blue" onClick={() => setActiveTab('requirements')}>
                  <span className="sv-stage-icon is-blue" aria-hidden="true">
                    <ListChecks size={15} />
                  </span>
                  <div className="spec-jump-body">
                    <div className="spec-jump-head">
                      <strong>Requirements</strong>
                      <Badge tone="blue">
                        {obligations.length} obligations · {decisions.length} decisions
                      </Badge>
                    </div>
                    <p>Review obligations, criteria, and decisions.</p>
                  </div>
                  <ChevronRight size={16} className="spec-jump-arrow" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  className={`spec-jump-card ${blockingQuestionCount > 0 ? 'is-red' : 'is-green'}`}
                  onClick={() => setActiveTab('questions')}
                >
                  <span
                    className={`sv-stage-icon ${blockingQuestionCount > 0 ? 'is-red' : 'is-green'}`}
                    aria-hidden="true"
                  >
                    {blockingQuestionCount > 0 ? <ShieldAlert size={15} /> : <HelpCircle size={15} />}
                  </span>
                  <div className="spec-jump-body">
                    <div className="spec-jump-head">
                      <strong>Open Questions</strong>
                      {blockingQuestionCount > 0 ? (
                        <Badge tone="red" dot>
                          {blockingQuestionCount} blocking / {questions.length} total
                        </Badge>
                      ) : openQuestionCount > 0 && resolvedQuestionCount > 0 ? (
                        <Badge tone="amber">
                          {openQuestionCount} open · {resolvedQuestionCount} resolved
                        </Badge>
                      ) : openQuestionCount > 0 ? (
                        <Badge tone="amber">{openQuestionCount} open</Badge>
                      ) : resolvedQuestionCount > 0 ? (
                        <Badge tone="green">{resolvedQuestionCount} resolved</Badge>
                      ) : (
                        <Badge tone="green">0 recorded</Badge>
                      )}
                    </div>
                    <p>
                      {blockingQuestionCount === 0 && openQuestionCount === 0 && resolvedQuestionCount > 0
                        ? 'Review resolved questions and recorded decisions.'
                        : 'Resolve blocking questions and options.'}
                    </p>
                  </div>
                  <ChevronRight size={16} className="spec-jump-arrow" aria-hidden="true" />
                </button>

                <button type="button" className="spec-jump-card is-muted" onClick={() => setActiveTab('timeline')}>
                  <span className="sv-stage-icon is-muted" aria-hidden="true">
                    <Layers size={15} />
                  </span>
                  <div className="spec-jump-body">
                    <div className="spec-jump-head">
                      <strong>Plans &amp; Timeline</strong>
                      <Badge tone="muted">
                        {filteredPlans.length} plan{filteredPlans.length === 1 ? '' : 's'} · {tabCounts.timeline ?? 0} tasks
                      </Badge>
                    </div>
                    <p>Track phases, tasks, and bindings.</p>
                  </div>
                  <ChevronRight size={16} className="spec-jump-arrow" aria-hidden="true" />
                </button>
              </div>
            </section>
          )}

          <HudPanel id="relations" title="Declared relations" icon={Network} aside={<Badge tone="muted">{relations.length} relations</Badge>}>
            <ul className="bounded-list relation-list">
              {relations.length ? (
                keyed(relations, r => r.source + '\u0000' + r.field + '\u0000' + r.target + '\u0000' + (r.stageId ?? '')).map(
                  ({key, item: r}) => {
                    const outgoing = r.source === selected.path;
                    const targetPath = outgoing ? r.target : r.source;
                    const related = w.artifacts.find(item => item.path === targetPath);
                    return (
                      <li className="relation-row" key={key}>
                        <Badge tone={outgoing ? 'cyan' : 'purple'}>
                          {outgoing ? <ArrowUpRight size={13} aria-hidden="true" /> : <ArrowDownLeft size={13} aria-hidden="true" />}
                          {outgoing ? 'Outgoing' : 'Incoming'}
                        </Badge>
                        <div className="relation-main">
                          <strong className="mono">
                            {r.field}
                            {r.stageId && (
                              <>
                                {' '}
                                · Stage <Copyable value={r.stageId} />
                              </>
                            )}
                          </strong>
                          <span className="file-path">
                            <Copyable value={r.source} /> → <Copyable value={r.target} />
                          </span>
                          {related ? (
                            <>
                              <span className="relation-owner">
                                <Clip text={related.title} /> · <Copyable value={related.id} />
                              </span>
                              <ArtifactFacts artifact={related} members={declaredRepositoryIds(w.metadata)} />
                            </>
                          ) : (
                            <p className="warning">Related owner unavailable.</p>
                          )}
                        </div>
                        {related && (
                          <button type="button" onClick={() => explore(related)}>
                            Explore {related.family}
                          </button>
                        )}
                      </li>
                    );
                  },
                )
              ) : (
                <li className="empty">No exact declared relations.</li>
              )}
            </ul>
          </HudPanel>

          {selected.references.length > 0 && (
            <HudPanel
              id="references"
              title="Declared references"
              icon={Link2}
              aside={<Badge tone="muted">{selected.references.length} references</Badge>}
            >
              <ul className="bounded-list relation-list">
                {keyed(selected.references, r => r.kind + '\u0000' + r.label + '\u0000' + (r.contentRef ?? '')).map(
                  ({key, item: r}) => (
                    <li className="relation-row" key={key}>
                      <Chip mono>{r.kind}</Chip>
                      <div className="relation-main">
                        {['project-file', 'note'].includes(r.kind) ||
                        w.artifacts.some(a => a.id === r.label || a.path === r.label) ||
                        /^[^\s]+\/[^\s]+$/.test(r.label) ? (
                          <Copyable value={r.label} className="catalog-title" />
                        ) : (
                          <Clip text={r.label} className="catalog-title" />
                        )}
                        <span className="muted">{r.sourceScope ?? 'scope unavailable'}</span>
                        {r.reason && <p className="warning">{r.reason}</p>}
                      </div>
                      {r.artifactTarget && (
                        <button
                          type="button"
                          onClick={() => {
                            const target = w.artifacts.find(
                              a => a.path === r.artifactTarget!.path && a.family === r.artifactTarget!.family,
                            );
                            if (target) explore(target);
                          }}
                        >
                          Explore {r.artifactTarget.family}
                        </button>
                      )}
                      {r.repositoryTarget && (
                        <button
                          type="button"
                          onClick={() => navigate({...clearExploration, operation: 'repository', ...r.repositoryTarget})}
                        >
                          Read revision
                        </button>
                      )}
                      {r.contentRef && (
                        <button
                          type="button"
                          onClick={() =>
                            onRead({
                              ref: r.contentRef!,
                              label: r.label,
                              type: r.kind,
                              scope: r.sourceScope ?? 'workspace',
                              workspaceId: w.id,
                            })
                          }
                        >
                          Read
                        </button>
                      )}
                    </li>
                  ),
                )}
              </ul>
            </HudPanel>
          )}

          {w.unresolved.filter(u => owners.has(u.source)).length > 0 && (
            <HudPanel id="unresolved" title="Unresolved declared links" icon={AlertTriangle}>
              <ul className="bounded-list unresolved-list">
                {keyed(
                  w.unresolved.filter(u => u.source === selected.path),
                  u => u.source + '\u0000' + u.field + '\u0000' + u.targetId,
                ).map(({key, item: u}) => (
                  <li key={key} className="warning">
                    <AlertTriangle size={14} aria-hidden="true" />
                    <span>
                      <span className="mono">
                        <Copyable value={u.source} /> · {u.field} → <Copyable value={u.targetId} />
                      </span>
                      : {u.reason}
                    </span>
                  </li>
                ))}
              </ul>
            </HudPanel>
          )}
        </div>
      )}

      {activeTab === 'requirements' && (
        <div
          id="spec-panel-requirements"
          role="tabpanel"
          aria-labelledby="spec-tab-requirements"
          className="spec-tab-panel"
        >
          <RequirementsTabView
            obligations={obligations}
            requirementBreakdown={selected.data.requirement_breakdown}
            completionCriteria={selected.data.completion_criteria}
            decisions={decisions}
            specIndex={specIndex}
            onOpenFlowNode={openFlowNode}
          />
        </div>
      )}

      {activeTab === 'questions' && (
        <div
          id="spec-panel-questions"
          role="tabpanel"
          aria-labelledby="spec-tab-questions"
          className="spec-tab-panel"
        >
          <OpenQuestionsTabView
            questions={questions}
            blockingQuestionCount={blockingQuestionCount}
            contextObj={contextObj}
            specIndex={specIndex}
            onOpenFlowNode={openFlowNode}
          />
        </div>
      )}

      {activeTab === 'timeline' && (
        <div
          id="spec-panel-timeline"
          role="tabpanel"
          aria-labelledby="spec-tab-timeline"
          className="spec-tab-panel"
        >
          {selectedTask && Array.isArray(selectedTask.data.source_node_ids) && selectedTask.data.source_node_ids.length > 0 && (
            <HudPanel id="task-flow-sources" title="Task flow nodes" icon={Network}>
              <div className="disclosure-body">
                <SourceNodeLinks
                  workspaceId={w.id}
                  ids={selectedTask.data.source_node_ids}
                  source={timelineOwner.family === 'specification' ? timelineOwner : undefined}
                  onOpen={(id, view) => {
                    setActiveTab('flows');
                    navigate({
                      ...clearExploration,
                      specificationId: timelineOwner.id,
                      specificationPath: timelineOwner.path,
                      specificationFamily: timelineOwner.family,
                      breadcrumbs: [timelineOwner.path],
                      nodeId: id,
                      flowView: view,
                    });
                  }}
                />
              </div>
            </HudPanel>
          )}

          {filteredPlans.length > 0 ? (
            <TaskTimeline
              repositoryMembers={declaredRepositoryIds(w.metadata)}
              plans={filteredPlans}
              selection={selection}
              navigate={navigate}
              scopedPresentation={scopedPresentation}
              onRequireFullSignIn={onRequireFullSignIn}
            />
          ) : (
            <HudPanel
              id="plans-empty"
              title="Plans & Timeline"
              icon={Layers}
              aside={
                lifecycleSummary ? (
                  <Badge tone={lifecycleStageTone(lifecycleSummary.stage)} dot>
                    {lifecycleStageLabel(lifecycleSummary.stage)}
                  </Badge>
                ) : (
                  <Badge tone="muted">No plans</Badge>
                )
              }
            >
              <div className="plans-empty-card">
                <div className="plans-empty-icon" aria-hidden="true">
                  <Layers size={22} />
                </div>
                <div className="plans-empty-copy">
                  <strong>No implementation plan yet</strong>
                  <p>
                    {lifecycleSummary
                      ? `Lifecycle stage is ${lifecycleStageLabel(lifecycleSummary.stage)}. Link an implementation plan to view phases, tasks, and bindings.`
                      : 'Link an implementation plan to view phases, tasks, and execution bindings.'}
                  </p>
                </div>
              </div>
            </HudPanel>
          )}
        </div>
      )}

      {activeTab === 'flows' && (
        <div
          id="spec-panel-flows"
          role="tabpanel"
          aria-labelledby="spec-tab-flows"
          className="spec-tab-panel"
        >
          {(typeof selected.data.purpose === 'string' ||
            typeof selected.data.goal === 'string' ||
            selected.data.initial_user_purpose !== undefined ||
            selected.data.truth_basis !== undefined) && (
            <div className="spec-flow-purpose-bar">
              {(typeof selected.data.purpose === 'string' || typeof selected.data.goal === 'string') && (
                <p className="spec-flow-purpose-text">
                  <strong>{selected.family === 'task-plan' ? 'Goal:' : 'Purpose:'}</strong>{' '}
                  {String(selected.data.purpose ?? selected.data.goal)}
                </p>
              )}
              {(selected.data.initial_user_purpose !== undefined || selected.data.truth_basis !== undefined) && (
                <details className="spec-flow-purpose-details">
                  <summary>Original user purpose &amp; Truth Basis</summary>
                  <div className="disclosure-body">
                    {selected.data.initial_user_purpose !== undefined && (
                      <div className="spec-flow-purpose-block">
                        <h4>Initial user purpose</h4>
                        <StructuredValue value={selected.data.initial_user_purpose} fieldKey="initial_user_purpose" />
                      </div>
                    )}
                    {selected.data.truth_basis !== undefined && (
                      <div className="spec-flow-purpose-block">
                        <h4>Truth basis</h4>
                        <StructuredValue value={selected.data.truth_basis} fieldKey="truth_basis" />
                      </div>
                    )}
                  </div>
                </details>
              )}
            </div>
          )}

          {selected.family === 'task-plan' && selected.schemaVersion >= 2 ? (
            <TaskPlanFlow
              workspaceId={w.id}
              taskPlan={selected}
              sourceSpec={context?.source ?? undefined}
              selection={selection}
              navigate={navigate}
              onRead={onRead}
              refresh={refresh}
            />
          ) : selected.family === 'outline-specification' && outlineFlowCount > 0 ? (
            <OutlineFlow
              workspaceId={w.id}
              outline={selected}
              selection={selection}
              navigate={navigate}
              onOpenSpecification={specId => {
                const target = w.specifications.find(a => a.family === 'specification' && a.id === specId);
                if (target) openRoot(target);
              }}
              onOpenTaskPlan={taskPlanId => {
                const target = w.artifacts.find(a => a.family === 'task-plan' && a.id === taskPlanId);
                if (target) explore(target);
              }}
            />
          ) : flowSource ? (
            <>
              <SemanticFlowController
                workspaceId={w.id}
                specification={flowSource}
                selection={selection}
                navigate={navigate}
                onRead={onRead}
                refresh={refresh}
                showTitle={false}
                specAttributes={specIndex}
                seedProjection={buildSpecFlowProjection(w.id, flowSource, selection.flowView, selection.flowParentId)}
                viewCounts={{business: businessNodeCount, implementation: implementationNodeCount}}
              />
              {specIndex &&
                specIndex.unattached.obligations.length +
                  specIndex.unattached.authority.length +
                  specIndex.unattached.decisions.length +
                  specIndex.unattached.questions.length >
                  0 && (
                  <details className="hud-panel spec-unattached-attrs">
                    <summary>
                      Spec-wide unattached attributes (
                      {specIndex.unattached.obligations.length +
                        specIndex.unattached.authority.length +
                        specIndex.unattached.decisions.length +
                        specIndex.unattached.questions.length}
                      )
                    </summary>
                    <div className="disclosure-body">
                      {specIndex.unattached.obligations.length > 0 && (
                        <div>
                          <h4>Unattached obligations</h4>
                          <StructuredValue value={specIndex.unattached.obligations} fieldKey="obligations" />
                        </div>
                      )}
                      {specIndex.unattached.authority.length > 0 && (
                        <div>
                          <h4>Unattached knowledge authority</h4>
                          <StructuredValue value={specIndex.unattached.authority} fieldKey="source_knowledge" />
                        </div>
                      )}
                      {specIndex.unattached.decisions.length > 0 && (
                        <div>
                          <h4>Unattached decisions</h4>
                          <StructuredValue value={specIndex.unattached.decisions} fieldKey="decisions" />
                        </div>
                      )}
                      {specIndex.unattached.questions.length > 0 && (
                        <div>
                          <h4>Unattached open questions</h4>
                          <StructuredValue value={specIndex.unattached.questions} fieldKey="questions" />
                        </div>
                      )}
                    </div>
                  </details>
                )}
            </>
          ) : (
            <HudPanel id="flows-unavailable" title="Flowchart" icon={Network}>
              <p className="empty">No semantic flow model is attached to this artifact.</p>
            </HudPanel>
          )}
        </div>
      )}
    </div>
  );
}

function StatefulSpecificationDetail({
  props,
  root,
  context,
  selected,
}: {
  props: SpecificationExplorerProps;
  root: Artifact;
  context?: ReturnType<typeof taskPlanContext>;
  selected: Artifact;
}) {
  const [activeTab, setActiveTab] = useState<SpecExplorerTab>(() =>
    resolveInitialSpecTab(props.selection, selected, props.section),
  );

  useEffect(() => {
    setActiveTab(resolveInitialSpecTab(props.selection, selected, props.section));
  }, [
    selected.path,
    props.section,
    props.presentationRevision,
    props.selection.nodeId,
    props.selection.taskPath,
    props.selection.taskId,
    props.selection.planPath,
    props.selection.phasePath,
  ]);

  const timelineOwner = resolveTimelineOwner(props.workspace, root, selected);
  const flowSource = resolveFlowSource(timelineOwner, selected, context);

  const specIndex = useMemo(
    () => (flowSource ? buildSpecAttributeIndex(flowSource.data) : null),
    [flowSource],
  );

  return <SpecificationExplorerView {...props} activeTab={activeTab} onTabChange={setActiveTab} specIndex={specIndex} />;
}

export function SpecificationExplorer(props: SpecificationExplorerProps) {
  const {root, context, invalidContext, selected} = resolveExplorerContext(props.workspace, props.selection);
  if (!root || invalidContext || !selected) {
    return SpecificationExplorerView(props);
  }
  return <StatefulSpecificationDetail props={props} root={root} context={context} selected={selected} />;
}
