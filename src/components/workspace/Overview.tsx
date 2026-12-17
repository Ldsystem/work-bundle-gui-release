import {useRepositoryRead, type RepositorySummaryPage} from '../repository/RepositoryController.tsx';
import {RepositoryInventoryMetric} from '../repository/RepositoryInventoryMetric.tsx';
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  Server,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  SpecLifecycleSummary,
  Workspace,
  WorkspaceAttentionItem,
  WorkspaceRecentOutcome,
} from '../../../shared/contracts.ts';
import {countBy, remoteMarkerSummary, repositoryState, ruleDistribution, skillDistribution} from '../../dashboard.ts';
import {orchestrationRoots} from '../../orchestration-roots.ts';
import {clearExploration, type Selection} from '../../state.ts';
import {formatCount, shortDate} from '../dashboard/display.ts';
import {SpecLifecycleBanner} from '../SpecLifecycleBanner.tsx';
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

function RepositoriesBody({
  workspace: w,
  navigate,
  scopedPresentation = false,
  onRequireFullSignIn,
  summaries,
}: {
  workspace: Workspace;
  navigate: (p: Partial<Selection>) => void;
  scopedPresentation?: boolean;
  onRequireFullSignIn?: () => void;
  summaries?: {value: RepositorySummaryPage | null; busy: boolean};
}) {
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
            const summaryEntry = summaries?.value?.items.find(v => v.repositoryId === r.id);
            const remoteExecution = r.remoteExecution ?? summaryEntry?.remoteExecution;
            const remoteSummary = remoteExecution ? remoteMarkerSummary(remoteExecution) : null;
            return (
              <li className="repo-row" key={r.id}>
                <div className="repo-id">
                  <button
                    className="catalog-title repo-open"
                    title={scopedPresentation ? 'Sign in for Full Console to browse repositories' : undefined}
                    data-requires-full-auth={scopedPresentation ? 'true' : undefined}
                    onClick={() =>
                      scopedPresentation
                        ? onRequireFullSignIn?.()
                        : navigate({operation: 'repository', repositoryId: r.id, itemKey: '', commit: '', path: ''})
                    }
                  >
                    <Clip text={r.id} focusable={false} />
                    <ChevronRight size={14} aria-hidden="true" />
                    <span className="sr-only">
                      {scopedPresentation ? ' · sign in for Full Console to browse repository' : ' · open branches and worktrees'}
                    </span>
                  </button>
                  <CopyButton value={r.id} label="Copy repository ID" />
                  <Badge tone={repositoryTone[state]} dot>
                    <span className="sr-only">{state === 'unavailable' ? 'Repository: ' : 'Working tree: '}</span>
                    {repositoryLabel[state]}
                  </Badge>
                  {remoteSummary && (
                    <Badge tone={remoteExecution!.mode === 'required' ? 'amber' : 'cyan'}>
                      <Server size={11} aria-hidden="true" />
                      {remoteSummary.modeLabel}
                    </Badge>
                  )}
                </div>
                {remoteSummary && (
                  <div className="remote-badge-row" aria-label="Declared remote environments">
                    {remoteSummary.environments.map(env => (
                      <Chip key={env.name} mono>
                        {env.name} · {env.osFamily}
                        {env.arch ? '/' + env.arch : ''}
                        {env.isDefault ? ' · default' : ''}
                      </Chip>
                    ))}
                  </div>
                )}
                {scopedPresentation ? (
                  <p className="muted repo-scoped-note">Repository details require Full Console sign-in.</p>
                ) : !r.available ? (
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
                {!scopedPresentation && (
                  <RepositoryInventoryMetric
                    counts={summaryEntry?.counts}
                    loading={summaries?.busy ?? false}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="panel-foot spec-state-foot">
        <button
          type="button"
          data-requires-full-auth={scopedPresentation ? 'true' : undefined}
          title={scopedPresentation ? 'Sign in for Full Console to inspect remote execution' : undefined}
          onClick={() =>
            scopedPresentation
              ? onRequireFullSignIn?.()
              : navigate({...clearExploration, operation: 'remote'})
          }
        >
          <Server size={14} aria-hidden="true" /> Remote execution &amp; resources <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
    </HudPanel>
  );
}

function FullRepositories({
  workspace: w,
  navigate,
  refresh,
}: {
  workspace: Workspace;
  navigate: (p: Partial<Selection>) => void;
  refresh: string;
}) {
  const summaries = useRepositoryRead<RepositorySummaryPage>({workspaceId: w.id, operation: 'summary'}, refresh, 'items');
  return <RepositoriesBody workspace={w} navigate={navigate} summaries={summaries} />;
}

function Repositories({
  workspace: w,
  navigate,
  refresh,
  scopedPresentation = false,
  onRequireFullSignIn,
}: {
  workspace: Workspace;
  navigate: (p: Partial<Selection>) => void;
  refresh: string;
  scopedPresentation?: boolean;
  onRequireFullSignIn?: () => void;
}) {
  if (scopedPresentation) {
    return (
      <RepositoriesBody
        workspace={w}
        navigate={navigate}
        scopedPresentation
        onRequireFullSignIn={onRequireFullSignIn}
      />
    );
  }
  return <FullRepositories workspace={w} navigate={navigate} refresh={refresh} />;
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
  const lifecycles = (w.specLifecycles ?? []).filter(item => item.stage !== 'archived' && item.specStatus !== 'superseded');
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

export function Overview({
  workspace: w,
  navigate,
  refresh = '',
  scopedPresentation = false,
  onRequireFullSignIn,
}: {
  workspace: Workspace;
  navigate: (p: Partial<Selection>) => void;
  refresh?: string;
  scopedPresentation?: boolean;
  onRequireFullSignIn?: () => void;
}) {
  const roots = w.specificationCounts === null || w.projection === 'summary' || w.projection === 'registry' ? null : orchestrationRoots(w);
  const rules = ruleDistribution(w.rules);
  const rulesMatch = w.counts.rules !== null && w.counts.rules === rules.total && rules.total > 0;
  const skills = w.skills ? skillDistribution(w.skills.skills) : null;
  const skillsMatch = w.counts.skills !== null && skills !== null && w.counts.skills === skills.total && skills.total > 0;
  const skillModeLabel =
    w.skills?.mode === 'connected' && w.skills.activeHarness ? `Connected: ${w.skills.activeHarness}` : 'All canonical registries';
  const skillsDetail = !w.skills
    ? undefined
    : !w.skills.available && w.skills.skills.length === 0
      ? 'Skills unavailable'
      : skillsMatch
        ? `${w.skills.mode === 'connected' && w.skills.activeHarness ? `${skillModeLabel} · ` : ''}${w.skills.summary.byScope.global} global · ${w.skills.summary.byScope.workspace} workspace`
        : skillModeLabel;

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
          detail={
            rulesMatch
              ? `${rules.enforcement.mandatory} mandatory · ${rules.enforcement.advisory} advisory · ${rules.enforcement.other} other${rules.enforcement.legacy ? ` · ${rules.enforcement.legacy} legacy` : ''}`
              : undefined
          }
          visual={
            rulesMatch && (
              <StackedBar
                thin
                label="Rule enforcement"
                segments={[
                  {key: 'mandatory', label: 'Mandatory', value: rules.enforcement.mandatory, tone: 'green'},
                  {key: 'advisory', label: 'Advisory', value: rules.enforcement.advisory, tone: 'cyan'},
                  {key: 'other', label: 'Other or undeclared', value: rules.enforcement.other, tone: 'muted'},
                ]}
              />
            )
          }
        />
        <KpiTile
          label="Visible skills"
          icon={Sparkles}
          tone="cyan"
          value={formatCount(w.counts.skills)}
          detail={skillsDetail}
          visual={
            skillsMatch &&
            w.skills && (
              <StackedBar
                thin
                label="Skills by scope"
                segments={[
                  {key: 'global', label: 'Global', value: w.skills.summary.byScope.global, tone: 'cyan'},
                  {key: 'workspace', label: 'Workspace', value: w.skills.summary.byScope.workspace, tone: 'blue'},
                ]}
              />
            )
          }
        />
      </dl>

      <ActiveSpecLifecycles workspace={w} navigate={navigate} />

      <div className="overview-grid">
        <Repositories
          workspace={w}
          navigate={navigate}
          refresh={refresh}
          scopedPresentation={scopedPresentation}
          onRequireFullSignIn={onRequireFullSignIn}
        />
        <OrchestrationState roots={roots} onExplore={() => navigate({operation: 'specifications'})} />
      </div>
      <WorkspaceMetadata workspace={w} />
      <Diagnostics workspace={w} />
    </div>
  );
}
