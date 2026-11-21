import {useState} from 'react';
import {AlertTriangle, ArrowUpRight, CheckCircle2, ShieldAlert} from 'lucide-react';
import type {
  Snapshot,
  SpecLifecycleSummary,
  Workspace,
  WorkspaceAttentionItem,
  WorkspaceRecentOutcome,
} from '../../../shared/contracts.ts';
import type {ScheduleItem} from '../../activitySchedule.ts';
import {defectIndexIncomplete, keyed, ruleIndexIncomplete} from '../../dashboard.ts';
import {formatTimestamp} from '../../format.ts';
import {clearExploration, initialSelection, type Selection} from '../../state.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {lifecycleStageLabel, lifecycleStageTone} from '../SpecLifecycleBanner.tsx';
import {Badge, Chip} from '../viz/Badge.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {ActivityPanel} from './ActivityPanel.tsx';
import {DefectPanel} from './DefectPanel.tsx';
import {InvocationPanel} from './InvocationPanel.tsx';
import {KpiStrip} from './KpiStrip.tsx';
import {RulePanel} from './RulePanel.tsx';
import {SchedulePanel} from './SchedulePanel.tsx';
import {WorkspaceFleet} from './WorkspaceFleet.tsx';
import {localDay, shortDate, statusTone} from './display.ts';

export interface DashboardAttentionEntry {
  workspaceId: string;
  workspaceSlug: string;
  item: WorkspaceAttentionItem;
  lifecycle?: SpecLifecycleSummary;
}

export interface DashboardOutcomeEntry {
  workspaceId: string;
  workspaceSlug: string;
  outcome: WorkspaceRecentOutcome;
}

export interface DashboardAttentionRollup {
  inFlightCount: number;
  blockedTasks: number;
  reviewingCount: number;
  blockingOpenQuestions: number;
  amendmentDivergenceCount: number;
  entries: DashboardAttentionEntry[];
  recentOutcomes: DashboardOutcomeEntry[];
}

/** O(summary) aggregation across already-loaded dashboard workspace summaries (zero extra reads). */
export function aggregateDashboardAttention(workspaces: readonly Workspace[]): DashboardAttentionRollup {
  let inFlightCount = 0;
  let blockedTasks = 0;
  let reviewingCount = 0;
  let blockingOpenQuestions = 0;
  let amendmentDivergenceCount = 0;
  const entries: DashboardAttentionEntry[] = [];
  const recentOutcomes: DashboardOutcomeEntry[] = [];

  for (const w of workspaces) {
    if (!w.available) continue;
    const lifecycles = w.specLifecycles ?? [];
    for (const lc of lifecycles) {
      if (lc.amendmentDivergence === true) amendmentDivergenceCount += 1;
    }
    const attention = w.attention;
    if (!attention) continue;
    inFlightCount += attention.inFlightCount;
    reviewingCount += attention.reviewingCount;
    blockingOpenQuestions += attention.blockingOpenQuestions;

    const itemBlockedTasks = attention.items.reduce((sum, item) => sum + item.stageCounts.blocked, 0);
    blockedTasks += Math.max(attention.blockedCount, itemBlockedTasks);

    for (const item of attention.items) {
      const lifecycle = lifecycles.find(
        lc => lc.specificationPath === item.path || lc.specificationId === item.id,
      );
      entries.push({workspaceId: w.id, workspaceSlug: w.slug, item, lifecycle});
    }
    for (const outcome of attention.recentOutcomes) {
      recentOutcomes.push({workspaceId: w.id, workspaceSlug: w.slug, outcome});
    }
  }

  recentOutcomes.sort((a, b) => (b.outcome.recordedAt ?? '').localeCompare(a.outcome.recordedAt ?? ''));

  return {
    inFlightCount,
    blockedTasks,
    reviewingCount,
    blockingOpenQuestions,
    amendmentDivergenceCount,
    entries: entries.slice(0, 12),
    recentOutcomes: recentOutcomes.slice(0, 8),
  };
}

export function DashboardAttentionStrip({
  workspaces,
  navigate,
}: {
  workspaces: Workspace[];
  navigate: (p: Partial<Selection>) => void;
}) {
  const rollup = aggregateDashboardAttention(workspaces);
  const hasAnything =
    rollup.entries.length > 0 ||
    rollup.recentOutcomes.length > 0 ||
    rollup.inFlightCount > 0 ||
    rollup.blockedTasks > 0 ||
    rollup.blockingOpenQuestions > 0 ||
    rollup.amendmentDivergenceCount > 0;

  if (!hasAnything) return null;

  const openAttentionEntry = (entry: DashboardAttentionEntry) => {
    const {workspaceId, item} = entry;
    if (item.activeTaskRecordKey || item.recordKey) {
      navigate({
        ...initialSelection,
        ...clearExploration,
        view: 'workspace',
        workspaceId,
        operation: 'specifications',
        recordKey: item.activeTaskRecordKey ?? item.recordKey ?? '',
      });
      return;
    }
    navigate({
      ...initialSelection,
      ...clearExploration,
      view: 'workspace',
      workspaceId,
      operation: 'specifications',
      ...(item.family === 'task-plan'
        ? {artifactPath: item.path, artifactFamily: item.family}
        : {specificationId: item.id, specificationPath: item.path, specificationFamily: item.family}),
      ...(item.activeTaskId ? {taskId: item.activeTaskId} : {}),
      breadcrumbs: [item.path],
    });
  };

  const openOutcomeEntry = (entry: DashboardOutcomeEntry) => {
    const {workspaceId, outcome} = entry;
    navigate({
      ...initialSelection,
      ...clearExploration,
      view: 'workspace',
      workspaceId,
      operation: 'specifications',
      ...(outcome.recordKey
        ? {recordKey: outcome.recordKey}
        : outcome.path
          ? {artifactPath: outcome.path, artifactFamily: outcome.family, breadcrumbs: [outcome.path]}
          : {}),
    });
  };

  return (
    <HudPanel
      id="dashboard-attention"
      title="In-Flight & Needs Attention"
      icon={AlertTriangle}
      className="attention-strip"
      aside={
        <div className="attention-aside-badges">
          {rollup.inFlightCount > 0 && <Badge tone="cyan">{rollup.inFlightCount} in flight</Badge>}
          {rollup.blockedTasks > 0 && <Badge tone="red">{rollup.blockedTasks} blocked</Badge>}
          {rollup.reviewingCount > 0 && <Badge tone="amber">{rollup.reviewingCount} reviewing</Badge>}
          {rollup.blockingOpenQuestions > 0 && (
            <Badge tone="red">
              <ShieldAlert size={11} aria-hidden="true" /> {rollup.blockingOpenQuestions} blocking open question
              {rollup.blockingOpenQuestions === 1 ? '' : 's'}
            </Badge>
          )}
          {rollup.amendmentDivergenceCount > 0 && (
            <Badge tone="amber">
              {rollup.amendmentDivergenceCount} amendment divergence
            </Badge>
          )}
        </div>
      }
    >
      <div className="attention-grid">
        {rollup.entries.length > 0 && (
          <ul className="bounded-list attention-list" aria-label="In-flight and attention items">
            {rollup.entries.map(entry => {
              const {item, lifecycle} = entry;
              const activePhaseId = lifecycle?.activePhaseId ?? null;
              const activeTaskId = item.activeTaskId ?? lifecycle?.activeTaskId ?? null;
              return (
                <li className="attention-item" key={`${entry.workspaceId}:${item.family}:${item.path}`}>
                  <div className="attention-item-main">
                    <div className="attention-item-head">
                      <Badge tone={lifecycleStageTone(item.stage)} dot>
                        {lifecycleStageLabel(item.stage)}
                      </Badge>
                      <strong>{item.title}</strong>
                      <Chip>{entry.workspaceSlug}</Chip>
                      {item.blockingOpenQuestions > 0 && (
                        <Badge tone="red">{item.blockingOpenQuestions} blocking Q</Badge>
                      )}
                      {lifecycle?.amendmentDivergence === true && (
                        <Badge tone="amber">Amendment divergence</Badge>
                      )}
                    </div>
                    <p className="muted attention-reason">{item.reason}</p>
                    {(activePhaseId || activeTaskId || item.stageCounts.total > 0) && (
                      <p className="attention-meta">
                        {activePhaseId && <Chip mono>Phase: {activePhaseId}</Chip>}
                        {activeTaskId && <Chip mono>Task: {activeTaskId}</Chip>}
                        {item.stageCounts.total > 0 && (
                          <span className="muted mono">
                            {item.stageCounts.accepted}/{item.stageCounts.total} accepted
                            {item.stageCounts.blocked > 0 ? ` · ${item.stageCounts.blocked} blocked` : ''}
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                  <button type="button" onClick={() => openAttentionEntry(entry)}>
                    Open <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {rollup.recentOutcomes.length > 0 && (
          <div className="attention-outcomes-column">
            <h3 className="attention-subhead">
              <CheckCircle2 size={14} aria-hidden="true" /> Recent outcomes
            </h3>
            <ul className="bounded-list outcomes-list">
              {rollup.recentOutcomes.map(entry => (
                <li
                  className="outcome-row"
                  key={`${entry.workspaceId}:${entry.outcome.family}:${entry.outcome.id}:${entry.outcome.recordedAt ?? ''}`}
                >
                  <div className="outcome-main">
                    <div className="outcome-head">
                      <Chip>{entry.workspaceSlug}</Chip>
                      {entry.outcome.verdictOrStatus && (
                        <Badge tone={statusTone(entry.outcome.verdictOrStatus)} dot>
                          {entry.outcome.verdictOrStatus}
                        </Badge>
                      )}
                      <strong>{entry.outcome.title}</strong>
                    </div>
                    <p className="muted outcome-meta">
                      <span className="mono">{entry.outcome.family}</span>
                      {entry.outcome.taskId ? ` · ${entry.outcome.taskId}` : ''}
                      {entry.outcome.recordedAt ? ` · ${shortDate(entry.outcome.recordedAt)}` : ''}
                    </p>
                  </div>
                  <button type="button" onClick={() => openOutcomeEntry(entry)}>
                    Open <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </HudPanel>
  );
}

function DashboardActivity({
  workspaces,
  endDay,
  navigate,
}: {
  workspaces: Workspace[];
  endDay: string;
  navigate: (p: Partial<Selection>) => void;
}) {
  const [selectedAnchor, setSelectedAnchor] = useState<string | null>(null);
  const anchorDate = selectedAnchor ?? endDay;
  const openScheduleItem = (item: ScheduleItem) =>
    navigate({
      ...initialSelection,
      ...clearExploration,
      view: 'workspace',
      workspaceId: item.workspaceId,
      operation: 'specifications',
      ...(item.family === 'task-plan'
        ? {artifactPath: item.path, artifactFamily: item.family}
        : {specificationId: item.id, specificationPath: item.path, specificationFamily: item.family}),
      breadcrumbs: [item.path],
    });
  return (
    <>
      <ActivityPanel workspaces={workspaces} endDay={endDay} onSelectDate={date => setSelectedAnchor(date)} />
      <SchedulePanel
        workspaces={workspaces}
        endDay={endDay}
        anchorDate={anchorDate}
        onAnchorChange={next => setSelectedAnchor(next === endDay ? null : next)}
        onOpenItem={openScheduleItem}
      />
    </>
  );
}

export default function Dashboard({
  snapshot,
  navigate,
  onRead,
}: {
  snapshot: Snapshot;
  navigate: (p: Partial<Selection>) => void;
  onRead: (target: ViewerTarget) => void;
}) {
  const endDay = localDay(snapshot.capturedAt);
  return (
    <div className="dashboard">
      <div className="page-heading dash-heading">
        <h1>Dashboard</h1>
        <p>
          Captured{' '}
          <time className="mono" dateTime={snapshot.capturedAt}>
            {formatTimestamp(snapshot.capturedAt)}
          </time>
        </p>
      </div>
      <KpiStrip snapshot={snapshot} />
      <DashboardAttentionStrip workspaces={snapshot.workspaces} navigate={navigate} />
      <WorkspaceFleet
        workspaces={snapshot.workspaces}
        endDay={endDay}
        onOpen={id => navigate({...initialSelection, view: 'workspace', workspaceId: id})}
      />
      <DashboardActivity workspaces={snapshot.workspaces} endDay={endDay} navigate={navigate} />
      <InvocationPanel inv={snapshot.invocations} capturedAt={snapshot.capturedAt} />
      <div className="dash-pair">
        <RulePanel
          rules={snapshot.rules}
          workspaces={snapshot.workspaces}
          incomplete={ruleIndexIncomplete(snapshot)}
          onRead={onRead}
        />
        <DefectPanel defects={snapshot.defects} incomplete={defectIndexIncomplete(snapshot)} />
      </div>
      <details className="disclosure">
        <summary>
          Supported contracts and observation diagnostics
          {snapshot.diagnostics.length > 0 && <span className="warning"> · {snapshot.diagnostics.length} diagnostics</span>}
        </summary>
        <div className="disclosure-body">
          <p>
            Catalog: <span className="mono">{snapshot.contracts.catalog}</span>
          </p>
          <p>Ordinary specification-v1; outline-v1 and outline-v2. Missing or unsupported inputs remain unavailable.</p>
          {snapshot.contracts.families.length > 0 && (
            <ul className="contract-families" aria-label="Workspace-anchored families">
              {snapshot.contracts.families.map(f => (
                <li key={f.family}>
                  <Chip>{f.family}</Chip>
                  <span className="mono">{f.schema}</span>
                </li>
              ))}
            </ul>
          )}
          {keyed(snapshot.diagnostics, d => d.code + '\u0000' + d.message).map(({key, item: d}) => (
            <p className="warning" key={key}>
              <strong className="mono">{d.code}</strong>: {d.message}
            </p>
          ))}
        </div>
      </details>
    </div>
  );
}
