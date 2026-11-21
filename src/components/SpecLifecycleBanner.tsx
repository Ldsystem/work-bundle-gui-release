import {AlertTriangle, ArrowUpRight, CheckCircle2, Code2, GitBranch, Layers, ShieldAlert} from 'lucide-react';
import type {LifecycleStage, SpecLifecycleSummary, StageCounts, TaskExecutionBinding} from '../../shared/contracts.ts';
import {formatTimestamp} from '../format.ts';
import {Badge, Chip, type Tone} from './viz/Badge.tsx';
import {StackedBar, type Segment} from './viz/StackedBar.tsx';

export const LIFECYCLE_STAGES = [
  'drafting',
  'settled',
  'executing',
  'reviewing',
  'accepted',
  'blocked',
  'archived',
] as const satisfies readonly LifecycleStage[];

export const LIFECYCLE_PROGRESSION = [
  'drafting',
  'settled',
  'executing',
  'reviewing',
  'accepted',
] as const;

export type ProgressionStage = (typeof LIFECYCLE_PROGRESSION)[number];
export type LifecycleStepState = 'done' | 'current' | 'upcoming' | 'blocked';

export interface LifecycleStageMeta {
  label: string;
  tone: Tone;
  pulse?: boolean;
}

export const LIFECYCLE_STAGE_META: Record<LifecycleStage, LifecycleStageMeta> = {
  drafting: {label: 'Drafting', tone: 'blue'},
  settled: {label: 'Settled', tone: 'cyan'},
  executing: {label: 'Executing', tone: 'cyan', pulse: true},
  reviewing: {label: 'Reviewing', tone: 'amber', pulse: true},
  accepted: {label: 'Accepted', tone: 'green'},
  blocked: {label: 'Blocked', tone: 'red'},
  archived: {label: 'Archived', tone: 'purple'},
};

export interface LifecycleStepView {
  stage: ProgressionStage;
  label: string;
  state: LifecycleStepState;
}

export interface SpecLifecycleBannerProps {
  summary: SpecLifecycleSummary;
  onOpenPlan?: (summary: SpecLifecycleSummary) => void;
  onOpenTask?: (taskId: string, summary: SpecLifecycleSummary) => void;
  onToggleRaw?: () => void;
  rawActive?: boolean;
  compact?: boolean;
  className?: string;
}

export function lifecycleStageTone(stage: LifecycleStage): Tone {
  return LIFECYCLE_STAGE_META[stage]?.tone ?? 'muted';
}

export function lifecycleStageLabel(stage: LifecycleStage): string {
  return LIFECYCLE_STAGE_META[stage]?.label ?? stage;
}

/** Map a canonical LifecycleStage onto the 5-step progression rail without inventing unrecorded progress. */
export function resolveLifecycleSteps(summary: SpecLifecycleSummary): LifecycleStepView[] {
  const {stage, stageCounts, planId} = summary;
  const activeIndex = (() => {
    if (stage === 'archived') return LIFECYCLE_PROGRESSION.length;
    if (stage === 'blocked') {
      if (stageCounts.inProgress > 0 || stageCounts.blocked > 0 || stageCounts.completed > 0 || stageCounts.accepted > 0) {
        return LIFECYCLE_PROGRESSION.indexOf('executing');
      }
      return planId ? LIFECYCLE_PROGRESSION.indexOf('settled') : LIFECYCLE_PROGRESSION.indexOf('drafting');
    }
    return LIFECYCLE_PROGRESSION.indexOf(stage);
  })();

  return LIFECYCLE_PROGRESSION.map((step, index) => {
    let state: LifecycleStepState = 'upcoming';
    if (stage === 'archived') {
      state = 'done';
    } else if (stage === 'blocked' && index === activeIndex) {
      state = 'blocked';
    } else if (index < activeIndex) {
      state = 'done';
    } else if (index === activeIndex) {
      state = 'current';
    }
    return {
      stage: step,
      label: LIFECYCLE_STAGE_META[step].label,
      state,
    };
  });
}

/** Build ordered proportional segments for the compact task stage-counts bar. */
export function buildStageCountSegments(counts: StageCounts): Segment[] {
  return [
    {key: 'accepted', label: 'Accepted', value: counts.accepted, tone: 'green'},
    {key: 'completed', label: 'Completed', value: counts.completed, tone: 'blue'},
    {key: 'inProgress', label: 'In progress', value: counts.inProgress, tone: 'cyan'},
    {key: 'blocked', label: 'Blocked', value: counts.blocked, tone: 'red'},
    {key: 'planned', label: 'Planned', value: counts.planned, tone: 'muted'},
  ];
}

function summarizeBindings(bindings: readonly TaskExecutionBinding[], activeOwner: string | null): string | null {
  const active = bindings.filter(b => b.lifecycleStatus === 'active');
  if (!active.length && !activeOwner) return null;
  const repos = [...new Set(active.map(b => b.repositoryId).filter(Boolean))];
  const present = active.filter(b => b.checkoutPresence === 'present').length;
  const parts: string[] = [];
  if (activeOwner) parts.push(`Owner: ${activeOwner}`);
  if (active.length) parts.push(`${active.length} active binding${active.length === 1 ? '' : 's'}`);
  if (present > 0) parts.push(`${present} checkout${present === 1 ? '' : 's'} present`);
  if (repos.length) parts.push(repos.join(', '));
  return parts.join(' · ');
}

export function SpecLifecycleBanner({
  summary,
  onOpenPlan,
  onOpenTask,
  onToggleRaw,
  rawActive = false,
  compact = false,
  className = '',
}: SpecLifecycleBannerProps) {
  const meta = LIFECYCLE_STAGE_META[summary.stage];
  const steps = resolveLifecycleSteps(summary);
  const segments = buildStageCountSegments(summary.stageCounts);
  const bindingText = summarizeBindings(summary.bindings, summary.activeOwner);
  const primaryBlockedTaskId = summary.blockedTaskIds[0] ?? null;
  const primaryReviewTaskId = summary.reviewTaskIds[0] ?? null;
  const jumpTaskId = summary.activeTaskId ?? primaryBlockedTaskId ?? primaryReviewTaskId;
  const jumpTaskLabel = summary.activeTaskId
    ? 'Open active task'
    : primaryBlockedTaskId
      ? 'Open blocked task'
      : 'Open review task';

  const hasCounts = summary.stageCounts.total > 0;

  return (
    <section
      className={`spec-lifecycle-banner${compact ? ' is-compact' : ''}${className ? ' ' + className : ''}`}
      aria-label="Orchestration lifecycle status"
      data-lifecycle-stage={summary.stage}
    >
      <div className="lifecycle-banner-top">
        <div className="lifecycle-banner-badges">
          <Badge tone={meta.tone} dot pulse={meta.pulse}>
            {meta.label}
          </Badge>
          {summary.specStatus && <Chip>{summary.specStatus}</Chip>}
          {summary.planId && <Chip mono>{summary.planId}</Chip>}
          {summary.blockingOpenQuestions > 0 && (
            <Badge tone="red" dot>
              <ShieldAlert size={12} aria-hidden="true" />
              {summary.blockingOpenQuestions} blocking open question
              {summary.blockingOpenQuestions === 1 ? '' : 's'}
            </Badge>
          )}
          {summary.amendmentDivergence === true && (
            <Badge tone="amber" dot>
              <AlertTriangle size={12} aria-hidden="true" />
              Amendment divergence
            </Badge>
          )}
          {summary.blockedTaskIds.length > 0 && (
            <Badge tone="red">
              {summary.blockedTaskIds.length} blocked task{summary.blockedTaskIds.length === 1 ? '' : 's'}
            </Badge>
          )}
          {summary.reviewTaskIds.length > 0 && (
            <Badge tone="amber">
              {summary.reviewTaskIds.length} awaiting review
            </Badge>
          )}
        </div>

        {(onOpenPlan || onOpenTask || onToggleRaw) && (
          <div className="lifecycle-banner-actions">
            {onOpenPlan && summary.planId && (
              <button type="button" onClick={() => onOpenPlan(summary)}>
                <Layers size={14} aria-hidden="true" />
                Open plan
                <ArrowUpRight size={13} aria-hidden="true" />
              </button>
            )}
            {onOpenTask && jumpTaskId && (
              <button type="button" onClick={() => onOpenTask(jumpTaskId, summary)}>
                {jumpTaskLabel}
                <ArrowUpRight size={13} aria-hidden="true" />
              </button>
            )}
            {onToggleRaw && (
              <button
                type="button"
                aria-pressed={rawActive}
                onClick={onToggleRaw}
              >
                <Code2 size={14} aria-hidden="true" />
                {rawActive ? 'Structured view' : 'Raw YAML'}
              </button>
            )}
          </div>
        )}
      </div>

      <ol className="lifecycle-progression" aria-label="Lifecycle progression">
        {steps.map(step => (
          <li
            key={step.stage}
            className={`lifecycle-step is-${step.state}`}
            aria-current={step.state === 'current' || step.state === 'blocked' ? 'step' : undefined}
          >
            <span className="lifecycle-step-marker" aria-hidden="true">
              {step.state === 'done' ? <CheckCircle2 size={13} /> : <span className="lifecycle-step-dot" />}
            </span>
            <span>{step.label}</span>
          </li>
        ))}
        {summary.stage === 'archived' && (
          <li className="lifecycle-step is-current" aria-current="step">
            <span className="lifecycle-step-marker" aria-hidden="true">
              <CheckCircle2 size={13} />
            </span>
            <span>Archived</span>
          </li>
        )}
      </ol>

      <div className="lifecycle-banner-details">
        {(summary.activePhaseId || summary.activeTaskId) && (
          <div className="lifecycle-active-focus">
            {summary.activePhaseId && (
              <span className="lifecycle-focus-item">
                <span className="muted">Active phase</span>{' '}
                <strong>{summary.activePhaseTitle ?? summary.activePhaseId}</strong>
                {summary.activePhaseTitle && summary.activePhaseTitle !== summary.activePhaseId && (
                  <span className="mono muted"> ({summary.activePhaseId})</span>
                )}
              </span>
            )}
            {summary.activeTaskId && (
              <span className="lifecycle-focus-item">
                <span className="muted">Active task</span>{' '}
                {onOpenTask ? (
                  <button
                    type="button"
                    className="back-link"
                    onClick={() => onOpenTask(summary.activeTaskId!, summary)}
                  >
                    {summary.activeTaskTitle ?? summary.activeTaskId}
                  </button>
                ) : (
                  <strong>{summary.activeTaskTitle ?? summary.activeTaskId}</strong>
                )}
              </span>
            )}
          </div>
        )}

        {bindingText && (
          <div className="lifecycle-binding-summary">
            <GitBranch size={13} aria-hidden="true" />
            <span>{bindingText}</span>
          </div>
        )}

        {hasCounts && (
          <div className="lifecycle-stage-counts">
            <StackedBar
              thin
              label="Task progress"
              segments={segments}
              scale={summary.stageCounts.total}
            />
            <ul className="lifecycle-counts-list" aria-label="Task stage counts">
              <li><span className="muted">Total</span> <b className="mono">{summary.stageCounts.total}</b></li>
              <li><span className="muted">Planned</span> <b className="mono">{summary.stageCounts.planned}</b></li>
              <li><span className="muted">In progress</span> <b className="mono">{summary.stageCounts.inProgress}</b></li>
              <li><span className="muted">Completed</span> <b className="mono">{summary.stageCounts.completed}</b></li>
              <li><span className="muted">Blocked</span> <b className="mono">{summary.stageCounts.blocked}</b></li>
              <li><span className="muted">Accepted</span> <b className="mono">{summary.stageCounts.accepted}</b></li>
            </ul>
          </div>
        )}

        {summary.lastUpdated && !compact && (
          <p className="lifecycle-updated muted">
            Updated {formatTimestamp(summary.lastUpdated)} · Basis: {summary.source}
          </p>
        )}
      </div>
    </section>
  );
}

export default SpecLifecycleBanner;
