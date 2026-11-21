import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  MAX_TRANSCRIPT_TAIL_BYTES,
  liveExecutionQueryParamsSchema,
} from '../shared/live-execution.ts';
import {
  type LiveExecutionAdapter,
  LiveExecutionRegistry,
  scrubSecrets,
} from '../server/live-execution.ts';
import {
  AGY_LIVE_ADAPTER_ID,
  AgyLiveExecutionAdapter,
} from '../server/adapters/agy-live-adapter.ts';
import { createApp } from '../server/index.ts';
import { resolveTestToolkitRoot } from './fixtures.ts';
import { privateFixtureDirectory } from './windows-private-fixtures.ts';
import { stringify as stringifyYaml } from 'yaml';

async function createTempDir(prefix: string): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), prefix)));
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(join(filePath, '..'), { recursive: true });
  await writeFile(filePath, JSON.stringify(value, null, 2), 'utf8');
}

async function writeJsonl(filePath: string, entries: readonly (unknown | string)[]): Promise<void> {
  await mkdir(join(filePath, '..'), { recursive: true });
  const lines = entries.map((entry) =>
    typeof entry === 'string' ? entry : JSON.stringify(entry),
  );
  await writeFile(filePath, `${lines.join('\n')}\n`, 'utf8');
}

test('opt-in guard returns grant-disabled with zero filesystem reads or adapter calls when disabled', async () => {
  const brainRoot = await createTempDir('wb-agy-disabled-');
  const workspaceRoot = await createTempDir('wb-ws-disabled-');
  try {
    let availableCalls = 0;
    let readCalls = 0;
    const spyAdapter: LiveExecutionAdapter = {
      id: 'spy',
      label: 'Spy Adapter',
      isAvailable() {
        availableCalls += 1;
        return true;
      },
      async readSnapshot() {
        readCalls += 1;
        throw new Error('must not be called when grant is disabled');
      },
    };
    const agyAdapter = new AgyLiveExecutionAdapter({ brainRoot });

    const fsMutable = fs as unknown as {
      openSync: typeof fs.openSync;
      lstatSync: typeof fs.lstatSync;
      readdirSync: typeof fs.readdirSync;
    };
    const originalOpen = fsMutable.openSync;
    const originalLstat = fsMutable.lstatSync;
    const originalReaddir = fsMutable.readdirSync;
    let fsCalls = 0;
    fsMutable.openSync = ((...args: unknown[]) => {
      fsCalls += 1;
      return (originalOpen as (...a: unknown[]) => number)(...args);
    }) as typeof fs.openSync;
    fsMutable.lstatSync = ((...args: unknown[]) => {
      fsCalls += 1;
      return (originalLstat as (...a: unknown[]) => fs.Stats)(...args);
    }) as typeof fs.lstatSync;
    fsMutable.readdirSync = ((...args: unknown[]) => {
      fsCalls += 1;
      return (originalReaddir as (...a: unknown[]) => unknown)(...args);
    }) as typeof fs.readdirSync;
    syncBuiltinESMExports();

    try {
      const registry = new LiveExecutionRegistry({
        adapters: [spyAdapter, agyAdapter],
        clock: () => Date.UTC(2026, 10, 21, 13, 30, 0),
      });
      assert.equal(registry.isGrantEnabled(), false);

      const snapshot = await registry.observe({
        workspaceId: 'wb-test-1',
        workspaceRoot,
        taskId: 'task-gui-agy-live-adapter',
      });

      assert.equal(snapshot.state, 'grant-disabled');
      assert.equal(snapshot.reason, 'LIVE_TRACE_GRANT_REQUIRED');
      assert.equal(snapshot.adapterId, null);
      assert.equal(snapshot.workspaceId, 'wb-test-1');
      assert.equal(snapshot.taskId, 'task-gui-agy-live-adapter');
      assert.deepEqual(snapshot.workers, []);
      assert.equal(availableCalls, 0);
      assert.equal(readCalls, 0);
      assert.equal(fsCalls, 0);
    } finally {
      fsMutable.openSync = originalOpen;
      fsMutable.lstatSync = originalLstat;
      fsMutable.readdirSync = originalReaddir;
      syncBuiltinESMExports();
    }
  } finally {
    await rm(brainRoot, { recursive: true, force: true });
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('adapter availability and graceful degradation for missing directories, unmatched workspaces, and failing adapters', async () => {
  const missingRoot = join(tmpdir(), `wb-agy-missing-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const emptyBrain = await createTempDir('wb-agy-empty-');
  const workspaceRoot = await createTempDir('wb-ws-target-');
  const otherWorkspaceRoot = await createTempDir('wb-ws-other-');

  try {
    // 1. Missing brain directory -> adapter-unavailable
    const missingAdapter = new AgyLiveExecutionAdapter({ brainRoot: missingRoot });
    assert.equal(missingAdapter.isAvailable(), false);
    const missingRegistry = new LiveExecutionRegistry({
      liveTraceEnabled: true,
      adapters: [missingAdapter],
    });
    const missingSnap = await missingRegistry.observe({
      workspaceId: 'wb-target',
      workspaceRoot,
    });
    assert.equal(missingSnap.state, 'adapter-unavailable');
    assert.equal(missingSnap.reason, 'NO_LIVE_EXECUTION_ADAPTER_AVAILABLE');

    // Direct readSnapshot on missing root also degrades gracefully
    const directMissing = await missingAdapter.readSnapshot({
      workspaceId: 'wb-target',
      workspaceRoot,
      maxSteps: 10,
    });
    assert.equal(directMissing.state, 'adapter-unavailable');
    assert.equal(directMissing.reason, 'ANTIGRAVITY_BRAIN_UNAVAILABLE');

    // 2. Existing brain with only another workspace -> not-found
    await writeJson(
      join(emptyBrain, 'other-conv', '.system_generated', 'subagents', 'sub-1.json'),
      {
        conversationId: 'sub-1',
        subagentDescriptor: { typeName: 'worker', role: 'Other Worker' },
        state: 'SUBAGENT_STATE_ALIVE',
        workspaceUris: [pathToFileURL(otherWorkspaceRoot).href],
      },
    );
    const agyAdapter = new AgyLiveExecutionAdapter({ brainRoot: emptyBrain });
    assert.equal(agyAdapter.isAvailable(), true);
    const registry = new LiveExecutionRegistry({
      liveTraceEnabled: true,
      adapters: [agyAdapter],
    });
    const notFoundSnap = await registry.observe({
      workspaceId: 'wb-target',
      workspaceRoot,
    });
    assert.equal(notFoundSnap.state, 'not-found');
    assert.equal(notFoundSnap.reason, 'NO_MATCHING_LIVE_SESSION');
    assert.equal(notFoundSnap.adapterId, AGY_LIVE_ADAPTER_ID);
    assert.deepEqual(notFoundSnap.workers, []);

    // 3. Throwing custom adapter degrades cleanly
    const brokenRegistry = new LiveExecutionRegistry({
      liveTraceEnabled: true,
      adapters: [
        {
          id: 'broken',
          label: 'Broken Adapter',
          isAvailable: () => true,
          async readSnapshot() {
            throw new Error('simulated crash with /private/path');
          },
        },
      ],
    });
    const brokenSnap = await brokenRegistry.observe({
      workspaceId: 'wb-target',
      workspaceRoot,
    });
    assert.equal(brokenSnap.state, 'adapter-unavailable');
    assert.equal(brokenSnap.reason, 'ADAPTER_READ_FAILED');
    assert.equal(brokenSnap.adapterId, 'broken');
    assert.ok(!JSON.stringify(brokenSnap).includes('/private/path'));
  } finally {
    await rm(emptyBrain, { recursive: true, force: true });
    await rm(workspaceRoot, { recursive: true, force: true });
    await rm(otherWorkspaceRoot, { recursive: true, force: true });
  }
});

test('reads real Antigravity swarm, subagents, and worker transcripts with workspace and task correlation', async () => {
  const brainRoot = await createTempDir('wb-agy-swarm-');
  const workspaceRoot = await createTempDir('wb-ws-active-');
  const coordId = 'coord-conv-1111';
  const workerId = 'worker-conv-2222';
  const killedId = 'killed-conv-3333';
  const standaloneSubId = 'subagent-conv-4444';

  try {
    const coordSys = join(brainRoot, coordId, '.system_generated');
    await writeJson(join(coordSys, 'swarm', 'swarm.json'), {
      version: 1,
      backend: 'local',
      swarm_id: coordId,
      created_at: '2026-11-21T10:18:50Z',
    });
    await writeJson(join(coordSys, 'swarm', 'members.json'), {
      title: 'WorkBundle GUI Second-Core Refactor',
      members: {
        coordinator: {
          conversation_id: coordId,
          role: 'coordinator',
          desired_state: 'RUNNING',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          killed: false,
          applied_model: 'gemini-4-neon-high',
        },
        'gui-live-backend': {
          conversation_id: workerId,
          role: 'worker',
          desired_state: 'RUNNING',
          phase: 'RUNNING',
          wake_mode: 'working',
          killed: false,
          applied_model: 'gemini-4-neon-high',
        },
        'old-worker': {
          conversation_id: killedId,
          role: 'worker',
          desired_state: 'KILLED',
          phase: 'KILLED',
          wake_mode: 'working',
          killed: true,
          model: 'gemini-4-neon-medium',
        },
      },
    });
    await writeJson(join(coordSys, 'swarm', 'plan.json'), {
      goal: { title: 'Live Worker Telemetry' },
      tasks: {
        'gui-live-backend': 'Implement LiveExecutionAdapter for task-gui-agy-live-adapter',
      },
    });
    await writeJsonl(join(coordSys, 'swarm', 'board.jsonl'), [
      {
        seq: 1,
        agent: 'coordinator',
        text: '@gui-live-backend Implement task-gui-agy-live-adapter backend SPI.',
        time: '2026-11-21 21:23:23',
        kind: 'brief',
      },
    ]);
    await writeJson(join(coordSys, 'subagents', `${workerId}.json`), {
      conversationId: workerId,
      subagentDescriptor: { typeName: 'worker', role: 'Swarm Worker (gui-live-backend)' },
      state: 'SUBAGENT_STATE_ALIVE',
      spawnStepIndex: 1167,
      workspaceUris: [pathToFileURL(workspaceRoot).href],
    });
    await writeJson(join(coordSys, 'subagents', `${standaloneSubId}.json`), {
      conversationId: standaloneSubId,
      subagentDescriptor: { typeName: 'research', role: 'Independent Plan Reviewer' },
      state: 'SUBAGENT_STATE_DONE',
      spawnStepIndex: 1041,
      workspaceUris: [pathToFileURL(workspaceRoot).href],
    });

    await writeJsonl(join(brainRoot, workerId, '.system_generated', 'logs', 'transcript.jsonl'), [
      {
        step_index: 0,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: '2026-11-21T13:23:23Z',
        content: 'Assigned task-gui-agy-live-adapter',
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-21T13:24:00Z',
        model: 'gemini-4-neon-high',
        thinking: 'Checking O_NOFOLLOW containment invariants before writing adapter.',
        content: 'Implemented AgyLiveExecutionAdapter with bounded tail reads.',
        tool_calls: [{ name: 'write_file', args: { Path: 'server/adapters/agy-live-adapter.ts' } }],
      },
    ]);

    await writeJsonl(join(brainRoot, standaloneSubId, '.system_generated', 'logs', 'transcript.jsonl'), [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-21T12:00:00Z',
        content: 'Plan review complete.',
      },
    ]);

    const registry = new LiveExecutionRegistry({
      liveTraceEnabled: true,
      adapters: [new AgyLiveExecutionAdapter({ brainRoot })],
      clock: () => Date.UTC(2026, 10, 21, 13, 30, 0),
    });

    const snapshot = await registry.observe({
      workspaceId: 'wb-398cae9a7695206857de',
      workspaceRoot,
      taskId: 'task-gui-agy-live-adapter',
      maxSteps: 10,
    });

    assert.equal(snapshot.state, 'available');
    assert.equal(snapshot.reason, 'OK');
    assert.equal(snapshot.adapterId, AGY_LIVE_ADAPTER_ID);
    assert.equal(snapshot.swarmTitle, 'WorkBundle GUI Second-Core Refactor');
    assert.equal(snapshot.swarmId, coordId);
    assert.equal(snapshot.workers.length, 4);

    // Matched running worker ranks first!
    const primary = snapshot.workers[0];
    assert.equal(primary.name, 'gui-live-backend');
    assert.equal(primary.kind, 'swarm-worker');
    assert.equal(primary.status, 'running');
    assert.equal(primary.role, 'Swarm Worker (gui-live-backend)');
    assert.equal(primary.matchedTaskId, 'task-gui-agy-live-adapter');
    assert.equal(primary.latestOutput, 'Implemented AgyLiveExecutionAdapter with bounded tail reads.');
    assert.equal(
      primary.latestThinking,
      'Checking O_NOFOLLOW containment invariants before writing adapter.',
    );
    assert.equal(primary.steps.length, 2);
    assert.equal(primary.steps[1].toolCalls?.[0]?.name, 'write_file');

    const coord = snapshot.workers.find((w) => w.name === 'coordinator');
    assert.equal(coord?.kind, 'coordinator');
    assert.equal(coord?.status, 'waiting');

    const standalone = snapshot.workers.find((w) => w.conversationId === standaloneSubId);
    assert.equal(standalone?.kind, 'subagent');
    assert.equal(standalone?.status, 'done');
    assert.equal(standalone?.latestOutput, 'Plan review complete.');

    const killed = snapshot.workers.find((w) => w.name === 'old-worker');
    assert.equal(killed?.status, 'killed');
    assert.equal(snapshot.workers[snapshot.workers.length - 1].name, 'old-worker');
  } finally {
    await rm(brainRoot, { recursive: true, force: true });
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('enforces strict O_NOFOLLOW | O_NONBLOCK no-symlink, hardlink, and path-traversal containment', async () => {
  const brainRoot = await createTempDir('wb-agy-safe-');
  const outsideDir = await createTempDir('wb-agy-outside-');
  const workspaceRoot = await createTempDir('wb-ws-safe-');
  const symlinkedBrainRoot = join(outsideDir, 'brain-symlink');

  try {
    const outsideCanary = 'OUTSIDE_SYMLINK_CANARY_NEVER_READ';
    const hardlinkCanary = 'HARDLINK_CANARY_NEVER_READ';
    await writeFile(
      join(outsideDir, 'secret-transcript.jsonl'),
      JSON.stringify({ step_index: 0, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: outsideCanary }) + '\n',
    );
    await writeFile(
      join(outsideDir, 'hardlinked-source.jsonl'),
      JSON.stringify({ step_index: 0, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: hardlinkCanary }) + '\n',
    );
    await writeJson(join(outsideDir, 'outside-subagent.json'), {
      conversationId: 'outside-sub',
      subagentDescriptor: { typeName: 'worker', role: outsideCanary },
      state: 'SUBAGENT_STATE_ALIVE',
      workspaceUris: [pathToFileURL(workspaceRoot).href],
    });
    await symlink(brainRoot, symlinkedBrainRoot);

    // 1. Symlinked brainRoot itself must be rejected before reading anything
    const symlinkRootAdapter = new AgyLiveExecutionAdapter({ brainRoot: symlinkedBrainRoot });
    assert.equal(symlinkRootAdapter.isAvailable(), false);
    const symlinkRootSnap = await symlinkRootAdapter.readSnapshot({
      workspaceId: 'wb-safe',
      workspaceRoot,
      maxSteps: 5,
    });
    assert.equal(symlinkRootSnap.state, 'adapter-unavailable');
    assert.equal(symlinkRootSnap.reason, 'ANTIGRAVITY_BRAIN_UNSAFE');

    // 2. Build a real session containing:
    //    - symlinked conversation directory
    //    - symlinked subagent JSON
    //    - worker with symlinked transcript.jsonl
    //    - worker with symlinked logs directory
    //    - worker with hardlinked transcript.jsonl
    //    - worker with traversal conversation_id "../../outside"
    //    - one valid regular worker
    await symlink(outsideDir, join(brainRoot, 'conv-symlink-escape'));

    const coordSys = join(brainRoot, 'conv-main', '.system_generated');
    await mkdir(join(coordSys, 'subagents'), { recursive: true });
    await symlink(
      join(outsideDir, 'outside-subagent.json'),
      join(coordSys, 'subagents', 'escaped-sub.json'),
    );
    await writeJson(join(coordSys, 'subagents', 'valid-worker.json'), {
      conversationId: 'valid-worker',
      subagentDescriptor: { typeName: 'worker', role: 'Valid Worker' },
      state: 'SUBAGENT_STATE_ALIVE',
      workspaceUris: [pathToFileURL(workspaceRoot).href],
    });
    await writeJson(join(coordSys, 'swarm', 'members.json'), {
      title: 'Containment Audit Swarm',
      members: {
        'valid-worker': {
          conversation_id: 'valid-worker',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          killed: false,
        },
        'symlink-file-worker': {
          conversation_id: 'symlink-file-worker',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          killed: false,
        },
        'symlink-dir-worker': {
          conversation_id: 'symlink-dir-worker',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          killed: false,
        },
        'hardlink-worker': {
          conversation_id: 'hardlink-worker',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          killed: false,
        },
        'traversal-worker': {
          conversation_id: '../../outside',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          killed: false,
        },
      },
    });

    // Valid regular transcript
    await writeJsonl(
      join(brainRoot, 'valid-worker', '.system_generated', 'logs', 'transcript.jsonl'),
      [{ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: 'Safe output only.' }],
    );

    // Symlinked transcript file
    await mkdir(join(brainRoot, 'symlink-file-worker', '.system_generated', 'logs'), {
      recursive: true,
    });
    await symlink(
      join(outsideDir, 'secret-transcript.jsonl'),
      join(brainRoot, 'symlink-file-worker', '.system_generated', 'logs', 'transcript.jsonl'),
    );

    // Symlinked logs directory
    await mkdir(join(brainRoot, 'symlink-dir-worker', '.system_generated'), { recursive: true });
    await symlink(
      outsideDir,
      join(brainRoot, 'symlink-dir-worker', '.system_generated', 'logs'),
    );

    // Hardlinked transcript file
    await mkdir(join(brainRoot, 'hardlink-worker', '.system_generated', 'logs'), {
      recursive: true,
    });
    await link(
      join(outsideDir, 'hardlinked-source.jsonl'),
      join(brainRoot, 'hardlink-worker', '.system_generated', 'logs', 'transcript.jsonl'),
    );

    // Verify every openSync uses O_NOFOLLOW | O_NONBLOCK on POSIX
    const observedFlags: number[] = [];
    const originalOpen = fs.openSync;
    fs.openSync = ((pathArg: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
      if (typeof flags === 'number') observedFlags.push(flags);
      return originalOpen(pathArg, flags, mode);
    }) as typeof fs.openSync;
    syncBuiltinESMExports();

    let snapshot;
    try {
      const registry = new LiveExecutionRegistry({
        liveTraceEnabled: true,
        adapters: [new AgyLiveExecutionAdapter({ brainRoot })],
      });
      snapshot = await registry.observe({
        workspaceId: 'wb-safe',
        workspaceRoot,
      });
    } finally {
      fs.openSync = originalOpen;
      syncBuiltinESMExports();
    }

    assert.equal(snapshot.state, 'available');
    const serialized = JSON.stringify(snapshot);
    assert.ok(!serialized.includes(outsideCanary), 'symlink canary must never appear in snapshot');
    assert.ok(!serialized.includes(hardlinkCanary), 'hardlink canary must never appear in snapshot');

    if (process.platform !== 'win32') {
      const requiredMask = fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
      assert.ok(observedFlags.length > 0, 'expected contained file opens');
      for (const flags of observedFlags) {
        assert.equal(
          flags & requiredMask,
          requiredMask,
          'every openSync must pass O_NOFOLLOW | O_NONBLOCK',
        );
      }
    }

    const validWorker = snapshot.workers.find((w) => w.name === 'valid-worker');
    assert.equal(validWorker?.latestOutput, 'Safe output only.');

    const symlinkWorker = snapshot.workers.find((w) => w.name === 'symlink-file-worker');
    assert.deepEqual(symlinkWorker?.steps, []);
    assert.ok(symlinkWorker?.diagnostics.some((d) => d.includes('SYMLINK_REJECTED')));

    const symlinkDirWorker = snapshot.workers.find((w) => w.name === 'symlink-dir-worker');
    assert.deepEqual(symlinkDirWorker?.steps, []);
    assert.ok(symlinkDirWorker?.diagnostics.some((d) => d.includes('SYMLINK_REJECTED')));

    const hardlinkWorker = snapshot.workers.find((w) => w.name === 'hardlink-worker');
    assert.deepEqual(hardlinkWorker?.steps, []);
    assert.ok(hardlinkWorker?.diagnostics.some((d) => d.includes('HARDLINK_REJECTED')));

    const traversalWorker = snapshot.workers.find((w) => w.name === 'traversal-worker');
    assert.deepEqual(traversalWorker?.steps, []);
    assert.ok(traversalWorker?.diagnostics.some((d) => d.includes('unsafe')));
  } finally {
    await rm(brainRoot, { recursive: true, force: true });
    await rm(outsideDir, { recursive: true, force: true });
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('O_NOFOLLOW rejects a symlink swap race right before openSync', { skip: process.platform === 'win32' }, async () => {
  const brainRoot = await createTempDir('wb-agy-race-');
  const outsideDir = await createTempDir('wb-agy-race-out-');
  const workspaceRoot = await createTempDir('wb-ws-race-');

  try {
    const canary = 'RACED_SYMLINK_CANARY_NEVER_READ';
    const outsideTarget = join(outsideDir, 'raced-outside.jsonl');
    await writeFile(
      outsideTarget,
      JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: canary }) + '\n',
    );

    const coordSys = join(brainRoot, 'conv-race', '.system_generated');
    await writeJson(join(coordSys, 'subagents', 'race-worker.json'), {
      conversationId: 'race-worker',
      subagentDescriptor: { typeName: 'worker', role: 'Race Worker' },
      state: 'SUBAGENT_STATE_ALIVE',
      workspaceUris: [pathToFileURL(workspaceRoot).href],
    });
    const transcriptPath = join(
      brainRoot,
      'race-worker',
      '.system_generated',
      'logs',
      'transcript.jsonl',
    );
    await writeJsonl(transcriptPath, [
      { step_index: 0, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: 'initial' },
    ]);

    const originalOpen = fs.openSync;
    let swapped = false;
    fs.openSync = ((pathArg: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
      if (String(pathArg) === transcriptPath && !swapped) {
        swapped = true;
        fs.unlinkSync(transcriptPath);
        fs.symlinkSync(outsideTarget, transcriptPath);
      }
      return originalOpen(pathArg, flags, mode);
    }) as typeof fs.openSync;
    syncBuiltinESMExports();

    try {
      const adapter = new AgyLiveExecutionAdapter({ brainRoot });
      const snapshot = await adapter.readSnapshot({
        workspaceId: 'wb-race',
        workspaceRoot,
        maxSteps: 10,
      });
      assert.equal(swapped, true);
      assert.equal(snapshot.state, 'available');
      assert.ok(!JSON.stringify(snapshot).includes(canary));
      const worker = snapshot.workers.find((w) => w.conversationId === 'race-worker');
      assert.deepEqual(worker?.steps, []);
      assert.ok(worker?.diagnostics.some((d) => d.includes('SYMLINK_REJECTED')));
    } finally {
      fs.openSync = originalOpen;
      syncBuiltinESMExports();
    }
  } finally {
    await rm(brainRoot, { recursive: true, force: true });
    await rm(outsideDir, { recursive: true, force: true });
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('bounds transcript tail reads to <= 128 KiB and handles oversized or malformed JSONL lines gracefully', async () => {
  const brainRoot = await createTempDir('wb-agy-tail-');
  const workspaceRoot = await createTempDir('wb-ws-tail-');

  try {
    const coordSys = join(brainRoot, 'conv-tail', '.system_generated');
    await writeJson(join(coordSys, 'subagents', 'tail-worker.json'), {
      conversationId: 'tail-worker',
      subagentDescriptor: { typeName: 'worker', role: 'Tail Worker' },
      state: 'SUBAGENT_STATE_ALIVE',
      workspaceUris: [pathToFileURL(workspaceRoot).href],
    });
    await writeJson(join(coordSys, 'subagents', 'giant-line-worker.json'), {
      conversationId: 'giant-line-worker',
      subagentDescriptor: { typeName: 'worker', role: 'Giant Line Worker' },
      state: 'SUBAGENT_STATE_ALIVE',
      workspaceUris: [pathToFileURL(workspaceRoot).href],
    });

    // 1. Build a > 220 KiB transcript with an early canary at byte 0 + malformed lines + valid tail
    const earlyCanary = 'EARLY_BEFORE_128K_TAIL_CANARY';
    const padding = 'p'.repeat(2000);
    const lines: string[] = [
      JSON.stringify({
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        content: earlyCanary,
      }),
    ];
    for (let i = 1; i <= 110; i += 1) {
      lines.push(
        JSON.stringify({
          step_index: i,
          source: 'MODEL',
          type: 'GENERIC',
          status: 'DONE',
          content: `pad-${i}-${padding}`,
        }),
      );
    }
    // Add malformed JSON, non-object JSON, an oversized single JSON line (> 65536 chars), valid tail, and partial trailing line
    lines.push('{broken-json-line');
    lines.push('[1, 2, 3]');
    lines.push(
      JSON.stringify({
        step_index: 111,
        source: 'MODEL',
        type: 'GENERIC',
        status: 'DONE',
        content: 'X'.repeat(70_000),
      }),
    );
    lines.push(
      JSON.stringify({
        step_index: 112,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-21T13:29:00Z',
        thinking: 'Tail reasoning preserved cleanly.',
        content: 'Tail output preserved cleanly.',
      }),
    );
    lines.push('{"step_index": 113, "partial_unflushed": true');

    const tailTranscriptPath = join(
      brainRoot,
      'tail-worker',
      '.system_generated',
      'logs',
      'transcript.jsonl',
    );
    await writeJsonl(tailTranscriptPath, lines);
    const fileSize = fs.statSync(tailTranscriptPath).size;
    assert.ok(fileSize > MAX_TRANSCRIPT_TAIL_BYTES + 64 * 1024);

    // 2. Single 150 KiB line with NO newline
    const giantTranscriptPath = join(
      brainRoot,
      'giant-line-worker',
      '.system_generated',
      'logs',
      'transcript.jsonl',
    );
    await mkdir(join(giantTranscriptPath, '..'), { recursive: true });
    await writeFile(giantTranscriptPath, `{"step_index":0,"content":"${'Z'.repeat(150_000)}"}`, 'utf8');

    // Track bytes read specifically from tailTranscriptPath
    const fdToPath = new Map<number, string>();
    const bytesByPath = new Map<string, number>();
    const originalOpen = fs.openSync;
    const originalRead = fs.readSync;
    fs.openSync = ((pathArg: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
      const fd = originalOpen(pathArg, flags, mode);
      fdToPath.set(fd, String(pathArg));
      return fd;
    }) as typeof fs.openSync;
    fs.readSync = ((fd: number, ...rest: unknown[]) => {
      const n = (originalRead as (f: number, ...r: unknown[]) => number)(fd, ...rest);
      const pathKey = fdToPath.get(fd);
      if (pathKey && n > 0) {
        bytesByPath.set(pathKey, (bytesByPath.get(pathKey) ?? 0) + n);
      }
      return n;
    }) as typeof fs.readSync;
    syncBuiltinESMExports();

    let snapshot;
    try {
      // Requesting a huge maxTailBytes must still be clamped to <= 128 KiB
      const adapter = new AgyLiveExecutionAdapter({
        brainRoot,
        maxTailBytes: 1024 * 1024,
      });
      snapshot = await adapter.readSnapshot({
        workspaceId: 'wb-tail',
        workspaceRoot,
        maxSteps: 10,
      });
    } finally {
      fs.openSync = originalOpen;
      fs.readSync = originalRead;
      syncBuiltinESMExports();
    }

    assert.equal(snapshot.state, 'available');
    assert.equal(snapshot.truncated, true);
    assert.ok(!JSON.stringify(snapshot).includes(earlyCanary));

    const tailBytesRead = bytesByPath.get(tailTranscriptPath) ?? 0;
    assert.ok(tailBytesRead > 0 && tailBytesRead <= MAX_TRANSCRIPT_TAIL_BYTES);
    const giantBytesRead = bytesByPath.get(giantTranscriptPath) ?? 0;
    assert.ok(giantBytesRead > 0 && giantBytesRead <= MAX_TRANSCRIPT_TAIL_BYTES);

    const tailWorker = snapshot.workers.find((w) => w.conversationId === 'tail-worker');
    assert.equal(tailWorker?.truncatedTranscript, true);
    assert.equal(tailWorker?.latestOutput, 'Tail output preserved cleanly.');
    assert.equal(tailWorker?.latestThinking, 'Tail reasoning preserved cleanly.');
    assert.ok(tailWorker?.diagnostics.some((d) => d.includes('malformed')));

    const giantWorker = snapshot.workers.find((w) => w.conversationId === 'giant-line-worker');
    assert.equal(giantWorker?.truncatedTranscript, true);
    assert.deepEqual(giantWorker?.steps, []);
    assert.ok(giantWorker?.diagnostics.some((d) => d.includes('malformed')));
  } finally {
    await rm(brainRoot, { recursive: true, force: true });
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('scrubs all secret classes across thinking CoT, output, tool args, and swarm metadata', async () => {
  const brainRoot = await createTempDir('wb-agy-scrub-');
  const workspaceRoot = await createTempDir('wb-ws-scrub-');

  const syntheticSecrets = [
    'super-secret-bearer-token-987654321',
    'dXNlcjpwYXNzMTIzNDU2',
    'sk-proj-1234567890abcdefghijklmnop',
    'sk-ant-api03-abcdefghijklmnop123456',
    'ghp_1234567890abcdefghij1234567890abcd',
    'github_pat_11ABCDEF1234567890_secretvalue',
    'AIzaSyDummyGoogleApiKey1234567890abcdef',
    'sess_deadbeefcafebabe1234567890',
    'wbgui1.secretpairingpayload987654321',
    'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj',
    'TRUNCATED_PEM_BODY_SECRET_LINE',
    'Hunter2TopSecretPassword',
    'my_secret_client_val_42',
    'db_url_super_pass_99',
  ];

  try {
    const coordSys = join(brainRoot, 'conv-scrub', '.system_generated');
    await writeJson(join(coordSys, 'subagents', 'scrub-worker.json'), {
      conversationId: 'scrub-worker',
      subagentDescriptor: { typeName: 'worker', role: 'Worker with wb_session=sess_deadbeefcafebabe1234567890' },
      state: 'SUBAGENT_STATE_ALIVE',
      workspaceUris: [pathToFileURL(workspaceRoot).href],
    });
    await writeJson(join(coordSys, 'swarm', 'members.json'), {
      title: 'Swarm using sk-proj-1234567890abcdefghijklmnop',
      members: {
        'scrub-worker': {
          conversation_id: 'scrub-worker',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          killed: false,
        },
      },
    });
    await writeJson(join(coordSys, 'swarm', 'plan.json'), {
      tasks: {
        'scrub-worker': 'Verify Authorization: Basic dXNlcjpwYXNzMTIzNDU2 handling',
      },
    });

    const fullPem = [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj',
      '-----END RSA PRIVATE KEY-----',
    ].join('\n');
    const truncatedPem = '-----BEGIN PRIVATE KEY-----\nTRUNCATED_PEM_BODY_SECRET_LINE';

    await writeJsonl(
      join(brainRoot, 'scrub-worker', '.system_generated', 'logs', 'transcript.jsonl'),
      [
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-11-21T13:25:00Z',
          thinking: [
            'Inspecting Authorization: Bearer super-secret-bearer-token-987654321',
            'Found sk-ant-api03-abcdefghijklmnop123456 and ghp_1234567890abcdefghij1234567890abcd',
            'Also AIzaSyDummyGoogleApiKey1234567890abcdef and wbgui1.secretpairingpayload987654321',
            fullPem,
          ].join('\n'),
          content: [
            'Cookie: wb_session=sess_deadbeefcafebabe1234567890; HttpOnly',
            'password=Hunter2TopSecretPassword client_secret="my_secret_client_val_42"',
            'https://admin:db_url_super_pass_99@db.internal.local/prod',
            githubPatLine('github_pat_11ABCDEF1234567890_secretvalue'),
            truncatedPem,
          ].join('\n'),
          tool_calls: [
            {
              name: 'run_command',
              args: {
                CommandLine:
                  'curl -H "Authorization: Bearer super-secret-bearer-token-987654321" -H "Cookie: wb_session=sess_deadbeefcafebabe1234567890"',
              },
            },
          ],
        },
      ],
    );

    const registry = new LiveExecutionRegistry({
      liveTraceEnabled: true,
      adapters: [new AgyLiveExecutionAdapter({ brainRoot })],
    });
    const snapshot = await registry.observe({
      workspaceId: 'wb-scrub',
      workspaceRoot,
    });

    assert.equal(snapshot.state, 'available');
    assert.ok(snapshot.redactedCount >= 10, `expected >= 10 redactions, got ${snapshot.redactedCount}`);
    const serialized = JSON.stringify(snapshot);
    for (const secret of syntheticSecrets) {
      assert.ok(!serialized.includes(secret), `secret leaked into snapshot: ${secret}`);
    }

    // Verify scrubSecrets idempotence and defense-in-depth on custom adapters
    const once = scrubSecrets('Bearer super-secret-bearer-token-987654321 password=Hunter2TopSecretPassword');
    assert.equal(once.redactions, 2);
    const twice = scrubSecrets(once.text);
    assert.equal(twice.text, once.text);
    assert.equal(twice.redactions, 0);

    const customRegistry = new LiveExecutionRegistry({
      liveTraceEnabled: true,
      adapters: [
        {
          id: 'custom-unscrubbed',
          label: 'Custom',
          isAvailable: () => true,
          async readSnapshot(ctx) {
            return {
              state: 'available',
              reason: 'OK',
              adapterId: 'custom-unscrubbed',
              workspaceId: ctx.workspaceId,
              capturedAt: '2026-11-21T13:30:00.000Z',
              workers: [
                {
                  id: 'w1',
                  name: 'w1',
                  kind: 'subagent',
                  role: 'worker',
                  status: 'running',
                  conversationId: 'c1',
                  latestOutput: 'token sk-proj-1234567890abcdefghijklmnop',
                  latestThinking: 'wb_session=sess_deadbeefcafebabe1234567890',
                  steps: [],
                  truncatedTranscript: false,
                  diagnostics: [],
                },
              ],
              redactedCount: 0,
              truncated: false,
              diagnostics: [],
            };
          },
        },
      ],
    });
    const customSnap = await customRegistry.observe({
      workspaceId: 'wb-custom',
      workspaceRoot,
    });
    assert.ok(!JSON.stringify(customSnap).includes('sk-proj-1234567890abcdefghijklmnop'));
    assert.ok(!JSON.stringify(customSnap).includes('sess_deadbeefcafebabe1234567890'));
    assert.equal(customSnap.redactedCount, 2);
  } finally {
    await rm(brainRoot, { recursive: true, force: true });
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

function githubPatLine(token: string): string {
  return `PAT=${token}`;
}

test('malformed swarm/subagent JSON degrades gracefully and standalone transcript fallback reads once', async () => {
  const brainRoot = await createTempDir('wb-agy-degrade-');
  const workspaceRoot = await createTempDir('wb-ws-degrade-');

  try {
    const convSys = join(brainRoot, 'conv-standalone', '.system_generated');
    await mkdir(join(convSys, 'swarm'), { recursive: true });
    await mkdir(join(convSys, 'subagents'), { recursive: true });
    await writeFile(join(convSys, 'swarm', 'members.json'), '{not-valid-json', 'utf8');
    await writeFile(join(convSys, 'subagents', 'broken.json'), '[]', 'utf8');

    const transcriptPath = join(convSys, 'logs', 'transcript.jsonl');
    await writeJsonl(transcriptPath, [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: '2026-11-21T13:20:00Z',
        content: `Inspecting workspace ${workspaceRoot} for task-solo-1`,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-21T13:21:00Z',
        thinking: 'Working on task-solo-1 cleanly.',
        content: 'Standalone response ready.',
      },
    ]);

    let transcriptOpens = 0;
    const originalOpen = fs.openSync;
    fs.openSync = ((pathArg: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
      if (String(pathArg) === transcriptPath) transcriptOpens += 1;
      return originalOpen(pathArg, flags, mode);
    }) as typeof fs.openSync;
    syncBuiltinESMExports();

    let snapshot;
    try {
      const adapter = new AgyLiveExecutionAdapter({ brainRoot });
      snapshot = await adapter.readSnapshot({
        workspaceId: 'wb-degrade',
        workspaceRoot,
        taskId: 'task-solo-1',
        maxSteps: 10,
      });
    } finally {
      fs.openSync = originalOpen;
      syncBuiltinESMExports();
    }

    assert.equal(snapshot.state, 'available');
    assert.equal(transcriptOpens, 1, 'fallback transcript match must not re-open transcript twice');
    assert.equal(snapshot.workers.length, 1);
    assert.equal(snapshot.workers[0].kind, 'coordinator');
    assert.equal(snapshot.workers[0].matchedTaskId, 'task-solo-1');
    assert.equal(snapshot.workers[0].latestOutput, 'Standalone response ready.');
    assert.ok(snapshot.diagnostics.some((d) => d.includes('malformed')));
  } finally {
    await rm(brainRoot, { recursive: true, force: true });
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('liveExecutionQueryParamsSchema enforces closed query validation', () => {
  assert.deepEqual(
    liveExecutionQueryParamsSchema.parse({
      taskId: 'task-gui-agy-live-adapter',
      planId: 'plan-20261121-001',
      maxSteps: 15,
    }),
    {
      taskId: 'task-gui-agy-live-adapter',
      planId: 'plan-20261121-001',
      maxSteps: 15,
    },
  );

  assert.equal(liveExecutionQueryParamsSchema.safeParse({ extra: 'nope' }).success, false);
  assert.equal(liveExecutionQueryParamsSchema.safeParse({ taskId: '../escape' }).success, false);
  assert.equal(liveExecutionQueryParamsSchema.safeParse({ maxSteps: 0 }).success, false);
  assert.equal(liveExecutionQueryParamsSchema.safeParse({ maxSteps: 999 }).success, false);
});

async function createAdmittedWorkspaceConfig(workspaceId: string): Promise<{
  configRoot: string;
  workspaceRoot: string;
  cleanup: () => Promise<void>;
}> {
  const toolkitRoot = await resolveTestToolkitRoot();
  const baseDir = await createTempDir('wb-http-live-ws-');
  const configRoot = join(baseDir, 'config');
  const workspaceRoot = join(baseDir, 'workspace');
  await mkdir(join(configRoot, 'registry'), { recursive: true });
  await mkdir(join(workspaceRoot, '.work-bundle'), { recursive: true });
  await writeFile(
    join(configRoot, 'bootstrap.yaml'),
    stringifyYaml({
      bootstrap_version: 'v1',
      authority: 'canonical',
      work_bundle_root: toolkitRoot,
      project_registry: '$work_bundle_config_root/registry/projects.yaml',
    }),
    'utf8',
  );
  await writeFile(
    join(configRoot, 'registry', 'projects.yaml'),
    stringifyYaml({
      registry_version: 2,
      device_bindings: {
        [workspaceId]: {
          workspace_root: workspaceRoot,
          slug: 'live-test-workspace',
          repositories: {},
        },
      },
      projects: [],
    }),
    'utf8',
  );
  await writeFile(
    join(workspaceRoot, '.work-bundle', 'project.yaml'),
    stringifyYaml({
      metadata_version: 4,
      authority: 'canonical',
      workspace: {
        id: workspaceId,
        slug: 'live-test-workspace',
        mode: 'multi-repository',
      },
      source_repositories: [],
    }),
    'utf8',
  );
  return {
    configRoot,
    workspaceRoot,
    cleanup: () => rm(baseDir, { recursive: true, force: true }),
  };
}

test('GET /api/execution-live/:workspaceId enforces auth, admission, query validation, default grant-disabled, and opt-in scrubbed payload', async () => {
  const workspaceId = 'wb-live-http-001';
  const env = await createAdmittedWorkspaceConfig(workspaceId);
  const brainRoot = await createTempDir('wb-agy-http-brain-');
  const stateDirDisabled = privateFixtureDirectory('wb-live-http-off-');
  const stateDirEnabled = privateFixtureDirectory('wb-live-http-on-');

  try {
    const workerConvId = 'http-worker-conv-1';
    const coordSys = join(brainRoot, 'http-coord-conv', '.system_generated');
    await writeJson(join(coordSys, 'swarm', 'members.json'), {
      title: 'HTTP Live Trace Swarm',
      members: {
        'gui-live-backend': {
          conversation_id: workerConvId,
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          killed: false,
          applied_model: 'gemini-4-neon-high',
        },
      },
    });
    await writeJson(join(coordSys, 'subagents', `${workerConvId}.json`), {
      conversationId: workerConvId,
      subagentDescriptor: { typeName: 'worker', role: 'Swarm Worker (gui-live-backend)' },
      state: 'SUBAGENT_STATE_ALIVE',
      workspaceUris: [pathToFileURL(env.workspaceRoot).href],
    });
    await writeJsonl(join(brainRoot, workerConvId, '.system_generated', 'logs', 'transcript.jsonl'), [
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-21T14:30:00Z',
        thinking: 'Checking task-gui-agy-live-adapter with Bearer secret-http-canary-token-9999',
        content: 'Wired /api/execution-live route with wb_session=sess_http_canary_123456',
      },
    ]);

    // 1. Default createApp (liveTrace omitted -> false):
    const appOff = createApp({
      configRoot: env.configRoot,
      statePath: join(stateDirDisabled, 'gui.sqlite3'),
      presentationStateRoot: join(stateDirDisabled, 'private'),
      liveTraceBrainRoot: brainRoot,
    });
    try {
      await new Promise<void>((done) => appOff.server.listen(0, '127.0.0.1', done));
      const baseOff = 'http://127.0.0.1:' + (appOff.server.address() as { port: number }).port;

      // Unauthenticated -> 401 AUTH_REQUIRED
      const unauth = await fetch(`${baseOff}/api/execution-live/${workspaceId}`);
      assert.equal(unauth.status, 401);
      assert.deepEqual(await unauth.json(), { error: 'AUTH_REQUIRED' });

      appOff.auth.create('alice', 'synthetic-long-password');
      const headers = { Cookie: 'wb_session=' + appOff.auth.login('alice', 'synthetic-long-password') };

      // Unknown workspace -> 404 WORKSPACE_UNAVAILABLE
      const unknown = await fetch(`${baseOff}/api/execution-live/wb-unknown-workspace`, { headers });
      assert.equal(unknown.status, 404);
      assert.deepEqual(await unknown.json(), { error: 'WORKSPACE_UNAVAILABLE' });

      // Invalid query params -> 400 INVALID_ARGUMENTS
      for (const badQuery of ['extra=1', 'taskId=../escape', 'maxSteps=0', 'maxSteps=abc', 'taskId=a&taskId=b']) {
        const badRes = await fetch(`${baseOff}/api/execution-live/${workspaceId}?${badQuery}`, { headers });
        assert.equal(badRes.status, 400, badQuery);
        assert.deepEqual(await badRes.json(), { error: 'INVALID_ARGUMENTS' });
      }

      // Admitted workspace with default liveTrace=false -> 200 grant-disabled with zero brain reads
      const disabledRes = await fetch(
        `${baseOff}/api/execution-live/${workspaceId}?taskId=task-gui-agy-live-adapter`,
        { headers },
      );
      assert.equal(disabledRes.status, 200);
      const disabledBody = await disabledRes.json();
      assert.equal(disabledBody.state, 'grant-disabled');
      assert.equal(disabledBody.reason, 'LIVE_TRACE_GRANT_REQUIRED');
      assert.equal(disabledBody.adapterId, null);
      assert.deepEqual(disabledBody.workers, []);
    } finally {
      await appOff.close();
    }

    // 2. Opt-in createApp({ ..., liveTrace: true }):
    const appOn = createApp({
      configRoot: env.configRoot,
      statePath: join(stateDirEnabled, 'gui.sqlite3'),
      presentationStateRoot: join(stateDirEnabled, 'private'),
      liveTrace: true,
      liveTraceBrainRoot: brainRoot,
    });
    try {
      await new Promise<void>((done) => appOn.server.listen(0, '127.0.0.1', done));
      const baseOn = 'http://127.0.0.1:' + (appOn.server.address() as { port: number }).port;

      appOn.auth.create('alice', 'synthetic-long-password');
      const headers = { Cookie: 'wb_session=' + appOn.auth.login('alice', 'synthetic-long-password') };

      // Unknown workspace still rejected with 404 even when liveTrace=true
      const unknownOn = await fetch(`${baseOn}/api/execution-live/wb-unknown-workspace`, { headers });
      assert.equal(unknownOn.status, 404);

      // Admitted workspace returns bounded, scrubbed live snapshot
      const okRes = await fetch(
        `${baseOn}/api/execution-live/${workspaceId}?taskId=task-gui-agy-live-adapter&maxSteps=5`,
        { headers },
      );
      assert.equal(okRes.status, 200);
      const payload = await okRes.json();
      assert.equal(payload.state, 'available');
      assert.equal(payload.adapterId, AGY_LIVE_ADAPTER_ID);
      assert.equal(payload.swarmTitle, 'HTTP Live Trace Swarm');
      assert.equal(payload.workers.length, 1);
      assert.equal(payload.workers[0].name, 'gui-live-backend');
      assert.equal(payload.workers[0].matchedTaskId, 'task-gui-agy-live-adapter');
      assert.ok(payload.redactedCount >= 2);
      const rawText = JSON.stringify(payload);
      assert.ok(!rawText.includes('secret-http-canary-token-9999'));
      assert.ok(!rawText.includes('sess_http_canary_123456'));
    } finally {
      await appOn.close();
    }
  } finally {
    await env.cleanup();
    await rm(brainRoot, { recursive: true, force: true });
    await rm(stateDirDisabled, { recursive: true, force: true });
    await rm(stateDirEnabled, { recursive: true, force: true });
  }
});
