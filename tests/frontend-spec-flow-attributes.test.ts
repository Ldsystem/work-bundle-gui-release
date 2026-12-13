import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Artifact, Workspace} from '../shared/contracts.ts';
import type {FlowProjection} from '../shared/semantic-flows.ts';
import {SemanticFlow} from '../src/components/flows/SemanticFlow.tsx';
import {SemanticFlowDetail} from '../src/components/flows/SemanticFlowDetail.tsx';
import {TaskPlanFlow} from '../src/components/flows/TaskPlanFlow.tsx';
import {SpecificationExplorer} from '../src/components/workspace/SpecificationExplorer.tsx';
import {FLOW_GEOMETRY, layoutSemanticFlow} from '../src/semanticFlowLayout.ts';
import {
  OPTION_TENDENCY_META,
  buildSpecAttributeIndex,
  buildSpecFlowProjection,
  buildTaskPlanFlowModel,
  normalizeAdvisedOptions,
  resolveProjectionNodeAttributes,
} from '../src/specFlowModel.ts';
import {initialSelection} from '../src/state.ts';

function buildRichSpecArtifact(): Artifact {
  return {
    id: 'spec-flow-attrs',
    family: 'specification',
    artifactType: 'specification',
    title: 'Provider-agnostic Agent Coach Flow',
    schemaVersion: 2,
    status: 'verified',
    lifecycle: 'active',
    path: '.work-bundle/orchestration/spec/active/spec-flow-attrs.spec.yaml',
    contentRef: 'a'.repeat(32),
    data: {
      artifact_type: 'specification',
      schema_version: 2,
      id: 'spec-flow-attrs',
      title: 'Provider-agnostic Agent Coach Flow',
      purpose: 'Render spec and lightweight plan flowcharts with node-local attributes.',
      initial_user_purpose: 'Attach requirements, decisions, and authority directly to flow nodes.',
      status: 'verified',
      date_created: '2026-11-22',
      last_updated: '2026-11-22',
      repository_ids: ['desktop-translator-main'],
      source_knowledge: [
        {
          id: 'AUTH-001',
          path: '.work-bundle/knowledge/notes/keyring.md',
          constraint: 'Store agent API keys strictly inside the OS keyring vault.',
        },
        {
          id: 'AUTH-UNLINKED',
          path: '.work-bundle/knowledge/notes/unlinked.md',
          constraint: 'Unattached policy note.',
        },
      ],
      obligations: [
        {id: 'REQ-001', kind: 'requirement', text: 'Configure BYOK provider adapter and model.'},
        {id: 'CON-001', kind: 'constraint', text: 'Never persist API keys in SQLite or WebView state.'},
        {id: 'REQ-002', kind: 'requirement', text: 'Support tool AST dispatch across providers.'},
        {id: 'REQ-UNLINKED', kind: 'requirement', text: 'Spec-wide rule not bound to a specific node.'},
      ],
      context: {
        decisions: [
          {
            id: 'DEC-001',
            title: 'Keyring-backed BYOK credential custody',
            rationale: 'Keeps secrets out of WebView memory.',
            obligation_ids: ['REQ-001', 'CON-001'],
          },
          {
            id: 'DEC-002',
            title: 'Unified AgentToolAst lowering',
            rationale: 'Prevents per-adapter drift.',
            obligation_ids: ['REQ-002'],
          },
          {
            id: 'DEC-UNLINKED',
            title: 'Unattached architectural note',
            rationale: 'Recorded at spec root only.',
          },
        ],
        questions: [
          {
            id: 'OQ-1',
            uncertainty: 'Should fallback wait for timeout?',
            scope: 'Applies to REQ-001 timeout policy.',
            source: 'Review',
            blocking: true,
            required_resolution: 'Confirm 15s default timeout.',
            advised_options: ['Use 15s default'],
          },
        ],
      },
      business_flow: {
        source_basis: {
          kind: 'authored',
          availability: 'available',
          summary: 'Coach configuration and tool dispatch flows.',
          repository_ids: ['desktop-translator-main'],
        },
        nodes: [
          {
            id: 'bf-configure',
            kind: 'capability',
            title: 'Configure BYOK adapter',
            summary: 'Select provider, model, and OS keyring credentials.',
            repository_ids: ['desktop-translator-main'],
            obligation_ids: ['REQ-001', 'CON-001', 'AUTH-001'],
            outputs: [{id: 'out-cfg', description: 'Validated adapter config', obligation_ids: ['REQ-001']}],
          },
          {
            id: 'bf-dispatch',
            kind: 'capability',
            title: 'Dispatch AgentToolAst',
            summary: 'Invoke neutral tools across adapters.',
            repository_ids: ['desktop-translator-main'],
            obligation_ids: ['REQ-002'],
            inputs: [{description: 'Validated adapter config', from: {node_id: 'bf-configure', output_id: 'out-cfg'}}],
          },
        ],
        relations: [
          {id: 'rel-1', source_id: 'bf-configure', target_id: 'bf-dispatch', kind: 'enables', label: 'initializes'},
        ],
        observations: [
          {
            id: 'obs-1',
            targets: [{kind: 'node', ids: ['bf-configure']}],
            statement: 'Settings currently only store translation API key.',
            basis: {
              kind: 'implementation',
              availability: 'available',
              summary: 'Inspected UserSettings v2.',
              repository_ids: ['desktop-translator-main'],
            },
          },
        ],
        gaps: [
          {
            id: 'gap-cfg',
            kind: 'node-or-branch-addition',
            targets: [{kind: 'node', ids: ['bf-configure']}],
            summary: 'Missing provider-keyed BYOK keyring slot.',
            observation_ids: ['obs-1'],
            obligation_ids: ['REQ-001'],
          },
        ],
      },
      implementation_flow: {
        nodes: [
          {
            id: 'if-keyring',
            kind: 'component',
            title: 'Agent Keyring Vault',
            summary: 'Persist BYOK secrets in OS keyring.',
            repository_ids: ['desktop-translator-main'],
            business_target_ids: ['bf-configure'],
            gap_ids: ['gap-cfg'],
            obligation_ids: ['REQ-001', 'CON-001', 'AUTH-001'],
          },
        ],
        relations: [],
      },
    },
    references: [],
  };
}

function buildLightweightPlanArtifact(specId: string | null): Artifact {
  return {
    id: specId ? 'task-plan-20261122-coach' : 'task-plan-20261122-standalone',
    family: 'task-plan',
    artifactType: 'task-plan',
    title: specId ? 'Implement BYOK Keyring & Tool AST' : 'Standalone Cleanup Plan',
    schemaVersion: 2,
    status: 'completed',
    lifecycle: 'archived',
    path: '.work-bundle/orchestration/plan/archived/task-plan-20261122-coach.task-plan.yaml',
    contentRef: 'b'.repeat(32),
    data: {
      artifact_type: 'task-plan',
      schema_version: 2,
      id: specId ? 'task-plan-20261122-coach' : 'task-plan-20261122-standalone',
      project: 'desktop-translator',
      title: specId ? 'Implement BYOK Keyring & Tool AST' : 'Standalone Cleanup Plan',
      source_spec_id: specId,
      status: 'completed',
      date_created: '2026-11-22',
      last_updated: '2026-11-22',
      repository_ids: ['desktop-translator-main'],
      goal: 'Deliver keyring vault and tool AST dispatcher without exposing secrets.',
      truth_basis: {
        purpose: 'Ship keyring-backed BYOK support.',
        as_is_evidence: ['Reviewed UserSettings v2 schema'],
        decision_authority: specId ? ['AUTH-001'] : ['Preserve existing local state'],
        expected_delta: ['Add OS keyring slot'],
        conflict_status: 'clear',
      },
      methodology: {method: 'targeted-edit', capabilities: ['rust', 'vitest']},
      scope: {
        read: ['src-tauri/src/**'],
        write: ['src-tauri/src/keyring.rs', 'src/settings.ts'],
        effects: ['Local commits only'],
      },
      steps: [
        {
          id: 'step-vault',
          summary: 'Implement OS keyring slot and Settings v3 migration.',
          ...(specId ? {source_ids: ['REQ-001', 'CON-001', 'AUTH-001'], source_node_ids: ['if-keyring']} : {}),
        },
        {
          id: 'step-ast',
          summary: 'Register provider-neutral tool declarations.',
          ...(specId ? {source_ids: ['REQ-002']} : {}),
        },
      ],
      essential_checks: ['cargo test passes', 'pnpm test passes'],
      stopping_conditions: ['Stop if keyring API fails on macOS'],
      outcome: {
        summary: 'Implemented keyring storage and tool AST.',
        validation_outcomes: ['cargo test: 24 passed', 'pnpm test: 18 passed'],
        controller_assessment: 'Accepted cleanly.',
        knowledge_disposition: 'not-needed',
      },
      knowledge_disposition: {
        disposition: 'not-needed',
        rationale: 'Decisions captured in spec.',
      },
    },
    references: [],
  };
}

test('buildSpecAttributeIndex scopes obligations, decisions, AUTH authority, and questions to owning nodes without leakage', () => {
  const spec = buildRichSpecArtifact();
  const index = buildSpecAttributeIndex(spec.data);

  const cfg = index.byNodeId.get('bf-configure')!;
  assert.deepEqual(
    cfg.obligations.map(o => o.id),
    ['REQ-001', 'CON-001'],
  );
  assert.deepEqual(
    cfg.authority.map(a => a.id),
    ['AUTH-001'],
  );
  assert.deepEqual(
    cfg.decisions.map(d => d.id),
    ['DEC-001'],
  );
  assert.deepEqual(
    cfg.questions.map(q => q.id),
    ['OQ-1'],
  );
  assert.equal(cfg.gaps.length, 1);
  assert.equal(cfg.observations.length, 1);
  assert.deepEqual(
    cfg.badges.map(b => b.label),
    ['2 reqs', '1 dec', '1 auth', '1 gap', '1 blocking Q', '1 I/O'],
  );

  // bf-dispatch must NOT inherit REQ-001, DEC-001, or AUTH-001 from bf-configure
  const dispatch = index.byNodeId.get('bf-dispatch')!;
  assert.deepEqual(
    dispatch.obligations.map(o => o.id),
    ['REQ-002'],
  );
  assert.deepEqual(
    dispatch.decisions.map(d => d.id),
    ['DEC-002'],
  );
  assert.equal(dispatch.authority.length, 0);
  assert.equal(dispatch.questions.length, 0);

  // Unattached spec-level items remain tracked separately
  assert.deepEqual(index.unattached.obligations.map(o => o.id), ['REQ-UNLINKED']);
  assert.deepEqual(index.unattached.authority.map(a => a.id), ['AUTH-UNLINKED']);
  assert.deepEqual(index.unattached.decisions.map(d => d.id), ['DEC-UNLINKED']);
});

test('layoutSemanticFlow expands attributed node height without overlap and SemanticFlow renders attribute pills', async () => {
  const spec = buildRichSpecArtifact();
  const index = buildSpecAttributeIndex(spec.data);
  const projection = buildSpecFlowProjection('wb-1', spec, 'business')!;

  const layout = await layoutSemanticFlow(projection, index.byNodeId);
  assert.equal(layout.nodes.length, 2);
  for (const pos of layout.nodes) {
    assert.equal(pos.height, FLOW_GEOMETRY.nodeHeightWithAttrs);
    assert.equal(pos.width, FLOW_GEOMETRY.nodeWidth);
  }
  const [a, b] = layout.nodes;
  assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);

  const detail = {
    ...projection,
    scope: {...projection.scope, operation: 'detail' as const, node_id: 'bf-configure'},
    selected_detail: projection.nodes.find(n => n.id === 'bf-configure'),
  };
  const detailHtml = renderToStaticMarkup(
    createElement(SemanticFlowDetail, {
      projection: detail,
      references: [],
      attributes: resolveProjectionNodeAttributes(detail, index),
      onTasks: () => {},
      onTask: () => {},
      onFollow: () => {},
      onBrowse: () => {},
      onSelect: () => {},
      onView: () => {},
      onEntity: () => {},
    }),
  );
  assert.match(detailHtml, /Requirements &amp; Obligations/);
  assert.match(detailHtml, /REQ-001/);
  assert.match(detailHtml, /CON-001/);
  assert.match(detailHtml, /DEC-001/);
  assert.match(detailHtml, /Keyring-backed BYOK credential custody/);
  assert.match(detailHtml, /AUTH-001/);
  assert.match(detailHtml, /OS keyring vault/);
  assert.doesNotMatch(detailHtml, /REQ-002/);
  assert.doesNotMatch(detailHtml, /DEC-UNLINKED/);

  // SemanticFlow list/SVG node badges render cleanly
  const flowHtml = renderToStaticMarkup(
    createElement(SemanticFlow, {
      projection,
      selectedId: 'bf-configure',
      busy: false,
      focused: true,
      nodeAttributes: index.byNodeId,
      onSelect: () => {},
      onBrowse: () => {},
    }),
  );
  assert.match(flowHtml, /is-edge-to-edge/);
});

test('buildTaskPlanFlowModel builds Goal -> Steps -> Outcome flowchart for both linked and standalone lightweight plans', () => {
  const spec = buildRichSpecArtifact();
  const linkedPlan = buildLightweightPlanArtifact(spec.id);
  const model = buildTaskPlanFlowModel('wb-1', linkedPlan, spec);

  assert.equal(model.stepCount, 2);
  assert.deepEqual(
    model.projection.nodes.map(n => n.id),
    ['plan-goal', 'step-vault', 'step-ast', 'plan-outcome'],
  );
  assert.deepEqual(
    model.projection.relations.map(r => `${r.source_id}->${r.target_id}`),
    ['plan-goal->step-vault', 'step-vault->step-ast', 'step-ast->plan-outcome'],
  );

  const goalAttrs = model.attributesByNodeId.get('plan-goal')!;
  assert.deepEqual(goalAttrs.authority.map(a => a.id), ['AUTH-001']);
  assert.ok(goalAttrs.planMeta?.kind === 'goal' && goalAttrs.planMeta.scope);

  const stepAttrs = model.attributesByNodeId.get('step-vault')!;
  assert.deepEqual(stepAttrs.obligations.map(o => o.id), ['REQ-001', 'CON-001']);
  assert.deepEqual(stepAttrs.decisions.map(d => d.id), ['DEC-001']);
  assert.deepEqual(stepAttrs.specNodeLinks, ['if-keyring']);

  const stepDetailHtml = renderToStaticMarkup(
    createElement(SemanticFlowDetail, {
      projection: model.detailProjections.get('step-vault')!,
      references: [],
      attributes: stepAttrs,
      canBrowseChildren: false,
      onTasks: () => {},
      onTask: () => {},
      onFollow: () => {},
      onBrowse: () => {},
      onSelect: () => {},
      onView: () => {},
      onEntity: () => {},
      onOpenSpecNode: () => {},
    }),
  );
  assert.match(stepDetailHtml, /Linked specification nodes/);
  assert.match(stepDetailHtml, /if-keyring/);
  assert.match(stepDetailHtml, /DEC-001/);
  assert.doesNotMatch(stepDetailHtml, /Browse children/);

  // SSR render of TaskPlanFlow (linked & standalone)
  const linkedHtml = renderToStaticMarkup(
    createElement(TaskPlanFlow, {
      workspaceId: 'wb-1',
      taskPlan: linkedPlan,
      sourceSpec: spec,
      selection: initialSelection,
      navigate: () => {},
      onRead: () => {},
    }),
  );
  assert.match(linkedHtml, /Plan steps \(2\)/);
  assert.match(linkedHtml, /Spec: Business target \(2\)/);
  assert.match(linkedHtml, /Spec: Implementation approach \(1\)/);

  const standalonePlan = buildLightweightPlanArtifact(null);
  const standaloneHtml = renderToStaticMarkup(
    createElement(TaskPlanFlow, {
      workspaceId: 'wb-1',
      taskPlan: standalonePlan,
      selection: initialSelection,
      navigate: () => {},
      onRead: () => {},
    }),
  );
  assert.match(standaloneHtml, /Plan steps \(2\)/);
  assert.doesNotMatch(standaloneHtml, /Spec: Business target/);

  // SpecificationExplorer opens lightweight task-plan-v3 in Flowchart tab by default
  const workspace: Workspace = {
    id: 'wb-1',
    slug: 'desktop-translator',
    available: true,
    metadata: {},
    repositories: [],
    specifications: [spec],
    artifacts: [spec, linkedPlan],
    relationships: [
      {source: linkedPlan.path, target: spec.path, field: 'source_spec_id'},
    ],
    unresolved: [],
    timelines: [],
    notes: [],
    rules: [],
    counts: {specifications: 1, notes: 0, rules: 0, credentials: 0},
    specificationCounts: {active: 1, archived: 0, superseded: 0, total: 1},
    latestSpec: spec,
    latestCommit: null,
    activity: [],
    credentials: {state: 'available', reason: 'ok', entries: []},
    diagnostics: [],
  };
  const explorerHtml = renderToStaticMarkup(
    createElement(SpecificationExplorer, {
      workspace,
      selection: {
        ...initialSelection,
        view: 'workspace',
        workspaceId: workspace.id,
        operation: 'specifications',
        specificationId: spec.id,
        specificationPath: spec.path,
        specificationFamily: spec.family,
        artifactPath: linkedPlan.path,
        artifactFamily: linkedPlan.family,
        breadcrumbs: [spec.path, linkedPlan.path],
      },
      navigate: () => {},
      onRead: () => {},
    }),
  );
  assert.match(explorerHtml, /spec-tab-flows[^>]*aria-selected="true"/);
  assert.match(explorerHtml, /Plan steps \(2\)/);
});

test('resolveProjectionNodeAttributes respects scoped global_authority without dumping unlinked obligations', () => {
  const projection: FlowProjection = {
    artifact_type: 'semantic-projection',
    schema_version: 2,
    generation: 'g-1',
    limits: {max_nodes: 128, max_relations: 128, max_bytes: 65536},
    scope: {
      workspace_id: 'wb-1',
      source_kind: 'specification',
      source_id: 'spec-1',
      view: 'business',
      operation: 'detail',
      node_id: 'n-1',
    },
    basis: {kind: 'authored', availability: 'available', summary: 's', repository_ids: []},
    nodes: [
      {id: 'n-1', title: 'Node 1', summary: 'First node', repository_ids: [], obligation_ids: ['REQ-001', 'AUTH-001']},
    ],
    relations: [],
    coverage: {observations: 'complete', children: 'complete', relations: 'complete', tasks: 'unloaded'},
    selected_detail: {
      id: 'n-1',
      title: 'Node 1',
      summary: 'First node',
      repository_ids: [],
      obligation_ids: ['REQ-001', 'AUTH-001'],
    },
    global_authority: [
      {id: 'REQ-001', kind: 'requirement', text: 'Owned requirement'},
      {id: 'REQ-999', kind: 'requirement', text: 'Unrelated spec requirement'},
      {id: 'AUTH-001', path: 'notes/a.md', constraint: 'Owned authority constraint'},
    ],
  };

  const attrs = resolveProjectionNodeAttributes(projection)!;
  assert.deepEqual(attrs.obligations.map(o => o.id), ['REQ-001']);
  assert.deepEqual(attrs.authority.map(a => a.id), ['AUTH-001']);
});

test('buildSpecAttributeIndex and SemanticFlowDetail distinguish resolved node questions', () => {
  const spec = buildRichSpecArtifact();
  (spec.data.context as Record<string, unknown>).questions = [
    {
      id: 'OQ-1',
      uncertainty: 'Should fallback wait for timeout?',
      scope: 'Applies to REQ-001 timeout policy.',
      source: 'Review',
      blocking: true,
      status: 'resolved',
      resolved: true,
      resolution: 'Confirmed 15s default timeout in DEC-001.',
      decision_id: 'DEC-001',
      required_resolution: 'Confirm 15s default timeout.',
      advised_options: ['Use 15s default'],
    },
  ];
  const index = buildSpecAttributeIndex(spec.data)!;
  const attrs = index.byNodeId.get('bf-configure')!;
  assert.equal(attrs.questions.length, 1);
  assert.equal(attrs.questions[0].decision_id, 'DEC-001');
  assert.equal(attrs.questions[0].resolution, 'Confirmed 15s default timeout in DEC-001.');
  const qBadge = attrs.badges.find(b => b.key === 'questions');
  assert.ok(qBadge);
  assert.equal(qBadge.tone, 'green');
  assert.equal(qBadge.label, '1 resolved Q');
  assert.equal(attrs.badges.some(b => b.key === 'blocking-q'), false);

  const projection = buildSpecFlowProjection('wb-1', spec, 'business')!;
  const detail = {
    ...projection,
    scope: {...projection.scope, operation: 'detail' as const, node_id: 'bf-configure'},
    selected_detail: projection.nodes.find(n => n.id === 'bf-configure'),
  };
  const detailHtml = renderToStaticMarkup(
    createElement(SemanticFlowDetail, {
      projection: detail,
      references: [],
      attributes: attrs,
      onTasks: () => {},
      onTask: () => {},
      onFollow: () => {},
      onBrowse: () => {},
      onSelect: () => {},
      onView: () => {},
      onEntity: () => {},
    }),
  );
  assert.match(detailHtml, /Resolved/);
  assert.match(detailHtml, /Decision: DEC-001/);
  assert.match(detailHtml, /Confirmed 15s default timeout in DEC-001\./);
  assert.doesNotMatch(detailHtml, />Blocking</);
});

test('normalizeAdvisedOptions, buildSpecAttributeIndex, and SemanticFlowDetail normalize and render DEC-7 typed option tendencies alongside legacy strings', () => {
  const normalized = normalizeAdvisedOptions([
    'Legacy string option',
    {
      id: 'OPT-1',
      label: 'Canonical fix',
      tendency: 'fundamental',
      summary: 'Solves root cause permanently.',
      tradeoffs: 'Higher upfront work.',
      recommended: true,
    },
    {label: 'Invalid tendency', tendency: 'unknown-value', summary: 'Ignored'},
    '',
  ]);
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0], 'Legacy string option');
  assert.equal(typeof normalized[1], 'object');
  assert.equal(OPTION_TENDENCY_META.fundamental.label, 'One-time fundamental');
  assert.equal(OPTION_TENDENCY_META['convenience-tradeoff'].label, 'Convenience tradeoff');

  const spec = buildRichSpecArtifact();
  (spec.data.context as Record<string, unknown>).questions = [
    {
      id: 'OQ-T1',
      uncertainty: 'Pick timeout strategy for REQ-001?',
      scope: 'Applies to REQ-001 timeout policy.',
      source: 'Review',
      blocking: true,
      required_resolution: 'Choose one option.',
      advised_options: [
        {
          id: 'OPT-F',
          label: 'Decouple 15s admission / 5s publish',
          tendency: 'fundamental',
          summary: 'Eliminates publish timeout cascade permanently.',
          recommended: true,
        },
        {
          label: 'Bump single timeout',
          tendency: 'convenience-tradeoff',
          summary: 'Masks slow admission behind a long wait.',
          tradeoffs: 'Delays failure feedback.',
        },
        'Plain fallback option',
      ],
    },
  ];
  const index = buildSpecAttributeIndex(spec.data)!;
  const attrs = index.byNodeId.get('bf-configure')!;
  assert.equal(attrs.questions[0].advised_options?.length, 3);

  const projection = buildSpecFlowProjection('wb-1', spec, 'business')!;
  const detail = {
    ...projection,
    scope: {...projection.scope, operation: 'detail' as const, node_id: 'bf-configure'},
    selected_detail: projection.nodes.find(n => n.id === 'bf-configure'),
  };
  const html = renderToStaticMarkup(
    createElement(SemanticFlowDetail, {
      projection: detail,
      references: [],
      attributes: attrs,
      onTasks: () => {},
      onTask: () => {},
      onFollow: () => {},
      onBrowse: () => {},
      onSelect: () => {},
      onView: () => {},
      onEntity: () => {},
    }),
  );
  assert.match(html, /One-time fundamental/);
  assert.match(html, /Recommended/);
  assert.match(html, /Convenience tradeoff/);
  assert.match(html, /Tradeoffs \/ remaining debt/);
  assert.match(html, /Delays failure feedback\./);
  assert.match(html, /Plain fallback option/);
});

test('indexSpecAuthority resolves node-centered obligations, decisions, and questions across implementation_flow, seed projection, and task-plan-v3 with zero unresolvedIds while keeping unattached root-only', () => {
  const nodeCenteredSpec: Artifact = {
    id: 'spec-node-centered',
    family: 'specification',
    artifactType: 'specification',
    title: 'Flowchart-Centered Node Authority Spec',
    schemaVersion: 3,
    status: 'verified',
    lifecycle: 'active',
    path: '.work-bundle/orchestration/spec/active/spec-node-centered.spec.yaml',
    contentRef: 'c'.repeat(32),
    data: {
      artifact_type: 'specification',
      schema_version: 3,
      id: 'spec-node-centered',
      title: 'Flowchart-Centered Node Authority Spec',
      purpose: 'Center local obligations, decisions, and questions on flowchart nodes.',
      status: 'verified',
      date_created: '2026-12-12',
      last_updated: '2026-12-12',
      repository_ids: ['work-bundle-main', 'work-bundle-gui'],
      obligations: [
        {id: 'CON-GLOBAL', kind: 'constraint', text: 'Keep work-bundle-gui strictly read-only.'},
        {id: 'REQ-ROOT-UNATTACHED', kind: 'requirement', text: 'Root-only unattached obligation.'},
      ],
      context: {
        decisions: [
          {id: 'DEC-ROOT-UNATTACHED', title: 'Root unattached decision', rationale: 'Recorded only at root.'},
        ],
        questions: [
          {id: 'OQ-ROOT-UNATTACHED', uncertainty: 'Root unattached question?', blocking: false},
        ],
      },
      business_flow: {
        source_basis: {
          kind: 'authored',
          availability: 'available',
          summary: 'Node-centered business breakdown.',
          repository_ids: ['work-bundle-main', 'work-bundle-gui'],
        },
        nodes: [
          {
            id: 'bf-compile',
            kind: 'capability',
            title: 'Brief Compiler Contract',
            summary: 'Produce slim v2 compiled task briefs.',
            repository_ids: ['work-bundle-main'],
            obligation_ids: ['REQ-BF-001', 'IFACE-BF-001'],
            obligations: [
              {id: 'REQ-BF-001', kind: 'requirement', text: 'Compile flowchart-sliced slim v2 brief.'},
              {id: 'IFACE-BF-001', kind: 'interface', text: 'Freeze compiled-task-brief-v2.schema.json.'},
            ],
            context: {
              decisions: [
                {
                  id: 'DEC-BF-001',
                  title: 'Slim v2 Brief Shape',
                  rationale: 'Eliminate redundant authority copies.',
                  obligation_ids: ['REQ-BF-001', 'IFACE-BF-001'],
                },
              ],
              questions: [
                {
                  id: 'OQ-BF-001',
                  uncertainty: 'How should brief v2 carry obligations?',
                  scope: 'Applies to REQ-BF-001 and IFACE-BF-001.',
                  source: 'Design review',
                  blocking: true,
                  status: 'resolved',
                  resolved: true,
                  resolution: 'Use flat obligations[] with optional origin_node_id.',
                  decision_id: 'DEC-BF-001',
                },
              ],
            },
          },
          {
            id: 'bf-local-only',
            kind: 'capability',
            title: 'Local-Only Business Node',
            summary: 'Node with attributes unreferenced by other nodes.',
            repository_ids: ['work-bundle-gui'],
            obligations: [
              {id: 'REQ-BF-LOCAL', kind: 'requirement', text: 'Stay attached only to bf-local-only.'},
            ],
            context: {
              decisions: [
                {id: 'DEC-BF-LOCAL', title: 'Local-Only Decision', rationale: 'Scoped strictly to bf-local-only.'},
              ],
              questions: [
                {id: 'OQ-BF-LOCAL', uncertainty: 'Local-only question?', blocking: false},
              ],
            },
          },
        ],
        relations: [],
      },
      implementation_flow: {
        nodes: [
          {
            id: 'if-compiler',
            kind: 'action',
            title: 'Implement Slim v2 Compiler',
            summary: 'Build compiled-task-brief-v2 payloads.',
            repository_ids: ['work-bundle-main'],
            business_target_ids: ['bf-compile'],
            obligation_ids: ['REQ-BF-001', 'IFACE-BF-001', 'CON-GLOBAL'],
            obligations: [
              {id: 'REQ-IF-001', kind: 'requirement', text: 'Include phase_id in compiled brief.'},
            ],
            outputs: [
              {id: 'out-brief-v2', description: 'Slim v2 compiled brief', obligation_ids: ['IFACE-BF-001']},
            ],
            context: {
              decisions: [
                {
                  id: 'DEC-IF-001',
                  title: 'Carry phase_id on brief & binding',
                  rationale: 'Direct phase locator resolution.',
                  obligation_ids: ['REQ-IF-001'],
                },
              ],
            },
          },
          {
            id: 'if-consumer',
            kind: 'action',
            title: 'GUI Brief Reader',
            summary: 'Render slim v2 briefs read-only.',
            repository_ids: ['work-bundle-gui'],
            obligation_ids: ['REQ-IF-001', 'CON-GLOBAL'],
            inputs: [
              {
                description: 'Frozen v2 brief schema',
                from: {node_id: 'if-compiler', output_id: 'out-brief-v2'},
                obligation_ids: ['IFACE-BF-001'],
              },
            ],
          },
        ],
        relations: [
          {id: 'rel-if-1', source_id: 'if-compiler', target_id: 'if-consumer', kind: 'consumed_by'},
        ],
      },
    },
    references: [],
  };

  // 1. buildSpecAttributeIndex cross-view resolution + root-only unattached
  const index = buildSpecAttributeIndex(nodeCenteredSpec.data);

  const ifCompiler = index.byNodeId.get('if-compiler')!;
  assert.deepEqual(ifCompiler.unresolvedIds, []);
  assert.deepEqual(
    ifCompiler.obligations.map(o => o.id),
    ['REQ-BF-001', 'IFACE-BF-001', 'CON-GLOBAL', 'REQ-IF-001'],
  );
  assert.equal(ifCompiler.obligations.find(o => o.id === 'REQ-BF-001')?.origin, 'node');
  assert.equal(ifCompiler.obligations.find(o => o.id === 'REQ-BF-001')?.originNodeId, 'bf-compile');
  assert.equal(ifCompiler.obligations.find(o => o.id === 'CON-GLOBAL')?.origin, 'root');
  assert.deepEqual(
    ifCompiler.decisions.map(d => d.id),
    ['DEC-IF-001', 'DEC-BF-001'],
  );
  assert.deepEqual(
    ifCompiler.questions.map(q => q.id),
    ['OQ-BF-001'],
  );

  const ifConsumer = index.byNodeId.get('if-consumer')!;
  assert.deepEqual(ifConsumer.unresolvedIds, []);
  assert.deepEqual(
    ifConsumer.obligations.map(o => o.id),
    ['REQ-IF-001', 'CON-GLOBAL', 'IFACE-BF-001'],
  );
  assert.equal(ifConsumer.obligations.find(o => o.id === 'REQ-IF-001')?.originNodeId, 'if-compiler');
  assert.deepEqual(
    ifConsumer.decisions.map(d => d.id),
    ['DEC-BF-001', 'DEC-IF-001'],
  );
  assert.equal(ifConsumer.decisions.some(d => d.id === 'DEC-BF-LOCAL'), false);
  assert.equal(ifConsumer.questions.some(q => q.id === 'OQ-BF-LOCAL'), false);

  // Reverse node indexes include both declaring and cross-view consuming nodes
  assert.deepEqual(
    index.nodeIdsByObligationId.get('REQ-BF-001')?.map(n => n.id),
    ['bf-compile', 'if-compiler'],
  );
  assert.deepEqual(
    index.nodeIdsByDecisionId.get('DEC-BF-001')?.map(n => n.id),
    ['bf-compile', 'if-compiler', 'if-consumer'],
  );

  // unattached remains strictly root-only (node-local items never leak into unattached)
  assert.deepEqual(index.unattached.obligations.map(o => o.id), ['REQ-ROOT-UNATTACHED']);
  assert.deepEqual(index.unattached.decisions.map(d => d.id), ['DEC-ROOT-UNATTACHED']);
  assert.deepEqual(index.unattached.questions.map(q => q.id), ['OQ-ROOT-UNATTACHED']);

  // 2. buildSpecFlowProjection (seed projection) carries node-anchored obligations so detail resolution has zero unresolvedIds even without specIndex
  const implProjection = buildSpecFlowProjection('wb-1', nodeCenteredSpec, 'implementation')!;
  const detailProjection: FlowProjection = {
    ...implProjection,
    scope: {...implProjection.scope, operation: 'detail', node_id: 'if-compiler'},
    selected_detail: implProjection.nodes.find(n => n.id === 'if-compiler'),
  };
  const seedResolved = resolveProjectionNodeAttributes(detailProjection)!;
  assert.deepEqual(seedResolved.unresolvedIds, []);
  assert.deepEqual(
    seedResolved.obligations.map(o => o.id).sort(),
    ['CON-GLOBAL', 'IFACE-BF-001', 'REQ-BF-001', 'REQ-IF-001'],
  );

  // 3. Linked task-plan-v3 steps resolve node-anchored obligations, decisions, and questions with zero unresolvedIds
  const linkedTaskPlan: Artifact = {
    ...buildLightweightPlanArtifact(nodeCenteredSpec.id),
    id: 'task-plan-node-centered',
    schemaVersion: 3,
    data: {
      ...buildLightweightPlanArtifact(nodeCenteredSpec.id).data,
      schema_version: 3,
      id: 'task-plan-node-centered',
      source_spec_id: nodeCenteredSpec.id,
      steps: [
        {
          id: 'step-compile',
          summary: 'Implement brief v2 compiler and phase_id.',
          source_ids: ['REQ-BF-001', 'REQ-IF-001', 'CON-GLOBAL'],
          source_node_ids: ['if-compiler'],
        },
        {
          id: 'step-gui',
          summary: 'Render brief v2 in GUI.',
          source_ids: ['IFACE-BF-001', 'CON-GLOBAL'],
          source_node_ids: ['if-consumer'],
        },
      ],
    },
  };
  const planModel = buildTaskPlanFlowModel('wb-1', linkedTaskPlan, nodeCenteredSpec);
  const stepCompile = planModel.attributesByNodeId.get('step-compile')!;
  assert.deepEqual(stepCompile.unresolvedIds, []);
  assert.deepEqual(
    stepCompile.obligations.map(o => o.id),
    ['REQ-BF-001', 'REQ-IF-001', 'CON-GLOBAL'],
  );
  assert.deepEqual(
    stepCompile.decisions.map(d => d.id),
    ['DEC-BF-001', 'DEC-IF-001'],
  );
  assert.deepEqual(
    stepCompile.questions.map(q => q.id),
    ['OQ-BF-001'],
  );

  const stepGui = planModel.attributesByNodeId.get('step-gui')!;
  assert.deepEqual(stepGui.unresolvedIds, []);
  assert.deepEqual(
    stepGui.obligations.map(o => o.id),
    ['IFACE-BF-001', 'CON-GLOBAL'],
  );
  assert.deepEqual(
    stepGui.decisions.map(d => d.id),
    ['DEC-BF-001'],
  );
  assert.equal(stepGui.decisions.some(d => d.id === 'DEC-BF-LOCAL'), false);
});

test('buildSpecAttributeIndex and buildTaskPlanFlowModel sort questions in natural ID order and omit "0 stopping conditions" on slim task-plan-v4', () => {
  const spec = buildRichSpecArtifact();
  (spec.data.context as Record<string, unknown>).questions = [
    {id: 'OQ-010', uncertainty: 'Node tenth?', scope: 'REQ-001', blocking: false},
    {uncertainty: 'First unattached unnumbered?', blocking: false},
    {id: 'OQ-100', uncertainty: 'Unattached hundredth?', blocking: false},
    {id: 'OQ-002', uncertainty: 'Node second?', scope: 'REQ-001', blocking: true},
    {id: 'OQ-020', uncertainty: 'Unattached twentieth?', blocking: false},
    {uncertainty: 'Second unattached unnumbered?', blocking: false},
    {id: 'OQ-001', uncertainty: 'Node first?', scope: 'REQ-001', blocking: true},
    {id: 'OQ-003', uncertainty: 'Unattached third?', blocking: false},
  ];
  const index = buildSpecAttributeIndex(spec.data);
  const cfgQuestions = index.byNodeId.get('bf-configure')!.questions;
  assert.deepEqual(
    cfgQuestions.map(q => q.id ?? null),
    ['OQ-001', 'OQ-002', 'OQ-010'],
  );
  assert.deepEqual(
    index.unattached.questions.map(q => q.id ?? null),
    ['OQ-003', 'OQ-020', 'OQ-100', null, null],
  );
  assert.deepEqual(
    index.unattached.questions.slice(-2).map(q => q.uncertainty),
    ['First unattached unnumbered?', 'Second unattached unnumbered?'],
  );

  // Slim task-plan-v4 without stopping_conditions and without outcome omits "0 stopping conditions"
  // and sorts goal + step questions naturally
  const slimV4Plan: Artifact = {
    ...buildLightweightPlanArtifact(null),
    id: 'task-plan-slim-v4',
    schemaVersion: 3,
    status: 'active',
    lifecycle: 'active',
    data: {
      artifact_type: 'task-plan',
      schema_version: 3,
      id: 'task-plan-slim-v4',
      project: 'work-bundle',
      title: 'Slim Task Plan V4',
      source_spec_id: null,
      status: 'active',
      date_created: '2026-12-13',
      last_updated: '2026-12-13',
      outcome: null,
      goal: 'Ship bounded adaptation without stopping conditions.',
      methodology: {method: 'direct', capabilities: ['tests']},
      scope: {read: ['src/'], write: ['src/a.ts'], effects: []},
      context: {
        questions: [
          {id: 'OQ-010', uncertainty: 'Goal tenth?', blocking: false},
          {uncertainty: 'Goal unnumbered?', blocking: false},
          {id: 'OQ-002', uncertainty: 'Goal second?', blocking: false},
          {id: 'OQ-001', uncertainty: 'Goal first?', blocking: true},
        ],
      },
      steps: [
        {
          id: 'step-only',
          summary: 'Update reader.',
          context: {
            questions: [
              {id: 'OQ-012', uncertainty: 'Step twelfth?', blocking: false},
              {id: 'OQ-002', uncertainty: 'Step second?', blocking: false},
              {id: 'OQ-003', uncertainty: 'Step third?', blocking: false},
            ],
          },
        },
      ],
      essential_checks: ['pnpm run typecheck', 'pnpm run test:frontend'],
    },
  };

  const slimModel = buildTaskPlanFlowModel('wb-1', slimV4Plan);
  const outcomeNode = slimModel.projection.nodes.find(n => n.id === 'plan-outcome')!;
  assert.equal(outcomeNode.summary, '2 essential checks');
  assert.doesNotMatch(outcomeNode.summary ?? '', /0 stopping conditions/);
  assert.deepEqual(
    slimModel.attributesByNodeId.get('plan-goal')!.questions.map(q => q.id ?? null),
    ['OQ-001', 'OQ-002', 'OQ-010', null],
  );
  assert.deepEqual(
    slimModel.attributesByNodeId.get('step-only')!.questions.map(q => q.id ?? null),
    ['OQ-002', 'OQ-003', 'OQ-012'],
  );

  // When stopping_conditions is non-empty, both counts render cleanly
  const withGuardrails: Artifact = {
    ...slimV4Plan,
    data: {
      ...slimV4Plan.data,
      stopping_conditions: ['Stop on contract mismatch'],
    },
  };
  const guardModel = buildTaskPlanFlowModel('wb-1', withGuardrails);
  assert.equal(
    guardModel.projection.nodes.find(n => n.id === 'plan-outcome')!.summary,
    '2 essential checks · 1 stopping condition',
  );
});
