import {useRepositoryRead, type RepositorySummaryPage} from '../repository/RepositoryController.tsx';
import {RepositoryInventoryMetric} from '../repository/RepositoryInventoryMetric.tsx';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  KeyRound,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  SpecLifecycleSummary,
  Workspace,
  WorkspaceAttentionItem,
  WorkspaceRecentOutcome,
} from '../../../shared/contracts.ts';
import {countBy, repositoryState, ruleDistribution} from '../../dashboard.ts';
import {orchestrationRoots} from '../../orchestration-roots.ts';
import {clearExploration, type Selection} from '../../state.ts';
import {formatCount, shortDate, statusTone} from '../dashboard/display.ts';
import {SpecLifecycleBanner, lifecycleStageLabel, lifecycleStageTone} from '../SpecLifecycleBanner.tsx';
import {Badge, Chip} from '../viz/Badge.tsx';
import {Copyable, CopyButton} from '../viz/Copy.tsx';
import {Clip} from '../viz/Clip.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {KpiTile} from '../viz/KpiTile.tsx';
import {Ring} from '../viz/Ring.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {Diagnostics} from './Diagnostics.tsx';
import {WorkspaceMetadata} from './WorkspaceMetadata.tsx';
import {RepositoryHealth, repositoryLabel, repositoryTone} from './repository.tsx';

/** Build a navigation patch targeting an overview specification lifecycle entry, preferring exact recordKey. */
export function overviewLifecycleJump(
  workspaceId: string,
  summary: SpecLifecycleSummary,
  target: 'spec' | 'plan' | 'task' = 'spec',
  taskId?: string,
): Partial<Selection> {
  if (target === 'task' && summary.activeTaskRecordKey && (!taskId || taskId === summary.activeTaskId)) {
    return {
      ...clearExploration,
      view: 'workspace',
      workspaceId,
      operation: 'specifications',
      recordKey: summary.activeTaskRecordKey,
    };
  }
  if (target === 'plan' && summary.planRecordKey) {
    return {
      ...clearExploration,
      view: 'workspace',
      workspaceId,
      operation: 'specifications',
      recordKey: summary.planRecordKey,
    };
  }
  if (target === 'spec' && summary.specificationRecordKey) {
    return {
      ...clearExploration,
      view: 'workspace',
      workspaceId,
      operation: 'specifications',
      recordKey: summary.specificationRecordKey,
    };
  }
  return {
    ...clearExploration,
    view: 'workspace',
    workspaceId,
    operation: 'specifications',
    specificationId: summary.specificationId,
    specificationPath: summary.specificationPath,
    specificationFamily: summary.family,
    ...(target === 'plan' && summary.planPath ? {planPath: summary.planPath} : {}),
    ...(target === 'task' && (taskId || summary.activeTaskId)
      ? {
          taskId: taskId ?? summary.activeTaskId ?? '',
          ...(summary.activeTaskPath ? {taskPath: summary.activeTaskPath} : {}),
          ...(summary.planPath ? {planPath: summary.planPath} : {}),
        }
      : {}),
    breadcrumbs: [summary.specificationPath],
  };
}

/** Build a navigation patch for a WorkspaceAttentionItem using recordKey when available. */
export function overviewAttentionJump(workspaceId: string, item: WorkspaceAttentionItem): Partial<Selection> {
  if (item.activeTaskRecordKey) {
    return {
      ...clearExploration,
      view: 'workspace',
      workspaceId,
      operation: 'specifications',
      recordKey: item.activeTaskRecordKey,
    };
  }
  if (item.recordKey) {
    return {
      ...clearExploration,
      view: 'workspace',
      workspaceId,
      operation: 'specifications',
      recordKey: item.recordKey,
    };
  }
  return {
    ...clearExploration,
    view: 'workspace',
    workspaceId,
    operation: 'specifications',
    ...(item.family === 'task-plan'
      ? {artifactPath: item.path, artifactFamily: item.family}
      : {specificationId: item.id, specificationPath: item.path, specificationFamily: item.family}),
    ...(item.activeTaskId ? {taskId: item.activeTaskId} : {}),
    breadcrumbs: [item.path],
  };
}

/** Build a navigation patch for a WorkspaceRecentOutcome using recordKey when available. */
export function overviewOutcomeJump(workspaceId: string, outcome: WorkspaceRecentOutcome): Partial<Selection> {
  if (outcome.recordKey) {
    return {
      ...clearExploration,
      view: 'workspace',
      workspaceId,
      operation: 'specifications',
      recordKey: outcome.recordKey,
    };
  }
  return {
    ...clearExploration,
    view: 'workspace',
    workspaceId,
    operation: 'specifications',
    ...(outcome.path ? {artifactPath: outcome.path, artifactFamily: outcome.family, breadcrumbs: [outcome.path]} : {}),
  };
}

function Repositories({
  workspace: w,
  navigate,
  refresh,
}: {
  workspace: Workspace;
  navigate: (p: Partial<Selection>) => void;
  refresh: string;
}) {
  const summaries = useRepositoryRead<RepositorySummaryPage>({workspaceId: w.id, operation: 'summary'}, refresh, 'items');
  return (
    <HudPanel
      id="repositories"
      title="Source repositories"
      icon={GitBranch}
      className="repo-panel"
      aside={<RepositoryHealth repositories={w.repositories} />}
    >
      {!w.repositories.length ? (
        <p className="empty">No source members are declared.</p>
      ) : (
        <ul className="bounded-list repo-list">
          {w.repositories.map(r => {
            const state = repositoryState(r);
            const commit = r.latestCommit;
            return (
              <li className="repo-row" key={r.id}>
                <div className="repo-id">
                  <button
                    className="catalog-title repo-open"
                    onClick={() => navigate({operation: 'repository', repositoryId: r.id, itemKey: '', commit: '', path: ''})}
                  >
                    <Clip text={r.id} focusable={false} />
                    <ChevronRight size={14} aria-hidden="true" />
                    <span className="sr-only"> · open branches and worktrees</span>
                  </button>
                  <CopyButton value={r.id} label="Copy repository ID" />
                  <Badge tone={repositoryTone[state]} dot>
                    <span className="sr-only">{state === 'unavailable' ? 'Repository: ' : 'Working tree: '}</span>
                    {repositoryLabel[state]}
                  </Badge>
                </div>
                {!r.available ? (
                  <p className="warning repo-reason">{r.reason ?? 'Reason unavailable'}</p>
                ) : (
                  <>
                    <dl className="repo-facts">
                      <div>
                        <dt>Branch</dt>
                        <dd>{r.branch ? <Copyable value={r.branch} className="mono" /> : <span className="muted">Unavailable</span>}</dd>
                      </div>
                      <div>
                        <dt>HEAD</dt>
                        <dd>{r.head ? <Copyable value={r.head} className="mono" /> : <span className="muted">Unavailable</span>}</dd>
                      </div>
                    </dl>
                    <p className="repo-commit">
                      <GitCommitHorizontal size={14} aria-hidden="true" />
                      <span className="sr-only">Latest commit: </span>
                      {commit ? (
                        <>
                          <Clip text={`${commit.subject} · ${commit.repositoryId}`} />
                          <time className="mono" dateTime={commit.date}>
                            {shortDate(commit.date)}
                          </time>
                        </>
                      ) : (
                        <span className="muted">Unavailable</span>
                      )}
                    </p>
                  </>
                )}
                <RepositoryInventoryMetric
                  counts={summaries.value?.items.find(v => v.repositoryId === r.id)?.counts}
                  loading={summaries.busy}
                />
              </li>
            );
          })}
        </ul>
      )}
    </HudPanel>
  );
}

function OrchestrationState({
  roots,
  onExplore,
}: {
  roots: ReturnType<typeof orchestrationRoots> | null;
  onExplore: () => void;
}) {
  const active = roots?.filter(a => a.lifecycle === 'active').length ?? 0;
  return (
    <HudPanel id="specification-state" title="Specifications and plans" icon={FileText} className="spec-state-panel">
      <div className="spec-state">
        {roots ? (
          <>
            <div className="spec-state-ring">
              <Ring
                size={88}
                value={active}
                total={roots.length}
                tone="cyan"
                label={`${active} of ${roots.length} specifications and plans in the active folder`}
              />
              <span>
                <b className="mono">{formatCount(active)}</b>
                <small>of {formatCount(roots.length)} in the active folder</small>
              </span>
            </div>
            <StackedBar
              legend
              label="Specifications and plans by lifecycle location"
              segments={countBy(roots, a => a.lifecycle).map(l => ({
                key: l.value!,
                label: l.value + ' folder',
                value: l.count,
                tone:
                  l.value === 'active'
                    ? 'cyan'
                    : l.value === 'archived'
                      ? 'blue'
                      : l.value === 'superseded'
                        ? 'purple'
                        : 'muted',
              }))}
            />
          </>
        ) : (
          <div className="panel-state">
            <Badge tone="red" dot>
              Unavailable
            </Badge>
            <p>Specification and plan folder counts are unavailable.</p>
          </div>
        )}
      </div>
      <div className="panel-foot spec-state-foot">
        <button onClick={onExplore}>
          Explore specifications and plans <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
    </HudPanel>
  );
}

function ActiveSpecLifecycles({
  workspace: w,
  navigate,
}: {
  workspace: Workspace;
  navigate: (p: Partial<Selection>) => void;
}) {
  const lifecycles = (w.specLifecycles ?? []).filter(item => item.stage !== 'archived');
  if (!lifecycles.length) return null;
  return (
    <HudPanel
      id="overview-active-lifecycles"
      title="Active specifications & plans"
      icon={Activity}
      className="overview-lifecycles-panel"
      aside={<Badge tone="cyan">{lifecycles.length} active</Badge>}
    >
      <div className="overview-lifecycles">
        {lifecycles.slice(0, 6).map(summary => (
          <div className="overview-lifecycle-card" key={summary.specificationPath || summary.specificationId}>
            <div className="overview-lifecycle-head">
              <button
                type="button"
                className="back-link overview-lifecycle-open"
                onClick={() => navigate(overviewLifecycleJump(w.id, summary, 'spec'))}
              >
                <strong>{summary.title}</strong>
                <ArrowUpRight size={14} aria-hidden="true" />
              </button>
              <Chip mono>{summary.specificationId}</Chip>
            </div>
            <SpecLifecycleBanner
              summary={summary}
              compact
              onOpenPlan={s => navigate(overviewLifecycleJump(w.id, s, 'plan'))}
              onOpenTask={(taskId, s) => navigate(overviewLifecycleJump(w.id, s, 'task', taskId))}
            />
          </div>
        ))}
      </div>
    </HudPanel>
  );
}

function AttentionAndOutcomes({
  workspace: w,
  navigate,
}: {
  workspace: Workspace;
  navigate: (p: Partial<Selection>) => void;
}) {
  const attention = w.attention;
  if (!attention) return null;
  const hasAttention =
    attention.items.length > 0 ||
    attention.inFlightCount > 0 ||
    attention.blockedCount > 0 ||
    attention.blockingOpenQuestions > 0;
  const hasOutcomes = attention.recentOutcomes.length > 0;
  if (!hasAttention && !hasOutcomes) return null;

  return (
    <div className="overview-attention-grid">
      {hasAttention && (
        <HudPanel
          id="overview-attention"
          title="In-Flight & Needs Attention"
          icon={AlertTriangle}
          aside={
            <div className="attention-aside-badges">
              {attention.inFlightCount > 0 && <Badge tone="cyan">{attention.inFlightCount} in flight</Badge>}
              {attention.blockedCount > 0 && <Badge tone="red">{attention.blockedCount} blocked</Badge>}
              {attention.reviewingCount > 0 && <Badge tone="amber">{attention.reviewingCount} reviewing</Badge>}
              {attention.blockingOpenQuestions > 0 && (
                <Badge tone="red">
                  <ShieldAlert size={11} aria-hidden="true" /> {attention.blockingOpenQuestions} blocking Q
                </Badge>
              )}
            </div>
          }
        >
          {attention.items.length > 0 ? (
            <ul className="bounded-list attention-list">
              {attention.items.map(item => (
                <li className="attention-item" key={`${item.family}:${item.path}`}>
                  <div className="attention-item-main">
                    <div className="attention-item-head">
                      <Badge tone={lifecycleStageTone(item.stage)} dot>
                        {lifecycleStageLabel(item.stage)}
                      </Badge>
                      <strong>{item.title}</strong>
                      <Chip mono>{item.id}</Chip>
                      {item.blockingOpenQuestions > 0 && (
                        <Badge tone="red">{item.blockingOpenQuestions} blocking Q</Badge>
                      )}
                    </div>
                    <p className="muted attention-reason">{item.reason}</p>
                    {(item.activeTaskId || item.stageCounts.total > 0) && (
                      <p className="attention-meta">
                        {item.activeTaskId && <Chip mono>Task: {item.activeTaskId}</Chip>}
                        {item.stageCounts.total > 0 && (
                          <span className="muted mono">
                            {item.stageCounts.accepted}/{item.stageCounts.total} accepted
                            {item.stageCounts.blocked > 0 ? ` · ${item.stageCounts.blocked} blocked` : ''}
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                  <button type="button" onClick={() => navigate(overviewAttentionJump(w.id, item))}>
                    Open <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">No individual items flagged.</p>
          )}
        </HudPanel>
      )}

      {hasOutcomes && (
        <HudPanel
          id="overview-outcomes"
          title="Recent Outcomes"
          icon={CheckCircle2}
          aside={<Badge tone="green">{attention.recentOutcomes.length}</Badge>}
        >
          <ul className="bounded-list outcomes-list">
            {attention.recentOutcomes.map(outcome => (
              <li className="outcome-row" key={`${outcome.family}:${outcome.id}:${outcome.recordedAt ?? ''}`}>
                <div className="outcome-main">
                  <div className="outcome-head">
                    <Chip mono>{outcome.family}</Chip>
                    {outcome.verdictOrStatus && (
                      <Badge tone={statusTone(outcome.verdictOrStatus)} dot>
                        {outcome.verdictOrStatus}
                      </Badge>
                    )}
                    <strong>{outcome.title}</strong>
                  </div>
                  <p className="muted outcome-meta">
                    {outcome.taskId && <span className="mono">{outcome.taskId} · </span>}
                    {outcome.recordedAt ? shortDate(outcome.recordedAt) : 'Timestamp unavailable'}
                  </p>
                </div>
                {(outcome.recordKey || outcome.path) && (
                  <button type="button" onClick={() => navigate(overviewOutcomeJump(w.id, outcome))}>
                    Inspect <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </HudPanel>
      )}
    </div>
  );
}

export function Overview({
  workspace: w,
  navigate,
  refresh = '',
}: {
  workspace: Workspace;
  navigate: (p: Partial<Selection>) => void;
  refresh?: string;
}) {
  const roots = w.specificationCounts === null || w.projection === 'summary' || w.projection === 'registry' ? null : orchestrationRoots(w);
  const rules = ruleDistribution(w.rules);
  const rulesMatch = w.counts.rules !== null && w.counts.rules === rules.total && rules.total > 0;
  const credentials =
    w.credentials.state === 'unavailable'
      ? 'Index unavailable'
      : w.credentials.generatedAt
        ? 'Generated ' + shortDate(w.credentials.generatedAt)
        : 'Generation time unavailable';

  return (
    <div className="workspace-view">
      <div className="page-heading view-heading">
        <h1>{w.slug}</h1>
        <p className="mono">
          <Copyable value={w.id} />
        </p>
      </div>
      <dl className="kpi-strip kpi-4" aria-label="Workspace summary">
        <KpiTile
          label="Specifications and plans"
          icon={FileText}
          tone="blue"
          value={formatCount(roots?.length ?? null)}
          detail={roots ? `${formatCount(roots.filter(a => a.lifecycle === 'active').length)} in the active folder` : 'Folder counts unavailable'}
        />
        <KpiTile label="Curated notes" icon={BookOpen} tone="purple" value={formatCount(w.counts.notes)} />
        <KpiTile
          label="Visible rules"
          icon={ShieldCheck}
          tone="green"
          value={formatCount(w.counts.rules)}
          detail={rulesMatch ? `${rules.enforcement.must} must · ${rules.enforcement.should} should · ${rules.enforcement.other} other` : undefined}
          visual={
            rulesMatch && (
              <StackedBar
                thin
                label="Rule enforcement"
                segments={[
                  {key: 'must', label: 'Must', value: rules.enforcement.must, tone: 'green'},
                  {key: 'should', label: 'Should', value: rules.enforcement.should, tone: 'cyan'},
                  {key: 'other', label: 'Other or undeclared', value: rules.enforcement.other, tone: 'muted'},
                ]}
              />
            )
          }
        />
        <KpiTile label="Credential index entries" icon={KeyRound} tone="amber" value={formatCount(w.counts.credentials)} detail={credentials} />
      </dl>

      <ActiveSpecLifecycles workspace={w} navigate={navigate} />
      <AttentionAndOutcomes workspace={w} navigate={navigate} />

      <div className="overview-grid">
        <Repositories workspace={w} navigate={navigate} refresh={refresh} />
        <OrchestrationState roots={roots} onExplore={() => navigate({operation: 'specifications'})} />
      </div>
      <WorkspaceMetadata workspace={w} />
      <Diagnostics workspace={w} />
    </div>
  );
}
