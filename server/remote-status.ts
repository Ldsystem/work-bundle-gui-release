import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { pythonVersion } from './toolchain.ts';
import { safeRead } from './safe-read.ts';
import {
  boundedCommand,
  remoteAuthorityHost,
  repositoryEnvironment,
  type RepositorySpawner,
} from './repository-git.ts';
import type {
  RemoteBindingStatus,
  RemoteConnectionStatus,
  RemoteJobStatus,
  RemoteMachineStatus,
  RemoteMirrorStatus,
  RemotePendingCleanupStatus,
  RemoteRepositoryStatus,
  RemoteStatusCounts,
  RemoteStatusSummary,
  RemoteTempFileStatus,
  RemoteTunnelStatus,
  WorkspaceRemoteViewData,
} from '../shared/contracts.ts';

export const REMOTE_STATUS_SCHEMA = 'references/assets/remote/contract/remote-status-v1.schema.json';
export const REMOTE_SCRIPT = 'scripts/remote.py';
export const REMOTE_STATE_DIR_NAME = 'ssh-remote';

const SAFE_REL_PATH_RE = /^(?!\/|\\|~|[A-Za-z]:)(?!.*(?:^|[/\\])\.\.(?:[/\\]|$)).+$/;
const SAFE_BASENAME_RE = /^[^/\\]+$/;
const OPAQUE_CONN_ID_RE = /^cm-[a-f0-9]{16}$/;
const URL_OR_SCP_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/|^[^/\s]+@[^/\s]+:/;

export interface RemoteStatusContext {
  toolkit: string;
  configRoot: string;
  scope: 'global' | 'workspace';
  workspaceId?: string;
}

export type RemoteStatusReader = (
  context: RemoteStatusContext,
  signal?: AbortSignal,
) => Promise<WorkspaceRemoteViewData>;

interface RawRemoteStatus {
  schema_version: 1;
  scope: 'global' | 'workspace';
  workspace_id: string | null;
  state_present: boolean;
  data_freshness: 'last_recorded_local_state';
  observed_at: string;
  summary: {
    machine_count: number;
    binding_count: number;
    active_mirror_count: number;
    execution_mirror_count: number;
    total_mirror_bytes: number;
    total_mirror_files: number;
    active_temp_file_count: number;
    total_temp_bytes: number;
    running_job_count: number;
    total_job_count: number;
    total_job_log_bytes: number;
    active_tunnel_count: number;
    active_connection_count: number;
    pending_cleanup_count: number;
  };
  machines: Array<{
    machine_id: string;
    ssh_alias: string;
    os_family: 'linux' | 'windows';
    arch: string;
    default_shell: string;
    description: string;
    probed: boolean;
    probed_at: string | null;
    capabilities: {
      has_tar: boolean | null;
      has_rsync: boolean | null;
      has_git: boolean | null;
      has_python3: boolean | null;
      has_pwsh: boolean | null;
      has_powershell: boolean | null;
    };
    active_job_count: number;
    active_tunnel_count: number;
    active_connection_count: number;
    pending_cleanup_count: number;
  }>;
  bindings: Array<{
    workspace_id: string;
    repository_id: string;
    environment: string;
    machine_id: string;
    mirror_slug: string;
    preferred_sync: 'auto' | 'tar' | 'rsync';
    updated_at: string | null;
  }>;
  repositories: Array<{
    workspace_id: string;
    repository_id: string;
    environments: Array<{
      environment: string;
      machine_id: string | null;
      mirror_slug: string | null;
      preferred_sync: 'auto' | 'tar' | 'rsync' | null;
    }>;
    mirror_slug: string | null;
    file_count: number;
    total_bytes: number;
    temp_bytes: number;
    log_bytes: number;
    last_synced_at: string | null;
    candidate_digest: string | null;
    active_execution_mirrors: number;
    running_jobs: number;
    active_tunnels: number;
    pending_cleanup_count: number;
  }>;
  mirrors: Array<{
    mirror_id: string;
    workspace_id: string | null;
    repository_id: string | null;
    environment: string | null;
    execution_id: string | null;
    machine_id: string;
    mirror_slug: string;
    is_execution_mirror: boolean;
    transport_used: 'tar' | 'rsync' | 'local' | null;
    candidate_digest: string | null;
    file_count: number;
    total_bytes: number;
    state: 'active' | 'cleaned' | 'pending-cleanup';
    last_synced_at: string | null;
    updated_at: string;
  }>;
  temp_files: Array<{
    temp_id: string;
    workspace_id: string | null;
    repository_id: string | null;
    environment: string | null;
    execution_id: string | null;
    machine_id: string;
    kind: 'staged-script' | 'staging-artifact' | 'job-artifact' | 'other';
    state_rel_path: string;
    basename: string;
    size_bytes: number;
    state: 'staged' | 'cleaned' | 'pending-cleanup';
    created_at: string;
    updated_at: string;
  }>;
  jobs: Array<{
    job_id: string;
    workspace_id: string | null;
    repository_id: string | null;
    environment: string | null;
    execution_id: string | null;
    machine_id: string;
    os_family: 'linux' | 'windows';
    state: 'running' | 'completed' | 'failed' | 'stopped' | 'unknown' | 'cleaned' | 'pending-cleanup';
    pid: number;
    exit_code: number | null;
    log_bytes: number;
    created_at: string;
    updated_at: string;
    checked_at: string | null;
    stopped_at: string | null;
  }>;
  tunnels: Array<{
    tunnel_id: string;
    workspace_id: string | null;
    repository_id: string | null;
    environment: string | null;
    execution_id: string | null;
    machine_id: string;
    bind_address: string;
    local_port: number;
    remote_host: string;
    remote_port: number;
    local_pid: number;
    state: 'active' | 'exited' | 'closed';
    opened_at: string;
    updated_at: string;
    closed_at: string | null;
  }>;
  connections: Array<{
    conn_id: string;
    workspace_id: string | null;
    repository_id: string | null;
    environment: string | null;
    execution_id: string | null;
    machine_id: string;
    ssh_alias: string;
    state: 'active' | 'closed' | 'stale' | 'unsupported';
    created_at: string;
    last_used_at: string;
    updated_at: string;
  }>;
  pending_cleanups: Array<{
    tombstone_id: string;
    resource_kind: 'mirror' | 'temp_file' | 'job_dir';
    resource_id: string;
    workspace_id: string | null;
    repository_id: string | null;
    environment: string | null;
    execution_id: string | null;
    machine_id: string;
    state_rel_path: string | null;
    attempts: number;
    state: 'pending' | 'swept';
    created_at: string;
    last_attempt_at: string | null;
  }>;
}

const compiledSchemas = new Map<string, { basis: string; validate: (value: unknown) => boolean }>();

async function remoteStatusSchemaValidator(toolkit: string): Promise<(value: unknown) => boolean> {
  const raw = await safeRead(toolkit, REMOTE_STATUS_SCHEMA);
  const basis = createHash('sha256').update(raw).digest('hex');
  const cached = compiledSchemas.get(toolkit);
  if (cached?.basis === basis) return cached.validate;
  const schema = JSON.parse(raw);
  const ajv = new (Ajv2020 as unknown as new (options: unknown) => any)({ strict: false, allErrors: false });
  (addFormats as unknown as (ajv: any) => void)(ajv);
  const validate = ajv.compile(schema) as (value: unknown) => boolean;
  compiledSchemas.delete(toolkit);
  compiledSchemas.set(toolkit, { basis, validate });
  if (compiledSchemas.size > 32) {
    compiledSchemas.delete(compiledSchemas.keys().next().value!);
  }
  return validate;
}

export function zeroRemoteStatusCounts(): RemoteStatusCounts {
  return {
    machineCount: 0,
    bindingCount: 0,
    activeMirrorCount: 0,
    executionMirrorCount: 0,
    totalMirrorBytes: 0,
    totalMirrorFiles: 0,
    activeTempFileCount: 0,
    totalTempBytes: 0,
    runningJobCount: 0,
    totalJobCount: 0,
    totalJobLogBytes: 0,
    activeTunnelCount: 0,
    activeConnectionCount: 0,
    pendingCleanupCount: 0,
  };
}

export function absentRemoteStatus(
  scope: 'global' | 'workspace',
  workspaceId: string | null,
): WorkspaceRemoteViewData {
  return {
    state: 'available',
    scope,
    workspaceId: scope === 'workspace' ? workspaceId : null,
    statePresent: false,
    dataFreshness: 'last_recorded_local_state',
    summary: zeroRemoteStatusCounts(),
    machines: [],
    bindings: [],
    repositories: [],
    mirrors: [],
    tempFiles: [],
    jobs: [],
    tunnels: [],
    connections: [],
    pendingCleanups: [],
  };
}

export function unavailableRemoteStatus(
  scope: 'global' | 'workspace',
  workspaceId: string | null,
  reason: string,
): WorkspaceRemoteViewData {
  return {
    state: 'unavailable',
    reason,
    scope,
    workspaceId: scope === 'workspace' ? workspaceId : null,
    statePresent: false,
    dataFreshness: 'last_recorded_local_state',
    summary: zeroRemoteStatusCounts(),
    machines: [],
    bindings: [],
    repositories: [],
    mirrors: [],
    tempFiles: [],
    jobs: [],
    tunnels: [],
    connections: [],
    pendingCleanups: [],
  };
}

export function projectRemoteStatusSummary(data: WorkspaceRemoteViewData): RemoteStatusSummary {
  return {
    state: data.state,
    ...(data.reason !== undefined ? { reason: data.reason } : {}),
    scope: data.scope,
    workspaceId: data.workspaceId,
    statePresent: data.statePresent,
    dataFreshness: data.dataFreshness,
    ...(data.observedAt !== undefined ? { observedAt: data.observedAt } : {}),
    summary: { ...data.summary },
    machines: data.machines.map(machine => ({
      ...machine,
      capabilities: { ...machine.capabilities },
    })),
  };
}

export function stripRemoteObservedAt<T extends RemoteStatusSummary>(value: T): T {
  return { ...value, observedAt: undefined };
}

function assertRelativePath(value: string): string {
  if (!SAFE_REL_PATH_RE.test(value)) throw new Error('REMOTE_STATUS_INVALID');
  return value;
}

function assertSafeBasename(value: string): string {
  if (!SAFE_BASENAME_RE.test(value) || value === '.' || value === '..') {
    throw new Error('REMOTE_STATUS_INVALID');
  }
  return value;
}

function assertOpaqueConnId(value: string): string {
  if (!OPAQUE_CONN_ID_RE.test(value)) throw new Error('REMOTE_STATUS_INVALID');
  return value;
}

function screenDescription(value: string): string {
  if (!value) return '';
  if (URL_OR_SCP_RE.test(value)) return remoteAuthorityHost(value) ?? '';
  return value;
}

function assertScopedWorkspace(
  itemWorkspaceId: string | null,
  context: RemoteStatusContext,
): string | null {
  if (context.scope === 'workspace' && itemWorkspaceId !== context.workspaceId) {
    throw new Error('REMOTE_STATUS_INVALID');
  }
  return itemWorkspaceId;
}

/** Validate remote-status-v1 JSON against the bundled schema and project strictly via a closed allowlist. */
export async function validateRemoteStatus(
  value: unknown,
  context: RemoteStatusContext,
): Promise<WorkspaceRemoteViewData> {
  const validate = await remoteStatusSchemaValidator(context.toolkit);
  if (!validate(value)) throw new Error('REMOTE_STATUS_INVALID');
  const raw = value as RawRemoteStatus;
  if (raw.schema_version !== 1 || raw.data_freshness !== 'last_recorded_local_state') {
    throw new Error('REMOTE_STATUS_INVALID');
  }
  if (raw.scope !== context.scope) throw new Error('REMOTE_STATUS_INVALID');
  if (context.scope === 'workspace') {
    if (!context.workspaceId || raw.workspace_id !== context.workspaceId) {
      throw new Error('REMOTE_STATUS_INVALID');
    }
  } else if (raw.workspace_id !== null) {
    throw new Error('REMOTE_STATUS_INVALID');
  }

  const summary: RemoteStatusCounts = {
    machineCount: raw.summary.machine_count,
    bindingCount: raw.summary.binding_count,
    activeMirrorCount: raw.summary.active_mirror_count,
    executionMirrorCount: raw.summary.execution_mirror_count,
    totalMirrorBytes: raw.summary.total_mirror_bytes,
    totalMirrorFiles: raw.summary.total_mirror_files,
    activeTempFileCount: raw.summary.active_temp_file_count,
    totalTempBytes: raw.summary.total_temp_bytes,
    runningJobCount: raw.summary.running_job_count,
    totalJobCount: raw.summary.total_job_count,
    totalJobLogBytes: raw.summary.total_job_log_bytes,
    activeTunnelCount: raw.summary.active_tunnel_count,
    activeConnectionCount: raw.summary.active_connection_count,
    pendingCleanupCount: raw.summary.pending_cleanup_count,
  };

  const machines: RemoteMachineStatus[] = raw.machines.map(m => ({
    machineId: m.machine_id,
    sshAlias: m.ssh_alias,
    osFamily: m.os_family,
    arch: m.arch,
    defaultShell: m.default_shell,
    description: screenDescription(m.description),
    probed: m.probed,
    probedAt: m.probed_at,
    capabilities: {
      hasTar: m.capabilities.has_tar,
      hasRsync: m.capabilities.has_rsync,
      hasGit: m.capabilities.has_git,
      hasPython3: m.capabilities.has_python3,
      hasPwsh: m.capabilities.has_pwsh,
      hasPowerShell: m.capabilities.has_powershell,
    },
    activeJobCount: m.active_job_count,
    activeTunnelCount: m.active_tunnel_count,
    activeConnectionCount: m.active_connection_count,
    pendingCleanupCount: m.pending_cleanup_count,
  }));

  const bindings: RemoteBindingStatus[] = raw.bindings.map(b => {
    const wsId = assertScopedWorkspace(b.workspace_id, context);
    if (!wsId) throw new Error('REMOTE_STATUS_INVALID');
    return {
      workspaceId: wsId,
      repositoryId: b.repository_id,
      environment: b.environment,
      machineId: b.machine_id,
      mirrorSlug: assertRelativePath(b.mirror_slug),
      preferredSync: b.preferred_sync,
      updatedAt: b.updated_at,
    };
  });

  const repositories: RemoteRepositoryStatus[] = raw.repositories.map(r => {
    const wsId = assertScopedWorkspace(r.workspace_id, context);
    if (!wsId) throw new Error('REMOTE_STATUS_INVALID');
    return {
      workspaceId: wsId,
      repositoryId: r.repository_id,
      environments: r.environments.map(e => ({
        environment: e.environment,
        machineId: e.machine_id,
        mirrorSlug: e.mirror_slug === null ? null : assertRelativePath(e.mirror_slug),
        preferredSync: e.preferred_sync,
      })),
      mirrorSlug: r.mirror_slug === null ? null : assertRelativePath(r.mirror_slug),
      fileCount: r.file_count,
      totalBytes: r.total_bytes,
      tempBytes: r.temp_bytes,
      logBytes: r.log_bytes,
      lastSyncedAt: r.last_synced_at,
      candidateDigest: r.candidate_digest,
      activeExecutionMirrors: r.active_execution_mirrors,
      runningJobs: r.running_jobs,
      activeTunnels: r.active_tunnels,
      pendingCleanupCount: r.pending_cleanup_count,
    };
  });

  const mirrors: RemoteMirrorStatus[] = raw.mirrors.map(m => ({
    mirrorId: m.mirror_id,
    workspaceId: assertScopedWorkspace(m.workspace_id, context),
    repositoryId: m.repository_id,
    environment: m.environment,
    executionId: m.execution_id,
    machineId: m.machine_id,
    mirrorSlug: assertRelativePath(m.mirror_slug),
    isExecutionMirror: m.is_execution_mirror,
    transportUsed: m.transport_used,
    candidateDigest: m.candidate_digest,
    fileCount: m.file_count,
    totalBytes: m.total_bytes,
    state: m.state,
    lastSyncedAt: m.last_synced_at,
    updatedAt: m.updated_at,
  }));

  const tempFiles: RemoteTempFileStatus[] = raw.temp_files.map(t => ({
    tempId: t.temp_id,
    workspaceId: assertScopedWorkspace(t.workspace_id, context),
    repositoryId: t.repository_id,
    environment: t.environment,
    executionId: t.execution_id,
    machineId: t.machine_id,
    kind: t.kind,
    stateRelPath: assertRelativePath(t.state_rel_path),
    basename: assertSafeBasename(t.basename),
    sizeBytes: t.size_bytes,
    state: t.state,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
  }));

  const jobs: RemoteJobStatus[] = raw.jobs.map(j => ({
    jobId: j.job_id,
    workspaceId: assertScopedWorkspace(j.workspace_id, context),
    repositoryId: j.repository_id,
    environment: j.environment,
    executionId: j.execution_id,
    machineId: j.machine_id,
    osFamily: j.os_family,
    state: j.state,
    pid: j.pid,
    exitCode: j.exit_code,
    logBytes: j.log_bytes,
    createdAt: j.created_at,
    updatedAt: j.updated_at,
    checkedAt: j.checked_at,
    stoppedAt: j.stopped_at,
  }));

  const tunnels: RemoteTunnelStatus[] = raw.tunnels.map(t => ({
    tunnelId: t.tunnel_id,
    workspaceId: assertScopedWorkspace(t.workspace_id, context),
    repositoryId: t.repository_id,
    environment: t.environment,
    executionId: t.execution_id,
    machineId: t.machine_id,
    bindAddress: t.bind_address,
    localPort: t.local_port,
    remoteHost: t.remote_host,
    remotePort: t.remote_port,
    localPid: t.local_pid,
    state: t.state,
    openedAt: t.opened_at,
    updatedAt: t.updated_at,
    closedAt: t.closed_at,
  }));

  const connections: RemoteConnectionStatus[] = raw.connections.map(c => ({
    connId: assertOpaqueConnId(c.conn_id),
    workspaceId: assertScopedWorkspace(c.workspace_id, context),
    repositoryId: c.repository_id,
    environment: c.environment,
    executionId: c.execution_id,
    machineId: c.machine_id,
    sshAlias: c.ssh_alias,
    state: c.state,
    createdAt: c.created_at,
    lastUsedAt: c.last_used_at,
    updatedAt: c.updated_at,
  }));

  const pendingCleanups: RemotePendingCleanupStatus[] = raw.pending_cleanups.map(p => ({
    tombstoneId: p.tombstone_id,
    resourceKind: p.resource_kind,
    resourceId: p.resource_id,
    workspaceId: assertScopedWorkspace(p.workspace_id, context),
    repositoryId: p.repository_id,
    environment: p.environment,
    executionId: p.execution_id,
    machineId: p.machine_id,
    stateRelPath: p.state_rel_path === null ? null : assertRelativePath(p.state_rel_path),
    attempts: p.attempts,
    state: p.state,
    createdAt: p.created_at,
    lastAttemptAt: p.last_attempt_at,
  }));

  return {
    state: 'available',
    scope: raw.scope,
    workspaceId: raw.workspace_id,
    statePresent: raw.state_present,
    dataFreshness: raw.data_freshness,
    observedAt: raw.observed_at,
    summary,
    machines,
    bindings,
    repositories,
    mirrors,
    tempFiles,
    jobs,
    tunnels,
    connections,
    pendingCleanups,
  };
}

function inspectRemoteStateDir(configRoot: string): 'present' | 'absent' | 'invalid' {
  const dir = join(configRoot, REMOTE_STATE_DIR_NAME);
  try {
    const stat = lstatSync(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return 'invalid';
    return 'present';
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'absent';
    return 'invalid';
  }
}

export async function readRemoteStatusWith(
  context: RemoteStatusContext,
  signal?: AbortSignal,
  spawn?: RepositorySpawner,
): Promise<WorkspaceRemoteViewData> {
  const targetWorkspaceId = context.scope === 'workspace' ? (context.workspaceId ?? null) : null;
  if (signal?.aborted) {
    return unavailableRemoteStatus(context.scope, targetWorkspaceId, 'REMOTE_STATUS_CANCELLED');
  }
  if (context.scope === 'workspace' && !targetWorkspaceId) {
    return unavailableRemoteStatus('workspace', null, 'REMOTE_STATUS_UNAVAILABLE');
  }

  // Short-circuit cleanly without spawning uv when $WB_CONFIG_ROOT/ssh-remote/ does not exist.
  const stateDirStatus = inspectRemoteStateDir(context.configRoot);
  if (stateDirStatus === 'absent') {
    return absentRemoteStatus(context.scope, targetWorkspaceId);
  }
  if (stateDirStatus === 'invalid') {
    return unavailableRemoteStatus(context.scope, targetWorkspaceId, 'REMOTE_STATUS_UNAVAILABLE');
  }

  try {
    try {
      await safeRead(context.toolkit, REMOTE_STATUS_SCHEMA);
      await safeRead(context.toolkit, REMOTE_SCRIPT);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return unavailableRemoteStatus(context.scope, targetWorkspaceId, 'REMOTE_STATUS_UNSUPPORTED');
      }
      throw error;
    }

    const args = [
      'run',
      '--python',
      pythonVersion(),
      '--script',
      join(context.toolkit, REMOTE_SCRIPT),
      'status',
      '--json',
      '--config-root',
      context.configRoot,
      '--scope',
      context.scope,
      ...(context.scope === 'workspace' && targetWorkspaceId ? ['--workspace-id', targetWorkspaceId] : []),
    ];

    const bytes = await boundedCommand('uv', args, {
      cwd: context.toolkit,
      signal,
      spawn,
      maxBytes: 4 * 1024 * 1024,
      timeoutMs: 15000,
      env: {
        ...repositoryEnvironment(),
        WB_CONFIG_ROOT: context.configRoot,
        WORK_BUNDLE_INVOCATION_LOG: '0',
      },
    });
    const parsed = JSON.parse(bytes.toString('utf8'));
    return await validateRemoteStatus(parsed, context);
  } catch {
    return unavailableRemoteStatus(
      context.scope,
      targetWorkspaceId,
      signal?.aborted ? 'REMOTE_STATUS_CANCELLED' : 'REMOTE_STATUS_UNAVAILABLE',
    );
  }
}

export const readRemoteStatus: RemoteStatusReader = async (context, signal) =>
  readRemoteStatusWith(context, signal);
