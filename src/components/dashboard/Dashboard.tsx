import {useState} from 'react';
import type {Snapshot, Workspace} from '../../../shared/contracts.ts';
import type {ScheduleItem} from '../../activitySchedule.ts';
import {defectIndexIncomplete, keyed, ruleIndexIncomplete} from '../../dashboard.ts';
import {formatTimestamp} from '../../format.ts';
import {clearExploration, initialSelection, type Selection} from '../../state.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {Chip} from '../viz/Badge.tsx';
import {ActivityPanel} from './ActivityPanel.tsx';
import {DefectPanel} from './DefectPanel.tsx';
import {InvocationPanel} from './InvocationPanel.tsx';
import {KpiStrip} from './KpiStrip.tsx';
import {RemoteMachinesPanel} from './RemoteMachinesPanel.tsx';
import {RulePanel} from './RulePanel.tsx';
import {SchedulePanel} from './SchedulePanel.tsx';
import {SkillPanel} from './SkillPanel.tsx';
import {WorkspaceFleet} from './WorkspaceFleet.tsx';
import {localDay} from './display.ts';

export {
  aggregateDashboardAttention,
  type DashboardAttentionEntry,
  type DashboardAttentionRollup,
  type DashboardOutcomeEntry,
} from '../InFlightSidebarPanel.tsx';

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
      <WorkspaceFleet
        workspaces={snapshot.workspaces}
        endDay={endDay}
        onOpen={id => navigate({...initialSelection, view: 'workspace', workspaceId: id})}
      />
      <DashboardActivity workspaces={snapshot.workspaces} endDay={endDay} navigate={navigate} />
      <RemoteMachinesPanel remoteStatus={snapshot.remoteStatus} />
      <InvocationPanel inv={snapshot.invocations} capturedAt={snapshot.capturedAt} />
      <div className="dash-pair">
        <RulePanel
          rules={snapshot.rules}
          workspaces={snapshot.workspaces}
          incomplete={ruleIndexIncomplete(snapshot)}
          onRead={onRead}
        />
        <SkillPanel collection={snapshot.skills} workspaces={snapshot.workspaces} onRead={onRead} />
      </div>
      <DefectPanel defects={snapshot.defects} incomplete={defectIndexIncomplete(snapshot)} />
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
