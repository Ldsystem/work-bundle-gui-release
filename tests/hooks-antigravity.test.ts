import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { refreshMcpSession, registerMcpSession } from '../server/mcp-session.ts';

const hookDir = resolve('hooks/antigravity');
const hooksJsonPath = join(hookDir, 'hooks.json');
const scriptPath = join(hookDir, 'remind-presentation.mjs');

const isolatedEnvRoot = mkdtempSync(join(tmpdir(), 'wb-hook-isolated-'));
const defaultEnabledSessionsDir = join(isolatedEnvRoot, 'enabled-sessions');
const missingSessionsDir = join(isolatedEnvRoot, 'missing-sessions');
const defaultWbWorkspaceDir = join(isolatedEnvRoot, 'wb-workspace');
const nonWbDir = join(isolatedEnvRoot, 'plain-repo');
mkdirSync(defaultEnabledSessionsDir, { recursive: true });
writeFileSync(
  join(defaultEnabledSessionsDir, `${process.pid}.json`),
  `${JSON.stringify({
    schema_version: 1,
    pid: process.pid,
    host_pid: process.pid,
    grants: { read: true, start: true, present: true, auto_present: true },
  })}\n`,
);
mkdirSync(join(defaultWbWorkspaceDir, '.work-bundle'), { recursive: true });
writeFileSync(join(defaultWbWorkspaceDir, '.work-bundle', 'project.yaml'), 'metadata_version: 4\n');
mkdirSync(join(defaultWbWorkspaceDir, 'nested', 'member'), { recursive: true });
mkdirSync(nonWbDir, { recursive: true });
after(() => rmSync(isolatedEnvRoot, { recursive: true, force: true }));

function runHook(
  stdin: string,
  options: { sessionsDir?: string | null; shellWrap?: boolean } = {},
): { stdout: string; parsed: Record<string, unknown> } {
  const sessionsDir = options.sessionsDir === null ? missingSessionsDir : (options.sessionsDir ?? defaultEnabledSessionsDir);
  const env = { ...process.env, WB_GUI_MCP_SESSIONS_DIR: sessionsDir };
  const stdout = options.shellWrap
    ? process.platform === 'win32'
      ? execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', `"${process.execPath}" "${scriptPath}"`], {
          cwd: hookDir,
          env,
          input: stdin,
          encoding: 'utf8',
          timeout: 5000,
        })
      : execFileSync('/bin/sh', ['-c', `${JSON.stringify(process.execPath)} ${JSON.stringify(scriptPath)}`], {
          cwd: hookDir,
          env,
          input: stdin,
          encoding: 'utf8',
          timeout: 5000,
        })
    : execFileSync(process.execPath, [scriptPath], {
        cwd: hookDir,
        env,
        input: stdin,
        encoding: 'utf8',
        timeout: 5000,
      });
  assert.ok(Buffer.byteLength(stdout, 'utf8') <= 512, `bounded output expected, got ${stdout.length} bytes`);
  const parsed = JSON.parse(stdout) as Record<string, unknown>;
  assert.equal(typeof parsed, 'object');
  assert.notEqual(parsed, null);
  assert.ok(!Array.isArray(parsed));
  return { stdout, parsed };
}

function jsonl(entries: Array<Record<string, unknown>>): string {
  return `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`;
}

function assertContinueReminder(parsed: Record<string, unknown>): void {
  assert.equal(parsed.decision, 'continue');
  const reason = typeof parsed.reason === 'string' ? parsed.reason : '';
  assert.match(reason, /WorkBundle GUI reminder/i);
  assert.match(reason, /wb_gui_present/);
  assert.match(reason, /channelMode:\s*"auto"/);
  assert.match(reason, /wb_gui_ensure_runtime/);
  assert.match(reason, /CHANNEL_NOT_OPEN/);
  assert.match(reason, /\/p\/:channelId\?\.\.\./);
  assert.doesNotMatch(reason, /#wb=/);
  assert.match(reason, /unavailable/i);
  assert.match(reason, /without retrying/i);
  assert.doesNotMatch(reason, /wb_gui_open_presentation_pane|channelMode:\s*"pane"|AUTO_PRESENT_GRANT_REQUIRED|PAGE_HANDLE_REQUIRED/);
}

test('hooks.json follows Antigravity Stop hook schema and references local reminder script', async () => {
  const config = JSON.parse(await readFile(hooksJsonPath, 'utf8')) as Record<string, any>;
  const entry = config['work-bundle-gui-presentation'];
  assert.ok(entry && typeof entry === 'object', 'named hook entry exists');
  assert.equal(entry.enabled, true);
  assert.equal(entry.PostToolUse, undefined);
  assert.equal(entry.PostInvocation, undefined);

  assert.ok(Array.isArray(entry.Stop) && entry.Stop.length === 1);
  assert.deepEqual(entry.Stop[0], {
    type: 'command',
    command: 'node ./remind-presentation.mjs',
    timeout: 5,
  });

  assert.equal((await stat(scriptPath)).isFile(), true);
});

test('remind-presentation.mjs exits 0 with {} on empty, malformed, non-object, oversized, and non-Stop events', () => {
  for (const input of ['', '   \n', '{not-json', '[]', '"text"', '42', 'null', 'x'.repeat(100_000)]) {
    const { parsed } = runHook(input);
    assert.deepEqual(parsed, {});
  }

  for (const hookEventName of ['PostToolUse', 'PostInvocation', 'PreInvocation']) {
    const { parsed } = runHook(
      JSON.stringify({
        hookEventName,
        lastUserInput: 'Finalize the specification and verify the plan',
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'uv run --python 3.13 --script scripts/orch.py set-spec-status --id spec-1 --status qualified' },
        },
      }),
    );
    assert.deepEqual(parsed, {});
  }
});

test('Stop allows stop silently on continuationActive, errors, and non-NO_TOOL_CALL terminations', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wb-hook-stop-guards-'));
  try {
    const transcriptPath = join(dir, 'transcript.jsonl');
    await writeFile(
      transcriptPath,
      jsonl([
        { step_index: 1, type: 'USER_INPUT', content: 'Finish task plan' },
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            {
              name: 'run_command',
              args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py archive-task-plan --id tp-1') },
            },
          ],
        },
      ]),
    );

    const continued = runHook(
      JSON.stringify({
        hookEventName: 'Stop',
        executionNum: 2,
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: true,
        transcriptPath,
      }),
    );
    assert.deepEqual(continued.parsed, { decision: '' });

    const errored = runHook(
      JSON.stringify({
        hookEventName: 'Stop',
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: false,
        error: 'command failed',
        transcriptPath,
      }),
    );
    assert.deepEqual(errored.parsed, { decision: '' });

    for (const terminationReason of ['ERROR', 'USER_CANCELED', 'MAX_INVOCATIONS']) {
      const terminated = runHook(
        JSON.stringify({
          hookEventName: 'Stop',
          terminationReason,
          continuationActive: false,
          transcriptPath,
        }),
      );
      assert.deepEqual(terminated.parsed, { decision: '' });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Stop returns decision: "" on transcript turns with read-only orch.py, prior-turn milestones, or already presented artifacts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wb-hook-quiet-'));
  try {
    const readOnlyTranscript = join(dir, 'readonly.jsonl');
    await writeFile(
      readOnlyTranscript,
      jsonl([
        { step_index: 1, type: 'USER_INPUT', content: 'List plans and finalize summary' },
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py list-plans') } },
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py read-task-plan --id tp-1') } },
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py related --id tp-1') } },
          ],
        },
      ]),
    );
    assert.deepEqual(
      runHook(JSON.stringify({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', continuationActive: false, transcriptPath: readOnlyTranscript })).parsed,
      { decision: '' },
    );

    const priorTurnTranscript = join(dir, 'prior-turn.jsonl');
    await writeFile(
      priorTurnTranscript,
      jsonl([
        { step_index: 1, type: 'USER_INPUT', content: 'Create spec' },
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py write-spec --id spec-1') } },
          ],
        },
        { step_index: 3, type: 'USER_INPUT', content: 'Fix typo in button label' },
        {
          step_index: 4,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'edit_file', args: { Path: JSON.stringify('/repo/src/App.tsx') } },
          ],
        },
      ]),
    );
    assert.deepEqual(
      runHook(JSON.stringify({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', continuationActive: false, transcriptPath: priorTurnTranscript })).parsed,
      { decision: '' },
    );

    const presentedViaMcpTool = join(dir, 'presented-mcp.jsonl');
    await writeFile(
      presentedViaMcpTool,
      jsonl([
        { step_index: 1, type: 'USER_INPUT', content: 'Finalize and archive task plan' },
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py write-task-plan --status completed') } },
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py archive-task-plan --id tp-1') } },
          ],
        },
        {
          step_index: 3,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            {
              name: 'call_mcp_tool',
              args: { ServerName: JSON.stringify('wb_gui'), ToolName: JSON.stringify('wb_gui_present'), Arguments: '{}' },
            },
          ],
        },
      ]),
    );
    assert.deepEqual(
      runHook(JSON.stringify({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', continuationActive: false, transcriptPath: presentedViaMcpTool })).parsed,
      { decision: '' },
    );

    const presentedViaCustomAlias = join(dir, 'presented-custom-alias.jsonl');
    await writeFile(
      presentedViaCustomAlias,
      jsonl([
        { step_index: 1, type: 'USER_INPUT', content: 'Finalize spec' },
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py write-spec --id spec-2') } },
          ],
        },
        {
          step_index: 3,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            {
              name: 'call_mcp_tool',
              args: { ServerName: JSON.stringify('custom-work-bundle-gui'), ToolName: JSON.stringify('wb_gui_present'), Arguments: '{}' },
            },
          ],
        },
      ]),
    );
    assert.deepEqual(
      runHook(JSON.stringify({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', continuationActive: false, transcriptPath: presentedViaCustomAlias })).parsed,
      { decision: '' },
    );

    const symlinkTranscript = join(dir, 'link.jsonl');
    await symlink(priorTurnTranscript, symlinkTranscript);
    assert.deepEqual(
      runHook(
        JSON.stringify({
          hookEventName: 'Stop',
          terminationReason: 'NO_TOOL_CALL',
          continuationActive: false,
          transcriptPath: symlinkTranscript,
          lastUserInput: 'Finalize specification',
        }),
      ).parsed,
      { decision: '' },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Stop returns decision: "continue" on unpresented orchestration milestones in transcriptPath', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wb-hook-continue-'));
  try {
    const milestoneCommands = [
      'uv run --python 3.13 --script scripts/orch.py write-task-plan --status completed',
      'uv run --python 3.13 --script scripts/orch.py archive-task-plan --id task-plan-20261111-0d4e99e2',
      'uv run --python 3.13 --script scripts/orch.py set-spec-status --id spec-20261121-002 --status qualified',
      'uv run --python 3.13 --script scripts/orch.py write-plan --title Demo --purpose P --component gui --content-file p.yaml --source-spec-id spec-1',
      'uv run --python 3.13 --script scripts/orch.py write-agenda --workspace-root . --content-file agenda.yaml',
    ];

    for (let i = 0; i < milestoneCommands.length; i += 1) {
      const p = join(dir, `cmd-${i}.jsonl`);
      await writeFile(
        p,
        jsonl([
          { step_index: 1, type: 'USER_INPUT', content: 'Proceed' },
          {
            step_index: 2,
            type: 'PLANNER_RESPONSE',
            tool_calls: [
              { name: 'run_command', args: { CommandLine: JSON.stringify(milestoneCommands[i]) } },
              { name: 'read_file', args: { Path: JSON.stringify('/Users/example/.gemini/antigravity/mcp/wb_gui/wb_gui_present.json') } },
            ],
          },
        ]),
      );
      const { parsed } = runHook(
        JSON.stringify({
          hookEventName: 'Stop',
          terminationReason: 'NO_TOOL_CALL',
          continuationActive: false,
          transcriptPath: p,
        }),
      );
      assertContinueReminder(parsed);
    }

    const secondMilestoneTranscript = join(dir, 'second-milestone.jsonl');
    await writeFile(
      secondMilestoneTranscript,
      jsonl([
        { step_index: 1, type: 'USER_INPUT', content: 'Update plan then agenda' },
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py write-plan --id plan-1') } },
          ],
        },
        {
          step_index: 3,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'call_mcp_tool', args: { ServerName: JSON.stringify('wb_gui'), ToolName: JSON.stringify('wb_gui_present') } },
          ],
        },
        {
          step_index: 4,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py write-agenda --id ag-1') } },
          ],
        },
      ]),
    );
    const secondRes = runHook(
      JSON.stringify({
        hookEventName: 'Stop',
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: false,
        transcriptPath: secondMilestoneTranscript,
      }),
    );
    assertContinueReminder(secondRes.parsed);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Stop fallback path (no transcriptPath) handles legacy signals and stays quiet on read-only orch.py commands', () => {
  const cases = [
    {
      hookEventName: 'Stop',
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
      cwd: defaultWbWorkspaceDir,
      lastUserInput: 'Please finalize and verify the implementation plan',
    },
    {
      hookEventName: 'Stop',
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
      cwd: join(defaultWbWorkspaceDir, 'nested', 'member'),
      lastUserInput: 'Please finalize and verify the implementation plan',
    },
    {
      hookEventName: 'Stop',
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
      cwd: nonWbDir,
      workspacePaths: [defaultWbWorkspaceDir],
      lastUserInput: 'Please finalize and verify the implementation plan',
    },
    {
      hookEventName: 'Stop',
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
      changedPaths: ['.work-bundle/orchestration/spec/active/spec-20261121-002.spec.yaml'],
    },
    {
      hookEventName: 'Stop',
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
      toolCall: {
        name: 'run_command',
        args: { CommandLine: 'uv run --python 3.13 --script scripts/orch.py set-spec-status --id spec-20261121-002 --status qualified' },
      },
    },
  ];
  for (const payload of cases) {
    assertContinueReminder(runHook(JSON.stringify(payload)).parsed);
  }

  for (const cmd of [
    'uv run --python 3.13 --script scripts/orch.py list-plans',
    'uv run --python 3.13 --script scripts/orch.py list-agendas',
    'uv run --offline --no-project --python 3.13 --script work-bundle-main/scripts/orch.py guide write-phase',
    'uv run --python 3.13 --script scripts/orch.py --workspace-root /tmp guide write-spec',
  ]) {
    const readOnly = runHook(
      JSON.stringify({
        hookEventName: 'Stop',
        terminationReason: 'NO_TOOL_CALL',
        continuationActive: false,
        toolCall: {
          name: 'run_command',
          args: { CommandLine: cmd },
        },
      }),
    );
    assert.deepEqual(readOnly.parsed, { decision: '' });
  }
});

test('Stop ignores orch.py guide commands and suppresses repeat Stop reminders already logged in transcriptPath', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wb-hook-guide-repeat-'));
  try {
    const guideTranscript = join(dir, 'guide.jsonl');
    await writeFile(
      guideTranscript,
      jsonl([
        { step_index: 1, type: 'USER_INPUT', content: 'Inspect phase contract' },
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            {
              name: 'run_command',
              args: {
                CommandLine: JSON.stringify(
                  'uv run --offline --no-project --python 3.13 --script work-bundle-main/scripts/orch.py guide write-phase',
                ),
              },
            },
          ],
        },
      ]),
    );
    assert.deepEqual(
      runHook(JSON.stringify({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', continuationActive: false, transcriptPath: guideTranscript })).parsed,
      { decision: '' },
    );

    const flaggedPhaseTranscript = join(dir, 'flagged-phase.jsonl');
    await writeFile(
      flaggedPhaseTranscript,
      jsonl([
        { step_index: 1, type: 'USER_INPUT', content: 'Write phase' },
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            {
              name: 'run_command',
              args: {
                CommandLine: JSON.stringify(
                  'uv run --python 3.13 --script scripts/orch.py --workspace-root /tmp write-phase --plan-id p1',
                ),
              },
            },
          ],
        },
      ]),
    );
    assertContinueReminder(
      runHook(JSON.stringify({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', continuationActive: false, transcriptPath: flaggedPhaseTranscript })).parsed,
    );

    const alreadyRemindedTranscript = join(dir, 'reminded.jsonl');
    await writeFile(
      alreadyRemindedTranscript,
      jsonl([
        { step_index: 1, type: 'USER_INPUT', content: 'Create plan' },
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py write-plan --id plan-1') } },
          ],
        },
        {
          step_index: 3,
          type: 'SYSTEM_MESSAGE',
          content: `Stop hook blocked termination: ${'WorkBundle GUI reminder: an orchestration milestone occurred without presenting it.'}`,
        },
      ]),
    );
    assert.deepEqual(
      runHook(JSON.stringify({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', transcriptPath: alreadyRemindedTranscript })).parsed,
      { decision: '' },
    );

    const newMilestoneAfterReminder = join(dir, 'reminded-then-new.jsonl');
    await writeFile(
      newMilestoneAfterReminder,
      jsonl([
        { step_index: 1, type: 'USER_INPUT', content: 'Create plan and task' },
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py write-plan --id plan-1') } },
          ],
        },
        {
          step_index: 3,
          type: 'SYSTEM_MESSAGE',
          content: 'Stop hook blocked termination: WorkBundle GUI reminder: an orchestration milestone occurred without presenting it.',
        },
        {
          step_index: 4,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py write-task --id task-1') } },
          ],
        },
      ]),
    );
    assertContinueReminder(
      runHook(JSON.stringify({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', transcriptPath: newMilestoneAfterReminder })).parsed,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Stop fails silently when host-PID auto-present MCP lease is absent, mismatched, stale, or ungranted, and matches 2-hop shell ancestors', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wb-hook-host-lease-'));
  try {
    const milestoneTranscript = join(dir, 'milestone.jsonl');
    await writeFile(
      milestoneTranscript,
      jsonl([
        { step_index: 1, type: 'USER_INPUT', content: 'Finalize spec' },
        {
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'run_command', args: { CommandLine: JSON.stringify('uv run --python 3.13 --script scripts/orch.py set-spec-status --id spec-1 --status qualified') } },
          ],
        },
      ]),
    );
    const stopPayload = JSON.stringify({
      hookEventName: 'Stop',
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
      transcriptPath: milestoneTranscript,
    });

    // Missing/empty sessions dir -> fail silent
    assert.deepEqual(runHook(stopPayload, { sessionsDir: null }).parsed, { decision: '' });
    const emptyDir = join(dir, 'empty');
    mkdirSync(emptyDir);
    assert.deepEqual(runHook(stopPayload, { sessionsDir: emptyDir }).parsed, { decision: '' });

    // Matching host_pid without auto_present -> fail silent
    const ungrantedDir = join(dir, 'ungranted');
    mkdirSync(ungrantedDir);
    await writeFile(
      join(ungrantedDir, `${process.pid}.json`),
      JSON.stringify({ schema_version: 1, pid: process.pid, host_pid: process.pid, grants: { read: true, start: true, present: true, auto_present: false } }),
    );
    assert.deepEqual(runHook(stopPayload, { sessionsDir: ungrantedDir }).parsed, { decision: '' });

    // Different host_pid (e.g. another client running) -> fail silent
    const otherHostDir = join(dir, 'other-host');
    mkdirSync(otherHostDir);
    await writeFile(
      join(otherHostDir, `${process.pid}.json`),
      JSON.stringify({ schema_version: 1, pid: process.pid, host_pid: process.pid + 99999, grants: { read: true, start: true, present: true, auto_present: true } }),
    );
    assert.deepEqual(runHook(stopPayload, { sessionsDir: otherHostDir }).parsed, { decision: '' });

    // Dead PID lease -> fail silent
    const dead = spawnSync(process.execPath, ['-e', ''], { encoding: 'utf8' });
    assert.ok(dead.pid && dead.pid > 0);
    const staleDir = join(dir, 'stale');
    mkdirSync(staleDir);
    await writeFile(
      join(staleDir, `${dead.pid}.json`),
      JSON.stringify({ schema_version: 1, pid: dead.pid, host_pid: process.pid, grants: { read: true, start: true, present: true, auto_present: true } }),
    );
    assert.deepEqual(runHook(stopPayload, { sessionsDir: staleDir }).parsed, { decision: '' });

    // 2-hop shell wrapper (`sh -c` / `cmd /c`) matches grandparent host_pid
    assertContinueReminder(runHook(stopPayload, { shellWrap: true }).parsed);

    // Additive harness metadata written by registerMcpSession/refreshMcpSession stays <= 1024 bytes and preserves hook reminder
    const harnessDir = join(dir, 'with-harness');
    const releaseHarness = registerMcpSession({
      sessionsRoot: harnessDir,
      pid: process.pid,
      hostPid: process.pid,
      grants: { read: true, start: true, present: true, autoPresent: true },
    });
    try {
      assert.equal(
        refreshMcpSession({
          sessionsRoot: harnessDir,
          pid: process.pid,
          hostPid: process.pid,
          grants: { read: true, start: true, present: true, autoPresent: true },
          harness: 'gemini-cli',
        }),
        true,
      );
      const leaseStat = await stat(join(harnessDir, `${process.pid}.json`));
      assert.ok(leaseStat.size <= 1024);
      assertContinueReminder(runHook(stopPayload, { sessionsDir: harnessDir }).parsed);
    } finally {
      releaseHarness();
    }

    // No-transcript prose fallback ignores non-WorkBundle workspaces cleanly
    const nonWbProse = JSON.stringify({
      hookEventName: 'Stop',
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
      cwd: nonWbDir,
      lastUserInput: 'Please finalize and verify the implementation plan',
    });
    assert.deepEqual(runHook(nonWbProse).parsed, { decision: '' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
