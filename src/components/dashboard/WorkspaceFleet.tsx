import {AlertTriangle, ChevronRight, FileText, GitCommitHorizontal, Server, ShieldAlert} from 'lucide-react';
import type {Workspace} from '../../../shared/contracts.ts';
import {ACTIVITY_WEEKS, weeklyActivity, workspacesByRecentActivity} from '../../dashboard.ts';
import {Badge, Chip, LegendItem} from '../viz/Badge.tsx';
import {Clip} from '../viz/Clip.tsx';
import {Copyable, CopyButton} from '../viz/Copy.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {Sparkline} from '../viz/Sparkline.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {RepositoryHealth} from '../workspace/repository.tsx';
import {formatCount, shortDate} from './display.ts';

function FleetAttentionBadges({workspace: w}: {workspace: Workspace}) {
  const attention = w.attention;
  const lifecycles = w.specLifecycles ?? [];
  const hasDivergence = lifecycles.some(lc => lc.amendmentDivergence === true);
  const activeTask =
    attention?.items.find(item => item.activeTaskId)?.activeTaskId ??
    lifecycles.find(lc => lc.activeTaskId)?.activeTaskId ??
    null;

  if (
    !hasDivergence &&
    !activeTask &&
    (!attention ||
      (attention.inFlightCount === 0 &&
        attention.blockedCount === 0 &&
        attention.reviewingCount === 0 &&
        attention.blockingOpenQuestions === 0))
  ) {
    return null;
  }

  return (
    <div className="fleet-attention" aria-label="Workspace attention status">
      {attention && attention.inFlightCount > 0 && <Badge tone="cyan">{attention.inFlightCount} in flight</Badge>}
      {attention && attention.blockedCount > 0 && <Badge tone="red">{attention.blockedCount} blocked</Badge>}
      {attention && attention.reviewingCount > 0 && <Badge tone="amber">{attention.reviewingCount} reviewing</Badge>}
      {attention && attention.blockingOpenQuestions > 0 && (
        <Badge tone="red">
          <ShieldAlert size={11} aria-hidden="true" /> {attention.blockingOpenQuestions} blocking Q
        </Badge>
      )}
      {hasDivergence && (
        <Badge tone="amber">
          <AlertTriangle size={11} aria-hidden="true" /> Amendment divergence
        </Badge>
      )}
      {activeTask && <Chip mono>Active: {activeTask}</Chip>}
    </div>
  );
}

function FleetRow({workspace: w, endDay, onOpen}: {workspace: Workspace; endDay: string; onOpen: () => void}) {
  const spec = w.latestSpec;
  const commit = w.latestCommit;
  const c = w.specificationCounts;
  const weekly = weeklyActivity(w.activity, endDay, ACTIVITY_WEEKS);
  const specDate = spec?.data.last_updated ?? spec?.data.date_created;
  return (
    <li className={'fleet-row' + (w.available ? '' : ' is-unavailable')}>
      <div className="fleet-id">
        <Clip text={w.slug} className="fleet-slug" />
        <Copyable value={w.id} className="record-id" label="Copy workspace ID" />
      </div>
      {!w.available ? (
        <div className="fleet-down">
          <Badge tone="red" dot>
            Unavailable
          </Badge>
          <Clip text={w.reason ?? 'Workspace could not be read.'} />
        </div>
      ) : (
        <>
          <div className="fleet-cell fleet-repos">
            <span className="cell-label" aria-hidden="true">
              Repositories
            </span>
            <RepositoryHealth repositories={w.repositories} />
          </div>
          <div className="fleet-cell fleet-specs">
            <span className="cell-label" aria-hidden="true">
              Specifications
            </span>
            {c ? (
              <>
                <StackedBar
                  thin
                  label="Specifications"
                  segments={[
                    {key: 'active', label: 'Active', value: c.active, tone: 'cyan'},
                    {key: 'archived', label: 'Archived', value: c.archived, tone: 'blue'},
                    {key: 'superseded', label: 'Superseded', value: c.superseded, tone: 'purple'},
                  ]}
                />
                <Clip
                  className="fleet-counts"
                  text={`${formatCount(c.active)} active · ${formatCount(c.archived)} archived · ${formatCount(c.superseded)} superseded`}
                />
              </>
            ) : (
              <span className="muted">Specifications unavailable</span>
            )}
          </div>
          <div className="fleet-cell fleet-activity">
            <span className="cell-label" aria-hidden="true">
              Created · {ACTIVITY_WEEKS} wk
            </span>
            {weekly ? (
              <div className="spark-row">
                <Sparkline
                  values={weekly.counts}
                  label={`${weekly.total} specifications created in the ${ACTIVITY_WEEKS} weeks ${weekly.from} to ${weekly.to}; busiest week ${weekly.max}`}
                />
                <b className="mono" aria-hidden="true">
                  {weekly.total}
                </b>
              </div>
            ) : (
              <span className="muted">Unavailable</span>
            )}
          </div>
          <div className="fleet-cell fleet-latest">
            <p>
              <FileText size={14} aria-hidden="true" />
              <span className="sr-only">Latest specification: </span>
              {spec ? (
                <>
                  <Clip text={`${spec.title} · ${spec.artifactType} · ${spec.id}`} />
                  <CopyButton value={spec.id} label="Copy latest specification ID" />
                  <time className="mono" dateTime={typeof specDate === 'string' ? specDate : undefined}>
                    {shortDate(typeof specDate === 'string' ? specDate : null)}
                  </time>
                </>
              ) : (
                <span className="muted">Unavailable</span>
              )}
            </p>
            <p>
              <GitCommitHorizontal size={14} aria-hidden="true" />
              <span className="sr-only">Latest source commit: </span>
              {commit ? (
                <>
                  <Clip text={`${commit.subject} · ${commit.repositoryId} · ${commit.id.slice(0, 12)}`} />
                  <CopyButton value={commit.id} label="Copy full latest commit ID" />
                  <time className="mono" dateTime={commit.date}>
                    {shortDate(commit.date)}
                  </time>
                </>
              ) : (
                <span className="muted">Unavailable</span>
              )}
            </p>
          </div>
          <div className="fleet-cell fleet-notes">
            <span className="cell-label" aria-hidden="true">
              Notes
            </span>
            <span className="sr-only">Curated notes: </span>
            <b className="mono">{formatCount(w.counts.notes)}</b>
          </div>
        </>
      )}
      <div className="fleet-action">
        <button onClick={onOpen}>
          Open workspace <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
      {w.available && <FleetAttentionBadges workspace={w} />}
      {w.available &&
        w.repositories
          .filter(r => !r.available)
          .map(r => (
            <p key={r.id} className="warning fleet-warning">
              {r.id}: {r.reason ?? 'Member unavailable.'}
            </p>
          ))}
    </li>
  );
}

export function WorkspaceFleet({
  workspaces,
  endDay,
  onOpen,
}: {
  workspaces: Workspace[];
  endDay: string;
  onOpen: (id: string) => void;
}) {
  const ordered = workspacesByRecentActivity(workspaces);
  return (
    <HudPanel
      id="fleet"
      title="Workspaces"
      icon={Server}
      className="fleet-panel"
      aside={
        <p className="legend" aria-hidden="true">
          <LegendItem tone="cyan" label="Active" />
          <LegendItem tone="blue" label="Archived" />
          <LegendItem tone="purple" label="Superseded" />
        </p>
      }
    >
      {!ordered.length ? (
        <p className="empty">No workspaces are registered on this device.</p>
      ) : (
        <>
          <div className="fleet-columns" aria-hidden="true">
            <span>Workspace</span>
            <span>Repositories</span>
            <span>Specifications</span>
            <span>Created · {ACTIVITY_WEEKS} wk</span>
            <span>Latest specification and commit</span>
            <span>Notes</span>
            <span />
          </div>
          <ul className="fleet-list bounded-list" aria-label="Workspaces by latest recorded activity">
            {ordered.map(w => (
              <FleetRow key={w.id} workspace={w} endDay={endDay} onOpen={() => onOpen(w.id)} />
            ))}
          </ul>
        </>
      )}
    </HudPanel>
  );
}
