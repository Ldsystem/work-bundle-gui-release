import { createHash } from 'node:crypto';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { pythonVersion } from './toolchain.ts';
import { safeRead } from './safe-read.ts';
import { boundedCommand, repositoryEnvironment, type RepositorySpawner } from './repository-git.ts';
import type {
  Artifact,
  BindingLifecycleStatus,
  CheckoutPresence,
  Diagnostic,
  LifecycleStage,
  OwnershipState,
  PlanExecutionStatusEntry,
  PlanExecutionStatusSnapshot,
  Relationship,
  SpecLifecycleSummary,
  StageCounts,
  TaskExecutionBinding,
  TaskRuntimeState,
  TaskRuntimeStateBasis,
  TaskRuntimeStateValue,
  WorkspaceAttentionItem,
  WorkspaceAttentionSummary,
  WorkspaceRecentOutcome,
} from '../shared/contracts.ts';

export const PLAN_EXECUTION_STATUS_SCHEMA = 'references/plan-execution-status-v1.schema.json';

export interface PlanExecutionStatusContext {
  toolkit: string;
  workspaceRoot: string;
  configRoot: string;
  workspaceId: string;
  planId?: string;
  state?: 'active' | 'archived';
}

export type PlanExecutionStatusReader = (
  context: PlanExecutionStatusContext,
  signal?: AbortSignal,
) => Promise<PlanExecutionStatusSnapshot>;

export interface PlanIndexSummaryHint {
  planId: string;
  sourceSpecId: string;
  planStatus: string | null;
  lastUpdated: string | null;
  stageCounts: StageCounts;
  hasReviews: boolean;
  finalAccepted: boolean;
}

export interface BuildSpecLifecyclesOptions {
  executionStatus?: PlanExecutionStatusSnapshot;
  blockingQuestionsByPath?: ReadonlyMap<string, number>;
  planIndexHints?: ReadonlyMap<string, PlanIndexSummaryHint>;
  recordKeysByPath?: ReadonlyMap<string, string>;
}

export interface BuildWorkspaceAttentionInput {
  lifecycles: readonly SpecLifecycleSummary[];
  taskPlans?: readonly Artifact[];
  recentOutcomes?: readonly WorkspaceRecentOutcome[];
  recordKeysByPath?: ReadonlyMap<string, string>;
  basis: 'summary' | 'overview' | 'detail';
}

interface RawPlanExecutionStatus {
  schema_version: 1;
  workspace_id: string;
  observed_at: string;
  plans: Array<{
    plan_id: string;
    state: 'active' | 'archived';
    plan_status: 'draft' | 'verified' | 'superseded';
    source_spec_id: string;
    spec_status: 'draft' | 'verified' | 'superseded' | 'missing';
    spec_state: 'active' | 'archived' | 'missing';
    lifecycle_stage: LifecycleStage;
    blocking_open_questions: number;
    stage_counts: {
      total: number;
      planned: number;
      in_progress: number;
      completed: number;
      blocked: number;
      accepted: number;
    };
    active_phase_id: string | null;
    active_task_id: string | null;
    bindings: Array<{
      task_id: string;
      phase_id?: string | null;
      execution_id: string;
      repository_id: string;
      ownership_state: OwnershipState;
      current_owner: string | null;
      checkout_presence: CheckoutPresence;
      lifecycle_status: BindingLifecycleStatus;
    }>;
    task_states?: Record<
      string,
      {
        state: TaskRuntimeStateValue;
        basis: TaskRuntimeStateBasis;
        updated_at?: string;
        owner?: string;
        note?: string;
      }
    >;
    amendment_divergence: boolean | null;
  }>;
  diagnostics: Array<{
    code: string;
    plan_id?: string | null;
    path?: string;
  }>;
}

const compiledStatusSchemas = new Map<string, { basis: string; validate: (value: unknown) => boolean }>();

async function statusSchemaValidator(toolkit: string): Promise<(value: unknown) => boolean> {
  const raw = await safeRead(toolkit, PLAN_EXECUTION_STATUS_SCHEMA);
  const basis = createHash('sha256').update(raw).digest('hex');
  const cached = compiledStatusSchemas.get(toolkit);
  if (cached?.basis === basis) return cached.validate;
  const schema = JSON.parse(raw);
  const ajv = new (Ajv2020 as unknown as new (options: unknown) => any)({ strict: false, allErrors: false });
  (addFormats as unknown as (ajv: any) => void)(ajv);
  const validate = ajv.compile(schema) as (value: unknown) => boolean;
  compiledStatusSchemas.delete(toolkit);
  compiledStatusSchemas.set(toolkit, { basis, validate });
  if (compiledStatusSchemas.size > 32) {
    compiledStatusSchemas.delete(compiledStatusSchemas.keys().next().value!);
  }
  return validate;
}

export function emptyStageCounts(): StageCounts {
  return { total: 0, planned: 0, inProgress: 0, completed: 0, blocked: 0, accepted: 0 };
}

export function unavailableExecutionStatus(reason: string): PlanExecutionStatusSnapshot {
  return { state: 'unavailable', reason, plans: [], diagnostics: [] };
}

export async function validatePlanExecutionStatus(
  value: unknown,
  context: PlanExecutionStatusContext,
): Promise<PlanExecutionStatusSnapshot> {
  const validate = await statusSchemaValidator(context.toolkit);
  if (!validate(value)) throw new Error('PLAN_EXECUTION_STATUS_INVALID');
  const raw = value as RawPlanExecutionStatus;
  if (raw.workspace_id !== context.workspaceId) throw new Error('PLAN_EXECUTION_STATUS_INVALID');

  const seenPlanIds = new Set<string>();
  const plans: PlanExecutionStatusEntry[] = [];
  for (const plan of raw.plans) {
    if (seenPlanIds.has(plan.plan_id)) throw new Error('PLAN_EXECUTION_STATUS_INVALID');
    seenPlanIds.add(plan.plan_id);
    const c = plan.stage_counts;
    if (c.total !== c.planned + c.in_progress + c.completed + c.blocked + c.accepted) {
      throw new Error('PLAN_EXECUTION_STATUS_INVALID');
    }
    plans.push({
      planId: plan.plan_id,
      state: plan.state,
      planStatus: plan.plan_status,
      sourceSpecId: plan.source_spec_id,
      specStatus: plan.spec_status,
      specState: plan.spec_state,
      lifecycleStage: plan.lifecycle_stage,
      blockingOpenQuestions: plan.blocking_open_questions,
      stageCounts: {
        total: c.total,
        planned: c.planned,
        inProgress: c.in_progress,
        completed: c.completed,
        blocked: c.blocked,
        accepted: c.accepted,
      },
      activePhaseId: plan.active_phase_id,
      activeTaskId: plan.active_task_id,
      bindings: plan.bindings.map(binding => ({
        taskId: binding.task_id,
        ...(binding.phase_id !== undefined ? { phaseId: binding.phase_id } : {}),
        executionId: binding.execution_id,
        repositoryId: binding.repository_id,
        ownershipState: binding.ownership_state,
        currentOwner: binding.current_owner,
        checkoutPresence: binding.checkout_presence,
        lifecycleStatus: binding.lifecycle_status,
      })),
      ...(plan.task_states
        ? {
            taskStates: Object.fromEntries(
              Object.entries(plan.task_states).map(([taskId, stateEntry]): [string, TaskRuntimeState] => [
                taskId,
                {
                  state: stateEntry.state,
                  basis: stateEntry.basis,
                  ...(stateEntry.updated_at ? { updatedAt: stateEntry.updated_at } : {}),
                  ...(stateEntry.owner ? { owner: stateEntry.owner } : {}),
                  ...(stateEntry.note ? { note: stateEntry.note } : {}),
                },
              ]),
            ),
          }
        : {}),
      amendmentDivergence: plan.amendment_divergence,
    });
  }

  const diagnostics: Diagnostic[] = raw.diagnostics.slice(0, 128).map(entry => ({
    code: entry.code,
    message: entry.code,
    ...(entry.plan_id ? { source: entry.plan_id } : entry.path ? { source: entry.path } : {}),
  }));

  return {
    state: 'available',
    observedAt: raw.observed_at,
    plans,
    diagnostics,
  };
}

export async function readPlanExecutionStatusWith(
  context: PlanExecutionStatusContext,
  signal?: AbortSignal,
  spawn?: RepositorySpawner,
): Promise<PlanExecutionStatusSnapshot> {
  if (signal?.aborted) return unavailableExecutionStatus('PLAN_EXECUTION_STATUS_CANCELLED');
  try {
    try {
      await safeRead(context.toolkit, PLAN_EXECUTION_STATUS_SCHEMA);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return unavailableExecutionStatus('PLAN_EXECUTION_STATUS_UNSUPPORTED');
      }
      throw error;
    }
    const args = [
      'run',
      '--python',
      pythonVersion(),
      '--script',
      join(context.toolkit, 'scripts/orch.py'),
      'plan-execution-status',
      '--workspace-root',
      context.workspaceRoot,
      '--config-root',
      context.configRoot,
    ];
    if (context.planId) args.push('--plan-id', context.planId);
    if (context.state) args.push('--state', context.state);

    const bytes = await boundedCommand('uv', args, {
      cwd: context.workspaceRoot,
      signal,
      spawn,
      maxBytes: 4 * 1024 * 1024,
      timeoutMs: 15000,
      env: {
        ...repositoryEnvironment(),
        WB_CONFIG_ROOT: context.configRoot,
        WORK_BUNDLE_INVOCATION_LOG: '0',
      },
    });
    const parsed = JSON.parse(bytes.toString('utf8'));
    return await validatePlanExecutionStatus(parsed, context);
  } catch {
    return unavailableExecutionStatus(
      signal?.aborted ? 'PLAN_EXECUTION_STATUS_CANCELLED' : 'PLAN_EXECUTION_STATUS_UNAVAILABLE',
    );
  }
}

export const readPlanExecutionStatus: PlanExecutionStatusReader = async (context, signal) =>
  readPlanExecutionStatusWith(context, signal);

function collectFlowNodeQuestions(flow: unknown): unknown[] {
  if (!flow || typeof flow !== 'object' || Array.isArray(flow)) return [];
  const nodes = (flow as Record<string, unknown>).nodes;
  if (!Array.isArray(nodes)) return [];
  const out: unknown[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
    const ctx = (node as Record<string, unknown>).context;
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) continue;
    const questions = (ctx as Record<string, unknown>).questions;
    if (Array.isArray(questions)) out.push(...questions);
  }
  return out;
}

export function countBlockingOpenQuestions(data: Record<string, unknown> | undefined): number {
  if (!data || typeof data !== 'object') return 0;
  const ctx = data.context;
  const rootContextQuestions =
    ctx && typeof ctx === 'object' && !Array.isArray(ctx) && Array.isArray((ctx as Record<string, unknown>).questions)
      ? ((ctx as Record<string, unknown>).questions as unknown[])
      : [];
  const rootOpenQuestions = Array.isArray(data.open_questions) ? (data.open_questions as unknown[]) : [];
  const questions = [
    ...rootContextQuestions,
    ...rootOpenQuestions,
    ...collectFlowNodeQuestions(data.business_flow),
    ...collectFlowNodeQuestions(data.implementation_flow),
  ];
  if (!questions.length) return 0;
  let count = 0;
  const seenIds = new Set<string>();
  for (const item of questions) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const row = item as Record<string, unknown>;
      const idKey = typeof row.id === 'string' ? row.id.trim().toUpperCase() : '';
      if (idKey) {
        if (seenIds.has(idKey)) continue;
        seenIds.add(idKey);
      }
      const status = typeof row.status === 'string' ? row.status.trim().toLowerCase() : '';
      const hasResolution =
        typeof row.resolution === 'string' ? row.resolution.trim().length > 0 : Boolean(row.resolution);
      const resolved =
        row.resolved === true ||
        hasResolution ||
        status === 'resolved' ||
        status === 'answered' ||
        status === 'closed';
      const blocking = row.blocking !== false;
      if (!resolved && blocking) count++;
    } else if (typeof item === 'string' && item.trim().length > 0) {
      count++;
    }
  }
  return count;
}

function humanizeToken(value: string): string {
  const words = value.replace(/[_-]+/g, ' ').trim();
  if (!words) return value;
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function formatBindingSummary(binding: TaskExecutionBinding | null | undefined): string | null {
  if (!binding) return null;
  const parts: string[] = [humanizeToken(binding.ownershipState)];
  if (binding.repositoryId) parts.push(binding.repositoryId);
  if (binding.currentOwner) parts.push(binding.currentOwner);
  if (binding.checkoutPresence !== 'unknown') {
    parts.push(`checkout ${binding.checkoutPresence.replace(/[_-]+/g, ' ').trim().toLowerCase()}`);
  }
  if (binding.lifecycleStatus !== 'unknown' && binding.lifecycleStatus !== 'active') {
    parts.push(binding.lifecycleStatus.replace(/[_-]+/g, ' ').trim().toLowerCase());
  }
  return parts.join(' · ');
}

function artifactStamp(artifact: Artifact): string {
  const data = artifact.data;
  for (const key of ['accepted_at', 'last_updated', 'date_created']) {
    const val = data[key];
    if (typeof val === 'string' && val.length > 0) return val;
  }
  return '';
}

function latestBy<T extends Artifact>(items: readonly T[], keyOf: (item: T) => string | null): Map<string, T> {
  const chosen = new Map<string, { stamp: string; path: string; item: T }>();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    const stamp = artifactStamp(item);
    const prev = chosen.get(key);
    if (!prev || stamp > prev.stamp || (stamp === prev.stamp && item.path > prev.path)) {
      chosen.set(key, { stamp, path: item.path, item });
    }
  }
  const out = new Map<string, T>();
  for (const [key, entry] of chosen) out.set(key, entry.item);
  return out;
}

function activeOwnerFromBindings(bindings: readonly TaskExecutionBinding[]): string | null {
  for (const binding of bindings) {
    if (
      binding.currentOwner &&
      ['active', 'repair_owned', 'rereview_owned', 'releasable'].includes(binding.ownershipState)
    ) {
      return binding.currentOwner;
    }
  }
  for (const binding of bindings) {
    if (binding.currentOwner) return binding.currentOwner;
  }
  return null;
}

function activeOwnerFromTaskStates(plan: PlanExecutionStatusEntry): string | null {
  const states = plan.taskStates;
  if (!states) return null;
  if (plan.activeTaskId && states[plan.activeTaskId]?.owner) {
    return states[plan.activeTaskId].owner ?? null;
  }
  for (const entry of Object.values(states)) {
    if (entry.owner && (entry.state === 'in_progress' || entry.state === 'blocked')) {
      return entry.owner;
    }
  }
  return null;
}

const STAGE_PRIORITY: Record<LifecycleStage, number> = {
  blocked: 0,
  reviewing: 1,
  executing: 2,
  settled: 3,
  drafting: 4,
  accepted: 5,
  archived: 6,
};

const SUPERSEDED_STATUS_RE = /^(superseded|deprecated|retired|obsolete)$/i;
const TERMINAL_TASK_PLAN_STATUS_RE =
  /^(completed|complete|stopped|superseded|archived|cancelled|canceled|abandoned|closed|deprecated|retired|obsolete)$/i;

function isSupersededStatus(status: string | null | undefined): boolean {
  return SUPERSEDED_STATUS_RE.test((status ?? '').trim());
}

function isTerminalTaskPlanStatus(status: string | null | undefined): boolean {
  return TERMINAL_TASK_PLAN_STATUS_RE.test((status ?? '').trim());
}

function selectPreferredPlanEntry(entries: readonly PlanExecutionStatusEntry[]): PlanExecutionStatusEntry | undefined {
  if (!entries.length) return undefined;
  return [...entries].sort((a, b) => {
    const supDiff = Number(isSupersededStatus(a.planStatus)) - Number(isSupersededStatus(b.planStatus));
    if (supDiff !== 0) return supDiff;
    if (a.state !== b.state) return a.state === 'active' ? -1 : 1;
    const stageDiff = STAGE_PRIORITY[a.lifecycleStage] - STAGE_PRIORITY[b.lifecycleStage];
    if (stageDiff !== 0) return stageDiff;
    return a.planId.localeCompare(b.planId);
  })[0];
}

function selectPreferredPlanArtifact(plans: readonly Artifact[]): Artifact | undefined {
  if (!plans.length) return undefined;
  return [...plans].sort((a, b) => {
    const supDiff = Number(isSupersededStatus(a.status)) - Number(isSupersededStatus(b.status));
    if (supDiff !== 0) return supDiff;
    if (a.lifecycle !== b.lifecycle) return a.lifecycle === 'active' ? -1 : 1;
    return artifactStamp(b).localeCompare(artifactStamp(a)) || a.id.localeCompare(b.id);
  })[0];
}

export function buildSpecLifecycles(
  artifacts: readonly Artifact[],
  _relationships: readonly Relationship[] = [],
  options: BuildSpecLifecyclesOptions = {},
): SpecLifecycleSummary[] {
  const specs = artifacts.filter(
    a => a.family === 'specification' || a.family === 'outline-specification',
  );
  if (!specs.length) return [];

  const plansBySpec = new Map<string, Artifact[]>();
  const phasesByPlan = new Map<string, Artifact[]>();
  const tasksByPlan = new Map<string, Artifact[]>();
  const resultsByPlan = new Map<string, Artifact[]>();
  const reviewsByPlan = new Map<string, Artifact[]>();
  const acceptedByPlan = new Map<string, Artifact[]>();
  const finalsByPlan = new Map<string, Artifact[]>();

  const pushTo = (map: Map<string, Artifact[]>, key: unknown, item: Artifact) => {
    if (typeof key !== 'string' || !key) return;
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  };

  for (const a of artifacts) {
    switch (a.family) {
      case 'root-plan':
        pushTo(plansBySpec, a.data.source_spec_id, a);
        break;
      case 'phase':
        pushTo(phasesByPlan, a.data.plan_id, a);
        break;
      case 'task':
        pushTo(tasksByPlan, a.data.plan_id, a);
        break;
      case 'executor-result':
        pushTo(resultsByPlan, a.data.plan_id, a);
        break;
      case 'implementation-review':
        pushTo(reviewsByPlan, a.data.plan_id, a);
        break;
      case 'accepted-task-result':
        pushTo(acceptedByPlan, a.data.plan_id, a);
        break;
      case 'final-workflow-review':
        pushTo(finalsByPlan, a.data.plan_id, a);
        break;
    }
  }

  const statusPlansBySpec = new Map<string, PlanExecutionStatusEntry[]>();
  if (options.executionStatus?.state === 'available') {
    for (const entry of options.executionStatus.plans) {
      const list = statusPlansBySpec.get(entry.sourceSpecId);
      if (list) list.push(entry);
      else statusPlansBySpec.set(entry.sourceSpecId, [entry]);
    }
  }

  const recordKeyOf = (artifact: Artifact | undefined): string | undefined => {
    if (!artifact) return undefined;
    return artifact.recordKey ?? options.recordKeysByPath?.get(artifact.path);
  };

  const summaries: SpecLifecycleSummary[] = [];

  for (const spec of specs) {
    const family = spec.family as 'specification' | 'outline-specification';
    const recordedBlocking = options.blockingQuestionsByPath?.get(spec.path);
    const baseBlocking = recordedBlocking ?? countBlockingOpenQuestions(spec.data);
    const statusPlan = selectPreferredPlanEntry(statusPlansBySpec.get(spec.id) ?? []);
    const specPlans = plansBySpec.get(spec.id) ?? [];
    const planArtifact = statusPlan
      ? specPlans.find(p => p.id === statusPlan.planId) ?? selectPreferredPlanArtifact(specPlans)
      : selectPreferredPlanArtifact(specPlans);
    const indexHint = options.planIndexHints?.get(spec.id);

    const lastUpdated =
      typeof spec.data.last_updated === 'string'
        ? spec.data.last_updated
        : typeof spec.data.date_created === 'string'
          ? spec.data.date_created
          : indexHint?.lastUpdated ?? null;

    if (statusPlan) {
      const planId = statusPlan.planId;
      const phases = phasesByPlan.get(planId) ?? [];
      const tasks = tasksByPlan.get(planId) ?? [];
      const results = latestBy(
        resultsByPlan.get(planId) ?? [],
        r => (typeof r.data.task_id === 'string' ? r.data.task_id : null),
      );
      const reviews = latestBy(
        reviewsByPlan.get(planId) ?? [],
        r => (typeof r.data.task_id === 'string' ? r.data.task_id : null),
      );
      const accepted = latestBy(
        acceptedByPlan.get(planId) ?? [],
        r => (typeof r.data.task_id === 'string' ? r.data.task_id : null),
      );

      const blockedTaskIds: string[] = [];
      const reviewTaskIds: string[] = [];
      for (const t of tasks) {
        if (accepted.has(t.id)) continue;
        const runtimeState = statusPlan.taskStates?.[t.id];
        const res = results.get(t.id);
        const rev = reviews.get(t.id);
        const resState = typeof res?.data.result_state === 'string' ? res.data.result_state : '';
        const revVerdict = typeof rev?.data.verdict === 'string' ? rev.data.verdict : '';
        if (
          runtimeState?.state === 'blocked' ||
          resState === 'blocked' ||
          revVerdict === 'repair' ||
          revVerdict === 'blocked'
        ) {
          blockedTaskIds.push(t.id);
        } else if (
          runtimeState?.state === 'completed' ||
          rev ||
          resState === 'completed' ||
          resState === 'implemented'
        ) {
          reviewTaskIds.push(t.id);
        }
      }

      const activePhase = statusPlan.activePhaseId
        ? phases.find(ph => ph.id === statusPlan.activePhaseId)
        : undefined;
      const activeTask = statusPlan.activeTaskId
        ? tasks.find(t => t.id === statusPlan.activeTaskId)
        : undefined;

      const specSuperseded = isSupersededStatus(spec.status);
      const stage: LifecycleStage =
        spec.lifecycle === 'archived' || specSuperseded
          ? 'archived'
          : isSupersededStatus(statusPlan.planStatus)
            ? baseBlocking > 0
              ? 'blocked'
              : spec.status === 'verified'
                ? 'settled'
                : 'drafting'
            : statusPlan.lifecycleStage;

      summaries.push({
        specificationId: spec.id,
        specificationPath: spec.path,
        ...(recordKeyOf(spec) ? { specificationRecordKey: recordKeyOf(spec) } : {}),
        title: spec.title,
        family,
        specStatus: spec.status,
        specLifecycle: spec.lifecycle,
        stage,
        planId,
        ...(planArtifact ? { planPath: planArtifact.path } : {}),
        ...(recordKeyOf(planArtifact) ? { planRecordKey: recordKeyOf(planArtifact) } : {}),
        planStatus: statusPlan.planStatus,
        activePhaseId: statusPlan.activePhaseId,
        ...(activePhase ? { activePhaseTitle: activePhase.title } : {}),
        activeTaskId: statusPlan.activeTaskId,
        ...(activeTask ? { activeTaskTitle: activeTask.title, activeTaskPath: activeTask.path } : {}),
        ...(recordKeyOf(activeTask) ? { activeTaskRecordKey: recordKeyOf(activeTask) } : {}),
        blockedTaskIds,
        reviewTaskIds,
        stageCounts: { ...statusPlan.stageCounts },
        blockingOpenQuestions: isSupersededStatus(statusPlan.planStatus)
          ? baseBlocking
          : statusPlan.blockingOpenQuestions,
        bindings: statusPlan.bindings,
        activeOwner: activeOwnerFromBindings(statusPlan.bindings) ?? activeOwnerFromTaskStates(statusPlan),
        amendmentDivergence: statusPlan.amendmentDivergence,
        lastUpdated,
        source: 'execution-status',
      });
      continue;
    }

    if (planArtifact) {
      const planId = planArtifact.id;
      const phases = phasesByPlan.get(planId) ?? [];
      const tasks = tasksByPlan.get(planId) ?? [];
      const planResults = resultsByPlan.get(planId) ?? [];
      const planReviews = reviewsByPlan.get(planId) ?? [];
      const planAccepted = acceptedByPlan.get(planId) ?? [];
      const planFinals = finalsByPlan.get(planId) ?? [];

      const results = latestBy(
        planResults,
        r => (typeof r.data.task_id === 'string' ? r.data.task_id : null),
      );
      const reviews = latestBy(
        planReviews,
        r => (typeof r.data.task_id === 'string' ? r.data.task_id : null),
      );
      const accepted = latestBy(
        planAccepted,
        r => (typeof r.data.task_id === 'string' ? r.data.task_id : null),
      );

      const phaseOrder = new Map<string, number>();
      if (Array.isArray(planArtifact.data.phase_index)) {
        for (const [idx, row] of (planArtifact.data.phase_index as Record<string, unknown>[]).entries()) {
          if (row && typeof row.id === 'string') {
            phaseOrder.set(row.id, Number(row.order ?? idx + 1));
          }
        }
      }
      const orderedPhases = [...phases].sort(
        (a, b) =>
          (phaseOrder.get(a.id) ?? Number(a.data.order ?? 9999)) -
            (phaseOrder.get(b.id) ?? Number(b.data.order ?? 9999)) ||
          a.id.localeCompare(b.id),
      );
      const phaseTaskOrder = new Map<string, Map<string, number>>();
      for (const ph of orderedPhases) {
        if (!phaseOrder.has(ph.id)) {
          const fallbackOrder = Number(ph.data.order);
          phaseOrder.set(ph.id, Number.isFinite(fallbackOrder) ? fallbackOrder : 9999);
        }
        const orderMap = new Map<string, number>();
        if (Array.isArray(ph.data.task_index)) {
          for (const [idx, row] of (ph.data.task_index as Record<string, unknown>[]).entries()) {
            if (row && typeof row.id === 'string') orderMap.set(row.id, Number(row.order ?? idx + 1));
          }
        }
        phaseTaskOrder.set(ph.id, orderMap);
      }

      const orderedTasks = [...tasks].sort((a, b) => {
        const phA = String(a.data.phase_id ?? '');
        const phB = String(b.data.phase_id ?? '');
        const pDiff = (phaseOrder.get(phA) ?? 9999) - (phaseOrder.get(phB) ?? 9999);
        if (pDiff !== 0) return pDiff;
        const tA = phaseTaskOrder.get(phA)?.get(a.id) ?? Number(a.data.order ?? 9999);
        const tB = phaseTaskOrder.get(phB)?.get(b.id) ?? Number(b.data.order ?? 9999);
        if (tA !== tB) return tA - tB;
        return a.id.localeCompare(b.id);
      });

      const counts: StageCounts = {
        total: orderedTasks.length,
        planned: 0,
        inProgress: 0,
        completed: 0,
        blocked: 0,
        accepted: 0,
      };
      const blockedTaskIds: string[] = [];
      const reviewTaskIds: string[] = [];
      let activePhaseId: string | null = null;
      let activeTask: Artifact | undefined;
      let amendmentDivergence: boolean | null = accepted.size ? false : null;

      for (const t of orderedTasks) {
        const phId = typeof t.data.phase_id === 'string' ? t.data.phase_id : null;
        const acc = accepted.get(t.id);
        if (acc) {
          counts.accepted++;
          const auth = acc.data.authority_identity as Record<string, unknown> | undefined;
          if (
            auth &&
            typeof auth.sha256 === 'string' &&
            auth.id === t.id &&
            typeof t.data.__digest === 'string' &&
            auth.sha256 !== t.data.__digest
          ) {
            amendmentDivergence = true;
          }
          continue;
        }
        const res = results.get(t.id);
        const rev = reviews.get(t.id);
        const resState = typeof res?.data.result_state === 'string' ? res.data.result_state : '';
        const revVerdict = typeof rev?.data.verdict === 'string' ? rev.data.verdict : '';

        if (resState === 'blocked' || revVerdict === 'repair' || revVerdict === 'blocked') {
          counts.blocked++;
          blockedTaskIds.push(t.id);
          if (!activeTask) {
            activePhaseId = phId;
            activeTask = t;
          }
        } else if (resState === 'completed' || resState === 'implemented') {
          counts.completed++;
          reviewTaskIds.push(t.id);
          if (!activeTask) {
            activePhaseId = phId;
            activeTask = t;
          }
        } else if (resState === 'partial' || t.status === 'in_progress') {
          counts.inProgress++;
          if (rev) reviewTaskIds.push(t.id);
          if (!activeTask) {
            activePhaseId = phId;
            activeTask = t;
          }
        } else {
          counts.planned++;
          if (rev) reviewTaskIds.push(t.id);
          if (!activeTask && planArtifact.status === 'verified') {
            activePhaseId = phId;
            activeTask = t;
          }
        }
      }

      const specSuperseded = isSupersededStatus(spec.status);
      let stage: LifecycleStage;
      if (spec.lifecycle === 'archived' || specSuperseded) {
        stage = 'archived';
      } else if (isSupersededStatus(planArtifact.status)) {
        stage = baseBlocking > 0 ? 'blocked' : spec.status === 'verified' ? 'settled' : 'drafting';
      } else if (planArtifact.lifecycle === 'archived') {
        stage = 'archived';
      } else if (
        planFinals.some(f => f.data.verdict === 'accept') ||
        (counts.total > 0 && counts.accepted === counts.total)
      ) {
        stage = 'accepted';
      } else if (baseBlocking > 0 || counts.blocked > 0) {
        stage = 'blocked';
      } else if (
        planReviews.length > 0 ||
        (counts.completed > 0 && counts.completed + counts.accepted === counts.total)
      ) {
        stage = 'reviewing';
      } else if (counts.inProgress > 0 || counts.completed > 0 || counts.accepted > 0) {
        stage = 'executing';
      } else if (planArtifact.status === 'verified' && spec.status === 'verified') {
        stage = 'settled';
      } else {
        stage = 'drafting';
      }

      const activePhase = activePhaseId ? orderedPhases.find(ph => ph.id === activePhaseId) : undefined;

      summaries.push({
        specificationId: spec.id,
        specificationPath: spec.path,
        ...(recordKeyOf(spec) ? { specificationRecordKey: recordKeyOf(spec) } : {}),
        title: spec.title,
        family,
        specStatus: spec.status,
        specLifecycle: spec.lifecycle,
        stage,
        planId,
        planPath: planArtifact.path,
        ...(recordKeyOf(planArtifact) ? { planRecordKey: recordKeyOf(planArtifact) } : {}),
        planStatus: planArtifact.status,
        activePhaseId,
        ...(activePhase ? { activePhaseTitle: activePhase.title } : {}),
        activeTaskId: activeTask?.id ?? null,
        ...(activeTask ? { activeTaskTitle: activeTask.title, activeTaskPath: activeTask.path } : {}),
        ...(recordKeyOf(activeTask) ? { activeTaskRecordKey: recordKeyOf(activeTask) } : {}),
        blockedTaskIds,
        reviewTaskIds,
        stageCounts: counts,
        blockingOpenQuestions: baseBlocking,
        bindings: [],
        activeOwner: null,
        amendmentDivergence,
        lastUpdated,
        source: 'artifacts',
      });
      continue;
    }

    if (indexHint) {
      const c = indexHint.stageCounts;
      const specSuperseded = isSupersededStatus(spec.status);
      let stage: LifecycleStage;
      if (spec.lifecycle === 'archived' || specSuperseded) {
        stage = 'archived';
      } else if (isSupersededStatus(indexHint.planStatus)) {
        stage = baseBlocking > 0 ? 'blocked' : spec.status === 'verified' ? 'settled' : 'drafting';
      } else if (indexHint.finalAccepted || (c.total > 0 && c.accepted === c.total)) {
        stage = 'accepted';
      } else if (baseBlocking > 0 || c.blocked > 0) {
        stage = 'blocked';
      } else if (indexHint.hasReviews || (c.completed > 0 && c.completed + c.accepted === c.total)) {
        stage = 'reviewing';
      } else if (c.inProgress > 0 || c.completed > 0 || c.accepted > 0) {
        stage = 'executing';
      } else if (indexHint.planStatus === 'verified' && spec.status === 'verified') {
        stage = 'settled';
      } else {
        stage = 'drafting';
      }

      summaries.push({
        specificationId: spec.id,
        specificationPath: spec.path,
        ...(recordKeyOf(spec) ? { specificationRecordKey: recordKeyOf(spec) } : {}),
        title: spec.title,
        family,
        specStatus: spec.status,
        specLifecycle: spec.lifecycle,
        stage,
        planId: indexHint.planId,
        planStatus: indexHint.planStatus,
        activePhaseId: null,
        activeTaskId: null,
        blockedTaskIds: [],
        reviewTaskIds: [],
        stageCounts: { ...c },
        blockingOpenQuestions: baseBlocking,
        bindings: [],
        activeOwner: null,
        amendmentDivergence: null,
        lastUpdated: indexHint.lastUpdated && (!lastUpdated || indexHint.lastUpdated > lastUpdated)
          ? indexHint.lastUpdated
          : lastUpdated,
        source: 'summary-index',
      });
      continue;
    }

    const outlineCompleted =
      family === 'outline-specification' &&
      (spec.data.completion as Record<string, unknown> | undefined)?.state === 'completed';
    const specSuperseded = isSupersededStatus(spec.status);
    let stage: LifecycleStage;
    if (spec.lifecycle === 'archived' || specSuperseded) stage = 'archived';
    else if (outlineCompleted) stage = 'accepted';
    else if (baseBlocking > 0) stage = 'blocked';
    else if (spec.status === 'verified') stage = 'settled';
    else stage = 'drafting';

    summaries.push({
      specificationId: spec.id,
      specificationPath: spec.path,
      ...(recordKeyOf(spec) ? { specificationRecordKey: recordKeyOf(spec) } : {}),
      title: spec.title,
      family,
      specStatus: spec.status,
      specLifecycle: spec.lifecycle,
      stage,
      planId: null,
      planStatus: null,
      activePhaseId: null,
      activeTaskId: null,
      blockedTaskIds: [],
      reviewTaskIds: [],
      stageCounts: emptyStageCounts(),
      blockingOpenQuestions: baseBlocking,
      bindings: [],
      activeOwner: null,
      amendmentDivergence: null,
      lastUpdated,
      source: options.blockingQuestionsByPath ? 'summary-index' : 'artifacts',
    });
  }

  return summaries.sort((a, b) => {
    const activeDiff = (a.specLifecycle === 'active' ? 0 : 1) - (b.specLifecycle === 'active' ? 0 : 1);
    if (activeDiff !== 0) return activeDiff;
    const stageDiff = STAGE_PRIORITY[a.stage] - STAGE_PRIORITY[b.stage];
    if (stageDiff !== 0) return stageDiff;
    return (b.lastUpdated ?? '').localeCompare(a.lastUpdated ?? '') || a.specificationId.localeCompare(b.specificationId);
  });
}

function attentionReason(summary: SpecLifecycleSummary): string {
  if (summary.blockingOpenQuestions > 0 && summary.stageCounts.blocked > 0) {
    return `${pluralize(summary.blockingOpenQuestions, 'blocking open question')} and ${pluralize(summary.stageCounts.blocked, 'blocked task')}`;
  }
  if (summary.blockingOpenQuestions > 0) {
    return pluralize(summary.blockingOpenQuestions, 'blocking open question');
  }
  if (summary.stageCounts.blocked > 0) {
    return pluralize(summary.stageCounts.blocked, 'blocked task');
  }
  if (summary.stage === 'reviewing') {
    return summary.stageCounts.completed > 0
      ? `${pluralize(summary.stageCounts.completed, 'task')} awaiting review/acceptance`
      : 'Implementation review in progress';
  }
  if (summary.stage === 'executing') {
    return `${summary.stageCounts.accepted}/${summary.stageCounts.total} tasks accepted`;
  }
  if (summary.stage === 'settled') {
    return summary.planId ? 'Verified plan ready to execute' : 'Verified specification awaiting plan';
  }
  return 'Drafting in progress';
}

export function extractRecentOutcomesFromArtifacts(
  artifacts: readonly Artifact[],
  recordKeysByPath?: ReadonlyMap<string, string>,
): WorkspaceRecentOutcome[] {
  const outcomes: WorkspaceRecentOutcome[] = [];
  for (const a of artifacts) {
    if (
      a.family === 'accepted-task-result' ||
      a.family === 'implementation-review' ||
      a.family === 'final-workflow-review'
    ) {
      const recordKey = a.recordKey ?? recordKeysByPath?.get(a.path);
      outcomes.push({
        id: a.id,
        family: a.family,
        title: a.title,
        planId: typeof a.data.plan_id === 'string' ? a.data.plan_id : null,
        taskId: typeof a.data.task_id === 'string' ? a.data.task_id : null,
        verdictOrStatus:
          a.family === 'accepted-task-result'
            ? 'accepted'
            : typeof a.data.verdict === 'string'
              ? a.data.verdict
              : a.status,
        recordedAt: artifactStamp(a) || null,
        path: a.path,
        ...(recordKey ? { recordKey } : {}),
      });
    } else if (a.family === 'task-plan' && (a.status === 'completed' || a.status === 'stopped')) {
      const recordKey = a.recordKey ?? recordKeysByPath?.get(a.path);
      outcomes.push({
        id: a.id,
        family: 'task-plan',
        title: a.title,
        planId: a.id,
        taskId: null,
        verdictOrStatus: a.status,
        recordedAt: artifactStamp(a) || null,
        path: a.path,
        ...(recordKey ? { recordKey } : {}),
      });
    }
  }
  return outcomes
    .sort((a, b) => (b.recordedAt ?? '').localeCompare(a.recordedAt ?? '') || a.id.localeCompare(b.id))
    .slice(0, 8);
}

export function buildWorkspaceAttention(input: BuildWorkspaceAttentionInput): WorkspaceAttentionSummary {
  const items: WorkspaceAttentionItem[] = [];
  let blockedCount = 0;
  let reviewingCount = 0;
  let executingCount = 0;
  let blockingOpenQuestions = 0;
  let activeTaskPlans = 0;

  for (const summary of input.lifecycles) {
    if (summary.specLifecycle !== 'active' || summary.specStatus === 'superseded') continue;
    blockingOpenQuestions += summary.blockingOpenQuestions;
    if (summary.stage === 'archived' || summary.stage === 'accepted') continue;
    if (summary.stage === 'blocked') blockedCount++;
    else if (summary.stage === 'reviewing') reviewingCount++;
    else if (summary.stage === 'executing') executingCount++;

    items.push({
      id: summary.specificationId,
      title: summary.title,
      family: summary.family,
      stage: summary.stage,
      status: summary.specStatus,
      lifecycle: summary.specLifecycle,
      path: summary.specificationPath,
      ...(summary.specificationRecordKey ? { recordKey: summary.specificationRecordKey } : {}),
      planId: summary.planId,
      activeTaskId: summary.activeTaskId,
      ...(summary.activeTaskRecordKey ? { activeTaskRecordKey: summary.activeTaskRecordKey } : {}),
      blockingOpenQuestions: summary.blockingOpenQuestions,
      stageCounts: summary.stageCounts,
      reason: attentionReason(summary),
      lastUpdated: summary.lastUpdated,
    });
  }

  for (const tp of input.taskPlans ?? []) {
    if (tp.family !== 'task-plan') continue;
    if (tp.lifecycle !== 'active') continue;
    if (isTerminalTaskPlanStatus(tp.status)) continue;
    activeTaskPlans++;
    const stage: LifecycleStage = tp.status === 'active' ? 'executing' : 'drafting';
    if (stage === 'executing') executingCount++;
    const recordKey = tp.recordKey ?? input.recordKeysByPath?.get(tp.path);
    const lastUpdated =
      typeof tp.data.last_updated === 'string'
        ? tp.data.last_updated
        : typeof tp.data.date_created === 'string'
          ? tp.data.date_created
          : null;
    items.push({
      id: tp.id,
      title: tp.title,
      family: 'task-plan',
      stage,
      status: tp.status,
      lifecycle: tp.lifecycle,
      path: tp.path,
      ...(recordKey ? { recordKey } : {}),
      planId: tp.id,
      activeTaskId: null,
      blockingOpenQuestions: 0,
      stageCounts: emptyStageCounts(),
      reason: tp.status === 'active' ? 'Lightweight task plan active' : 'Lightweight task plan draft',
      lastUpdated,
    });
  }

  items.sort((a, b) => {
    const stageDiff = STAGE_PRIORITY[a.stage] - STAGE_PRIORITY[b.stage];
    if (stageDiff !== 0) return stageDiff;
    return (b.lastUpdated ?? '').localeCompare(a.lastUpdated ?? '') || a.id.localeCompare(b.id);
  });

  const recentOutcomes = [...(input.recentOutcomes ?? [])]
    .sort((a, b) => (b.recordedAt ?? '').localeCompare(a.recordedAt ?? '') || a.id.localeCompare(b.id))
    .slice(0, 8);

  return {
    basis: input.basis,
    inFlightCount: items.length,
    blockedCount,
    reviewingCount,
    executingCount,
    blockingOpenQuestions,
    activeTaskPlans,
    items: items.slice(0, 25),
    recentOutcomes,
  };
}
