import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, realpath, readdir, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stringify } from 'yaml';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { contractValidator, loadCatalog } from '../server/orchestration.ts';
import { ObservationFacade } from '../server/facade.ts';
import { readExecutionInventory, validateExecutionInventory, type ExecutionInventoryContext } from '../server/execution-inventory.ts';
import { boundedCommand, repositoryEnvironment } from '../server/repository-git.ts';
import type { ExecutionInventory, OwnerChain, RepositoryInventory } from '../shared/repository.ts';
import { specification, plan, phase, task, resolveTestToolkitRoot } from './fixtures.ts';

const workspaceId = 'wb-integration';
const repositoryId = 'repo-main';
const planId = 'plan-one', phaseId = 'phase-one', taskId = 'task-one';
const executionId = 'execution-one';
const date = '2026-10-26';
const acceptedAt = '2026-10-26T01:00:00Z';
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const git = (root: string, ...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', env: repositoryEnvironment(), stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// The native reader uses YAML 1.1: quote date/instant strings so they retain the
// same scalar types as JSON Schema and the toolkit's own artifact serializer.
const yamlText = (value: unknown) => stringify(value, { defaultStringType: 'QUOTE_DOUBLE' });
function ajv() {
 const value = new (Ajv2020 as unknown as new (options: unknown) => any)({ strict: false, allErrors: true });
 (addFormats as unknown as (value: any) => void)(value);
 return value;
}

async function fixture() {
 const toolkit = await resolveTestToolkitRoot();
 const root = await realpath(await mkdtemp(join(tmpdir(), 'wb-real-producer-')));
 const workspace = join(root, 'workspace'), source = join(workspace, repositoryId), config = join(root, 'config');
 const runtime = join(config, 'worktrees');
 const checkout = join(runtime, workspaceId, executionId, repositoryId);
 const write = async (path: string, bytes: string) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, bytes); };
 const yaml = (path: string, value: unknown) => write(path, yamlText(value));
 try {
  await mkdir(source, { recursive: true });
  git(source, 'init', '-q', '-b', 'main'); git(source, 'config', 'user.name', 'Synthetic integration'); git(source, 'config', 'user.email', 'synthetic@example.invalid');
  await write(join(source, 'src/current.ts'), 'export const value = 1;\n'); git(source, 'add', '.'); git(source, 'commit', '-qm', 'Synthetic base');
  await mkdir(dirname(checkout), { recursive: true }); git(source, 'worktree', 'add', '-q', '-b', 'work/integration', checkout);
  const head = git(checkout, 'rev-parse', 'HEAD'), common = git(source, 'rev-parse', '--path-format=absolute', '--git-common-dir'), gitDir = git(checkout, 'rev-parse', '--absolute-git-dir');
  await yaml(join(workspace, '.work-bundle/project.yaml'), {
   metadata_version: 4, authority: 'canonical', workspace: { id: workspaceId, slug: 'test', mode: 'multi-repository' },
   control_plane: { schema_version: 1, repository: { remote: '' }, sync_policy: { mode: 'manual' } },
   source_repositories: [{ id: repositoryId, role: 'source', remote: { canonical: 'https://example.invalid/repository.git' }, default_branch: 'main', workspace_binding: { type: 'member', name: repositoryId }, materialization: { required: true }, operation_policy: 'inherit' }],
  });
  await yaml(join(config, 'bootstrap.yaml'), { bootstrap_version: 'v1', authority: 'canonical', work_bundle_root: toolkit, project_registry: join(config, 'registry/projects.yaml'), skill_registry: join(config, 'registry/skills.yaml') });
  await yaml(join(config, 'registry/projects.yaml'), { registry_schema_version: 1, projects: [], device_bindings: { [workspaceId]: { slug: 'test', workspace_root: workspace, repositories: { [repositoryId]: { project_root: source, checkout_kind: 'managed-worktree', git_common_dir: common, observed_at: '2026-10-26T00:00:00Z', observed_branch: 'main', observed_head: head } } } } });

  const loaded = await loadCatalog(toolkit);
  const schemaCache = new Map<string, (value: unknown) => boolean>();
  const artifact = async (familyName: string, data: Record<string, unknown>, body = '') => {
   const family = loaded.catalog.families.find(family => family.name === familyName)!;
   assert.ok(family, 'actual maintained catalog declares ' + familyName);
   const variant =
    familyName === 'specification' && data.schema_version === 1
     ? family.read_variants?.find(v => v.schema.id === 'specification-v2')
     : familyName === 'outline-specification' && (data.schema_version === 1 || data.schema_version === 2)
      ? family.read_variants?.find(v => v.schema.id === 'outline-specification-v2')
      : family;
   assert.ok(variant, 'actual maintained catalog declares representation for ' + familyName);
   const schemaRelPath = dirname(loaded.path) + '/' + variant.schema.path;
   let validate = schemaCache.get(schemaRelPath);
   if (!validate) { validate = await contractValidator(toolkit, schemaRelPath); schemaCache.set(schemaRelPath, validate); }
   assert.ok(validate(data), 'synthetic ' + familyName + ' satisfies the maintained artifact schema');
   const bindings: Record<string, string> = { id: String(data.id), state: 'active', plan: planId, phase: phaseId, task: taskId };
   const path = variant.locator.template.replace(/\{([a-z_]+)\}/g, (_, key: string) => bindings[key]);
   const bytes = variant.representation === 'markdown-front-matter' ? '---\n' + yamlText(data) + '---\n' + body : yamlText(data);
   await write(join(workspace, path), bytes);
   return { path: join(workspace, path), digest: digest(bytes), data };
  };
  await artifact('specification', specification('spec-one'), '# Synthetic integration\n\n- **REQ-001:** Observe exact synthetic records.\n');
  await artifact('root-plan', plan(planId, 'spec-one'));
  await artifact('phase', phase(phaseId, planId, 1, [taskId]));
  const taskData = task(taskId, planId, phaseId, 1, [repositoryId + '/src/current.ts']); taskData.target_files = [repositoryId + '/src/current.ts'];
  await artifact('task', taskData);
  const executor = await artifact('executor-result', {
   artifact_type: 'executor-result', schema_version: 2, id: 'result-one', plan_id: planId, phase_id: phaseId, task_id: taskId,
   result_state: 'implemented', summary: 'Synthetic persisted executor history.', changes: [{ path: 'src/current.ts', summary: 'Synthetic change.' }],
   validation_observations: [{ id: 'VAL-INTEGRATION', result: 'passed', summary: 'Synthetic stored observation.' }], unresolved_product_blockers: [],
   task_fit: { status: 'complete', summary: 'Synthetic bounded task.' }, repository_observations: { repository_id: repositoryId }, codegraph_observations: { status: 'no-index' }, delegation: { agent_id: 'synthetic-worker' }, knowledge_disposition: { action: 'none', reason: 'Synthetic test fixture.' }, date_created: date, last_updated: date,
  });
  const authority = { id: taskId, sha256: 'a'.repeat(64) };
  const accepted = [];
  for (const kind of ['commit', 'worktree'] as const) {
   const product = { kind, sha256: (kind === 'commit' ? 'c' : 'd').repeat(64) };
   const review = await artifact('implementation-review', {
    artifact_type: 'implementation-review', schema_version: 3, id: 'review-' + kind, plan_id: planId, task_id: taskId, scope: 'task', specification_id: 'spec-one', authority_identity: authority,
    target: { ...product, base_commit: head, manifest: [{ path: 'src/current.ts', state: 'present', sha256: 'e'.repeat(64) }] }, target_sha256: product.sha256,
    implementor_agent_id: 'synthetic-worker', reviewer: { agent_id: 'synthetic-reviewer' }, reviewed_obligations: [{ source_id: 'REQ-001', status: 'satisfied', summary: 'Synthetic stored review.' }], focused_observations: [], verdict: 'accept', findings: [], date_created: date, last_updated: date,
   });
   accepted.push(await artifact('accepted-task-result', {
    artifact_type: 'accepted-task-result', schema_version: 3, id: 'accepted-' + kind, plan_id: planId, task_id: taskId, authority_identity: authority,
    product_identity: product, product_sha256: product.sha256, executor_result: { id: 'result-one', sha256: executor.digest }, implementation_review: { id: 'review-' + kind, sha256: review.digest },
    validation_outcomes: [], unresolved_material_defects: [], knowledge_disposition: { action: 'none', reason: 'Synthetic stored history.' }, knowledge_action: 'none', date_created: date, last_updated: date, started_at: null, accepted_at: acceptedAt,
   }));
  }
  const ownership = { binding_id: `binding:${planId}:${taskId}`, target_kind: 'isolated_worktree', state: 'active', original_owner: taskId, current_owner: taskId, reason: 'Synthetic task binding.', repair_owner: null, rereview_owner: null, releasable: false, history: [{ transition_id: 'transition-one', from: 'active', to: 'active', owner: taskId, reason: 'Synthetic task binding.', timestamp: '2026-10-26T00:00:00Z' }] };
  const identity = { source_repository: source, git_common_dir: common, git_dir: gitDir, branch_ref: 'refs/heads/work/integration', head };
  const sidecar = join(runtime, workspaceId, executionId, '.state', repositoryId + '.json');
  const sidecarData = { execution_workspace_state: { id: executionId, repository_id: repositoryId, kind: 'worktree', owner: 'work-bundle', lifecycle_status: 'active', path: checkout }, git_identity: identity };
  await write(sidecar, JSON.stringify(sidecarData));
  await write(join(workspace, '.work-bundle/runtime/execution', planId, taskId, 'execution-binding.json'), JSON.stringify({ workspace_id: workspaceId, repository_id: repositoryId, execution_id: executionId, plan_id: planId, task_id: taskId, control_root: workspace, runtime_root: runtime, state_path: sidecar, execution_path: checkout, git_identity: identity, ownership }));
  await write(join(workspace, '.work-bundle/runtime/completion-provenance/completion-provenance-v1.json'), JSON.stringify({ schema: 'completion-provenance-store-v1', mutation_epoch: 0, identities: { [ownership.binding_id]: 'execution_binding', 'transition-one': 'ownership_transition' }, bindings: { [ownership.binding_id]: ownership }, observations: [], consumptions: {} }));
  const context: ExecutionInventoryContext = { toolkit, workspaceRoot: workspace, configRoot: config, workspaceId, repositoryId, catalog: loaded.catalog };
  const facade = new ObservationFacade({ configRoot: config, allowedWorkspaceIds: [workspaceId] });
  return { root, workspace, source, checkout, config, runtime, context, facade, head, sidecar, sidecarData, executor, accepted, clean: () => rm(root, { recursive: true, force: true }) };
 } catch (error) { await rm(root, { recursive: true, force: true }); throw error; }
}

async function fileSnapshot(roots: string[]) {
 const entries: { path: string; kind: 'directory' | 'file'; bytes: string | null; mtimeNs: string }[] = [];
 const walk = async (path: string) => {
  const info = await stat(path, { bigint: true });
  if (info.isDirectory()) { entries.push({ path, kind: 'directory', bytes: null, mtimeNs: String(info.mtimeNs) }); for (const name of (await readdir(path)).sort()) await walk(join(path, name)); }
  else if (info.isFile()) entries.push({ path, kind: 'file', bytes: digest(await readFile(path)), mtimeNs: String(info.mtimeNs) });
 };
 for (const root of roots) await walk(root);
 return entries;
}
function ownerChain(value: ExecutionInventory): OwnerChain {
 const record = value.records.find(record => record.execution_id === executionId);
 assert.ok(record); assert.equal(record.owner_chains.items.length, 1);
 return record.owner_chains.items[0];
}

test('actual public producer converges with the production adapter on native identity, parent qualifiers, acceptance and degraded coverage', async () => {
 const f = await fixture();
 try {
  const observedRoots = [join(f.workspace, '.work-bundle'), f.runtime, join(f.config, 'bootstrap.yaml'), join(f.config, 'registry/projects.yaml')];
  const before = await fileSnapshot(observedRoots);
  const summary = await readExecutionInventory(f.context, 'summary');
  assert.ok(summary, 'actual public summary must pass the production adapter');
  assert.equal(summary.records.length, 1); assert.equal(summary.records[0].observed_binding_count, 1);
  assert.deepEqual(summary.records[0].record_sources, ['sidecar', 'binding']);
  assert.deepEqual(summary.coverage.owner_chains, { state: 'not-loaded', reason: 'WB_EXECUTION_INVENTORY_NOT_REQUESTED' });
  assert.deepEqual(summary.records[0].owner_chains.items, []);

  // Independently establish that this is a valid real producer response before
  // the adapter's semantic admission, so a malformed test fixture cannot mimic
  // the parent-qualifier regression.
  const bytes = await boundedCommand('uv', ['run', '--python', '3.13', '--script', join(f.context.toolkit, 'scripts/orch.py'), 'execution-inventory', '--workspace-root', f.workspace, '--config-root', f.config, '--repository-id', repositoryId, '--detail', 'owners', ...(summary.schema_version === 2 ? ['--response-version', '2'] : [])], { cwd: f.workspace, env: { ...repositoryEnvironment(), WORK_BUNDLE_INVOCATION_LOG: '0' } });
  const actual = JSON.parse(bytes.toString('utf8')) as ExecutionInventory;
  assert.equal(actual.schema_version, summary.schema_version);
  assert.ok(actual.schema_version === 1 || actual.schema_version === 2);
  const responseSchema = JSON.parse(await readFile(join(f.context.toolkit, `references/execution-inventory-v${actual.schema_version}.schema.json`), 'utf8'));
  const validateResponse = ajv().compile(responseSchema);
  assert.ok(validateResponse(actual), 'actual reader emits its maintained schema: ' + JSON.stringify(validateResponse.errors));
  const rawChain = ownerChain(actual);
  assert.equal(rawChain.executor_results.items.length, 1, 'actual native fixture resolves executor references: ' + JSON.stringify({diagnostics:actual.diagnostics,chain:rawChain}));
  assert.equal(rawChain.executor_results.items[0].phase_id, phaseId);
  assert.ok(!f.context.catalog.families.find(family => family.name === 'executor-result')!.locator.variables.includes('phase'));
  assert.equal(rawChain.accepted_results.items.length, 2);

  const owners = await readExecutionInventory(f.context, 'owners');
  assert.ok(owners, 'valid executor phase parent metadata must survive production adapter admission');
  const chain = ownerChain(owners);
  assert.equal(chain.task.state, 'known'); assert.equal(chain.ownership.state, 'known');
  assert.equal(chain.specification.state, 'known');
  if (chain.specification.state === 'known') assert.ok(chain.specification.value.path.endsWith('.spec.md'), 'legacy .spec.md read_variants owner reference must survive adapter admission');
  if (chain.task.state === 'known') assert.equal(chain.task.value.id, taskId);
  const acceptedCommit = chain.accepted_results.items.find(result => result.reference.id === 'accepted-commit')!;
  const acceptedWorktree = chain.accepted_results.items.find(result => result.reference.id === 'accepted-worktree')!;
  assert.deepEqual(acceptedCommit.accepted_at, { state: 'known', value: acceptedAt });
  assert.equal(acceptedCommit.acceptance_commit.state, 'known');
  if (acceptedCommit.acceptance_commit.state === 'known') { assert.equal(acceptedCommit.acceptance_commit.value.id, f.head); assert.equal(acceptedCommit.acceptance_commit.value.provenance, 'implementation-review-commit'); }
  assert.equal(acceptedWorktree.acceptance_commit.state, 'unknown', 'worktree-mode base_commit never establishes an accepted commit');
  const inventory = await f.facade.getRepository({ operation: 'inventory', workspaceId, repositoryId, detail: 'owners' });
  assert.equal(inventory.state, 'available');
  const data = inventory.data as RepositoryInventory;
  const current = data.items.find(item => item.branch.state === 'known' && item.branch.value === 'refs/heads/work/integration')!;
  assert.equal(current.checkouts.items[0].type.state, 'known');
  assert.equal(current.associations.items[0].relation, 'current-checkout');
  assert.equal(current.associations.items[0].chains.items[0].executor_results.items[0].phase_id, phaseId);
  assert.deepEqual(data.counts.accepted, { state: 'known', value: 1 }, 'accepted inventory rows, not accepted result-reference count');
  assert.deepEqual(data.counts.ownedCheckouts, { state: 'partial', minimum: 1, unknownItems: 1 }, 'only the execution checkout has native owner evidence');
  assert.deepEqual(await fileSnapshot(observedRoots), before, 'reader must not mutate or touch fixture records, canonical documents, registry or runtime files');

  for (const mutate of [
   (value: ExecutionInventory) => { ownerChain(value).executor_results.items[0].phase_id = 'phase-unrelated'; },
   (value: ExecutionInventory) => { ownerChain(value).executor_results.items[0].plan_id = 'plan-unrelated'; },
   (value: ExecutionInventory) => { ownerChain(value).executor_results.items[0].path = ownerChain(value).executor_results.items[0].path.replace('/' + taskId + '/', '/task-unrelated/'); },
   (value: ExecutionInventory) => { const result = ownerChain(value).accepted_results.items[0]; result.reference.phase_id = phaseId; },
  ]) {
   const malformed = structuredClone(actual); mutate(malformed);
   await assert.rejects(() => validateExecutionInventory(malformed, f.context, 'owners'), /ATTRIBUTION_UNAVAILABLE/, 'allowing valid executor parent metadata must not admit unrelated parents or paths');
  }
  const unknownField = structuredClone(actual) as unknown as Record<string, unknown>; unknownField.unrecognized = 'SYNTHETIC_RAW_READER_CANARY';
  await assert.rejects(() => validateExecutionInventory(unknownField, f.context, 'owners'), /ATTRIBUTION_UNAVAILABLE/);

  for (const [outlineId, outlineExt] of [['outline-v3', '.outline.yaml'], ['outline-legacy', '.outline.md']] as const) {
   const withOutline = structuredClone(actual);
   ownerChain(withOutline).outline = {
    state: 'known',
    value: { type: 'outline-specification', id: outlineId, state: 'active', path: `.work-bundle/orchestration/outline/active/${outlineId}${outlineExt}`, plan_id: null, phase_id: null },
   };
   const validated = await validateExecutionInventory(withOutline, f.context, 'owners');
   assert.equal(ownerChain(validated).outline.state, 'known');
  }
  const badOutline = structuredClone(actual);
  ownerChain(badOutline).outline = {
   state: 'known',
   value: { type: 'outline-specification', id: 'outline-bad', state: 'active', path: '.work-bundle/orchestration/outline/active/outline-bad.outline.txt', plan_id: null, phase_id: null },
  };
  await assert.rejects(() => validateExecutionInventory(badOutline, f.context, 'owners'), /ATTRIBUTION_UNAVAILABLE/);

  // Damage only this synthetic selected record. The actual public reader must
  // retain the exact binding/canonical facts and honestly reduce native coverage.
  await writeFile(f.sidecar, JSON.stringify({ ...f.sidecarData, execution_workspace_state: { ...f.sidecarData.execution_workspace_state, owner: 'SYNTHETIC_INVALID_OWNER_CANARY' } }));
  const damagedBefore = await fileSnapshot(observedRoots);
  const damaged = await readExecutionInventory(f.context, 'owners');
  assert.ok(damaged); assert.equal(damaged.coverage.runtime_records.state, 'partial');
  const retained = damaged.records.find(record => record.execution_id === executionId)!;
  assert.deepEqual(retained.record_sources, ['binding']); assert.equal(retained.owner.state, 'unknown');
  assert.equal(ownerChain(damaged).accepted_results.items.length, 2);
  assert.ok(!JSON.stringify(damaged).includes('SYNTHETIC_INVALID_OWNER_CANARY'));
  const degraded = await f.facade.getRepository({ operation: 'inventory', workspaceId, repositoryId, detail: 'owners' });
  assert.equal(degraded.state, 'available'); assert.deepEqual((degraded.data as RepositoryInventory).counts.branches, { state: 'known', value: 2 });
  assert.deepEqual(await fileSnapshot(observedRoots), damagedBefore, 'degraded reads must not repair the damaged synthetic record');

  // Remove only task-owned synthetic runtime material. The exact full-ref
  // association and canonical accepted results must survive as historical facts.
  await rm(f.sidecar); git(f.source, 'worktree', 'remove', '--force', f.checkout);
  const historicalBefore = await fileSnapshot(observedRoots);
  const historical = await readExecutionInventory(f.context, 'owners');
  assert.ok(historical); assert.deepEqual(historical.records[0].record_sources, ['binding']);
  assert.deepEqual(historical.records[0].checkout_presence, { state: 'known', value: 'missing' });
  assert.equal(historical.records[0].owner.state, 'unknown'); assert.equal(ownerChain(historical).accepted_results.items.length, 2);
  const historicalInventory = await f.facade.getRepository({ operation: 'inventory', workspaceId, repositoryId, detail: 'owners' });
  const historicalData = historicalInventory.data as RepositoryInventory;
  const historicalRow = historicalData.items.find(item => item.branch.state === 'known' && item.branch.value === 'refs/heads/work/integration')!;
  assert.equal(historicalRow.rowKind, 'branch-only'); assert.deepEqual(historicalRow.checkouts.items, []);
  assert.equal(historicalRow.associations.items[0].relation, 'historical-branch'); assert.deepEqual(historicalRow.acceptance, { state: 'known', value: true });
  assert.deepEqual(historicalData.counts.accepted, { state: 'known', value: 1 });
  assert.deepEqual(await fileSnapshot(observedRoots), historicalBefore, 'absent runtime material must remain absent without reader-created directories, records or locks');
 } finally { await f.clean(); }
});

test('Windows reader environment admits native tool paths and excludes credential-bearing parent values',()=>{
 const descriptor=Object.getOwnPropertyDescriptor(process,'platform')!;
 const before={Path:process.env.Path,PATH:process.env.PATH,token:process.env.WB_GUI_SYNTHETIC_SECRET};
 try{
  Object.defineProperty(process,'platform',{value:'win32'});
  process.env.Path='C:\\Program Files\\Git\\cmd;relative;D:\\Tools\\uv;;';process.env.WB_GUI_SYNTHETIC_SECRET='synthetic-never-forward';
  const env=repositoryEnvironment();
  assert.equal(env.PATH,'C:\\Program Files\\Git\\cmd;D:\\Tools\\uv');
  assert.equal(env.GIT_CONFIG_GLOBAL,'NUL');assert.equal(env.GIT_GRAFT_FILE,'NUL');
  assert.equal(env.WB_GUI_SYNTHETIC_SECRET,undefined);assert.equal(env.GIT_TERMINAL_PROMPT,'0');
 }finally{Object.defineProperty(process,'platform',descriptor);for(const [key,value] of Object.entries({Path:before.Path,PATH:before.PATH,WB_GUI_SYNTHETIC_SECRET:before.token})){if(value===undefined)delete process.env[key];else process.env[key]=value}}
});
