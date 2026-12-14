import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, rm, symlink, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { stringify } from 'yaml';
import {
  PLAN_EXECUTION_STATUS_SCHEMA,
  buildSpecLifecycles,
  buildWorkspaceAttention,
  countBlockingOpenQuestions,
  formatBindingSummary,
  readPlanExecutionStatus,
  readPlanExecutionStatusWith,
  validatePlanExecutionStatus,
} from '../server/execution-status.ts';
import { validateExecutionInventory } from '../server/execution-inventory.ts';
import { buildRelationships, buildTimelines, loadCatalog, readPlanIndexSummary } from '../server/orchestration.ts';
import type { Catalog } from '../server/orchestration.ts';
import { ObservationFacade } from '../server/facade.ts';
import { WorkspaceWatcher } from '../server/workspace-watcher.ts';
import {
  artifact,
  createTaskPlanIntegrationFixture,
  familyCatalog,
  plan,
  phase,
  resolveTestToolkitRoot,
  specification,
  task,
} from './fixtures.ts';
import type { PlanExecutionStatusSnapshot } from '../shared/contracts.ts';

async function toolkitRoot(): Promise<string> {
  if (process.env.WB_GUI_TEST_TOOLKIT_ROOT) return process.env.WB_GUI_TEST_TOOLKIT_ROOT;
  const sibling = resolve('../work-bundle-main');
  if (existsSync(sibling)) return sibling;
  return resolveTestToolkitRoot();
}

test('readPlanExecutionStatus degrades cleanly without spawning uv when schema is absent in toolkit', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wb-exec-status-absent-'));
  try {
    let spawned = 0;
    const status = await readPlanExecutionStatusWith(
      { toolkit: root, workspaceRoot: root, configRoot: root, workspaceId: 'wb-a' },
      undefined,
      () => {
        spawned++;
        throw new Error('must not spawn when schema absent');
      },
    );
    assert.equal(status.state, 'unavailable');
    assert.equal(status.reason, 'PLAN_EXECUTION_STATUS_UNSUPPORTED');
    assert.deepEqual(status.plans, []);
    assert.equal(spawned, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('validatePlanExecutionStatus enforces closed schema, workspace identity, unique plan IDs, and stage_counts sum', async () => {
  const toolkit = await toolkitRoot();
  const hasSchema = existsSync(join(toolkit, PLAN_EXECUTION_STATUS_SCHEMA));
  if (!hasSchema) return;

  const valid = {
    schema_version: 1,
    workspace_id: 'wb-a',
    observed_at: '2026-11-21T10:00:00Z',
    plans: [
      {
        plan_id: 'plan-1',
        state: 'active',
        plan_status: 'verified',
        source_spec_id: 'spec-1',
        spec_status: 'verified',
        spec_state: 'active',
        lifecycle_stage: 'executing',
        blocking_open_questions: 0,
        stage_counts: { total: 3, planned: 1, in_progress: 1, completed: 0, blocked: 0, accepted: 1 },
        active_phase_id: 'phase-1',
        active_task_id: 'task-2',
        bindings: [
          {
            task_id: 'task-2',
            execution_id: 'exec-1',
            repository_id: 'repo-a',
            ownership_state: 'active',
            current_owner: 'worker-1',
            checkout_presence: 'present',
            lifecycle_status: 'active',
          },
        ],
        amendment_divergence: false,
      },
    ],
    diagnostics: [],
  };

  const ctx = { toolkit, workspaceRoot: toolkit, configRoot: toolkit, workspaceId: 'wb-a' };
  const parsed = await validatePlanExecutionStatus(valid, ctx);
  assert.equal(parsed.state, 'available');
  assert.equal(parsed.plans.length, 1);
  assert.equal(parsed.plans[0].stageCounts.inProgress, 1);
  assert.equal(parsed.plans[0].bindings[0].currentOwner, 'worker-1');

  // Wrong workspace_id rejected
  await assert.rejects(() => validatePlanExecutionStatus({ ...valid, workspace_id: 'wb-other' }, ctx));
  // Duplicate plan_id rejected
  await assert.rejects(() =>
    validatePlanExecutionStatus({ ...valid, plans: [valid.plans[0], valid.plans[0]] }, ctx),
  );
  // Inconsistent stage_counts sum rejected
  await assert.rejects(() =>
    validatePlanExecutionStatus(
      {
        ...valid,
        plans: [{ ...valid.plans[0], stage_counts: { ...valid.plans[0].stage_counts, total: 9 } }],
      },
      ctx,
    ),
  );
  // Extra top-level property rejected (closed schema)
  await assert.rejects(() => validatePlanExecutionStatus({ ...valid, extra: true }, ctx));
});

test('readPlanExecutionStatus runs real orch.py plan-execution-status and preserves stable snapshot revision', async () => {
  const toolkit = await toolkitRoot();
  if (!existsSync(join(toolkit, PLAN_EXECUTION_STATUS_SCHEMA))) return;

  const f = await createTaskPlanIntegrationFixture();
  const execCheckout = join(f.root, 'checkout');
  try {
    await mkdir(execCheckout, { recursive: true });
    await f.write(
      join(f.workspace, '.work-bundle/orchestration/spec/active/spec-live.spec.md'),
      '---\n' + stringify(specification('spec-live')) + '---\n# Live Spec\n',
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-live.plan.yaml'),
      plan('plan-live', 'spec-live'),
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-live/phase-1.phase.yaml'),
      phase('phase-1', 'plan-live', 1, ['task-1', 'task-2']),
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-live/phase-1/task-1.task.yaml'),
      task('task-1', 'plan-live', 'phase-1', 1),
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-live/phase-1/task-2.task.yaml'),
      task('task-2', 'plan-live', 'phase-1', 2),
    );
    await f.write(
      join(f.workspace, '.work-bundle/runtime/execution/plan-live/task-1/execution-binding.json'),
      JSON.stringify({
        workspace_id: f.workspaceId,
        plan_id: 'plan-live',
        task_id: 'task-1',
        execution_id: 'exec-live-1',
        repository_id: f.repositoryId,
        execution_path: execCheckout,
        ownership: {
          binding_id: 'exec-live-1',
          target_kind: 'isolated_worktree',
          state: 'active',
          original_owner: 'gui-backend',
          current_owner: 'gui-backend',
          reason: 'executing task-1',
          repair_owner: null,
          rereview_owner: null,
          releasable: false,
          history: [
            {
              transition_id: 'tr-1',
              from: 'active',
              to: 'active',
              owner: 'gui-backend',
              reason: 'initial',
              timestamp: '2026-11-21T10:00:00Z',
            },
          ],
        },
      }),
    );

    const status = await readPlanExecutionStatus({
      toolkit: f.toolkit,
      workspaceRoot: f.workspace,
      configRoot: f.config,
      workspaceId: f.workspaceId,
    });
    assert.equal(status.state, 'available');
    assert.equal(status.plans.length, 1);
    const p = status.plans[0];
    assert.equal(p.planId, 'plan-live');
    assert.equal(p.sourceSpecId, 'spec-live');
    assert.equal(p.lifecycleStage, 'executing');
    assert.deepEqual(p.stageCounts, {
      total: 2,
      planned: 1,
      inProgress: 1,
      completed: 0,
      blocked: 0,
      accepted: 0,
    });
    assert.equal(p.activePhaseId, 'phase-1');
    assert.equal(p.activeTaskId, 'task-1');
    assert.equal(p.bindings.length, 1);
    assert.equal(p.bindings[0].currentOwner, 'gui-backend');
    assert.equal(p.bindings[0].checkoutPresence, 'present');

    // Facade selected-workspace detail joins bindings, populates recordKeys, and keeps revision stable across reads
    const facade = new ObservationFacade({ configRoot: f.config, ttlMs: 0 });
    const first = await facade.observe({
      view: 'workspace',
      workspaceId: f.workspaceId,
      operation: 'specifications',
      detail: true,
    });
    await new Promise(r => setTimeout(r, 15));
    const second = await facade.observe({
      view: 'workspace',
      workspaceId: f.workspaceId,
      operation: 'specifications',
      detail: true,
    });
    assert.equal(first.revision, second.revision, 'unchanged workspace revision must not churn on observedAt');
    const ws = first.workspaces.find(w => w.id === f.workspaceId)!;
    assert.equal(ws.executionStatus?.state, 'available');
    assert.equal(ws.specLifecycles?.[0].stage, 'executing');
    assert.equal(ws.specLifecycles?.[0].activeOwner, 'gui-backend');
    assert.ok(ws.specLifecycles?.[0].activeTaskRecordKey);
    assert.equal(ws.timelines[0].phases[0].tasks[0].executionBinding?.executionId, 'exec-live-1');
    assert.match(ws.timelines[0].phases[0].tasks[0].bindingSummary ?? '', /gui-backend/);
    assert.equal(ws.timelines[0].phases[0].tasks[0].acceptanceStatus, 'in-progress');
    assert.equal(ws.timelines[0].stageCounts?.inProgress, 1);

    const direct = await facade.getExecutionStatus(f.workspaceId, { planId: 'plan-live' });
    assert.equal(direct.state, 'available');
    assert.equal(direct.data.plans[0].planId, 'plan-live');
  } finally {
    await f.clean();
  }
});

test('buildSpecLifecycles and buildWorkspaceAttention derive all lifecycle stages, urgency ordering, and counts', () => {
  assert.equal(
    countBlockingOpenQuestions({
      context: {
        questions: [
          { id: 'OQ-1', blocking: true },
          { id: 'OQ-2', blocking: false },
          { id: 'OQ-3', resolved: true },
          { id: 'OQ-4', blocking: true, status: 'resolved' },
          { id: 'OQ-5', blocking: true, status: 'answered' },
          { id: 'OQ-6', blocking: true, status: 'closed' },
          { id: 'OQ-7', blocking: true, resolution: 'Settled in DEC-1' },
          'Unstructured open question',
        ],
      },
    }),
    2,
  );

  const specBlocked = {
    ...artifact('specification', 'spec-blocked', {
      status: 'draft',
      last_updated: '2026-11-20',
      context: { questions: [{ id: 'OQ-1', blocking: true }] },
    }),
    status: 'draft',
  };
  const specReview = {
    ...artifact('specification', 'spec-review', { status: 'verified', last_updated: '2026-11-21' }),
    status: 'verified',
  };
  const planReview = {
    ...artifact('root-plan', 'plan-review', { source_spec_id: 'spec-review', status: 'verified' }),
    status: 'verified',
  };
  const phaseReview = artifact('phase', 'phase-1', { plan_id: 'plan-review', order: 1 });
  const taskReview = artifact('task', 'task-1', {
    plan_id: 'plan-review',
    phase_id: 'phase-1',
    order: 1,
    __digest: 'new-digest',
  });
  const resReview = artifact('executor-result', 'result-1', {
    plan_id: 'plan-review',
    task_id: 'task-1',
    result_state: 'completed',
    last_updated: '2026-11-21',
  });
  const implReview = artifact('implementation-review', 'review-1', {
    plan_id: 'plan-review',
    task_id: 'task-1',
    verdict: 'accept',
    last_updated: '2026-11-21',
  });

  const specAccepted = {
    ...artifact('specification', 'spec-accepted', { status: 'verified', last_updated: '2026-11-19' }),
    status: 'verified',
  };
  const planAccepted = {
    ...artifact('root-plan', 'plan-accepted', { source_spec_id: 'spec-accepted', status: 'verified' }),
    status: 'verified',
  };
  const phaseAccepted = artifact('phase', 'phase-a', { plan_id: 'plan-accepted', order: 1 });
  const taskAccepted = artifact('task', 'task-a', {
    plan_id: 'plan-accepted',
    phase_id: 'phase-a',
    order: 1,
    __digest: 'amended-digest',
  });
  const accAccepted = artifact('accepted-task-result', 'accepted-a', {
    plan_id: 'plan-accepted',
    task_id: 'task-a',
    authority_identity: { id: 'task-a', sha256: 'original-digest' },
    accepted_at: '2026-11-19T12:00:00Z',
  });

  const specArchived = {
    ...artifact('specification', 'spec-archived', { status: 'verified', last_updated: '2026-10-01' }),
    status: 'verified',
    lifecycle: 'archived',
  };
  const specDraft = {
    ...artifact('specification', 'spec-draft', { status: 'draft', last_updated: '2026-11-18' }),
    status: 'draft',
  };
  const tpActive = {
    ...artifact('task-plan', 'tp-active', { status: 'active', last_updated: '2026-11-21' }),
    status: 'active',
  };
  const tpCompleted = {
    ...artifact('task-plan', 'tp-done', { status: 'completed', last_updated: '2026-11-20' }),
    status: 'completed',
  };

  const artifacts = [
    specBlocked,
    specReview,
    planReview,
    phaseReview,
    taskReview,
    resReview,
    implReview,
    specAccepted,
    planAccepted,
    phaseAccepted,
    taskAccepted,
    accAccepted,
    specArchived,
    specDraft,
    tpActive,
    tpCompleted,
  ];

  const lifecycles = buildSpecLifecycles(artifacts);
  const byId = new Map(lifecycles.map(s => [s.specificationId, s]));
  assert.equal(byId.get('spec-blocked')?.stage, 'blocked');
  assert.equal(byId.get('spec-blocked')?.blockingOpenQuestions, 1);
  assert.equal(byId.get('spec-review')?.stage, 'reviewing');
  assert.deepEqual(byId.get('spec-review')?.reviewTaskIds, ['task-1']);
  assert.equal(byId.get('spec-accepted')?.stage, 'accepted');
  assert.equal(byId.get('spec-accepted')?.amendmentDivergence, true);
  assert.equal(byId.get('spec-archived')?.stage, 'archived');
  assert.equal(byId.get('spec-draft')?.stage, 'drafting');

  const attention = buildWorkspaceAttention({
    lifecycles,
    taskPlans: [tpActive, tpCompleted],
    recentOutcomes: [
      {
        id: 'accepted-a',
        family: 'accepted-task-result',
        title: 'accepted-a',
        verdictOrStatus: 'accepted',
        recordedAt: '2026-11-19T12:00:00Z',
      },
    ],
    basis: 'detail',
  });
  assert.equal(attention.blockedCount, 1);
  assert.equal(attention.reviewingCount, 1);
  assert.equal(attention.executingCount, 1);
  assert.equal(attention.activeTaskPlans, 1);
  assert.equal(attention.blockingOpenQuestions, 1);
  assert.deepEqual(
    attention.items.map(i => i.id),
    ['spec-blocked', 'spec-review', 'tp-active', 'spec-draft'],
  );
  assert.equal(attention.recentOutcomes.length, 1);
});

test('buildTimelines populates rich TimelineTask metadata, reviews, acceptance, bindings, and rollups', () => {
  const spec = artifact('specification', 'spec-1');
  const p = artifact('root-plan', 'plan-1', { source_spec_id: 'spec-1', phase_index: [{ id: 'phase-1', order: 1 }] });
  const ph = artifact('phase', 'phase-1', {
    plan_id: 'plan-1',
    order: 1,
    task_index: [
      { id: 'task-1', order: 1 },
      { id: 'task-2', order: 2 },
    ],
  });
  const t1 = artifact('task', 'task-1', {
    plan_id: 'plan-1',
    phase_id: 'phase-1',
    order: 1,
    truth_basis: { purpose: 'Deliver contracts' },
    steps: ['Define types', 'Add tests'],
    completion_criteria: ['Typecheck passes', 'Tests pass'],
    validation: [{ id: 'VAL-1', kind: 'process', expected: 'Exit 0', process: { argv: ['pnpm', 'run', 'test:server'] } }],
    depends_on: [],
    target_files: ['shared/contracts.ts'],
    source_files: ['server/orchestration.ts'],
  });
  const t2 = artifact('task', 'task-2', {
    plan_id: 'plan-1',
    phase_id: 'phase-1',
    order: 2,
    goal: 'Wire watcher',
    depends_on: ['task-1'],
    target_files: ['server/workspace-watcher.ts'],
  });
  const rev = {
    ...artifact('implementation-review', 'review-1', {
      plan_id: 'plan-1',
      task_id: 'task-1',
      verdict: 'accept',
      summary: 'Clean contracts',
      findings: [],
      last_updated: '2026-11-21',
    }),
    contentRef: 'a'.repeat(32),
  };
  const acc = {
    ...artifact('accepted-task-result', 'accepted-1', {
      plan_id: 'plan-1',
      task_id: 'task-1',
      executor_result: { id: 'result-1', sha256: 'd'.repeat(64) },
      implementation_review: { id: 'review-1', sha256: 'e'.repeat(64) },
      started_at: '2026-11-21T10:00:00Z',
      accepted_at: '2026-11-21T10:05:00Z',
      product_sha256: 'b'.repeat(64),
      knowledge_action: 'none',
    }),
    schemaVersion: 3,
    contentRef: 'c'.repeat(32),
  };
  const rows = [spec, p, ph, t1, t2, rev, acc];
  const graph = buildRelationships(rows, familyCatalog);
  graph.relationships.push(
    { source: rev.path, target: t1.path, field: 'task_id' },
    { source: acc.path, target: t1.path, field: 'task_id' },
  );

  const execStatus: PlanExecutionStatusSnapshot = {
    state: 'available',
    observedAt: '2026-11-21T10:06:00Z',
    plans: [
      {
        planId: 'plan-1',
        state: 'active',
        planStatus: 'verified',
        sourceSpecId: 'spec-1',
        specStatus: 'verified',
        specState: 'active',
        lifecycleStage: 'executing',
        blockingOpenQuestions: 0,
        stageCounts: { total: 2, planned: 0, inProgress: 1, completed: 0, blocked: 0, accepted: 1 },
        activePhaseId: 'phase-1',
        activeTaskId: 'task-2',
        bindings: [
          {
            taskId: 'task-2',
            executionId: 'exec-2',
            repositoryId: 'work-bundle-gui',
            ownershipState: 'active',
            currentOwner: 'gui-backend',
            checkoutPresence: 'present',
            lifecycleStatus: 'active',
          },
        ],
        amendmentDivergence: false,
      },
    ],
    diagnostics: [],
  };

  const timelines = buildTimelines(rows, graph.relationships, execStatus);
  assert.equal(timelines.length, 1);
  assert.deepEqual(timelines[0].stageCounts, {
    total: 2,
    planned: 0,
    inProgress: 1,
    completed: 0,
    blocked: 0,
    accepted: 1,
  });
  const [first, second] = timelines[0].phases[0].tasks;
  assert.equal(first.objective, 'Deliver contracts');
  assert.deepEqual(first.steps, ['Define types', 'Add tests']);
  assert.deepEqual(first.acceptance, ['Typecheck passes', 'Tests pass']);
  assert.equal(first.validation?.[0].id, 'VAL-1');
  assert.equal(first.validation?.[0].mechanism, 'pnpm run test:server');
  assert.deepEqual(first.targetFiles, ['shared/contracts.ts']);
  assert.equal(first.reviewStatus, 'accept');
  assert.equal(first.reviewSummary, 'Clean contracts');
  assert.equal(first.reviews?.length, 1);
  assert.equal(first.acceptanceStatus, 'accepted');
  assert.equal(first.acceptedResult?.id, 'accepted-1');

  assert.equal(second.objective, 'Wire watcher');
  assert.deepEqual(second.dependsOn, ['task-1']);
  assert.equal(second.acceptanceStatus, 'in-progress');
  assert.equal(second.executionBinding?.executionId, 'exec-2');
  assert.equal(second.bindingSummary, 'Active · work-bundle-gui · gui-backend · checkout present');
});

test('WorkspaceWatcher debounces burst edits, ref-counts subscribers, rejects symlinks, and ignores credentials', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'wb-watcher-unit-')));
  const ws = join(root, 'ws');
  const linked = join(root, 'linked');
  try {
    await mkdir(join(ws, '.work-bundle/orchestration/spec/active'), { recursive: true });
    await mkdir(join(ws, '.work-bundle/runtime/execution/plan-1/task-1'), { recursive: true });
    await mkdir(join(ws, 'credentials'), { recursive: true });
    await writeFile(join(ws, '.work-bundle/project.yaml'), 'metadata_version: 4\n');
    await symlink(ws, linked);

    const events: Array<{ workspaceId: string; revision: string; subscribers: readonly string[] }> = [];
    const watcher = new WorkspaceWatcher({
      debounceMs: 180,
      onInvalidate(event, subscribers) {
        events.push({ ...event, subscribers });
      },
    });
    try {
      // Symlinked workspace root must be rejected
      assert.equal(watcher.subscribe('client-1', 'wb-link', linked), false);
      assert.equal(watcher.activeWatcherCount(), 0);

      assert.equal(watcher.subscribe('client-1', 'wb-a', ws), true);
      assert.equal(watcher.subscribe('client-2', 'wb-a', ws), true);
      assert.ok(watcher.activeWatcherCount() >= 2);
      // Allow OS FSEvents stream to register before writing
      await new Promise(r => setTimeout(r, 150));

      // Burst writes under orchestration debounce into a single notification
      await writeFile(join(ws, '.work-bundle/orchestration/spec/active/a.yaml'), 'v: 1\n');
      await writeFile(join(ws, '.work-bundle/orchestration/spec/active/a.yaml'), 'v: 2\n');
      await writeFile(join(ws, '.work-bundle/orchestration/spec/active/b.yaml'), 'v: 3\n');

      await new Promise(r => setTimeout(r, 450));
      assert.equal(events.length, 1, 'burst writes should coalesce into one debounced invalidation');
      assert.equal(events[0].workspaceId, 'wb-a');
      assert.match(events[0].revision, /^[a-f0-9]{24}$/);
      assert.deepEqual([...events[0].subscribers].sort(), ['client-1', 'client-2']);
      assert.ok(!events[0].revision.includes(ws), 'revision must be opaque and never leak paths');

      // Execution binding change also invalidates
      await writeFile(join(ws, '.work-bundle/runtime/execution/plan-1/task-1/execution-binding.json'), '{"ok":true}');
      await new Promise(r => setTimeout(r, 450));
      assert.equal(events.length, 2);
      assert.notEqual(events[1].revision, events[0].revision);

      // Credentials write outside watched subtrees produces zero events
      await writeFile(join(ws, 'credentials/credentials.yaml'), 'SYNTHETIC_SECRET');
      await new Promise(r => setTimeout(r, 300));
      assert.equal(events.length, 2);

      // Ref-counting: removing client-1 keeps watcher alive; removing client-2 disposes all watchers
      watcher.unsubscribeClient('client-1');
      assert.ok(watcher.activeWatcherCount() >= 2);
      watcher.unsubscribeClient('client-2');
      assert.equal(watcher.activeWatcherCount(), 0);
      assert.deepEqual(watcher.watchedWorkspaceIds(), []);
    } finally {
      watcher.close();
      assert.equal(watcher.activeWatcherCount(), 0);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('superseded specs, root-plans, and terminal task-plans do not inflate spans, lifecycle, or attention', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wb-superseded-check-'));
  try {
    const planIdxDir = join(root, '.work-bundle/orchestration/plan');
    await mkdir(planIdxDir, { recursive: true });
    await writeFile(
      join(planIdxDir, 'index.jsonl'),
      [
        JSON.stringify({
          id: 'plan-old-superseded',
          source_spec_id: 'spec-verified-archived',
          status: 'superseded',
          date_created: '2026-10-28',
          last_updated: '2026-11-23',
        }),
        JSON.stringify({
          id: 'plan-active-ok',
          source_spec_id: 'spec-active-ok',
          status: 'verified',
          date_created: '2026-11-10',
          last_updated: '2026-11-12',
        }),
      ].join('\n') + '\n',
    );
    const catalog = {
      ...familyCatalog,
      families: familyCatalog.families.map(f =>
        f.name === 'root-plan'
          ? { ...f, index: { path: '.work-bundle/orchestration/plan/index.jsonl' } }
          : f,
      ),
    } as Catalog;

    const indexSummary = await readPlanIndexSummary(root, catalog);
    assert.equal(indexSummary.spans.get('spec-verified-archived'), undefined, 'superseded root-plan must not stretch spec span');
    assert.deepEqual(indexSummary.spans.get('spec-active-ok'), { start: '2026-11-10', end: '2026-11-12' });
    assert.equal(indexSummary.planHints.get('spec-verified-archived'), undefined);

    const specActiveSuperseded = {
      ...artifact('specification', 'spec-active-superseded', { status: 'superseded', last_updated: '2026-11-23' }),
      status: 'superseded',
      lifecycle: 'active',
    };
    const specWithPref = {
      ...artifact('specification', 'spec-prefer-verified', { status: 'verified', last_updated: '2026-11-15' }),
      status: 'verified',
      lifecycle: 'active',
    };
    const oldSupPlan = {
      ...artifact('root-plan', 'plan-sup-newer-stamp', {
        source_spec_id: 'spec-prefer-verified',
        status: 'superseded',
        last_updated: '2026-11-23',
      }),
      status: 'superseded',
      lifecycle: 'archived',
    };
    const curVerPlan = {
      ...artifact('root-plan', 'plan-ver-older-stamp', {
        source_spec_id: 'spec-prefer-verified',
        status: 'verified',
        last_updated: '2026-11-14',
      }),
      status: 'verified',
      lifecycle: 'active',
    };
    const specOnlySupPlan = {
      ...artifact('specification', 'spec-only-sup-plan', { status: 'verified', last_updated: '2026-11-10' }),
      status: 'verified',
      lifecycle: 'active',
    };
    const onlySupPlan = {
      ...artifact('root-plan', 'plan-only-sup', {
        source_spec_id: 'spec-only-sup-plan',
        status: 'superseded',
        last_updated: '2026-11-23',
      }),
      status: 'superseded',
      lifecycle: 'archived',
    };

    const lifecycles = buildSpecLifecycles([
      specActiveSuperseded,
      specWithPref,
      oldSupPlan,
      curVerPlan,
      specOnlySupPlan,
      onlySupPlan,
    ]);
    const byId = new Map(lifecycles.map(s => [s.specificationId, s]));
    assert.equal(byId.get('spec-active-superseded')?.stage, 'archived');
    assert.equal(byId.get('spec-prefer-verified')?.planId, 'plan-ver-older-stamp');
    assert.equal(byId.get('spec-prefer-verified')?.stage, 'settled');
    assert.equal(byId.get('spec-only-sup-plan')?.stage, 'settled');

    const tpSupCase = {
      ...artifact('task-plan', 'tp-sup-case', { status: 'Superseded', last_updated: '2026-11-23' }),
      status: 'Superseded',
      lifecycle: 'active',
    };
    const tpCancelled = {
      ...artifact('task-plan', 'tp-canceled', { status: 'cancelled', last_updated: '2026-11-23' }),
      status: 'cancelled',
      lifecycle: 'active',
    };
    const tpLive = {
      ...artifact('task-plan', 'tp-live', { status: 'active', last_updated: '2026-11-24' }),
      status: 'active',
      lifecycle: 'active',
    };
    const attention = buildWorkspaceAttention({
      lifecycles,
      taskPlans: [tpSupCase, tpCancelled, tpLive],
      basis: 'overview',
    });
    assert.deepEqual(
      attention.items.map(i => i.id),
      ['tp-live', 'spec-prefer-verified', 'spec-only-sup-plan'],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('readPlanExecutionStatus and ObservationFacade project advisory runtime task-progress.json into timelines and specLifecycles', async () => {
  const toolkit = await toolkitRoot();
  if (!existsSync(join(toolkit, PLAN_EXECUTION_STATUS_SCHEMA))) return;

  const f = await createTaskPlanIntegrationFixture();
  try {
    await f.write(
      join(f.workspace, '.work-bundle/orchestration/spec/active/spec-prog.spec.md'),
      '---\n' + stringify(specification('spec-prog')) + '---\n# Progress Spec\n',
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-prog.plan.yaml'),
      plan('plan-prog', 'spec-prog'),
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-prog/phase-1.phase.yaml'),
      phase('phase-1', 'plan-prog', 1, ['task-1', 'task-2', 'task-3']),
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-prog/phase-1/task-1.task.yaml'),
      task('task-1', 'plan-prog', 'phase-1', 1),
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-prog/phase-1/task-2.task.yaml'),
      task('task-2', 'plan-prog', 'phase-1', 2),
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-prog/phase-1/task-3.task.yaml'),
      task('task-3', 'plan-prog', 'phase-1', 3),
    );

    await f.write(
      join(f.workspace, '.work-bundle/runtime/execution/plan-prog/task-1/task-progress.json'),
      JSON.stringify({
        schema_version: 1,
        workspace_id: f.workspaceId,
        plan_id: 'plan-prog',
        task_id: 'task-1',
        state: 'completed',
        source: 'set-task-progress',
        updated_at: '2026-12-02T10:00:00Z',
        owner: 'worker-alpha',
        note: 'Core implementation ready',
      }),
    );
    await f.write(
      join(f.workspace, '.work-bundle/runtime/execution/plan-prog/task-2/task-progress.json'),
      JSON.stringify({
        schema_version: 1,
        workspace_id: f.workspaceId,
        plan_id: 'plan-prog',
        task_id: 'task-2',
        state: 'in_progress',
        source: 'build-task-brief',
        updated_at: '2026-12-02T10:05:00Z',
        owner: 'worker-beta',
        note: 'Wiring GUI timeline',
      }),
    );

    const facade = new ObservationFacade({ configRoot: f.config, ttlMs: 0 });
    const first = await facade.observe({
      view: 'workspace',
      workspaceId: f.workspaceId,
      operation: 'specifications',
      detail: true,
    });
    await new Promise(r => setTimeout(r, 15));
    const second = await facade.observe({
      view: 'workspace',
      workspaceId: f.workspaceId,
      operation: 'specifications',
      detail: true,
    });
    assert.equal(first.revision, second.revision, 'runtime taskStates must not churn snapshot revision');

    const ws = first.workspaces.find(w => w.id === f.workspaceId)!;
    assert.equal(ws.executionStatus?.state, 'available');
    const planEntry = ws.executionStatus?.plans[0];
    assert.equal(planEntry?.lifecycleStage, 'executing');
    assert.equal(planEntry?.activeTaskId, 'task-2');
    assert.equal(planEntry?.taskStates?.['task-1']?.state, 'completed');
    assert.equal(planEntry?.taskStates?.['task-2']?.state, 'in_progress');
    assert.equal(planEntry?.taskStates?.['task-3']?.state, 'planned');

    const lifecycle = ws.specLifecycles?.[0];
    assert.equal(lifecycle?.stage, 'executing');
    assert.equal(lifecycle?.activeOwner, 'worker-beta');
    assert.deepEqual(lifecycle?.reviewTaskIds, ['task-1']);
    assert.deepEqual(lifecycle?.stageCounts, {
      total: 3,
      planned: 1,
      inProgress: 1,
      completed: 1,
      blocked: 0,
      accepted: 0,
    });

    const tasks = ws.timelines[0].phases[0].tasks;
    assert.equal(tasks[0].acceptanceStatus, 'completed');
    assert.equal(tasks[0].runtimeProgress?.owner, 'worker-alpha');
    assert.equal(tasks[0].runtimeProgress?.note, 'Core implementation ready');
    assert.equal(tasks[1].acceptanceStatus, 'in-progress');
    assert.equal(tasks[1].runtimeProgress?.owner, 'worker-beta');
    assert.equal(tasks[2].acceptanceStatus, 'pending');
    assert.deepEqual(ws.timelines[0].stageCounts, {
      total: 3,
      planned: 1,
      inProgress: 1,
      completed: 1,
      blocked: 0,
      accepted: 0,
    });
  } finally {
    await f.clean();
  }
});

test('validatePlanExecutionStatus projects optional binding phase_id (string, null, omitted) and rejects malformed phase_id', async () => {
  const toolkit = await toolkitRoot();
  assert.ok(existsSync(join(toolkit, PLAN_EXECUTION_STATUS_SCHEMA)), 'plan-execution-status-v1.schema.json must exist');

  const payload = {
    schema_version: 1,
    workspace_id: 'wb-phase-id',
    observed_at: '2026-12-12T10:00:00Z',
    plans: [
      {
        plan_id: 'plan-phase-id',
        state: 'active',
        plan_status: 'verified',
        source_spec_id: 'spec-phase-id',
        spec_status: 'verified',
        spec_state: 'active',
        lifecycle_stage: 'executing',
        blocking_open_questions: 0,
        stage_counts: { total: 3, planned: 0, in_progress: 3, completed: 0, blocked: 0, accepted: 0 },
        active_phase_id: 'phase-2',
        active_task_id: 'task-1',
        bindings: [
          {
            task_id: 'task-1',
            phase_id: 'phase-2',
            execution_id: 'exec-with-phase',
            repository_id: 'work-bundle-gui',
            ownership_state: 'active',
            current_owner: 't6-gui',
            checkout_presence: 'present',
            lifecycle_status: 'active',
          },
          {
            task_id: 'task-2',
            phase_id: null,
            execution_id: 'exec-null-phase',
            repository_id: 'work-bundle-gui',
            ownership_state: 'active',
            current_owner: 't6-gui',
            checkout_presence: 'present',
            lifecycle_status: 'active',
          },
          {
            task_id: 'task-3',
            execution_id: 'exec-legacy-no-phase',
            repository_id: 'work-bundle-gui',
            ownership_state: 'active',
            current_owner: 'legacy-worker',
            checkout_presence: 'present',
            lifecycle_status: 'active',
          },
        ],
        amendment_divergence: false,
      },
    ],
    diagnostics: [],
  };

  const ctx = { toolkit, workspaceRoot: toolkit, configRoot: toolkit, workspaceId: 'wb-phase-id' };
  const parsed = await validatePlanExecutionStatus(payload, ctx);
  assert.equal(parsed.plans[0].bindings[0].phaseId, 'phase-2');
  assert.equal(parsed.plans[0].bindings[1].phaseId, null);
  assert.equal(parsed.plans[0].bindings[2].phaseId, undefined);
  assert.equal('phaseId' in parsed.plans[0].bindings[2], false);

  // Invalid phase_id fails closed schema check
  const invalid = structuredClone(payload);
  invalid.plans[0].bindings[0].phase_id = '../escape';
  await assert.rejects(() => validatePlanExecutionStatus(invalid, ctx), /PLAN_EXECUTION_STATUS_INVALID/);
});

test('countBlockingOpenQuestions scans root + business_flow + implementation_flow nodes deduplicated by ID', () => {
  const nodeCenteredSpec: Record<string, unknown> = {
    context: {
      questions: [
        { id: 'OQ-ROOT-OPEN', blocking: true, uncertainty: 'Root blocking question' },
        { id: 'OQ-SHARED', blocking: true, uncertainty: 'Shared blocking question' },
        { id: 'OQ-ROOT-RESOLVED', blocking: true, status: 'resolved', resolution: 'Settled' },
      ],
    },
    business_flow: {
      nodes: [
        {
          id: 'bf-a',
          context: {
            questions: [
              { id: 'oq-shared', blocking: true, uncertainty: 'Duplicate in business_flow' },
              { id: 'OQ-BF-OPEN', blocking: true, uncertainty: 'Business node blocking question' },
              { id: 'OQ-BF-NONBLOCK', blocking: false, uncertainty: 'Non-blocking note' },
              { id: 'OQ-BF-RESOLVED', blocking: true, resolved: true, resolution: 'Decided in DEC-1' },
            ],
          },
        },
      ],
    },
    implementation_flow: {
      nodes: [
        {
          id: 'if-a',
          context: {
            questions: [
              { id: 'OQ-BF-OPEN', blocking: true, uncertainty: 'Duplicate in implementation_flow' },
              { id: 'OQ-IF-OPEN', blocking: true, uncertainty: 'Implementation node blocking question' },
              { id: 'OQ-IF-ANSWERED', blocking: true, status: 'answered' },
            ],
          },
        },
      ],
    },
  };

  // Unique unresolved blocking IDs: OQ-ROOT-OPEN, OQ-SHARED, OQ-BF-OPEN, OQ-IF-OPEN => 4
  assert.equal(countBlockingOpenQuestions(nodeCenteredSpec), 4);

  // Purely node-centered spec with empty/omitted root context
  const onlyNodeBlocking: Record<string, unknown> = {
    business_flow: {
      nodes: [
        {
          id: 'bf-only',
          context: { questions: [{ id: 'OQ-NODE-1', blocking: true, uncertainty: 'Must decide' }] },
        },
      ],
    },
    implementation_flow: {
      nodes: [
        {
          id: 'if-only',
          context: { questions: [{ id: 'OQ-NODE-2', blocking: true, resolved: true, resolution: 'Done' }] },
        },
      ],
    },
  };
  assert.equal(countBlockingOpenQuestions(onlyNodeBlocking), 1);

  const specArtifact = {
    ...artifact('specification', 'spec-node-blocked', {
      status: 'draft',
      last_updated: '2026-12-12',
      ...onlyNodeBlocking,
    }),
    status: 'draft',
  };
  const lifecycles = buildSpecLifecycles([specArtifact]);
  assert.equal(lifecycles[0]?.blockingOpenQuestions, 1);
  assert.equal(lifecycles[0]?.stage, 'blocked');
});

test('buildTimelines projects forbiddenFiles and falls back cleanly on empty/omitted draft phase_index and task_index', () => {
  const spec = artifact('specification', 'spec-draft-idx');
  const draftPlan = artifact('root-plan', 'plan-draft-idx', {
    source_spec_id: 'spec-draft-idx',
    status: 'draft',
    phase_index: [],
  });
  const ph2 = artifact('phase', 'phase-2', { plan_id: 'plan-draft-idx', order: 2, task_index: [] });
  const ph1 = artifact('phase', 'phase-1', { plan_id: 'plan-draft-idx', order: 1 });
  const t2 = artifact('task', 'task-2', {
    plan_id: 'plan-draft-idx',
    phase_id: 'phase-1',
    order: 2,
    target_files: ['src/b.ts'],
    forbidden_files: ['work-bundle-main/scripts/orch.py'],
  });
  const t1 = artifact('task', 'task-1', {
    plan_id: 'plan-draft-idx',
    phase_id: 'phase-1',
    order: 1,
    target_files: ['src/a.ts'],
  });
  const tNoOrder = artifact('task', 'task-3', {
    plan_id: 'plan-draft-idx',
    phase_id: 'phase-2',
    target_files: ['src/c.ts'],
    forbidden_files: [],
  });

  const rows = [spec, draftPlan, ph2, ph1, t2, t1, tNoOrder];
  const graph = buildRelationships(rows, familyCatalog);
  assert.equal(graph.unresolved.length, 0);

  const timelines = buildTimelines(rows, graph.relationships);
  assert.equal(timelines.length, 1);
  assert.deepEqual(
    timelines[0].phases.map(p => p.id),
    ['phase-1', 'phase-2'],
  );
  assert.deepEqual(
    timelines[0].phases[0].tasks.map(t => t.id),
    ['task-1', 'task-2'],
  );
  assert.equal(timelines[0].phases[0].tasks[0].forbiddenFiles, undefined);
  assert.deepEqual(timelines[0].phases[0].tasks[1].forbiddenFiles, ['work-bundle-main/scripts/orch.py']);
  assert.equal(timelines[0].phases[1].tasks[0].order, 0);
  assert.deepEqual(timelines[0].phases[1].tasks[0].forbiddenFiles, []);

  // buildSpecLifecycles also orders tasks across phases cleanly when phase_index is empty
  const lifecycles = buildSpecLifecycles(rows);
  const lc = lifecycles.find(s => s.specificationId === 'spec-draft-idx');
  assert.ok(lc);
  assert.equal(lc.stageCounts.total, 3);
});

test('validateExecutionInventory remains cleanly compatible with phase_id-bearing bindings against execution-inventory-v2.schema.json', async () => {
  const toolkit = await toolkitRoot();
  const { catalog } = await loadCatalog(toolkit);
  const inventory = {
    schema_version: 2,
    workspace_id: 'wb-inv',
    repository_id: 'work-bundle-gui',
    observed_at: '2026-12-12T10:00:00Z',
    detail: 'owners',
    repository_git_common_dir: { state: 'known', value: '/tmp/repo/.git' },
    coverage: {
      runtime_records: { state: 'complete', reason: null },
      bindings: { state: 'complete', reason: null },
      owner_chains: { state: 'complete', reason: null },
      accepted_results: { state: 'complete', reason: null },
    },
    records: [
      {
        execution_id: 'exec-phase-bound',
        repository_id: 'work-bundle-gui',
        record_sources: ['binding'],
        kind: { state: 'known', value: 'worktree' },
        owner: { state: 'known', value: 'work-bundle' },
        lifecycle_status: { state: 'known', value: 'active' },
        checkout_path: '/tmp/worktree/work-bundle-gui',
        checkout_presence: { state: 'known', value: 'present' },
        recorded_identity: {
          source_repository: { state: 'known', value: 'work-bundle-gui' },
          git_common_dir: { state: 'known', value: '/tmp/repo/.git' },
          git_dir: { state: 'known', value: '/tmp/repo/.git/worktrees/exec-phase-bound' },
          branch_ref: { state: 'known', value: 'refs/heads/work/t6' },
          creation_head: { state: 'known', value: '46fb2cb02a29df8e5708c428be980eceb2f82a6b' },
        },
        observed_binding_count: 1,
        binding_coverage: { state: 'complete', reason: null },
        owner_chains: {
          items: [
            {
              outline: { state: 'known', value: null },
              specification: {
                state: 'known',
                value: {
                  type: 'specification',
                  id: 'spec-1',
                  state: 'active',
                  plan_id: null,
                  phase_id: null,
                  path: '.work-bundle/orchestration/spec/active/spec-1.spec.yaml',
                },
              },
              plan: {
                state: 'known',
                value: {
                  type: 'root-plan',
                  id: 'plan-1',
                  state: 'active',
                  plan_id: null,
                  phase_id: null,
                  path: '.work-bundle/orchestration/plan/active/plan-1.plan.yaml',
                },
              },
              phase: {
                state: 'known',
                value: {
                  type: 'phase',
                  id: 'phase-2',
                  state: 'active',
                  plan_id: 'plan-1',
                  phase_id: null,
                  path: '.work-bundle/orchestration/plan/active/plan-1/phase-2.phase.yaml',
                },
              },
              task: {
                state: 'known',
                value: {
                  type: 'task',
                  id: 'task-6',
                  state: 'active',
                  plan_id: 'plan-1',
                  phase_id: 'phase-2',
                  path: '.work-bundle/orchestration/plan/active/plan-1/phase-2/task-6.task.yaml',
                },
              },
              ownership: {
                state: 'known',
                value: {
                  state: 'active',
                  original_owner: 't6-gui',
                  current_owner: 't6-gui',
                  repair_owner: null,
                  rereview_owner: null,
                },
              },
              executor_results: {
                items: [
                  {
                    type: 'executor-result',
                    id: 'result-1',
                    state: 'active',
                    plan_id: 'plan-1',
                    phase_id: 'phase-2',
                    path: '.work-bundle/orchestration/result/executor/active/plan-1/task-6/result-1.executor-result.yaml',
                  },
                ],
                coverage: { state: 'complete', reason: null },
              },
              accepted_results: { items: [], coverage: { state: 'complete', reason: null } },
              activity_at: {
                state: 'known',
                value: {
                  at: '2026-12-12T10:00:00Z',
                  source: 'binding-transition',
                  binding_id: 'exec-phase-bound',
                  transition_id: 'tr-1',
                },
              },
            },
          ],
          coverage: { state: 'complete', reason: null },
        },
      },
    ],
    counts: {
      observed_records: 1,
      observed_missing: 0,
      observed_retired: 0,
      invalid_candidates: 0,
      coverage: { state: 'complete', reason: null },
    },
    diagnostics: [],
  };

  const validated = await validateExecutionInventory(
    inventory,
    {
      toolkit,
      workspaceRoot: toolkit,
      configRoot: toolkit,
      workspaceId: 'wb-inv',
      repositoryId: 'work-bundle-gui',
      catalog,
    },
    'owners',
  );
  assert.equal(validated.schema_version, 2);
  assert.equal(validated.records[0].owner_chains.items[0].task.state, 'known');
  if (validated.records[0].owner_chains.items[0].task.state === 'known') {
    assert.equal(validated.records[0].owner_chains.items[0].task.value.phase_id, 'phase-2');
  }
});

test('buildTimelines resolves alias-free accepted-task-result-v4 nested identity/knowledge and elapsed estimate alongside legacy v3/v2 fallback', () => {
  const spec = artifact('specification', 'spec-v4-acc');
  const p = artifact('root-plan', 'plan-v4-acc', { source_spec_id: 'spec-v4-acc', phase_index: [{ id: 'phase-1', order: 1 }] });
  const ph = artifact('phase', 'phase-1', {
    plan_id: 'plan-v4-acc',
    order: 1,
    task_index: [
      { id: 'task-v4', order: 1 },
      { id: 'task-v3', order: 2 },
      { id: 'task-v2', order: 3 },
    ],
  });
  const t4 = artifact('task', 'task-v4', { plan_id: 'plan-v4-acc', phase_id: 'phase-1', order: 1 });
  const t3 = artifact('task', 'task-v3', { plan_id: 'plan-v4-acc', phase_id: 'phase-1', order: 2 });
  const t2 = artifact('task', 'task-v2', { plan_id: 'plan-v4-acc', phase_id: 'phase-1', order: 3 });
  const accV4 = {
    ...artifact('accepted-task-result', 'accepted-v4', {
      plan_id: 'plan-v4-acc',
      task_id: 'task-v4',
      executor_result: { id: 'result-v4', sha256: 'e'.repeat(64) },
      implementation_review: null,
      product_identity: { kind: 'commit', sha256: '4'.repeat(64) },
      knowledge_disposition: { action: 'update', reason: 'Updated architecture note.' },
      started_at: '2026-12-13T10:00:00Z',
      accepted_at: '2026-12-13T10:00:30Z',
    }),
    schemaVersion: 4,
    contentRef: '4'.repeat(32),
  };
  const accV3 = {
    ...artifact('accepted-task-result', 'accepted-v3', {
      plan_id: 'plan-v4-acc',
      task_id: 'task-v3',
      executor_result: { id: 'result-v3', sha256: 'e'.repeat(64) },
      implementation_review: null,
      product_sha256: '3'.repeat(64),
      knowledge_action: 'none',
      started_at: '2026-12-13T10:00:00Z',
      accepted_at: '2026-12-13T10:00:15Z',
    }),
    schemaVersion: 3,
    contentRef: '3'.repeat(32),
  };
  const accV2 = {
    ...artifact('accepted-task-result', 'accepted-v2', {
      plan_id: 'plan-v4-acc',
      task_id: 'task-v2',
      executor_result: { id: 'result-v2', sha256: 'e'.repeat(64) },
      implementation_review: null,
      product_sha256: '2'.repeat(64),
      knowledge_action: 'none',
      started_at: '2026-12-13T10:00:00Z',
      accepted_at: '2026-12-13T10:00:10Z',
    }),
    schemaVersion: 2,
    contentRef: '2'.repeat(32),
  };
  const rows = [spec, p, ph, t4, t3, t2, accV4, accV3, accV2];
  const graph = buildRelationships(rows, familyCatalog);
  graph.relationships.push(
    { source: accV4.path, target: t4.path, field: 'task_id' },
    { source: accV3.path, target: t3.path, field: 'task_id' },
    { source: accV2.path, target: t2.path, field: 'task_id' },
  );

  const timelines = buildTimelines(rows, graph.relationships);
  const [resV4, resV3, resV2] = timelines[0]!.phases[0]!.tasks;
  assert.equal(resV4!.acceptedResult?.productSha256, '4'.repeat(64));
  assert.equal(resV4!.acceptedResult?.knowledgeAction, 'update');
  assert.equal(resV4!.elapsedEstimate?.state, 'available');
  assert.equal(resV4!.elapsedEstimate?.totalMs, 30000);

  assert.equal(resV3!.acceptedResult?.productSha256, '3'.repeat(64));
  assert.equal(resV3!.acceptedResult?.knowledgeAction, 'none');
  assert.equal(resV3!.elapsedEstimate?.state, 'available');
  assert.equal(resV3!.elapsedEstimate?.totalMs, 15000);

  assert.equal(resV2!.acceptedResult?.productSha256, '2'.repeat(64));
  assert.equal(resV2!.elapsedEstimate?.state, 'unavailable');
});

test('live orch.py plan-execution-status matches countBlockingOpenQuestions on mixed-case union dedup', async () => {
  const toolkit = await toolkitRoot();
  if (!existsSync(join(toolkit, PLAN_EXECUTION_STATUS_SCHEMA))) return;

  const f = await createTaskPlanIntegrationFixture();
  try {
    const specData: Record<string, unknown> = {
      ...specification('spec-oq-parity'),
      status: 'draft',
      context: {
        questions: [
          { id: 'OQ-MIXED-1', blocking: true, uncertainty: 'Root blocking question' },
          { id: 'OQ-DUP-ROOT', blocking: true, uncertainty: 'Duplicated in open_questions with lowercase ID' },
          { id: 'OQ-RESOLVED', blocking: true, status: 'resolved', resolution: 'Settled' },
          { id: 'OQ-NONBLOCK', blocking: false, uncertainty: 'Non-blocking note' },
        ],
      },
      open_questions: [
        { id: 'oq-dup-root', blocking: true, uncertainty: 'Lowercase duplicate of root context question' },
        { id: 'OQ-LEGACY-OPEN', uncertainty: 'Omitted blocking defaults to blocking' },
      ],
      business_flow: {
        nodes: [
          {
            id: 'bf-oq',
            context: {
              questions: [
                { id: 'oq-mixed-1', blocking: true, uncertainty: 'Lowercase duplicate in business_flow' },
                { id: 'OQ-FLOW-1', blocking: true, uncertainty: 'Unique business_flow blocking question' },
              ],
            },
          },
        ],
      },
      implementation_flow: {
        nodes: [
          {
            id: 'if-oq',
            context: {
              questions: [
                { id: 'oq-flow-1', blocking: true, uncertainty: 'Lowercase duplicate across flows' },
                { id: 'oq-flow-2', blocking: true, uncertainty: 'Unique implementation_flow blocking question' },
              ],
            },
          },
        ],
      },
    };

    const emptyCtxUnionSpec: Record<string, unknown> = {
      ...specification('spec-empty-ctx-union'),
      status: 'draft',
      context: {},
      open_questions: [
        { id: 'OQ-EMPTY-CTX-1', uncertainty: 'Root open_questions entry alongside empty context mapping' },
      ],
    };

    // Unique unresolved blocking IDs: OQ-MIXED-1, OQ-DUP-ROOT, OQ-LEGACY-OPEN, OQ-FLOW-1, OQ-FLOW-2 => 5
    const localCount = countBlockingOpenQuestions(specData);
    assert.equal(localCount, 5);
    const localEmptyCtxCount = countBlockingOpenQuestions(emptyCtxUnionSpec);
    assert.equal(localEmptyCtxCount, 1);

    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/spec/active/spec-oq-parity.spec.yaml'),
      specData,
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-oq-parity.plan.yaml'),
      plan('plan-oq-parity', 'spec-oq-parity'),
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-oq-parity/phase-1.phase.yaml'),
      phase('phase-1', 'plan-oq-parity', 1, ['task-1']),
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-oq-parity/phase-1/task-1.task.yaml'),
      task('task-1', 'plan-oq-parity', 'phase-1', 1),
    );

    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/spec/active/spec-empty-ctx-union.spec.yaml'),
      emptyCtxUnionSpec,
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-empty-ctx-union.plan.yaml'),
      plan('plan-empty-ctx-union', 'spec-empty-ctx-union'),
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-empty-ctx-union/phase-1.phase.yaml'),
      phase('phase-1', 'plan-empty-ctx-union', 1, ['task-1']),
    );
    await f.yaml(
      join(f.workspace, '.work-bundle/orchestration/plan/active/plan-empty-ctx-union/phase-1/task-1.task.yaml'),
      task('task-1', 'plan-empty-ctx-union', 'phase-1', 1),
    );

    const status = await readPlanExecutionStatus({
      toolkit: f.toolkit,
      workspaceRoot: f.workspace,
      configRoot: f.config,
      workspaceId: f.workspaceId,
    });
    assert.equal(status.state, 'available');
    const livePlan = status.plans.find(p => p.planId === 'plan-oq-parity');
    assert.ok(livePlan, 'expected live plan-oq-parity in plan-execution-status');
    assert.equal(livePlan.blockingOpenQuestions, localCount);
    assert.equal(livePlan.lifecycleStage, 'blocked');

    const liveEmptyCtxPlan = status.plans.find(p => p.planId === 'plan-empty-ctx-union');
    assert.ok(liveEmptyCtxPlan, 'expected live plan-empty-ctx-union in plan-execution-status');
    assert.equal(liveEmptyCtxPlan.blockingOpenQuestions, localEmptyCtxCount);
    assert.equal(liveEmptyCtxPlan.lifecycleStage, 'blocked');

    const specArt = { ...artifact('specification', 'spec-oq-parity', specData), status: 'draft' };
    const emptyCtxArt = { ...artifact('specification', 'spec-empty-ctx-union', emptyCtxUnionSpec), status: 'draft' };
    const lifecycles = buildSpecLifecycles([specArt, emptyCtxArt], [], { executionStatus: status });
    const byId = new Map(lifecycles.map(s => [s.specificationId, s]));
    assert.equal(byId.get('spec-oq-parity')?.blockingOpenQuestions, 5);
    assert.equal(byId.get('spec-oq-parity')?.stage, 'blocked');
    assert.equal(byId.get('spec-empty-ctx-union')?.blockingOpenQuestions, 1);
    assert.equal(byId.get('spec-empty-ctx-union')?.stage, 'blocked');
  } finally {
    await f.clean();
  }
});

test('buildSpecLifecycles trusts non-superseded statusPlan.blockingOpenQuestions directly and preserves superseded fallback', () => {
  const specActive = {
    ...artifact('specification', 'spec-trust', {
      status: 'verified',
      last_updated: '2026-12-14',
      context: {
        questions: [
          { id: 'OQ-1', blocking: true },
          { id: 'OQ-2', blocking: true },
          { id: 'OQ-3', blocking: true },
        ],
      },
    }),
    status: 'verified',
  };
  const specSupersededPlan = {
    ...artifact('specification', 'spec-sup-plan', {
      status: 'draft',
      last_updated: '2026-12-14',
      context: {
        questions: [
          { id: 'OQ-A', blocking: true },
          { id: 'OQ-B', blocking: true },
        ],
      },
    }),
    status: 'draft',
  };

  const executionStatus: PlanExecutionStatusSnapshot = {
    state: 'available',
    observedAt: '2026-12-14T06:00:00Z',
    plans: [
      {
        planId: 'plan-trust',
        state: 'active',
        planStatus: 'verified',
        sourceSpecId: 'spec-trust',
        specStatus: 'verified',
        specState: 'active',
        lifecycleStage: 'executing',
        blockingOpenQuestions: 0,
        stageCounts: { total: 2, planned: 1, inProgress: 1, completed: 0, blocked: 0, accepted: 0 },
        activePhaseId: 'phase-1',
        activeTaskId: 'task-1',
        bindings: [],
        amendmentDivergence: false,
      },
      {
        planId: 'plan-superseded',
        state: 'archived',
        planStatus: 'superseded',
        sourceSpecId: 'spec-sup-plan',
        specStatus: 'draft',
        specState: 'active',
        lifecycleStage: 'archived',
        blockingOpenQuestions: 0,
        stageCounts: { total: 1, planned: 1, inProgress: 0, completed: 0, blocked: 0, accepted: 0 },
        activePhaseId: null,
        activeTaskId: null,
        bindings: [],
        amendmentDivergence: null,
      },
    ],
    diagnostics: [],
  };

  const lifecycles = buildSpecLifecycles([specActive, specSupersededPlan], [], {
    executionStatus,
    blockingQuestionsByPath: new Map([
      [specActive.path, 3],
      [specSupersededPlan.path, 2],
    ]),
  });
  const byId = new Map(lifecycles.map(s => [s.specificationId, s]));

  // Active plan trusts statusPlan.blockingOpenQuestions (0) without Math.max inflation from baseBlocking (3)
  assert.equal(byId.get('spec-trust')?.blockingOpenQuestions, 0);
  assert.equal(byId.get('spec-trust')?.stage, 'executing');

  // Superseded plan falls back to baseBlocking (2) on the active spec
  assert.equal(byId.get('spec-sup-plan')?.blockingOpenQuestions, 2);
  assert.equal(byId.get('spec-sup-plan')?.stage, 'blocked');
});

test('buildWorkspaceAttention emits natural singular/plural attention reasons with zero (s) phrasing', () => {
  const base = {
    family: 'specification' as const,
    specStatus: 'draft',
    specLifecycle: 'active',
    planId: 'plan-1',
    planStatus: 'verified',
    activePhaseId: null,
    activeTaskId: null,
    blockedTaskIds: [],
    reviewTaskIds: [],
    bindings: [],
    activeOwner: null,
    amendmentDivergence: false,
    lastUpdated: '2026-12-14',
    source: 'execution-status' as const,
  };

  const attention = buildWorkspaceAttention({
    basis: 'detail',
    lifecycles: [
      {
        ...base,
        specificationId: 'spec-1q-1b',
        specificationPath: 'spec/1q-1b',
        title: '1Q 1B',
        stage: 'blocked',
        blockingOpenQuestions: 1,
        stageCounts: { total: 2, planned: 1, inProgress: 0, completed: 0, blocked: 1, accepted: 0 },
      },
      {
        ...base,
        specificationId: 'spec-2q-3b',
        specificationPath: 'spec/2q-3b',
        title: '2Q 3B',
        stage: 'blocked',
        blockingOpenQuestions: 2,
        stageCounts: { total: 4, planned: 1, inProgress: 0, completed: 0, blocked: 3, accepted: 0 },
      },
      {
        ...base,
        specificationId: 'spec-1q',
        specificationPath: 'spec/1q',
        title: '1Q',
        stage: 'blocked',
        blockingOpenQuestions: 1,
        stageCounts: { total: 1, planned: 1, inProgress: 0, completed: 0, blocked: 0, accepted: 0 },
      },
      {
        ...base,
        specificationId: 'spec-2q',
        specificationPath: 'spec/2q',
        title: '2Q',
        stage: 'blocked',
        blockingOpenQuestions: 2,
        stageCounts: { total: 1, planned: 1, inProgress: 0, completed: 0, blocked: 0, accepted: 0 },
      },
      {
        ...base,
        specificationId: 'spec-1b',
        specificationPath: 'spec/1b',
        title: '1B',
        stage: 'blocked',
        blockingOpenQuestions: 0,
        stageCounts: { total: 2, planned: 1, inProgress: 0, completed: 0, blocked: 1, accepted: 0 },
      },
      {
        ...base,
        specificationId: 'spec-2b',
        specificationPath: 'spec/2b',
        title: '2B',
        stage: 'blocked',
        blockingOpenQuestions: 0,
        stageCounts: { total: 2, planned: 0, inProgress: 0, completed: 0, blocked: 2, accepted: 0 },
      },
      {
        ...base,
        specificationId: 'spec-1rev',
        specificationPath: 'spec/1rev',
        title: '1Rev',
        stage: 'reviewing',
        blockingOpenQuestions: 0,
        stageCounts: { total: 2, planned: 0, inProgress: 0, completed: 1, blocked: 0, accepted: 1 },
      },
      {
        ...base,
        specificationId: 'spec-2rev',
        specificationPath: 'spec/2rev',
        title: '2Rev',
        stage: 'reviewing',
        blockingOpenQuestions: 0,
        stageCounts: { total: 2, planned: 0, inProgress: 0, completed: 2, blocked: 0, accepted: 0 },
      },
    ],
  });

  const reasonById = new Map(attention.items.map(i => [i.id, i.reason]));
  assert.equal(reasonById.get('spec-1q-1b'), '1 blocking open question and 1 blocked task');
  assert.equal(reasonById.get('spec-2q-3b'), '2 blocking open questions and 3 blocked tasks');
  assert.equal(reasonById.get('spec-1q'), '1 blocking open question');
  assert.equal(reasonById.get('spec-2q'), '2 blocking open questions');
  assert.equal(reasonById.get('spec-1b'), '1 blocked task');
  assert.equal(reasonById.get('spec-2b'), '2 blocked tasks');
  assert.equal(reasonById.get('spec-1rev'), '1 task awaiting review/acceptance');
  assert.equal(reasonById.get('spec-2rev'), '2 tasks awaiting review/acceptance');
  for (const item of attention.items) {
    assert.equal(item.reason.includes('(s)'), false, `unexpected (s) in ${item.reason}`);
  }
});

test('formatBindingSummary humanizes ownershipState, checkout presence, and lifecycle status', () => {
  assert.equal(formatBindingSummary(null), null);
  assert.equal(formatBindingSummary(undefined), null);
  assert.equal(
    formatBindingSummary({
      taskId: 'task-1',
      executionId: 'exec-1',
      repositoryId: 'work-bundle-gui',
      ownershipState: 'active',
      currentOwner: 'gui-backend',
      checkoutPresence: 'present',
      lifecycleStatus: 'active',
    }),
    'Active · work-bundle-gui · gui-backend · checkout present',
  );
  assert.equal(
    formatBindingSummary({
      taskId: 'task-2',
      executionId: 'exec-2',
      repositoryId: 'work-bundle-main',
      ownershipState: 'repair_owned',
      currentOwner: 'worker-repair',
      checkoutPresence: 'missing',
      lifecycleStatus: 'retired',
    }),
    'Repair owned · work-bundle-main · worker-repair · checkout missing · retired',
  );
  assert.equal(
    formatBindingSummary({
      taskId: 'task-3',
      executionId: 'exec-3',
      repositoryId: 'work-bundle-gui',
      ownershipState: 'rereview_owned',
      currentOwner: null,
      checkoutPresence: 'unknown',
      lifecycleStatus: 'integrated',
    }),
    'Rereview owned · work-bundle-gui · integrated',
  );
});
