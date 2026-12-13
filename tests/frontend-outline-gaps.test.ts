import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Artifact, Workspace} from '../shared/contracts.ts';
import {countBlockingOpenQuestions} from '../server/execution-status.ts';
import {OutlineFlow} from '../src/components/flows/OutlineFlow.tsx';
import {SemanticFlowDetail} from '../src/components/flows/SemanticFlowDetail.tsx';
import {StructuredYamlView} from '../src/components/StructuredYamlView.tsx';
import {
  SpecificationExplorerView,
  extractQuestions,
} from '../src/components/workspace/SpecificationExplorer.tsx';
import {
  buildOutlineFlowModel,
  outlineFlowNodeCount,
} from '../src/specFlowModel.ts';
import {initialSelection} from '../src/state.ts';

function buildOutlineV3Fixture(): Artifact {
  return {
    id: 'outline-20261204-eimcp-unified',
    family: 'outline-specification',
    artifactType: 'outline-specification',
    title: 'Unified Agent Tooling Architecture',
    schemaVersion: 3,
    status: 'draft',
    lifecycle: 'active',
    path: '.work-bundle/orchestration/outline/active/outline-20261204-eimcp-unified.outline.yaml',
    contentRef: 'a'.repeat(32),
    data: {
      artifact_type: 'outline-specification',
      schema_version: 3,
      id: 'outline-20261204-eimcp-unified',
      project: 'work-bundle',
      title: 'Unified Agent Tooling Architecture',
      purpose: 'Unify external MCP and built-in app agent tooling under one Shared Capability Core.',
      status: 'draft',
      date_created: '2026-12-04',
      last_updated: '2026-12-04',
      repository_ids: ['everything-is-mcp'],
      source_knowledge: [
        {
          path: '.work-bundle/knowledge/notes/patterns/eimcp.md',
          constraint: 'External MCP and built-in agents share one capability spirit without ceremony.',
        },
      ],
      outcomes: [
        {id: 'OUT-taxonomy', statement: 'Establish one universal Ability Catalog Taxonomy.'},
        {id: 'OUT-visual-ui', statement: 'Consolidate frontend visual perception and spotlighting.'},
      ],
      boundaries: [
        {id: 'CON-agnostic', statement: 'Core patterns stay programming-language-agnostic.'},
      ],
      business_flow_outline: [
        {
          id: 'FLOW-01-delivery',
          title: 'Unified capability delivery',
          kind: 'primary',
          summary: 'Classify capabilities, mount integration topology, and execute visual tools.',
          steps: [
            'Classify capabilities in Shared Capability Core',
            'Bind deployment proxy or desktop core',
            'Execute visual perception and spotlighting',
          ],
          stage_ids: ['stage-1', 'stage-2'],
        },
        {
          id: 'FLOW-02-failure',
          title: 'Prompt injection containment',
          kind: 'failure',
          summary: 'Fence untrusted DOM and RAG text from privileged writes.',
          steps: [
            'Fence untrusted tool output',
            'Reject unauthorized write at local schema boundary',
          ],
          stage_ids: ['stage-2'],
        },
      ],
      modules: [
        {
          id: 'MOD-core',
          title: 'Ability Catalog Core',
          responsibility: 'Define functional ability catalogs and privilege tiers.',
          owns: ['Ability catalog taxonomy', 'Shared capability declaration'],
          excludes: ['Browser screenshot capture'],
          repository_id: 'everything-is-mcp',
        },
        {
          id: 'MOD-visual',
          title: 'Frontend Visual Protocol',
          responsibility: 'Provide hybrid ARIA + Screenshot perception and spotlighting.',
          owns: ['ARIA projection', 'Semantic target spotlight'],
          excludes: ['Persistent knowledge storage'],
          repository_id: 'everything-is-mcp',
        },
      ],
      contracts: [
        {
          id: 'CTR-ability-catalog',
          kind: 'taxonomy-contract',
          owner_stage_id: 'stage-1',
          consumer_stage_ids: ['stage-2'],
          producer_module_id: 'MOD-core',
          consumer_module_ids: ['MOD-visual'],
          statement: 'Functional ability catalogs and privilege non-escalation rules.',
          source_ids: ['OUT-taxonomy', 'CON-agnostic'],
        },
      ],
      allocated_rules: ['pattern-first-composition', 'orch-open-questions'],
      allocated_skills: ['orch-design-architecture', 'human-oriented-expression'],
      open_questions: [
        {
          id: 'OUT-OQ-1',
          uncertainty: 'Should everything-is-mcp expand its charter to cover built-in agent patterns?',
          scope: 'stage-1, stage-2 (MOD-core)',
          source: 'Architecture outline review',
          blocking: true,
          required_resolution: 'Choose unified repository charter vs deferred standalone repo.',
          status: 'open',
          advised_options: [
            {
              id: 'A',
              label: 'Expand EIMCP charter',
              tendency: 'fundamental',
              summary: 'Keep one unified toolkit covering both external MCP and built-in agent tools.',
              tradeoffs: 'Entry docs must state dual-surface scope upfront.',
              recommended: true,
            },
            {
              id: 'B',
              label: 'Defer built-in patterns',
              tendency: 'conservative-deferral',
              summary: 'Restrict EIMCP to Stage 1 only.',
              tradeoffs: 'Splits shared patterns across two repos.',
            },
          ],
        },
        {
          id: 'OUT-OQ-2',
          uncertainty: 'Sequence cleanly after sibling interactive-tab spec?',
          scope: 'stage-1',
          source: 'Sibling coordination',
          blocking: false,
          required_resolution: 'Confirm branch base.',
          status: 'resolved',
          resolution: 'Sibling spec already landed on wb-eimcp.',
          advised_options: ['Base directly on landed commit'],
        },
      ],
      stages: [
        {
          id: 'stage-1',
          title: 'Ability Catalog Taxonomy',
          intended_outcome: 'Refine EIMCP skills around functional ability catalogs.',
          source_ids: ['OUT-taxonomy', 'CON-agnostic'],
          disposition: 'proposed',
          specification_id: 'spec-20261204-eimcp-ability-catalog-taxonomy',
          closure: null,
          reason: null,
          execution_path: null,
          produces_contract_ids: ['CTR-ability-catalog'],
          consumes_contract_ids: [],
          allocated_rules: ['pattern-first-composition'],
          allocated_skills: ['orch-design-architecture'],
        },
        {
          id: 'stage-2',
          title: 'Frontend Visual Protocol',
          intended_outcome: 'Standardize ARIA + Screenshot/SoM perception and spotlighting.',
          source_ids: ['OUT-visual-ui', 'CON-agnostic'],
          disposition: 'proposed',
          specification_id: null,
          closure: null,
          reason: null,
          execution_path: null,
          produces_contract_ids: [],
          consumes_contract_ids: ['CTR-ability-catalog'],
          allocated_rules: ['orch-open-questions'],
        },
      ],
      completion: {state: 'open', summary: null},
    },
    references: [],
  };
}

function buildWorkspaceWithOutline(outline: Artifact): Workspace {
  return {
    id: 'wb-outline-test',
    slug: 'work-bundle',
    available: true,
    metadata: {
      workspace: {id: 'wb-outline-test', name: 'work-bundle'},
      source_repositories: [{id: 'everything-is-mcp'}],
    },
    repositories: [],
    specifications: [outline],
    artifacts: [outline],
    relationships: [],
    unresolved: [],
    timelines: [],
    notes: [],
    rules: [],
    counts: {specifications: 1, notes: 0, rules: 0, credentials: 0},
    specificationCounts: null,
    latestSpec: outline,
    latestCommit: null,
    activity: [],
    credentials: {state: 'unavailable', reason: 'not configured', entries: []},
    diagnostics: [],
    specLifecycles: [],
  };
}

test('outline-specification-v3 open_questions count blocking questions and render in Open Questions tab with tendencies', () => {
  const outline = buildOutlineV3Fixture();
  assert.equal(countBlockingOpenQuestions(outline.data), 1);

  const extracted = extractQuestions(outline);
  assert.deepEqual(
    extracted.map(q => q.id),
    ['OUT-OQ-1', 'OUT-OQ-2'],
  );

  const workspace = buildWorkspaceWithOutline(outline);
  const selection = {
    ...initialSelection,
    workspaceId: workspace.id,
    view: 'workspace' as const,
    workspaceView: 'specifications' as const,
    specificationId: outline.id,
    specificationPath: outline.path,
    specificationFamily: outline.family,
  };
  const html = renderToStaticMarkup(
    createElement(SpecificationExplorerView, {
      workspace,
      selection,
      navigate: () => {},
      onRead: () => {},
      activeTab: 'questions',
    }),
  );

  assert.match(html, /OUT-OQ-1/);
  assert.match(html, /OUT-OQ-2/);
  assert.match(html, /Expand EIMCP charter/);
  assert.match(html, /Fundamental/i);
  assert.match(html, /Conservative deferral/i);
  assert.match(html, /1 blocking/);
  assert.doesNotMatch(html, /No open questions recorded/);
  assert.doesNotMatch(html, /<span class="chip mono">A<\/span>/);

  const rawHtml = renderToStaticMarkup(
    createElement(StructuredYamlView, {data: outline.data, family: 'outline-specification-v3'}),
  );
  assert.match(rawHtml, /Open Questions/);
  assert.match(rawHtml, /OUT-OQ-1/);
});

test('buildOutlineFlowModel projects stages, modules, contracts, business flows, and scoped open questions', () => {
  const outline = buildOutlineV3Fixture();
  const model = buildOutlineFlowModel('wb-outline-test', outline);

  assert.equal(outlineFlowNodeCount(outline), 6);
  assert.deepEqual(
    model.availableViews.map(v => v.id),
    ['stages', 'modules', 'flows'],
  );

  // Stages & Contracts view
  const stagesView = model.views.stages!;
  assert.deepEqual(
    stagesView.projection.nodes.map(n => n.id),
    ['stage-1', 'stage-2'],
  );
  assert.equal(stagesView.projection.relations.length, 1);
  assert.equal(stagesView.projection.relations[0]!.source_id, 'stage-1');
  assert.equal(stagesView.projection.relations[0]!.target_id, 'stage-2');
  assert.match(stagesView.projection.relations[0]!.label ?? '', /CTR-ability-catalog/);

  const stage1Attrs = stagesView.attributesByNodeId.get('stage-1')!;
  assert.equal(stage1Attrs.outlineMeta?.kind, 'stage');
  assert.equal(stage1Attrs.outlineMeta?.specificationId, 'spec-20261204-eimcp-ability-catalog-taxonomy');
  assert.deepEqual(
    stage1Attrs.obligations.map(o => o.id),
    ['OUT-taxonomy', 'CON-agnostic'],
  );
  assert.deepEqual(
    stage1Attrs.questions.map(q => q.id),
    ['OUT-OQ-1', 'OUT-OQ-2'],
  );

  // Modules & Contracts view
  const modulesView = model.views.modules!;
  assert.deepEqual(
    modulesView.projection.nodes.map(n => n.id),
    ['MOD-core', 'MOD-visual'],
  );
  assert.equal(modulesView.projection.relations.length, 1);
  assert.equal(modulesView.projection.relations[0]!.source_id, 'MOD-core');
  assert.equal(modulesView.projection.relations[0]!.target_id, 'MOD-visual');
  const modCoreAttrs = modulesView.attributesByNodeId.get('MOD-core')!;
  assert.equal(modCoreAttrs.outlineMeta?.kind, 'module');
  assert.deepEqual(modCoreAttrs.outlineMeta?.owns, ['Ability catalog taxonomy', 'Shared capability declaration']);

  // Business Flows view
  const flowsView = model.views.flows!;
  assert.equal(flowsView.flows.length, 2);
  assert.ok(flowsView.projection.nodes.some(n => n.id === 'FLOW-01-delivery'));
  assert.ok(flowsView.projection.nodes.some(n => n.id === 'FLOW-02-failure'));
  assert.ok(flowsView.projection.relations.length >= 5);
});

test('SpecificationExplorer renders OutlineFlow in Flowchart tab with count badge and inspector details', () => {
  const outline = buildOutlineV3Fixture();
  const workspace = buildWorkspaceWithOutline(outline);
  const selection = {
    ...initialSelection,
    workspaceId: workspace.id,
    view: 'workspace' as const,
    workspaceView: 'specifications' as const,
    specificationId: outline.id,
    specificationPath: outline.path,
    specificationFamily: outline.family,
    nodeId: 'stage-1',
  };

  const html = renderToStaticMarkup(
    createElement(SpecificationExplorerView, {
      workspace,
      selection,
      navigate: () => {},
      onRead: () => {},
      activeTab: 'flows',
    }),
  );

  assert.match(html, /Stages &amp; Contracts/);
  assert.match(html, /Modules &amp; Contracts/);
  assert.match(html, /Business Flows/);
  assert.match(html, /Ability Catalog Taxonomy/);
  assert.match(html, /CTR-ability-catalog/);
  assert.doesNotMatch(html, /No semantic flow graph/);

  const model = buildOutlineFlowModel(workspace.id, outline);
  const detailHtml = renderToStaticMarkup(
    createElement(SemanticFlowDetail, {
      projection: model.views.stages!.detailProjections.get('stage-1')!,
      references: [],
      attributes: model.views.stages!.attributesByNodeId.get('stage-1'),
      canBrowseChildren: false,
      onTasks: () => {},
      onTask: () => {},
      onFollow: () => {},
      onBrowse: () => {},
      onSelect: () => {},
      onView: () => {},
      onEntity: () => {},
    }),
  );
  assert.match(detailHtml, /spec-20261204-eimcp-ability-catalog-taxonomy/);
  assert.match(detailHtml, /pattern-first-composition/);
  assert.match(detailHtml, /OUT-OQ-1/);
  assert.doesNotMatch(detailHtml, /Related work/);
});

test('OutlineFlow gracefully renders minimal stage-only outline with sequential edges', () => {
  const minimal: Artifact = {
    ...buildOutlineV3Fixture(),
    data: {
      artifact_type: 'outline-specification',
      schema_version: 3,
      id: 'outline-minimal',
      project: 'work-bundle',
      title: 'Minimal Outline',
      purpose: 'Two sequential stages without modules or contracts.',
      status: 'draft',
      date_created: '2026-12-04',
      last_updated: '2026-12-04',
      source_knowledge: [],
      outcomes: [{id: 'OUT-1', statement: 'Outcome 1'}],
      boundaries: [],
      stages: [
        {
          id: 'stage-1',
          title: 'First Stage',
          intended_outcome: 'Deliver step 1',
          source_ids: ['OUT-1'],
          disposition: 'proposed',
          specification_id: null,
          closure: null,
          reason: null,
          execution_path: null,
        },
        {
          id: 'stage-2',
          title: 'Second Stage',
          intended_outcome: 'Deliver step 2',
          source_ids: ['OUT-1'],
          disposition: 'proposed',
          specification_id: null,
          closure: null,
          reason: null,
          execution_path: null,
        },
      ],
      completion: {state: 'open', summary: null},
    },
  };

  const model = buildOutlineFlowModel('wb-outline-test', minimal);
  assert.deepEqual(
    model.availableViews.map(v => v.id),
    ['stages'],
  );
  assert.equal(model.views.stages!.projection.relations.length, 1);
  assert.equal(model.views.stages!.projection.relations[0]!.source_id, 'stage-1');
  assert.equal(model.views.stages!.projection.relations[0]!.target_id, 'stage-2');

  const html = renderToStaticMarkup(
    createElement(OutlineFlow, {
      workspaceId: 'wb-outline-test',
      outline: minimal,
      selection: initialSelection,
      navigate: () => {},
    }),
  );
  assert.match(html, /First Stage/);
  assert.match(html, /Second Stage/);
});

test('outline-specification-v4 projects stages[].task_plan_id into OutlineNodeMeta, SemanticFlowDetail, and OutlineFlow while sorting open_questions naturally', () => {
  const directTaskPlan: Artifact = {
    id: 'task-plan-20261213-direct',
    family: 'task-plan',
    artifactType: 'task-plan',
    title: 'Direct Stage Task Plan',
    schemaVersion: 3,
    status: 'active',
    lifecycle: 'active',
    path: '.work-bundle/orchestration/plan/active/task-plan-20261213-direct.task-plan.yaml',
    contentRef: 'b'.repeat(32),
    data: {
      artifact_type: 'task-plan',
      schema_version: 3,
      id: 'task-plan-20261213-direct',
      project: 'work-bundle',
      title: 'Direct Stage Task Plan',
      source_spec_id: null,
      status: 'active',
      date_created: '2026-12-13',
      last_updated: '2026-12-13',
      outcome: null,
      goal: 'Deliver direct lightweight stage.',
      methodology: {method: 'direct', capabilities: ['tests']},
      scope: {read: ['src/'], write: ['src/a.ts'], effects: []},
      steps: [{id: 'step-1', summary: 'Deliver change.'}],
      essential_checks: ['pnpm run typecheck'],
    },
    references: [],
  };

  const outlineV4: Artifact = {
    ...buildOutlineV3Fixture(),
    id: 'outline-20261213-v4-direct',
    schemaVersion: 4,
    path: '.work-bundle/orchestration/outline/active/outline-20261213-v4-direct.outline.yaml',
    data: {
      ...buildOutlineV3Fixture().data,
      schema_version: 4,
      id: 'outline-20261213-v4-direct',
      open_questions: [
        {
          id: 'OUT-OQ-10',
          uncertainty: 'Tenth outline question?',
          scope: 'stage-direct',
          blocking: false,
          status: 'open',
        },
        {
          uncertainty: 'Unnumbered outline question?',
          scope: 'stage-direct',
          blocking: false,
          status: 'open',
        },
        {
          id: 'OUT-OQ-2',
          uncertainty: 'Second outline question?',
          scope: 'stage-direct',
          blocking: true,
          status: 'open',
        },
        {
          id: 'OUT-OQ-1',
          uncertainty: 'First outline question?',
          scope: 'stage-direct',
          blocking: true,
          status: 'open',
        },
      ],
      stages: [
        {
          id: 'stage-direct',
          title: 'Direct Lightweight Stage',
          intended_outcome: 'Deliver bounded work via direct task_plan_id.',
          source_ids: ['OUT-taxonomy'],
          disposition: 'selected',
          specification_id: null,
          task_plan_id: directTaskPlan.id,
          execution_path: 'lightweight',
          closure: null,
          reason: null,
        },
      ],
    },
  };

  const model = buildOutlineFlowModel('wb-outline-test', outlineV4);
  const stageAttrs = model.views.stages!.attributesByNodeId.get('stage-direct')!;
  assert.equal(stageAttrs.outlineMeta?.kind, 'stage');
  assert.equal(stageAttrs.outlineMeta?.specificationId, null);
  assert.equal(stageAttrs.outlineMeta?.taskPlanId, directTaskPlan.id);
  assert.deepEqual(
    stageAttrs.questions.map(q => q.id ?? null),
    ['OUT-OQ-1', 'OUT-OQ-2', 'OUT-OQ-10', null],
  );
  assert.deepEqual(
    extractQuestions(outlineV4).map(q => q.id ?? null),
    ['OUT-OQ-1', 'OUT-OQ-2', 'OUT-OQ-10', null],
  );

  // SemanticFlowDetail renders clickable Linked task plan button when onOpenTaskPlan is wired
  const detailWithHandler = renderToStaticMarkup(
    createElement(SemanticFlowDetail, {
      projection: model.views.stages!.detailProjections.get('stage-direct')!,
      references: [],
      attributes: stageAttrs,
      canBrowseChildren: false,
      onTasks: () => {},
      onTask: () => {},
      onFollow: () => {},
      onBrowse: () => {},
      onSelect: () => {},
      onView: () => {},
      onEntity: () => {},
      onOpenTaskPlan: () => {},
    }),
  );
  assert.match(detailWithHandler, /Linked task plan/);
  assert.match(detailWithHandler, /class="link-button mono"[^>]*>task-plan-20261213-direct<\/button>/);

  // SpecificationExplorerView wires onOpenTaskPlan into OutlineFlow and renders the linked task plan
  const workspace: Workspace = {
    ...buildWorkspaceWithOutline(outlineV4),
    artifacts: [outlineV4, directTaskPlan],
    relationships: [
      {source: outlineV4.path, target: directTaskPlan.path, field: 'stages.task_plan_id'},
    ],
  };
  const explorerHtml = renderToStaticMarkup(
    createElement(SpecificationExplorerView, {
      workspace,
      selection: {
        ...initialSelection,
        workspaceId: workspace.id,
        view: 'workspace',
        operation: 'specifications',
        specificationId: outlineV4.id,
        specificationPath: outlineV4.path,
        specificationFamily: outlineV4.family,
        nodeId: 'stage-direct',
      },
      navigate: () => {},
      onRead: () => {},
      activeTab: 'flows',
    }),
  );
  assert.match(explorerHtml, /Direct Lightweight Stage/);
  assert.match(explorerHtml, /Linked task plan/);
  assert.match(explorerHtml, /task-plan-20261213-direct/);
});
