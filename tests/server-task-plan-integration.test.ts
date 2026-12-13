import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { parse, stringify } from 'yaml';
import { ObservationFacade, type RecordSummary } from '../server/facade.ts';
import { registerMcpTools, type RuntimeToolClient } from '../server/mcp-tools.ts';
import { frontmatter } from '../server/safe-read.ts';
import { resolvePresentation } from '../src/presentation.ts';
import type { Artifact, Observation } from '../shared/contracts.ts';
import type { PresentationData } from '../shared/presentation.ts';
import {
 createTaskPlanIntegrationFixture, outline, outlineStage, phase, plan, specification, task,
 taskPlanBody, taskPlanSemantic, type NativeTaskPlanRecord, type TaskPlanOutcome, type TaskPlanStatus,
} from './fixtures.ts';

const outcome: TaskPlanOutcome = {
 summary: 'The bounded synthetic change is retained; deployment was outside scope.',
 validation_outcomes: ['Passed: the declared local observation.', 'Not run: deployment was outside scope.'],
 controller_assessment: 'The supplied bounded scope is complete with the stated limitation.',
 knowledge_disposition: 'none: synthetic fixture only.',
 advice: ['Actual supplied fixture advice: retain the deployment limitation.'],
};
const runtime: RuntimeToolClient = {
 discover: async () => ({ok: true, handle: {schema_version: 1, pid: 1, instance_id: 'synthetic-native-integration', origin: 'http://127.0.0.1:4311', installation_root: '/synthetic', config_root: '/synthetic-config'}}),
 ensure: async () => ({ok: false, reason: 'RUNTIME_UNAVAILABLE'}),
};
async function connect(facade: ObservationFacade) {
 const server = new McpServer({name: 'task-plan-integration', version: '1'}, {capabilities: {tools: {}}});
 // Exercise destination admission through the real SDK. No page publisher or
 // actual runtime start exists in this fixture, so delivery stays not_delivered.
 registerMcpTools(server, facade, runtime, {granted: true});
 const client = new Client({name: 'task-plan-integration-client', version: '1'});
 const [a, b] = InMemoryTransport.createLinkedPair();
 await server.connect(b); await client.connect(a);
 const call = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
  const result = await client.callTool({name, arguments: args});
  assert.ok(!result.isError, JSON.stringify(result));
  return result.structuredContent as T;
 };
 return {client, call, close: async () => { await client.close(); await server.close(); }};
}
type RecordResult = Awaited<ReturnType<ObservationFacade['getRecord']>>;
type ListResult = Awaited<ReturnType<ObservationFacade['listRecords']>>;
type ContentResult = Awaited<ReturnType<ObservationFacade['getContent']>>;
type NativeGraph = {artifacts: {family: string; id: string}[]; relationships: {source: string; target: string; field: string}[]; unresolved: unknown[]};

test('native linked/unbound draft, active and terminal plans traverse facade and SDK before and after native archive', async () => {
 const f = await createTaskPlanIntegrationFixture();
 const facade = new ObservationFacade({configRoot: f.config, allowedWorkspaceIds: [f.workspaceId], deviceBoundOnly: true, ttlMs: 0});
 const sdk = await connect(facade);
 try {
  const spec = await f.writeArtifact('specification', specification('spec-one'), '# Exact linked scope\n');
  const cases: {id: string; linked: boolean; status: TaskPlanStatus}[] = [
   {id: 'task-plan-linked-draft', linked: true, status: 'draft'},
   {id: 'task-plan-unbound-active', linked: false, status: 'active'},
   {id: 'task-plan-linked-stopped', linked: true, status: 'stopped'},
   {id: 'task-plan-unbound-completed', linked: false, status: 'completed'},
  ];
  const native = new Map<string, NativeTaskPlanRecord>();
  for (const row of cases) {
   const terminal = ['stopped', 'completed'].includes(row.status);
   const record = await f.writeTaskPlan(row.id, {sourceSpecId: row.linked ? 'spec-one' : undefined, status: row.status, outcome: terminal ? outcome : null});
   assert.equal(record.family, 'task-plan'); assert.equal(record.identity, row.id);
   assert.equal(record.data.schema_version, 3); assert.equal(record.data.goal, taskPlanSemantic.goal); assert.equal(record.state, 'active');
   assert.equal(record.data.source_spec_id, row.linked ? 'spec-one' : null);
   assert.deepEqual(record.validated_bindings, row.linked ? {source_spec: 'spec-one'} : {});
   assert.deepEqual(record.data.outcome, terminal ? outcome : null);
   native.set(row.id, record);
   const graph = await f.native<NativeGraph>('related', '--family', 'task-plan', '--id', row.id);
   assert.ok(graph.artifacts.some(artifact => artifact.family === 'task-plan' && artifact.id === row.id));
   // related returns the connected component, including other real plans on
   // this exact spec. It must never synthesize full-plan phases/tasks.
   assert.deepEqual([...new Set(graph.artifacts.map(artifact => artifact.family))].sort(), row.linked ? ['specification', 'task-plan'] : ['task-plan']);
   assert.deepEqual(graph.relationships.filter(relation => relation.source === record.path), row.linked ? [{source: record.path, target: spec.absolutePath, field: 'source_spec_id'}] : []);
  }
  const rows = await f.nativeRows('list-task-plans');
  assert.deepEqual(rows.map(row => row.id).sort(), cases.map(row => row.id).sort());
  assert.ok(rows.every(row => row.family === 'task-plan' && row.state === 'active'));
  const tools=(await sdk.client.listTools()).tools.map(tool=>tool.name);
  for(const name of ['wb_gui_list_records','wb_gui_get_record','wb_gui_get_content','wb_gui_present'])assert.ok(tools.includes(name));
  const listed = await sdk.call<ListResult>('wb_gui_list_records', {workspaceId: f.workspaceId, collection: 'artifacts', family: 'task-plan'});
  assert.equal(listed.data.items.length, cases.length);
  const initial = new Map<string, RecordSummary>(listed.data.items.map(row => [row.id, row]));
  for (const item of cases) {
   const row = initial.get(item.id)!; assert.ok(row);
   const detail = await sdk.call<RecordResult>('wb_gui_get_record', {workspaceId: f.workspaceId, recordKey: row.recordKey});
   const artifact = detail.data.detail as Artifact, produced = native.get(item.id)!;
   assert.equal(artifact.family, 'task-plan'); assert.equal(artifact.status, item.status);
   assert.deepEqual(artifact.data.outcome, produced.data.outcome);
   assert.equal(artifact.path, relative(f.workspace, produced.path));
   assert.equal('categories' in detail.data, false, 'a compact plan does not manufacture full task categories');
   assert.equal(detail.data.relationships.items.length, item.linked ? 1 : 0);
   const content = await sdk.call<ContentResult>('wb_gui_get_content', {workspaceId: f.workspaceId, contentRef: row.contentRef});
   const parsedContent = parse(content.data.text) as Record<string, unknown>;
   assert.equal(parsedContent.goal, taskPlanSemantic.goal);
   assert.deepEqual(parsedContent.outcome, produced.data.outcome);
   const destination = await sdk.call<Observation<PresentationData>>('wb_gui_present', {workspaceId: f.workspaceId, view: 'specifications', recordKey: row.recordKey, pageHandle:'a'.repeat(32)});
   assert.deepEqual(destination.data.delivery, {status: 'not_delivered', reason: 'PUBLISHER_UNAVAILABLE'});
   const resolved = await resolvePresentation(destination.data.selection, await facade.snapshot(f.workspaceId), {
    record: (workspaceId, key) => facade.getRecord(workspaceId, key),
    content: (ref, _signal, workspaceId) => facade.browserContent(ref, workspaceId),
   }, new AbortController().signal);
   assert.equal(resolved.selection.operation, 'specifications');
   assert.equal(resolved.selection.specificationId, item.linked ? 'spec-one' : '');
   assert.equal(resolved.selection.artifactPath, artifact.path);
   assert.equal(resolved.selection.artifactFamily, 'task-plan');
   assert.equal(resolved.selection.taskId, '', 'no fake full task selection');
  }
  assert.deepEqual((await facade.snapshot(f.workspaceId)).workspaces[0].timelines, []);
  const catalog = (await facade.observe({view:'workspace',workspaceId:f.workspaceId,operation:'specifications'})).workspaces[0];
  assert.deepEqual(catalog.artifacts.filter(row=>row.family==='task-plan').map(row=>row.id).sort(),cases.map(row=>row.id).sort());
  assert.equal(catalog.counts.specifications,1,'lightweight roots do not change specification counts');
  assert.deepEqual(catalog.relationships,[],'root catalog does not load the orchestration graph');
  assert.ok(catalog.artifacts.every(row=>!row.contentRef),'root catalog does not admit detail content');
  const dashboard = await facade.observe({view: 'dashboard'});
  assert.deepEqual(dashboard.workspaces[0].specifications.map(record => record.family), ['specification']);
  assert.equal(dashboard.workspaces[0].counts.specifications, 1);
  assert.deepEqual(dashboard.workspaces[0].artifacts, [], 'dashboard detail remains lazy');

  for (const item of cases.filter(row => ['stopped', 'completed'].includes(row.status))) {
   const old = initial.get(item.id)!, original = await readFile(native.get(item.id)!.path, 'utf8');
   await f.native('archive-task-plan', '--id', item.id);
   const retained = await f.native('read-task-plan', '--id', item.id);
   assert.equal(retained.state, 'archived'); assert.equal(retained.data.goal, taskPlanSemantic.goal);
   assert.deepEqual(retained.data.outcome, outcome); assert.equal(await readFile(retained.path, 'utf8'), original);
   const detail = await sdk.call<RecordResult>('wb_gui_get_record', {workspaceId: f.workspaceId, recordKey: old.recordKey});
   const moved = detail.data.record;
   assert.equal(moved.recordKey, old.recordKey, 'opaque task-plan identity survives native archive');
   assert.equal((detail.data.detail as Artifact).lifecycle, 'archived');
   assert.notEqual(moved.contentRef, old.contentRef, 'content references retain their existing exact-path behavior');
   const oldContent = await sdk.client.callTool({name: 'wb_gui_get_content', arguments: {workspaceId: f.workspaceId, contentRef: old.contentRef}});
   assert.equal(oldContent.isError, true); assert.equal((oldContent.content[0] as {text: string}).text, 'CONTENT_UNAVAILABLE');
   const content = await sdk.call<ContentResult>('wb_gui_get_content', {workspaceId: f.workspaceId, contentRef: moved.contentRef});
   assert.equal((parse(content.data.text) as Record<string, unknown>).goal, taskPlanSemantic.goal);
   const linked = await sdk.call<Awaited<ReturnType<ObservationFacade['deepLink']>>>('wb_gui_deep_link', {workspaceId: f.workspaceId, recordKey: old.recordKey});
   assert.equal(linked.data.selection.recordKey, old.recordKey);
   const resolved = await resolvePresentation(linked.data.selection, await facade.snapshot(f.workspaceId), {
    record: (workspaceId, key) => facade.getRecord(workspaceId, key),
    content: (ref, _signal, workspaceId) => facade.browserContent(ref, workspaceId),
   }, new AbortController().signal);
   assert.equal(resolved.selection.artifactPath, relative(f.workspace, retained.path));
  }
  await rm(join(f.workspace, '.work-bundle/orchestration/plan/task-plan-index.jsonl'));
  assert.equal((await f.nativeRows('list-task-plans', '--state', 'archived')).length, 2, 'native index rebuild retains archived canonical identities');
  const final = await facade.listRecords(f.workspaceId, 'artifacts', {family: 'task-plan'});
  for (const row of final.data.items) assert.equal(row.recordKey, initial.get(row.id)!.recordKey);
 } finally { await sdk.close(); await f.clean(); }
});

test('fresh task-plan resolution rejects absent, duplicate, changed and rebound canonical identities', async () => {
 const f = await createTaskPlanIntegrationFixture();
 const facade = new ObservationFacade({configRoot: f.config, allowedWorkspaceIds: [f.workspaceId], deviceBoundOnly: true, ttlMs: 0});
 try {
  const record = await f.writeTaskPlan('task-plan-identity', {status: 'completed', outcome});
  const original = await readFile(record.path, 'utf8');
  const row = (await facade.listRecords(f.workspaceId, 'artifacts', {family: 'task-plan'})).data.items[0]; assert.ok(row);
  const duplicate = join(f.workspace, '.work-bundle/orchestration/plan/archived/task-plan-identity.task-plan.yaml');
  await f.write(duplicate, original);
  assert.equal((await facade.listRecords(f.workspaceId, 'artifacts', {family: 'task-plan'})).data.items.length, 0);
  await assert.rejects(() => facade.getRecord(f.workspaceId, row.recordKey), /RECORD_UNAVAILABLE/);
  await assert.rejects(() => facade.deepLink(f.workspaceId, {recordKey: row.recordKey}), /RECORD_UNAVAILABLE/);
  await rm(duplicate);
  assert.equal((await facade.getRecord(f.workspaceId, row.recordKey)).data.record.id, record.identity);
  const metadata = parse(original) as Record<string, unknown>;
  await f.write(record.path, stringify({...metadata, id: 'task-plan-rebound'}));
  await assert.rejects(() => facade.getRecord(f.workspaceId, row.recordKey), /RECORD_UNAVAILABLE/);
  await f.write(record.path, original);
  await rm(record.path);
  await assert.rejects(() => facade.getRecord(f.workspaceId, row.recordKey), /RECORD_UNAVAILABLE/);
  await f.write(record.path, original);

  await f.yaml(join(f.workspace, '.work-bundle/project.yaml'), {...f.metadata, workspace: {...f.metadata.workspace, id: 'wb-rebound'}});
  await assert.rejects(() => facade.getRecord(f.workspaceId, row.recordKey), /WORKSPACE_UNAVAILABLE/);
  await f.yaml(join(f.workspace, '.work-bundle/project.yaml'), f.metadata);
  const rebound = join(f.root, 'other-workspace');
  await f.yaml(join(rebound, '.work-bundle/project.yaml'), f.metadata);
  await f.write(join(rebound, relative(f.workspace, record.path)), original);
  const changedRegistry = structuredClone(f.registry);
  changedRegistry.device_bindings[f.workspaceId].workspace_root = rebound;
  await f.yaml(join(f.config, 'registry/projects.yaml'), changedRegistry);
  await assert.rejects(() => facade.getRecord(f.workspaceId, row.recordKey), /RECORD_UNAVAILABLE/);
  const replacement = (await facade.listRecords(f.workspaceId, 'artifacts', {family: 'task-plan'})).data.items[0];
  assert.ok(replacement); assert.notEqual(replacement.recordKey, row.recordKey, 'same ID at a new root cannot reuse the old handle');
  assert.equal((await facade.getRecord(f.workspaceId, replacement.recordKey)).data.record.id, record.identity);
 } finally { await f.clean(); }
});

test('native light records coexist with the unchanged full timeline, path-bound old families and historical inline settlement', async () => {
 const f = await createTaskPlanIntegrationFixture();
 const facade = new ObservationFacade({configRoot: f.config, allowedWorkspaceIds: [f.workspaceId], deviceBoundOnly: true, ttlMs: 0});
 try {
  const fullSpec = await f.writeArtifact('specification', specification('spec-full'), '# Full scope\n');
  await f.writeArtifact('root-plan', plan('plan-one', 'spec-full'));
  await f.writeArtifact('phase', phase('phase-one', 'plan-one', 1, ['task-one']));
  await f.writeArtifact('task', task('task-one', 'plan-one', 'phase-one', 1, ['member/source.ts']));
  await f.writeArtifact('specification', specification('spec-inline'), '# Historical scope\n', 'archived');
  const closure = {summary: 'Historical lightweight stage complete.', delivery: {reference: 'member/source.ts', instructions: 'Read the declared local file.', observable_result: 'The bounded source change is retained.', limitations: []}, validation_outcomes: [{id: 'VAL-HISTORY', result: 'passed', summary: 'Actual supplied historical fixture observation.'}], knowledge_disposition: {action: 'none', reason: 'Synthetic historical fixture.'}};
  const historical = await f.writeArtifact('outline-specification', {...outline('outline-history', 2, [outlineStage('stage-inline', 'spec-inline', {execution_path: 'lightweight', disposition: 'accepted', closure})]), completion: {state: 'completed', summary: 'Controller-supplied historical completion.'}}, '# Retained inline settlement\n', 'archived');
  await f.writeTaskPlan('task-plan-alongside-full', {sourceSpecId: 'spec-full', status: 'active'});
  const current = (await facade.snapshot(f.workspaceId)).workspaces[0];
  assert.deepEqual(current.timelines.map(row => row.id), ['plan-one']);
  assert.deepEqual(current.timelines[0].phases[0].tasks.map(row => row.id), ['task-one']);
  const inline = current.artifacts.find(row => row.id === 'outline-history'); assert.ok(inline);
  assert.equal(inline.lifecycle, 'archived'); assert.deepEqual((inline.data.stages as {closure: unknown}[])[0].closure, closure);
  assert.ok(current.relationships.some(row => row.source === historical.path && row.field === 'stages.specification_id'));
  assert.deepEqual(current.timelines.flatMap(row => row.phases.flatMap(phase => phase.tasks.map(task => task.id))), ['task-one']);
  const old = (await facade.listRecords(f.workspaceId, 'artifacts', {family: 'specification'})).data.items.find(row => row.id === 'spec-full')!;
  const target = join(f.workspace, fullSpec.path.replace('/active/', '/archived/'));
  await f.write(target, fullSpec.bytes); await rm(fullSpec.absolutePath);
  await assert.rejects(() => facade.getRecord(f.workspaceId, old.recordKey), /RECORD_UNAVAILABLE/, 'old-family keys remain path-bound');
  const moved = (await facade.listRecords(f.workspaceId, 'artifacts', {family: 'specification'})).data.items.find(row => row.id === 'spec-full')!;
  assert.notEqual(moved.recordKey, old.recordKey); assert.notEqual(moved.contentRef, old.contentRef);
  assert.equal(await readFile(historical.absolutePath, 'utf8'), historical.bytes, 'new reader preserves historical inline bytes');
  assert.equal((await facade.snapshot(f.workspaceId)).workspaces[0].timelines[0].phases[0].tasks[0].id, 'task-one');
 } finally { await f.clean(); }
});

test('native presentation metadata traverses root catalog and exact declared product readers',async()=>{
 const f=await createTaskPlanIntegrationFixture();try{
  const facade=new ObservationFacade({configRoot:f.config,allowedWorkspaceIds:[f.workspaceId]});
  await f.writeArtifact('specification',specification('spec-products'),'# Product scope');
  const record=await f.writeTaskPlan('task-plan-products',{sourceSpecId:'spec-products',presentation:{repository_ids:[f.repositoryId],related_artifacts:[{type:'specification',id:'spec-products'},{type:'task',id:'task-absent',bindings:{plan:'plan-absent',phase:'phase-absent'}}],products:[{repository_id:f.repositoryId,path:'source.ts'},{repository_id:f.repositoryId,path:'source.ts',commit:f.head},{repository_id:f.repositoryId,path:'missing.ts'}]}});
  await f.write(join(f.source,'source.ts'),'changed working content');
  const w=(await facade.snapshot(f.workspaceId)).workspaces[0],plan=w.artifacts.find(a=>a.id===record.identity)!;
  assert.deepEqual(plan.data.repository_ids,[f.repositoryId]);assert.ok(w.relationships.some(r=>r.source===plan.path&&r.field==='related_artifacts'));
  assert.ok(w.unresolved.some(r=>r.source===plan.path&&r.field==='related_artifacts'));
  const current=plan.references.find(r=>r.kind==='project-file'&&r.label===f.repositoryId+'/source.ts')!;
  assert.equal((await facade.browserContent(current.contentRef!,f.workspaceId)).text,'changed working content');
  const historical=plan.references.find(r=>r.repositoryTarget)!;assert.equal(historical.contentRef,undefined);assert.equal(historical.repositoryTarget?.commit,f.head);
  const blob=await facade.getRepository({operation:'blob',workspaceId:f.workspaceId,repositoryId:f.repositoryId,commit:f.head,path:'source.ts'});
  assert.equal(blob.state,'available');assert.ok(!JSON.stringify(blob.data).includes('changed working content'));
  assert.ok(plan.references.find(r=>r.label===f.repositoryId+'/missing.ts')?.reason);
  const catalog=(await facade.observe({view:'workspace',workspaceId:f.workspaceId,operation:'specifications'})).workspaces[0];
  const root=catalog.artifacts.find(a=>a.id===record.identity)!;assert.deepEqual(root.data.repository_ids,[f.repositoryId]);assert.deepEqual(root.references,[]);assert.equal(root.data.products,undefined);
 }finally{await f.clean();}
});

test('archived legacy Markdown task-plan and direct outline-v4 stage task_plan_id remain readable with zero false diagnostics', async () => {
 const f = await createTaskPlanIntegrationFixture();
 const facade = new ObservationFacade({configRoot: f.config, allowedWorkspaceIds: [f.workspaceId], deviceBoundOnly: true, ttlMs: 0});
 try {
  const legacyData = {
   artifact_type: 'task-plan', schema_version: 1, id: 'task-plan-legacy-md', project: 'test',
   title: 'Archived Legacy Markdown Plan', source_spec_id: null, status: 'completed',
   date_created: '2026-10-01', last_updated: '2026-10-02', outcome,
  };
  const legacyWritten = await f.writeArtifact('task-plan', legacyData, taskPlanBody, 'archived');
  const directOutline = await f.writeArtifact(
   'outline-specification',
   outline('outline-direct-tp', 4, [outlineStage('stage-direct', null, {execution_path: 'lightweight', task_plan_id: 'task-plan-direct-v4'})]),
  );
  const directPlan = await f.writeTaskPlan('task-plan-direct-v4', {status: 'active'});
  assert.equal(directPlan.data.source_spec_id, null);

  const snapshot = await facade.snapshot(f.workspaceId);
  const w = snapshot.workspaces[0]!;
  assert.equal(w.diagnostics.filter(d => d.code === 'ARTIFACT_UNSUPPORTED').length, 0);
  assert.ok(w.artifacts.some(a => a.id === 'task-plan-legacy-md' && a.lifecycle === 'archived'));
  assert.ok(w.artifacts.some(a => a.id === 'task-plan-direct-v4' && a.schemaVersion === 3));
  assert.ok(w.relationships.some(r => r.source === directOutline.path && r.target === relative(f.workspace, directPlan.path) && r.field === 'stages.task_plan_id'));

  const listed = (await facade.listRecords(f.workspaceId, 'artifacts', {family: 'task-plan'})).data.items;
  const legacyRow = listed.find(r => r.id === 'task-plan-legacy-md')!;
  const directRow = listed.find(r => r.id === 'task-plan-direct-v4')!;
  assert.ok(legacyRow && directRow);
  const legacyContent = await facade.getContent(f.workspaceId, legacyRow.contentRef!);
  assert.equal(frontmatter(legacyContent.data.text).body, taskPlanBody);
  assert.equal(await readFile(legacyWritten.absolutePath, 'utf8'), legacyWritten.bytes, 'legacy .task-plan.md bytes remain untouched');

  const dest = await facade.deepLink(f.workspaceId, {recordKey: directRow.recordKey});
  const resolved = await resolvePresentation(dest.data.selection, snapshot, {
   record: (workspaceId, key) => facade.getRecord(workspaceId, key),
   content: (ref, _signal, workspaceId) => facade.browserContent(ref, workspaceId),
  }, new AbortController().signal);
  assert.equal(resolved.selection.specificationId, 'outline-direct-tp');
  assert.equal(resolved.selection.specificationFamily, 'outline-specification');
  assert.equal(resolved.selection.artifactPath, relative(f.workspace, directPlan.path));
  assert.deepEqual(resolved.selection.breadcrumbs, [directOutline.path, relative(f.workspace, directPlan.path)]);
 } finally { await f.clean(); }
});
