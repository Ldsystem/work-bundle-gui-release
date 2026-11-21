import {useEffect, useState} from 'react';
import {Activity, AlertTriangle, Bot, Cpu, Lock, RefreshCw, Terminal} from 'lucide-react';
import {
  LIVE_TRACE_GRANT_FLAG,
  type LiveExecutionSnapshot,
  type LiveExecutionState,
  type LiveExecutionStep,
  type LiveExecutionWorker,
  type LiveWorkerStatus,
} from '../../shared/live-execution.ts';
import {formatTimestamp} from '../format.ts';
import {Badge, Chip, type Tone} from './viz/Badge.tsx';

export interface LiveWorkersPanelProps {
  snapshot?: LiveExecutionSnapshot | null;
  loading?: boolean;
  error?: string | null;
  taskId?: string;
  active?: boolean;
  load?: (signal: AbortSignal) => Promise<LiveExecutionSnapshot>;
  onRefresh?: () => void;
  className?: string;
}

export interface LiveStateNotice {
  title: string;
  detail: string;
  tone: Tone;
}

const WORKER_STATUS_META: Record<LiveWorkerStatus, {label: string; tone: Tone; pulse?: boolean; rank: number}> = {
  running: {label: 'Running', tone: 'cyan', pulse: true, rank: 0},
  waiting: {label: 'Waiting', tone: 'amber', rank: 1},
  failed: {label: 'Failed', tone: 'red', rank: 2},
  done: {label: 'Done', tone: 'green', rank: 3},
  stopped: {label: 'Stopped', tone: 'purple', rank: 4},
  killed: {label: 'Killed', tone: 'purple', rank: 5},
  unknown: {label: 'Unknown', tone: 'muted', rank: 6},
};

export function liveWorkerStatusTone(status: LiveWorkerStatus): Tone {
  return WORKER_STATUS_META[status]?.tone ?? 'muted';
}

export function liveWorkerStatusLabel(status: LiveWorkerStatus): string {
  return WORKER_STATUS_META[status]?.label ?? status;
}

export function formatLiveStateNotice(state: Exclude<LiveExecutionState, 'available'>, reason?: string): LiveStateNotice {
  switch (state) {
    case 'grant-disabled':
      return {
        title: 'Live worker telemetry is disabled (opt-in)',
        detail: `Launch the local WorkBundle GUI HTTP server explicitly with ${LIVE_TRACE_GRANT_FLAG} to inspect redacted local worker status and reasoning. Zero transcript files are read while disabled.`,
        tone: 'muted',
      };
    case 'adapter-unavailable':
      return {
        title: 'Live worker adapter unavailable on this host',
        detail: reason
          ? `No active host adapter is available (${reason}). Live worker telemetry currently supports Antigravity local runs.`
          : 'No active host adapter is available. Live worker telemetry currently supports Antigravity local runs.',
        tone: 'amber',
      };
    case 'not-found':
      return {
        title: 'No matching live worker run found',
        detail: reason
          ? `No active or recent swarm/subagent transcript matched this workspace or task (${reason}).`
          : 'No active or recent swarm/subagent transcript matched this workspace or task.',
        tone: 'blue',
      };
  }
}

export interface PartitionedWorkers {
  active: LiveExecutionWorker[];
  completed: LiveExecutionWorker[];
}

export function partitionWorkers(
  workers: readonly LiveExecutionWorker[],
  taskId?: string,
): PartitionedWorkers {
  const sortWorkers = (list: LiveExecutionWorker[]): LiveExecutionWorker[] =>
    [...list].sort((a, b) => {
      const aMatch = taskId && a.matchedTaskId === taskId ? 0 : 1;
      const bMatch = taskId && b.matchedTaskId === taskId ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      const rankDiff = (WORKER_STATUS_META[a.status]?.rank ?? 9) - (WORKER_STATUS_META[b.status]?.rank ?? 9);
      if (rankDiff !== 0) return rankDiff;
      return a.name.localeCompare(b.name);
    });

  const active: LiveExecutionWorker[] = [];
  const completed: LiveExecutionWorker[] = [];
  for (const worker of workers) {
    if (worker.status === 'running' || worker.status === 'waiting') {
      active.push(worker);
    } else {
      completed.push(worker);
    }
  }
  return {
    active: sortWorkers(active),
    completed: sortWorkers(completed),
  };
}

function StepLogItem({step}: {step: LiveExecutionStep}) {
  const toolCount = step.toolCalls?.length ?? 0;
  return (
    <li className="live-worker-step" data-step-index={step.stepIndex}>
      <div className="live-worker-step-head">
        <Chip mono>#{step.stepIndex}</Chip>
        <Chip>{step.type}</Chip>
        <Chip>{step.source}</Chip>
        <Badge tone={step.status.toLowerCase() === 'error' ? 'red' : step.status.toLowerCase() === 'done' ? 'green' : 'muted'}>
          {step.status}
        </Badge>
        {step.model && <Chip mono>{step.model}</Chip>}
        {step.truncated && <Chip>truncated</Chip>}
        {step.createdAt && <span className="muted live-worker-time">{formatTimestamp(step.createdAt)}</span>}
      </div>

      {step.output && (
        <pre className="live-worker-output">{step.output}</pre>
      )}

      {step.thinking && (
        <details className="live-worker-cot">
          <summary>Thinking (CoT)</summary>
          <pre className="live-worker-thinking-body">{step.thinking}</pre>
        </details>
      )}

      {toolCount > 0 && (
        <details className="live-worker-tools">
          <summary>
            <Terminal size={12} aria-hidden="true" /> Tool calls ({toolCount})
          </summary>
          <ul className="live-worker-tool-list">
            {step.toolCalls!.map((call, idx) => (
              <li key={`${call.name}-${idx}`}>
                <code className="mono">{call.name}</code>
                {call.argsSummary && <span className="muted"> — {call.argsSummary}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function WorkerCard({worker, taskId}: {worker: LiveExecutionWorker; taskId?: string}) {
  const meta = WORKER_STATUS_META[worker.status] ?? WORKER_STATUS_META.unknown;
  const isTaskMatch = Boolean(taskId && worker.matchedTaskId === taskId);

  return (
    <article
      className={`live-worker-card${isTaskMatch ? ' is-task-match' : ''}`}
      data-worker-id={worker.id}
      data-worker-status={worker.status}
    >
      <header className="live-worker-card-head">
        <div className="live-worker-identity">
          <Bot size={15} aria-hidden="true" />
          <strong>{worker.name}</strong>
          <Chip>{worker.role}</Chip>
          <Chip mono>{worker.kind}</Chip>
          {worker.model && (
            <Chip mono>
              <Cpu size={11} aria-hidden="true" /> {worker.model}
            </Chip>
          )}
          {isTaskMatch && <Badge tone="cyan">Bound to task</Badge>}
        </div>
        <div className="live-worker-state">
          <Badge tone={meta.tone} dot pulse={meta.pulse}>
            {meta.label}
          </Badge>
          {worker.latestActivityAt && (
            <span className="muted live-worker-time">{formatTimestamp(worker.latestActivityAt)}</span>
          )}
        </div>
      </header>

      {worker.taskSummary && (
        <p className="live-worker-summary">{worker.taskSummary}</p>
      )}

      {worker.latestOutput && (
        <div className="live-worker-latest">
          <h5 className="live-worker-subhead">Latest output</h5>
          <pre className="live-worker-output">{worker.latestOutput}</pre>
        </div>
      )}

      {worker.latestThinking && (
        <details className="live-worker-cot">
          <summary>Latest thinking (CoT)</summary>
          <pre className="live-worker-thinking-body">{worker.latestThinking}</pre>
        </details>
      )}

      {worker.steps.length > 0 && (
        <details className="live-worker-steps-disclosure">
          <summary>
            Recent steps ({worker.steps.length}
            {worker.truncatedTranscript ? ', bounded tail' : ''})
          </summary>
          <ol className="live-worker-step-list">
            {worker.steps.map(step => (
              <StepLogItem key={`${worker.id}-step-${step.stepIndex}`} step={step} />
            ))}
          </ol>
        </details>
      )}

      {worker.diagnostics.length > 0 && (
        <ul className="live-worker-diagnostics" aria-label="Worker diagnostics">
          {worker.diagnostics.map((diag, idx) => (
            <li key={idx} className="warning">
              <AlertTriangle size={12} aria-hidden="true" /> {diag}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

export function LiveWorkersPanel({
  snapshot: controlledSnapshot,
  loading: controlledLoading = false,
  error: controlledError = null,
  taskId,
  active = true,
  load,
  onRefresh,
  className = '',
}: LiveWorkersPanelProps) {
  const [fetchedSnapshot, setFetchedSnapshot] = useState<LiveExecutionSnapshot | null>(null);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!load || !active) return;
    const controller = new AbortController();
    setFetching(true);
    setFetchError(null);
    void load(controller.signal)
      .then(result => {
        if (!controller.signal.aborted) {
          setFetchedSnapshot(result);
        }
      })
      .catch(err => {
        if (!controller.signal.aborted) {
          setFetchError(err instanceof Error && err.message ? err.message : 'Unable to load live worker telemetry.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setFetching(false);
        }
      });
    return () => controller.abort();
  }, [load, active, taskId, reloadNonce]);

  const snapshot = controlledSnapshot !== undefined ? controlledSnapshot : fetchedSnapshot;
  const loading = controlledLoading || fetching;
  const error = controlledError ?? fetchError;

  const handleRefresh = () => {
    if (onRefresh) onRefresh();
    if (load) setReloadNonce(n => n + 1);
  };

  if (loading && !snapshot) {
    return (
      <section className={`live-workers-panel is-loading${className ? ' ' + className : ''}`} aria-busy="true" aria-label="Live workers">
        <div className="skeleton">Loading live worker telemetry…</div>
      </section>
    );
  }

  if (error) {
    return (
      <section className={`live-workers-panel is-error${className ? ' ' + className : ''}`} aria-label="Live workers">
        <div role="alert" className="live-workers-notice warning">
          <AlertTriangle size={15} aria-hidden="true" />
          <div className="grow">
            <strong>Live worker telemetry unavailable</strong>
            <p>{error}</p>
          </div>
          {(onRefresh || load) && (
            <button type="button" onClick={handleRefresh}>
              <RefreshCw size={13} aria-hidden="true" /> Retry
            </button>
          )}
        </div>
      </section>
    );
  }

  if (!snapshot) {
    return (
      <section className={`live-workers-panel is-idle${className ? ' ' + className : ''}`} aria-label="Live workers">
        <p className="empty">Expand this panel to inspect opt-in live worker telemetry.</p>
      </section>
    );
  }

  if (snapshot.state !== 'available') {
    const notice = formatLiveStateNotice(snapshot.state, snapshot.reason);
    return (
      <section
        className={`live-workers-panel is-${snapshot.state}${className ? ' ' + className : ''}`}
        aria-label="Live workers"
        data-live-state={snapshot.state}
      >
        <div className="live-workers-notice">
          <div className="live-workers-notice-head">
            <Badge tone={notice.tone} dot>
              {snapshot.state === 'grant-disabled' ? <Lock size={11} aria-hidden="true" /> : <Activity size={11} aria-hidden="true" />}
              {snapshot.state}
            </Badge>
            {(onRefresh || load) && (
              <button type="button" onClick={handleRefresh} disabled={loading}>
                <RefreshCw size={13} aria-hidden="true" /> Refresh
              </button>
            )}
          </div>
          <h4>{notice.title}</h4>
          <p className="muted">{notice.detail}</p>
        </div>
      </section>
    );
  }

  const {active: activeWorkers, completed: completedWorkers} = partitionWorkers(snapshot.workers, taskId);

  return (
    <section
      className={`live-workers-panel is-available${className ? ' ' + className : ''}`}
      aria-label="Live workers"
      data-live-state="available"
    >
      <header className="live-workers-header">
        <div className="live-workers-title">
          <Activity size={15} aria-hidden="true" />
          <strong>{snapshot.swarmTitle ?? 'Live workers'}</strong>
          {snapshot.adapterId && <Chip mono>{snapshot.adapterId}</Chip>}
          <Badge tone={activeWorkers.length > 0 ? 'cyan' : 'muted'} dot pulse={activeWorkers.length > 0}>
            {activeWorkers.length} active
          </Badge>
          <Chip>{completedWorkers.length} completed</Chip>
          {snapshot.redactedCount > 0 && (
            <Badge tone="amber">
              <Lock size={11} aria-hidden="true" /> {snapshot.redactedCount} redacted
            </Badge>
          )}
          {snapshot.truncated && <Chip>bounded tail</Chip>}
        </div>
        <div className="live-workers-actions">
          <span className="muted live-worker-time">{formatTimestamp(snapshot.capturedAt)}</span>
          {(onRefresh || load) && (
            <button type="button" onClick={handleRefresh} disabled={loading}>
              <RefreshCw size={13} aria-hidden="true" /> {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          )}
        </div>
      </header>

      {snapshot.workers.length === 0 ? (
        <p className="empty">No workers recorded in this live snapshot.</p>
      ) : (
        <div className="live-workers-groups">
          {activeWorkers.length > 0 && (
            <div className="live-workers-group">
              <h4 className="live-workers-group-title">Active workers ({activeWorkers.length})</h4>
              <div className="live-workers-list">
                {activeWorkers.map(worker => (
                  <WorkerCard key={worker.id} worker={worker} taskId={taskId} />
                ))}
              </div>
            </div>
          )}

          {completedWorkers.length > 0 && (
            <div className="live-workers-group">
              <h4 className="live-workers-group-title">Completed &amp; inactive workers ({completedWorkers.length})</h4>
              <div className="live-workers-list">
                {completedWorkers.map(worker => (
                  <WorkerCard key={worker.id} worker={worker} taskId={taskId} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {snapshot.diagnostics.length > 0 && (
        <ul className="live-worker-diagnostics" aria-label="Snapshot diagnostics">
          {snapshot.diagnostics.map((diag, idx) => (
            <li key={idx} className="warning">
              <AlertTriangle size={12} aria-hidden="true" /> {diag}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default LiveWorkersPanel;
