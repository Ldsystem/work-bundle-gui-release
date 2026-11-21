#!/usr/bin/env node
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_STDIN_BYTES = 65536;

export const REMINDER_MESSAGE =
  'WorkBundle GUI reminder: if an orchestration spec, plan, agenda, or task milestone was just created or settled and wb_gui presentation is available, present the resolved artifact via MCP App aux_pane or /p/:channelId auto-channel. Skip silently if GUI is unavailable.';

const ORCH_MILESTONE_SUBCOMMANDS = [
  'write-spec',
  'set-spec-status',
  'write-outline',
  'set-outline-status',
  'settle-lightweight-stage',
  'finalize-outline',
  'write-plan',
  'set-plan-status',
  'write-phase',
  'write-task',
  'amend-task',
  'write-task-plan',
  'archive-task-plan',
  'write-agenda',
  'write-sprint',
  'write-executor-result',
  'transition-executor-result',
  'write-implementation-review',
  'write-accepted-task-result',
  'write-final-workflow-review',
  'finalize-reviewed-plan',
].join('|');

const MILESTONE_PATTERNS = [
  new RegExp(`(?:^|[\\s/\\\\])orch\\.py\\b[^\\n]{0,120}\\b(?:${ORCH_MILESTONE_SUBCOMMANDS})\\b`, 'i'),
  /\.work-bundle\/orchestration\/(?:specs?|outlines?|plans?|task-plans?|agendas?|sprints?|reviews?|handoffs?|results?|docs)\//i,
  /\b(?:create|created|settle|settled|verify|verified|finalize|finalized|approve|approved|complete|completed)\b[^\n]{0,40}\b(?:spec|specification|outline|plan|agenda|sprint|phase|task|review|milestone)\b/i,
];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function collectSignalText(payload) {
  const parts = [];
  if (typeof payload.lastUserInput === 'string') {
    parts.push(payload.lastUserInput);
  }
  if (isPlainObject(payload.toolCall) && isPlainObject(payload.toolCall.args)) {
    const cmd = payload.toolCall.args.CommandLine ?? payload.toolCall.args.command;
    if (typeof cmd === 'string') {
      parts.push(cmd);
    }
  }
  if (Array.isArray(payload.changedPaths)) {
    for (const item of payload.changedPaths.slice(0, 32)) {
      if (typeof item === 'string') {
        parts.push(item);
      }
    }
  }
  return parts.join('\n').slice(0, 4096);
}

export function buildHookResponse(rawInput) {
  if (typeof rawInput !== 'string' || rawInput.trim() === '') {
    return {};
  }
  let payload;
  try {
    payload = JSON.parse(rawInput);
  } catch {
    return {};
  }
  if (!isPlainObject(payload)) {
    return {};
  }
  if (typeof payload.error === 'string' && payload.error.trim() !== '') {
    return {};
  }
  const eventName = typeof payload.hookEventName === 'string' ? payload.hookEventName : '';
  if (eventName !== 'PostInvocation') {
    return {};
  }
  const signal = collectSignalText(payload);
  if (!signal || !MILESTONE_PATTERNS.some((pattern) => pattern.test(signal))) {
    return {};
  }
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: REMINDER_MESSAGE,
        },
      },
    ],
  };
}

async function readBoundedStdin() {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    const remaining = MAX_STDIN_BYTES - totalBytes;
    if (remaining <= 0) {
      break;
    }
    chunks.push(buffer.length > remaining ? buffer.subarray(0, remaining) : buffer);
    totalBytes += Math.min(buffer.length, remaining);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
  try {
    const raw = await readBoundedStdin();
    const response = buildHookResponse(raw);
    process.stdout.write(`${JSON.stringify(response)}\n`);
  } catch {
    process.stdout.write('{}\n');
  }
  process.exitCode = 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main();
}
