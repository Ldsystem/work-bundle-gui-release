import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { parse, stringify } from 'yaml';
import type { Artifact } from '../shared/contracts.ts';
import { loadCatalog, type Catalog } from '../server/orchestration.ts';
import { boundedCommand, repositoryEnvironment } from '../server/repository-git.ts';

export async function resolveTestToolkitRoot():Promise<string> {
 const override = process.env.WB_GUI_TEST_TOOLKIT_ROOT;
 const selection = override === undefined ? 'bootstrap.work_bundle_root' : 'WB_GUI_TEST_TOOLKIT_ROOT';
 let selectedToolkit: unknown = override;
 if (override === undefined) {
  const configRoot = process.env.WB_GUI_CONFIG_ROOT ?? join(homedir(), '.work-bundle');
  try { selectedToolkit = parse(await readFile(join(configRoot, 'bootstrap.yaml'), 'utf8'))?.work_bundle_root; }
  catch (error) { throw new Error('Real toolkit prerequisite: configure WB_GUI_CONFIG_ROOT with a readable bootstrap.yaml or set WB_GUI_TEST_TOOLKIT_ROOT to an absolute compatible toolkit root', { cause: error }); }
 }
 assert.ok(typeof selectedToolkit === 'string' && isAbsolute(selectedToolkit), selection + ' must select an absolute actual toolkit root');
 try {
  const toolkit = await realpath(selectedToolkit);
  assert.ok((await stat(toolkit)).isDirectory());
  return toolkit;
 } catch (error) { throw new Error(selection + ' must select an existing actual toolkit directory', { cause: error }); }
}

export interface NativeTaskPlanRecord {
 family: string; identity: string; path: string; state: string; body: string;
 data: Record<string, unknown>;
 validated_bindings: Record<string, string>;
}
export interface TaskPlanOutcome {
 summary: string; validation_outcomes: string[]; controller_assessment: string;
 knowledge_disposition: string; advice?: string[];
}
export type TaskPlanStatus = 'draft' | 'active' | 'completed' | 'stopped' | 'superseded';
export const taskPlanSemantic = {
 goal: 'Retain the exact requested work and its material limitations.',
 truth_basis: {
  purpose: 'Read retained plans.',
  as_is_evidence: ['Synthetic temporary workspace.'],
  decision_authority: ["This test's explicit input."],
  expected_delta: ['One compact record.'],
  conflict_status: 'clear',
 },
 methodology: { method: 'direct', capabilities: ['source-reading'] },
 scope: { read: ['member/source.ts'], write: ['member/source.ts'], effects: ['Local temporary workspace only.'] },
 steps: [
  { id: 'step-observe', summary: 'Observe the source.' },
  { id: 'step-record', summary: 'Make the bounded change and record the actual result.' },
 ],
 essential_checks: ['Read the canonical record.'],
 stopping_conditions: ['Stop after the scoped observation.'],
 knowledge_disposition: { disposition: 'not-needed', rationale: 'This fixture supplies no reusable product conclusion.' },
} as const;
export const taskPlanBody = `# Bounded native integration

## Goal
Retain the exact requested work and its material limitations.

## Truth Basis
Purpose: read retained plans. As-is: a synthetic temporary workspace.
Decision authority: this test's explicit input. Expected delta: one compact record.
Conflict status: clear.

## Method and scope
Use the existing reader. Read and write only this temporary workspace.
Forbidden: installed configuration, real accounts, release or deployment effects.

## Files
Read: member/source.ts
Modify: member/source.ts

## Steps
1. Observe the source.
2. Make the bounded change and record the actual result.

## Essential checks and stopping conditions
Read the canonical record; stop after the scoped observation.

## Knowledge disposition
none: this fixture supplies no reusable product conclusion.
`;

/** Real public producer in an isolated registered workspace. No live registry,
 * installed toolkit writes, daemon, migration implementation or account is used.
 * The same native/read entry points can consume controller-created migrated input. */
export async function createTaskPlanIntegrationFixture() {
 const toolkit = await resolveTestToolkitRoot();
 const root = await realpath(await mkdtemp(join(tmpdir(), 'wb-task-plan-integration-')));
 const workspaceId = 'wb-task-plan-integration', repositoryId = 'member';
 const workspace = join(root, 'workspace'), source = join(workspace, repositoryId), config = join(root, 'config');
 const yamlText = (value: unknown) => stringify(value, { defaultStringType: 'QUOTE_DOUBLE' });
 const write = async (path: string, bytes: string) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, bytes); };
 const yaml = (path: string, value: unknown) => write(path, yamlText(value));
 const git = async (...args: string[]) => (await boundedCommand('git', ['-C', source, ...args], { cwd: root, env: repositoryEnvironment() })).toString('utf8').trim();
 const nativeOutput = async (...args: string[]) => {
  try { return (await promisify(execFile)('uv', ['run', '--python', '3.13', '--script', join(toolkit, 'scripts/orch.py'), '--workspace-root', workspace, '--config-root', config, ...args], { cwd: workspace, env: { ...repositoryEnvironment(), WORK_BUNDLE_INVOCATION_LOG: '0' }, timeout: 30000, maxBuffer: 8 * 1024 * 1024 })).stdout; }
  catch (error) { throw new Error('Actual native ' + args[0] + ' failed: ' + String((error as {stderr?: string}).stderr ?? error), {cause: error}); }
 };
 const native = async <T = NativeTaskPlanRecord>(...args: string[]): Promise<T> => JSON.parse(await nativeOutput(...args)) as T;
 const nativeRows = async <T = Record<string, unknown>>(...args: string[]): Promise<T[]> => (await nativeOutput(...args)).split('\n').filter(Boolean).map(line => JSON.parse(line) as T);
 try {
  await mkdir(source, { recursive: true });
  await git('init', '-q', '-b', 'main');
  await git('config', 'user.name', 'Synthetic native integration');
  await git('config', 'user.email', 'synthetic@example.invalid');
  await write(join(source, 'source.ts'), 'export const value = 1;\n');
  await git('add', 'source.ts'); await git('commit', '-qm', 'Synthetic base');
  const common = await git('rev-parse', '--path-format=absolute', '--git-common-dir');
  const head = await git('rev-parse', 'HEAD');
  const metadata = {
   metadata_version: 4, authority: 'canonical', workspace: { id: workspaceId, slug: 'test', mode: 'multi-repository' },
   control_plane: { schema_version: 1, repository: { remote: '' }, sync_policy: { mode: 'manual' } },
   source_repositories: [{ id: repositoryId, role: 'source', remote: { canonical: 'https://example.invalid/repository.git' }, default_branch: 'main', workspace_binding: { type: 'member', name: repositoryId }, materialization: { required: true }, operation_policy: 'inherit' }],
  };
  const registry = { registry_schema_version: 1, projects: [], device_bindings: { [workspaceId]: { slug: 'test', workspace_root: workspace, repositories: { [repositoryId]: { project_root: source, checkout_kind: 'managed-worktree', observed_branch: 'main', observed_head: head, observed_at: '2026-10-27T00:00:00Z', git_common_dir: common } } } } };
  await yaml(join(workspace, '.work-bundle/project.yaml'), metadata);
  await yaml(join(config, 'bootstrap.yaml'), { bootstrap_version: 'v1', authority: 'canonical', work_bundle_root: toolkit, project_registry: join(config, 'registry/projects.yaml'), skill_registry: join(config, 'registry/skills.yaml') });
  await yaml(join(config, 'registry/projects.yaml'), registry);
  const loaded = await loadCatalog(toolkit);
  assert.ok(loaded.catalog.families.some(family => family.name === 'task-plan'), 'actual toolkit prerequisite includes the maintained task-plan family');
  const writeArtifact = async (familyName: string, data: Record<string, unknown>, body = '', state = 'active') => {
   const family = loaded.catalog.families.find(family => family.name === familyName);
   assert.ok(family, 'maintained catalog declares ' + familyName);
   const variant =
    familyName === 'specification' && data.schema_version === 1
     ? family.read_variants?.find(v => v.schema.id === 'specification-v2')
     : familyName === 'outline-specification' && (data.schema_version === 1 || data.schema_version === 2)
      ? family.read_variants?.find(v => v.schema.id === 'outline-specification-v2')
      : familyName === 'task-plan' && data.schema_version === 1
       ? family.read_variants?.find(v => v.schema.id === 'task-plan-v2')
       : family;
   assert.ok(variant,'maintained catalog declares the fixture representation');
   const bindings: Record<string, unknown> = { id: data.id, state };
   for (const binding of family.relationships.bindings) bindings[binding.name] = data[binding.field];
   const path = variant.locator.template.replace(/\{([a-z_]+)\}/g, (_, name: string) => { assert.equal(typeof bindings[name], 'string', 'explicit canonical locator binding ' + name); return bindings[name] as string; });
   const bytes = variant.representation === 'markdown-front-matter' ? '---\n' + yamlText(data) + '---\n' + body : yamlText(data);
   await write(join(workspace, path), bytes);
   return { path, absolutePath: join(workspace, path), bytes };
  };
  const writeTaskPlan = async (id: string, options: { sourceSpecId?: string; status?: TaskPlanStatus; outcome?: TaskPlanOutcome | null; presentation?:Record<string,unknown>; semantic?: Record<string, unknown> } = {}) => {
   const input = join(root, 'inputs', id + '.yaml');
   await yaml(input, { ...taskPlanSemantic, outcome: options.outcome ?? null, ...options.presentation, ...options.semantic });
   await native('write-task-plan', '--id', id, '--title', 'Native ' + id, '--status', options.status ?? 'draft', '--content-file', input, ...(options.sourceSpecId ? ['--source-spec-id', options.sourceSpecId] : []));
   return native('read-task-plan', '--id', id);
  };
  return { root, toolkit, workspaceId, repositoryId, workspace, source, head, config, metadata, registry, loaded, write, yaml, native, nativeRows, writeArtifact, writeTaskPlan, clean: () => rm(root, { recursive: true, force: true }) } as const;
 } catch (error) { await rm(root, { recursive: true, force: true }); throw error; }
}

export const familyCatalog:Catalog={catalog_id:'test-current',families:[{name:'specification',schema:{id:'specification-v1',path:''},representation:'markdown-front-matter',anchor:'workspace_root',locator:{template:'',variables:[]},identity:{field:'id',pattern:''},lifecycle:{states:['active','archived']},relationships:{bindings:[]}},{name:'root-plan',schema:{id:'plan-v1',path:''},representation:'yaml',anchor:'workspace_root',locator:{template:'',variables:[]},identity:{field:'id',pattern:''},lifecycle:{states:['active']},relationships:{bindings:[{name:'source_spec',field:'source_spec_id',required:true}]}},{name:'task',schema:{id:'task-v3',path:''},representation:'yaml',anchor:'workspace_root',locator:{template:'',variables:[]},identity:{field:'id',pattern:''},lifecycle:{states:['active']},relationships:{bindings:[{name:'plan',field:'plan_id',required:true},{name:'phase',field:'phase_id',required:true}]}},{name:'phase',schema:{id:'phase-v2',path:''},representation:'yaml',anchor:'workspace_root',locator:{template:'',variables:[]},identity:{field:'id',pattern:''},lifecycle:{states:['active']},relationships:{bindings:[{name:'plan',field:'plan_id',required:true}]}}]};
export function artifact(family:string,id:string,data:Record<string,unknown>={}):Artifact{return {family,id,artifactType:family,title:id,path:family+'/'+id,schemaVersion:1,status:null,lifecycle:'active',data,references:[]}}
export function specification(id:string){return {artifact_type:'specification',schema_version:1,id,title:id,project:'test',status:'verified',date_created:'2026-10-01',last_updated:'2026-10-02',purpose:'Fixture purpose',component:'test',version:'1',source_knowledge:[],related_handoffs:[],tags:[],execution_workspace:{isolation:'existing',profile:'default',cleanup:'manual'}}}
export function outline(id:string,version:1|2|3|4,stages:Record<string,unknown>[],extra:Record<string,unknown>={}){return {artifact_type:'outline-specification',schema_version:version,id,project:'test',title:id,purpose:'Fixture outline',status:'verified',date_created:'2026-10-01',last_updated:'2026-10-02',source_knowledge:[],outcomes:[{id:'OUT-001',statement:'Example'}],boundaries:[],stages,completion:{state:'open',summary:null},...extra}}
export function outlineStage(id:string,specification_id:string|null,extra:Record<string,unknown>={}){return {id,title:id,intended_outcome:'Example',source_ids:['OUT-001'],disposition:'selected',specification_id,closure:null,reason:null,...extra}}
export function plan(id:string,spec:string){return {artifact_type:'root-plan',schema_version:1,id,goal:'Example goal',purpose:'Example purpose',component:'example',version:'1',source_spec_id:spec,status:'verified',date_created:'2026-10-01',last_updated:'2026-10-02',source_coverage:[{source_id:'REQ-001',obligation_kind:'behavior',phase_ids:['phase-one']}],authority:{owner:'fixture'},strategy:{approach:'fixture'},phase_index:[{id:'phase-one',order:1}],dependency_graph:{},risks:[],validation_strategy:[{id:'VAL-ONE',kind:'inspection'}],completion_criteria:['Fixture done'],knowledge_base_update:{action:'none'},semantic_loop:{result:'converged'},execution_workspace:{isolation:'existing',profile:'default',cleanup:'manual'}}}
export function phase(id:string,plan_id:string,order:number,tasks:string[]){return {artifact_type:'phase',schema_version:2,id,plan_id,name:id,status:'planned',order,date_created:'2026-10-01',last_updated:'2026-10-02',source_ids:['REQ-001'],depends_on:[],task_index:tasks.map((id,i)=>({id,order:i+1})),barriers:[],validation:[{kind:'inspection'}],completion_criteria:['Fixture done'],allocated_rules:[],allocated_skills:[],delivery:{mode:'final',task_id:null,snapshot:null,bridges:{},test_catalog:[]}}}
export function task(id:string,plan_id:string,phase_id:string,order:number,source_files:string[]=[]){return {artifact_type:'task',schema_version:3,id,plan_id,phase_id,name:id,status:'planned',order,task_type:'implementation',date_created:'2026-10-01',last_updated:'2026-10-02',source_ids:['REQ-001'],source_obligations:[{source_id:'REQ-001',semantic:'Fixture obligation'}],truth_basis:{purpose:'Fixture purpose',as_is_evidence:['Fixture'],decision_authority:['none-relevant'],expected_delta:['Example'],conflict_status:'clear'},depends_on:[],source_files,target_files:['member/source.ts'],target_symbols:['Example'],interfaces:{external_targets:[]},steps:['Example'],validation:[{id:'VAL-ONE',kind:'inspection',mechanism:'Example'}],evidence_capability:{result:'mapped',reason:'Example',invariants:[]},completion_criteria:['Example'],methodology:{primary:'tdd'},executor_profile:{capability:'judgment',context_mode:'compiled-brief',review_capability:'judgment'},acceptance_review:{required:false},allocated_rules:[],allocated_skills:[],handoff_contract:'executor-result-v2'}}
