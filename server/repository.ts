import { createHash, randomBytes } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';
import {
 repositoryQuerySchema, branchRefSchema, known, unknown, complete, unavailable, unloaded,
 type Fact, type Coverage, type Count, type RepositoryQuery, type RepositorySummary,
 type RepositoryInventory, type RepositoryItem, type RepositoryCheckout, type RepositoryAssociation,
 type ExecutionInventory, type ExecutionRecord, type OwnerChain, type OwnerReference,
 type RepositoryData, type Drift, type StatusCounts,
} from '../shared/repository.ts';
import type { Observation, RemoteExecutionMarker } from '../shared/contracts.ts';
import type { Catalog } from './orchestration.ts';
import { observeGit, readAncestry, runRepositoryGit, RepositoryReadError, INVENTORY_LIMIT, type GitObservation, type GitCheckout, type BoundedCommandOptions } from './repository-git.ts';
import { readExecutionInventory, validateExecutionInventory, type ExecutionInventoryReader } from './execution-inventory.ts';
import { RepositoryHistory, HistoryReadError } from './repository-history.ts';
import { SafeReadError } from './safe-read.ts';

export interface RepositoryMember { id: string; root?: string; expectedCommonDir?: string; admissionReason?: 'REPOSITORY_UNAVAILABLE' | 'REPOSITORY_IDENTITY_MISMATCH'; defaultBranch?: string; remoteHost?: string; remoteExecution?: RemoteExecutionMarker }
export interface RepositoryContext { workspaceId: string; workspaceRoot: string; toolkit: string; configRoot: string; catalog: Catalog; members: RepositoryMember[] }
export interface RepositoryServiceOptions { producer?: ExecutionInventoryReader; git?: Omit<BoundedCommandOptions, 'cwd' | 'env' | 'signal'> }
type ReadContext = RepositoryContext & { repositoryId: string };
const key = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export const repositoryItemKey = (context: RepositoryContext, repositoryId: string, identity: unknown) => key([context.workspaceId, context.workspaceRoot, repositoryId, identity]);
// Record paths are compared as data only. Never stat/follow a producer-supplied
// path; live canonical identities come exclusively from admitted Git checkouts.
const samePath = (left: string, right: string) => isAbsolute(left) && isAbsolute(right) && resolve(left) === resolve(right);
const factValue = <T>(fact: Fact<T>): T | undefined => fact.state === 'known' ? fact.value : undefined;
const number = (value: number): Count => ({ state: 'known', value });
function total(facts: Fact<boolean>[]): Count {
 const minimum = facts.filter(fact => fact.state === 'known' && fact.value).length;
 const unknownItems = facts.filter(fact => fact.state === 'unknown').length;
 return unknownItems ? { state: 'partial', minimum, unknownItems } : number(minimum);
}
function coveredTotal(facts: Fact<boolean>[], coverage: Coverage): Count {
 const count = total(facts);
 if (coverage.state === 'complete') return count;
 return count.state === 'known' ? { state: 'partial', minimum: count.value, unknownItems: 1 } : count.state === 'partial' ? { ...count, unknownItems: count.unknownItems + 1 } : count;
}
function mergeCoverage(values: Coverage[]): Coverage {
 const failed = values.find(value => value.state === 'unavailable');
 if (failed) return values.some(value => value.state === 'complete' || value.state === 'partial') ? { state: 'partial', reason: failed.reason! } : failed;
 return values.find(value => value.state === 'partial') ?? values.find(value => value.state === 'not-loaded') ?? complete;
}
const producerUnavailable = (): ExecutionInventory['coverage'] => ({ runtime_records: unavailable(), bindings: unavailable(), owner_chains: unavailable(), accepted_results: unavailable() });
function recordIdentity(record: ExecutionRecord, git: GitObservation): boolean {
 return record.recorded_identity.source_repository.state === 'known' && samePath(record.recorded_identity.source_repository.value, git.identity.root)
  && record.recorded_identity.git_common_dir.state === 'known' && samePath(record.recorded_identity.git_common_dir.value, git.identity.commonDir);
}
function currentRecord(record: ExecutionRecord, checkout: GitCheckout, git: GitObservation): boolean {
 return recordIdentity(record, git) && !!checkout.identity && samePath(record.checkout_path, checkout.identity.root)
  && record.recorded_identity.git_dir.state === 'known' && samePath(record.recorded_identity.git_dir.value, checkout.identity.gitDir);
}
function comparisonRecord(record: ExecutionRecord, checkout: GitCheckout, git: GitObservation): boolean {
 return record.recorded_identity.source_repository.state === 'known' && samePath(record.recorded_identity.source_repository.value, git.identity.root)
  && !!checkout.identity && samePath(record.checkout_path, checkout.identity.root)
  && record.recorded_identity.git_dir.state === 'known' && samePath(record.recorded_identity.git_dir.value, checkout.identity.gitDir);
}
function retired(record: ExecutionRecord): boolean { return record.lifecycle_status.state === 'known' && ['retired', 'discarded'].includes(record.lifecycle_status.value) || record.checkout_presence.state === 'known' && record.checkout_presence.value === 'missing'; }
function linkedCoverage(producer?: ExecutionInventory): boolean { return !!producer && producer.coverage.runtime_records.state === 'complete' && producer.coverage.bindings.state === 'complete'; }
function decoratedChain(chain: OwnerChain, context: RepositoryContext): OwnerChain {
 const ref = (value: OwnerReference): OwnerReference => ({ ...value, recordKey: key([context.workspaceId, context.workspaceRoot, value.type, 'workspace', value.path]) });
 const fact = (value: Fact<OwnerReference>): Fact<OwnerReference> => value.state === 'known' ? known(ref(value.value)) : value;
 return {
  ...chain, outline: chain.outline.state === 'known' ? known(chain.outline.value === null ? null : ref(chain.outline.value)) : chain.outline,
  specification: fact(chain.specification), plan: fact(chain.plan), phase: fact(chain.phase), task: fact(chain.task),
  executor_results: { ...chain.executor_results, items: chain.executor_results.items.map(ref) },
  accepted_results: { ...chain.accepted_results, items: chain.accepted_results.items.map(accepted => ({ ...accepted, reference: ref(accepted.reference), acceptance_commit: accepted.acceptance_commit.state === 'known' ? known({ ...accepted.acceptance_commit.value, review: ref(accepted.acceptance_commit.value.review) }) : accepted.acceptance_commit })) },
  activity_at: chain.activity_at.state === 'known' && chain.activity_at.value.source === 'accepted-result' ? known({ ...chain.activity_at.value, reference: ref(chain.activity_at.value.reference) }) : chain.activity_at,
 };
}
function association(record: ExecutionRecord, relation: RepositoryAssociation['relation'], context: RepositoryContext): RepositoryAssociation {
 return { executionId: record.execution_id, relation, nativeOwner: record.owner, lifecycle: record.lifecycle_status,
  bindingCount: record.binding_coverage.state === 'complete' ? number(record.observed_binding_count) : { state: 'partial', minimum: record.observed_binding_count, unknownItems: 1 },
  chains: { coverage: record.owner_chains.coverage, items: record.owner_chains.items.map(chain => decoratedChain(chain, context)) } };
}
function acceptance(associations: RepositoryAssociation[], coverage: Coverage): Fact<boolean> {
 if (associations.some(association => association.chains.items.some(chain => chain.accepted_results.items.length > 0))) return known(true);
 if (coverage.state !== 'complete' || associations.some(association => association.chains.coverage.state !== 'complete' || association.chains.items.some(chain => chain.accepted_results.coverage.state !== 'complete'))) return unknown('ATTRIBUTION_UNAVAILABLE');
 return known(false);
}
function driftFor(record: ExecutionRecord, checkout: GitCheckout, git: GitObservation): Drift[] {
 const compare = (field: Drift['field'], recorded: Fact<string | boolean | null>, live: Fact<string | boolean | null>): Drift => {
  if (recorded.state !== 'known' || live.state !== 'known') return { executionId: record.execution_id, field, state: 'unknown', reason: 'ATTRIBUTION_UNAVAILABLE' };
  return { executionId: record.execution_id, field, state: recorded.value === live.value ? 'matches' : 'differs', recorded: recorded.value, live: live.value };
 };
 // Directory identity is displayed as a fixed observation label, never as a
 // runtime path. Comparisons use canonical directories before screening.
 const common = record.recorded_identity.git_common_dir;
 const commonComparison = compare('git-common-directory', common.state === 'known' ? known(samePath(common.value, git.identity.commonDir)) : common, known(true));
 const lifecycle = record.lifecycle_status;
 return [compare('branch', record.recorded_identity.branch_ref, checkout.branch), commonComparison,
  compare('checkout-presence', record.checkout_presence, checkout.presence),
  compare('lifecycle', lifecycle.state === 'known' ? known(!['retired', 'discarded'].includes(lifecycle.value)) : lifecycle, known(true)),
  ...record.record_sources.includes('binding') ? [compare('binding-repository', record.recorded_identity.source_repository.state === 'known' ? known(samePath(record.recorded_identity.source_repository.value, git.identity.root)) : record.recorded_identity.source_repository, known(true)), compare('binding-checkout', known(samePath(record.checkout_path, checkout.path)), known(true))] : [],
 ];
}
function aggregateStatus(checkouts: RepositoryCheckout[], coverage: Coverage): Fact<StatusCounts> {
 if (coverage.state !== 'complete' || checkouts.some(checkout => checkout.status.state !== 'known')) return unknown();
 if(!checkouts.length)return {state:'not-applicable'};
 const sum: StatusCounts = { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 };
 for (const checkout of checkouts) if (checkout.status.state === 'known') for (const field of Object.keys(sum) as (keyof StatusCounts)[]) sum[field] += checkout.status.value[field];
 return known(sum);
}

export class RepositoryService {
 private cursors = new Map<string, { signature: string; offset: number }>();
 private history = new RepositoryHistory();
 constructor(private options: RepositoryServiceOptions = {}) {}
 private page<T>(items: T[], signature: string, limit: number, cursor?: string, initialOffset=0) {
  let offset = initialOffset;
  if (cursor) { const bound = this.cursors.get(cursor); if (!bound || bound.signature !== signature) throw new Error('CURSOR_UNAVAILABLE'); offset = bound.offset; }
  let nextCursor: string | null = null;
  if (offset + limit < items.length) { nextCursor = randomBytes(24).toString('hex'); if (this.cursors.size >= 1000) this.cursors.delete(this.cursors.keys().next().value!); this.cursors.set(nextCursor, { signature, offset: offset + limit }); }
  return { items: items.slice(offset, offset + limit), nextCursor };
 }
 async read(input: RepositoryQuery, context: RepositoryContext, signal?: AbortSignal): Promise<Observation<RepositoryData>> {
  const parsed = repositoryQuerySchema.safeParse(input);
  if (!parsed.success) throw new Error('INVALID_REPOSITORY_QUERY');
  const query = parsed.data;
  if (query.workspaceId !== context.workspaceId) throw new Error('WORKSPACE_UNAVAILABLE');
  if (signal?.aborted) throw new Error('REPOSITORY_READ_CANCELLED');
  const provenance = { workspaceId: context.workspaceId, source: 'live-local-repository', observedAt: new Date().toISOString() };
  const budget = { remaining: INVENTORY_LIMIT };
  if (query.operation === 'summary') {
   const observed = await Promise.all([...context.members].sort((a,b)=>a.id.localeCompare(b.id)).map(member => this.inventory(context, member, undefined, signal, budget)));
   if (signal?.aborted) throw new Error('REPOSITORY_READ_CANCELLED');
   const signature = key([context.workspaceId, context.workspaceRoot, 'summary', query.limit ?? 50, observed.map(value => value.signature)]);
   const page = this.page(observed.map(value => this.summary(value.data)), signature, query.limit ?? 50, query.cursor);
   const coverage = mergeCoverage(observed.map(value => value.data.coverage));
   return { state: coverage.state === 'unavailable' ? 'unavailable' : page.items.length ? 'available' : 'empty', provenance, data: { schemaVersion: 1, ...page, coverage } };
  }
  const member = context.members.find(member => member.id === query.repositoryId);
  if (!member) throw new Error('REPOSITORY_UNAVAILABLE');
  if (query.operation !== 'inventory') {
   try {const data=await this.history.read(query,context,member,{...this.options.git,signal,budget,expectedCommonDir:member.expectedCommonDir});if(signal?.aborted)throw new RepositoryReadError('REPOSITORY_READ_CANCELLED');return {state:'available',provenance:{...provenance,repositoryId:member.id},data};}
   catch(error){const reason=error instanceof RepositoryReadError?error.code:error instanceof HistoryReadError?error.code:error instanceof SafeReadError?'CONTENT_EXCLUDED':'HISTORY_UNAVAILABLE';return {state:'unavailable',reason,provenance:{...provenance,repositoryId:member.id},data:{schemaVersion:1,operation:query.operation,coverage:unavailable(reason)}};}
  }
  const observed = await this.inventory(context, member, query.detail ?? 'summary', signal, budget);
  if (signal?.aborted) throw new Error('REPOSITORY_READ_CANCELLED');
  const limit=query.limit??50;
  let initialOffset=0;
  if(query.itemKey!==undefined){const index=observed.data.items.findIndex(item=>item.itemKey===query.itemKey);if(index<0)throw new Error('SELECTION_UNAVAILABLE');initialOffset=Math.floor(index/limit)*limit;}
  const page = this.page(observed.data.items, key([context.workspaceId, context.workspaceRoot, member.id, query.detail ?? 'summary', limit, observed.signature]), limit, query.cursor,initialOffset);
  return { state: observed.data.coverage.state === 'unavailable' ? 'unavailable' : 'available', provenance: { ...provenance, repositoryId: member.id, detail: query.detail ?? 'summary' }, data: { ...observed.data, ...page } };
 }
 private summary(data: RepositoryInventory): RepositorySummary {
  const { schemaVersion, repositoryId, observedAt, defaultBranch, remoteHost, remoteExecution, member, counts, coverage } = data;
  return { schemaVersion, repositoryId, observedAt, defaultBranch, remoteHost, ...(remoteExecution ? { remoteExecution } : {}), member, counts, coverage };
 }
 private async inventory(context: RepositoryContext, member: RepositoryMember, detail: 'summary' | 'owners' | undefined, signal?: AbortSignal, budget = { remaining: INVENTORY_LIMIT }): Promise<{ data: RepositoryInventory; signature: string }> {
  const options = { ...this.options.git, signal, budget, expectedCommonDir: member.expectedCommonDir };
  const observedAt = new Date().toISOString(), proposedDefault = member.defaultBranch ? 'refs/heads/' + member.defaultBranch.replace(/^refs\/heads\//, '') : undefined;
  const defaultRef = branchRefSchema.safeParse(proposedDefault).success ? proposedDefault : undefined;
  const defaultBranch = defaultRef ? known(defaultRef) : unknown();
  const emptyCount: Count = { state: 'unavailable', reason: 'REPOSITORY_UNAVAILABLE' };
  const emptyOwnerCount: Count = detail === 'owners' ? { state: 'unavailable', reason: 'ATTRIBUTION_UNAVAILABLE' } : { state: 'not-loaded' };
  const base: RepositoryInventory = { schemaVersion: 1, repositoryId: member.id, observedAt, defaultBranch, remoteHost: member.remoteHost ? known(member.remoteHost) : unknown(), ...(member.remoteExecution ? { remoteExecution: member.remoteExecution } : {}), member: unknown(), counts: { branches: emptyCount, checkouts: emptyCount, ownedCheckouts: detail ? {state:'unavailable',reason:'ATTRIBUTION_UNAVAILABLE'} : {state:'not-loaded'}, changed: emptyCount, integrated: emptyCount, accepted: emptyOwnerCount, attributed: emptyOwnerCount, unattributed: emptyOwnerCount, unknownAttribution: emptyOwnerCount, retiredOrMissing: detail ? { state: 'unavailable', reason: 'ATTRIBUTION_UNAVAILABLE' } : { state: 'not-loaded' } }, coverage: unavailable('REPOSITORY_UNAVAILABLE'), detail: detail ?? 'summary', mandatoryBranches: { items: defaultRef ? [{ ref: defaultRef, roles: ['default'], present: unknown() }] : [], coverage: unavailable('REPOSITORY_UNAVAILABLE') }, items: [], nextCursor: null, producerCoverage: detail ? producerUnavailable() : { runtime_records: unloaded, bindings: unloaded, owner_chains: unloaded, accepted_results: unloaded } };
  let git: GitObservation;
  const failed=(reason:'REPOSITORY_UNAVAILABLE'|'REPOSITORY_IDENTITY_MISMATCH'|'REPOSITORY_READ_LIMIT'|'REPOSITORY_READ_CANCELLED')=>({data:{...base,coverage:unavailable(reason),member:unknown(reason)},signature:key([member,reason])});
  try { if (member.admissionReason || !member.root || !member.expectedCommonDir) return failed(member.admissionReason??'REPOSITORY_UNAVAILABLE'); git = await observeGit(member.root, options); }
  catch (error) { if (signal?.aborted) throw error; return failed(error instanceof RepositoryReadError?error.code:'REPOSITORY_UNAVAILABLE'); }
  let producer: ExecutionInventory | undefined;
  const producerContext: ReadContext = { ...context, repositoryId: member.id };
  if (detail) {
   try {
    const result = await (this.options.producer ?? readExecutionInventory)(producerContext, detail, signal);
    if (result) { budget.remaining -= Buffer.byteLength(JSON.stringify(result)); if(budget.remaining < 0)throw new RepositoryReadError('REPOSITORY_READ_LIMIT'); producer = await validateExecutionInventory(result, producerContext, detail); }
    if (producer?.repository_git_common_dir.state !== 'known' || !samePath(producer.repository_git_common_dir.value, git.identity.commonDir)) producer = undefined;
   } catch { if (signal?.aborted) throw new Error('REPOSITORY_READ_CANCELLED'); }
  }
  const producerCoverage = producer?.coverage ?? base.producerCoverage;
  const ownerCoverage = detail === undefined ? unloaded : producerCoverage.owner_chains;
  const records = producer?.records ?? [];
  const checkoutRows = git.checkouts.map(checkout => {
   const exact = records.filter(record => currentRecord(record, checkout, git));
   const comparisons = records.filter(record => comparisonRecord(record, checkout, git));
   const active = exact.filter(record => !retired(record));
   const conflicts = records.some(record => samePath(record.checkout_path, checkout.path) && !currentRecord(record, checkout, git));
   const associationCoverage: Coverage = conflicts ? { state: 'partial', reason: 'WB_EXECUTION_INVENTORY_IDENTITY_MISMATCH' } : ownerCoverage;
   const associations = active.map(record => association(record, 'current-checkout', context));
   const native = active.filter(record => record.record_sources.includes('sidecar'));
   const nativeOwners = new Set(native.flatMap(record => record.owner.state === 'known' ? [record.owner.value] : []));
   const owned: Fact<boolean> = checkout.identity && !conflicts && native.length > 0 && native.every(record => record.owner.state === 'known' && record.lifecycle_status.state === 'known' && record.checkout_presence.state === 'known' && record.checkout_presence.value === 'present') && nativeOwners.size === 1
    ? known(nativeOwners.has('work-bundle')) : unknown('ATTRIBUTION_UNAVAILABLE');
   const type: RepositoryCheckout['type'] = checkout.identity?.root === git.identity.root && checkout.identity.gitDir === git.identity.gitDir ? known('member-checkout')
    : active.some(record => record.kind.state === 'known' && record.kind.value === 'worktree') ? known('execution-worktree')
    : linkedCoverage(producer) && !exact.length && !conflicts && checkout.identity ? known('linked-worktree') : unknown('ATTRIBUTION_UNAVAILABLE');
   const accepted = acceptance(associations, associationCoverage);
   const commits = associations.flatMap(association => association.chains.items.flatMap(chain => chain.accepted_results.items.flatMap(result => result.acceptance_commit.state === 'known' ? [result.acceptance_commit.value.id] : [])));
   const tip = factValue(checkout.tip);
   const freshness: RepositoryCheckout['acceptanceFreshness'] = commits.length && typeof tip === 'string' ? known(commits.includes(tip) ? 'at-accepted-commit' : 'head-moved') : unknown('ATTRIBUTION_UNAVAILABLE');
   const drift = comparisons.flatMap(record => driftFor(record, checkout, git)).map(comparison => linkedCoverage(producer) ? comparison : { executionId: comparison.executionId, field: comparison.field, state: 'unknown' as const, reason: 'ATTRIBUTION_UNAVAILABLE' as const });
   const row: RepositoryCheckout = { checkoutKey: repositoryItemKey(context, member.id, [checkout.path, checkout.identity?.gitDir ?? null]), path: checkout.path, presence: checkout.presence, type, branch: checkout.branch, tip: checkout.tip, status: checkout.status, associations: { items: associations, coverage: associationCoverage }, drift, acceptance: accepted, acceptanceFreshness: freshness };
   return { checkout, row, owned };
  });
  const defaultTip = git.branches.find(branch => branch.ref === defaultRef)?.tip;
  // The captured immutable pairs repeat across branch-only rows. Share their
  // traversal within this observation only; every request still admits afresh.
  const ancestryReads=new Map<string,ReturnType<typeof readAncestry>>();
  const ancestryFor=(tip:string|null,base:string|undefined)=>{const pair=JSON.stringify([tip,base]);let read=ancestryReads.get(pair);if(!read){read=readAncestry(git.identity.root,tip,base,options);ancestryReads.set(pair,read)}return read};
  const makeItem = async (ref: string | null, tip: string | null, rows: RepositoryCheckout[], upstreamRef?: string | null): Promise<RepositoryItem> => {
   const branchOnly = rows.length === 0 && git.checkoutCoverage.state === 'complete';
   const historical = branchOnly && ref ? records.filter(record => recordIdentity(record, git) && record.recorded_identity.branch_ref.state === 'known' && record.recorded_identity.branch_ref.value === ref).map(record => association(record, 'historical-branch', context)) : [];
   const associations = [...rows.flatMap(row => row.associations.items), ...historical];
   const historicalConflict = branchOnly && records.some(record => record.recorded_identity.branch_ref.state === 'known' && record.recorded_identity.branch_ref.value === ref && !recordIdentity(record, git));
   const associationCoverage = historicalConflict ? { state: 'partial' as const, reason: 'WB_EXECUTION_INVENTORY_IDENTITY_MISMATCH' as const } : mergeCoverage([ownerCoverage, ...rows.map(row => row.associations.coverage)]);
   const ancestry = await ancestryFor(tip, defaultTip);
   let upstream: RepositoryItem['upstream'] = upstreamRef ? unknown() : known(null);
   if (upstreamRef && tip) {
    try {
     const upstreamTip = (await runRepositoryGit(git.identity.root, ['rev-parse', '--verify', upstreamRef + '^{commit}'], options)).toString('utf8').trim();
     const counts = await ancestryFor(tip, upstreamTip);
     if (counts.state === 'known') upstream = known({ ref: upstreamRef, ahead: counts.value.ahead, behind: counts.value.behind, basis: 'as of last fetch' });
    } catch (error) { if (signal?.aborted) throw error; }
   }
   const chains = associations.flatMap(association => association.chains.items);
   const ordered = [...chains].sort((a, b) => (b.activity_at.state === 'known' ? Date.parse(b.activity_at.value.at) : -Infinity) - (a.activity_at.state === 'known' ? Date.parse(a.activity_at.value.at) : -Infinity) || JSON.stringify(a.task).localeCompare(JSON.stringify(b.task)));
   const taskKeys = new Set(chains.flatMap(chain => chain.task.state === 'known' ? [JSON.stringify([chain.task.value.type, chain.task.value.id, chain.task.value.plan_id, chain.task.value.phase_id])] : []));
   const unknownTasks = chains.filter(chain => chain.task.state !== 'known').length;
   const additionalTaskCount: Count = associationCoverage.state === 'complete' && !unknownTasks ? number(Math.max(0, taskKeys.size - 1)) : associationCoverage.state === 'not-loaded' ? { state: 'not-loaded' } : { state: 'partial', minimum: Math.max(0, taskKeys.size - 1), unknownItems: unknownTasks + 1 };
   const roles: RepositoryItem['mandatoryRoles'] = [...ref === defaultRef ? ['default' as const] : [], ...ref?.startsWith('refs/heads/release/') ? ['release' as const] : []];
   return { itemKey: repositoryItemKey(context, member.id, ref ?? rows.map(row => row.checkoutKey)), rowKind: !tip ? 'unborn' : ref === null ? 'detached' : branchOnly ? 'branch-only' : 'branch', branch: known(ref), tip: known(tip), checkouts: { items: rows, coverage: git.checkoutCoverage }, status: aggregateStatus(rows, git.checkoutCoverage), associations: { items: associations, coverage: associationCoverage }, acceptance: ref === defaultRef && !associations.length && associationCoverage.state === 'complete' ? { state: 'not-applicable' } : acceptance(associations, associationCoverage), ancestry, upstream, mandatoryRoles: roles,
    latestChain: associationCoverage.state === 'complete' && chains.every(chain => chain.activity_at.state === 'known') ? known(ordered[0] ?? null) : unknown('ATTRIBUTION_UNAVAILABLE'), additionalTaskCount };
  };
  const items = await Promise.all(git.branches.map(branch => makeItem(branch.ref, branch.tip, checkoutRows.filter(value => value.checkout.registeredBranch === branch.ref).map(value => value.row), branch.upstream)));
  for (const { checkout, row } of checkoutRows) if (!checkout.registeredBranch || !git.branches.some(branch => branch.ref === checkout.registeredBranch)) items.push(await makeItem(checkout.registeredBranch, checkout.registeredTip, [row]));
  items.sort((a, b) => a.itemKey.localeCompare(b.itemKey));
  const mandatory = new Map<string, ('default' | 'release')[]>(); if (defaultRef) mandatory.set(defaultRef, ['default']);
  for (const branch of git.branches) if (branch.ref.startsWith('refs/heads/release/')) mandatory.set(branch.ref, [...mandatory.get(branch.ref) ?? [], 'release']);
  const matchedMember = checkoutRows.find(value => value.row.type.state === 'known' && value.row.type.value === 'member-checkout')?.row;
  const attributionKnown = (item: RepositoryItem): Fact<boolean> => item.associations.items.some(association => association.chains.items.length) ? known(true) : item.associations.coverage.state === 'complete' ? known(false) : unknown('ATTRIBUTION_UNAVAILABLE');
  const attribution = items.map(attributionKnown);
  const collapsed = records.filter(record => retired(record));
  const uncertainCollapsed = records.filter(record => !retired(record) && (record.lifecycle_status.state === 'unknown' || record.checkout_presence.state === 'unknown')).length;
  const retirementCount: Count = !detail ? { state: 'not-loaded' } : !producer ? { state: 'unavailable', reason: 'ATTRIBUTION_UNAVAILABLE' } : producer.counts.coverage.state === 'complete' && !uncertainCollapsed ? number(collapsed.length) : { state: 'partial', minimum: collapsed.length, unknownItems: uncertainCollapsed + producer.counts.invalid_candidates };
  const coverage = mergeCoverage([git.branchCoverage, git.checkoutCoverage]);
  const ownedCheckouts: Count = !detail ? { state: 'not-loaded' } : !producer ? { state: 'unavailable', reason: 'ATTRIBUTION_UNAVAILABLE' }
   : coveredTotal(checkoutRows.map(value => value.owned), mergeCoverage([git.checkoutCoverage, producer.coverage.runtime_records]));
  const counts = { branches: git.branchCoverage.state === 'complete' ? number(git.branches.length) : emptyCount, checkouts: git.checkoutCoverage.state === 'complete' ? number(git.checkouts.length) : emptyCount,
   ownedCheckouts,
   changed: coveredTotal(items.map(item => item.status.state === 'known' ? known(Object.values(item.status.value).some(value => value > 0)) : item.status.state==='not-applicable'?item.status:unknown()), coverage),
   integrated: coveredTotal(items.filter(item=>!item.mandatoryRoles.includes('default')).map(item => item.ancestry.state === 'known' ? known(item.ancestry.value.contained) : unknown()), coverage),
   accepted: detail === 'owners' ? coveredTotal(items.map(item => item.acceptance), coverage) : { state: 'not-loaded' as const },
   attributed: detail === 'owners' ? coveredTotal(attribution, coverage) : { state: 'not-loaded' as const },
   unattributed: detail === 'owners' ? coveredTotal(attribution.map(fact => fact.state === 'known' ? known(!fact.value) : fact), coverage) : { state: 'not-loaded' as const },
   unknownAttribution: detail === 'owners' ? coverage.state === 'complete' ? number(attribution.filter(fact => fact.state === 'unknown').length) : { state: 'partial' as const, minimum: attribution.filter(fact => fact.state === 'unknown').length, unknownItems: 1 } : { state: 'not-loaded' as const }, retiredOrMissing: retirementCount };
  return { signature: key([context.workspaceId, context.workspaceRoot, member, git.signature]), data: { ...base, coverage, counts, member: matchedMember ? known({ checkoutKey: matchedMember.checkoutKey, branch: matchedMember.branch, tip: matchedMember.tip }) : unknown(), producerCoverage, mandatoryBranches: { items: [...mandatory].map(([ref, roles]) => ({ ref, roles, present: git.branchCoverage.state === 'complete' ? known(git.branches.some(branch => branch.ref === ref)) : unknown() })), coverage: git.branchCoverage }, items } };
 }
}
