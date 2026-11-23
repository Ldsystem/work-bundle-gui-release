import {useState, type ReactNode} from 'react';
import {parseDocument} from 'yaml';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Code2,
  Compass,
  Cpu,
  Eye,
  FileCode2,
  FileText,
  GitCompareArrows,
  Layers,
  ListChecks,
  MinusCircle,
  Network,
  Scale,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {formatTimestamp} from '../format.ts';
import {statusTone} from './dashboard/display.ts';
import {Badge, Chip, type Tone} from './viz/Badge.tsx';
import {Copyable} from './viz/Copy.tsx';
import {TruthBasisVisual} from './TruthBasisVisual.tsx';

export const ORCHESTRATION_ARTIFACT_FAMILIES = [
  'specification-v3',
  'outline-specification-v2',
  'task-plan-v3',
  'plan-v2',
  'phase-v3',
  'task-v5',
  'executor-result',
  'implementation-review',
  'accepted-task-result',
  'final-workflow-review',
] as const;

export type KnownOrchestrationFamily = (typeof ORCHESTRATION_ARTIFACT_FAMILIES)[number];
export type OrchestrationArtifactFamily = KnownOrchestrationFamily | 'unknown';

export interface ParsedYamlResult {
  ok: boolean;
  data: Record<string, unknown> | null;
  error?: string;
}

export interface ArtifactHeaderModel {
  id: string | null;
  title: string;
  family: OrchestrationArtifactFamily;
  familyLabel: string;
  artifactType: string | null;
  schemaVersion: number | string | null;
  status: string | null;
  dateCreated: string | null;
  lastUpdated: string | null;
  repositoryIds: string[];
  parentRefs: {label: string; value: string}[];
}

export interface StructuredFieldEntry {
  key: string;
  label: string;
  value: unknown;
}

export interface StructuredSectionModel {
  id: string;
  title: string;
  fields: StructuredFieldEntry[];
}

export interface StructuredYamlViewProps {
  data?: Record<string, unknown> | null;
  rawYaml?: string;
  family?: string;
  title?: string;
  showRawToggle?: boolean;
  defaultView?: 'structured' | 'raw';
  className?: string;
}

const FAMILY_LABELS: Record<OrchestrationArtifactFamily, string> = {
  'specification-v3': 'Specification',
  'outline-specification-v2': 'Outline Specification',
  'task-plan-v3': 'Task Plan',
  'plan-v2': 'Root Plan',
  'phase-v3': 'Phase',
  'task-v5': 'Task',
  'executor-result': 'Executor Result',
  'implementation-review': 'Implementation Review',
  'accepted-task-result': 'Accepted Task Result',
  'final-workflow-review': 'Final Workflow Review',
  unknown: 'Structured YAML',
};

const FAMILY_ALIASES: Record<string, KnownOrchestrationFamily> = {
  specification: 'specification-v3',
  'specification-v1': 'specification-v3',
  'specification-v2': 'specification-v3',
  'specification-v3': 'specification-v3',
  'outline-specification': 'outline-specification-v2',
  'outline-specification-v1': 'outline-specification-v2',
  'outline-specification-v2': 'outline-specification-v2',
  'task-plan': 'task-plan-v3',
  'task-plan-v1': 'task-plan-v3',
  'task-plan-v2': 'task-plan-v3',
  'task-plan-v3': 'task-plan-v3',
  'root-plan': 'plan-v2',
  plan: 'plan-v2',
  'plan-v1': 'plan-v2',
  'plan-v2': 'plan-v2',
  phase: 'phase-v3',
  'phase-v1': 'phase-v3',
  'phase-v2': 'phase-v3',
  'phase-v3': 'phase-v3',
  task: 'task-v5',
  'task-v1': 'task-v5',
  'task-v2': 'task-v5',
  'task-v3': 'task-v5',
  'task-v4': 'task-v5',
  'task-v5': 'task-v5',
  'executor-result': 'executor-result',
  'executor-result-v1': 'executor-result',
  'executor-result-v2': 'executor-result',
  'implementation-review': 'implementation-review',
  'implementation-review-v1': 'implementation-review',
  'implementation-review-v2': 'implementation-review',
  'implementation-review-v3': 'implementation-review',
  'accepted-task-result': 'accepted-task-result',
  'accepted-task-result-v1': 'accepted-task-result',
  'accepted-task-result-v2': 'accepted-task-result',
  'accepted-task-result-v3': 'accepted-task-result',
  'final-workflow-review': 'final-workflow-review',
  'final-workflow-review-v1': 'final-workflow-review',
  'final-workflow-review-v2': 'final-workflow-review',
};

const HEADER_CONSUMED_KEYS = new Set([
  'artifact_type',
  'schema_version',
  'id',
  'title',
  'name',
  'status',
  'result_state',
  'verdict',
  'date_created',
  'last_updated',
  'repository_ids',
  '__digest',
]);

const ACRONYMS: Record<string, string> = {
  id: 'ID',
  ids: 'IDs',
  sha256: 'SHA-256',
  api: 'API',
  cli: 'CLI',
  gui: 'GUI',
  mcp: 'MCP',
  url: 'URL',
  uri: 'URI',
  yaml: 'YAML',
  json: 'JSON',
  ci: 'CI',
  cot: 'CoT',
};

const COPYABLE_FIELD_RE = /^(?:id|path|plan_id|phase_id|task_id|specification_id|source_spec_id|outline_id|target_sha256|product_sha256|lightweight_plan_sha256|sha256|commit|commit_id|head|reviewed_head|implementor_agent_id|[a-z_]+_path)$/;
const ISO_STAMP_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

/** Safely parse a YAML document into a plain record with alias bounds and cycle protection. */
export function parseStructuredYaml(rawYaml: string): ParsedYamlResult {
  if (!rawYaml || !rawYaml.trim()) {
    return {ok: false, data: null, error: 'YAML content is empty.'};
  }
  try {
    const document = parseDocument(rawYaml);
    if (document.errors.length > 0) {
      return {ok: false, data: null, error: 'YAML could not be parsed cleanly. Switch to Raw YAML to inspect the source.'};
    }
    const parsed = document.toJS({maxAliasCount: 20});
    if (!isRecord(parsed)) {
      return {ok: false, data: null, error: 'YAML root is not a structured mapping.'};
    }
    return {ok: true, data: parsed};
  } catch {
    return {ok: false, data: null, error: 'YAML could not be parsed cleanly. Switch to Raw YAML to inspect the source.'};
  }
}

/** Resolve one of the 10 canonical orchestration families (or 'unknown' for safe fallback). */
export function detectOrchestrationFamily(
  data: Record<string, unknown>,
  familyHint?: string,
): OrchestrationArtifactFamily {
  const candidates = [
    asNonEmptyString(data.artifact_type)?.toLowerCase(),
    asNonEmptyString(familyHint)?.toLowerCase(),
  ].filter((v): v is string => Boolean(v));

  for (const candidate of candidates) {
    const mapped = FAMILY_ALIASES[candidate];
    if (mapped) return mapped;
  }

  // Structural heuristics for partial YAML snippets lacking explicit artifact_type
  if ('business_flow' in data || 'implementation_flow' in data || 'initial_user_purpose' in data) {
    return 'specification-v3';
  }
  if ('stages' in data && ('outcomes' in data || 'boundaries' in data)) {
    return 'outline-specification-v2';
  }
  if ('essential_checks' in data || 'stopping_conditions' in data || 'optional_diagnostics' in data) {
    return 'task-plan-v3';
  }
  if ('phase_index' in data && 'source_spec_id' in data) {
    return 'plan-v2';
  }
  if ('task_index' in data && 'plan_id' in data) {
    return 'phase-v3';
  }
  if ('source_obligations' in data || ('phase_id' in data && 'steps' in data)) {
    return 'task-v5';
  }
  if ('result_state' in data || 'validation_observations' in data) {
    return 'executor-result';
  }
  if ('reviewed_obligations' in data || 'focused_observations' in data) {
    return 'implementation-review';
  }
  if ('product_sha256' in data || 'knowledge_action' in data) {
    return 'accepted-task-result';
  }
  if ('archive_ready' in data || 'repository_finalization' in data) {
    return 'final-workflow-review';
  }
  return 'unknown';
}

export function formatFieldLabel(key: string): string {
  const parts = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .split(/[_-]+/)
    .filter(Boolean);
  if (!parts.length) return key;
  return parts
    .map((part, index) => {
      const lower = part.toLowerCase();
      if (ACRONYMS[lower]) return ACRONYMS[lower];
      if (index === 0) return lower.charAt(0).toUpperCase() + lower.slice(1);
      return lower;
    })
    .join(' ');
}

export function extractArtifactHeader(
  data: Record<string, unknown>,
  family: OrchestrationArtifactFamily,
  fallbackTitle?: string,
): ArtifactHeaderModel {
  const id = asNonEmptyString(data.id);
  const title =
    asNonEmptyString(data.title) ??
    asNonEmptyString(data.name) ??
    asNonEmptyString(data.goal) ??
    fallbackTitle ??
    id ??
    FAMILY_LABELS[family];

  const artifactType = asNonEmptyString(data.artifact_type);
  const schemaVersion =
    typeof data.schema_version === 'number' || typeof data.schema_version === 'string'
      ? data.schema_version
      : null;

  const status =
    asNonEmptyString(data.status) ??
    asNonEmptyString(data.result_state) ??
    asNonEmptyString(data.verdict) ??
    null;

  const parentRefFields: [string, string][] = [
    ['source_spec_id', 'Spec'],
    ['specification_id', 'Spec'],
    ['plan_id', 'Plan'],
    ['phase_id', 'Phase'],
    ['task_id', 'Task'],
    ['project', 'Project'],
    ['component', 'Component'],
  ];
  const parentRefs: {label: string; value: string}[] = [];
  for (const [field, label] of parentRefFields) {
    const val = asNonEmptyString(data[field]);
    if (val) parentRefs.push({label, value: val});
  }

  return {
    id,
    title,
    family,
    familyLabel: FAMILY_LABELS[family],
    artifactType,
    schemaVersion,
    status,
    dateCreated: asNonEmptyString(data.date_created),
    lastUpdated: asNonEmptyString(data.last_updated),
    repositoryIds: asStringArray(data.repository_ids),
    parentRefs,
  };
}

interface SectionBlueprint {
  id: string;
  title: string;
  keys: readonly string[];
}

const FAMILY_SECTION_BLUEPRINTS: Record<KnownOrchestrationFamily, readonly SectionBlueprint[]> = {
  'specification-v3': [
    {id: 'purpose-scope', title: 'Purpose & Scope', keys: ['initial_user_purpose', 'purpose', 'scope', 'component', 'version', 'project', 'tags', 'execution_workspace']},
    {id: 'obligations', title: 'Obligations', keys: ['obligations', 'requirement_breakdown']},
    {id: 'truth-basis', title: 'Truth Basis', keys: ['truth_basis']},
    {id: 'context', title: 'Decisions, Questions & Context', keys: ['context']},
    {id: 'flows', title: 'Business & Implementation Flows', keys: ['business_flow', 'implementation_flow']},
    {id: 'knowledge', title: 'Knowledge & References', keys: ['knowledge_disposition', 'source_knowledge', 'related_handoffs']},
  ],
  'outline-specification-v2': [
    {id: 'purpose-outcomes', title: 'Purpose, Outcomes & Boundaries', keys: ['purpose', 'project', 'outcomes', 'boundaries']},
    {id: 'stages', title: 'Stages', keys: ['stages']},
    {id: 'completion', title: 'Completion & References', keys: ['completion', 'source_knowledge']},
  ],
  'task-plan-v3': [
    {id: 'goal-scope', title: 'Goal, Scope & Methodology', keys: ['goal', 'source_spec_id', 'project', 'scope', 'methodology', 'truth_basis', 'products']},
    {id: 'steps', title: 'Execution Steps', keys: ['steps']},
    {id: 'interfaces', title: 'Interfaces & Context', keys: ['interfaces', 'context', 'related_artifacts']},
    {id: 'checks', title: 'Checks & Stopping Conditions', keys: ['essential_checks', 'optional_diagnostics', 'stopping_conditions']},
    {id: 'outcome', title: 'Retained Outcome & Knowledge', keys: ['outcome', 'knowledge_disposition']},
  ],
  'plan-v2': [
    {id: 'goal-strategy', title: 'Goal & Strategy', keys: ['goal', 'purpose', 'source_spec_id', 'component', 'version', 'strategy', 'execution_workspace']},
    {id: 'authority-coverage', title: 'Authority & Source Coverage', keys: ['authority', 'source_coverage']},
    {id: 'phases', title: 'Phases & Dependencies', keys: ['phase_index', 'dependency_graph']},
    {id: 'risks-validation', title: 'Risks, Validation & Completion', keys: ['risks', 'validation_strategy', 'completion_criteria']},
    {id: 'knowledge-loop', title: 'Knowledge & Semantic Loop', keys: ['knowledge_base_update', 'semantic_loop']},
  ],
  'phase-v3': [
    {id: 'overview', title: 'Phase Overview', keys: ['plan_id', 'order', 'depends_on', 'source_ids', 'barriers']},
    {id: 'tasks', title: 'Task Index', keys: ['task_index']},
    {id: 'validation', title: 'Validation & Completion Criteria', keys: ['validation', 'completion_criteria']},
    {id: 'allocations', title: 'Allocated Rules & Skills', keys: ['allocated_rules', 'allocated_skills']},
  ],
  'task-v5': [
    {id: 'overview', title: 'Task Overview & Truth Basis', keys: ['plan_id', 'phase_id', 'order', 'task_type', 'depends_on', 'source_ids', 'source_node_ids', 'truth_basis']},
    {id: 'obligations', title: 'Source Obligations', keys: ['source_obligations']},
    {id: 'steps', title: 'Steps', keys: ['steps']},
    {id: 'files-interfaces', title: 'Files, Symbols & Interfaces', keys: ['source_files', 'target_files', 'target_symbols', 'interfaces']},
    {id: 'validation', title: 'Validation, Evidence & Completion', keys: ['validation', 'evidence_capability', 'completion_criteria']},
    {id: 'governance', title: 'Methodology, Profile & Acceptance', keys: ['methodology', 'executor_profile', 'acceptance_review', 'handoff_contract', 'allocated_rules', 'allocated_skills']},
  ],
  'executor-result': [
    {id: 'summary', title: 'Execution Summary', keys: ['plan_id', 'phase_id', 'task_id', 'summary', 'task_fit']},
    {id: 'changes', title: 'Changes', keys: ['changes']},
    {id: 'validation', title: 'Validation Observations', keys: ['validation_observations']},
    {id: 'blockers', title: 'Unresolved Blockers', keys: ['unresolved_product_blockers']},
    {id: 'observations', title: 'Repository, CodeGraph & Delegation', keys: ['repository_observations', 'codegraph_observations', 'delegation']},
    {id: 'knowledge', title: 'Knowledge Disposition', keys: ['knowledge_disposition']},
  ],
  'implementation-review': [
    {id: 'verdict-scope', title: 'Review Scope & Identity', keys: ['plan_id', 'task_id', 'specification_id', 'scope', 'reviewer', 'implementor_agent_id', 'target', 'target_sha256', 'plan_identity', 'authority_identity', 'lightweight_plan_sha256']},
    {id: 'findings', title: 'Findings', keys: ['findings']},
    {id: 'observations', title: 'Reviewed Obligations & Observations', keys: ['reviewed_obligations', 'focused_observations']},
  ],
  'accepted-task-result': [
    {id: 'identity', title: 'Acceptance Identity & Timestamps', keys: ['plan_id', 'task_id', 'started_at', 'accepted_at', 'product_identity', 'product_sha256', 'authority_identity']},
    {id: 'evidence', title: 'Accepted Evidence', keys: ['executor_result', 'implementation_review']},
    {id: 'validation', title: 'Validation Outcomes & Defects', keys: ['validation_outcomes', 'unresolved_material_defects']},
    {id: 'knowledge', title: 'Knowledge Disposition & Action', keys: ['knowledge_disposition', 'knowledge_action']},
  ],
  'final-workflow-review': [
    {id: 'verdict', title: 'Final Verdict & Readiness', keys: ['plan_id', 'specification_id', 'archive_ready', 'reasons', 'plan_identity', 'candidate_identity', 'target_sha256', 'stage_binding']},
    {id: 'coverage-tests', title: 'Coverage & Test Outcomes', keys: ['coverage', 'test_outcomes']},
    {id: 'accepted', title: 'Accepted Results & Reviews', keys: ['accepted_results', 'accepted_reviews']},
    {id: 'closure', title: 'Defects, Knowledge & Finalization', keys: ['unresolved_material_defects', 'knowledge_disposition', 'knowledge_return', 'repository_finalization']},
  ],
};

/** Build ordered typed sections for any of the 10 orchestration artifact families plus safe fallback for extra/unknown keys. */
export function buildStructuredSections(
  data: Record<string, unknown>,
  family: OrchestrationArtifactFamily,
): StructuredSectionModel[] {
  const sections: StructuredSectionModel[] = [];
  const consumed = new Set<string>(HEADER_CONSUMED_KEYS);

  if (family !== 'unknown') {
    for (const blueprint of FAMILY_SECTION_BLUEPRINTS[family]) {
      const fields: StructuredFieldEntry[] = [];
      for (const key of blueprint.keys) {
        if (Object.prototype.hasOwnProperty.call(data, key) && data[key] !== undefined) {
          consumed.add(key);
          fields.push({key, label: formatFieldLabel(key), value: data[key]});
        }
      }
      if (fields.length > 0) {
        sections.push({id: blueprint.id, title: blueprint.title, fields});
      }
    }
  }

  const remaining: StructuredFieldEntry[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (consumed.has(key) || key.startsWith('__') || value === undefined) continue;
    remaining.push({key, label: formatFieldLabel(key), value});
  }

  if (remaining.length > 0) {
    sections.push({
      id: family === 'unknown' ? 'fields' : 'additional-fields',
      title: family === 'unknown' ? 'Document Fields' : 'Additional Fields',
      fields: remaining,
    });
  }

  return sections;
}

function booleanTone(key: string | undefined, value: boolean): Tone {
  if (key === 'blocking') return value ? 'red' : 'muted';
  if (key === 'archive_ready') return value ? 'green' : 'amber';
  return value ? 'green' : 'muted';
}

function renderScalar(value: string | number | boolean | null | undefined, fieldKey?: string): ReactNode {
  if (value === null || value === undefined) {
    return <span className="muted">Not declared</span>;
  }
  if (typeof value === 'boolean') {
    return <Badge tone={booleanTone(fieldKey, value)}>{value ? 'Yes' : 'No'}</Badge>;
  }
  if (typeof value === 'number') {
    return <span className="mono">{value}</span>;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return <span className="muted">Empty</span>;
  }
  if (fieldKey && /^(?:status|verdict|result|result_state|severity|disposition|action|conflict_status|ownership_state)$/.test(fieldKey)) {
    return <Badge tone={statusTone(trimmed)} dot>{trimmed}</Badge>;
  }
  if (ISO_STAMP_RE.test(trimmed)) {
    return <span title={trimmed}>{formatTimestamp(trimmed)}</span>;
  }
  if (fieldKey && COPYABLE_FIELD_RE.test(fieldKey) && trimmed.length <= 160 && !trimmed.includes('\n')) {
    return <Copyable value={trimmed} className="mono" label={`Copy ${formatFieldLabel(fieldKey)}`} />;
  }
  if (trimmed.includes('\n')) {
    return <p className="structured-multiline">{trimmed}</p>;
  }
  return <span>{trimmed}</span>;
}

const PROMOTED_TITLE_KEYS = ['title', 'name', 'label', 'id'] as const;
const PROMOTED_BADGE_KEYS = ['status', 'verdict', 'result', 'severity', 'kind', 'classification', 'role'] as const;
const PROMOTED_BODY_KEYS = ['text', 'semantic', 'summary', 'statement', 'question', 'rationale', 'description', 'reason', 'requirement'] as const;
const PROSE_SPOTLIGHT_KEYS = new Set([
  'initial_user_purpose',
  'purpose',
  'goal',
  'summary',
  'rationale',
  'description',
  'objective',
]);
const SINGLE_FIELD_GRAPHIC_KEYS = new Set([
  'truth_basis',
  'scope',
  'obligations',
  'context',
  'business_flow',
  'implementation_flow',
  'stages',
  'steps',
  'findings',
]);

function isTagListKey(key: string | undefined): boolean {
  return (
    key !== undefined &&
    /(?:^tags$|^repository_ids$|^depends_on$|_ids$|^target_symbols$|^proves$)/.test(key)
  );
}

function isCompactFieldValue(key: string, value: unknown): boolean {
  if (PROSE_SPOTLIGHT_KEYS.has(key)) return false;
  if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') {
    return true;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return !trimmed.includes('\n') && trimmed.length <= 64;
  }
  if (Array.isArray(value) && value.length > 0 && value.length <= 6) {
    const allScalar = value.every(
      item =>
        item === null ||
        item === undefined ||
        typeof item === 'string' ||
        typeof item === 'number' ||
        typeof item === 'boolean',
    );
    if (!allScalar) return false;
    if (isTagListKey(key)) return true;
    return value.every(item => typeof item !== 'string' || (!item.includes('\n') && item.trim().length <= 28));
  }
  return false;
}

function renderPathChipList(value: unknown, ancestors: readonly unknown[]): ReactNode {
  if (Array.isArray(value)) {
    const items = value.filter(v => v !== undefined && v !== null && String(v).trim() !== '');
    if (!items.length) return <span className="muted">None declared</span>;
    return (
      <div className="scope-path-pills">
        {items.map((item, idx) =>
          typeof item === 'string' && !item.includes('\n') && item.trim().length <= 160 ? (
            <Copyable key={idx} value={item.trim()} className="mono" />
          ) : (
            <StructuredValue key={idx} value={item} depth={2} ancestors={ancestors} />
          ),
        )}
      </div>
    );
  }
  return <StructuredValue value={value} depth={2} ancestors={ancestors} />;
}

/** Graphic boundary canvas for Scope fields (effects, read/write envelope, forbidden, non-goals). */
function ScopeCanvas({
  scope,
  depth,
  ancestors,
}: {
  scope: Record<string, unknown>;
  depth: number;
  ancestors: readonly unknown[];
}) {
  const effects = scope.effects;
  const readVal = scope.read ?? scope.in_scope;
  const readLabel = scope.read !== undefined ? 'Read scope' : 'In scope';
  const readList = Array.isArray(readVal) ? readVal : readVal !== undefined ? [readVal] : [];
  const writeVal = scope.write;
  const writeList = Array.isArray(writeVal) ? writeVal : writeVal !== undefined ? [writeVal] : [];
  const hasIo = readVal !== undefined || writeVal !== undefined;
  const hasIoPair = readVal !== undefined && writeVal !== undefined;

  const forbiddenVal = scope.forbidden;
  const forbiddenList = Array.isArray(forbiddenVal) ? forbiddenVal : forbiddenVal !== undefined ? [forbiddenVal] : [];
  const nonGoalsVal = scope.non_goals ?? scope.out_of_scope;
  const nonGoalsLabel = scope.non_goals !== undefined ? 'Non-goals' : 'Out of scope';
  const nonGoalsList = Array.isArray(nonGoalsVal) ? nonGoalsVal : nonGoalsVal !== undefined ? [nonGoalsVal] : [];
  const hasGuards = forbiddenVal !== undefined || nonGoalsVal !== undefined;

  const knownKeys = new Set([
    'effects',
    'read',
    'in_scope',
    'write',
    'forbidden',
    'non_goals',
    'out_of_scope',
  ]);
  const extras = Object.entries(scope).filter(([k, v]) => !k.startsWith('__') && !knownKeys.has(k) && v !== undefined);

  return (
    <div className="scope-canvas" data-component="scope-visual">
      {effects !== undefined && (
        <div className="scope-effects-banner">
          <div className="scope-banner-head">
            <Sparkles size={14} aria-hidden="true" />
            <span>Effects</span>
          </div>
          <div className="scope-banner-body">
            <StructuredValue value={effects} fieldKey="effects" depth={depth + 1} ancestors={ancestors} />
          </div>
        </div>
      )}

      {hasIo && (
        <div className={`scope-io-strip${hasIoPair ? ' has-pair' : ''}`}>
          {readVal !== undefined && (
            <section className="scope-box is-read" aria-label={readLabel}>
              <header className="scope-box-head">
                <span className="scope-box-title">
                  <Eye size={14} aria-hidden="true" />
                  <span>{readLabel}</span>
                </span>
                <Badge tone="blue">{readList.length}</Badge>
              </header>
              {renderPathChipList(readVal, ancestors)}
            </section>
          )}
          {hasIoPair && (
            <div className="scope-io-arrow" aria-hidden="true">
              <span className="scope-io-pill">
                <span>Read</span>
                <ArrowRight size={13} />
                <span>Write</span>
              </span>
            </div>
          )}
          {writeVal !== undefined && (
            <section className="scope-box is-write" aria-label="Write scope">
              <header className="scope-box-head">
                <span className="scope-box-title">
                  <FileCode2 size={14} aria-hidden="true" />
                  <span>Write scope</span>
                </span>
                <Badge tone="green">{writeList.length}</Badge>
              </header>
              {renderPathChipList(writeVal, ancestors)}
            </section>
          )}
        </div>
      )}

      {hasGuards && (
        <div className="scope-guard-strip">
          {forbiddenVal !== undefined && (
            <section className="scope-box is-forbidden" aria-label="Forbidden">
              <header className="scope-box-head">
                <span className="scope-box-title">
                  <ShieldAlert size={14} aria-hidden="true" />
                  <span>Forbidden</span>
                </span>
                <Badge tone="red">{forbiddenList.length}</Badge>
              </header>
              {renderPathChipList(forbiddenVal, ancestors)}
            </section>
          )}
          {nonGoalsVal !== undefined && (
            <section className="scope-box is-nongoals" aria-label={nonGoalsLabel}>
              <header className="scope-box-head">
                <span className="scope-box-title">
                  <MinusCircle size={14} aria-hidden="true" />
                  <span>{nonGoalsLabel}</span>
                </span>
                <Badge tone="amber">{nonGoalsList.length}</Badge>
              </header>
              <StructuredValue value={nonGoalsVal} fieldKey="non_goals" depth={depth + 1} ancestors={ancestors} />
            </section>
          )}
        </div>
      )}

      {extras.map(([k, v]) => (
        <div key={k} className="structured-field-block" data-field-key={k}>
          <div className="structured-field-eyebrow">{formatFieldLabel(k)}</div>
          <div className="structured-field-body">
            <StructuredValue value={v} fieldKey={k} depth={depth + 1} ancestors={ancestors} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Balanced tile strip for execution_workspace settings. */
function ExecutionWorkspaceCard({
  record,
  depth,
  ancestors,
}: {
  record: Record<string, unknown>;
  depth: number;
  ancestors: readonly unknown[];
}) {
  const entries = Object.entries(record).filter(([k, v]) => !k.startsWith('__') && v !== undefined);
  if (!entries.length) return <span className="muted">None</span>;
  return (
    <div className="structured-meta-tiles" data-component="execution-workspace-visual">
      {entries.map(([key, val]) => (
        <div key={key} className="structured-meta-tile">
          <span className="structured-tile-label">{formatFieldLabel(key)}</span>
          <div className="structured-tile-value">
            <StructuredValue value={val} fieldKey={key} depth={depth + 1} ancestors={ancestors} />
          </div>
        </div>
      ))}
    </div>
  );
}

function StructuredFieldStack({
  entries,
  depth,
  ancestors,
  tileClassName,
}: {
  entries: StructuredFieldEntry[];
  depth: number;
  ancestors: readonly unknown[];
  tileClassName: string;
}) {
  const compactFields: StructuredFieldEntry[] = [];
  const blockFields: StructuredFieldEntry[] = [];
  for (const field of entries) {
    if (isCompactFieldValue(field.key, field.value)) {
      compactFields.push(field);
    } else {
      blockFields.push(field);
    }
  }

  return (
    <div className="structured-flow-stack">
      {compactFields.length > 0 && (
        <div className={tileClassName}>
          {compactFields.map(field => (
            <div key={field.key} className="structured-meta-tile" data-field-key={field.key}>
              <span className="structured-tile-label">{field.label}</span>
              <div className="structured-tile-value">
                <StructuredValue value={field.value} fieldKey={field.key} depth={depth} ancestors={ancestors} />
              </div>
            </div>
          ))}
        </div>
      )}
      {blockFields.map(field =>
        PROSE_SPOTLIGHT_KEYS.has(field.key) && typeof field.value === 'string' && field.value.trim() ? (
          <div key={field.key} className="structured-prose-card" data-field-key={field.key}>
            <div className="structured-field-eyebrow">{field.label}</div>
            <p className="structured-prose-body">{field.value.trim()}</p>
          </div>
        ) : (
          <div key={field.key} className="structured-field-block" data-field-key={field.key}>
            <div className="structured-field-eyebrow">{field.label}</div>
            <div className="structured-field-body">
              <StructuredValue value={field.value} fieldKey={field.key} depth={depth} ancestors={ancestors} />
            </div>
          </div>
        ),
      )}
    </div>
  );
}

function StructuredObjectCard({
  record,
  depth,
  ancestors,
}: {
  record: Record<string, unknown>;
  depth: number;
  ancestors: readonly unknown[];
}) {
  const entries = Object.entries(record).filter(([k, v]) => !k.startsWith('__') && v !== undefined);
  if (!entries.length) return <span className="muted">None</span>;

  const idVal = asNonEmptyString(record.id);
  const titleKey = PROMOTED_TITLE_KEYS.find(k => k !== 'id' && asNonEmptyString(record[k]));
  const titleVal = titleKey ? asNonEmptyString(record[titleKey]) : null;
  const pathVal = asNonEmptyString(record.path);

  const badges: {key: string; value: string}[] = [];
  for (const key of PROMOTED_BADGE_KEYS) {
    const val = asNonEmptyString(record[key]);
    if (val) badges.push({key, value: val});
  }
  if (typeof record.blocking === 'boolean') {
    badges.push({key: 'blocking', value: record.blocking ? 'blocking' : 'non-blocking'});
  }

  const bodyKey = PROMOTED_BODY_KEYS.find(k => asNonEmptyString(record[k]));
  const bodyVal = bodyKey ? asNonEmptyString(record[bodyKey]) : null;

  const used = new Set<string>([
    ...(idVal ? ['id'] : []),
    ...(titleKey ? [titleKey] : []),
    ...(pathVal && !titleVal && !idVal ? ['path'] : []),
    ...badges.map(b => b.key),
    ...(bodyKey ? [bodyKey] : []),
  ]);

  const restEntries: StructuredFieldEntry[] = entries
    .filter(([k]) => !used.has(k))
    .map(([key, value]) => ({key, label: formatFieldLabel(key), value}));
  const hasCardHeader = Boolean(idVal || titleVal || badges.length > 0 || (pathVal && !titleVal && !idVal));

  if (!hasCardHeader && !bodyVal) {
    const allEntries: StructuredFieldEntry[] = entries.map(([key, value]) => ({
      key,
      label: formatFieldLabel(key),
      value,
    }));
    return (
      <StructuredFieldStack
        entries={allEntries}
        depth={depth + 1}
        ancestors={ancestors}
        tileClassName="structured-inline-tiles"
      />
    );
  }

  return (
    <div className="structured-item-card">
      {hasCardHeader && (
        <div className="structured-item-head">
          {idVal && <Chip mono>{idVal}</Chip>}
          {titleVal && <strong>{titleVal}</strong>}
          {!titleVal && !idVal && pathVal && <code className="mono">{pathVal}</code>}
          {badges.map(badge => (
            <Badge
              key={badge.key}
              tone={badge.key === 'blocking' ? (badge.value === 'blocking' ? 'red' : 'muted') : statusTone(badge.value)}
            >
              {badge.value}
            </Badge>
          ))}
        </div>
      )}
      {bodyVal && <p className="structured-item-body">{bodyVal}</p>}
      {restEntries.length > 0 && (
        <div className="structured-subblock-wrap">
          <StructuredFieldStack
            entries={restEntries}
            depth={depth + 1}
            ancestors={ancestors}
            tileClassName="structured-inline-tiles"
          />
        </div>
      )}
    </div>
  );
}

function FlowSummaryView({
  flow,
  depth,
  ancestors,
}: {
  flow: Record<string, unknown>;
  depth: number;
  ancestors: readonly unknown[];
}) {
  const nodes = Array.isArray(flow.nodes) ? flow.nodes : [];
  const gaps = Array.isArray(flow.gaps) ? flow.gaps : [];
  const observations = Array.isArray(flow.observations) ? flow.observations : [];
  const relations = Array.isArray(flow.relations) ? flow.relations : [];
  const nextAncestors = [...ancestors, flow];

  return (
    <div className="structured-flow-summary">
      <div className="structured-flow-counts">
        <Chip>{nodes.length} node{nodes.length === 1 ? '' : 's'}</Chip>
        {gaps.length > 0 && <Badge tone="amber">{gaps.length} gap{gaps.length === 1 ? '' : 's'}</Badge>}
        {observations.length > 0 && <Chip>{observations.length} observation{observations.length === 1 ? '' : 's'}</Chip>}
        <Chip>{relations.length} relation{relations.length === 1 ? '' : 's'}</Chip>
      </div>
      {nodes.length > 0 && (
        <ul className="structured-card-list">
          {nodes.map((node, index) => (
            <li key={index}>
              <StructuredValue value={node} fieldKey="nodes" depth={depth + 1} ancestors={nextAncestors} />
            </li>
          ))}
        </ul>
      )}
      {gaps.length > 0 && (
        <details className="structured-disclosure">
          <summary>Gaps ({gaps.length})</summary>
          <ul className="structured-card-list">
            {gaps.map((gap, index) => (
              <li key={index}>
                <StructuredValue value={gap} fieldKey="gaps" depth={depth + 1} ancestors={nextAncestors} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {observations.length > 0 && (
        <details className="structured-disclosure">
          <summary>Observations ({observations.length})</summary>
          <ul className="structured-card-list">
            {observations.map((obs, index) => (
              <li key={index}>
                <StructuredValue value={obs} fieldKey="observations" depth={depth + 1} ancestors={nextAncestors} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {relations.length > 0 && (
        <details className="structured-disclosure">
          <summary>Relations ({relations.length})</summary>
          <ul className="structured-card-list">
            {relations.map((rel, index) => (
              <li key={index}>
                <StructuredValue value={rel} fieldKey="relations" depth={depth + 1} ancestors={nextAncestors} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Recursively render any YAML value into clean typed HTML without ever calling JSON.stringify. */
export function StructuredValue({
  value,
  fieldKey,
  depth = 0,
  ancestors = [],
}: {
  value: unknown;
  fieldKey?: string;
  depth?: number;
  ancestors?: readonly unknown[];
}): ReactNode {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return renderScalar(value, fieldKey);
  }

  if (ancestors.includes(value)) {
    return <span className="muted">Circular reference omitted.</span>;
  }

  if (depth > 7) {
    return <span className="muted">Deeply nested value (inspect Raw YAML for full depth).</span>;
  }

  const nextAncestors = [...ancestors, value];

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return <span className="muted">None</span>;
    }

    const allScalars = value.every(
      item => item === null || item === undefined || typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean',
    );
    if (allScalars) {
      const isTagList =
        fieldKey !== undefined &&
        /(?:^tags$|^repository_ids$|^depends_on$|_ids$|^target_symbols$|^proves$)/.test(fieldKey);
      if (isTagList) {
        return (
          <div className="structured-chip-list">
            {value.map((item, idx) => (
              <Chip key={idx} mono={fieldKey !== 'tags'}>
                {item === null || item === undefined ? 'None' : String(item)}
              </Chip>
            ))}
          </div>
        );
      }
      const ordered = fieldKey === 'steps';
      const ListTag = ordered ? 'ol' : 'ul';
      return (
        <ListTag className="structured-list">
          {value.map((item, idx) => (
            <li key={idx}>{renderScalar(item as string | number | boolean | null | undefined, fieldKey)}</li>
          ))}
        </ListTag>
      );
    }

    const list = (
      <ul className="structured-card-list">
        {value.map((item, idx) => (
          <li key={idx}>
            <StructuredValue value={item} fieldKey={fieldKey} depth={depth + 1} ancestors={nextAncestors} />
          </li>
        ))}
      </ul>
    );

    if (depth >= 4 && value.length > 3) {
      return (
        <details className="structured-disclosure">
          <summary>{value.length} items</summary>
          {list}
        </details>
      );
    }
    return list;
  }

  if (isRecord(value)) {
    if (fieldKey === 'truth_basis') {
      return <TruthBasisVisual data={value} formatLabel={formatFieldLabel} />;
    }
    if (fieldKey === 'scope') {
      return <ScopeCanvas scope={value} depth={depth} ancestors={nextAncestors} />;
    }
    if (fieldKey === 'execution_workspace') {
      return <ExecutionWorkspaceCard record={value} depth={depth} ancestors={nextAncestors} />;
    }
    if ((fieldKey === 'business_flow' || fieldKey === 'implementation_flow') && Array.isArray(value.nodes)) {
      return <FlowSummaryView flow={value} depth={depth} ancestors={ancestors} />;
    }

    const card = <StructuredObjectCard record={value} depth={depth} ancestors={nextAncestors} />;
    if (depth >= 4) {
      const count = Object.keys(value).filter(k => !k.startsWith('__')).length;
      return (
        <details className="structured-disclosure">
          <summary>{count} field{count === 1 ? '' : 's'}</summary>
          {card}
        </details>
      );
    }
    return card;
  }

  return <span className="muted">Unsupported value</span>;
}

function sectionIconFor(sectionId: string) {
  if (/purpose|goal/.test(sectionId)) return Compass;
  if (/obligations|checks|validation/.test(sectionId)) return ListChecks;
  if (/truth/.test(sectionId)) return GitCompareArrows;
  if (/context|decision|verdict|authority/.test(sectionId)) return Scale;
  if (/flow|phase/.test(sectionId)) return Network;
  if (/knowledge/.test(sectionId)) return BookOpen;
  if (/execution|profile/.test(sectionId)) return Cpu;
  return Layers;
}

export function StructuredYamlView({
  data: providedData,
  rawYaml,
  family: familyHint,
  title: fallbackTitle,
  showRawToggle = false,
  defaultView = 'structured',
  className = '',
}: StructuredYamlViewProps) {
  const [viewMode, setViewMode] = useState<'structured' | 'raw'>(defaultView);

  const parsed: ParsedYamlResult = providedData
    ? {ok: true, data: providedData}
    : rawYaml !== undefined
      ? parseStructuredYaml(rawYaml)
      : {ok: false, data: null, error: 'No YAML data provided.'};

  const canToggleRaw = showRawToggle && rawYaml !== undefined;

  if (!parsed.ok || !parsed.data) {
    return (
      <section className={`structured-yaml-view is-error${className ? ' ' + className : ''}`} aria-label="Structured YAML view">
        <div role="alert" className="warning structured-yaml-alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{parsed.error ?? 'Unable to render structured YAML.'}</span>
        </div>
        {rawYaml !== undefined && (
          <pre className="structured-yaml-raw">{rawYaml}</pre>
        )}
      </section>
    );
  }

  const family = detectOrchestrationFamily(parsed.data, familyHint);
  const header = extractArtifactHeader(parsed.data, family, fallbackTitle);
  const sections = buildStructuredSections(parsed.data, family);

  return (
    <section
      className={`structured-yaml-view${className ? ' ' + className : ''}`}
      aria-label={`${header.familyLabel} structured view`}
      data-artifact-family={family}
    >
      <header className="structured-yaml-header">
        <div className="structured-yaml-title-block">
          <div className="structured-yaml-badges">
            <Badge tone="blue">
              <Layers size={11} aria-hidden="true" />
              {header.familyLabel}
            </Badge>
            {header.status && (
              <Badge tone={statusTone(header.status)} dot>
                {header.status}
              </Badge>
            )}
            {header.schemaVersion !== null && <Chip mono>v{header.schemaVersion}</Chip>}
            {header.id && <Copyable value={header.id} className="mono" label="Copy artifact ID" />}
          </div>
          <h3 className="structured-yaml-title">{header.title}</h3>
          {(header.parentRefs.length > 0 || header.repositoryIds.length > 0 || header.dateCreated || header.lastUpdated) && (
            <div className="structured-yaml-meta">
              {header.parentRefs.map(ref => (
                <Chip key={`${ref.label}-${ref.value}`} mono>
                  {ref.label}: {ref.value}
                </Chip>
              ))}
              {header.repositoryIds.map(repo => (
                <Chip key={repo} mono>{repo}</Chip>
              ))}
              {header.dateCreated && (
                <span className="muted">Created {formatTimestamp(header.dateCreated)}</span>
              )}
              {header.lastUpdated && (
                <span className="muted">Updated {formatTimestamp(header.lastUpdated)}</span>
              )}
            </div>
          )}
        </div>

        {canToggleRaw && (
          <div className="segmented" role="group" aria-label="YAML display mode">
            <button
              type="button"
              aria-pressed={viewMode === 'structured'}
              onClick={() => setViewMode('structured')}
            >
              <FileText size={13} aria-hidden="true" /> Structured
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'raw'}
              onClick={() => setViewMode('raw')}
            >
              <Code2 size={13} aria-hidden="true" /> Raw YAML
            </button>
          </div>
        )}
      </header>

      {viewMode === 'raw' && rawYaml !== undefined ? (
        <pre className="structured-yaml-raw" data-testid="raw-yaml-view">{rawYaml}</pre>
      ) : sections.length === 0 ? (
        <p className="empty">
          <CheckCircle2 size={14} aria-hidden="true" /> No additional body fields declared.
        </p>
      ) : (
        <div className="structured-yaml-sections">
          {sections.map(section => {
            const SectionIcon = sectionIconFor(section.id);
            const singleField = section.fields.length === 1 ? section.fields[0] : null;
            const isSingleGraphic =
              singleField !== null &&
              SINGLE_FIELD_GRAPHIC_KEYS.has(singleField.key) &&
              singleField.value !== null &&
              typeof singleField.value === 'object';
            return (
              <article
                key={section.id}
                className={`structured-yaml-section${isSingleGraphic ? ' is-graphic-section' : ''}`}
                data-section-id={section.id}
              >
                <h4 className="structured-section-heading">
                  <span className="structured-section-title-group">
                    <SectionIcon size={15} aria-hidden="true" />
                    <span>{section.title}</span>
                  </span>
                  {section.fields.length > 1 && <Chip mono>{section.fields.length}</Chip>}
                </h4>
                {isSingleGraphic ? (
                  <StructuredValue
                    value={singleField.value}
                    fieldKey={singleField.key}
                    depth={0}
                    ancestors={[parsed.data]}
                  />
                ) : (
                  <StructuredFieldStack
                    entries={section.fields}
                    depth={0}
                    ancestors={[parsed.data]}
                    tileClassName="structured-meta-tiles"
                  />
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default StructuredYamlView;
