import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {stringify} from 'yaml';
import type {
  Artifact,
  Snapshot,
  SpecLifecycleSummary,
  TimelinePlan,
  Workspace,
  WorkspaceAttentionSummary,
} from '../shared/contracts.ts';
import {
  SPEC_EXPLORER_TABS,
  SpecificationExplorer,
  extractDecisions,
  extractObligations,
  extractQuestions,
  formatFactSummary,
  matchSpecLifecycle,
  resolveInitialSpecTab,
  specTabForSection,
} from '../src/components/workspace/SpecificationExplorer.tsx';
import {OpenQuestionsTabView} from '../src/components/workspace/SpecTabPanels.tsx';
import {buildSpecAttributeIndex} from '../src/specFlowModel.ts';
import {
  AdmittedMarkdown,
  AdmittedYaml,
  isStructuredYamlContent,
  structuredContentFormat,
} from '../src/components/ReadOnlyViewer.tsx';
import {OperationalSidebar} from '../src/App.tsx';
import {InFlightSidebarPanel} from '../src/components/InFlightSidebarPanel.tsx';
import {
  Overview,
  overviewAttentionJump,
  overviewLifecycleJump,
  overviewOutcomeJump,
} from '../src/components/workspace/Overview.tsx';
import Dashboard, {aggregateDashboardAttention} from '../src/components/dashboard/Dashboard.tsx';
import {WorkspaceFleet} from '../src/components/dashboard/WorkspaceFleet.tsx';
import {initialSelection, type Selection} from '../src/state.ts';

function assertNoJsonLeak(html: string, label: string): void {
  assert.doesNotMatch(
    html,
    /\{\s*&quot;[^&]+&quot;\s*:|\[\s*\{\s*&quot;|\{"[a-zA-Z0-9_]+":|\[\{"/,
    `${label} leaked raw JSON.stringify output into HTML`,
  );
}

const SPEC_PATH = '.work-bundle/orchestration/spec/active/spec-20261121-002.spec.yaml';
const PLAN_PATH = '.work-bundle/orchestration/plan/active/plan-20261121-001/plan.yaml';
const PHASE_PATH = '.work-bundle/orchestration/plan/active/plan-20261121-001/phase-focused-ui/phase.yaml';
const TASK_PATH = '.work-bundle/orchestration/plan/active/plan-20261121-001/phase-focused-ui/task-readers.task.yaml';
const RECORD_KEY_SPEC = 'a'.repeat(64);
const RECORD_KEY_PLAN = 'b'.repeat(64);
const RECORD_KEY_TASK = 'c'.repeat(64);
const RECORD_KEY_OUTCOME = 'd'.repeat(64);

function buildSpecFixture(): Artifact {
  return {
    id: 'spec-20261121-002',
    family: 'specification',
    artifactType: 'specification',
    title: 'Focused Human-First GUI',
    schemaVersion: 2,
    status: 'verified',
    lifecycle: 'active',
    path: SPEC_PATH,
    contentRef: '1'.repeat(32),
    data: {
      artifact_type: 'specification',
      schema_version: 2,
      id: 'spec-20261121-002',
      title: 'Focused Human-First GUI',
      status: 'verified',
      date_created: '2026-11-21',
      last_updated: '2026-11-21',
      initial_user_purpose: 'Eliminate raw JSON pills and provide focused topic views.',
      scope: {in_scope: ['Spec Reader', 'YAML Viewer'], out_of_scope: ['Inline diff editor']},
      quality_gate: {status: 'passed', checks: 5},
      acceptance_review: {verdict: 'pending', required: true},
      source_knowledge: [
        {id: 'AUTH-001', path: 'notes/ui.md', constraint: 'Surface-scoped reads preserve fresh admission.'},
      ],
      obligations: [
        {id: 'REQ-001', kind: 'requirement', text: 'Render structured YAML sections cleanly.'},
        {id: 'REQ-002', kind: 'requirement', text: 'Display orchestration lifecycle status banner.'},
      ],
      context: {
        rationale: 'Focused readers improve human comprehension.',
        decisions: [
          {
            id: 'DEC-001',
            title: 'Dual-Surface Presentation',
            rationale: 'Aux pane + localhost.',
            obligation_ids: ['REQ-001'],
          },
        ],
        questions: [{id: 'OQ-001', status: 'open', blocking: true, question: 'Confirm tab order?'}],
      },
      business_flow: {
        source_basis: {
          kind: 'authored',
          availability: 'available',
          summary: 'Human-first specification flow.',
          repository_ids: ['work-bundle-gui'],
        },
        nodes: [
          {
            id: 'bf-human',
            kind: 'capability',
            title: 'Human-first flowchart readers',
            summary: 'Render specification flows and node-local attributes.',
            repository_ids: ['work-bundle-gui'],
            obligation_ids: ['REQ-001', 'AUTH-001'],
          },
          {
            id: 'bf-banner',
            kind: 'behavior',
            title: 'Lifecycle status synthesis',
            summary: 'Surface active stage and phase rollups.',
            repository_ids: ['work-bundle-gui'],
            obligation_ids: ['REQ-002'],
          },
        ],
        relations: [
          {
            id: 'rel-bf-1',
            source_id: 'bf-human',
            target_id: 'bf-banner',
            kind: 'supports',
            label: 'frames lifecycle strip',
          },
        ],
      },
      implementation_flow: {
        nodes: [
          {
            id: 'if-readers',
            kind: 'component',
            title: 'SpecExplorer & StructuredYamlView',
            summary: 'Assemble flowchart-first specification panels.',
            repository_ids: ['work-bundle-gui'],
            business_target_ids: ['bf-human'],
            obligation_ids: ['REQ-001', 'REQ-002'],
          },
        ],
        relations: [],
      },
    },
    references: [],
  };
}

function buildLifecycleFixture(): SpecLifecycleSummary {
  return {
    specificationId: 'spec-20261121-002',
    specificationPath: SPEC_PATH,
    specificationRecordKey: RECORD_KEY_SPEC,
    title: 'Focused Human-First GUI',
    family: 'specification',
    specStatus: 'verified',
    specLifecycle: 'active',
    stage: 'executing',
    planId: 'plan-20261121-001',
    planPath: PLAN_PATH,
    planRecordKey: RECORD_KEY_PLAN,
    planStatus: 'verified',
    activePhaseId: 'phase-focused-ui',
    activePhaseTitle: 'Focused UI',
    activeTaskId: 'task-readers',
    activeTaskTitle: 'Human-first Spec/YAML readers',
    activeTaskPath: TASK_PATH,
    activeTaskRecordKey: RECORD_KEY_TASK,
    blockedTaskIds: ['task-blocked-9'],
    reviewTaskIds: ['task-review-7'],
    stageCounts: {total: 6, planned: 1, inProgress: 1, completed: 1, blocked: 1, accepted: 2},
    blockingOpenQuestions: 1,
    bindings: [
      {
        taskId: 'task-readers',
        executionId: 'exec-1',
        repositoryId: 'work-bundle-gui',
        ownershipState: 'active',
        currentOwner: 'gui-components',
        checkoutPresence: 'present',
        lifecycleStatus: 'active',
      },
    ],
    activeOwner: 'gui-components',
    amendmentDivergence: true,
    lastUpdated: '2026-11-21',
    source: 'execution-status',
  };
}

function buildAttentionFixture(): WorkspaceAttentionSummary {
  return {
    basis: 'overview',
    inFlightCount: 2,
    blockedCount: 1,
    reviewingCount: 1,
    executingCount: 1,
    blockingOpenQuestions: 1,
    activeTaskPlans: 0,
    items: [
      {
        id: 'spec-20261121-002',
        title: 'Focused Human-First GUI',
        family: 'specification',
        stage: 'executing',
        status: 'verified',
        lifecycle: 'active',
        path: SPEC_PATH,
        recordKey: RECORD_KEY_SPEC,
        planId: 'plan-20261121-001',
        activeTaskId: 'task-readers',
        activeTaskRecordKey: RECORD_KEY_TASK,
        blockingOpenQuestions: 1,
        stageCounts: {total: 6, planned: 1, inProgress: 1, completed: 1, blocked: 1, accepted: 2},
        reason: '1 blocking open question and 1 blocked task require attention.',
        lastUpdated: '2026-11-21',
      },
    ],
    recentOutcomes: [
      {
        id: 'accepted-task-001',
        family: 'accepted-task-result',
        title: 'Wave 1 backend contracts accepted',
        planId: 'plan-20261121-001',
        taskId: 'task-gui-status-and-invalidation',
        verdictOrStatus: 'accepted',
        recordedAt: '2026-11-21T13:45:00Z',
        path: '.work-bundle/orchestration/plan/active/plan-20261121-001/accepted/accepted-task-001.yaml',
        recordKey: RECORD_KEY_OUTCOME,
      },
    ],
  };
}

function buildWorkspaceFixture(patch: Partial<Workspace> = {}): Workspace {
  const spec = buildSpecFixture();
  const plan: TimelinePlan = {
    id: 'plan-20261121-001',
    path: PLAN_PATH,
    specificationId: spec.id,
    title: 'GUI Refactor Plan',
    status: 'verified',
    ordering: 'canonical',
    stageCounts: {total: 6, planned: 1, inProgress: 1, completed: 1, blocked: 1, accepted: 2},
    phases: [
      {
        id: 'phase-focused-ui',
        path: PHASE_PATH,
        title: 'Focused UI',
        status: 'in-progress',
        order: 2,
        tasks: [
          {
            id: 'task-readers',
            path: TASK_PATH,
            planId: 'plan-20261121-001',
            phaseId: 'phase-focused-ui',
            title: 'Human-first Spec/YAML readers',
            purpose: 'Build structured readers.',
            status: 'in-progress',
            order: 2,
            timing: {state: 'unavailable', totalMs: null, basis: '', intervals: [], timestamps: [], sources: []},
            categories: [],
          },
        ],
      },
    ],
  };
  return {
    id: 'wb-gui-1',
    slug: 'WorkBundle Workspace',
    available: true,
    projection: 'detail',
    metadata: {},
    repositories: [],
    specifications: [spec],
    specLifecycles: [buildLifecycleFixture()],
    attention: buildAttentionFixture(),
    artifacts: [spec],
    relationships: [],
    unresolved: [],
    timelines: [plan],
    notes: [],
    rules: [],
    counts: {specifications: 1, notes: 2, rules: 3, credentials: 0},
    specificationCounts: {active: 1, archived: 0, superseded: 0, total: 1},
    latestSpec: spec,
    latestCommit: null,
    activity: [],
    credentials: {state: 'available', reason: 'ok', entries: []},
    diagnostics: [],
    ...patch,
  };
}

test('SpecificationExplorer renders SpecLifecycleBanner, all 5 focused tabs (omitting Raw YAML), structured HTML, and zero JSON.stringify leaks', () => {
  const w = buildWorkspaceFixture();
  const spec = w.specifications[0]!;
  assert.equal(SPEC_EXPLORER_TABS.length, 5);
  assert.equal(SPEC_EXPLORER_TABS.some(t => (t.id as string) === 'raw'), false);
  assert.equal(SPEC_EXPLORER_TABS[0]?.id, 'flows');
  assert.equal(formatFactSummary({verdict: 'pending'}), 'pending');
  assert.equal(formatFactSummary({status: 'passed', checks: 5}), 'passed');
  assert.equal(matchSpecLifecycle(w, spec)?.stage, 'executing');

  // Deep-link section & selection mapping (v2+ specs & task-plans default to Flowchart)
  assert.equal(specTabForSection('overview'), 'overview');
  assert.equal(specTabForSection('requirements'), 'requirements');
  assert.equal(specTabForSection('questions'), 'questions');
  assert.equal(specTabForSection('timeline'), 'timeline');
  assert.equal(specTabForSection('phase'), 'timeline');
  assert.equal(specTabForSection('task'), 'timeline');
  assert.equal(specTabForSection('flows'), 'flows');
  assert.equal(specTabForSection('raw'), null);
  assert.equal(resolveInitialSpecTab(initialSelection, spec), 'flows');
  assert.equal(resolveInitialSpecTab({...initialSelection, nodeId: 'bf-human'}, spec), 'flows');
  assert.equal(resolveInitialSpecTab({...initialSelection, taskId: 'task-readers'}, spec), 'timeline');
  assert.equal(resolveInitialSpecTab(initialSelection, spec, 'overview'), 'overview');
  assert.equal(resolveInitialSpecTab(initialSelection, {...spec, schemaVersion: 1}), 'overview');
  assert.equal(resolveInitialSpecTab(initialSelection, {...spec, family: 'task-plan', schemaVersion: 2}), 'flows');

  const selection: Selection = {
    ...initialSelection,
    view: 'workspace',
    workspaceId: w.id,
    operation: 'specifications',
    specificationId: spec.id,
    specificationPath: spec.path,
    specificationFamily: spec.family,
    breadcrumbs: [spec.path],
  };

  // Default landing tab renders SpecLifecycleBanner + Flowchart + zero JSON leaks
  const defaultHtml = renderToStaticMarkup(
    createElement(SpecificationExplorer, {workspace: w, selection, navigate: () => {}, onRead: () => {}}),
  );
  assert.match(defaultHtml, /spec-lifecycle-banner/);
  assert.match(defaultHtml, /Amendment divergence/);
  assert.match(defaultHtml, /1 blocking open question/);
  for (const tab of SPEC_EXPLORER_TABS) {
    const escaped = tab.label.replaceAll('&', '&amp;');
    assert.ok(defaultHtml.includes(escaped), `Missing tab label "${tab.label}"`);
  }
  assert.match(defaultHtml, /id="spec-tab-flows"[^>]*aria-selected="true"[^>]*tabindex="0"/);
  assert.match(defaultHtml, /id="spec-tab-overview"[^>]*aria-selected="false"[^>]*tabindex="-1"/);
  assert.match(defaultHtml, /id="spec-tab-requirements"[^>]*aria-selected="false"[^>]*tabindex="-1"/);
  assert.doesNotMatch(defaultHtml, /spec-tab-raw/);
  assert.doesNotMatch(defaultHtml, />Raw YAML</);
  assert.match(defaultHtml, /Business target \(2\)/);
  assert.match(defaultHtml, /Implementation approach \(1\)/);
  assert.match(defaultHtml, /spec-panel-flows/);
  assertNoJsonLeak(defaultHtml, 'SpecificationExplorer default flowchart tab');

  // Overview & Scope tab renders unified Purpose/Scope/TruthBasis/Knowledge canvases without duplicating Obligations/Context/Flows
  const overviewHtml = renderToStaticMarkup(
    createElement(SpecificationExplorer, {workspace: w, selection, section: 'overview', navigate: () => {}, onRead: () => {}}),
  );
  assert.match(overviewHtml, /Eliminate raw JSON pills/);
  assert.match(overviewHtml, /data-artifact-family="specification-v3"/);
  assert.match(overviewHtml, /data-component="purpose-visual"/);
  assert.match(overviewHtml, /data-component="scope-visual"/);
  assert.match(overviewHtml, /data-component="knowledge-visual"/);
  assert.doesNotMatch(overviewHtml, /spec-overview-jump-grid/);
  assert.doesNotMatch(overviewHtml, /spec-jump-card/);
  assert.doesNotMatch(overviewHtml, /data-section-id="obligations"/);
  assert.doesNotMatch(overviewHtml, /data-section-id="context"/);
  assert.doesNotMatch(overviewHtml, /data-section-id="flows"/);
  assert.doesNotMatch(overviewHtml, /<dl[^>]*structured-kv/);
  assertNoJsonLeak(overviewHtml, 'SpecificationExplorer overview tab');

  // Requirements tab renders grouped stage cards, obligation cards, decision cards, and inline flowchart node jump chips
  const reqHtml = renderToStaticMarkup(
    createElement(SpecificationExplorer, {workspace: w, selection, section: 'requirements', navigate: () => {}, onRead: () => {}}),
  );
  assert.match(reqHtml, /REQ-001/);
  assert.match(reqHtml, /sv-stage-card/);
  assert.match(reqHtml, /class="req-card/);
  assert.match(reqHtml, /class="decision-card"/);
  assert.match(reqHtml, /Dual-Surface Presentation/);
  assert.match(reqHtml, /Flowchart node attachments/);
  assert.match(reqHtml, /bf-human/);
  assert.doesNotMatch(reqHtml, /<dl[^>]*structured-kv/);
  assertNoJsonLeak(reqHtml, 'SpecificationExplorer requirements tab');

  // Open Questions tab renders priority stage cards, triage cards, and zero structured-kv tables
  const qHtml = renderToStaticMarkup(
    createElement(SpecificationExplorer, {workspace: w, selection, section: 'questions', navigate: () => {}, onRead: () => {}}),
  );
  assert.match(qHtml, /OQ-001/);
  assert.match(qHtml, /Confirm tab order\?/);
  assert.match(qHtml, /sv-stage-card/);
  assert.match(qHtml, /class="oq-card is-blocking"/);
  assert.doesNotMatch(qHtml, /<dl[^>]*structured-kv/);
  assertNoJsonLeak(qHtml, 'SpecificationExplorer questions tab');

  // Plans & Timeline tab mounts TaskTimeline with KPI tiles, phase index badge, and zero task-kv tables
  const timelineHtml = renderToStaticMarkup(
    createElement(SpecificationExplorer, {workspace: w, selection, section: 'timeline', navigate: () => {}, onRead: () => {}}),
  );
  assert.match(timelineHtml, /GUI Refactor Plan/);
  assert.match(timelineHtml, /Human-first Spec\/YAML readers/);
  assert.match(timelineHtml, /timeline-stage-tiles/);
  assert.match(timelineHtml, /timeline-phase-index/);
  assert.doesNotMatch(timelineHtml, /<dl[^>]*task-kv/);
  assertNoJsonLeak(timelineHtml, 'SpecificationExplorer timeline tab');

  // Retired 'raw' section is no longer mapped; v2 specs fall back to default Flowchart tab and omit Raw YAML
  const rawFallbackHtml = renderToStaticMarkup(
    createElement(SpecificationExplorer, {workspace: w, selection, section: 'raw', navigate: () => {}, onRead: () => {}}),
  );
  assert.match(rawFallbackHtml, /id="spec-panel-flows"/);
  assert.doesNotMatch(rawFallbackHtml, /data-testid="spec-raw-yaml"/);
  assert.doesNotMatch(rawFallbackHtml, />Raw YAML</);
});

test('ReadOnlyViewer defaults YAML artifacts to StructuredYamlView and preserves Markdown rendering', () => {
  const yamlText = stringify(buildSpecFixture().data);
  const yamlContent = {
    kind: 'artifact' as const,
    title: 'Focused Human-First GUI',
    path: SPEC_PATH,
    text: yamlText,
  };
  assert.equal(isStructuredYamlContent(yamlContent), true);

  // Markdown files stay in AdmittedMarkdown
  const mdContent = {
    kind: 'note' as const,
    title: 'Architecture Note',
    path: 'notes/arch.md',
    text: '---\nid: note-1\n---\n# Heading\nBody text.',
  };
  assert.equal(isStructuredYamlContent(mdContent), false);
  const mdHtml = renderToStaticMarkup(createElement(AdmittedMarkdown, {content: mdContent}));
  assert.match(mdHtml, /<h1>Heading<\/h1>/);

  // AdmittedYaml renders StructuredYamlView by default with zero JSON leaks
  const structuredHtml = renderToStaticMarkup(
    createElement(AdmittedYaml, {content: yamlContent, family: 'specification', viewMode: 'structured'}),
  );
  assert.match(structuredHtml, /data-artifact-family="specification-v3"/);
  assert.match(structuredHtml, /Eliminate raw JSON pills/);
  assertNoJsonLeak(structuredHtml, 'ReadOnlyViewer AdmittedYaml structured');

  // JSON files are also admitted into StructuredYamlView as Structured JSON with tables/gauges
  const jsonContent = {
    kind: 'project-file' as const,
    title: 'metrics.json',
    path: 'reports/metrics.json',
    text: JSON.stringify({
      title: 'Execution Metrics',
      counts: {total: 5, passed: 5},
      checks: [
        {name: 'lint', status: 'passed'},
        {name: 'unit', status: 'passed'},
      ],
    }),
  };
  assert.equal(isStructuredYamlContent(jsonContent), true);
  assert.equal(structuredContentFormat(jsonContent), 'json');
  const jsonHtml = renderToStaticMarkup(
    createElement(AdmittedYaml, {content: jsonContent, viewMode: 'structured', sourceFormat: 'json'}),
  );
  assert.match(jsonHtml, /Structured JSON/);
  assert.match(jsonHtml, /data-graphic="metric-gauge"/);
  assert.match(jsonHtml, /data-graphic="smart-data-grid"/);
  assertNoJsonLeak(jsonHtml, 'ReadOnlyViewer AdmittedYaml json');
});

test('Overview renders SpecLifecycleBanner cards and exact recordKey jumps while hiding Recent Outcomes and moving In-Flight out of main column', () => {
  const w = buildWorkspaceFixture();
  const lc = w.specLifecycles![0]!;
  const attItem = w.attention!.items[0]!;
  const outcome = w.attention!.recentOutcomes[0]!;

  // Exact recordKey jumps remain intact
  assert.equal(overviewLifecycleJump(w.id, lc, 'spec').recordKey, RECORD_KEY_SPEC);
  assert.equal(overviewLifecycleJump(w.id, lc, 'plan').recordKey, RECORD_KEY_PLAN);
  assert.equal(overviewLifecycleJump(w.id, lc, 'task', 'task-readers').recordKey, RECORD_KEY_TASK);
  assert.equal(overviewAttentionJump(w.id, attItem).recordKey, RECORD_KEY_TASK);
  assert.equal(overviewOutcomeJump(w.id, outcome).recordKey, RECORD_KEY_OUTCOME);

  const html = renderToStaticMarkup(createElement(Overview, {workspace: w, navigate: () => {}}));
  assert.match(html, /Active specifications &amp; plans/);
  assert.match(html, /spec-lifecycle-banner/);
  assert.doesNotMatch(html, /Recent Outcomes/i);
  assert.doesNotMatch(html, /Wave 1 backend contracts accepted/);
  assert.doesNotMatch(html, /In-Flight &amp; Needs Attention/);
  assertNoJsonLeak(html, 'Overview');
});

test('Dashboard hides Recent Outcomes globally while right-sidebar InFlightSidebarPanel and OperationalSidebar follow main view scope', () => {
  const w = buildWorkspaceFixture({projection: 'summary', artifacts: [], timelines: []});
  const otherActive = buildWorkspaceFixture({
    id: 'wb-beta',
    slug: 'Beta Workspace',
    projection: 'summary',
    artifacts: [],
    timelines: [],
    specLifecycles: [],
    attention: {
      basis: 'summary',
      inFlightCount: 1,
      blockedCount: 0,
      reviewingCount: 0,
      executingCount: 1,
      blockingOpenQuestions: 0,
      activeTaskPlans: 0,
      items: [
        {
          id: 'spec-beta-009',
          title: 'Beta Streamline Ingestion',
          family: 'specification',
          stage: 'executing',
          status: 'verified',
          lifecycle: 'active',
          path: '.work-bundle/orchestration/spec/active/spec-beta-009.spec.yaml',
          planId: 'plan-beta-009',
          activeTaskId: 'task-beta-ingest',
          blockingOpenQuestions: 0,
          stageCounts: {total: 3, planned: 1, inProgress: 1, completed: 0, blocked: 0, accepted: 1},
          reason: 'Executing Beta ingestion slice',
          lastUpdated: '2026-11-22',
        },
      ],
      recentOutcomes: [
        {
          id: 'accepted-beta-1',
          family: 'accepted-task-result',
          title: 'Beta outcome hidden',
          planId: 'plan-beta-009',
          taskId: 'task-beta-init',
          verdictOrStatus: 'accepted',
          recordedAt: '2026-11-22T10:00:00Z',
        },
      ],
    },
  });
  const quiet = buildWorkspaceFixture({
    id: 'wb-quiet',
    slug: 'Quiet Workspace',
    projection: 'summary',
    artifacts: [],
    timelines: [],
    specLifecycles: [],
    attention: {
      basis: 'summary',
      inFlightCount: 0,
      blockedCount: 0,
      reviewingCount: 0,
      executingCount: 0,
      blockingOpenQuestions: 0,
      activeTaskPlans: 0,
      items: [],
      recentOutcomes: [],
    },
  });
  const onlyOutcomes = buildWorkspaceFixture({
    id: 'wb-outcomes-only',
    slug: 'Outcomes Only Workspace',
    projection: 'summary',
    artifacts: [],
    timelines: [],
    specLifecycles: [],
    attention: {
      basis: 'summary',
      inFlightCount: 0,
      blockedCount: 0,
      reviewingCount: 0,
      executingCount: 0,
      blockingOpenQuestions: 0,
      activeTaskPlans: 0,
      items: [],
      recentOutcomes: buildAttentionFixture().recentOutcomes,
    },
  });

  const rollup = aggregateDashboardAttention([w, quiet]);
  assert.equal(rollup.inFlightCount, 2);
  assert.equal(rollup.blockedTasks, 1);
  assert.equal(rollup.blockingOpenQuestions, 1);
  assert.equal(rollup.amendmentDivergenceCount, 1);
  assert.equal(rollup.entries.length, 1);
  assert.equal(rollup.recentOutcomes.length, 1);

  const snapshot: Snapshot = {
    revision: 'rev-1',
    capturedAt: '2026-11-21T14:00:00Z',
    workspaces: [w, otherActive, quiet],
    rules: [],
    defects: [],
    invocations: {
      state: 'unavailable',
      window: {from: null, to: null},
      range: null,
      activity: [],
      overall: {samples: 0, medianMs: null},
      frequency: [],
      latency: [],
      failures: [],
      aggregation: '',
    },
    contracts: {catalog: 'v15', families: []},
    diagnostics: [],
  };

  // Dashboard main column neither shows Recent Outcomes nor duplicated main-column In-Flight strip
  const dashHtml = renderToStaticMarkup(createElement(Dashboard, {snapshot, navigate: () => {}, onRead: () => {}}));
  assert.doesNotMatch(dashHtml, /Recent outcomes/i);
  assert.doesNotMatch(dashHtml, /Wave 1 backend contracts accepted/);
  assert.doesNotMatch(dashHtml, /Beta outcome hidden/);
  assert.doesNotMatch(dashHtml, /In-Flight &amp; Needs Attention/);
  assertNoJsonLeak(dashHtml, 'Dashboard');

  // Right sidebar in Dashboard scope aggregates all active workspaces and hides Recent Outcomes
  const dashSidebarHtml = renderToStaticMarkup(
    createElement(OperationalSidebar, {
      scope: 'dashboard',
      workspaces: snapshot.workspaces,
      workspace: w,
      refresh: snapshot.revision,
      navigate: () => {},
    }),
  );
  assert.match(dashSidebarHtml, /In-flight activities/);
  assert.match(dashSidebarHtml, /All workspaces/);
  assert.match(dashSidebarHtml, /WorkBundle Workspace/);
  assert.match(dashSidebarHtml, /Beta Workspace/);
  assert.match(dashSidebarHtml, /Beta Streamline Ingestion/);
  assert.match(dashSidebarHtml, /1 blocking open question/);
  assert.match(dashSidebarHtml, /1 amendment divergence/);
  assert.match(dashSidebarHtml, /Phase: phase-focused-ui/);
  assert.match(dashSidebarHtml, /Task: task-readers/);
  assert.doesNotMatch(dashSidebarHtml, /Recent outcomes/i);
  assert.doesNotMatch(dashSidebarHtml, /Wave 1 backend contracts accepted/);
  assert.doesNotMatch(dashSidebarHtml, /Beta outcome hidden/);
  assertNoJsonLeak(dashSidebarHtml, 'OperationalSidebar(dashboard)');

  // Right sidebar in Workspace scope shows ONLY the selected workspace and hides Recent Outcomes
  const wsSidebarHtml = renderToStaticMarkup(
    createElement(OperationalSidebar, {
      scope: 'workspace',
      workspaces: snapshot.workspaces,
      workspace: w,
      refresh: snapshot.revision,
      navigate: () => {},
    }),
  );
  assert.match(wsSidebarHtml, /In-flight activities/);
  assert.match(wsSidebarHtml, /WorkBundle Workspace/);
  assert.match(wsSidebarHtml, /spec-20261121-002/);
  assert.doesNotMatch(wsSidebarHtml, /All workspaces/);
  assert.doesNotMatch(wsSidebarHtml, /Beta Workspace/);
  assert.doesNotMatch(wsSidebarHtml, /Beta Streamline Ingestion/);
  assert.doesNotMatch(wsSidebarHtml, /Recent outcomes/i);
  assert.doesNotMatch(wsSidebarHtml, /Wave 1 backend contracts accepted/);
  assertNoJsonLeak(wsSidebarHtml, 'OperationalSidebar(workspace)');

  // Quiet workspaces and outcomes-only workspaces render no sidebar in-flight panel noise
  const quietPanelHtml = renderToStaticMarkup(
    createElement(InFlightSidebarPanel, {scope: 'workspace', workspaces: [quiet], workspace: quiet, navigate: () => {}}),
  );
  assert.equal(quietPanelHtml, '');

  const outcomesOnlyPanelHtml = renderToStaticMarkup(
    createElement(InFlightSidebarPanel, {
      scope: 'workspace',
      workspaces: [onlyOutcomes],
      workspace: onlyOutcomes,
      navigate: () => {},
    }),
  );
  assert.equal(outcomesOnlyPanelHtml, '');

  // WorkspaceFleet shows compact attention indicators for active workspace and omits them for quiet workspace
  const fleetHtml = renderToStaticMarkup(
    createElement(WorkspaceFleet, {workspaces: [w, quiet], endDay: '2026-11-21', onOpen: () => {}}),
  );
  assert.match(fleetHtml, /fleet-attention/);
  assert.match(fleetHtml, /2 in flight/);
  assert.match(fleetHtml, /1 blocking Q/);
  assert.match(fleetHtml, /Active: task-readers/);
  assertNoJsonLeak(fleetHtml, 'WorkspaceFleet');
});

test('OpenQuestionsTabView and extractQuestions retain and mark resolved questions across canonical and legacy decision specs', () => {
  // Case A: Canonical resolved question (even with historical blocking: true)
  const canonicalSpec = buildSpecFixture();
  canonicalSpec.data.context = {
    rationale: 'Canonical resolved check.',
    decisions: [
      {
        id: 'DEC-001',
        title: 'Dual-Surface Presentation (OQ-001: A)',
        rationale: 'Aux pane + localhost.',
        obligation_ids: ['REQ-001'],
      },
    ],
    questions: [
      {
        id: 'OQ-001',
        status: 'resolved',
        resolved: true,
        blocking: true,
        uncertainty: 'Confirm tab order?',
        scope: 'REQ-001',
        source: 'Review',
        required_resolution: 'Choose fixed order.',
        advised_options: ['Flowchart first', 'Overview first'],
        resolution: 'Selected Flowchart first in DEC-001.',
        decision_id: 'DEC-001',
      },
    ],
  };

  const canonicalExtracted = extractQuestions(canonicalSpec);
  assert.equal(canonicalExtracted.length, 1);
  assert.equal(canonicalExtracted[0].id, 'OQ-001');

  const canonicalTabHtml = renderToStaticMarkup(
    createElement(OpenQuestionsTabView, {
      questions: canonicalExtracted,
      blockingQuestionCount: 0,
      contextObj: canonicalSpec.data.context as Record<string, unknown>,
      specIndex: null,
      onOpenFlowNode: () => {},
    }),
  );
  assert.match(canonicalTabHtml, /1 resolved/);
  assert.match(canonicalTabHtml, /All 1 question resolved/);
  assert.match(canonicalTabHtml, /Resolved Questions/);
  assert.match(canonicalTabHtml, /Decision: DEC-001/);
  assert.match(canonicalTabHtml, /Selected Flowchart first in DEC-001\./);
  assert.doesNotMatch(canonicalTabHtml, /data-field-key="resolved"/);
  assert.doesNotMatch(canonicalTabHtml, /data-field-key="decision_id"/);
  assert.doesNotMatch(canonicalTabHtml, /0 blocking/);

  // Case B: Legacy spec where context.questions was emptied and OQ-* resolutions live in context.decisions
  const legacySpec: Artifact = {
    ...buildSpecFixture(),
    id: 'spec-legacy-oq',
    data: {
      artifact_type: 'specification',
      schema_version: 2,
      id: 'spec-legacy-oq',
      title: 'Legacy Resolved Spec',
      status: 'draft',
      context: {
        rationale: 'Decisions recorded all OQ resolutions.',
        questions: [],
        decisions: [
          {
            id: 'DEC-2',
            obligation_ids: ['REQ-001'],
            title: 'Reusable Machine Registry (OQ-1: A)',
            rationale: 'Store machines in $WB_CONFIG_ROOT/ssh-remote/machines.yaml.',
          },
          {
            id: 'DEC-3',
            obligation_ids: ['REQ-002'],
            title: 'Concise Danger ACL (OQ-2)',
            rationale: 'Keep concise 3-factor denylist.',
          },
        ],
      },
    },
  };
  const legacyExtracted = extractQuestions(legacySpec);
  assert.equal(legacyExtracted.length, 2);
  assert.equal(legacyExtracted[0].id, 'OQ-1');
  assert.equal(legacyExtracted[0].status, 'resolved');
  assert.equal(legacyExtracted[0].decision_id, 'DEC-2');
  assert.match(String(legacyExtracted[0].resolution), /Option A — Store machines/);

  const legacyWorkspace = buildWorkspaceFixture({
    id: 'ws-legacy',
    slug: 'Legacy WS',
    specifications: [legacySpec],
    artifacts: [legacySpec],
    specLifecycles: [],
    attention: undefined,
    timelines: [],
    latestSpec: legacySpec,
  });

  const legacyExplorerHtml = renderToStaticMarkup(
    createElement(SpecificationExplorer, {
      workspace: legacyWorkspace,
      selection: {
        ...initialSelection,
        view: 'workspace',
        workspaceId: legacyWorkspace.id,
        operation: 'specifications',
        specificationId: legacySpec.id,
        specificationPath: legacySpec.path,
        specificationFamily: legacySpec.family,
        artifactPath: legacySpec.path,
        artifactFamily: legacySpec.family,
        breadcrumbs: [legacySpec.path],
      },
      section: 'questions',
      navigate: () => {},
      onRead: () => {},
    }),
  );
  assert.match(legacyExplorerHtml, /Open Questions.*?2/);
  assert.match(legacyExplorerHtml, /2 resolved/);
  assert.match(legacyExplorerHtml, /All 2 questions resolved/);
  assert.match(legacyExplorerHtml, /Decision: DEC-2/);
  assert.match(legacyExplorerHtml, /Option A — Store machines/);
  assert.doesNotMatch(legacyExplorerHtml, /No open questions recorded\./);

  // Case C: Deduplication & decision_id enrichment when both context.questions and context.decisions reference OQ-1
  const dedupeSpec = buildSpecFixture();
  dedupeSpec.data.context = {
    decisions: [{id: 'DEC-9', title: 'Settle choice (OQ-1: B)', rationale: 'Chosen B.'}],
    questions: [{id: 'OQ-1', status: 'resolved', uncertainty: 'Choice?', resolution: 'Chosen B.'}],
  };
  const dedupeExtracted = extractQuestions(dedupeSpec);
  assert.equal(dedupeExtracted.length, 1);
  assert.equal(dedupeExtracted[0].decision_id, 'DEC-9');
});

test('OpenQuestionsTabView renders DEC-7 Tendency Badges, Recommended pill, and Tradeoffs callout alongside legacy string options', () => {
  const html = renderToStaticMarkup(
    createElement(OpenQuestionsTabView, {
      questions: [
        {
          id: 'OQ-TENDENCY',
          status: 'open',
          blocking: true,
          uncertainty: 'How should session persistence work across restarts?',
          required_resolution: 'Pick a long-term auth model.',
          advised_options: [
            {
              id: 'OPT-A',
              label: 'Preferred port 43127 + scoped ticket',
              tendency: 'fundamental',
              summary: 'Fixes root port-churn and first-open friction permanently.',
              recommended: true,
            },
            {
              label: 'Static port only',
              tendency: 'incremental-compromise',
              summary: 'Preserves cookies after login without scoped ticket.',
              tradeoffs: 'First open still hits login screen.',
            },
            {
              label: 'Temporary bridge cookie',
              tendency: 'transitional-compromise',
              summary: 'Bridges until OAuth lands.',
              tradeoffs: 'Requires follow-up cleanup.',
            },
            {
              label: 'Keep current 8h cookie',
              tendency: 'conservative-deferral',
              summary: 'Defers auth refactor to next milestone.',
              tradeoffs: 'Repeated login friction continues.',
            },
            {
              label: 'Auto-login on localhost',
              tendency: 'convenience-tradeoff',
              summary: 'Removes all auth prompts.',
              tradeoffs: 'Weakens localhost isolation.',
            },
          ],
        },
        {
          id: 'OQ-LEGACY',
          status: 'open',
          blocking: false,
          uncertainty: 'Legacy string options still render cleanly?',
          advised_options: ['Plain Option A', 'Plain Option B'],
        },
      ],
      contextObj: null,
      blockingQuestionCount: 1,
      specIndex: null,
      onOpenFlowNode: () => {},
    }),
  );

  assert.match(html, /data-option-tendency="fundamental"/);
  assert.match(html, /One-time fundamental/);
  assert.match(html, /Recommended/);
  assert.match(html, /OPT-A/);
  assert.match(html, /data-option-tendency="incremental-compromise"/);
  assert.match(html, /Incremental compromise/);
  assert.match(html, /data-option-tendency="transitional-compromise"/);
  assert.match(html, /Transitional compromise/);
  assert.match(html, /data-option-tendency="conservative-deferral"/);
  assert.match(html, /Conservative deferral/);
  assert.match(html, /data-option-tendency="convenience-tradeoff"/);
  assert.match(html, /Convenience tradeoff/);
  assert.match(html, /Tradeoffs \/ remaining debt/);
  assert.match(html, /First open still hits login screen\./);
  // Legacy plain-string options still render cleanly without broken badges
  assert.match(html, /Plain Option A/);
  assert.match(html, /Plain Option B/);
  assertNoJsonLeak(html, 'OpenQuestionsTabView DEC-7 tendency badges');
});

test('SpecificationExplorer extractObligations and extractDecisions collect root + business_flow + implementation_flow nodes and fall back to parent spec via source_ids', () => {
  const nodeCenteredSpec: Artifact = {
    ...buildSpecFixture(),
    id: 'spec-node-centered-explorer',
    schemaVersion: 3,
    path: '.work-bundle/orchestration/spec/active/spec-node-centered-explorer.spec.yaml',
    data: {
      artifact_type: 'specification',
      schema_version: 3,
      id: 'spec-node-centered-explorer',
      title: 'Node-Centered Specification Explorer',
      status: 'verified',
      date_created: '2026-12-12',
      last_updated: '2026-12-12',
      obligations: [
        {id: 'CON-001', kind: 'constraint', text: 'Keep GUI strictly read-only.'},
        {id: 'REQ-SHARED', kind: 'requirement', text: 'Root copy wins on duplicate ID.'},
      ],
      context: {
        decisions: [
          {id: 'DEC-ROOT', title: 'Global Read-Only Boundary', rationale: 'GUI never mutates orchestration records.'},
        ],
        questions: [],
      },
      business_flow: {
        source_basis: {kind: 'authored', availability: 'available', summary: 'Node-centered business flow.', repository_ids: ['work-bundle-gui']},
        nodes: [
          {
            id: 'bf-compat',
            kind: 'capability',
            title: 'GUI Compatibility',
            summary: 'Keep GUI synchronized.',
            repository_ids: ['work-bundle-gui'],
            obligation_ids: ['REQ-008', 'REQ-SHARED'],
            obligations: [
              {id: 'REQ-008', kind: 'requirement', text: 'Collect node-centered obligations and decisions in SpecificationExplorer.'},
              {id: 'REQ-SHARED', kind: 'requirement', text: 'Duplicate in business_flow should deduplicate cleanly.'},
            ],
            context: {
              decisions: [
                {
                  id: 'DEC-014',
                  title: 'Node-Centered Authoring (OQ-014: A)',
                  rationale: 'Anchor local obligations, decisions, and questions on flowchart nodes.',
                  obligation_ids: ['REQ-008'],
                },
              ],
            },
          },
        ],
        relations: [],
      },
      implementation_flow: {
        nodes: [
          {
            id: 'if-compat',
            kind: 'action',
            title: 'SpecificationExplorer Extractor',
            summary: 'Scan both root and flow nodes.',
            repository_ids: ['work-bundle-gui'],
            business_target_ids: ['bf-compat'],
            obligation_ids: ['REQ-008', 'REQ-IF-002', 'CON-001'],
            obligations: [
              {id: 'REQ-IF-002', kind: 'requirement', text: 'Fallback to parent spec obligations via source_ids.'},
            ],
            context: {
              decisions: [
                {
                  id: 'DEC-014',
                  title: 'Duplicate DEC-014 on impl node',
                  rationale: 'Must deduplicate cleanly.',
                },
                {
                  id: 'DEC-IF-002',
                  title: 'Parent Spec Obligation Fallback',
                  rationale: 'Resolve task source_ids when task.source_obligations is omitted.',
                  obligation_ids: ['REQ-IF-002'],
                },
              ],
            },
          },
        ],
        relations: [],
      },
    },
  };

  // 1. Direct extractors collect root + business_flow + implementation_flow deduplicated cleanly
  const obligations = extractObligations(nodeCenteredSpec);
  assert.deepEqual(
    obligations.map(o => o.id),
    ['CON-001', 'REQ-SHARED', 'REQ-008', 'REQ-IF-002'],
  );
  assert.equal(obligations.find(o => o.id === 'REQ-SHARED')?.text, 'Root copy wins on duplicate ID.');

  const decisions = extractDecisions(nodeCenteredSpec);
  assert.deepEqual(
    decisions.map(d => d.id),
    ['DEC-ROOT', 'DEC-014', 'DEC-IF-002'],
  );

  // extractQuestions also derives resolved OQ-014 from node-anchored DEC-014
  const derivedQuestions = extractQuestions(nodeCenteredSpec);
  assert.ok(derivedQuestions.some(q => q.id === 'OQ-014' && q.decision_id === 'DEC-014'));

  // 2. Task without source_obligations falls back to parent spec via source_ids (covering both root and node-anchored obligations)
  const taskFallbackArtifact: Artifact = {
    id: 'task-6-fallback',
    family: 'task',
    artifactType: 'task',
    title: 'Task Relying on Parent Spec Fallback',
    schemaVersion: 4,
    status: 'planned',
    lifecycle: 'active',
    path: '.work-bundle/orchestration/plan/active/plan-node/phase-2/task-6-fallback.task.yaml',
    data: {
      artifact_type: 'task',
      schema_version: 4,
      id: 'task-6-fallback',
      plan_id: 'plan-node',
      phase_id: 'phase-2',
      name: 'Task Relying on Parent Spec Fallback',
      source_ids: ['REQ-008', 'REQ-IF-002', 'CON-001'],
    },
    references: [],
  };
  const fallbackObls = extractObligations(taskFallbackArtifact, nodeCenteredSpec);
  assert.deepEqual(
    fallbackObls.map(o => o.id),
    ['REQ-008', 'REQ-IF-002', 'CON-001'],
  );

  // Task WITH explicit source_obligations preserves its own records (normalizing source_id -> id) without overriding
  const taskExplicitArtifact: Artifact = {
    ...taskFallbackArtifact,
    id: 'task-6-explicit',
    data: {
      ...taskFallbackArtifact.data,
      id: 'task-6-explicit',
      source_obligations: [{source_id: 'REQ-008', semantic: 'Explicit task-local obligation text.'}],
    },
  };
  const explicitObls = extractObligations(taskExplicitArtifact, nodeCenteredSpec);
  assert.equal(explicitObls.length, 1);
  assert.equal(explicitObls[0]?.id, 'REQ-008');
  assert.equal(explicitObls[0]?.semantic, 'Explicit task-local obligation text.');

  // 3. SpecificationExplorer renders node-centered Requirements tab and task parent-spec fallback cleanly
  const planArt: Artifact = {
    id: 'plan-node',
    family: 'root-plan',
    artifactType: 'root-plan',
    title: 'Node Plan',
    schemaVersion: 2,
    status: 'verified',
    lifecycle: 'active',
    path: '.work-bundle/orchestration/plan/active/plan-node.plan.yaml',
    data: {artifact_type: 'root-plan', schema_version: 2, id: 'plan-node', source_spec_id: nodeCenteredSpec.id},
    references: [],
  };
  const phaseArt: Artifact = {
    id: 'phase-2',
    family: 'phase',
    artifactType: 'phase',
    title: 'Phase 2',
    schemaVersion: 3,
    status: 'planned',
    lifecycle: 'active',
    path: '.work-bundle/orchestration/plan/active/plan-node/phase-2.phase.yaml',
    data: {artifact_type: 'phase', schema_version: 3, id: 'phase-2', plan_id: 'plan-node'},
    references: [],
  };
  const ws = buildWorkspaceFixture({
    specifications: [nodeCenteredSpec],
    artifacts: [nodeCenteredSpec, planArt, phaseArt, taskFallbackArtifact],
    relationships: [
      {source: planArt.path, target: nodeCenteredSpec.path, field: 'source_spec_id'},
      {source: phaseArt.path, target: planArt.path, field: 'plan_id'},
      {source: taskFallbackArtifact.path, target: phaseArt.path, field: 'phase_id'},
      {source: taskFallbackArtifact.path, target: planArt.path, field: 'plan_id'},
    ],
    specLifecycles: [],
    timelines: [],
    latestSpec: nodeCenteredSpec,
  });

  const specReqHtml = renderToStaticMarkup(
    createElement(SpecificationExplorer, {
      workspace: ws,
      selection: {
        ...initialSelection,
        view: 'workspace',
        workspaceId: ws.id,
        operation: 'specifications',
        specificationId: nodeCenteredSpec.id,
        specificationPath: nodeCenteredSpec.path,
        specificationFamily: nodeCenteredSpec.family,
        breadcrumbs: [nodeCenteredSpec.path],
      },
      section: 'requirements',
      navigate: () => {},
      onRead: () => {},
    }),
  );
  assert.match(specReqHtml, /REQ-008/);
  assert.match(specReqHtml, /REQ-IF-002/);
  assert.match(specReqHtml, /DEC-014/);
  assert.match(specReqHtml, /DEC-IF-002/);
  assert.match(specReqHtml, /bf-compat/);
  assert.match(specReqHtml, /if-compat/);
  assertNoJsonLeak(specReqHtml, 'SpecificationExplorer node-centered requirements');

  const taskReqHtml = renderToStaticMarkup(
    createElement(SpecificationExplorer, {
      workspace: ws,
      selection: {
        ...initialSelection,
        view: 'workspace',
        workspaceId: ws.id,
        operation: 'specifications',
        specificationId: nodeCenteredSpec.id,
        specificationPath: nodeCenteredSpec.path,
        specificationFamily: nodeCenteredSpec.family,
        artifactPath: taskFallbackArtifact.path,
        artifactFamily: taskFallbackArtifact.family,
        breadcrumbs: [nodeCenteredSpec.path, taskFallbackArtifact.path],
      },
      section: 'requirements',
      navigate: () => {},
      onRead: () => {},
    }),
  );
  assert.match(taskReqHtml, /REQ-008/);
  assert.match(taskReqHtml, /Collect node-centered obligations and decisions in SpecificationExplorer\./);
  assert.match(taskReqHtml, /REQ-IF-002/);
  assert.match(taskReqHtml, /CON-001/);
  assertNoJsonLeak(taskReqHtml, 'SpecificationExplorer task parent-spec fallback requirements');
});

test('extractQuestions sorts root, node-anchored, and decision-derived questions in deterministic natural ID order while keeping ID-less questions stably at the end', () => {
  const unsortedSpec: Artifact = {
    ...buildSpecFixture(),
    id: 'spec-oq-order',
    data: {
      artifact_type: 'specification',
      schema_version: 3,
      id: 'spec-oq-order',
      title: 'Natural OQ Order Spec',
      status: 'draft',
      context: {
        questions: [
          {id: 'OQ-010', uncertainty: 'Tenth question?', blocking: false},
          {uncertainty: 'First unnumbered question?', blocking: false},
          {id: 'OQ-002', uncertainty: 'Second question?', blocking: true},
        ],
        decisions: [
          {id: 'DEC-9', title: 'Derived decision (OQ-009: A)', rationale: 'Resolved ninth question.'},
        ],
      },
      business_flow: {
        nodes: [
          {
            id: 'bf-a',
            title: 'Node A',
            summary: 'Owns OQ-003 and OQ-001.',
            context: {
              questions: [
                {id: 'OQ-003', uncertainty: 'Third question?', blocking: true},
                {uncertainty: 'Second unnumbered question?', blocking: false},
                {id: 'OQ-001', uncertainty: 'First question?', blocking: true},
              ],
            },
          },
        ],
        relations: [],
      },
      implementation_flow: {nodes: [], relations: []},
    },
  };

  const ordered = extractQuestions(unsortedSpec);
  assert.deepEqual(
    ordered.map(q => q.id ?? null),
    ['OQ-001', 'OQ-002', 'OQ-003', 'OQ-009', 'OQ-010', null, null],
  );
  assert.deepEqual(
    ordered.slice(-2).map(q => q.uncertainty),
    ['First unnumbered question?', 'Second unnumbered question?'],
  );
});

test('open questions without an explicit blocking flag default to blocking across specFlowModel, SpecificationExplorer, and SpecTabPanels', () => {
  const defaultBlockingSpec: Artifact = {
    ...buildSpecFixture(),
    id: 'spec-default-blocking',
    data: {
      artifact_type: 'specification',
      schema_version: 3,
      id: 'spec-default-blocking',
      title: 'Default Blocking Spec',
      status: 'draft',
      context: {
        questions: [
          {id: 'OQ-IMPLICIT', status: 'open', uncertainty: 'Omitted blocking flag should default to blocking?'},
          {id: 'OQ-NONBLOCKING', status: 'open', blocking: false, uncertainty: 'Explicit false stays non-blocking?'},
          {id: 'OQ-RESOLVED', status: 'resolved', uncertainty: 'Resolved question is never blocking?'},
        ],
      },
      business_flow: {
        source_basis: {kind: 'authored', availability: 'available', summary: 'Default blocking check.', repository_ids: ['work-bundle-gui']},
        nodes: [
          {
            id: 'bf-default-blocking',
            kind: 'capability',
            title: 'Default Blocking Node',
            summary: 'Carries implicit blocking question.',
            context: {
              questions: [
                {id: 'OQ-NODE-IMPLICIT', status: 'open', uncertainty: 'Node question omitting blocking defaults to blocking?'},
              ],
            },
          },
        ],
        relations: [],
      },
      implementation_flow: {nodes: [], relations: []},
    },
  };

  const ws = buildWorkspaceFixture({
    specifications: [defaultBlockingSpec],
    artifacts: [defaultBlockingSpec],
    specLifecycles: [],
    timelines: [],
    latestSpec: defaultBlockingSpec,
  });

  const selection: Selection = {
    ...initialSelection,
    view: 'workspace',
    workspaceId: ws.id,
    operation: 'specifications',
    specificationId: defaultBlockingSpec.id,
    specificationPath: defaultBlockingSpec.path,
    specificationFamily: defaultBlockingSpec.family,
    breadcrumbs: [defaultBlockingSpec.path],
  };

  // specFlowModel computes 1 blocking Q badge on the node via isBlockingOpenQuestion (blocking !== false)
  const specIndex = buildSpecAttributeIndex(defaultBlockingSpec.data);
  const nodeBadges = specIndex.byNodeId.get('bf-default-blocking')?.badges ?? [];
  assert.ok(
    nodeBadges.some(b => b.key === 'blocking-q' && b.label === '1 blocking Q'),
    `expected 1 blocking Q badge on bf-default-blocking, got ${JSON.stringify(nodeBadges)}`,
  );

  // Tab header counts both root and node implicit blocking questions (2 blocking)
  const flowHtml = renderToStaticMarkup(
    createElement(SpecificationExplorer, {workspace: ws, selection, section: 'flows', navigate: () => {}, onRead: () => {}}),
  );
  assert.match(flowHtml, /2 blocking/);

  // Open Questions tab classifies both omitted-blocking questions in Blocking Questions and explicit false in Non-Blocking
  const qHtml = renderToStaticMarkup(
    createElement(SpecificationExplorer, {workspace: ws, selection, section: 'questions', navigate: () => {}, onRead: () => {}}),
  );
  assert.equal((qHtml.match(/class="oq-card is-blocking"/g) ?? []).length, 2);
  assert.equal((qHtml.match(/class="oq-card is-open"/g) ?? []).length, 1);
  assert.equal((qHtml.match(/class="oq-card is-resolved"/g) ?? []).length, 1);
});
