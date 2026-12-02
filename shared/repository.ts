import { z } from 'zod';
import type { RemoteExecutionMarker } from './contracts.ts';
import { workspaceIdSchema } from './navigation.ts';

export const producerReasons = [
 'WB_EXECUTION_INVENTORY_NOT_REQUESTED', 'WB_EXECUTION_INVENTORY_UNAVAILABLE',
 'WB_EXECUTION_INVENTORY_RECORD_INVALID', 'WB_EXECUTION_INVENTORY_IDENTITY_MISMATCH',
 'WB_EXECUTION_INVENTORY_IDENTITY_AMBIGUOUS', 'WB_EXECUTION_INVENTORY_REFERENCE_MISSING',
 'WB_EXECUTION_INVENTORY_REFERENCE_AMBIGUOUS', 'WB_EXECUTION_INVENTORY_OWNERSHIP_UNAVAILABLE',
 'WB_EXECUTION_INVENTORY_TIMESTAMP_UNAVAILABLE', 'WB_EXECUTION_INVENTORY_ACCEPTANCE_COMMIT_UNAVAILABLE',
 'WB_EXECUTION_INVENTORY_LIMIT_EXCEEDED', 'WB_EXECUTION_INVENTORY_OBSERVATION_CHANGED',
] as const;
export const repositoryReasons = [...producerReasons, 'WORKSPACE_UNAVAILABLE', 'SELECTION_UNAVAILABLE',
 'REPOSITORY_UNAVAILABLE', 'REPOSITORY_IDENTITY_MISMATCH', 'REPOSITORY_OBSERVATION_CHANGED',
 'REPOSITORY_READ_CANCELLED', 'REPOSITORY_READ_LIMIT', 'ATTRIBUTION_UNAVAILABLE',
 'INVALID_REPOSITORY_QUERY', 'CURSOR_UNAVAILABLE', 'INVALID_BOUND', 'CONTENT_UNAVAILABLE',
 'CONTENT_EXCLUDED', 'HISTORY_UNAVAILABLE'] as const;
export type RepositoryReason = typeof repositoryReasons[number];
export type ProducerReason = typeof producerReasons[number];
export type Fact<T> = { state: 'known'; value: T } | { state: 'unknown'; reason: RepositoryReason } | { state: 'not-applicable' };
export type Coverage = { state: 'complete'; reason: null } | { state: 'partial' | 'unavailable' | 'not-loaded'; reason: RepositoryReason };
export type Count = { state: 'known'; value: number } | { state: 'partial'; minimum: number; unknownItems: number } | { state: 'unavailable'; reason: RepositoryReason } | { state: 'not-loaded' };
export interface Collection<T> { items: T[]; coverage: Coverage; nextCursor?: string | null }
export const known = <T>(value: T): Fact<T> & { state: 'known' } => ({ state: 'known', value });
export const unknown = (reason: RepositoryReason = 'REPOSITORY_UNAVAILABLE'): { state: 'unknown'; reason: RepositoryReason } => ({ state: 'unknown', reason });
export const complete: Coverage = { state: 'complete', reason: null };
export const unloaded: Coverage = { state: 'not-loaded', reason: 'WB_EXECUTION_INVENTORY_NOT_REQUESTED' };
export const unavailable = (reason: RepositoryReason = 'ATTRIBUTION_UNAVAILABLE'): Coverage => ({ state: 'unavailable', reason });

const id = z.string().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
export const repositoryIdSchema = id;
export const commitSchema = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
export const branchRefSchema = z.string().max(4096).regex(/^refs\/heads\/[^\x00-\x20\x7f]+$/).refine(v => !v.includes('..') && !v.includes('@{') && !/[~^:?*\[\\]/.test(v) && !v.endsWith('/') && !v.endsWith('.') && !v.split('/').some(p => !p || p.startsWith('.') || p.endsWith('.lock')));
const opaque = z.string().regex(/^[a-f0-9]{64}$/);
const cursor = z.string().min(1).max(512).optional();
const limit = z.number().int().min(1).max(100).optional();
const path = z.string().min(1).max(4096).refine(v => !v.startsWith('/') && !v.includes('\\') && !/[\x00-\x1f\x7f]/.test(v) && !v.split('/').some(p => !p || p === '.' || p === '..'));
const base = { workspaceId: workspaceIdSchema };
const repository = { ...base, repositoryId: id };
export const repositoryQuerySchema = z.discriminatedUnion('operation', [
 z.object({ ...base, operation: z.literal('summary'), cursor, limit }).strict(),
 z.object({ ...repository, operation: z.literal('inventory'), detail: z.enum(['summary', 'owners']).optional(), itemKey: opaque.optional(), cursor, limit }).strict().refine(value=>value.itemKey===undefined||value.cursor===undefined,{message:'INVALID_REPOSITORY_QUERY'}),
 z.object({ ...repository, operation: z.literal('log'), itemKey: opaque, cursor, limit }).strict(),
 z.object({ ...repository, operation: z.literal('commit'), commit: commitSchema, cursor, limit }).strict(),
 z.object({ ...repository, operation: z.literal('tree'), commit: commitSchema, directory: path.optional(), cursor, limit }).strict(),
 z.object({ ...repository, operation: z.literal('blob'), commit: commitSchema, path, offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(), maxChars: z.number().int().min(1).max(65536).optional() }).strict(),
]);
export type RepositoryQuery = z.infer<typeof repositoryQuerySchema>;
export function parseRepositoryQuery(params: URLSearchParams): RepositoryQuery {
 const entries = [...params];
 if (new Set(entries.map(([key]) => key)).size !== entries.length) throw new Error('INVALID_REPOSITORY_QUERY');
 const value: Record<string, unknown> = Object.fromEntries(entries);
 for (const key of ['limit', 'offset', 'maxChars']) if (value[key] !== undefined) {
  if (typeof value[key] !== 'string' || !/^[0-9]+$/.test(value[key])) throw new Error('INVALID_REPOSITORY_QUERY');
  value[key] = Number(value[key]);
 }
 const parsed = repositoryQuerySchema.safeParse(value);
 if (!parsed.success) throw new Error('INVALID_REPOSITORY_QUERY');
 return parsed.data;
}

export interface OwnerReference { type: 'outline-specification' | 'specification' | 'root-plan' | 'phase' | 'task' | 'executor-result' | 'accepted-task-result' | 'implementation-review'; id: string; state: 'active' | 'superseded' | 'archived'; plan_id: string | null; phase_id: string | null; path: string; recordKey?: string }
export interface AcceptedObservation { reference: OwnerReference; accepted_at: Fact<string>; recorded_date: string | null; acceptance_commit: Fact<{ id: string; provenance: 'implementation-review-commit'; review: OwnerReference }> }
export interface OwnerChain {
 outline: Fact<OwnerReference | null>; specification: Fact<OwnerReference>; plan: Fact<OwnerReference>; phase: Fact<OwnerReference>; task: Fact<OwnerReference>;
 ownership: Fact<{ state: 'active' | 'repair_owned' | 'rereview_owned' | 'releasable' | 'released'; original_owner: string; current_owner: string; repair_owner: string | null; rereview_owner: string | null }>;
 executor_results: Collection<OwnerReference>; accepted_results: Collection<AcceptedObservation>;
 activity_at: Fact<{ at: string; source: 'binding-transition'; binding_id: string; transition_id: string } | { at: string; source: 'accepted-result'; reference: OwnerReference }>;
}
export interface ExecutionRecord {
 execution_id: string; repository_id: string; record_sources: ('sidecar' | 'binding')[];
 kind: Fact<'existing' | 'worktree'>; owner: Fact<'work-bundle' | 'harness' | 'user'>; lifecycle_status: Fact<'active' | 'integrated' | 'discarded' | 'retired'>;
 checkout_path: string; checkout_presence: Fact<'present' | 'missing'>;
 recorded_identity: { source_repository: Fact<string>; git_common_dir: Fact<string>; git_dir: Fact<string>; branch_ref: Fact<string | null>; creation_head: Fact<string> };
 observed_binding_count: number; binding_coverage: Coverage; owner_chains: Collection<OwnerChain>;
}
export interface ExecutionInventoryV1 {
 schema_version: 1; workspace_id: string; repository_id: string; observed_at: string; detail: 'summary' | 'owners'; repository_git_common_dir: Fact<string>;
 coverage: { runtime_records: Coverage; bindings: Coverage; owner_chains: Coverage; accepted_results: Coverage };
 records: ExecutionRecord[];
 counts: { observed_records: number; observed_missing: number; observed_retired: number; invalid_candidates: number; coverage: Coverage };
 diagnostics: { code: ProducerReason; execution_id: string | null }[];
}
export interface ExecutionInventoryV2 extends Omit<ExecutionInventoryV1, 'schema_version' | 'diagnostics'> {
 schema_version: 2;
 diagnostics: (ExecutionInventoryV1['diagnostics'][number] & { source?: { root: 'workspace' | 'runtime'; path: string }; field?: string })[];
}
export type ExecutionInventory = ExecutionInventoryV1 | ExecutionInventoryV2;
export interface StatusCounts { staged: number; unstaged: number; untracked: number; conflicted: number }
export interface Ancestry { ahead: number; behind: number; contained: boolean }
export interface Upstream { ref: string; ahead: number; behind: number; basis: 'as of last fetch' }
export interface Drift {
 executionId: string; field: 'branch' | 'git-common-directory' | 'checkout-presence' | 'lifecycle' | 'binding-repository' | 'binding-checkout';
 state: 'matches' | 'differs' | 'unknown' | 'not-applicable'; recorded?: string | boolean | null; live?: string | boolean | null; reason?: RepositoryReason;
}
export interface RepositoryAssociation { executionId: string; relation: 'current-checkout' | 'historical-branch'; nativeOwner: Fact<'work-bundle' | 'harness' | 'user'>; lifecycle: ExecutionRecord['lifecycle_status']; bindingCount: Count; chains: Collection<OwnerChain> }
export interface RepositoryCheckout {
 checkoutKey: string; path: string; presence: Fact<'present' | 'missing'>;
 type: Fact<'member-checkout' | 'execution-worktree' | 'linked-worktree'>;
 branch: Fact<string | null>; tip: Fact<string | null>; status: Fact<StatusCounts>;
 associations: Collection<RepositoryAssociation>; drift: Drift[];
 acceptance: Fact<boolean>; acceptanceFreshness: Fact<'at-accepted-commit' | 'head-moved'>;
}
export interface RepositoryItem {
 itemKey: string; rowKind: 'branch' | 'branch-only' | 'detached' | 'unborn'; branch: Fact<string | null>; tip: Fact<string | null>;
 checkouts: Collection<RepositoryCheckout>; status: Fact<StatusCounts>; associations: Collection<RepositoryAssociation>;
 acceptance: Fact<boolean>; ancestry: Fact<Ancestry>; upstream: Fact<Upstream | null>; mandatoryRoles: ('default' | 'release')[];
 latestChain: Fact<OwnerChain | null>; additionalTaskCount: Count;
}
export interface RepositoryCounts {
 branches: Count; checkouts: Count;
 /** Current admitted checkout identities with native WorkBundle ownership,
  * counted across the entire inventory before row pagination. Task bindings and
  * historical branch associations do not establish native ownership. */
 ownedCheckouts: Count;
 changed: Count; integrated: Count; accepted: Count; attributed: Count; unattributed: Count; unknownAttribution: Count; retiredOrMissing: Count;
}
export interface RepositorySummary {
 schemaVersion: 1; repositoryId: string; observedAt: string; defaultBranch: Fact<string>; remoteHost: Fact<string>;
 remoteExecution?: RemoteExecutionMarker;
 member: Fact<{ checkoutKey: string; branch: Fact<string | null>; tip: Fact<string | null> }>;
 counts: RepositoryCounts; coverage: Coverage;
}
export interface RepositoryInventory extends RepositorySummary {
 detail: 'summary' | 'owners'; mandatoryBranches: Collection<{ ref: string; roles: ('default' | 'release')[]; present: Fact<boolean> }>;
 items: RepositoryItem[]; nextCursor: string | null;
 producerCoverage: ExecutionInventoryV1['coverage'];
}
export interface RepositoryLog { schemaVersion: 1; repositoryId: string; tips: string[]; commits: { id: string; parents: string[]; subject: string; committedAt: string; refs: string[] }[]; coverage: Coverage; nextCursor: string | null }
export interface CommitDetail { schemaVersion: 1; repositoryId: string; commit: string; parents: string[]; changes: Collection<{ path: string; status: string }>; nextCursor: string | null }
export interface RepositoryTree { schemaVersion: 1; repositoryId: string; commit: string; directory: string; entries: Collection<{ path: string; kind: 'tree' | 'regular-file' | 'unavailable' }>; nextCursor: string | null }
export interface RepositoryBlob { schemaVersion: 1; repositoryId: string; commit: string; path: string; text: string; totalChars: number; nextOffset: number | null }
export type RepositoryData = { schemaVersion: 1; items: RepositorySummary[]; coverage: Coverage; nextCursor: string | null } | RepositoryInventory | RepositoryLog | CommitDetail | RepositoryTree | RepositoryBlob | { schemaVersion: 1; operation: RepositoryQuery['operation']; coverage: Coverage };

const natural = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const reasonSchema = z.enum(repositoryReasons);
export const factSchema = <T extends z.ZodType>(value: T) => z.union([
 z.object({ state: z.literal('known'), value }).strict(),
 z.object({ state: z.literal('unknown'), reason: reasonSchema }).strict(),
 z.object({ state: z.literal('not-applicable') }).strict(),
]);
export const coverageSchema = z.union([
 z.object({ state: z.literal('complete'), reason: z.null() }).strict(),
 z.object({ state: z.enum(['partial', 'unavailable', 'not-loaded']), reason: reasonSchema }).strict(),
]);
export const countSchema = z.union([
 z.object({ state: z.literal('known'), value: natural }).strict(),
 z.object({ state: z.literal('partial'), minimum: natural, unknownItems: natural }).strict(),
 z.object({ state: z.literal('unavailable'), reason: reasonSchema }).strict(),
 z.object({ state: z.literal('not-loaded') }).strict(),
]);
const nextCursorSchema = z.string().min(1).max(512).nullable();
const collectionSchema = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), coverage: coverageSchema, nextCursor: nextCursorSchema.optional() }).strict();
const ownerReferenceSchema = z.object({ type: z.enum(['outline-specification', 'specification', 'root-plan', 'phase', 'task', 'executor-result', 'accepted-task-result', 'implementation-review']), id, state: z.enum(['active', 'superseded', 'archived']), plan_id: id.nullable(), phase_id: id.nullable(), path, recordKey: opaque.optional() }).strict();
const acceptedSchema = z.object({ reference: ownerReferenceSchema, accepted_at: factSchema(z.string().datetime()), recorded_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), acceptance_commit: factSchema(z.object({ id: z.string().regex(/^[a-f0-9]{40}$/), provenance: z.literal('implementation-review-commit'), review: ownerReferenceSchema }).strict()) }).strict();
const ownerChainSchema = z.object({
 outline: factSchema(ownerReferenceSchema.nullable()), specification: factSchema(ownerReferenceSchema), plan: factSchema(ownerReferenceSchema), phase: factSchema(ownerReferenceSchema), task: factSchema(ownerReferenceSchema),
 ownership: factSchema(z.object({ state: z.enum(['active', 'repair_owned', 'rereview_owned', 'releasable', 'released']), original_owner: id, current_owner: id, repair_owner: id.nullable(), rereview_owner: id.nullable() }).strict()),
 executor_results: collectionSchema(ownerReferenceSchema), accepted_results: collectionSchema(acceptedSchema),
 activity_at: factSchema(z.union([
  z.object({ at: z.string().datetime(), source: z.literal('binding-transition'), binding_id: id, transition_id: id }).strict(),
  z.object({ at: z.string().datetime(), source: z.literal('accepted-result'), reference: ownerReferenceSchema }).strict(),
 ])),
}).strict();
const associationSchema = z.object({ executionId: id, relation: z.enum(['current-checkout', 'historical-branch']), nativeOwner: factSchema(z.enum(['work-bundle', 'harness', 'user'])), lifecycle: factSchema(z.enum(['active', 'integrated', 'discarded', 'retired'])), bindingCount: countSchema, chains: collectionSchema(ownerChainSchema) }).strict();
const statusSchema = z.object({ staged: natural, unstaged: natural, untracked: natural, conflicted: natural }).strict();
const driftSchema = z.object({ executionId: id, field: z.enum(['branch', 'git-common-directory', 'checkout-presence', 'lifecycle', 'binding-repository', 'binding-checkout']), state: z.enum(['matches', 'differs', 'unknown', 'not-applicable']), recorded: z.union([z.string().max(4096), z.boolean(), z.null()]).optional(), live: z.union([z.string().max(4096), z.boolean(), z.null()]).optional(), reason: reasonSchema.optional() }).strict();
export const repositoryCheckoutSchema = z.object({ checkoutKey: opaque, path: z.string().max(4096), presence: factSchema(z.enum(['present', 'missing'])), type: factSchema(z.enum(['member-checkout', 'execution-worktree', 'linked-worktree'])), branch: factSchema(branchRefSchema.nullable()), tip: factSchema(commitSchema.nullable()), status: factSchema(statusSchema), associations: collectionSchema(associationSchema), drift: z.array(driftSchema), acceptance: factSchema(z.boolean()), acceptanceFreshness: factSchema(z.enum(['at-accepted-commit', 'head-moved'])) }).strict();
export const repositoryItemSchema = z.object({ itemKey: opaque, rowKind: z.enum(['branch', 'branch-only', 'detached', 'unborn']), branch: factSchema(branchRefSchema.nullable()), tip: factSchema(commitSchema.nullable()), checkouts: collectionSchema(repositoryCheckoutSchema), status: factSchema(statusSchema), associations: collectionSchema(associationSchema), acceptance: factSchema(z.boolean()), ancestry: factSchema(z.object({ ahead: natural, behind: natural, contained: z.boolean() }).strict()), upstream: factSchema(z.object({ ref: z.string().regex(/^refs\/[^\x00-\x20\x7f]+$/), ahead: natural, behind: natural, basis: z.literal('as of last fetch') }).strict().nullable()), mandatoryRoles: z.array(z.enum(['default', 'release'])), latestChain: factSchema(ownerChainSchema.nullable()), additionalTaskCount: countSchema }).strict();
const remoteEnvKeySchema = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/);
const remoteSyncExcludeSchema = z.string().min(1).refine(
 v => !/^(?:\/|\\|~|[A-Za-z]:)/.test(v) && !/(?:^|[/\\])\.\.(?:[/\\]|$)/.test(v),
);
export const remoteExecutionEnvironmentSchema = z.object({
 osFamily: z.enum(['linux', 'windows']),
 arch: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/).optional(),
 purpose: z.string().min(1).max(240).optional(),
 preferredSync: z.enum(['auto', 'tar', 'rsync']).optional(),
 syncExcludes: z.array(remoteSyncExcludeSchema).optional(),
}).strict();
export const remoteExecutionMarkerSchema = z.object({
 schemaVersion: z.literal(1),
 mode: z.enum(['required', 'preferred']),
 defaultEnvironment: remoteEnvKeySchema,
 environments: z.record(remoteEnvKeySchema, remoteExecutionEnvironmentSchema).refine(envs => Object.keys(envs).length >= 1),
}).strict().refine(marker => Object.prototype.hasOwnProperty.call(marker.environments, marker.defaultEnvironment));

const rawRemoteEnvSchema = z.object({
 os_family: z.enum(['linux', 'windows']),
 arch: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/).optional(),
 purpose: z.string().min(1).max(240).optional(),
 preferred_sync: z.enum(['auto', 'tar', 'rsync']).optional(),
 sync_excludes: z.array(remoteSyncExcludeSchema).optional(),
}).strict();
const rawRemoteExecutionMarkerSchema = z.object({
 schema_version: z.literal(1),
 mode: z.enum(['required', 'preferred']),
 default_environment: remoteEnvKeySchema,
 environments: z.record(remoteEnvKeySchema, rawRemoteEnvSchema).refine(envs => Object.keys(envs).length >= 1),
}).strict().refine(marker => Object.prototype.hasOwnProperty.call(marker.environments, marker.default_environment));

/** Parse a portable `source_repositories[].remote_execution` block matching `repository-remote-execution-v1`. */
export function parseRawRemoteExecutionMarker(raw: unknown): RemoteExecutionMarker | undefined {
 const parsed = rawRemoteExecutionMarkerSchema.safeParse(raw);
 if (!parsed.success) return undefined;
 const environments: RemoteExecutionMarker['environments'] = {};
 for (const [envKey, env] of Object.entries(parsed.data.environments)) {
  environments[envKey] = {
   osFamily: env.os_family,
   ...(env.arch !== undefined ? { arch: env.arch } : {}),
   ...(env.purpose !== undefined ? { purpose: env.purpose } : {}),
   ...(env.preferred_sync !== undefined ? { preferredSync: env.preferred_sync } : {}),
   ...(env.sync_excludes !== undefined ? { syncExcludes: env.sync_excludes } : {}),
  };
 }
 const marker: RemoteExecutionMarker = {
  schemaVersion: 1,
  mode: parsed.data.mode,
  defaultEnvironment: parsed.data.default_environment,
  environments,
 };
 return remoteExecutionMarkerSchema.safeParse(marker).success ? marker : undefined;
}

const summaryFields = {
 schemaVersion: z.literal(1), repositoryId: id, observedAt: z.string().datetime(), defaultBranch: factSchema(branchRefSchema),
 remoteHost: factSchema(z.string().min(1).max(253).regex(/^[a-z0-9.:[\]-]+$/)),
 remoteExecution: remoteExecutionMarkerSchema.optional(),
 member: factSchema(z.object({ checkoutKey: opaque, branch: factSchema(branchRefSchema.nullable()), tip: factSchema(commitSchema.nullable()) }).strict()),
 counts: z.object({ branches: countSchema, checkouts: countSchema, ownedCheckouts: countSchema, changed: countSchema, integrated: countSchema, accepted: countSchema, attributed: countSchema, unattributed: countSchema, unknownAttribution: countSchema, retiredOrMissing: countSchema }).strict(), coverage: coverageSchema,
};
export const repositorySummarySchema = z.object(summaryFields).strict();
export const repositoryInventorySchema = z.object({ ...summaryFields, detail: z.enum(['summary', 'owners']), mandatoryBranches: collectionSchema(z.object({ ref: branchRefSchema, roles: z.array(z.enum(['default', 'release'])), present: factSchema(z.boolean()) }).strict()), items: z.array(repositoryItemSchema), nextCursor: nextCursorSchema, producerCoverage: z.object({ runtime_records: coverageSchema, bindings: coverageSchema, owner_chains: coverageSchema, accepted_results: coverageSchema }).strict() }).strict();
export const repositoryDataSchema = z.union([
 z.object({ schemaVersion: z.literal(1), items: z.array(repositorySummarySchema), coverage: coverageSchema, nextCursor: nextCursorSchema }).strict(), repositoryInventorySchema,
 z.object({ schemaVersion: z.literal(1), repositoryId: id, tips: z.array(commitSchema), commits: z.array(z.object({ id: commitSchema, parents: z.array(commitSchema), subject: z.string(), committedAt: z.string().datetime(), refs: z.array(z.string()) }).strict()), coverage: coverageSchema, nextCursor: nextCursorSchema }).strict(),
 z.object({ schemaVersion: z.literal(1), repositoryId: id, commit: commitSchema, parents: z.array(commitSchema), changes: collectionSchema(z.object({ path, status: z.string() }).strict()), nextCursor: nextCursorSchema }).strict(),
 z.object({ schemaVersion: z.literal(1), repositoryId: id, commit: commitSchema, directory: z.string().max(4096), entries: collectionSchema(z.object({ path, kind: z.enum(['tree', 'regular-file', 'unavailable']) }).strict()), nextCursor: nextCursorSchema }).strict(),
 z.object({ schemaVersion: z.literal(1), repositoryId: id, commit: commitSchema, path, text: z.string().max(65536), totalChars: natural, nextOffset: natural.nullable() }).strict(),
 z.object({ schemaVersion: z.literal(1), operation: z.enum(['summary', 'inventory', 'log', 'commit', 'tree', 'blob']), coverage: coverageSchema }).strict(),
]);

export function repositoryReasonText(reason: RepositoryReason): string {
 if (reason === 'REPOSITORY_READ_CANCELLED') return 'Repository read cancelled';
 if (reason === 'REPOSITORY_READ_LIMIT') return 'Repository observation exceeded its read limit';
 if (reason === 'CURSOR_UNAVAILABLE' || reason === 'REPOSITORY_OBSERVATION_CHANGED') return 'Repository observation changed; refresh to continue';
 if (reason.startsWith('WB_EXECUTION_INVENTORY_') || reason === 'ATTRIBUTION_UNAVAILABLE') return 'Repository attribution unavailable';
 if (reason === 'INVALID_REPOSITORY_QUERY' || reason === 'INVALID_BOUND') return 'Invalid repository query';
 if (reason === 'HISTORY_UNAVAILABLE') return 'Repository history unavailable';
 return 'Repository observation unavailable';
}
