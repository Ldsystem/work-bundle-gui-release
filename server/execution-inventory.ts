import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { safeRead, validateRelative } from './safe-read.ts';
import { boundedCommand, repositoryEnvironment, type RepositorySpawner } from './repository-git.ts';
import { producerReasons, branchRefSchema, type ExecutionInventoryV1, type OwnerChain, type OwnerReference } from '../shared/repository.ts';
import type { Catalog } from './orchestration.ts';

export interface ExecutionInventoryContext { toolkit: string; workspaceRoot: string; configRoot: string; workspaceId: string; repositoryId: string; catalog: Catalog }
export type ExecutionInventoryReader = (context: ExecutionInventoryContext, detail: 'summary' | 'owners', signal?: AbortSignal) => Promise<ExecutionInventoryV1 | undefined>;
const reasons = new Set<string>(producerReasons);

/** Schema validates bytes; these checks admit reference locators against the
 * installed canonical family templates without loading any artifact body. */
function reference(ref: OwnerReference, catalog: Catalog, taskId?: string): void {
 validateRelative(ref.path);
 const family = catalog.families.find(family => family.name === ref.type && family.anchor === 'workspace_root');
 if (!family || !family.lifecycle.states.includes(ref.state)) throw new Error('ATTRIBUTION_UNAVAILABLE');
 const bindings: Record<string, string | null | undefined> = { id: ref.id, state: ref.state, plan: ref.plan_id, phase: ref.phase_id, task: taskId };
 const expected = family.locator.template.replace(/\{([a-z_]+)\}/g, (_, name: string) => {
  if (!bindings[name]) throw new Error('ATTRIBUTION_UNAVAILABLE');
  return bindings[name]!;
 });
 if (expected !== ref.path) throw new Error('ATTRIBUTION_UNAVAILABLE');
 if (family.locator.variables.includes('plan') !== (ref.plan_id !== null) || family.locator.variables.includes('phase') !== (ref.phase_id !== null)) throw new Error('ATTRIBUTION_UNAVAILABLE');
}
function chain(value: OwnerChain, catalog: Catalog): void {
 const taskId = value.task.state === 'known' ? value.task.value.id : undefined;
 for (const [field, type] of [['outline', 'outline-specification'], ['specification', 'specification'], ['plan', 'root-plan'], ['phase', 'phase'], ['task', 'task']] as const) {
  const fact = value[field];
  if (fact.state === 'known' && fact.value) {
   if (fact.value.type !== type) throw new Error('ATTRIBUTION_UNAVAILABLE');
   reference(fact.value, catalog, taskId);
   if (value.plan.state === 'known' && fact.value.plan_id && fact.value.plan_id !== value.plan.value.id || value.phase.state === 'known' && fact.value.phase_id && fact.value.phase_id !== value.phase.value.id) throw new Error('ATTRIBUTION_UNAVAILABLE');
  }
 }
 for (const ref of value.executor_results.items) { if (ref.type !== 'executor-result') throw new Error('ATTRIBUTION_UNAVAILABLE'); reference(ref, catalog, taskId); }
 for (const accepted of value.accepted_results.items) {
  if (accepted.reference.type !== 'accepted-task-result') throw new Error('ATTRIBUTION_UNAVAILABLE'); reference(accepted.reference, catalog, taskId);
  if (accepted.acceptance_commit.state === 'known') { if (accepted.acceptance_commit.value.review.type !== 'implementation-review') throw new Error('ATTRIBUTION_UNAVAILABLE'); reference(accepted.acceptance_commit.value.review, catalog, taskId); }
 }
 if (value.activity_at.state === 'known' && value.activity_at.value.source === 'accepted-result') reference(value.activity_at.value.reference, catalog, taskId);
}
function safeScalars(value: unknown, depth = 0): void {
 if (depth > 32) throw new Error('ATTRIBUTION_UNAVAILABLE');
 if (typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0)) throw new Error('ATTRIBUTION_UNAVAILABLE');
 if (!value || typeof value !== 'object') return;
 for (const [key, child] of Object.entries(value)) {
  if ((key === 'reason' || key === 'code') && child !== null && (typeof child !== 'string' || !reasons.has(child))) throw new Error('ATTRIBUTION_UNAVAILABLE');
  safeScalars(child, depth + 1);
 }
}
export async function validateExecutionInventory(value: unknown, context: ExecutionInventoryContext, detail: 'summary' | 'owners'): Promise<ExecutionInventoryV1> {
 const schema = JSON.parse(await safeRead(context.toolkit, 'references/execution-inventory-v1.schema.json'));
 const ajv = new (Ajv2020 as unknown as new (options: unknown) => any)({ strict: false, allErrors: false });
 (addFormats as unknown as (ajv: any) => void)(ajv);
 if (!ajv.compile(schema)(value)) throw new Error('ATTRIBUTION_UNAVAILABLE');
 const result = value as ExecutionInventoryV1;
 safeScalars(result);
 if (result.workspace_id !== context.workspaceId || result.repository_id !== context.repositoryId || result.detail !== detail || new Set(result.records.map(record => record.execution_id)).size !== result.records.length || result.counts.observed_records !== result.records.length
  || result.counts.observed_missing !== result.records.filter(record => record.checkout_presence.state === 'known' && record.checkout_presence.value === 'missing').length
  || result.counts.observed_retired !== result.records.filter(record => record.lifecycle_status.state === 'known' && record.lifecycle_status.value === 'retired').length) throw new Error('ATTRIBUTION_UNAVAILABLE');
 for (const record of result.records) {
  if (record.repository_id !== context.repositoryId) throw new Error('ATTRIBUTION_UNAVAILABLE');
  if (record.recorded_identity.branch_ref.state === 'known' && record.recorded_identity.branch_ref.value !== null && !branchRefSchema.safeParse(record.recorded_identity.branch_ref.value).success) throw new Error('ATTRIBUTION_UNAVAILABLE');
  if (detail === 'summary' && (record.owner_chains.items.length || record.owner_chains.coverage.state !== 'not-loaded' || record.owner_chains.coverage.reason !== 'WB_EXECUTION_INVENTORY_NOT_REQUESTED')) throw new Error('ATTRIBUTION_UNAVAILABLE');
  for (const owner of record.owner_chains.items) chain(owner, context.catalog);
 }
 return result;
}
export const readExecutionInventory: ExecutionInventoryReader = async (context, detail, signal) => readExecutionInventoryWith(context, detail, signal);
export async function readExecutionInventoryWith(context: ExecutionInventoryContext, detail: 'summary' | 'owners', signal?: AbortSignal, spawn?: RepositorySpawner): Promise<ExecutionInventoryV1 | undefined> {
 if (signal?.aborted) throw new Error('REPOSITORY_READ_CANCELLED');
 try {
  // Fail before spawning when the installed producer interface is absent.
  await safeRead(context.toolkit, 'references/execution-inventory-v1.schema.json');
  const args = ['run', '--python', '3.13', '--script', join(context.toolkit, 'scripts/orch.py'), 'execution-inventory', '--workspace-root', context.workspaceRoot, '--config-root', context.configRoot, '--repository-id', context.repositoryId, '--detail', detail];
  const bytes = await boundedCommand('uv', args, { cwd: context.workspaceRoot, signal, spawn, env: { ...repositoryEnvironment(), WB_CONFIG_ROOT: context.configRoot, WORK_BUNDLE_INVOCATION_LOG: '0' } });
  return await validateExecutionInventory(JSON.parse(bytes.toString('utf8')), context, detail);
 } catch { if (signal?.aborted) throw new Error('REPOSITORY_READ_CANCELLED'); return undefined; }
}
