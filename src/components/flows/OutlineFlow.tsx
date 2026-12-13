import {useMemo, useState} from 'react';
import type {Artifact} from '../../../shared/contracts.ts';
import {
  buildOutlineFlowModel,
  type OutlineFlowChart,
  type OutlineFlowPathKind,
  type OutlineFlowViewKind,
} from '../../specFlowModel.ts';
import type {Selection} from '../../state.ts';
import {Clip} from '../viz/Clip.tsx';
import {SemanticFlow} from './SemanticFlow.tsx';
import {SemanticFlowDetail} from './SemanticFlowDetail.tsx';

export interface OutlineFlowProps {
  workspaceId: string;
  outline: Artifact;
  selection: Selection;
  navigate: (patch: Partial<Selection>) => void;
  onOpenSpecification?: (specId: string) => void;
  onOpenTaskPlan?: (taskPlanId: string) => void;
}

function flowKindToneClass(kind: OutlineFlowPathKind): string {
  switch (kind) {
    case 'failure':
      return 'tone-red';
    case 'concurrency':
      return 'tone-purple';
    case 'alternative':
      return 'tone-cyan';
    default:
      return 'tone-blue';
  }
}

export function OutlineFlow({
  workspaceId,
  outline,
  selection,
  navigate,
  onOpenSpecification,
  onOpenTaskPlan,
}: OutlineFlowProps) {
  const model = useMemo(
    () => buildOutlineFlowModel(workspaceId, outline),
    [workspaceId, outline],
  );

  const initialView: OutlineFlowViewKind = useMemo(() => {
    if (selection.nodeId) {
      if (model.views.stages?.detailProjections.has(selection.nodeId)) return 'stages';
      if (model.views.modules?.detailProjections.has(selection.nodeId)) return 'modules';
      if (model.views.flows?.detailProjections.has(selection.nodeId)) return 'flows';
    }
    return model.availableViews[0]?.id ?? 'stages';
  }, [model, selection.nodeId]);

  const [activeView, setActiveView] = useState<OutlineFlowViewKind>(initialView);
  const [focusedFlowId, setFocusedFlowId] = useState<string>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string>(() => selection.nodeId || '');

  const effectiveView: OutlineFlowViewKind = model.views[activeView]
    ? activeView
    : (model.availableViews[0]?.id ?? 'stages');

  const activeChart: OutlineFlowChart | null = useMemo(() => {
    if (effectiveView === 'stages') return model.views.stages ?? null;
    if (effectiveView === 'modules') return model.views.modules ?? null;
    const flowsView = model.views.flows;
    if (!flowsView) return null;
    if (focusedFlowId !== 'all') {
      const single = flowsView.flows.find(f => f.id === focusedFlowId);
      if (single) return single.chart;
    }
    return flowsView;
  }, [model, effectiveView, focusedFlowId]);

  if (!activeChart) {
    return null;
  }

  const activeNodeId =
    selectedNodeId && activeChart.detailProjections.has(selectedNodeId)
      ? selectedNodeId
      : selection.nodeId && activeChart.detailProjections.has(selection.nodeId)
        ? selection.nodeId
        : '';

  const detailProjection = activeNodeId ? (activeChart.detailProjections.get(activeNodeId) ?? null) : null;
  const detailAttributes = activeNodeId ? activeChart.attributesByNodeId.get(activeNodeId) : undefined;
  const showInspector = Boolean(detailProjection);

  const handleSelectView = (nextView: OutlineFlowViewKind) => {
    setActiveView(nextView);
    setSelectedNodeId('');
    navigate({nodeId: '', flowParentId: ''});
  };

  const handleOpenStage = (stageId: string) => {
    if (!model.views.stages?.detailProjections.has(stageId)) return;
    setActiveView('stages');
    setSelectedNodeId(stageId);
    navigate({nodeId: stageId, flowParentId: ''});
  };

  const flowsList = model.views.flows?.flows ?? [];

  return (
    <section className="semantic-flow-view is-focused" aria-label="Outline specification flowchart">
      <header className="flow-heading">
        <div className="segmented" aria-label="Outline architecture flow views">
          {model.availableViews.map(view => (
            <button
              key={view.id}
              type="button"
              aria-pressed={effectiveView === view.id}
              onClick={() => handleSelectView(view.id)}
            >
              {view.label} ({view.count})
            </button>
          ))}
        </div>
      </header>

      {effectiveView === 'flows' && flowsList.length > 1 && (
        <div className="spec-kpi-bar" role="group" aria-label="Filter outline business flows">
          <button
            type="button"
            className={`spec-filter-pill${focusedFlowId === 'all' ? ' is-selected' : ''}`}
            aria-pressed={focusedFlowId === 'all'}
            onClick={() => {
              setFocusedFlowId('all');
              setSelectedNodeId('');
            }}
          >
            <span>All flows</span>
            <span className="mono">{flowsList.length}</span>
          </button>
          {flowsList.map(flow => (
            <button
              key={flow.id}
              type="button"
              className={`spec-filter-pill ${flowKindToneClass(flow.kind)}${focusedFlowId === flow.id ? ' is-selected' : ''}`}
              aria-pressed={focusedFlowId === flow.id}
              onClick={() => {
                setFocusedFlowId(flow.id);
                setSelectedNodeId('');
              }}
            >
              <i className="dot" aria-hidden="true" />
              <span>{flow.title}</span>
              <span className="mono">{flow.kind}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flow-basis">
        <span className="badge tone-cyan">Outline v{outline.schemaVersion}</span>
        <Clip text={activeChart.projection.basis.summary} className="flow-basis-summary" />
      </div>

      <div className={'flow-workbench' + (showInspector ? ' has-inspector' : '')}>
        <div className="flow-graph-region">
          <SemanticFlow
            projection={activeChart.projection}
            selectedId={activeNodeId}
            busy={false}
            focused
            nodeAttributes={activeChart.attributesByNodeId}
            onSelect={id => {
              setSelectedNodeId(current => {
                const next = current === id ? '' : id;
                navigate({nodeId: next});
                return next;
              });
            }}
            onBrowse={() => {}}
          />
          {!activeNodeId && (
            <p className="flow-selection-hint muted">
              {effectiveView === 'stages'
                ? 'Click any Stage to inspect its outcomes, contracts, open questions, rules, and linked specification or task plan.'
                : effectiveView === 'modules'
                  ? 'Click any Module to inspect its owns/excludes fence and produced or consumed contracts.'
                  : 'Click any Business Flow or Step to inspect its path kind, sequence, and traversed stages.'}
            </p>
          )}
        </div>

        {detailProjection && (
          <aside className="flow-detail-region flow-inspector-drawer" aria-label="Selected outline node inspector">
            <SemanticFlowDetail
              projection={detailProjection}
              references={[]}
              attributes={detailAttributes}
              canBrowseChildren={false}
              onTasks={() => {}}
              onTask={() => {}}
              onFollow={() => {}}
              onBrowse={() => {}}
              onSelect={id => setSelectedNodeId(id)}
              onView={() => {}}
              onEntity={() => {}}
              onOpenSpecification={onOpenSpecification}
              onOpenTaskPlan={onOpenTaskPlan}
              onOpenOutlineStage={model.views.stages ? handleOpenStage : undefined}
              onClose={() => {
                setSelectedNodeId('');
                navigate({nodeId: ''});
              }}
            />
          </aside>
        )}
      </div>
    </section>
  );
}
