import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {stringify} from 'yaml';
import {resolveTestToolkitRoot} from './fixtures.ts';
import {
  ORCHESTRATION_ARTIFACT_FAMILIES,
  StructuredYamlView,
  buildStructuredSections,
  detectOrchestrationFamily,
  detectStructuredFormat,
  parseStructuredContent,
  parseStructuredYaml,
  type KnownOrchestrationFamily,
} from '../src/components/StructuredYamlView.tsx';
import {SpecificationExplorerView} from '../src/components/workspace/SpecificationExplorer.tsx';
import {initialSelection} from '../src/state.ts';
import type {Artifact, Workspace} from '../shared/contracts.ts';
import {ExecutionOutcomeVisual} from '../src/components/ArtifactGraphicSections.tsx';
import {TruthBasisVisual} from '../src/components/TruthBasisVisual.tsx';
import {
  SpecLifecycleBanner,
  buildStageCountSegments,
  resolveLifecycleSteps,
} from '../src/components/SpecLifecycleBanner.tsx';
import {
  LiveWorkersPanel,
  partitionWorkers,
} from '../src/components/LiveWorkersPanel.tsx';
import type {LifecycleStage, SpecLifecycleSummary} from '../shared/contracts.ts';
import type {LiveExecutionSnapshot} from '../shared/live-execution.ts';

/** Assert rendered HTML has zero raw JSON.stringify leaks such as {"key":...} or [{"key":...}]. */
function assertNoJsonLeak(html: string, label: string): void {
  assert.doesNotMatch(
    html,
    /\{\s*&quot;[^&]+&quot;\s*:|\[\s*\{\s*&quot;|\{"[a-zA-Z0-9_]+":|\[\{"/,
    `${label} leaked raw JSON.stringify output into HTML: ${html.slice(0, 400)}`,
  );
}

const ARTIFACT_FIXTURES: Record<KnownOrchestrationFamily, {data: Record<string, unknown>; expectedText: string[]}> = {
  'specification-v3': {
    data: {
      artifact_type: 'specification',
      schema_version: 2,
      id: 'spec-20261121-002',
      title: 'WorkBundle GUI Focused Refactor',
      project: 'work-bundle-workspace',
      status: 'verified',
      date_created: '2026-11-21',
      last_updated: '2026-11-21',
      component: 'work-bundle-gui',
      repository_ids: ['work-bundle-gui', 'work-bundle-main'],
      initial_user_purpose: 'Elevate work-bundle-gui into focused topic views with zero raw JSON leaks.',
      purpose: 'Human-first specification and plan readers.',
      execution_workspace: {isolation: 'required', profile: 'default', cleanup: 'after_integration'},
      scope: {in_scope: ['Spec reader', 'Plan tracker'], out_of_scope: ['PTY terminals']},
      obligations: [
        {id: 'REQ-001', kind: 'requirement', text: 'Render all 10 artifact families as structured HTML.'},
        {id: 'CON-001', kind: 'constraint', text: 'Preserve plugin-core-independence.'},
      ],
      truth_basis: {
        conflict_status: 'clear',
        as_is_evidence: ['SpecificationExplorer leaks JSON.stringify pills.'],
        expected_delta: ['REQ-001'],
      },
      context: {
        rationale: 'Structured HTML replaces raw YAML dumps.',
        decisions: [
          {id: 'DEC-001', title: 'Dual-Surface Presentation', rationale: 'Aux pane plus localhost browser.'},
        ],
        questions: [
          {id: 'OQ-001', status: 'open', blocking: true, question: 'Confirm aux pane layout?'},
        ],
      },
      business_flow: {
        nodes: [{id: 'bf-human', kind: 'capability', title: 'Human-First Artifacts', summary: 'Clean topic views.'}],
        gaps: [{id: 'gap-json', kind: 'behavior-correction', summary: 'Eliminate JSON pills.'}],
        relations: [{id: 'rel-1', kind: 'supports', source_id: 'bf-human', target_id: 'bf-live', label: 'frames state'}],
      },
      implementation_flow: {
        nodes: [{id: 'if-readers', kind: 'component', title: 'Structured Readers', summary: 'Typed YAML sections.'}],
        relations: [],
      },
      knowledge_disposition: {disposition: 'required', rationale: 'Updates GUI architecture notes.'},
      __digest: 'deadbeef',
    },
    expectedText: [
      'WorkBundle GUI Focused Refactor',
      'Elevate work-bundle-gui into focused topic views',
      'REQ-001',
      'Dual-Surface Presentation',
      'Human-First Artifacts',
      'Updates GUI architecture notes.',
    ],
  },
  'outline-specification-v3': {
    data: {
      artifact_type: 'outline-specification',
      schema_version: 3,
      id: 'outline-20261203-001',
      project: 'work-bundle-workspace',
      title: 'Flow-First Architecture Roadmap',
      purpose: 'Coordinate staged flow-first outline upgrades across toolkit and GUI.',
      status: 'verified',
      date_created: '2026-12-03',
      last_updated: '2026-12-03',
      repository_ids: ['work-bundle-main', 'work-bundle-gui'],
      source_knowledge: [
        {path: '.work-bundle/knowledge/notes/arch/outlines.md', constraint: 'Keep legacy .outline.md readable.'},
      ],
      outcomes: [{id: 'OUT-gui-v3', statement: 'Render outline-specification-v3 sections cleanly.'}],
      boundaries: [{id: 'CON-no-dag', statement: 'Outlines remain coarse stage records, not task DAGs.'}],
      business_flow_outline: [
        {
          id: 'FLOW-outline-admission',
          title: 'Admit and display v3 outlines',
          kind: 'primary',
          summary: 'Load catalog-v16 and render typed outline sections.',
          steps: ['Load catalog-v16 primary schema', 'Render typed outline sections in GUI'],
          stage_ids: ['stage-core-contract', 'stage-gui-view'],
        },
      ],
      modules: [
        {
          id: 'MOD-gui-reader',
          title: 'GUI Structured Reader',
          responsibility: 'Present v3 YAML outlines and legacy v1/v2 outlines.',
          owns: ['StructuredYamlView outline blueprints', 'Stage contract ref badges'],
          excludes: ['Toolkit schema mutation'],
          repository_id: 'work-bundle-gui',
        },
      ],
      contracts: [
        {
          id: 'CTR-outline-v3-schema',
          kind: 'schema',
          owner_stage_id: 'stage-core-contract',
          consumer_stage_ids: ['stage-gui-view'],
          producer_module_id: 'MOD-core-store',
          consumer_module_ids: ['MOD-gui-reader'],
          statement: 'Pure-YAML .outline.yaml uses schema_version 3 and typed FLOW/MOD/CTR arrays.',
          source_ids: ['OUT-gui-v3'],
        },
      ],
      allocated_rules: ['wb-truth-basis-evidence', 'verification-evidence-before-claim'],
      allocated_skills: ['dev-test-driven-development'],
      stages: [
        {
          id: 'stage-core-contract',
          title: 'Core Contract & Store',
          intended_outcome: 'Freeze outline-specification-v3 schema and catalog-v16.',
          source_ids: ['OUT-gui-v3'],
          disposition: 'accepted',
          specification_id: 'spec-20261203-core',
          execution_path: 'full',
          produces_contract_ids: ['CTR-outline-v3-schema'],
          allocated_rules: ['wb-truth-basis-evidence'],
          closure: {plan_id: 'plan-20261203-core', final_review: {id: 'final-core', sha256: 'a'.repeat(64)}},
          reason: null,
        },
        {
          id: 'stage-gui-view',
          title: 'GUI Outline V3 Presentation',
          intended_outcome: 'Render v3 sections while keeping v1/v2 outlines readable.',
          source_ids: ['OUT-gui-v3'],
          disposition: 'selected',
          specification_id: 'spec-20261203-gui',
          execution_path: 'full',
          consumes_contract_ids: ['CTR-outline-v3-schema'],
          allocated_skills: ['dev-test-driven-development'],
          closure: null,
          reason: null,
        },
      ],
      completion: {state: 'open', summary: null},
      notes: 'Keep outline views expressive without inventing cross-stage task DAGs.',
    },
    expectedText: [
      'Flow-First Architecture Roadmap',
      'FLOW-outline-admission',
      'MOD-gui-reader',
      'CTR-outline-v3-schema',
      'GUI Outline V3 Presentation',
      'spec-20261203-gui',
      'wb-truth-basis-evidence',
      'dev-test-driven-development',
      'Keep outline views expressive without inventing cross-stage task DAGs.',
    ],
  },
  'task-plan-v3': {
    data: {
      artifact_type: 'task-plan',
      schema_version: 2,
      id: 'task-plan-20261121-001',
      project: 'work-bundle-workspace',
      title: 'Quick CSS Audit Plan',
      source_spec_id: 'spec-20261121-002',
      status: 'verified',
      date_created: '2026-11-21',
      last_updated: '2026-11-21',
      goal: 'Verify responsive widths on narrow panes.',
      methodology: {primary: 'dev-test-driven-development'},
      scope: {included: ['src/styles.css']},
      steps: ['Measure desktop width', 'Verify 768px breakpoint'],
      essential_checks: [{name: 'typecheck', command: 'pnpm run typecheck'}],
      stopping_conditions: ['Zero clipping regressions'],
      outcome: {
        summary: 'All checks passed cleanly.',
        controller_assessment: 'Accepted',
        validation_outcomes: [{id: 'val-1', status: 'passed'}],
        knowledge_disposition: 'none',
      },
    },
    expectedText: ['Quick CSS Audit Plan', 'Measure desktop width', 'Zero clipping regressions', 'All checks passed cleanly.'],
  },
  'plan-v2': {
    data: {
      artifact_type: 'root-plan',
      schema_version: 2,
      id: 'plan-20261121-001',
      goal: 'Deliver focused GUI views and live worker telemetry.',
      purpose: 'Implement spec-20261121-002 across 4 phases.',
      source_spec_id: 'spec-20261121-002',
      status: 'verified',
      date_created: '2026-11-21',
      last_updated: '2026-11-21',
      repository_ids: ['work-bundle-gui', 'work-bundle-main'],
      strategy: {approach: 'Wave-parallel isolated worktrees'},
      phase_index: [
        {id: 'phase-core-contracts', order: 1, title: 'Core Contracts', status: 'completed'},
        {id: 'phase-focused-ui', order: 2, title: 'Focused UI', status: 'in-progress'},
      ],
      risks: [{id: 'risk-1', summary: 'Preserve frozen pnpm-lock.yaml'}],
      completion_criteria: ['All suites pass without regressions.'],
    },
    expectedText: ['Deliver focused GUI views', 'Core Contracts', 'Focused UI', 'Preserve frozen pnpm-lock.yaml'],
  },
  'phase-v3': {
    data: {
      artifact_type: 'phase',
      schema_version: 3,
      id: 'phase-focused-ui',
      plan_id: 'plan-20261121-001',
      name: 'Focused UI Readers',
      status: 'in-progress',
      order: 2,
      date_created: '2026-11-21',
      last_updated: '2026-11-21',
      depends_on: ['phase-core-contracts'],
      source_ids: ['REQ-001', 'REQ-002'],
      task_index: [{id: 'task-gui-spec-and-yaml-readers', order: 2, status: 'in-progress'}],
      barriers: ['Wave 1 backend contracts landed'],
      validation: [{id: 'VAL-GUI-SPEC-HTML', expected: 'Exit 0'}],
      completion_criteria: ['Zero JSON.stringify leaks'],
      allocated_rules: [{id: 'ui-communication-clarity', requirement: 'Concise HTML copy'}],
      allocated_skills: [{name: 'dev-test-driven-development'}],
    },
    expectedText: ['Focused UI Readers', 'task-gui-spec-and-yaml-readers', 'Wave 1 backend contracts landed', 'ui-communication-clarity'],
  },
  'task-v5': {
    data: {
      artifact_type: 'task',
      schema_version: 4,
      id: 'task-gui-spec-and-yaml-readers',
      plan_id: 'plan-20261121-001',
      phase_id: 'phase-focused-ui',
      name: 'Human-first Spec/YAML HTML readers',
      status: 'planned',
      order: 2,
      task_type: 'implementation',
      date_created: '2026-11-21',
      last_updated: '2026-11-21',
      depends_on: ['task-gui-shell-and-live-refresh'],
      source_ids: ['REQ-001', 'REQ-002'],
      source_node_ids: ['if-spec-plan-html-refactor'],
      source_obligations: [{source_id: 'REQ-001', semantic: 'Render all 10 artifact families cleanly.'}],
      truth_basis: {conflict_status: 'clear', purpose: 'Human-first readers'},
      source_files: ['work-bundle-gui/src/components/ReadOnlyViewer.tsx'],
      target_files: ['work-bundle-gui/src/components/StructuredYamlView.tsx'],
      forbidden_files: ['work-bundle-main/scripts/orch.py'],
      target_symbols: ['StructuredYamlView', 'SpecLifecycleBanner'],
      interfaces: {consumes: ['SpecLifecycleSummary'], produces: ['StructuredYamlView']},
      steps: ['Implement SpecLifecycleBanner.tsx', 'Implement StructuredYamlView.tsx'],
      validation: [{id: 'VAL-GUI-SPEC-HTML', kind: 'process', expected: 'Exit 0'}],
      evidence_capability: {result: 'mapped', reason: 'Direct process test oracle'},
      completion_criteria: ['typecheck and test:frontend pass completely.'],
      methodology: {primary: 'dev-test-driven-development'},
      executor_profile: {capability: 'judgment', context_mode: 'compiled-brief'},
      acceptance_review: {required: false, verdict: 'pending', findings: []},
      allocated_rules: [{id: 'wb-truth-basis-evidence', requirement: 'Verify facts first'}],
      allocated_skills: [{name: 'dev-test-driven-development'}],
      handoff_contract: 'executor-result-v2',
    },
    expectedText: [
      'Human-first Spec/YAML HTML readers',
      'Render all 10 artifact families cleanly.',
      'Implement SpecLifecycleBanner.tsx',
      'StructuredYamlView',
      'work-bundle-main/scripts/orch.py',
      'executor-result-v2',
    ],
  },
  'compiled-task-brief': {
    data: {
      task_brief: {
        schema_version: 2,
        plan_id: 'plan-20261212-focus',
        phase_id: 'phase-2-gui-compat',
        task_id: 'task-6-gui-artifact-compatibility',
        depends_on: ['task-1-schemas-and-stage-metrics'],
        accepted_dependencies: [
          {
            task_id: 'task-1-schemas-and-stage-metrics',
            accepted_result_id: 'accepted-task-1',
            product_sha256: 'a'.repeat(64),
            executor_result: {id: 'result-task-1', sha256: 'b'.repeat(64)},
            summary: 'Frozen compiled-task-brief-v2 and Catalog v16 schemas.',
            changes: [{path: 'references/assets/orchestration/contract/compiled-task-brief-v2.schema.json', summary: 'Added v2 brief schema.'}],
            validation_outcomes: [{id: 'VAL-T1', result: 'passed', summary: 'Schema tests passed.'}],
          },
        ],
        source_ids: ['REQ-008', 'CON-001'],
        source_node_ids: ['if-gui-artifact-compatibility'],
        source_flow_context: [
          {
            specification_id: 'spec-20261210-focus',
            role: 'context',
            selected_node_ids: ['if-gui-artifact-compatibility'],
            source_basis: {
              kind: 'semantic-model',
              availability: 'available',
              summary: 'Grounded in model-work-bundle.',
              repository_ids: ['work-bundle-gui'],
              model_id: 'model-work-bundle',
            },
            nodes: [
              {
                id: 'if-gui-artifact-compatibility',
                kind: 'action',
                title: 'Lockstep WorkBundle GUI Compatibility',
                summary: 'Adapt GUI readers read-only to v2 brief and node-centered specs.',
                repository_ids: ['work-bundle-gui'],
                obligation_ids: ['REQ-008', 'CON-001'],
                business_target_ids: ['bf-gui-compat'],
                gap_ids: ['gap-007'],
              },
            ],
            business_targets: [
              {
                id: 'bf-gui-compat',
                kind: 'capability',
                title: 'Flowchart-Centered GUI Compatibility',
                summary: 'Render slim v2 briefs and node-centered specs cleanly.',
              },
            ],
            target_gaps: [
              {
                id: 'gap-007',
                kind: 'redundancy-reduction',
                summary: 'GUI must detect compiled-task-brief ahead of task-v5.',
                obligation_ids: ['REQ-008'],
              },
            ],
            upstream_contracts: [
              {
                node_id: 'if-schemas',
                node_title: 'Frozen Producer Schemas',
                output_id: 'out-schemas',
                description: 'Frozen compiled-task-brief-v2.schema.json and task-v5.schema.json.',
                obligation_ids: ['REQ-008'],
              },
            ],
            relations: [
              {id: 'rel-1', source_id: 'if-schemas', target_id: 'if-gui-artifact-compatibility', kind: 'consumed_by', label: 'consumes frozen schemas'},
            ],
          },
        ],
        goal: 'Update WorkBundle GUI readers for slim v2 briefs and node-centered specs.',
        steps: ['Detect compiled-task-brief ahead of task-v5', 'Render slim v2 sections cleanly'],
        completion_criteria: ['Zero raw JSON leaks across wrapped and unwrapped briefs.'],
        truth_basis: {
          purpose: 'Synchronize read-only GUI readers.',
          as_is_evidence: ['StructuredYamlView misclassifies unwrapped brief as task-v5.'],
          decision_authority: ['AUTH-001'],
          expected_delta: ['Detect compiled-task-brief before task-v5 and render all v2 sections.'],
          conflict_status: 'clear',
        },
        obligations: [
          {
            id: 'REQ-008',
            kind: 'requirement',
            text: 'Render slim v2 compiled-task-brief sections cleanly.',
            digest: 'c'.repeat(64),
            origin_node_id: 'bf-gui-compat',
          },
        ],
        decisions: [
          {
            id: 'DEC-014',
            title: 'Flowchart-Centered Node Authority',
            rationale: 'Center local obligations and decisions on flowchart nodes.',
            obligation_ids: ['REQ-008'],
            origin_node_id: 'bf-gui-compat',
          },
        ],
        interfaces: {
          consumes: ['if-schemas:out-schemas'],
          produces: [{id: 'out-gui-compat', contract: 'REQ-008'}],
          external_targets: [],
        },
        files: {
          path_base: 'execution_root',
          read: ['src/components/StructuredYamlView.tsx'],
          write: ['src/components/StructuredYamlView.tsx'],
          forbidden: ['work-bundle-main/scripts/orch.py'],
        },
        target_symbols: ['detectOrchestrationFamily', 'buildStructuredSections'],
        methodology: {primary: 'dev-test-driven-development', skills: ['orch-execute-plan', 'dev-test-driven-development']},
        allocated_rules: [{id: 'wb-truth-basis-evidence', requirement: 'Verify commands directly.'}],
        executor_profile: {capability: 'judgment', context_mode: 'compiled-brief'},
        evidence_applicability: {
          metadata: {required: false, reasons: []},
          repository: {required: true, reasons: ['source-editing']},
          codegraph: {required: true, reasons: ['source-analysis']},
        },
        workspace: {root: '/tmp/work-bundle-workspace', repository_id: 'work-bundle-gui'},
        runtime_context: {authority: 'compiled', histories: 'runtime_lazy', executor_retrieval: 'forbidden'},
        validation: [
          {
            id: 'VAL-T6-GUI-COMPAT',
            kind: 'process',
            process: {argv: ['pnpm', 'run', 'typecheck'], repository_id: 'work-bundle-gui', working_directory: '.', timeout_seconds: 240},
          },
        ],
        evidence_capability: {
          result: 'mapped',
          reason: 'Direct GUI test suite.',
          invariants: [
            {
              id: 'INV-T6',
              task_id: 'task-6-gui-artifact-compatibility',
              source_ids: ['REQ-008'],
              boundary: 'integration',
              invariant: 'Brief v2 renders cleanly.',
              oracle: 'VAL-T6-GUI-COMPAT',
              evidence_ids: ['VAL-T6-GUI-COMPAT'],
              capability_reason: 'Tests run directly.',
              freshness: 'current_task_batch',
              closure_result: 'pending',
            },
          ],
        },
        handoff_contract: 'executor-result-v2',
        review_required: true,
        outline_context: {
          outline_id: 'outline-20261210-focus',
          stage_id: 'stage-gui-compat',
          stage_title: 'GUI Compatibility Stage',
          intended_outcome: 'Keep GUI read-only readers synchronized.',
          contracts: [
            {
              id: 'CTR-BRIEF-V2',
              kind: 'schema',
              owner_stage_id: 'stage-core',
              statement: 'Frozen slim v2 task brief contract.',
            },
          ],
        },
        remote_execution: {
          selected_targets: [
            {
              target_id: 'remote.work-bundle-gui.linux',
              repository_id: 'work-bundle-gui',
              environment: 'linux',
              selection: 'explicit',
              machine_id: 'build-box-1',
              os_family: 'linux',
              mirror_slug: 'wbg-linux',
              preferred_sync: 'rsync',
            },
          ],
          repositories: {
            'work-bundle-gui': {
              mode: 'preferred',
              default_environment: 'linux',
              environments: {
                linux: {
                  os_family: 'linux',
                  preferred_sync: 'rsync',
                  bound: true,
                  machine_id: 'build-box-1',
                  mirror_slug: 'wbg-linux',
                },
              },
            },
          },
        },
      },
    },
    expectedText: [
      'Update WorkBundle GUI readers for slim v2 briefs',
      'execution_root',
      'work-bundle-main/scripts/orch.py',
      'bf-gui-compat',
      'DEC-014',
      'Flowchart-Centered GUI Compatibility',
      'GUI must detect compiled-task-brief ahead of task-v5.',
      'Frozen Producer Schemas',
      'accepted-task-1',
      'CTR-BRIEF-V2',
      'build-box-1',
    ],
  },
  'executor-result': {
    data: {
      artifact_type: 'executor-result',
      schema_version: 2,
      id: 'exec-result-001',
      plan_id: 'plan-20261121-001',
      phase_id: 'phase-focused-ui',
      task_id: 'task-gui-spec-and-yaml-readers',
      result_state: 'completed',
      summary: 'Implemented standalone Wave 2a components and unit tests.',
      changes: [
        {path: 'src/components/StructuredYamlView.tsx', summary: 'Added 10-family structured YAML reader.'},
      ],
      validation_observations: [
        {id: 'VAL-GUI-SPEC-HTML', result: 'passed', command: 'pnpm run typecheck', summary: 'Zero TS errors.'},
      ],
      unresolved_product_blockers: [],
      task_fit: {status: 'fit', summary: 'Matched bounded Wave 2a scope.'},
      knowledge_disposition: {action: 'none', reason: 'No durable note mutation needed yet.'},
      date_created: '2026-11-21',
      last_updated: '2026-11-21',
    },
    expectedText: [
      'Implemented standalone Wave 2a components',
      'Added 10-family structured YAML reader.',
      'Zero TS errors.',
      'Matched bounded Wave 2a scope.',
    ],
  },
  'implementation-review': {
    data: {
      artifact_type: 'implementation-review',
      schema_version: 3,
      id: 'review-20261121-001',
      plan_id: 'plan-20261121-001',
      task_id: 'task-gui-spec-and-yaml-readers',
      specification_id: 'spec-20261121-002',
      scope: 'task',
      verdict: 'approved',
      reviewer: {agent_id: 'gui-verifier', independent: true},
      implementor_agent_id: 'gui-components',
      target: {kind: 'worktree', ref: 'wb-exec-20261121-001'},
      target_sha256: 'a'.repeat(64),
      reviewed_obligations: [{id: 'REQ-001', status: 'satisfied'}],
      focused_observations: [{area: 'XSS', summary: 'All values rendered via React text escaping.'}],
      findings: [{id: 'F-01', severity: 'low', summary: 'Consider keyboard hint in Wave 2b.'}],
      date_created: '2026-11-21',
      last_updated: '2026-11-21',
    },
    expectedText: [
      'approved',
      'gui-verifier',
      'All values rendered via React text escaping.',
      'Consider keyboard hint in Wave 2b.',
    ],
  },
  'accepted-task-result': {
    data: {
      artifact_type: 'accepted-task-result',
      schema_version: 3,
      id: 'accepted-task-001',
      plan_id: 'plan-20261121-001',
      task_id: 'task-gui-spec-and-yaml-readers',
      started_at: '2026-11-21T13:50:00Z',
      accepted_at: '2026-11-21T14:20:00Z',
      product_identity: {kind: 'commit', ref: '70282d0'},
      product_sha256: 'b'.repeat(64),
      executor_result: {id: 'exec-result-001', sha256: 'c'.repeat(64)},
      implementation_review: {id: 'review-20261121-001', sha256: 'd'.repeat(64)},
      validation_outcomes: [{id: 'VAL-GUI-SPEC-HTML', status: 'passed'}],
      unresolved_material_defects: [],
      knowledge_disposition: 'none',
      knowledge_action: 'none',
      date_created: '2026-11-21',
      last_updated: '2026-11-21',
    },
    expectedText: ['accepted-task-001', 'exec-result-001', 'review-20261121-001', 'VAL-GUI-SPEC-HTML'],
  },
  'final-workflow-review': {
    data: {
      artifact_type: 'final-workflow-review',
      schema_version: 2,
      id: 'final-20261121-001',
      plan_id: 'plan-20261121-001',
      specification_id: 'spec-20261121-002',
      verdict: 'accepted',
      archive_ready: true,
      reasons: ['All 4 phases verified and integrated cleanly.'],
      plan_identity: {id: 'plan-20261121-001', sha256: 'e'.repeat(64)},
      candidate_identity: {kind: 'commit', sha256: 'f'.repeat(64)},
      target_sha256: 'f'.repeat(64),
      coverage: {obligations_total: 10, obligations_covered: 10},
      accepted_results: [{id: 'accepted-task-001', task_id: 'task-gui-spec-and-yaml-readers'}],
      accepted_reviews: [{id: 'review-20261121-001'}],
      test_outcomes: [{suite: 'test:frontend', status: 'passed'}],
      unresolved_material_defects: [],
      knowledge_disposition: 'required',
      knowledge_return: {status: 'completed', note_ids: ['note-gui-focused-refactor']},
      repository_finalization: {clean: true, branch: 'wb-wbg'},
      date_created: '2026-11-21',
      last_updated: '2026-11-21',
    },
    expectedText: [
      'final-20261121-001',
      'All 4 phases verified and integrated cleanly.',
      'note-gui-focused-refactor',
      'test:frontend',
    ],
  },
  'semantic-model': {
    data: {
      artifact_type: 'semantic-model',
      schema_version: 2,
      id: 'model-sample',
      title: 'Workspace semantic graph',
      workspace_id: 'wb-1234',
      summary: 'Cross-repository architecture model.',
      relations_present: true,
      basis: {
        kind: 'authored',
        availability: 'complete',
        summary: 'Grounded in repository checkouts.',
        repository_ids: ['repo-a', 'repo-b'],
        references: [{path: 'repo-a/README.md', relation: 'observes', type: 'source_code'}],
      },
      partitions: [
        {
          digest: 'abc1234',
          path: '.work-bundle/semantic/parts/model-sample/part-1.yaml',
          node_count: 2,
          relation_count: 1,
          group: {repository_ids: ['repo-a'], capability_id: 'cap-core'},
        },
      ],
    },
    expectedText: [
      'Workspace semantic graph',
      'Cross-repository architecture model.',
      'Grounded in repository checkouts.',
      'repo-a/README.md',
      'cap-core',
    ],
  },
  'semantic-partition': {
    data: {
      artifact_type: 'semantic-partition',
      schema_version: 1,
      model_id: 'model-sample',
      group: {repository_ids: ['repo-a'], capability_id: 'cap-core'},
      nodes: [{id: 'comp-a', kind: 'component', title: 'Core Engine', summary: 'Handles projection queries.'}],
      relations: [{id: 'rel-1', source_id: 'comp-a', target_id: 'comp-b', kind: 'uses', label: 'Reads schema'}],
    },
    expectedText: [
      'model-sample',
      'cap-core',
      'Core Engine',
      'Reads schema',
    ],
  },
  agenda: {
    data: {
      artifact_type: 'agenda',
      schema_version: 1,
      id: 'agenda-20261125-sample',
      title: 'Audit workspace probing boundaries',
      kind: 'todo',
      status: 'resolved',
      tags: ['work-bundle', 'semantic-graph'],
      description: 'Keep workspace probing in direct WorkBundle CLI calls.',
      resolution: {summary: 'Added plugin-owned MCP guard and updated semantic preflight.', closed_at: '2026-11-25'},
      links: [{type: 'knowledge', id: 'note-sample'}],
    },
    expectedText: [
      'Audit workspace probing boundaries',
      'Keep workspace probing in direct WorkBundle CLI calls.',
      'Added plugin-owned MCP guard and updated semantic preflight.',
      'note-sample',
    ],
  },
  sprint: {
    data: {
      artifact_type: 'sprint',
      schema_version: 1,
      id: 'sprint-20261125-sample',
      sprint_id: 'sprint-20261125-sample',
      title: 'GUI semantic flow hardening sprint',
      status: 'active',
      description: 'Stabilize level-isolated flow rendering and anchored node inspector.',
      policy: {max_concurrent_items: 3},
      entries: [{id: 'entry-1', title: 'Isolate root and capability flow levels', status: 'in_progress'}],
      tags: ['work-bundle-gui'],
    },
    expectedText: [
      'GUI semantic flow hardening sprint',
      'Stabilize level-isolated flow rendering and anchored node inspector.',
      'Isolate root and capability flow levels',
    ],
  },
};

test('StructuredYamlView renders all orchestration artifact families cleanly with zero JSON.stringify leaks', () => {
  const readerSource = readFileSync(resolve(import.meta.dirname, '../src/components/StructuredYamlView.tsx'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const visualSectionsSource = readFileSync(resolve(import.meta.dirname, '../src/components/SpecVisualSections.tsx'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const tabPanelsSource = readFileSync(resolve(import.meta.dirname, '../src/components/workspace/SpecTabPanels.tsx'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const graphicSectionsSource = readFileSync(resolve(import.meta.dirname, '../src/components/ArtifactGraphicSections.tsx'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(readerSource, /\bJSON\.stringify\b/, 'StructuredYamlView must never call JSON.stringify');
  assert.doesNotMatch(visualSectionsSource, /\bJSON\.stringify\b/, 'SpecVisualSections must never call JSON.stringify');
  assert.doesNotMatch(tabPanelsSource, /\bJSON\.stringify\b/, 'SpecTabPanels must never call JSON.stringify');
  assert.doesNotMatch(graphicSectionsSource, /\bJSON\.stringify\b/, 'ArtifactGraphicSections must never call JSON.stringify');
  assert.equal(ORCHESTRATION_ARTIFACT_FAMILIES.length, 15);

  for (const family of ORCHESTRATION_ARTIFACT_FAMILIES) {
    const fixture = ARTIFACT_FIXTURES[family];
    assert.ok(fixture, `Missing fixture for ${family}`);

    // 1. Direct parsed data path
    assert.equal(detectOrchestrationFamily(fixture.data), family);
    const sections = buildStructuredSections(fixture.data, family);
    assert.ok(sections.length > 0, `${family} should produce at least one section`);
    const htmlFromData = renderToStaticMarkup(createElement(StructuredYamlView, {data: fixture.data}));
    assert.match(htmlFromData, new RegExp(`data-artifact-family="${family}"`));
    for (const expected of fixture.expectedText) {
      assert.ok(htmlFromData.includes(expected), `${family} rendered HTML missing "${expected}"`);
    }
    assert.doesNotMatch(htmlFromData, /deadbeef/, `${family} should hide internal __digest keys`);
    assert.doesNotMatch(htmlFromData, /<dl[^>]*structured-kv/, `${family} (from data) must not render left-right structured-kv tables`);
    assertNoJsonLeak(htmlFromData, `${family} (from data)`);

    // 2. Raw YAML parsing path with raw toggle enabled
    const rawYaml = stringify(fixture.data);
    const parsed = parseStructuredYaml(rawYaml);
    assert.equal(parsed.ok, true, `${family} raw YAML should parse cleanly`);
    const htmlFromYaml = renderToStaticMarkup(
      createElement(StructuredYamlView, {rawYaml, showRawToggle: true}),
    );
    assert.match(htmlFromYaml, new RegExp(`data-artifact-family="${family}"`));
    assert.match(htmlFromYaml, /Raw YAML/);
    assert.doesNotMatch(htmlFromYaml, /<dl[^>]*structured-kv/, `${family} (from rawYaml) must not render left-right structured-kv tables`);
    assertNoJsonLeak(htmlFromYaml, `${family} (from rawYaml)`);
  }
});

test('StructuredYamlView safely handles unknown/partial YAML, cycles, malformed YAML, and XSS strings', () => {
  const unknownYaml = stringify({
    custom_title: 'Unknown Document',
    nested_config: {mode: 'strict', retries: 3, targets: [{name: 'alpha', enabled: true}]},
    malicious: '<script>alert("xss")</script>',
  });
  const unknownHtml = renderToStaticMarkup(createElement(StructuredYamlView, {rawYaml: unknownYaml}));
  assert.match(unknownHtml, /data-artifact-family="unknown"/);
  assert.match(unknownHtml, /Unknown Document/);
  assert.match(unknownHtml, /alpha/);
  assert.doesNotMatch(unknownHtml, /<script>/);
  assert.match(unknownHtml, /&lt;script&gt;/);
  assertNoJsonLeak(unknownHtml, 'unknown YAML');

  // Circular reference safety
  const cyclic: Record<string, unknown> = {title: 'Cyclic'};
  cyclic.self = cyclic;
  const cyclicHtml = renderToStaticMarkup(createElement(StructuredYamlView, {data: cyclic}));
  assert.match(cyclicHtml, /Circular reference omitted/);
  assertNoJsonLeak(cyclicHtml, 'cyclic object');

  // Malformed YAML shows alert + original source safely without throwing
  const malformedHtml = renderToStaticMarkup(
    createElement(StructuredYamlView, {rawYaml: 'id: first\nid: duplicate\n  bad: [unclosed'}),
  );
  assert.match(malformedHtml, /role="alert"/);
  assert.match(malformedHtml, /structured-yaml-raw/);
});

test('SpecLifecycleBanner renders all lifecycle stages, blocking open questions, divergence, counts, and callbacks', () => {
  const baseSummary: SpecLifecycleSummary = {
    specificationId: 'spec-20261121-002',
    specificationPath: '.work-bundle/orchestration/spec/active/spec-20261121-002.spec.yaml',
    title: 'WorkBundle GUI Refactor',
    family: 'specification',
    specStatus: 'verified',
    specLifecycle: 'active',
    stage: 'executing',
    planId: 'plan-20261121-001',
    planStatus: 'verified',
    activePhaseId: 'phase-focused-ui',
    activePhaseTitle: 'Focused UI Readers',
    activeTaskId: 'task-gui-spec-and-yaml-readers',
    activeTaskTitle: 'Human-first Spec/YAML HTML readers',
    blockedTaskIds: ['task-blocked-1'],
    reviewTaskIds: ['task-review-1'],
    stageCounts: {total: 10, planned: 3, inProgress: 2, completed: 1, blocked: 1, accepted: 3},
    blockingOpenQuestions: 2,
    bindings: [
      {
        taskId: 'task-gui-spec-and-yaml-readers',
        executionId: 'exec-001',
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

  const stages: LifecycleStage[] = ['drafting', 'settled', 'executing', 'reviewing', 'accepted', 'blocked', 'archived'];
  for (const stage of stages) {
    const summary: SpecLifecycleSummary = {...baseSummary, stage};
    const steps = resolveLifecycleSteps(summary);
    assert.equal(steps.length, 5);
    const html = renderToStaticMarkup(createElement(SpecLifecycleBanner, {summary}));
    assert.match(html, new RegExp(`data-lifecycle-stage="${stage}"`));
    assertNoJsonLeak(html, `SpecLifecycleBanner (${stage})`);
  }

  const segments = buildStageCountSegments(baseSummary.stageCounts);
  assert.equal(segments.reduce((acc, s) => acc + s.value, 0), baseSummary.stageCounts.total);

  let openedPlan = '';
  let openedTask = '';
  let toggledRaw = false;
  const element = SpecLifecycleBanner({
    summary: baseSummary,
    onOpenPlan: s => {
      openedPlan = s.planId ?? '';
    },
    onOpenTask: id => {
      openedTask = id;
    },
    onToggleRaw: () => {
      toggledRaw = true;
    },
  });
  const html = renderToStaticMarkup(element);
  assert.match(html, /2 blocking open questions/);
  assert.match(html, /Amendment divergence/);
  assert.match(html, /Focused UI Readers/);
  assert.match(html, /Human-first Spec\/YAML HTML readers/);
  assert.match(html, /Owner: gui-components/);
  assert.match(html, /Open plan/);
  assert.match(html, /Open active task/);
  assert.match(html, /Raw YAML/);

  // Invoke action buttons directly to confirm callback wiring
  const buttons: any[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node.type === 'button') buttons.push(node);
    walk(node.props?.children);
  };
  walk(element);
  for (const btn of buttons) {
    btn.props.onClick?.();
  }
  assert.equal(openedPlan, 'plan-20261121-001');
  assert.equal(openedTask, 'task-gui-spec-and-yaml-readers');
  assert.equal(toggledRaw, true);
});

test('LiveWorkersPanel renders unavailable states and available worker cards with collapsed-by-default CoT/tool details', () => {
  const unavailableStates: Array<Exclude<LiveExecutionSnapshot['state'], 'available'>> = [
    'grant-disabled',
    'adapter-unavailable',
    'not-found',
  ];
  for (const state of unavailableStates) {
    const snap: LiveExecutionSnapshot = {
      state,
      reason: state.toUpperCase(),
      adapterId: null,
      workspaceId: 'wb-1',
      capturedAt: '2026-11-21T13:55:00Z',
      workers: [],
      redactedCount: 0,
      truncated: false,
      diagnostics: [],
    };
    const html = renderToStaticMarkup(createElement(LiveWorkersPanel, {snapshot: snap}));
    assert.match(html, new RegExp(`data-live-state="${state}"`));
    if (state === 'grant-disabled') {
      assert.match(html, /--grant-live-trace/);
    }
  }

  const availableSnapshot: LiveExecutionSnapshot = {
    state: 'available',
    reason: 'OK',
    adapterId: 'antigravity',
    workspaceId: 'wb-1',
    taskId: 'task-gui-spec-and-yaml-readers',
    capturedAt: '2026-11-21T13:55:00Z',
    swarmTitle: 'Wave 2 GUI Execution',
    swarmId: 'swarm-1',
    redactedCount: 2,
    truncated: true,
    diagnostics: [],
    workers: [
      {
        id: 'w-done',
        name: 'gui-backend',
        kind: 'swarm-worker',
        role: 'backend',
        status: 'done',
        conversationId: 'conv-1',
        latestOutput: 'Completed Wave 1 contracts.',
        steps: [],
        truncatedTranscript: false,
        diagnostics: [],
      },
      {
        id: 'w-active',
        name: 'gui-components',
        kind: 'swarm-worker',
        role: 'frontend',
        status: 'running',
        model: 'gemini-3',
        conversationId: 'conv-2',
        matchedTaskId: 'task-gui-spec-and-yaml-readers',
        taskSummary: 'Building Wave 2a components',
        latestOutput: 'Writing StructuredYamlView.tsx [REDACTED]',
        latestThinking: 'Checking all 10 artifact schemas carefully.',
        latestActivityAt: '2026-11-21T13:54:00Z',
        truncatedTranscript: true,
        diagnostics: [],
        steps: [
          {
            stepIndex: 12,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: 'DONE',
            output: 'Created component file.',
            thinking: 'Step-level private reasoning trace.',
            toolCalls: [{name: 'write_file', argsSummary: 'src/components/StructuredYamlView.tsx'}],
          },
        ],
      },
    ],
  };

  const groups = partitionWorkers(availableSnapshot.workers, 'task-gui-spec-and-yaml-readers');
  assert.equal(groups.active.length, 1);
  assert.equal(groups.active[0]!.name, 'gui-components');
  assert.equal(groups.completed.length, 1);
  assert.equal(groups.completed[0]!.name, 'gui-backend');

  const html = renderToStaticMarkup(
    createElement(LiveWorkersPanel, {snapshot: availableSnapshot, taskId: 'task-gui-spec-and-yaml-readers'}),
  );
  assert.match(html, /Wave 2 GUI Execution/);
  assert.match(html, /Bound to task/);
  assert.match(html, /2 redacted/);
  assert.match(html, /Writing StructuredYamlView\.tsx \[REDACTED\]/);
  assert.match(html, /Checking all 10 artifact schemas carefully\./);
  assert.match(html, /write_file/);

  // Every <details> element (CoT thinking, tool calls, step list) MUST be collapsed by default (no `open` attribute)
  const detailsTags = html.match(/<details\b[^>]*>/g) ?? [];
  assert.ok(detailsTags.length >= 3, 'Expected details elements for latest CoT, step log, step CoT, and tool calls');
  for (const tag of detailsTags) {
    assert.doesNotMatch(tag, /\bopen\b/, `Details element must be collapsed by default: ${tag}`);
  }
  assertNoJsonLeak(html, 'LiveWorkersPanel available');
});

test('Specification with truth_basis renders TruthBasisVisual graphically without dl/table layout, zero JSON.stringify, and XSS safety', () => {
  const truthBasisSource = readFileSync(resolve(import.meta.dirname, '../src/components/TruthBasisVisual.tsx'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const structuredViewSource = readFileSync(resolve(import.meta.dirname, '../src/components/StructuredYamlView.tsx'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(truthBasisSource, /\bJSON\.stringify\b/, 'TruthBasisVisual must never call JSON.stringify');
  assert.doesNotMatch(structuredViewSource, /\bJSON\.stringify\b/, 'StructuredYamlView must never call JSON.stringify');
  assert.doesNotMatch(truthBasisSource, /dangerouslySetInnerHTML/, 'TruthBasisVisual must render JSX text safely');

  const specData: Record<string, unknown> = {
    artifact_type: 'specification',
    schema_version: 2,
    id: 'spec-truth-basis-visual',
    title: 'Graphic Truth Basis Presentation',
    status: 'verified',
    truth_basis: {
      conflict_status: 'clear',
      decision_authority: [
        'AUTH-001',
        'DEC-002 Keep full-width stacked canvas',
      ],
      purpose: 'Render Truth Basis as an expressive transformation flow rather than an unbalanced left-right dl.',
      as_is_evidence: [
        'Current specification renders truth_basis inside .structured-kv-row.',
        {
          id: 'EV-02',
          path: 'src/components/StructuredYamlView.tsx',
          summary: 'Narrow dt column leaves cramped prose on the right.',
        },
      ],
      expected_delta: [
        'Full-width TruthBasisVisual canvas with Governance Ribbon, Purpose spotlight, and Transformation connector.',
        {id: 'DEL-02', summary: 'Zero <dl> or <table> layout inside Truth Basis.'},
      ],
      verification_note: 'Custom non-standard note preserved as stacked block.',
      __internal_meta: 'must-remain-hidden',
    },
  };

  const html = renderToStaticMarkup(createElement(StructuredYamlView, {data: specData}));
  const tbSectionMatch = /<article class="structured-yaml-section is-graphic-section" data-section-id="truth-basis">([\s\S]*?)<\/article>/.exec(html);
  assert.ok(tbSectionMatch, 'Specification truth-basis section should render with .is-graphic-section');
  const tbSectionHtml = tbSectionMatch[1]!;

  assert.match(tbSectionHtml, /data-component="truth-basis-visual"/);
  assert.match(tbSectionHtml, /class="tb-ribbon"/);
  assert.match(tbSectionHtml, /Conflict status: clear/);
  assert.match(tbSectionHtml, /Decision authority/);
  assert.match(tbSectionHtml, /AUTH-001/);
  assert.match(tbSectionHtml, /class="tb-purpose-banner"/);
  assert.match(tbSectionHtml, /Render Truth Basis as an expressive transformation flow/);
  assert.match(tbSectionHtml, /class="tb-stage-card is-as-is"/);
  assert.match(tbSectionHtml, /As-Is Evidence/);
  assert.match(tbSectionHtml, /class="tb-evidence-card"/);
  assert.match(tbSectionHtml, />01</);
  assert.match(tbSectionHtml, />02</);
  assert.match(tbSectionHtml, /EV-02/);
  assert.match(tbSectionHtml, /class="tb-flow-connector"/);
  assert.match(tbSectionHtml, /<svg\b[^>]*class="tb-flow-svg"/);
  assert.match(tbSectionHtml, /Transformation · Delta/);
  assert.match(tbSectionHtml, /class="tb-stage-card is-delta"/);
  assert.match(tbSectionHtml, /Expected Delta/);
  assert.match(tbSectionHtml, /class="tb-delta-card"/);
  assert.match(tbSectionHtml, /DEL-02/);
  assert.match(tbSectionHtml, /class="tb-extra-block" data-extra-key="verification_note"/);
  assert.match(tbSectionHtml, /Custom non-standard note preserved as stacked block\./);

  // Must NOT use <dl class="structured-kv">, <dt>Truth basis</dt>, or any <table>/<dl> inside Truth Basis
  assert.doesNotMatch(tbSectionHtml, /<dl\b/);
  assert.doesNotMatch(tbSectionHtml, /<dt>Truth basis<\/dt>/);
  assert.doesNotMatch(tbSectionHtml, /<table\b/);
  assert.doesNotMatch(tbSectionHtml, /must-remain-hidden/);
  assertNoJsonLeak(html, 'Specification TruthBasisVisual');

  // Standalone TruthBasisVisual covers conflict variants, string authority, circular refs, and XSS safety
  const xssPayload = '<script>alert("tb-xss")</script>';
  const cyclicRecord: Record<string, unknown> = {
    conflict_status: 'escalate',
    decision_authority: `AUTH-XSS ${xssPayload}`,
    purpose: `Purpose ${xssPayload}`,
    as_is_evidence: [`Evidence ${xssPayload}`],
    expected_delta: [`Delta ${xssPayload}`],
    extra_xss: xssPayload,
  };
  cyclicRecord.self_cycle = cyclicRecord;

  const xssHtml = renderToStaticMarkup(createElement(TruthBasisVisual, {data: cyclicRecord}));
  assert.match(xssHtml, /Conflict status: escalate/);
  assert.match(xssHtml, /Circular reference omitted/);
  assert.doesNotMatch(xssHtml, /<script>/);
  assert.match(xssHtml, /&lt;script&gt;alert\(&quot;tb-xss&quot;\)&lt;\/script&gt;/);
  assertNoJsonLeak(xssHtml, 'TruthBasisVisual XSS + cycle');

  for (const status of ['conflict', 'blocked', 'custom-review'] as const) {
    const statusHtml = renderToStaticMarkup(
      createElement(TruthBasisVisual, {data: {conflict_status: status}}),
    );
    assert.match(statusHtml, new RegExp(`Conflict status: ${status}`));
    assert.match(statusHtml, status === 'custom-review' ? /tone-amber/ : /tone-red/);
  }
});

test('StructuredYamlView ScopeCanvas renders effects, read/write boundaries, forbidden paths, non-goals, and XSS safety with zero <dl>', () => {
  const html = renderToStaticMarkup(
    createElement(StructuredYamlView, {
      data: {
        artifact_type: 'specification',
        schema_version: 2,
        id: 'spec-scope-visual',
        title: 'Scope Canvas Verification',
        status: 'draft',
        scope: {
          effects: ['Additive state_event STABLE proposal; zero DDL until OQ resolved.'],
          read: ['src/readers/yaml.ts', 'src/model/scope.ts'],
          write: ['src/ui/ScopeCanvas.tsx'],
          forbidden: ['backend/sample-stream/', 'scripts/danger.sh <script>alert(1)</script>'],
          non_goals: ['No runtime schema migration in this slice'],
        },
      },
    }),
  );

  assert.match(html, /data-component="scope-visual"/);
  assert.match(html, /class="scope-effects-banner"/);
  assert.match(html, /class="scope-flow-connector"/);
  assert.match(html, /Read to write boundary/);
  assert.match(html, /class="scope-path-item is-read"/);
  assert.match(html, /class="scope-path-item is-write"/);
  assert.match(html, /class="scope-path-item is-forbidden"/);
  assert.match(html, /class="sv-marker-badge is-amber"/);
  assert.match(html, /scope-box is-read/);
  assert.match(html, /scope-box is-write/);
  assert.match(html, /scope-box is-forbidden/);
  assert.match(html, /scope-box is-nongoals/);
  assert.doesNotMatch(html, /<dl\b/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assertNoJsonLeak(html, 'StructuredYamlView ScopeCanvas');

  const multiEffectsHtml = renderToStaticMarkup(
    createElement(StructuredYamlView, {
      data: {
        artifact_type: 'specification',
        schema_version: 2,
        id: 'spec-scope-effects',
        title: 'Multi Effects Scope',
        status: 'draft',
        scope: {
          effects: ['First effect notice', 'Second effect notice'],
          non_goals: ['First excluded item', 'Second excluded item'],
        },
      },
    }),
  );
  assert.match(multiEffectsHtml, /class="sv-marker-badge is-cyan"/);
  assert.match(multiEffectsHtml, /class="sv-marker-badge is-amber"/);
  assert.doesNotMatch(multiEffectsHtml, /class="sv-step-pill/);
});

test('StructuredYamlView PurposeOverviewVisual and KnowledgeAuthorityVisual render layered ribbons, AUTH cards, folded empty handoffs, and XSS safety', () => {
  const html = renderToStaticMarkup(
    createElement(StructuredYamlView, {
      data: {
        artifact_type: 'specification',
        schema_version: 2,
        id: 'spec-visual-sections',
        title: 'Layered Visual Sections',
        status: 'draft',
        version: '0.5',
        project: 'sample-app',
        component: 'ingest',
        tags: ['udt-interpreter', 'state-event'],
        purpose: 'Reconcile scenario-oriented ingestion.',
        initial_user_purpose: 'Initial request with <script>alert("xss")</script> guard.',
        knowledge_disposition: {
          disposition: 'required',
          rationale: 'Record durable pattern after verification.',
        },
        source_knowledge: [
          {
            id: 'AUTH-001',
            path: 'notes/deployment/topology.md',
            constraint: 'Maintain 6-microservice layout cleanly.',
          },
        ],
        related_handoffs: [],
      },
    }),
  );

  assert.match(html, /data-component="purpose-visual"/);
  assert.match(html, /Spec v0\.5/);
  assert.match(html, /Initial user request/);
  assert.doesNotMatch(html, /<details class="sv-disclosure">/);
  assert.match(html, /data-component="knowledge-visual"/);
  assert.match(html, /Knowledge disposition: required/);
  assert.match(html, /Authority notes: 1/);
  assert.match(html, /Handoffs: 0/);
  assert.match(html, /data-authority-id="AUTH-001"/);
  assert.doesNotMatch(html, /aria-label="Related handoffs"/);
  assert.doesNotMatch(html, /<dl\b/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
  assertNoJsonLeak(html, 'StructuredYamlView Purpose + Knowledge Visual');

  const longInitial =
    'Reconcile every detail across the Phase II Southbound ingestion architecture and persist typed scenarios safely without modifying frozen infrastructure contracts, keeping this extended background prompt collapsed inside a searchable native details disclosure element (<script>alert("long-xss")</script>).';
  assert.ok(longInitial.length > 260);
  const longHtml = renderToStaticMarkup(
    createElement(StructuredYamlView, {
      data: {
        artifact_type: 'specification',
        schema_version: 2,
        id: 'spec-long-initial',
        title: 'Long Initial Prompt Disclosure',
        status: 'draft',
        purpose: 'Concise settled purpose statement.',
        initial_user_purpose: longInitial,
      },
    }),
  );
  assert.match(longHtml, /<details class="sv-disclosure">/);
  assert.match(longHtml, /Initial user request/);
  assert.match(longHtml, /Concise settled purpose statement\./);
  assert.doesNotMatch(longHtml, /<script>/);
  assert.match(longHtml, /&lt;script&gt;alert\(&quot;long-xss&quot;\)&lt;\/script&gt;/);
  assertNoJsonLeak(longHtml, 'StructuredYamlView long initial_user_purpose disclosure');
});

test('StructuredYamlView renders graphic pipelines, dataflows, scorecards, gauges, tables, and JSON documents expressively', () => {
  const planHtml = renderToStaticMarkup(createElement(StructuredYamlView, {data: ARTIFACT_FIXTURES['plan-v2'].data}));
  assert.match(planHtml, /data-graphic="artifact-lineage-ribbon"/);
  assert.match(planHtml, /data-graphic="pipeline"/);
  assert.match(planHtml, /data-graphic="verification-guardrails"/);

  const taskHtml = renderToStaticMarkup(createElement(StructuredYamlView, {data: ARTIFACT_FIXTURES['task-v5'].data}));
  assert.match(taskHtml, /data-graphic="pipeline"/);
  assert.match(taskHtml, /data-graphic="interface-dataflow"/);

  const specHtml = renderToStaticMarkup(createElement(StructuredYamlView, {data: ARTIFACT_FIXTURES['specification-v3'].data}));
  assert.match(specHtml, /data-graphic="inline-flow"/);
  assert.match(specHtml, /Directed flow relations/);

  const reviewHtml = renderToStaticMarkup(createElement(StructuredYamlView, {data: ARTIFACT_FIXTURES['final-workflow-review'].data}));
  assert.match(reviewHtml, /data-graphic="review-scorecard"/);
  assert.match(reviewHtml, /data-graphic="metric-gauge"/);

  const acceptedHtml = renderToStaticMarkup(createElement(StructuredYamlView, {data: ARTIFACT_FIXTURES['accepted-task-result'].data}));
  assert.match(acceptedHtml, /data-graphic="execution-outcome"/);
  assert.match(acceptedHtml, /Acceptance verification lineage/);

  // JSON object + homogeneous array table + numeric metric gauge + XSS safety
  const reportJson = JSON.stringify({
    title: 'Pipeline Verification Matrix',
    status: 'passed',
    summary_counts: {passed: 18, failed: 0, skipped: 2},
    suites: [
      {suite: 'typecheck', status: 'passed', duration_ms: 420},
      {suite: 'frontend', status: 'passed', duration_ms: 4900},
    ],
    note: '<script>alert("json-xss")</script>',
  }, null, 2);
  assert.equal(detectStructuredFormat('report.json', reportJson), 'json');
  assert.equal(parseStructuredContent(reportJson, 'json').ok, true);
  const jsonHtml = renderToStaticMarkup(
    createElement(StructuredYamlView, {rawYaml: reportJson, sourceFormat: 'json', showRawToggle: true}),
  );
  assert.match(jsonHtml, /data-source-format="json"/);
  assert.match(jsonHtml, /Structured JSON/);
  assert.match(jsonHtml, /Raw JSON/);
  assert.match(jsonHtml, /data-graphic="metric-gauge"/);
  assert.match(jsonHtml, /data-graphic="smart-data-grid"/);
  assert.match(jsonHtml, /<table class="ag-data-table"/);
  assert.doesNotMatch(jsonHtml, /<script>/);
  assert.match(jsonHtml, /&lt;script&gt;alert\(&quot;json-xss&quot;\)&lt;\/script&gt;/);
  assertNoJsonLeak(jsonHtml, 'StructuredYamlView JSON report');

  // Root JSON array wraps cleanly into Items SmartDataGridVisual
  const rootArrayJson = JSON.stringify([
    {service: 'ingest', state: 'healthy', port: 8081},
    {service: 'biz', state: 'healthy', port: 8082},
  ]);
  const rootArrayParsed = parseStructuredContent(rootArrayJson, 'json');
  assert.equal(rootArrayParsed.ok, true);
  const rootArrayHtml = renderToStaticMarkup(
    createElement(StructuredYamlView, {rawYaml: rootArrayJson, sourceFormat: 'json', title: 'Services'}),
  );
  assert.match(rootArrayHtml, /data-graphic="smart-data-grid"/);
  assert.match(rootArrayHtml, /ingest/);
  assert.match(rootArrayHtml, /biz/);
  assertNoJsonLeak(rootArrayHtml, 'StructuredYamlView root JSON array');

  // semantic_model_disposition beside knowledge_disposition on spec-v3, final-workflow-review, task-plan-v3, and semantic-model repository_revisions
  const specWithSemDisp = structuredClone(ARTIFACT_FIXTURES['specification-v3'].data) as Record<string, unknown>;
  specWithSemDisp.knowledge_disposition = {disposition: 'not-needed', rationale: 'No new note needed'};
  specWithSemDisp.semantic_model_disposition = {
    disposition: 'amended',
    rationale: 'Updated model-ordering edges',
    model_id: 'model-ordering',
    affected_node_ids: ['entity-intake', 'entity-validator'],
  };
  const specSemHtml = renderToStaticMarkup(createElement(StructuredYamlView, {data: specWithSemDisp}));
  assert.match(specSemHtml, /Semantic model: amended/);
  assert.match(specSemHtml, /Updated model-ordering edges/);
  assert.match(specSemHtml, /entity-intake/);
  assertNoJsonLeak(specSemHtml, 'StructuredYamlView specification-v3 semantic_model_disposition');

  // Legacy specification-v3 without semantic_model_disposition omits badge cleanly
  assert.doesNotMatch(specHtml, /Semantic model:/);

  const finalWithSemDisp = {
    ...ARTIFACT_FIXTURES['final-workflow-review'].data,
    semantic_model_disposition: {
      disposition: 'required',
      rationale: 'Reconcile model-work-bundle before archival',
      model_id: 'model-work-bundle',
    },
  };
  const finalSemHtml = renderToStaticMarkup(createElement(StructuredYamlView, {data: finalWithSemDisp}));
  assert.match(finalSemHtml, /Reconcile model-work-bundle before archival/);
  assertNoJsonLeak(finalSemHtml, 'StructuredYamlView final-workflow-review semantic_model_disposition');

  const modelWithRevs = {
    ...ARTIFACT_FIXTURES['semantic-model'].data,
    basis: {
      ...(ARTIFACT_FIXTURES['semantic-model'].data.basis as Record<string, unknown>),
      repository_revisions: {'work-bundle-main': 'abcdef1234567', 'work-bundle-gui': '7654321fedcba'},
    },
  };
  const modelRevsHtml = renderToStaticMarkup(createElement(StructuredYamlView, {data: modelWithRevs}));
  assert.match(modelRevsHtml, /Repository revisions/);
  assert.match(modelRevsHtml, /work-bundle-main: abcdef123456/);
  assertNoJsonLeak(modelRevsHtml, 'StructuredYamlView semantic-model basis.repository_revisions');
});

test('outline-specification-v3 preserves v1/v2/v3 aliases, custom visuals, typed v3 sections, legacy v2 coexistence, and stage contract refs', () => {
  // All outline aliases resolve to canonical outline-specification-v3
  for (const hint of [
    'outline-specification',
    'outline-specification-v1',
    'outline-specification-v2',
    'outline-specification-v3',
  ]) {
    assert.equal(detectOrchestrationFamily({id: 'outline-alias'}, hint), 'outline-specification-v3');
    assert.equal(detectOrchestrationFamily({artifact_type: hint, id: 'outline-alias'}), 'outline-specification-v3');
  }
  assert.equal(
    detectOrchestrationFamily({stages: [], outcomes: []}),
    'outline-specification-v3',
    'Structural heuristic resolves outline snippets to outline-specification-v3',
  );

  // Pure-YAML v3 outline renders dedicated blueprints + custom purpose-outcomes & stages visuals with zero fallback section
  const v3Data = ARTIFACT_FIXTURES['outline-specification-v3'].data;
  const v3Sections = buildStructuredSections(v3Data, 'outline-specification-v3');
  assert.deepEqual(
    v3Sections.map(s => s.id),
    ['purpose-outcomes', 'business-flow-outline', 'modules', 'contracts', 'stages', 'allocations', 'completion', 'notes'],
  );
  const v3Html = renderToStaticMarkup(createElement(StructuredYamlView, {data: v3Data}));
  assert.match(v3Html, /data-artifact-family="outline-specification-v3"/);
  assert.match(v3Html, /data-component="purpose-visual"/);
  assert.match(v3Html, /data-graphic="pipeline"[^>]*data-pipeline-kind="stage"/);
  for (const sectionId of ['business-flow-outline', 'modules', 'contracts', 'stages', 'allocations', 'completion', 'notes']) {
    assert.match(v3Html, new RegExp(`data-section-id="${sectionId}"`));
  }
  assert.doesNotMatch(v3Html, /data-section-id="additional-fields"/);
  assert.match(v3Html, /FLOW-outline-admission/);
  assert.match(v3Html, /MOD-gui-reader/);
  assert.match(v3Html, /CTR-outline-v3-schema/);
  assert.match(v3Html, /wb-truth-basis-evidence/);
  assert.match(v3Html, /dev-test-driven-development/);
  assert.match(v3Html, /Keep outline views expressive without inventing cross-stage task DAGs\./);
  assertNoJsonLeak(v3Html, 'outline-specification-v3');

  // Legacy v1/v2 .outline.md front-matter data stays clean, keeps custom visuals, and omits absent v3 sections
  const legacyV2Data: Record<string, unknown> = {
    artifact_type: 'outline-specification',
    schema_version: 2,
    id: 'outline-legacy-v2',
    project: 'work-bundle-workspace',
    title: 'Legacy V2 Outline',
    purpose: 'Coordinate legacy stages cleanly.',
    status: 'verified',
    date_created: '2026-11-01',
    last_updated: '2026-11-02',
    source_knowledge: [],
    outcomes: [{id: 'OUT-legacy', statement: 'Preserve legacy presentation.'}],
    boundaries: [],
    stages: [
      {
        id: 'stage-legacy',
        title: 'Legacy Stage',
        intended_outcome: 'Keep v2 stage readable.',
        source_ids: ['OUT-legacy'],
        disposition: 'selected',
        specification_id: 'spec-legacy',
        execution_path: 'lightweight',
        closure: null,
        reason: null,
      },
    ],
    completion: {state: 'open', summary: null},
  };
  const legacySections = buildStructuredSections(legacyV2Data, 'outline-specification-v3');
  assert.deepEqual(legacySections.map(s => s.id), ['purpose-outcomes', 'stages', 'completion']);
  const legacyHtml = renderToStaticMarkup(createElement(StructuredYamlView, {data: legacyV2Data}));
  assert.match(legacyHtml, /data-artifact-family="outline-specification-v3"/);
  assert.match(legacyHtml, /data-component="purpose-visual"/);
  assert.match(legacyHtml, /data-graphic="pipeline"[^>]*data-pipeline-kind="stage"/);
  assert.match(legacyHtml, /Legacy V2 Outline/);
  assert.doesNotMatch(legacyHtml, /data-section-id="business-flow-outline"/);
  assert.doesNotMatch(legacyHtml, /data-section-id="modules"/);
  assert.doesNotMatch(legacyHtml, /data-section-id="contracts"/);
  assert.doesNotMatch(legacyHtml, /data-section-id="allocations"/);
  assert.doesNotMatch(legacyHtml, /data-section-id="notes"/);
  assertNoJsonLeak(legacyHtml, 'legacy outline-specification-v2');

  // SpecificationExplorerView renders v3 stage contract refs cleanly alongside legacy stages
  const v3Artifact: Artifact = {
    id: 'outline-20261203-001',
    family: 'outline-specification',
    artifactType: 'outline-specification',
    title: 'Flow-First Architecture Roadmap',
    path: '.work-bundle/orchestration/outline/active/outline-20261203-001.outline.yaml',
    schemaVersion: 3,
    status: 'verified',
    lifecycle: 'active',
    data: v3Data,
    references: [],
  };
  const explorerWorkspace = {
    id: 'wb-outline-test',
    specifications: [v3Artifact],
    artifacts: [v3Artifact],
    relationships: [],
    unresolved: [],
    timelines: [],
    diagnostics: [],
  } as unknown as Workspace;
  const explorerHtml = renderToStaticMarkup(
    createElement(SpecificationExplorerView, {
      workspace: explorerWorkspace,
      selection: {
        ...initialSelection,
        workspaceId: 'wb-outline-test',
        specificationId: v3Artifact.id,
        specificationPath: v3Artifact.path,
        specificationFamily: v3Artifact.family,
        breadcrumbs: [v3Artifact.path],
      },
      navigate: () => {},
      onRead: () => {},
    }),
  );
  assert.match(explorerHtml, /produces CTR-outline-v3-schema/);
  assert.match(explorerHtml, /consumes CTR-outline-v3-schema/);
  assert.match(explorerHtml, /data-section-id="business-flow-outline"/);
  assertNoJsonLeak(explorerHtml, 'SpecificationExplorerView outline-specification-v3');
});

test('StructuredYamlView detects wrapped & unwrapped compiled-task-brief strictly ahead of task-v5, respects artifact_type + historical v1..v5 aliases, and renders task-v5 forbidden_files cleanly', async () => {
  const wrappedBrief = ARTIFACT_FIXTURES['compiled-task-brief'].data;
  const unwrappedBrief = wrappedBrief.task_brief as Record<string, unknown>;

  // Validate slim v2 compiled-task-brief fixture directly against frozen compiled-task-brief-v2.schema.json
  const toolkitRoot =
    process.env.WB_GUI_TEST_TOOLKIT_ROOT ??
    (existsSync(resolve('../work-bundle-main')) ? resolve('../work-bundle-main') : await resolveTestToolkitRoot());
  const briefSchemaPath = join(
    toolkitRoot,
    'references/assets/orchestration/contract/compiled-task-brief-v2.schema.json',
  );
  assert.ok(existsSync(briefSchemaPath), 'compiled-task-brief-v2.schema.json must exist in toolkit');
  const briefSchema = JSON.parse(readFileSync(briefSchemaPath, 'utf8'));
  const ajv = new (Ajv2020 as unknown as new (options: unknown) => any)({strict: false, allErrors: true});
  (addFormats as unknown as (ajv: any) => void)(ajv);
  const validateBrief = ajv.compile(briefSchema);
  assert.equal(
    validateBrief(wrappedBrief),
    true,
    `compiled-task-brief fixture must validate against compiled-task-brief-v2.schema.json: ${JSON.stringify(validateBrief.errors)}`,
  );

  // Both wrapped and unwrapped slim v2 compiled-task-briefs (which carry phase_id & steps!) detect strictly ahead of task-v5
  assert.equal(detectOrchestrationFamily(wrappedBrief), 'compiled-task-brief');
  assert.equal(detectOrchestrationFamily(unwrappedBrief), 'compiled-task-brief');
  assert.equal(
    detectOrchestrationFamily({
      plan_id: 'plan-1',
      phase_id: 'phase-2',
      task_id: 'task-6',
      goal: 'Slim unwrapped brief snippet',
      steps: ['Step 1'],
    }),
    'compiled-task-brief',
  );

  // Genuine partial task-v5 without compiled brief markers still classifies as task-v5
  assert.equal(
    detectOrchestrationFamily({id: 'task-6', phase_id: 'phase-2', steps: ['Step 1']}),
    'task-v5',
  );

  // Explicit artifact_type always wins over familyHint and structural heuristics
  assert.equal(
    detectOrchestrationFamily(
      {artifact_type: 'task', phase_id: 'phase-2', task_id: 'task-6', steps: ['Step 1']},
      'compiled-task-brief',
    ),
    'task-v5',
  );

  // Historical v1..v5 family aliases remain preserved
  const aliasCases: Array<[string, KnownOrchestrationFamily]> = [
    ['specification-v1', 'specification-v3'],
    ['specification-v2', 'specification-v3'],
    ['specification-v3', 'specification-v3'],
    ['plan-v1', 'plan-v2'],
    ['plan-v2', 'plan-v2'],
    ['phase-v1', 'phase-v3'],
    ['phase-v2', 'phase-v3'],
    ['phase-v3', 'phase-v3'],
    ['task-v1', 'task-v5'],
    ['task-v2', 'task-v5'],
    ['task-v3', 'task-v5'],
    ['task-v4', 'task-v5'],
    ['task-v5', 'task-v5'],
    ['task-plan-v1', 'task-plan-v3'],
    ['task-plan-v2', 'task-plan-v3'],
    ['task-plan-v3', 'task-plan-v3'],
    ['compiled-task-brief', 'compiled-task-brief'],
    ['compiled-task-brief-v1', 'compiled-task-brief'],
    ['compiled-task-brief-v2', 'compiled-task-brief'],
    ['task-brief', 'compiled-task-brief'],
  ];
  for (const [alias, expected] of aliasCases) {
    assert.equal(detectOrchestrationFamily({id: 'alias-check'}, alias), expected, `hint alias ${alias}`);
    assert.equal(detectOrchestrationFamily({artifact_type: alias, id: 'alias-check'}), expected, `artifact_type alias ${alias}`);
  }

  // Both wrapped and unwrapped slim v2 compiled-task-briefs produce identical typed sections with zero additional-fields or JSON leaks
  const wrappedSections = buildStructuredSections(wrappedBrief, 'compiled-task-brief');
  const unwrappedSections = buildStructuredSections(unwrappedBrief, 'compiled-task-brief');
  assert.deepEqual(
    wrappedSections.map(s => s.id),
    unwrappedSections.map(s => s.id),
  );
  assert.equal(wrappedSections.some(s => s.id === 'additional-fields'), false);

  for (const [label, payload] of [
    ['wrapped compiled-task-brief', wrappedBrief],
    ['unwrapped compiled-task-brief', unwrappedBrief],
  ] as const) {
    const html = renderToStaticMarkup(createElement(StructuredYamlView, {data: payload}));
    assert.match(html, /data-artifact-family="compiled-task-brief"/);
    assert.match(html, /Compiled Task Brief/);
    assert.match(html, /data-section-id="goal-overview"/);
    assert.match(html, /data-section-id="files-interfaces"/);
    assert.match(html, /data-component="scope-visual"/);
    assert.match(html, /execution_root/);
    assert.match(html, /work-bundle-main\/scripts\/orch\.py/);
    assert.match(html, /data-section-id="obligations-decisions"/);
    assert.match(html, /bf-gui-compat/);
    assert.match(html, /DEC-014/);
    assert.match(html, /data-section-id="source-flow-context"/);
    assert.match(html, /Flowchart-Centered GUI Compatibility/);
    assert.match(html, /GUI must detect compiled-task-brief ahead of task-v5\./);
    assert.match(html, /Frozen Producer Schemas/);
    assert.match(html, /data-section-id="accepted-dependencies"/);
    assert.match(html, /accepted-task-1/);
    assert.match(html, /data-section-id="outline-context"/);
    assert.match(html, /CTR-BRIEF-V2/);
    assert.match(html, /data-section-id="validation"/);
    assert.match(html, /VAL-T6-GUI-COMPAT/);
    assert.match(html, /data-section-id="remote-execution"/);
    assert.match(html, /build-box-1/);
    assert.doesNotMatch(html, /data-section-id="additional-fields"/);
    assertNoJsonLeak(html, label);
  }

  // task-v5 renders forbidden_files inside files-interfaces (not additional-fields) and escapes XSS
  const taskV5Data = {
    ...ARTIFACT_FIXTURES['task-v5'].data,
    forbidden_files: ['work-bundle-main/scripts/orch.py', 'forbidden/<script>alert(1)</script>'],
  };
  const taskV5Sections = buildStructuredSections(taskV5Data, 'task-v5');
  assert.equal(taskV5Sections.some(s => s.id === 'additional-fields'), false);
  const filesSection = taskV5Sections.find(s => s.id === 'files-interfaces');
  assert.ok(filesSection?.fields.some(f => f.key === 'forbidden_files'));
  const taskV5Html = renderToStaticMarkup(createElement(StructuredYamlView, {data: taskV5Data}));
  assert.match(taskV5Html, /data-field-key="forbidden_files"/);
  assert.match(taskV5Html, /Forbidden files/);
  assert.match(taskV5Html, /work-bundle-main\/scripts\/orch\.py/);
  assert.doesNotMatch(taskV5Html, /<script>/);
  assert.match(taskV5Html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assertNoJsonLeak(taskV5Html, 'task-v5 with forbidden_files');

  // Slim v2 compiled-task-brief escapes XSS strings across goal, files.forbidden, obligations, decisions, and source_flow_context
  const xssBrief = structuredClone(wrappedBrief) as {task_brief: Record<string, unknown>};
  xssBrief.task_brief.goal = 'Safe goal <script>alert("brief-xss")</script>';
  (xssBrief.task_brief.files as Record<string, unknown>).forbidden = ['<img src=x onerror=alert(1)>'];
  const xssBriefHtml = renderToStaticMarkup(createElement(StructuredYamlView, {data: xssBrief}));
  assert.doesNotMatch(xssBriefHtml, /<script>/);
  assert.doesNotMatch(xssBriefHtml, /<img\b/);
  assert.match(xssBriefHtml, /&lt;script&gt;alert\(&quot;brief-xss&quot;\)&lt;\/script&gt;/);
  assertNoJsonLeak(xssBriefHtml, 'compiled-task-brief XSS');
});

test('StructuredYamlView and ArtifactGraphicSections handle Catalog v17 family aliases, alias-free accepted-task-result-v4, slim task-plan-v4, and stage task_plan_id', () => {
  // Generic /-v\d+$/ normalization handles Catalog v17 primary schemas alongside legacy versions
  const v17AliasCases: Array<[string, KnownOrchestrationFamily]> = [
    ['outline-specification-v4', 'outline-specification-v3'],
    ['specification-v4', 'specification-v3'],
    ['task-plan-v4', 'task-plan-v3'],
    ['phase-v4', 'phase-v3'],
    ['task-v6', 'task-v5'],
    ['implementation-review-v4', 'implementation-review'],
    ['accepted-task-result-v4', 'accepted-task-result'],
    ['final-workflow-review-v3', 'final-workflow-review'],
  ];
  for (const [alias, expected] of v17AliasCases) {
    assert.equal(detectOrchestrationFamily({id: 'v17-check'}, alias), expected, `hint alias ${alias}`);
    assert.equal(detectOrchestrationFamily({artifact_type: alias, id: 'v17-check'}), expected, `artifact_type alias ${alias}`);
  }

  // Structural detection works WITHOUT artifact_type for alias-free accepted-task-result-v4 and slim task-plan-v4
  assert.equal(
    detectOrchestrationFamily({
      id: 'accepted-v4-only',
      plan_id: 'plan-1',
      task_id: 'task-1',
      product_identity: {kind: 'commit', sha256: 'a'.repeat(64)},
      executor_result: {id: 'result-1', sha256: 'b'.repeat(64)},
      knowledge_disposition: {action: 'none', reason: 'No durable note update.'},
    }),
    'accepted-task-result',
  );
  assert.equal(
    detectOrchestrationFamily({
      id: 'task-plan-slim-v4',
      goal: 'Slim task plan without stopping_conditions or truth_basis.',
      steps: [{id: 'step-1', summary: 'Implement compact check.'}],
      essential_checks: ['pnpm run typecheck'],
    }),
    'task-plan-v3',
  );

  // Alias-free accepted-task-result-v4 renders product_identity.sha256 in ExecutionOutcomeVisual with zero JSON leaks
  const aliasFreeAccepted = {
    artifact_type: 'accepted-task-result',
    schema_version: 4,
    id: 'accepted-v4-clean',
    plan_id: 'plan-20261213-s1',
    task_id: 'task-5-gui',
    started_at: '2026-12-13T10:00:00Z',
    accepted_at: '2026-12-13T10:15:00Z',
    authority_identity: {id: 'task-5-gui', sha256: '1'.repeat(64)},
    product_identity: {kind: 'commit', sha256: 'deadbeef'.repeat(8)},
    executor_result: {id: 'result-5', sha256: '2'.repeat(64)},
    implementation_review: {id: 'review-5', sha256: '3'.repeat(64)},
    validation_outcomes: [{id: 'VAL-T5', result: 'passed', summary: 'Build passed.'}],
    unresolved_material_defects: [],
    knowledge_disposition: {action: 'update', reason: 'Updated GUI lockstep note.'},
    date_created: '2026-12-13',
    last_updated: '2026-12-13',
  };
  const acceptedHtml = renderToStaticMarkup(createElement(StructuredYamlView, {data: aliasFreeAccepted}));
  assert.match(acceptedHtml, /data-artifact-family="accepted-task-result"/);
  assert.match(acceptedHtml, /deadbeefdead/);
  assert.match(acceptedHtml, /Updated GUI lockstep note\./);
  assert.doesNotMatch(acceptedHtml, /data-section-id="additional-fields"/);
  assertNoJsonLeak(acceptedHtml, 'alias-free accepted-task-result-v4');

  // ExecutionOutcomeVisual falls back to product_identity.sha256 when legacy product_sha256 is absent
  const outcomeVisualHtml = renderToStaticMarkup(
    createElement(ExecutionOutcomeVisual, {
      mode: 'accepted',
      fields: [
        {key: 'executor_result', label: 'Executor result', value: {id: 'result-5', sha256: '2'.repeat(64)}},
        {key: 'product_identity', label: 'Product identity', value: {kind: 'commit', sha256: 'deadbeef'.repeat(8)}},
        {key: 'knowledge_disposition', label: 'Knowledge disposition', value: {action: 'update', reason: 'Updated GUI lockstep note.'}},
      ],
      renderValue: value => String((value as Record<string, unknown>)?.id ?? ''),
    }),
  );
  assert.match(outcomeVisualHtml, /Product SHA-256/);
  assert.match(outcomeVisualHtml, /Copy product SHA-256/);
  assert.match(outcomeVisualHtml, /deadbeefdead/);
  assert.doesNotMatch(outcomeVisualHtml, /data-field-key="product_identity"/);

  // outline-specification-v4 stage with task_plan_id renders copyable task_plan_id badge in GraphicPipelineVisual
  const v4Outline = {
    ...ARTIFACT_FIXTURES['outline-specification-v3'].data,
    schema_version: 4,
    id: 'outline-20261213-v4',
    stages: [
      {
        id: 'stage-light-direct',
        title: 'Direct Lightweight Stage',
        intended_outcome: 'Deliver bounded change via direct task_plan_id.',
        source_ids: ['OUT-gui-v3'],
        disposition: 'selected',
        specification_id: null,
        task_plan_id: 'task-plan-20261213-direct',
        execution_path: 'lightweight',
        closure: null,
        reason: null,
      },
    ],
  };
  const outlineV4Html = renderToStaticMarkup(
    createElement(StructuredYamlView, {data: v4Outline, family: 'outline-specification-v4'}),
  );
  assert.match(outlineV4Html, /data-artifact-family="outline-specification-v3"/);
  assert.match(outlineV4Html, /task-plan-20261213-direct/);
  assert.match(outlineV4Html, /Copy task plan ID/);
  assertNoJsonLeak(outlineV4Html, 'outline-specification-v4 with stage task_plan_id');
});
