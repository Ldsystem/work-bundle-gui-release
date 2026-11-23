import {AlertTriangle, ArrowUpRight, ShieldAlert} from 'lucide-react';
import type {
  SpecLifecycleSummary,
  Workspace,
  WorkspaceAttentionItem,
  WorkspaceRecentOutcome,
} from '../../shared/contracts.ts';
import {clearExploration, initialSelection, type Selection} from '../state.ts';
import {lifecycleStageLabel, lifecycleStageTone} from './SpecLifecycleBanner.tsx';
import {Badge, Chip} from './viz/Badge.tsx';
import {HudPanel} from './viz/HudPanel.tsx';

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

/** O(summary) aggregation across already-loaded workspace summaries (zero extra reads). */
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

function openAttentionEntry(entry: DashboardAttentionEntry, navigate: (p: Partial<Selection>) => void): void {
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
}

/** Scope-aware right-sidebar panel listing in-flight and needs-attention activities. */
export function InFlightSidebarPanel({
  scope,
  workspaces,
  workspace,
  navigate,
}: {
  scope: 'dashboard' | 'workspace';
  workspaces: readonly Workspace[];
  workspace?: Workspace;
  navigate: (p: Partial<Selection>) => void;
}) {
  const scopedWorkspaces = scope === 'workspace' ? (workspace && workspace.available ? [workspace] : []) : workspaces;
  const scopeLabel = scope === 'workspace' ? (workspace?.slug ?? 'Workspace') : 'All workspaces';
  const rollup = aggregateDashboardAttention(scopedWorkspaces);

  const hasAnything =
    rollup.entries.length > 0 ||
    rollup.inFlightCount > 0 ||
    rollup.blockedTasks > 0 ||
    rollup.reviewingCount > 0 ||
    rollup.blockingOpenQuestions > 0 ||
    rollup.amendmentDivergenceCount > 0;

  if (!hasAnything) return null;

  const hasSummaryBadges =
    rollup.inFlightCount > 0 ||
    rollup.blockedTasks > 0 ||
    rollup.reviewingCount > 0 ||
    rollup.blockingOpenQuestions > 0 ||
    rollup.amendmentDivergenceCount > 0;

  return (
    <HudPanel
      id="sidebar-in-flight"
      title="In-flight activities"
      icon={AlertTriangle}
      className="sidebar-attention-panel"
      aside={
        <span className="sidebar-scope-chip">
          <Chip>{scopeLabel}</Chip>
        </span>
      }
    >
      {hasSummaryBadges && (
        <div className="sidebar-attention-summary">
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
            <Badge tone="amber">{rollup.amendmentDivergenceCount} amendment divergence</Badge>
          )}
        </div>
      )}

      {rollup.entries.length > 0 ? (
        <ul className="bounded-list sidebar-attention-list" aria-label="In-flight and attention items">
          {rollup.entries.map(entry => {
            const {item, lifecycle} = entry;
            const activePhaseId = lifecycle?.activePhaseId ?? null;
            const activeTaskId = item.activeTaskId ?? lifecycle?.activeTaskId ?? null;
            const hasFlags = item.blockingOpenQuestions > 0 || lifecycle?.amendmentDivergence === true;
            return (
              <li className="sidebar-attention-item" key={`${entry.workspaceId}:${item.family}:${item.path}`}>
                <div className="sidebar-attention-top">
                  <Badge tone={lifecycleStageTone(item.stage)} dot>
                    {lifecycleStageLabel(item.stage)}
                  </Badge>
                  {scope === 'dashboard' ? <Chip>{entry.workspaceSlug}</Chip> : <Chip mono>{item.id}</Chip>}
                  <button
                    type="button"
                    className="sidebar-attention-open"
                    onClick={() => openAttentionEntry(entry, navigate)}
                  >
                    Open <ArrowUpRight size={12} aria-hidden="true" />
                  </button>
                </div>
                <strong className="sidebar-attention-title">{item.title}</strong>
                {hasFlags && (
                  <div className="sidebar-attention-flags">
                    {item.blockingOpenQuestions > 0 && (
                      <Badge tone="red">{item.blockingOpenQuestions} blocking Q</Badge>
                    )}
                    {lifecycle?.amendmentDivergence === true && <Badge tone="amber">Amendment divergence</Badge>}
                  </div>
                )}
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
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="empty sidebar-attention-empty">No individual items flagged.</p>
      )}
    </HudPanel>
  );
}
