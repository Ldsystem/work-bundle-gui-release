import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const hookDir = resolve('hooks/antigravity');
const hooksJsonPath = join(hookDir, 'hooks.json');
const scriptPath = join(hookDir, 'remind-presentation.mjs');

function runHook(stdin: string): { stdout: string; parsed: Record<string, unknown> } {
  const stdout = execFileSync(process.execPath, [scriptPath], {
    cwd: hookDir,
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

test('hooks.json follows Antigravity hook schema and references local reminder script', async () => {
  const config = JSON.parse(await readFile(hooksJsonPath, 'utf8')) as Record<string, any>;
  const entry = config['work-bundle-gui-presentation'];
  assert.ok(entry && typeof entry === 'object', 'named hook entry exists');
  assert.equal(entry.enabled, true);

  assert.ok(Array.isArray(entry.PostToolUse) && entry.PostToolUse.length === 1);
  assert.equal(entry.PostToolUse[0].matcher, 'run_command');
  assert.ok(Array.isArray(entry.PostToolUse[0].hooks) && entry.PostToolUse[0].hooks.length === 1);
  assert.deepEqual(entry.PostToolUse[0].hooks[0], {
    type: 'command',
    command: 'node ./remind-presentation.mjs',
    timeout: 5,
  });

  assert.ok(Array.isArray(entry.PostInvocation) && entry.PostInvocation.length === 1);
  assert.deepEqual(entry.PostInvocation[0], {
    type: 'command',
    command: 'node ./remind-presentation.mjs',
    timeout: 5,
  });

  assert.equal((await stat(scriptPath)).isFile(), true);
});

test('remind-presentation.mjs exits 0 with {} on empty, malformed, non-object, and oversized stdin', () => {
  for (const input of ['', '   \n', '{not-json', '[]', '"text"', '42', 'null', 'x'.repeat(100_000)]) {
    const { parsed } = runHook(input);
    assert.deepEqual(parsed, {});
  }
});

test('PostToolUse always returns {} non-blockingly per Antigravity contract', () => {
  const { parsed } = runHook(
    JSON.stringify({
      hookEventName: 'PostToolUse',
      toolCall: {
        id: 'toolu_01',
        name: 'run_command',
        args: { CommandLine: 'uv run --python 3.13 --script scripts/orch.py set-spec-status --id spec-20261121-002 --status qualified' },
      },
      stepIdx: 4,
    }),
  );
  assert.deepEqual(parsed, {});
});

test('PostInvocation returns {} on ordinary non-milestone turns or errored turns', () => {
  const ordinary = runHook(
    JSON.stringify({
      hookEventName: 'PostInvocation',
      invocationNum: 2,
      lastUserInput: 'Fix the typo in src/App.tsx',
    }),
  );
  assert.deepEqual(ordinary.parsed, {});

  const errored = runHook(
    JSON.stringify({
      hookEventName: 'PostInvocation',
      invocationNum: 3,
      lastUserInput: 'Settle the specification and verify the plan',
      error: 'command failed',
    }),
  );
  assert.deepEqual(errored.parsed, {});
});

test('PostInvocation emits a concise non-blocking reminder on orchestration milestones', () => {
  const cases = [
    {
      hookEventName: 'PostInvocation',
      invocationNum: 5,
      lastUserInput: 'Please finalize and verify the implementation plan',
    },
    {
      hookEventName: 'PostInvocation',
      invocationNum: 6,
      changedPaths: ['.work-bundle/orchestration/spec/active/spec-20261121-002.spec.yaml'],
    },
    {
      hookEventName: 'PostInvocation',
      invocationNum: 7,
      changedPaths: ['.work-bundle/orchestration/reviews/rev-001.yaml'],
    },
    {
      hookEventName: 'PostInvocation',
      invocationNum: 8,
      changedPaths: ['.work-bundle/orchestration/handoffs/hand-001.yaml'],
    },
    {
      hookEventName: 'PostInvocation',
      invocationNum: 9,
      changedPaths: ['.work-bundle/orchestration/outlines/out-001.yaml'],
    },
    {
      hookEventName: 'PostInvocation',
      invocationNum: 10,
      changedPaths: ['.work-bundle/orchestration/task-plans/tp-001.yaml'],
    },
    {
      hookEventName: 'PostInvocation',
      invocationNum: 11,
      toolCall: {
        name: 'run_command',
        args: { CommandLine: 'uv run --python 3.13 --script scripts/orch.py set-spec-status --id spec-20261121-002 --status qualified' },
      },
    },
    {
      hookEventName: 'PostInvocation',
      invocationNum: 12,
      toolCall: {
        name: 'run_command',
        args: { CommandLine: 'uv run --python 3.13 --script scripts/orch.py write-plan --title Demo --purpose P --component gui --content-file p.yaml --source-spec-id spec-1' },
      },
    },
    {
      hookEventName: 'PostInvocation',
      invocationNum: 13,
      toolCall: {
        name: 'run_command',
        args: { CommandLine: 'uv run --python 3.13 --script scripts/orch.py write-accepted-task-result --id acc-1 --plan-id plan-1 --task-id t-1 --content-file a.yaml' },
      },
    },
    {
      hookEventName: 'PostInvocation',
      invocationNum: 14,
      toolCall: {
        name: 'run_command',
        args: { CommandLine: 'uv run --python 3.13 --script scripts/orch.py finalize-reviewed-plan --plan-id plan-1 --final-review-id fwr-1' },
      },
    },
    {
      hookEventName: 'PostInvocation',
      invocationNum: 15,
      toolCall: {
        name: 'run_command',
        args: { CommandLine: 'uv run --python 3.13 --script scripts/orch.py write-agenda --workspace-root . --content-file agenda.yaml' },
      },
    },
    {
      hookEventName: 'PostInvocation',
      invocationNum: 16,
      changedPaths: ['.work-bundle/orchestration/agenda/active/agenda-20261121-da569193531d.agenda.yaml'],
    },
  ];

  for (const payload of cases) {
    const { parsed } = runHook(JSON.stringify(payload));
    assert.equal(parsed.terminationBehavior, undefined);
    const steps = parsed.injectSteps as Array<{ systemMessage?: { systemMessage?: string } }>;
    assert.ok(Array.isArray(steps) && steps.length === 1, `expected reminder for ${JSON.stringify(payload)}`);
    const message = steps[0]?.systemMessage?.systemMessage ?? '';
    assert.match(message, /WorkBundle GUI reminder/i);
    assert.match(message, /\/p\/:channelId/);
    assert.match(message, /aux_pane/);
    assert.match(message, /unavailable/i);
  }
});

test('PostInvocation stays quiet on read-only orch.py commands', () => {
  for (const cmd of [
    'uv run --python 3.13 --script scripts/orch.py list-plans',
    'uv run --python 3.13 --script scripts/orch.py list-agendas',
  ]) {
    const readOnly = runHook(
      JSON.stringify({
        hookEventName: 'PostInvocation',
        invocationNum: 17,
        toolCall: {
          name: 'run_command',
          args: { CommandLine: cmd },
        },
      }),
    );
    assert.deepEqual(readOnly.parsed, {});
  }
});
