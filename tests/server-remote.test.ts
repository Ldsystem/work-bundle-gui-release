import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, rm, symlink, realpath } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { stringify } from 'yaml';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { io } from 'socket.io-client';
import {
  REMOTE_STATUS_SCHEMA,
  absentRemoteStatus,
  readRemoteStatus,
  readRemoteStatusWith,
  validateRemoteStatus,
} from '../server/remote-status.ts';
import { SnapshotReader, screenedMetadata } from '../server/registry.ts';
import { ObservationFacade } from '../server/facade.ts';
import { WorkspaceWatcher } from '../server/workspace-watcher.ts';
import { createApp } from '../server/index.ts';
import { encodeSelection, decodeSelection, selectionSchema, workspaceViewSchema } from '../shared/navigation.ts';
import { presentationInputSchema } from '../shared/presentation.ts';
import type { RemoteInvalidationEvent, WorkspaceRemoteViewData } from '../shared/contracts.ts';
import { privateFixtureDirectory } from './windows-private-fixtures.ts';

function toolkitRoot(): string {
  return process.env.WB_GUI_TEST_TOOLKIT_ROOT ?? resolve('../work-bundle-main');
}

function validRawStatus(overrides: Record<string, unknown> = {}) {
  return {
    schema_version: 1,
    scope: 'workspace',
    workspace_id: 'wb-alpha',
    state_present: true,
    data_freshness: 'last_recorded_local_state',
    observed_at: '2026-12-02T10:00:00Z',
    summary: {
      machine_count: 1,
      binding_count: 1,
      active_mirror_count: 1,
      execution_mirror_count: 0,
      total_mirror_bytes: 2048,
      total_mirror_files: 12,
      active_temp_file_count: 1,
      total_temp_bytes: 256,
      running_job_count: 1,
      total_job_count: 1,
      total_job_log_bytes: 512,
      active_tunnel_count: 1,
      active_connection_count: 1,
      pending_cleanup_count: 1,
    },
    machines: [
      {
        machine_id: 'linux-dev',
        ssh_alias: 'dev-linux-alias',
        os_family: 'linux',
        arch: 'amd64',
        default_shell: 'bash',
        description: 'Synthetic Linux build host',
        probed: true,
        probed_at: '2026-12-02T09:00:00Z',
        capabilities: {
          has_tar: true,
          has_rsync: true,
          has_git: true,
          has_python3: true,
          has_pwsh: false,
          has_powershell: false,
        },
        active_job_count: 1,
        active_tunnel_count: 1,
        active_connection_count: 1,
        pending_cleanup_count: 1,
      },
    ],
    bindings: [
      {
        workspace_id: 'wb-alpha',
        repository_id: 'app-repo',
        environment: 'linux',
        machine_id: 'linux-dev',
        mirror_slug: 'app-repo/linux',
        preferred_sync: 'auto',
        updated_at: '2026-12-02T09:10:00Z',
      },
    ],
    repositories: [
      {
        workspace_id: 'wb-alpha',
        repository_id: 'app-repo',
        environments: [
          {
            environment: 'linux',
            machine_id: 'linux-dev',
            mirror_slug: 'app-repo/linux',
            preferred_sync: 'auto',
          },
        ],
        mirror_slug: 'app-repo/linux',
        file_count: 12,
        total_bytes: 2048,
        temp_bytes: 256,
        log_bytes: 512,
        last_synced_at: '2026-12-02T09:15:00Z',
        candidate_digest: 'abcdef0123456789',
        active_execution_mirrors: 0,
        running_jobs: 1,
        active_tunnels: 1,
        pending_cleanup_count: 1,
      },
    ],
    mirrors: [
      {
        mirror_id: 'mirror-1',
        workspace_id: 'wb-alpha',
        repository_id: 'app-repo',
        environment: 'linux',
        execution_id: null,
        machine_id: 'linux-dev',
        mirror_slug: 'app-repo/linux',
        is_execution_mirror: false,
        transport_used: 'tar',
        candidate_digest: 'abcdef0123456789',
        file_count: 12,
        total_bytes: 2048,
        state: 'active',
        last_synced_at: '2026-12-02T09:15:00Z',
        updated_at: '2026-12-02T09:15:00Z',
      },
    ],
    temp_files: [
      {
        temp_id: 'tmp-1',
        workspace_id: 'wb-alpha',
        repository_id: 'app-repo',
        environment: 'linux',
        execution_id: null,
        machine_id: 'linux-dev',
        kind: 'staged-script',
        state_rel_path: 'staged/run-tests.sh',
        basename: 'run-tests.sh',
        size_bytes: 256,
        state: 'staged',
        created_at: '2026-12-02T09:20:00Z',
        updated_at: '2026-12-02T09:20:00Z',
      },
    ],
    jobs: [
      {
        job_id: 'job-1',
        workspace_id: 'wb-alpha',
        repository_id: 'app-repo',
        environment: 'linux',
        execution_id: null,
        machine_id: 'linux-dev',
        os_family: 'linux',
        state: 'running',
        pid: 4242,
        exit_code: null,
        log_bytes: 512,
        created_at: '2026-12-02T09:25:00Z',
        updated_at: '2026-12-02T09:26:00Z',
        checked_at: '2026-12-02T09:26:00Z',
        stopped_at: null,
      },
    ],
    tunnels: [
      {
        tunnel_id: 'tun-1',
        workspace_id: 'wb-alpha',
        repository_id: 'app-repo',
        environment: 'linux',
        execution_id: null,
        machine_id: 'linux-dev',
        bind_address: '127.0.0.1',
        local_port: 15432,
        remote_host: '127.0.0.1',
        remote_port: 5432,
        local_pid: 5151,
        state: 'active',
        opened_at: '2026-12-02T09:30:00Z',
        updated_at: '2026-12-02T09:30:00Z',
        closed_at: null,
      },
    ],
    connections: [
      {
        conn_id: 'cm-0123456789abcdef',
        workspace_id: 'wb-alpha',
        repository_id: 'app-repo',
        environment: 'linux',
        execution_id: null,
        machine_id: 'linux-dev',
        ssh_alias: 'dev-linux-alias',
        state: 'active',
        created_at: '2026-12-02T09:05:00Z',
        last_used_at: '2026-12-02T09:30:00Z',
        updated_at: '2026-12-02T09:30:00Z',
      },
    ],
    pending_cleanups: [
      {
        tombstone_id: 'tomb-1',
        resource_kind: 'temp_file',
        resource_id: 'tmp-old',
        workspace_id: 'wb-alpha',
        repository_id: 'app-repo',
        environment: 'linux',
        execution_id: null,
        machine_id: 'linux-dev',
        state_rel_path: 'staged/old.sh',
        attempts: 1,
        state: 'pending',
        created_at: '2026-12-02T09:31:00Z',
        last_attempt_at: '2026-12-02T09:32:00Z',
      },
    ],
    ...overrides,
  };
}

test('screenedMetadata preserves source_repositories[].remote_execution while still screening URLs and remote/origin/locator keys', () => {
  const input = {
    source_repositories: [
      {
        id: 'app-repo',
        remote: {
          canonical: 'https://USER_CANARY:PASS_CANARY@git.invalid/org/SECRET_REPO.git',
          aliases: ['ssh://git@alias.invalid/SECRET_ALIAS'],
        },
        locator: {
          type: 'manual',
          value: 'https://LOC_USER:LOC_PASS@loc.invalid/secret',
        },
        remote_execution: {
          schema_version: 1,
          mode: 'required',
          default_environment: 'remote-linux',
          environments: {
            'remote-linux': {
              os_family: 'linux',
              arch: 'amd64',
              purpose: 'Linux integration tests',
              preferred_sync: 'auto',
              sync_excludes: ['dist/**', 'node_modules/**'],
            },
            'origin-win': {
              os_family: 'windows',
              arch: 'amd64',
              purpose: 'https://URL_USER:URL_PASS@url.invalid/secret-purpose',
              preferred_sync: 'tar',
            },
          },
        },
      },
    ],
    control_plane: {
      repository: {
        remote: 'git@control.invalid:SECRET_CONTROL',
      },
    },
  };

  const out = screenedMetadata(input) as any;
  const serialized = JSON.stringify(out);
  for (const secret of [
    'USER_CANARY',
    'PASS_CANARY',
    'SECRET_REPO',
    'SECRET_ALIAS',
    'LOC_USER',
    'LOC_PASS',
    'URL_USER',
    'URL_PASS',
    'secret-purpose',
    'SECRET_CONTROL',
  ]) {
    assert.ok(!serialized.includes(secret), `leaked secret: ${secret}`);
  }
  assert.equal(out.source_repositories[0].remote.canonical, 'git.invalid');
  assert.equal(out.control_plane.repository.remote, 'control.invalid');
  assert.equal(out.source_repositories[0].remote_execution.schema_version, 1);
  assert.equal(out.source_repositories[0].remote_execution.mode, 'required');
  assert.equal(out.source_repositories[0].remote_execution.default_environment, 'remote-linux');
  assert.equal(out.source_repositories[0].remote_execution.environments['remote-linux'].os_family, 'linux');
  assert.equal(out.source_repositories[0].remote_execution.environments['remote-linux'].purpose, 'Linux integration tests');
  assert.deepEqual(out.source_repositories[0].remote_execution.environments['remote-linux'].sync_excludes, [
    'dist/**',
    'node_modules/**',
  ]);
  assert.equal(out.source_repositories[0].remote_execution.environments['origin-win'].os_family, 'windows');
  assert.equal(out.source_repositories[0].remote_execution.environments['origin-win'].purpose, 'url.invalid');
});

test('readRemoteStatusWith short-circuits absent ssh-remote dir and rejects symlinks without spawning uv', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wb-remote-absent-'));
  try {
    let spawned = 0;
    const noSpawn = () => {
      spawned++;
      throw new Error('must not spawn uv');
    };
    const absentGlobal = await readRemoteStatusWith(
      { toolkit: toolkitRoot(), configRoot: root, scope: 'global' },
      undefined,
      noSpawn,
    );
    assert.equal(spawned, 0);
    assert.equal(absentGlobal.state, 'available');
    assert.equal(absentGlobal.statePresent, false);
    assert.equal(absentGlobal.dataFreshness, 'last_recorded_local_state');
    assert.equal(absentGlobal.summary.machineCount, 0);
    assert.deepEqual(absentGlobal.machines, []);

    const absentWs = await readRemoteStatusWith(
      { toolkit: toolkitRoot(), configRoot: root, scope: 'workspace', workspaceId: 'wb-alpha' },
      undefined,
      noSpawn,
    );
    assert.equal(spawned, 0);
    assert.equal(absentWs.state, 'available');
    assert.equal(absentWs.statePresent, false);
    assert.equal(absentWs.workspaceId, 'wb-alpha');

    // Symlinked ssh-remote directory must be refused without spawning uv
    const target = join(root, 'target-dir');
    await mkdir(target);
    await symlink(target, join(root, 'ssh-remote'));
    const symResult = await readRemoteStatusWith(
      { toolkit: toolkitRoot(), configRoot: root, scope: 'global' },
      undefined,
      noSpawn,
    );
    assert.equal(spawned, 0);
    assert.equal(symResult.state, 'unavailable');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('readRemoteStatusWith sets WORK_BUNDLE_INVOCATION_LOG=0 and validates against bundled remote-status-v1.schema.json', async () => {
  const toolkit = toolkitRoot();
  if (!existsSync(join(toolkit, REMOTE_STATUS_SCHEMA))) return;
  const root = await mkdtemp(join(tmpdir(), 'wb-remote-spawn-'));
  try {
    await mkdir(join(root, 'ssh-remote'), { recursive: true });
    let capturedCmd = '';
    let capturedArgs: readonly string[] = [];
    let capturedEnv: NodeJS.ProcessEnv = {};

    const mockPayload = validRawStatus();
    const fakeSpawn = (command: string, args: readonly string[], options: { env: NodeJS.ProcessEnv }) => {
      capturedCmd = command;
      capturedArgs = args;
      capturedEnv = options.env;
      const child = new EventEmitter() as any;
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.pid = 99999;
      child.kill = () => true;
      setImmediate(() => {
        child.stdout.end(JSON.stringify(mockPayload));
        child.stderr.end();
        child.emit('close', 0, null);
      });
      return child;
    };

    const result = await readRemoteStatusWith(
      { toolkit, configRoot: root, scope: 'workspace', workspaceId: 'wb-alpha' },
      undefined,
      fakeSpawn as any,
    );
    assert.equal(capturedCmd, 'uv');
    assert.ok(capturedArgs.includes('status'));
    assert.ok(capturedArgs.includes('--json'));
    assert.ok(capturedArgs.includes('--workspace-id'));
    assert.ok(capturedArgs.includes('wb-alpha'));
    assert.equal(capturedEnv.WORK_BUNDLE_INVOCATION_LOG, '0');
    assert.equal(capturedEnv.WB_CONFIG_ROOT, root);
    assert.equal(result.state, 'available');
    assert.equal(result.statePresent, true);
    assert.equal(result.dataFreshness, 'last_recorded_local_state');
    assert.equal(result.machines[0].machineId, 'linux-dev');
    assert.equal(result.repositories[0].fileCount, 12);
    assert.equal(result.repositories[0].totalBytes, 2048);
    assert.equal(result.tempFiles[0].stateRelPath, 'staged/run-tests.sh');
    assert.equal(result.tempFiles[0].basename, 'run-tests.sh');
    assert.equal(result.connections[0].connId, 'cm-0123456789abcdef');

    // Schema & closed-allowlist rejection tests
    const ctx = { toolkit, configRoot: root, scope: 'workspace' as const, workspaceId: 'wb-alpha' };
    await assert.rejects(() => validateRemoteStatus({ ...mockPayload, extra_secret: 'nope' }, ctx));
    await assert.rejects(() =>
      validateRemoteStatus(
        { ...mockPayload, machines: [{ ...mockPayload.machines[0], home_dir: '/home/secret' }] },
        ctx,
      ),
    );
    await assert.rejects(() =>
      validateRemoteStatus(
        { ...mockPayload, jobs: [{ ...mockPayload.jobs[0], command: 'secret --token=xyz' }] },
        ctx,
      ),
    );
    await assert.rejects(() =>
      validateRemoteStatus(
        { ...mockPayload, temp_files: [{ ...mockPayload.temp_files[0], state_rel_path: '/etc/passwd' }] },
        ctx,
      ),
    );
    await assert.rejects(() =>
      validateRemoteStatus(
        { ...mockPayload, mirrors: [{ ...mockPayload.mirrors[0], mirror_slug: '../escape' }] },
        ctx,
      ),
    );
    await assert.rejects(() =>
      validateRemoteStatus(
        { ...mockPayload, connections: [{ ...mockPayload.connections[0], conn_id: '/tmp/wb-cm-raw-socket' }] },
        ctx,
      ),
    );
    await assert.rejects(() =>
      validateRemoteStatus(
        { ...mockPayload, bindings: [{ ...mockPayload.bindings[0], workspace_id: 'wb-foreign' }] },
        ctx,
      ),
    );
    await assert.rejects(() => validateRemoteStatus({ ...mockPayload, workspace_id: 'wb-foreign' }, ctx));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('live scripts/remote.py status --json enforces airtight canary redaction, workspace isolation, and zero invocation logging', async () => {
  const toolkit = toolkitRoot();
  if (!existsSync(join(toolkit, REMOTE_STATUS_SCHEMA)) || !existsSync(join(toolkit, 'scripts/remote.py'))) return;

  const root = await realpath(await mkdtemp(join(tmpdir(), 'wb-remote-live-')));
  const configRoot = join(root, 'config');
  const remoteDir = join(configRoot, 'ssh-remote');
  try {
    await mkdir(remoteDir, { recursive: true });
    await writeFile(
      join(remoteDir, 'machines.yaml'),
      stringify({
        schema_version: 1,
        machines: {
          'linux-dev': {
            machine_id: 'linux-dev',
            ssh_alias: 'dev-box-alias',
            os_family: 'linux',
            arch: 'amd64',
            default_shell: 'bash',
            default_mirror_root: '/home/REMOTE_HOME_CANARY/mirrors',
            description: 'Build box',
            probe: {
              probed_at: '2026-12-02T09:00:00Z',
              home_dir: '/home/PROBE_HOME_DIR_CANARY',
              raw_probe_overflow: 'RAW_PROBE_OVERFLOW_CANARY',
              has_tar: true,
              has_rsync: true,
              has_git: true,
              has_python3: true,
              has_pwsh: false,
              has_powershell: false,
            },
          },
          'foreign-only-box': {
            machine_id: 'foreign-only-box',
            ssh_alias: 'foreign-alias',
            os_family: 'windows',
            arch: 'amd64',
            default_shell: 'pwsh',
            default_mirror_root: 'C:\\Users\\WIN_HOME_CANARY\\mirrors',
            description: 'Foreign workspace machine',
          },
        },
      }),
    );
    await writeFile(
      join(remoteDir, 'bindings.yaml'),
      stringify({
        schema_version: 1,
        workspaces: {
          'wb-alpha': {
            repositories: {
              'app-repo': {
                environments: {
                  linux: {
                    machine_id: 'linux-dev',
                    remote_mirror_root: '/home/REMOTE_HOME_CANARY/mirrors/wb-alpha/app-repo',
                    preferred_sync: 'rsync',
                    updated_at: '2026-12-02T09:05:00Z',
                  },
                },
              },
            },
          },
          'wb-foreign': {
            repositories: {
              'secret-repo': {
                environments: {
                  win: {
                    machine_id: 'foreign-only-box',
                    remote_mirror_root: 'C:\\Users\\WIN_HOME_CANARY\\mirrors\\wb-foreign',
                    preferred_sync: 'tar',
                    updated_at: '2026-12-02T09:05:00Z',
                  },
                },
              },
            },
          },
        },
      }),
    );
    await writeFile(
      join(remoteDir, 'resource-ledger.json'),
      JSON.stringify({
        schema_version: 1,
        updated_at: '2026-12-02T09:30:00Z',
        mirrors: {
          'mirror-alpha': {
            mirror_id: 'mirror-alpha',
            workspace_id: 'wb-alpha',
            repository_id: 'app-repo',
            environment: 'linux',
            execution_id: null,
            machine_id: 'linux-dev',
            mirror_slug: 'app-repo/linux',
            remote_mirror_root: '/home/REMOTE_HOME_CANARY/mirrors/app-repo',
            local_checkout_root: '/Users/LOCAL_CHECKOUT_CANARY/workspace/app-repo',
            sync_state_file: join(remoteDir, 'sync-state/LOCAL_STATE_FILE_CANARY.json'),
            is_execution_mirror: false,
            transport_used: 'rsync',
            candidate_digest: 'deadbeef12345678',
            file_count: 42,
            total_bytes: 8192,
            state: 'active',
            created_at: '2026-12-02T09:10:00Z',
            last_synced_at: '2026-12-02T09:20:00Z',
            updated_at: '2026-12-02T09:20:00Z',
          },
          'mirror-foreign': {
            mirror_id: 'mirror-foreign',
            workspace_id: 'wb-foreign',
            repository_id: 'secret-repo',
            environment: 'win',
            execution_id: null,
            machine_id: 'foreign-only-box',
            mirror_slug: 'secret-repo/win',
            remote_mirror_root: 'C:\\Users\\WIN_HOME_CANARY\\mirrors\\secret-repo',
            local_checkout_root: '/Users/FOREIGN_CHECKOUT_CANARY/secret-repo',
            sync_state_file: null,
            is_execution_mirror: false,
            transport_used: 'tar',
            candidate_digest: 'feedface12345678',
            file_count: 9,
            total_bytes: 1024,
            state: 'active',
            created_at: '2026-12-02T09:10:00Z',
            last_synced_at: '2026-12-02T09:20:00Z',
            updated_at: '2026-12-02T09:20:00Z',
          },
        },
        temp_files: {
          'tmp-alpha': {
            temp_id: 'tmp-alpha',
            workspace_id: 'wb-alpha',
            repository_id: 'app-repo',
            environment: 'linux',
            execution_id: 'exec-1',
            machine_id: 'linux-dev',
            kind: 'staged-script',
            state_rel_path: 'staged/build-step.sh',
            remote_path: '/home/REMOTE_HOME_CANARY/.wb-remote-state/staged/build-step.sh',
            size_bytes: 640,
            state: 'staged',
            created_at: '2026-12-02T09:21:00Z',
            updated_at: '2026-12-02T09:21:00Z',
          },
        },
        jobs: {
          'job-alpha': {
            job_id: 'job-alpha',
            workspace_id: 'wb-alpha',
            repository_id: 'app-repo',
            environment: 'linux',
            execution_id: 'exec-1',
            machine_id: 'linux-dev',
            os_family: 'linux',
            ssh_alias: 'dev-box-alias',
            pid: 13579,
            start_time: '2026-12-02T09:22:00Z',
            state: 'running',
            alive: true,
            exit_code: null,
            log_bytes: 4096,
            remote_dir_path: '/home/REMOTE_HOME_CANARY/.wb-remote-state/jobs/job-alpha',
            remote_log_path: '/home/REMOTE_HOME_CANARY/.wb-remote-state/jobs/job-alpha/LOG_PATH_CANARY.log',
            remote_exit_path: '/home/REMOTE_HOME_CANARY/.wb-remote-state/jobs/job-alpha/exit.code',
            state_rel_dir: 'jobs/job-alpha',
            pid_reused: false,
            created_at: '2026-12-02T09:22:00Z',
            updated_at: '2026-12-02T09:23:00Z',
            checked_at: '2026-12-02T09:23:00Z',
            stopped_at: null,
          },
        },
        tunnels: {
          'tun-alpha': {
            tunnel_id: 'tun-alpha',
            workspace_id: 'wb-alpha',
            repository_id: 'app-repo',
            environment: 'linux',
            execution_id: null,
            machine_id: 'linux-dev',
            ssh_alias: 'dev-box-alias',
            bind_address: '127.0.0.1',
            local_port: 18080,
            remote_host: '127.0.0.1',
            remote_port: 8080,
            local_pid: 24680,
            state: 'active',
            opened_at: '2026-12-02T09:24:00Z',
            updated_at: '2026-12-02T09:24:00Z',
            closed_at: null,
          },
        },
        connections: {
          'cm-aabbccddeeff0011': {
            conn_id: 'cm-aabbccddeeff0011',
            workspace_id: 'wb-alpha',
            repository_id: 'app-repo',
            environment: 'linux',
            execution_id: null,
            machine_id: 'linux-dev',
            ssh_alias: 'dev-box-alias',
            control_path: join(remoteDir, 'control-sockets/SOCKET_PATH_CANARY'),
            uses_short_fallback: false,
            state: 'active',
            created_at: '2026-12-02T09:05:00Z',
            last_used_at: '2026-12-02T09:25:00Z',
            updated_at: '2026-12-02T09:25:00Z',
          },
        },
        pending_cleanups: {
          'tomb-alpha': {
            tombstone_id: 'tomb-alpha',
            resource_kind: 'temp_file',
            resource_id: 'tmp-old',
            workspace_id: 'wb-alpha',
            repository_id: 'app-repo',
            environment: 'linux',
            execution_id: null,
            machine_id: 'linux-dev',
            remote_path: '/home/REMOTE_HOME_CANARY/.wb-remote-state/staged/old.sh',
            state_rel_path: 'staged/old.sh',
            reason: 'RAW_ERROR_REASON_CANARY host unreachable',
            attempts: 2,
            state: 'pending',
            created_at: '2026-12-02T09:26:00Z',
            last_attempt_at: '2026-12-02T09:27:00Z',
          },
        },
      }),
    );

    const wsStatus = await readRemoteStatus({
      toolkit,
      configRoot,
      scope: 'workspace',
      workspaceId: 'wb-alpha',
    });
    assert.equal(wsStatus.state, 'available');
    assert.equal(wsStatus.statePresent, true);
    assert.equal(wsStatus.dataFreshness, 'last_recorded_local_state');
    assert.equal(wsStatus.workspaceId, 'wb-alpha');
    assert.equal(wsStatus.repositories.length, 1);
    assert.equal(wsStatus.repositories[0].fileCount, 42);
    assert.equal(wsStatus.repositories[0].totalBytes, 8192);
    assert.equal(wsStatus.repositories[0].tempBytes, 640);
    assert.equal(wsStatus.repositories[0].logBytes, 4096);
    assert.equal(wsStatus.repositories[0].candidateDigest, 'deadbeef12345678');
    assert.equal(wsStatus.jobs.length, 1);
    assert.equal(wsStatus.jobs[0].pid, 13579);
    assert.equal(wsStatus.tunnels.length, 1);
    assert.equal(wsStatus.tunnels[0].localPort, 18080);
    assert.equal(wsStatus.tempFiles[0].stateRelPath, 'staged/build-step.sh');
    assert.equal(wsStatus.tempFiles[0].basename, 'build-step.sh');
    assert.equal(wsStatus.connections[0].connId, 'cm-aabbccddeeff0011');
    assert.equal(wsStatus.machines.length, 1);
    assert.equal(wsStatus.machines[0].machineId, 'linux-dev');
    assert.equal(wsStatus.machines[0].capabilities.hasRsync, true);

    const serializedWs = JSON.stringify(wsStatus);
    for (const canary of [
      'REMOTE_HOME_CANARY',
      'PROBE_HOME_DIR_CANARY',
      'RAW_PROBE_OVERFLOW_CANARY',
      'WIN_HOME_CANARY',
      'LOCAL_CHECKOUT_CANARY',
      'LOCAL_STATE_FILE_CANARY',
      'FOREIGN_CHECKOUT_CANARY',
      'LOG_PATH_CANARY',
      'SOCKET_PATH_CANARY',
      'RAW_ERROR_REASON_CANARY',
      'wb-foreign',
      'secret-repo',
      'foreign-only-box',
      configRoot,
      homedir(),
    ]) {
      assert.ok(!serializedWs.includes(canary), `workspace status leaked canary: ${canary}`);
    }

    const globalStatus = await readRemoteStatus({ toolkit, configRoot, scope: 'global' });
    assert.equal(globalStatus.state, 'available');
    assert.equal(globalStatus.machines.length, 2);
    assert.equal(globalStatus.summary.runningJobCount, 1);
    assert.equal(globalStatus.summary.activeTunnelCount, 1);
    assert.equal(globalStatus.summary.activeConnectionCount, 1);
    assert.equal(globalStatus.summary.pendingCleanupCount, 1);
    const serializedGlobal = JSON.stringify(globalStatus);
    for (const canary of [
      'REMOTE_HOME_CANARY',
      'PROBE_HOME_DIR_CANARY',
      'RAW_PROBE_OVERFLOW_CANARY',
      'WIN_HOME_CANARY',
      'LOCAL_CHECKOUT_CANARY',
      'LOCAL_STATE_FILE_CANARY',
      'LOG_PATH_CANARY',
      'SOCKET_PATH_CANARY',
      'RAW_ERROR_REASON_CANARY',
      configRoot,
      homedir(),
    ]) {
      assert.ok(!serializedGlobal.includes(canary), `global status leaked canary: ${canary}`);
    }

    // WORK_BUNDLE_INVOCATION_LOG='0' must prevent creating usage/invocations.sqlite3
    assert.equal(existsSync(join(configRoot, 'usage/invocations.sqlite3')), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('SnapshotReader strips observedAt before revision hashing, isolates globalInvocations, and keeps Dashboard O(summary)', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'wb-remote-reader-')));
  const config = join(root, 'config');
  const wsA = join(root, 'ws-a');
  const wsB = join(root, 'ws-b');
  const write = async (p: string, data: unknown) => {
    await mkdir(join(p, '..'), { recursive: true });
    await writeFile(p, stringify(data));
  };
  try {
    await write(join(wsA, '.work-bundle/project.yaml'), {
      metadata_version: 4,
      workspace: { id: 'wb-alpha', slug: 'Alpha', mode: 'multi-repository' },
      source_repositories: [
        {
          id: 'app-repo',
          workspace_binding: { type: 'member', name: 'app-repo' },
          remote_execution: {
            schema_version: 1,
            mode: 'required',
            default_environment: 'linux',
            environments: {
              linux: { os_family: 'linux', arch: 'amd64', purpose: 'Linux build' },
            },
          },
        },
      ],
    });
    await write(join(wsB, '.work-bundle/project.yaml'), {
      metadata_version: 4,
      workspace: { id: 'wb-beta', slug: 'Beta', mode: 'single-repository' },
      source_repositories: [],
    });
    await write(join(config, 'bootstrap.yaml'), {
      work_bundle_root: toolkitRoot(),
      project_registry: '$work_bundle_config_root/registry/projects.yaml',
    });
    await write(join(config, 'registry/projects.yaml'), {
      projects: [],
      device_bindings: {
        'wb-alpha': { workspace_root: wsA, repositories: {} },
        'wb-beta': { workspace_root: wsB, repositories: {} },
      },
    });

    const calls: Array<{ scope: string; workspaceId?: string }> = [];
    let tick = 0;
    const spyReader = async (ctx: { scope: 'global' | 'workspace'; workspaceId?: string }): Promise<WorkspaceRemoteViewData> => {
      calls.push({ scope: ctx.scope, workspaceId: ctx.workspaceId });
      tick++;
      return {
        ...absentRemoteStatus(ctx.scope, ctx.workspaceId ?? null),
        statePresent: true,
        observedAt: `2026-12-02T10:00:0${tick}Z`,
        summary: {
          ...absentRemoteStatus(ctx.scope, ctx.workspaceId ?? null).summary,
          machineCount: 1,
          runningJobCount: 2,
        },
      };
    };

    // 1. Unrestricted Dashboard snapshot: O(summary) single global call (zero per-workspace fan-out) + deterministic revision
    const openReader = new SnapshotReader({ configRoot: config, ttlMs: 0, remoteStatus: spyReader });
    const dash1 = await openReader.snapshot(undefined, { view: 'dashboard' });
    const dash2 = await openReader.snapshot(undefined, { view: 'dashboard' });
    assert.deepEqual(calls, [{ scope: 'global', workspaceId: undefined }, { scope: 'global', workspaceId: undefined }]);
    assert.equal(dash1.revision, dash2.revision, 'wall-clock observedAt must not churn snapshot revision');
    assert.equal(dash1.remoteStatus?.summary.runningJobCount, 2);
    assert.equal('bindings' in (dash1.remoteStatus ?? {}), false, 'Dashboard RemoteStatusSummary must omit per-workspace collections');
    // Portable remote_execution marker survives screenedMetadata and projects onto Repository
    const alphaRepo = dash1.workspaces.find(w => w.id === 'wb-alpha')?.repositories.find(r => r.id === 'app-repo');
    assert.equal(alphaRepo?.remoteExecution?.mode, 'required');
    assert.equal(alphaRepo?.remoteExecution?.defaultEnvironment, 'linux');

    // 2. Workspace remote view: single workspace-scoped call + deterministic revision across different observedAt
    calls.length = 0;
    const rem1 = await openReader.snapshot(undefined, { view: 'workspace', workspaceId: 'wb-alpha', operation: 'remote' });
    const rem2 = await openReader.snapshot(undefined, { view: 'workspace', workspaceId: 'wb-alpha', operation: 'remote' });
    assert.deepEqual(calls, [
      { scope: 'workspace', workspaceId: 'wb-alpha' },
      { scope: 'workspace', workspaceId: 'wb-alpha' },
    ]);
    assert.equal(rem1.revision, rem2.revision, 'workspace remoteStatus observedAt must not churn snapshot revision');
    assert.equal(rem1.workspaces.find(w => w.id === 'wb-alpha')?.remoteStatus?.workspaceId, 'wb-alpha');

    // 3. Restricted reader (allowedWorkspaceIds / deviceBoundOnly): globalInvocations is false -> ZERO global remote calls
    calls.length = 0;
    const restricted = new ObservationFacade({
      configRoot: config,
      allowedWorkspaceIds: ['wb-alpha'],
      ttlMs: 0,
      remoteStatus: spyReader,
    });
    const restrictedSnap = await restricted.snapshot();
    assert.equal(calls.length, 0, 'restricted reader must never run global cross-workspace remote status');
    assert.equal(restrictedSnap.remoteStatus?.state, 'unavailable');
    await assert.rejects(() => restricted.getRemoteStatus('wb-beta'), /WORKSPACE_UNAVAILABLE/);
    const allowedRemote = await restricted.getRemoteStatus('wb-alpha');
    assert.equal(allowedRemote.state, 'available');
    assert.deepEqual(calls, [{ scope: 'workspace', workspaceId: 'wb-alpha' }]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('config-root remote watcher broadcasts ssh-remote creation/edits to Dashboard & workspace clients while ignoring control-sockets/', async () => {
  const root = privateFixtureDirectory('wb-remote-watch-');
  const config = join(root, 'config');
  const wsA = join(root, 'ws-a');
  const write = async (p: string, data: unknown) => {
    await mkdir(join(p, '..'), { recursive: true });
    await writeFile(p, stringify(data));
  };
  await write(join(wsA, '.work-bundle/project.yaml'), {
    metadata_version: 4,
    workspace: { id: 'wb-alpha', slug: 'Alpha', mode: 'single-repository' },
    source_repositories: [],
  });
  await write(join(config, 'bootstrap.yaml'), {
    work_bundle_root: toolkitRoot(),
    project_registry: '$work_bundle_config_root/registry/projects.yaml',
  });
  await write(join(config, 'registry/projects.yaml'), {
    projects: [],
    device_bindings: { 'wb-alpha': { workspace_root: wsA, repositories: {} } },
  });

  // Unit check: WorkspaceWatcher excludes control-sockets/ and detects ssh-remote creation from absent state
  const unitEvents: RemoteInvalidationEvent[] = [];
  const unitWatcher = new WorkspaceWatcher({
    debounceMs: 30,
    configRoot: config,
    onInvalidate: () => {},
    onRemoteInvalidate: ev => unitEvents.push(ev),
  });

  const app = createApp({
    statePath: join(root, 'gui.sqlite3'),
    configRoot: config,
    presentationStateRoot: join(root, 'private'),
    watchDebounceMs: 30,
    ttlMs: 60000,
  });
  await new Promise<void>(r => app.server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + (app.server.address() as { port: number }).port;
  app.auth.create('tester', 'synthetic-long-password');
  const token = app.auth.login('tester', 'synthetic-long-password')!;

  const dashSocket = io(origin, {
    transports: ['websocket'],
    autoConnect: false,
    reconnection: false,
    extraHeaders: { Origin: origin, Cookie: 'wb_session=' + token },
  });
  const wsSocket = io(origin, {
    transports: ['websocket'],
    autoConnect: false,
    reconnection: false,
    extraHeaders: { Origin: origin, Cookie: 'wb_session=' + token },
  });

  const dashEvents: RemoteInvalidationEvent[] = [];
  const wsEvents: RemoteInvalidationEvent[] = [];
  dashSocket.on('remote:invalidated', (ev: RemoteInvalidationEvent) => dashEvents.push(ev));
  wsSocket.on('remote:invalidated', (ev: RemoteInvalidationEvent) => wsEvents.push(ev));

  let invalidatedCount = 0;
  const origInvalidate = app.facade.reader.invalidate.bind(app.facade.reader);
  app.facade.reader.invalidate = ((wsId?: string) => {
    if (wsId === undefined) invalidatedCount++;
    origInvalidate(wsId);
  }) as typeof app.facade.reader.invalidate;

  try {
    const connectSocket = (s: ReturnType<typeof io>) =>
      new Promise<void>((resolveReady, rejectReady) => {
        s.once('presentation:ready', () => resolveReady());
        s.once('connect_error', rejectReady);
        s.connect();
      });
    await Promise.all([connectSocket(dashSocket), connectSocket(wsSocket)]);
    // Dashboard client sends NO workspace:subscribe; workspace client subscribes to wb-alpha
    wsSocket.emit('workspace:subscribe', { workspaceId: 'wb-alpha' });
    await new Promise(r => setTimeout(r, 40));

    // 1. Create $WB_CONFIG_ROOT/ssh-remote/ after startup -> BOTH Dashboard and workspace receive remote:invalidated
    const waitEvent = async (list: RemoteInvalidationEvent[], prevLen: number) => {
      const deadline = Date.now() + 2000;
      while (list.length <= prevLen && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 25));
      }
      assert.ok(list.length > prevLen, 'expected remote:invalidated event');
    };

    await mkdir(join(config, 'ssh-remote'), { recursive: true });
    await Promise.all([waitEvent(dashEvents, 0), waitEvent(wsEvents, 0), waitEvent(unitEvents, 0)]);
    assert.ok(invalidatedCount >= 1, 'remote watcher must call facade.reader.invalidate()');
    assert.equal(dashEvents[0].scope, 'remote');
    assert.equal(wsEvents[0].scope, 'remote');

    // 2. Edit $WB_CONFIG_ROOT/ssh-remote/machines.yaml -> BOTH clients receive remote:invalidated
    const dashBefore = dashEvents.length;
    const wsBefore = wsEvents.length;
    await writeFile(join(config, 'ssh-remote/machines.yaml'), 'schema_version: 1\nmachines: {}\n');
    await Promise.all([waitEvent(dashEvents, dashBefore), waitEvent(wsEvents, wsBefore)]);

    // 3. Writes inside $WB_CONFIG_ROOT/ssh-remote/control-sockets/ must NOT emit remote:invalidated
    await mkdir(join(config, 'ssh-remote/control-sockets'), { recursive: true });
    await new Promise(r => setTimeout(r, 120));
    const dashBeforeSock = dashEvents.length;
    const wsBeforeSock = wsEvents.length;
    const unitBeforeSock = unitEvents.length;
    await writeFile(join(config, 'ssh-remote/control-sockets/cm-0123456789abcdef'), 'socket-noise');
    await new Promise(r => setTimeout(r, 150));
    assert.equal(dashEvents.length, dashBeforeSock, 'control-sockets writes must not invalidate Dashboard');
    assert.equal(wsEvents.length, wsBeforeSock, 'control-sockets writes must not invalidate workspace');
    assert.equal(unitEvents.length, unitBeforeSock, 'control-sockets writes must be excluded by watcher');

    // 4. Read-only HTTP route GET /api/remote/:workspaceId enforces auth and workspace admission
    const unauth = await fetch(`${origin}/api/remote/wb-alpha`);
    assert.equal(unauth.status, 401);
    const badQuery = await fetch(`${origin}/api/remote/wb-alpha?extra=1`, {
      headers: { Cookie: 'wb_session=' + token },
    });
    assert.equal(badQuery.status, 400);
    const missing = await fetch(`${origin}/api/remote/wb-nonexistent`, {
      headers: { Cookie: 'wb_session=' + token },
    });
    assert.equal(missing.status, 404);
    const ok = await fetch(`${origin}/api/remote/wb-alpha`, {
      headers: { Cookie: 'wb_session=' + token },
    });
    assert.equal(ok.status, 200);
    const payload = (await ok.json()) as any;
    assert.equal(payload.provenance.source, 'core-remote-status');
    assert.equal(payload.data.dataFreshness, 'last_recorded_local_state');
    assert.equal(payload.data.workspaceId, 'wb-alpha');
  } finally {
    unitWatcher.close();
    dashSocket.disconnect();
    wsSocket.disconnect();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('view="remote" enforces target-exclusivity across navigation and presentation schemas', () => {
  assert.equal(workspaceViewSchema.parse('remote'), 'remote');
  const bare = { workspaceId: 'wb-alpha', workspaceView: 'remote' as const };
  assert.deepEqual(decodeSelection(encodeSelection(bare)), bare);
  assert.equal(presentationInputSchema.safeParse({ workspaceId: 'wb-alpha', view: 'remote' }).success, true);

  for (const forbidden of [
    { ...bare, recordKey: 'a'.repeat(64) },
    { ...bare, contentRef: 'b'.repeat(32) },
    { ...bare, specificationKey: 'c'.repeat(64) },
    { ...bare, taskKey: 'd'.repeat(64) },
    { ...bare, repositoryId: 'app-repo' },
    { ...bare, modelId: 'model-core' },
    { ...bare, nodeId: 'node-1' },
    { ...bare, flowView: 'business' },
  ]) {
    assert.equal(selectionSchema.safeParse(forbidden).success, false, JSON.stringify(forbidden));
    assert.throws(() => encodeSelection(forbidden as any), /SELECTION_UNAVAILABLE/);
  }

  for (const forbiddenInput of [
    { workspaceId: 'wb-alpha', view: 'remote', recordKey: 'a'.repeat(64) },
    { workspaceId: 'wb-alpha', view: 'remote', contentRef: 'b'.repeat(32) },
    { workspaceId: 'wb-alpha', view: 'remote', repositoryId: 'app-repo' },
    { workspaceId: 'wb-alpha', view: 'remote', modelId: 'model-core' },
    { workspaceId: 'wb-alpha', view: 'remote', flowView: 'business' },
  ]) {
    assert.equal(presentationInputSchema.safeParse(forbiddenInput).success, false, JSON.stringify(forbiddenInput));
  }
});
