import {useState, type ReactNode} from 'react';
import {parseDocument} from 'yaml';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Code2,
  Compass,
  Cpu,
  FileText,
  GitCompareArrows,
  Layers,
  ListChecks,
  Network,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import {formatTimestamp} from '../format.ts';
import {statusTone} from './dashboard/display.ts';
import {Badge, Chip, type Tone} from './viz/Badge.tsx';
import {Copyable} from './viz/Copy.tsx';
import {
  ArtifactLineageRibbon,
  ExecutionOutcomeVisual,
  GraphicInlineFlowVisual,
  GraphicPipelineVisual,
  InterfaceDataflowVisual,
  MetricGaugeVisual,
  PlanningRecordVisual,
  ReviewScorecardVisual,
  SemanticModelSummaryVisual,
  SmartDataGridVisual,
  VerificationGuardrailsVisual,
  detectHomogeneousTable,
  isMetricCountRecord,
} from './ArtifactGraphicSections.tsx';
import {
  KnowledgeAuthorityVisual,
  PurposeOverviewVisual,
  ScopeBoundariesVisual,
} from './SpecVisualSections.tsx';
import {TruthBasisVisual} from './TruthBasisVisual.tsx';

export const ORCHESTRATION_ARTIFACT_FAMILIES = [
  'specification-v3',
  'outline-specification-v3',
  'task-plan-v3',
  'plan-v2',
  'phase-v3',
  'task-v5',
  'compiled-task-brief',
  'executor-result',
  'implementation-review',
  'accepted-task-result',
  'final-workflow-review',
  'semantic-model',
  'semantic-partition',
  'agenda',
  'sprint',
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

export type StructuredSourceFormat = 'yaml' | 'json';

export interface StructuredYamlViewProps {
  data?: Record<string, unknown> | null;
  rawYaml?: string;
  sourceFormat?: StructuredSourceFormat;
  family?: string;
  title?: string;
  showRawToggle?: boolean;
  defaultView?: 'structured' | 'raw';
  excludeSectionIds?: readonly string[];
  className?: string;
}

const FAMILY_LABELS: Record<OrchestrationArtifactFamily, string> = {
  'specification-v3': 'Specification',
  'outline-specification-v3': 'Outline Specification',
  'task-plan-v3': 'Task Plan',
  'plan-v2': 'Root Plan',
  'phase-v3': 'Phase',
  'task-v5': 'Task',
  'compiled-task-brief': 'Compiled Task Brief',
  'executor-result': 'Executor Result',
  'implementation-review': 'Implementation Review',
  'accepted-task-result': 'Accepted Task Result',
  'final-workflow-review': 'Final Workflow Review',
  'semantic-model': 'Semantic Model',
  'semantic-partition': 'Semantic Partition',
  agenda: 'Agenda',
  sprint: 'Sprint',
  unknown: 'Structured YAML',
};

/** Detect whether raw structured text/path represents JSON or YAML without failing on partial inputs. */
export function detectStructuredFormat(pathOrLabel?: string, text?: string): StructuredSourceFormat {
  if (pathOrLabel && /\.json(?:c)?$/i.test(pathOrLabel)) return 'json';
  if (pathOrLabel && /\.(?:yaml|yml|md|markdown)$/i.test(pathOrLabel)) return 'yaml';
  if (typeof text === 'string') {
    const trimmed = text.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (isRecord(parsed) || Array.isArray(parsed)) return 'json';
      } catch {
        // Fall through to YAML
      }
    }
  }
  return 'yaml';
}

const FAMILY_ALIASES: Record<string, KnownOrchestrationFamily> = {
  specification: 'specification-v3',
  'specification-v1': 'specification-v3',
  'specification-v2': 'specification-v3',
  'specification-v3': 'specification-v3',
  'outline-specification': 'outline-specification-v3',
  'outline-specification-v1': 'outline-specification-v3',
  'outline-specification-v2': 'outline-specification-v3',
  'outline-specification-v3': 'outline-specification-v3',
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
  'compiled-task-brief': 'compiled-task-brief',
  'compiled-task-brief-v1': 'compiled-task-brief',
  'compiled-task-brief-v2': 'compiled-task-brief',
  'task-brief': 'compiled-task-brief',
  task_brief: 'compiled-task-brief',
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
  'semantic-model': 'semantic-model',
  'semantic-model-v1': 'semantic-model',
  'semantic-model-v2': 'semantic-model',
  'semantic-partition': 'semantic-partition',
  'semantic-partition-v1': 'semantic-partition',
  'semantic-partition-v2': 'semantic-partition',
  agenda: 'agenda',
  'agenda-v1': 'agenda',
  sprint: 'sprint',
  'sprint-v1': 'sprint',
  'sprint-entries': 'sprint',
  'sprint-policy': 'sprint',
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

const COPYABLE_FIELD_RE = /^(?:id|path|plan_id|task_plan_id|phase_id|task_id|specification_id|source_spec_id|outline_id|owner_stage_id|producer_module_id|repository_id|origin_node_id|node_id|output_id|stage_id|target_id|machine_id|mirror_slug|accepted_result_id|accepted_result_sha256|digest|target_sha256|product_sha256|lightweight_plan_sha256|sha256|commit|commit_id|head|reviewed_head|implementor_agent_id|[a-z_]+_path)$/;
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

/** Safely parse a YAML or JSON document into a plain record with alias bounds and cycle protection. */
export function parseStructuredContent(
  rawText: string,
  formatHint?: StructuredSourceFormat,
): ParsedYamlResult {
  if (!rawText || !rawText.trim()) {
    return {ok: false, data: null, error: 'Structured content is empty.'};
  }
  const trimmed = rawText.trim();
  const format = formatHint ?? detectStructuredFormat(undefined, trimmed);
  if (format === 'json' || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsedJson = JSON.parse(trimmed);
      if (isRecord(parsedJson)) {
        return {ok: true, data: parsedJson};
      }
      if (Array.isArray(parsedJson)) {
        return {ok: true, data: {items: parsedJson}};
      }
      if (format === 'json') {
        return {ok: false, data: null, error: 'JSON root must be an object or array.'};
      }
    } catch {
      if (format === 'json') {
        return {ok: false, data: null, error: 'JSON could not be parsed cleanly. Switch to Raw JSON to inspect the source.'};
      }
    }
  }
  return parseStructuredYaml(rawText);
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

function unwrapCompiledTaskBrief(data: Record<string, unknown>): Record<string, unknown> | null {
  if (isRecord(data.task_brief)) {
    const inner = data.task_brief;
    if (
      'task_id' in inner ||
      'runtime_context' in inner ||
      'files' in inner ||
      'goal' in inner ||
      'obligations' in inner ||
      'steps' in inner
    ) {
      return inner;
    }
  }
  return null;
}

function isCompiledTaskBriefData(data: Record<string, unknown>): boolean {
  if (unwrapCompiledTaskBrief(data) !== null) return true;
  if ('artifact_type' in data) return false;
  const hasBriefMarker =
    'runtime_context' in data ||
    'accepted_dependencies' in data ||
    'evidence_applicability' in data ||
    'source_flow_context' in data ||
    'compiled_context_metrics' in data ||
    'review_required' in data ||
    (isRecord(data.files) &&
      ('path_base' in data.files || 'read' in data.files || 'write' in data.files || 'forbidden' in data.files));
  if ('task_id' in data && hasBriefMarker) return true;
  if ('task_id' in data && 'plan_id' in data && 'goal' in data && 'steps' in data && !('id' in data)) return true;
  return false;
}

function resolveFamilyAlias(raw: unknown): KnownOrchestrationFamily | null {
  const key = asNonEmptyString(raw)?.toLowerCase();
  if (!key) return null;
  if (FAMILY_ALIASES[key]) return FAMILY_ALIASES[key];
  const normalized = key.replace(/-v\d+$/, '');
  if (normalized !== key && FAMILY_ALIASES[normalized]) {
    return FAMILY_ALIASES[normalized];
  }
  return null;
}

/** Resolve one of the canonical orchestration families (or 'unknown' for safe fallback). */
export function detectOrchestrationFamily(
  data: Record<string, unknown>,
  familyHint?: string,
): OrchestrationArtifactFamily {
  // Prioritize explicit artifact_type before caller hints and structural heuristics.
  const explicitMatch = resolveFamilyAlias(data.artifact_type);
  if (explicitMatch) {
    return explicitMatch;
  }

  const hintMatch = resolveFamilyAlias(familyHint);
  if (hintMatch) {
    return hintMatch;
  }

  // Detect wrapped ({task_brief: ...}) and unwrapped slim v2 compiled-task-briefs
  // strictly BEFORE the phase_id && steps task-v5 heuristic.
  if (isCompiledTaskBriefData(data)) {
    return 'compiled-task-brief';
  }

  // Structural heuristics for partial YAML snippets lacking explicit artifact_type
  if ('business_flow' in data || 'implementation_flow' in data || 'initial_user_purpose' in data) {
    return 'specification-v3';
  }
  if ('stages' in data && ('outcomes' in data || 'boundaries' in data || 'business_flow_outline' in data)) {
    return 'outline-specification-v3';
  }
  if (
    'essential_checks' in data ||
    'stopping_conditions' in data ||
    'optional_diagnostics' in data ||
    ('steps' in data &&
      !('phase_id' in data) &&
      ('source_spec_id' in data || 'scope' in data || 'outcome' in data || ('goal' in data && 'methodology' in data)))
  ) {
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
  if (
    'product_sha256' in data ||
    'knowledge_action' in data ||
    'product_identity' in data ||
    'executor_result' in data
  ) {
    return 'accepted-task-result';
  }
  if ('archive_ready' in data || 'repository_finalization' in data) {
    return 'final-workflow-review';
  }
  if ('partitions' in data || ('nodes' in data && 'relations' in data && 'workspace_id' in data)) {
    return 'semantic-model';
  }
  if ('model_id' in data && 'group' in data && ('nodes' in data || 'relations' in data)) {
    return 'semantic-partition';
  }
  if ('kind' in data && 'resolution' in data) {
    return 'agenda';
  }
  if ('entries' in data && ('sprint_id' in data || 'policy' in data)) {
    return 'sprint';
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
  const effective = family === 'compiled-task-brief' ? (unwrapCompiledTaskBrief(data) ?? data) : data;
  const id =
    asNonEmptyString(effective.id) ??
    (family === 'compiled-task-brief' ? asNonEmptyString(effective.task_id) : null);
  const title =
    asNonEmptyString(effective.title) ??
    asNonEmptyString(effective.name) ??
    asNonEmptyString(effective.goal) ??
    fallbackTitle ??
    id ??
    FAMILY_LABELS[family];

  const artifactType = asNonEmptyString(effective.artifact_type) ?? asNonEmptyString(data.artifact_type);
  const schemaVersion =
    typeof effective.schema_version === 'number' || typeof effective.schema_version === 'string'
      ? effective.schema_version
      : typeof data.schema_version === 'number' || typeof data.schema_version === 'string'
        ? data.schema_version
        : null;

  const status =
    asNonEmptyString(effective.status) ??
    asNonEmptyString(effective.result_state) ??
    asNonEmptyString(effective.verdict) ??
    null;

  const parentRefFields: [string, string][] = [
    ['source_spec_id', 'Spec'],
    ['specification_id', 'Spec'],
    ['plan_id', 'Plan'],
    ['task_plan_id', 'Task Plan'],
    ['phase_id', 'Phase'],
    ['task_id', 'Task'],
    ['project', 'Project'],
    ['component', 'Component'],
  ];
  const parentRefs: {label: string; value: string}[] = [];
  for (const [field, label] of parentRefFields) {
    const val = asNonEmptyString(effective[field]);
    if (val) parentRefs.push({label, value: val});
  }

  const declaredRepos = asStringArray(effective.repository_ids);
  const workspaceRepo =
    !declaredRepos.length && isRecord(effective.workspace) ? asNonEmptyString(effective.workspace.repository_id) : null;

  return {
    id,
    title,
    family,
    familyLabel: FAMILY_LABELS[family],
    artifactType,
    schemaVersion,
    status,
    dateCreated: asNonEmptyString(effective.date_created),
    lastUpdated: asNonEmptyString(effective.last_updated),
    repositoryIds: declaredRepos.length ? declaredRepos : workspaceRepo ? [workspaceRepo] : [],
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
    {id: 'purpose-overview', title: 'Purpose & Context', keys: ['purpose', 'initial_user_purpose', 'version', 'tags', 'execution_workspace', 'component', 'project']},
    {id: 'scope', title: 'Scope & Boundaries', keys: ['scope']},
    {id: 'truth-basis', title: 'Truth Basis', keys: ['truth_basis']},
    {id: 'knowledge', title: 'Knowledge & Authority', keys: ['knowledge_disposition', 'semantic_model_disposition', 'source_knowledge', 'related_handoffs']},
    {id: 'obligations', title: 'Obligations', keys: ['obligations', 'requirement_breakdown']},
    {id: 'context', title: 'Decisions, Questions & Context', keys: ['context']},
    {id: 'flows', title: 'Business & Implementation Flows', keys: ['business_flow', 'implementation_flow']},
  ],
  'outline-specification-v3': [
    {id: 'purpose-outcomes', title: 'Purpose, Outcomes & Boundaries', keys: ['purpose', 'project', 'outcomes', 'boundaries']},
    {id: 'business-flow-outline', title: 'Business Flow Outline', keys: ['business_flow_outline']},
    {id: 'modules', title: 'Modules', keys: ['modules']},
    {id: 'contracts', title: 'Contracts', keys: ['contracts']},
    {id: 'stages', title: 'Stages', keys: ['stages']},
    {id: 'open-questions', title: 'Open Questions', keys: ['open_questions']},
    {id: 'allocations', title: 'Allocated Rules & Skills', keys: ['allocated_rules', 'allocated_skills']},
    {id: 'completion', title: 'Completion & References', keys: ['completion', 'source_knowledge']},
    {id: 'notes', title: 'Notes', keys: ['notes']},
  ],
  'task-plan-v3': [
    {id: 'goal-scope', title: 'Goal, Scope & Methodology', keys: ['goal', 'source_spec_id', 'project', 'scope', 'methodology', 'truth_basis', 'products']},
    {id: 'steps', title: 'Execution Steps', keys: ['steps']},
    {id: 'interfaces', title: 'Interfaces & Context', keys: ['interfaces', 'context', 'related_artifacts']},
    {id: 'checks', title: 'Checks & Stopping Conditions', keys: ['essential_checks', 'optional_diagnostics', 'stopping_conditions']},
    {id: 'outcome', title: 'Retained Outcome & Knowledge', keys: ['outcome', 'knowledge_disposition', 'semantic_model_disposition']},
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
    {id: 'files-interfaces', title: 'Files, Symbols & Interfaces', keys: ['source_files', 'target_files', 'forbidden_files', 'target_symbols', 'interfaces']},
    {id: 'validation', title: 'Validation, Evidence & Completion', keys: ['validation', 'evidence_capability', 'completion_criteria']},
    {id: 'governance', title: 'Methodology, Profile & Acceptance', keys: ['methodology', 'executor_profile', 'acceptance_review', 'handoff_contract', 'allocated_rules', 'allocated_skills']},
  ],
  'compiled-task-brief': [
    {id: 'goal-overview', title: 'Goal & Truth Basis', keys: ['goal', 'plan_id', 'phase_id', 'task_id', 'depends_on', 'source_ids', 'source_node_ids', 'truth_basis']},
    {id: 'steps', title: 'Steps & Completion Criteria', keys: ['steps', 'completion_criteria']},
    {id: 'files-interfaces', title: 'File Scope, Symbols & Interfaces', keys: ['files', 'target_symbols', 'interfaces']},
    {id: 'obligations-decisions', title: 'Obligations & Decisions', keys: ['obligations', 'decisions']},
    {id: 'source-flow-context', title: 'Flowchart Context', keys: ['source_flow_context']},
    {id: 'accepted-dependencies', title: 'Accepted Dependencies', keys: ['accepted_dependencies']},
    {id: 'outline-context', title: 'Outline Context', keys: ['outline_context']},
    {id: 'validation', title: 'Validation & Evidence Capability', keys: ['validation', 'evidence_capability']},
    {id: 'remote-execution', title: 'Remote Execution', keys: ['remote_execution']},
    {id: 'governance', title: 'Methodology, Rules & Runtime', keys: ['methodology', 'allocated_rules', 'executor_profile', 'evidence_applicability', 'workspace', 'runtime_context', 'handoff_contract', 'review_required']},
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
    {id: 'knowledge', title: 'Knowledge Disposition & Action', keys: ['knowledge_disposition', 'knowledge_action', 'semantic_model_disposition']},
  ],
  'final-workflow-review': [
    {id: 'verdict', title: 'Final Verdict & Readiness', keys: ['plan_id', 'specification_id', 'archive_ready', 'reasons', 'plan_identity', 'candidate_identity', 'target_sha256', 'stage_binding']},
    {id: 'coverage-tests', title: 'Coverage & Test Outcomes', keys: ['coverage', 'test_outcomes']},
    {id: 'accepted', title: 'Accepted Results & Reviews', keys: ['accepted_results', 'accepted_reviews']},
    {id: 'closure', title: 'Defects, Knowledge & Finalization', keys: ['unresolved_material_defects', 'knowledge_disposition', 'semantic_model_disposition', 'knowledge_return', 'repository_finalization']},
  ],
  'semantic-model': [
    {id: 'semantic-summary', title: 'Model Overview & Basis', keys: ['summary', 'scope', 'relations_present', 'basis', 'authority_sources', 'open_questions']},
    {id: 'semantic-partitions', title: 'Partitions', keys: ['partitions']},
    {id: 'semantic-graph', title: 'Nodes & Relations', keys: ['nodes', 'relations']},
  ],
  'semantic-partition': [
    {id: 'partition-scope', title: 'Partition Scope', keys: ['model_id', 'group']},
    {id: 'semantic-graph', title: 'Nodes & Relations', keys: ['nodes', 'relations']},
  ],
  agenda: [
    {id: 'planning-record', title: 'Agenda Details & Resolution', keys: ['kind', 'description', 'tags', 'resolution', 'links']},
  ],
  sprint: [
    {id: 'planning-record', title: 'Sprint Policy & Entries', keys: ['sprint_id', 'description', 'policy', 'entries', 'tags', 'resolution', 'links']},
  ],
};

/** Build ordered typed sections for canonical orchestration artifact families plus safe fallback for extra/unknown keys. */
export function buildStructuredSections(
  data: Record<string, unknown>,
  family: OrchestrationArtifactFamily,
): StructuredSectionModel[] {
  const unwrapped = family === 'compiled-task-brief' ? unwrapCompiledTaskBrief(data) : null;
  const effective = unwrapped ?? data;
  const sections: StructuredSectionModel[] = [];
  const consumed = new Set<string>(HEADER_CONSUMED_KEYS);

  if (family !== 'unknown') {
    for (const blueprint of FAMILY_SECTION_BLUEPRINTS[family]) {
      const fields: StructuredFieldEntry[] = [];
      for (const key of blueprint.keys) {
        if (Object.prototype.hasOwnProperty.call(effective, key) && effective[key] !== undefined) {
          consumed.add(key);
          fields.push({key, label: formatFieldLabel(key), value: effective[key]});
        }
      }
      if (fields.length > 0) {
        sections.push({id: blueprint.id, title: blueprint.title, fields});
      }
    }
  }

  const remaining: StructuredFieldEntry[] = [];
  for (const [key, value] of Object.entries(effective)) {
    if (consumed.has(key) || key.startsWith('__') || value === undefined) continue;
    remaining.push({key, label: formatFieldLabel(key), value});
  }
  if (unwrapped) {
    for (const [key, value] of Object.entries(data)) {
      if (key === 'task_brief' || consumed.has(key) || key.startsWith('__') || value === undefined) continue;
      remaining.push({key, label: formatFieldLabel(key), value});
    }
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
  'notes',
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
    /(?:^tags$|^repository_ids$|^depends_on$|_ids$|^target_symbols$|^proves$|^allocated_rules$|^allocated_skills$|^skills$|^permitted_actions$)/.test(key)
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
  const nextAncestors = [...ancestors, flow];
  return (
    <GraphicInlineFlowVisual
      flow={flow}
      renderValue={(val, key) => (
        <StructuredValue value={val} fieldKey={key} depth={depth + 1} ancestors={nextAncestors} />
      )}
    />
  );
}

function SourceFlowContextCard({
  record,
  depth,
  ancestors,
}: {
  record: Record<string, unknown>;
  depth: number;
  ancestors: readonly unknown[];
}) {
  const specId = asNonEmptyString(record.specification_id);
  const roleVal = asNonEmptyString(record.role);
  const selectedNodes = asStringArray(record.selected_node_ids);
  const hasFlowGraph = Array.isArray(record.nodes) && record.nodes.length > 0;
  const flowSubset: Record<string, unknown> = {
    nodes: Array.isArray(record.nodes) ? record.nodes : [],
    relations: Array.isArray(record.relations) ? record.relations : [],
  };

  const orderedSubFields: StructuredFieldEntry[] = [];
  const subKeys = ['business_targets', 'target_gaps', 'upstream_contracts', 'source_basis'] as const;
  const handled = new Set<string>(['specification_id', 'role', 'selected_node_ids', 'nodes', 'relations', ...subKeys]);
  for (const key of subKeys) {
    const val = record[key];
    if (val !== undefined && (!Array.isArray(val) || val.length > 0)) {
      orderedSubFields.push({key, label: formatFieldLabel(key), value: val});
    }
  }
  for (const [key, val] of Object.entries(record)) {
    if (handled.has(key) || key.startsWith('__') || val === undefined) continue;
    orderedSubFields.push({key, label: formatFieldLabel(key), value: val});
  }

  return (
    <div className="structured-item-card" data-component="source-flow-context-card">
      {(specId || roleVal || selectedNodes.length > 0) && (
        <div className="structured-item-head">
          {specId && <Copyable value={specId} className="mono" label="Copy specification ID" />}
          {roleVal && <Badge tone={statusTone(roleVal)}>{roleVal}</Badge>}
          {selectedNodes.map(nodeId => (
            <Chip key={nodeId} mono>
              {nodeId}
            </Chip>
          ))}
        </div>
      )}
      {hasFlowGraph && <FlowSummaryView flow={flowSubset} depth={depth + 1} ancestors={ancestors} />}
      {orderedSubFields.length > 0 && (
        <div className="structured-subblock-wrap">
          <StructuredFieldStack
            entries={orderedSubFields}
            depth={depth + 1}
            ancestors={ancestors}
            tileClassName="structured-inline-tiles"
          />
        </div>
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
      const isTagList = isTagListKey(fieldKey);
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

    if (
      fieldKey !== 'steps' &&
      fieldKey !== 'stages' &&
      fieldKey !== 'business_flow_outline' &&
      fieldKey !== 'modules' &&
      fieldKey !== 'contracts' &&
      fieldKey !== 'phase_index' &&
      fieldKey !== 'task_index' &&
      fieldKey !== 'findings' &&
      fieldKey !== 'obligations' &&
      fieldKey !== 'decisions' &&
      fieldKey !== 'source_flow_context' &&
      fieldKey !== 'accepted_dependencies' &&
      detectHomogeneousTable(value)
    ) {
      return (
        <SmartDataGridVisual
          items={value}
          formatLabel={formatFieldLabel}
          caption={fieldKey ? formatFieldLabel(fieldKey) : 'Structured records'}
        />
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
    if (
      fieldKey === 'scope' ||
      (fieldKey === 'files' &&
        ('path_base' in value || 'read' in value || 'write' in value || 'forbidden' in value))
    ) {
      return (
        <ScopeBoundariesVisual
          scope={value}
          renderValue={(v, k) => <StructuredValue value={v} fieldKey={k} depth={depth + 1} ancestors={nextAncestors} />}
          formatLabel={formatFieldLabel}
        />
      );
    }
    if (fieldKey === 'execution_workspace') {
      return (
        <PurposeOverviewVisual
          executionWorkspace={value}
          renderValue={(v, k) => <StructuredValue value={v} fieldKey={k} depth={depth + 1} ancestors={nextAncestors} />}
        />
      );
    }
    if (
      fieldKey === 'source_flow_context' ||
      ('specification_id' in value &&
        ('business_targets' in value || 'target_gaps' in value || 'upstream_contracts' in value))
    ) {
      return <SourceFlowContextCard record={value} depth={depth} ancestors={nextAncestors} />;
    }
    if (
      (fieldKey === 'business_flow' ||
        fieldKey === 'implementation_flow' ||
        (Array.isArray(value.nodes) && Array.isArray(value.relations))) &&
      Array.isArray(value.nodes)
    ) {
      return <FlowSummaryView flow={value} depth={depth} ancestors={ancestors} />;
    }
    if (isMetricCountRecord(value)) {
      return <MetricGaugeVisual record={value} formatLabel={formatFieldLabel} />;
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
  if (/scope/.test(sectionId)) return ShieldAlert;
  if (/obligations|checks|validation|risks|allocations/.test(sectionId)) return ListChecks;
  if (/truth/.test(sectionId)) return GitCompareArrows;
  if (/context|decision|verdict|authority|findings|review|contract/.test(sectionId)) return Scale;
  if (/flow|phase|stage|task|step|interface/.test(sectionId)) return Network;
  if (/knowledge|notes/.test(sectionId)) return BookOpen;
  if (/execution|profile|outcome|evidence|change/.test(sectionId)) return Cpu;
  return Layers;
}

function sectionItemCount(section: StructuredSectionModel): number {
  return section.fields.reduce((acc, f) => {
    if (Array.isArray(f.value)) return acc + f.value.length;
    if (isRecord(f.value) && Array.isArray(f.value.nodes)) return acc + f.value.nodes.length;
    return acc + 1;
  }, 0);
}

function renderGraphicSection(
  section: StructuredSectionModel,
  family: OrchestrationArtifactFamily,
  header: ArtifactHeaderModel,
  renderValue: (value: unknown, fieldKey?: string) => ReactNode,
): ReactNode | null {
  if (
    section.id === 'purpose-overview' ||
    (family === 'outline-specification-v3' && section.id === 'purpose-outcomes')
  ) {
    const handled = new Set([
      'purpose',
      'initial_user_purpose',
      'version',
      'tags',
      'execution_workspace',
      'component',
      'project',
    ]);
    const findVal = (key: string) => section.fields.find(f => f.key === key)?.value;
    const extraFields = section.fields.filter(f => !handled.has(f.key));
    return (
      <PurposeOverviewVisual
        purpose={findVal('purpose')}
        initialPurpose={findVal('initial_user_purpose')}
        version={findVal('version')}
        tags={findVal('tags')}
        executionWorkspace={findVal('execution_workspace')}
        extraFields={extraFields}
        renderValue={renderValue}
      />
    );
  }
  if (section.id === 'knowledge' && family === 'specification-v3') {
    const handled = new Set(['knowledge_disposition', 'semantic_model_disposition', 'source_knowledge', 'related_handoffs']);
    const findVal = (key: string) => section.fields.find(f => f.key === key)?.value;
    const extraFields = section.fields.filter(f => !handled.has(f.key));
    return (
      <KnowledgeAuthorityVisual
        disposition={findVal('knowledge_disposition')}
        semanticDisposition={findVal('semantic_model_disposition')}
        sourceKnowledge={findVal('source_knowledge')}
        relatedHandoffs={findVal('related_handoffs')}
        extraFields={extraFields}
        renderValue={renderValue}
        formatLabel={formatFieldLabel}
      />
    );
  }
  if (section.id === 'stages' && family === 'outline-specification-v3') {
    const stagesVal = section.fields.find(f => f.key === 'stages')?.value;
    if (Array.isArray(stagesVal)) {
      return (
        <GraphicPipelineVisual
          kind="stage"
          items={stagesVal}
          extraFields={section.fields.filter(f => f.key !== 'stages')}
          renderValue={renderValue}
          formatLabel={formatFieldLabel}
        />
      );
    }
  }
  if (section.id === 'phases' && family === 'plan-v2') {
    const phasesVal = section.fields.find(f => f.key === 'phase_index')?.value;
    const depField = section.fields.find(f => f.key === 'dependency_graph');
    if (Array.isArray(phasesVal)) {
      return (
        <GraphicPipelineVisual
          kind="phase"
          items={phasesVal}
          summaryFields={depField ? [depField] : []}
          extraFields={section.fields.filter(f => f.key !== 'phase_index' && f.key !== 'dependency_graph')}
          renderValue={renderValue}
          formatLabel={formatFieldLabel}
        />
      );
    }
  }
  if (section.id === 'tasks' && family === 'phase-v3') {
    const tasksVal = section.fields.find(f => f.key === 'task_index')?.value;
    if (Array.isArray(tasksVal)) {
      return (
        <GraphicPipelineVisual
          kind="task"
          items={tasksVal}
          extraFields={section.fields.filter(f => f.key !== 'task_index')}
          renderValue={renderValue}
          formatLabel={formatFieldLabel}
        />
      );
    }
  }
  if (section.id === 'steps' && (family === 'task-v5' || family === 'task-plan-v3' || family === 'compiled-task-brief')) {
    const stepsVal = section.fields.find(f => f.key === 'steps')?.value;
    if (Array.isArray(stepsVal)) {
      return (
        <GraphicPipelineVisual
          kind="step"
          items={stepsVal}
          extraFields={section.fields.filter(f => f.key !== 'steps')}
          renderValue={renderValue}
          formatLabel={formatFieldLabel}
        />
      );
    }
  }
  if (section.id === 'files-interfaces' && family === 'task-v5') {
    return <InterfaceDataflowVisual fields={section.fields} renderValue={renderValue} />;
  }
  if (
    (family === 'task-plan-v3' && section.id === 'checks') ||
    (family === 'plan-v2' && section.id === 'risks-validation')
  ) {
    return <VerificationGuardrailsVisual fields={section.fields} renderValue={renderValue} />;
  }
  if (family === 'implementation-review' && (section.id === 'findings' || section.id === 'observations')) {
    return (
      <ReviewScorecardVisual
        mode="implementation"
        verdict={section.id === 'findings' ? header.status : null}
        fields={section.fields}
        renderValue={renderValue}
        formatLabel={formatFieldLabel}
      />
    );
  }
  if (
    family === 'final-workflow-review' &&
    (section.id === 'verdict' || section.id === 'coverage-tests' || section.id === 'accepted')
  ) {
    return (
      <ReviewScorecardVisual
        mode="final"
        verdict={section.id === 'verdict' ? header.status : null}
        fields={section.fields}
        renderValue={renderValue}
        formatLabel={formatFieldLabel}
      />
    );
  }
  if (
    family === 'executor-result' &&
    (section.id === 'changes' || section.id === 'validation' || section.id === 'blockers' || section.id === 'knowledge')
  ) {
    return <ExecutionOutcomeVisual mode="executor" fields={section.fields} renderValue={renderValue} />;
  }
  if (
    family === 'accepted-task-result' &&
    (section.id === 'evidence' || section.id === 'validation' || section.id === 'knowledge')
  ) {
    return <ExecutionOutcomeVisual mode="accepted" fields={section.fields} renderValue={renderValue} />;
  }
  if (family === 'task-plan-v3' && section.id === 'outcome') {
    return <ExecutionOutcomeVisual mode="outcome" fields={section.fields} renderValue={renderValue} />;
  }
  if (
    (family === 'semantic-model' || family === 'semantic-partition') &&
    (section.id === 'semantic-summary' ||
      section.id === 'semantic-partitions' ||
      section.id === 'partition-scope' ||
      section.id === 'semantic-graph')
  ) {
    return (
      <SemanticModelSummaryVisual
        sectionId={section.id}
        fields={section.fields}
        renderValue={renderValue}
        formatLabel={formatFieldLabel}
      />
    );
  }
  if ((family === 'agenda' || family === 'sprint') && section.id === 'planning-record') {
    return (
      <PlanningRecordVisual
        family={family}
        status={header.status}
        fields={section.fields}
        renderValue={renderValue}
        formatLabel={formatFieldLabel}
      />
    );
  }
  return null;
}

export function StructuredYamlView({
  data: providedData,
  rawYaml,
  sourceFormat,
  family: familyHint,
  title: fallbackTitle,
  showRawToggle = false,
  defaultView = 'structured',
  excludeSectionIds,
  className = '',
}: StructuredYamlViewProps) {
  const [viewMode, setViewMode] = useState<'structured' | 'raw'>(defaultView);

  const resolvedFormat: StructuredSourceFormat =
    sourceFormat ?? (rawYaml !== undefined ? detectStructuredFormat(fallbackTitle, rawYaml) : 'yaml');

  const parsed: ParsedYamlResult = providedData
    ? {ok: true, data: providedData}
    : rawYaml !== undefined
      ? parseStructuredContent(rawYaml, resolvedFormat)
      : {ok: false, data: null, error: 'No structured content provided.'};

  const canToggleRaw = showRawToggle && rawYaml !== undefined;
  const rawLabel = resolvedFormat === 'json' ? 'Raw JSON' : 'Raw YAML';

  if (!parsed.ok || !parsed.data) {
    return (
      <section
        className={`structured-yaml-view is-error${className ? ' ' + className : ''}`}
        aria-label={resolvedFormat === 'json' ? 'Structured JSON view' : 'Structured YAML view'}
      >
        <div role="alert" className="warning structured-yaml-alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{parsed.error ?? 'Unable to render structured content.'}</span>
        </div>
        {rawYaml !== undefined && (
          <pre className="structured-yaml-raw">{rawYaml}</pre>
        )}
      </section>
    );
  }

  const family = detectOrchestrationFamily(parsed.data, familyHint);
  const header = extractArtifactHeader(parsed.data, family, fallbackTitle);
  const displayFamilyLabel = family === 'unknown' && resolvedFormat === 'json' ? 'Structured JSON' : header.familyLabel;
  const allSections = buildStructuredSections(parsed.data, family);
  const sections = excludeSectionIds?.length
    ? allSections.filter(section => !excludeSectionIds.includes(section.id))
    : allSections;
  const unwrappedBrief = family === 'compiled-task-brief' ? unwrapCompiledTaskBrief(parsed.data) : null;
  const rootAncestors: readonly unknown[] = unwrappedBrief ? [parsed.data, unwrappedBrief] : [parsed.data];
  const renderRootValue = (val: unknown, key?: string) => (
    <StructuredValue value={val} fieldKey={key} depth={0} ancestors={rootAncestors} />
  );
  const sectionSummaries = sections.map(s => ({id: s.id, title: s.title, count: sectionItemCount(s)}));

  return (
    <section
      className={`structured-yaml-view${className ? ' ' + className : ''}`}
      aria-label={`${displayFamilyLabel} structured view`}
      data-artifact-family={family}
      data-source-format={resolvedFormat}
    >
      <header className="structured-yaml-header">
        <div className="structured-yaml-title-block">
          <div className="structured-yaml-badges">
            <Badge tone="blue">
              <Layers size={11} aria-hidden="true" />
              {displayFamilyLabel}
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
          <div className="segmented" role="group" aria-label="Structured display mode">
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
              <Code2 size={13} aria-hidden="true" /> {rawLabel}
            </button>
          </div>
        )}
      </header>

      {viewMode !== 'raw' && (
        <ArtifactLineageRibbon
          parentRefs={header.parentRefs}
          repositoryIds={header.repositoryIds}
          sections={sectionSummaries}
        />
      )}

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
            const graphicNode = renderGraphicSection(section, family, header, renderRootValue);
            const singleField = section.fields.length === 1 ? section.fields[0] : null;
            const isSingleGraphic =
              singleField !== null &&
              SINGLE_FIELD_GRAPHIC_KEYS.has(singleField.key) &&
              singleField.value !== null &&
              typeof singleField.value === 'object';
            const isGraphicSection = graphicNode !== null || isSingleGraphic;
            return (
              <article
                key={section.id}
                className={`structured-yaml-section${isGraphicSection ? ' is-graphic-section' : ''}`}
                data-section-id={section.id}
              >
                <h4 className="structured-section-heading">
                  <span className="structured-section-title-group">
                    <SectionIcon size={15} aria-hidden="true" />
                    <span>{section.title}</span>
                  </span>
                  {!isGraphicSection && section.fields.length > 1 && <Chip mono>{section.fields.length}</Chip>}
                </h4>
                {graphicNode ? (
                  graphicNode
                ) : isSingleGraphic ? (
                  renderRootValue(singleField.value, singleField.key)
                ) : (
                  <StructuredFieldStack
                    entries={section.fields}
                    depth={0}
                    ancestors={rootAncestors}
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
