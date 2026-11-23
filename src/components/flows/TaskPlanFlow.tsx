import {useMemo, useState} from 'react';
import type {Artifact} from '../../../shared/contracts.ts';
import type {FlowProjection} from '../../../shared/semantic-flows.ts';
import {
  buildSpecAttributeIndex,
  buildSpecFlowProjection,
  buildTaskPlanFlowModel,
} from '../../specFlowModel.ts';
import type {Selection} from '../../state.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {Clip} from '../viz/Clip.tsx';
import {SemanticFlow} from './SemanticFlow.tsx';
import SemanticFlowController from './SemanticFlowController.tsx';
import {SemanticFlowDetail} from './SemanticFlowDetail.tsx';

export interface TaskPlanFlowProps {
  workspaceId: string;
  taskPlan: Artifact;
  sourceSpec?: Artifact;
  selection: Selection;
  navigate: (patch: Partial<Selection>) => void;
  onRead: (target: ViewerTarget) => void;
  refresh?: string;
}

type PlanFlowMode = 'steps' | 'business' | 'implementation';

function countFlowNodes(spec: Artifact | undefined, key: 'business_flow' | 'implementation_flow'): number {
  const section = spec?.data[key];
  if (!section || typeof section !== 'object' || Array.isArray(section)) return 0;
  const nodes = (section as Record<string, unknown>).nodes;
  return Array.isArray(nodes) ? nodes.length : 0;
}

export function TaskPlanFlow({
  workspaceId,
  taskPlan,
  sourceSpec,
  selection,
  navigate,
  onRead,
  refresh = '',
}: TaskPlanFlowProps) {
  const model = useMemo(
    () => buildTaskPlanFlowModel(workspaceId, taskPlan, sourceSpec),
    [workspaceId, taskPlan, sourceSpec],
  );
  const specAttributes = useMemo(
    () => (sourceSpec && sourceSpec.schemaVersion >= 2 ? buildSpecAttributeIndex(sourceSpec.data) : null),
    [sourceSpec],
  );
  const hasSpecFlows = Boolean(sourceSpec && sourceSpec.schemaVersion >= 2 && specAttributes && specAttributes.byNodeId.size > 0);

  const initialMode: PlanFlowMode =
    hasSpecFlows && selection.nodeId && specAttributes?.nodeViewById.has(selection.nodeId)
      ? (specAttributes.nodeViewById.get(selection.nodeId) ?? selection.flowView)
      : 'steps';

  const [mode, setMode] = useState<PlanFlowMode>(initialMode);
  const [selectedPlanNodeId, setSelectedPlanNodeId] = useState<string>(() =>
    selection.nodeId && model.attributesByNodeId.has(selection.nodeId) ? selection.nodeId : '',
  );

  const activeSpecView: 'business' | 'implementation' | null =
    mode === 'steps' ? null : mode;

  const seedSpecProjection: FlowProjection | null = useMemo(() => {
    if (!sourceSpec || !activeSpecView) return null;
    return buildSpecFlowProjection(workspaceId, sourceSpec, activeSpecView, selection.flowParentId);
  }, [workspaceId, sourceSpec, activeSpecView, selection.flowParentId]);

  const bfCount = countFlowNodes(sourceSpec, 'business_flow');
  const ifCount = countFlowNodes(sourceSpec, 'implementation_flow');

  if (activeSpecView && sourceSpec && hasSpecFlows) {
    return (
      <div className="task-plan-flow-stack">
        <div className="flow-heading">
          <div className="segmented" aria-label="Lightweight plan and specification flows">
            <button
              type="button"
              aria-pressed={false}
              onClick={() => {
                setMode('steps');
                navigate({nodeId: '', flowParentId: ''});
              }}
            >
              Plan steps ({model.stepCount})
            </button>
            <button
              type="button"
              aria-pressed={activeSpecView === 'business'}
              onClick={() => {
                setMode('business');
                navigate({flowView: 'business', nodeId: '', flowParentId: ''});
              }}
            >
              Spec: Business target ({bfCount})
            </button>
            <button
              type="button"
              aria-pressed={activeSpecView === 'implementation'}
              onClick={() => {
                setMode('implementation');
                navigate({flowView: 'implementation', nodeId: '', flowParentId: ''});
              }}
            >
              Spec: Implementation approach ({ifCount})
            </button>
          </div>
        </div>
        <SemanticFlowController
          workspaceId={workspaceId}
          selection={{...selection, flowView: activeSpecView}}
          navigate={patch => {
            if (patch.flowView) setMode(patch.flowView);
            navigate(patch);
          }}
          onRead={onRead}
          refresh={refresh}
          specification={sourceSpec}
          showTitle={false}
          specAttributes={specAttributes}
          seedProjection={seedSpecProjection}
        />
      </div>
    );
  }

  const activeNodeId =
    selectedPlanNodeId && model.detailProjections.has(selectedPlanNodeId)
      ? selectedPlanNodeId
      : selection.nodeId && model.detailProjections.has(selection.nodeId)
        ? selection.nodeId
        : '';
  const detailProjection = activeNodeId ? model.detailProjections.get(activeNodeId) ?? null : null;
  const detailAttributes = activeNodeId ? model.attributesByNodeId.get(activeNodeId) : undefined;
  const showInspector = Boolean(detailProjection);

  const openSpecNode = (nodeId: string) => {
    if (!sourceSpec || !hasSpecFlows) return;
    const targetView = specAttributes?.nodeViewById.get(nodeId) ?? 'business';
    setMode(targetView);
    navigate({nodeId, flowView: targetView, flowParentId: ''});
  };

  return (
    <section className="semantic-flow-view is-focused" aria-label="Lightweight plan execution flow">
      <header className="flow-heading">
        <div className="segmented" aria-label="Lightweight plan and specification flows">
          <button type="button" aria-pressed={true} onClick={() => setMode('steps')}>
            Plan steps ({model.stepCount})
          </button>
          {hasSpecFlows && (
            <>
              <button
                type="button"
                aria-pressed={false}
                onClick={() => {
                  setMode('business');
                  navigate({flowView: 'business', nodeId: '', flowParentId: ''});
                }}
              >
                Spec: Business target ({bfCount})
              </button>
              <button
                type="button"
                aria-pressed={false}
                onClick={() => {
                  setMode('implementation');
                  navigate({flowView: 'implementation', nodeId: '', flowParentId: ''});
                }}
              >
                Spec: Implementation approach ({ifCount})
              </button>
            </>
          )}
        </div>
      </header>

      <div className="flow-basis">
        <span className="badge tone-purple">Lightweight plan</span>
        <Clip text={model.projection.basis.summary} className="flow-basis-summary" />
      </div>

      <div className={'flow-workbench' + (showInspector ? ' has-inspector' : '')}>
        <div className="flow-graph-region">
          <SemanticFlow
            projection={model.projection}
            selectedId={activeNodeId}
            busy={false}
            focused
            nodeAttributes={model.attributesByNodeId}
            onSelect={id => setSelectedPlanNodeId(current => (current === id ? '' : id))}
            onBrowse={() => {}}
          />
          {!activeNodeId && (
            <p className="flow-selection-hint muted">
              Click the Goal, any Step node, or Verification to inspect attached obligations, decisions, authority, and outcome.
            </p>
          )}
        </div>
        {detailProjection && (
          <aside className="flow-detail-region flow-inspector-drawer" aria-label="Selected plan node inspector">
            <SemanticFlowDetail
              projection={detailProjection}
              references={[]}
              attributes={detailAttributes}
              canBrowseChildren={false}
              onTasks={() => {}}
              onTask={() => {}}
              onFollow={() => {}}
              onBrowse={() => {}}
              onSelect={id => setSelectedPlanNodeId(id)}
              onView={(view, nodeId) => {
                if (view !== 'model') {
                  setMode(view);
                  navigate({flowView: view, nodeId, flowParentId: ''});
                }
              }}
              onEntity={() => {}}
              onOpenSpecNode={hasSpecFlows ? openSpecNode : undefined}
              onClose={() => setSelectedPlanNodeId('')}
            />
          </aside>
        )}
      </div>
    </section>
  );
}
