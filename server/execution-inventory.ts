import {pythonVersion} from './toolchain.ts';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { safeRead, validateRelative } from './safe-read.ts';
import { boundedCommand, repositoryEnvironment, type RepositorySpawner } from './repository-git.ts';
import { producerReasons, branchRefSchema, type ExecutionInventory, type OwnerChain, type OwnerReference } from '../shared/repository.ts';
import type { Catalog } from './orchestration.ts';

export interface ExecutionInventoryContext { toolkit: string; workspaceRoot: string; configRoot: string; workspaceId: string; repositoryId: string; catalog: Catalog }
export type ExecutionInventoryReader = (context: ExecutionInventoryContext, detail: 'summary' | 'owners', signal?: AbortSignal) => Promise<ExecutionInventory | undefined>;
const reasons = new Set<string>(producerReasons);
const inventorySchemas = { 1: 'references/execution-inventory-v1.schema.json', 2: 'references/execution-inventory-v2.schema.json' } as const;

/** Schema validates bytes; these checks admit reference locators against the
 * installed canonical family templates without loading any artifact body. */
interface ChainParents { planId?: string; phaseId?: string; taskId?: string }
function reference(ref: OwnerReference, catalog: Catalog, parents: ChainParents): void {
 validateRelative(ref.path);
 const family = catalog.families.find(family => family.name === ref.type && family.anchor === 'workspace_root');
 if (!family || !family.lifecycle.states.includes(ref.state)) throw new Error('ATTRIBUTION_UNAVAILABLE');
 const bindings: Record<string, string | null | undefined> = { id: ref.id, state: ref.state, plan: ref.plan_id, phase: ref.phase_id, task: parents.taskId };
 const locators = [family.locator, ...(family.read_variants ?? []).map(variant => variant.locator)];
 const matched = locators.find(locator => {
  let complete = true;
  const expected = locator.template.replace(/\{([a-z_]+)\}/g, (_, name: string) => {
   if (!bindings[name]) { complete = false; return ''; }
   return bindings[name]!;
  });
  return complete && expected === ref.path;
 });
 if (!matched) throw new Error('ATTRIBUTION_UNAVAILABLE');
 if (matched.variables.includes('plan') !== (ref.plan_id !== null)) throw new Error('ATTRIBUTION_UNAVAILABLE');
 const phaseInLocator = matched.variables.includes('phase');
 // Executor results carry their native phase parent independently of their
 // plan/task locator. Admit that family-specific metadata only against the
 // exact resolved chain phase; other extra qualifiers remain invalid.
 const executorPhase = ref.type === 'executor-result' && ref.phase_id !== null && parents.phaseId !== undefined && ref.phase_id === parents.phaseId;
 if (phaseInLocator ? ref.phase_id === null : ref.phase_id !== null && !executorPhase) throw new Error('ATTRIBUTION_UNAVAILABLE');
 if (ref.plan_id !== null && parents.planId !== undefined && ref.plan_id !== parents.planId || ref.phase_id !== null && parents.phaseId !== undefined && ref.phase_id !== parents.phaseId) throw new Error('ATTRIBUTION_UNAVAILABLE');
}
function chain(value: OwnerChain, catalog: Catalog): void {
 const parents: ChainParents = {
  taskId: value.task.state === 'known' ? value.task.value.id : undefined,
  planId: value.plan.state === 'known' ? value.plan.value.id : undefined,
  phaseId: value.phase.state === 'known' ? value.phase.value.id : undefined,
 };
 for (const [field, type] of [['outline', 'outline-specification'], ['specification', 'specification'], ['plan', 'root-plan'], ['phase', 'phase'], ['task', 'task']] as const) {
  const fact = value[field];
  if (fact.state === 'known' && fact.value) {
   if (fact.value.type !== type) throw new Error('ATTRIBUTION_UNAVAILABLE');
   reference(fact.value, catalog, parents);
  }
 }
 for (const ref of value.executor_results.items) { if (ref.type !== 'executor-result') throw new Error('ATTRIBUTION_UNAVAILABLE'); reference(ref, catalog, parents); }
 for (const accepted of value.accepted_results.items) {
  if (accepted.reference.type !== 'accepted-task-result') throw new Error('ATTRIBUTION_UNAVAILABLE'); reference(accepted.reference, catalog, parents);
  if (accepted.acceptance_commit.state === 'known') { if (accepted.acceptance_commit.value.review.type !== 'implementation-review') throw new Error('ATTRIBUTION_UNAVAILABLE'); reference(accepted.acceptance_commit.value.review, catalog, parents); }
 }
 if (value.activity_at.state === 'known' && value.activity_at.value.source === 'accepted-result') {
  if (value.activity_at.value.reference.type !== 'accepted-task-result') throw new Error('ATTRIBUTION_UNAVAILABLE');
  reference(value.activity_at.value.reference, catalog, parents);
 }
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
export async function validateExecutionInventory(value: unknown, context: ExecutionInventoryContext, detail: 'summary' | 'owners'): Promise<ExecutionInventory> {
 const version = value && typeof value === 'object' ? (value as {schema_version?: unknown}).schema_version : undefined;
 if (version !== 1 && version !== 2) throw new Error('ATTRIBUTION_UNAVAILABLE');
 const schema = JSON.parse(await safeRead(context.toolkit, inventorySchemas[version]));
 const ajv = new (Ajv2020 as unknown as new (options: unknown) => any)({ strict: false, allErrors: false });
 (addFormats as unknown as (ajv: any) => void)(ajv);
 if (!ajv.compile(schema)(value)) throw new Error('ATTRIBUTION_UNAVAILABLE');
 const result = value as ExecutionInventory;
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
export async function readExecutionInventoryWith(context: ExecutionInventoryContext, detail: 'summary' | 'owners', signal?: AbortSignal, spawn?: RepositorySpawner): Promise<ExecutionInventory | undefined> {
 if (signal?.aborted) throw new Error('REPOSITORY_READ_CANCELLED');
 try {
  // The installed schema advertises the versioned CLI; older toolkits keep
  // their original arguments. Unsafe interfaces fail without another command.
  let responseVersion: 1 | 2 = 2;
  try { await safeRead(context.toolkit, inventorySchemas[2]); }
  catch (error) {
   if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
   responseVersion = 1;
   await safeRead(context.toolkit, inventorySchemas[1]);
  }
  const args = ['run', '--python', pythonVersion(), '--script', join(context.toolkit, 'scripts/orch.py'), 'execution-inventory', '--workspace-root', context.workspaceRoot, '--config-root', context.configRoot, '--repository-id', context.repositoryId, '--detail', detail];
  if (responseVersion === 2) args.push('--response-version', '2');
  const bytes = await boundedCommand('uv', args, { cwd: context.workspaceRoot, signal, spawn, env: { ...repositoryEnvironment(), WB_CONFIG_ROOT: context.configRoot, WORK_BUNDLE_INVOCATION_LOG: '0' } });
  const result = await validateExecutionInventory(JSON.parse(bytes.toString('utf8')), context, detail);
  if (result.schema_version !== responseVersion) throw new Error('ATTRIBUTION_UNAVAILABLE');
  return result;
 } catch { if (signal?.aborted) throw new Error('REPOSITORY_READ_CANCELLED'); return undefined; }
}
