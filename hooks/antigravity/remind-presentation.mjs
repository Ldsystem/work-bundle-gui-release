#!/usr/bin/env node
import { closeSync, lstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_STDIN_BYTES = 65536;
const MAX_TRANSCRIPT_TAIL_BYTES = 524288;

export const REMINDER_MESSAGE =
  'WorkBundle GUI reminder: an orchestration milestone occurred without presenting it. Call wb_gui_present with channelMode: "auto" (calling wb_gui_ensure_runtime first if RUNTIME_UNAVAILABLE; if CHANNEL_NOT_OPEN, open data.url /p/:channelId#wb=... in the side-browser or system browser and let sign-in redirect). If unavailable, conclude briefly without retrying.';

const ORCH_MILESTONE_SUBCOMMANDS = new Set([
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
]);

const ORCH_GLOBAL_VALUE_FLAGS = new Set([
  '--project-root',
  '--workspace-root',
  '--config-root',
  '--workspace-id',
  '--execution-id',
  '--repository-id',
  '--execution-runtime-root',
]);

function tokenizeShellSegment(segment) {
  const tokens = [];
  let current = '';
  let quote = '';
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (quote) {
      if (ch === quote) {
        quote = '';
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current) {
    tokens.push(current);
  }
  return tokens;
}

function hasOrchMilestoneCommand(text) {
  if (typeof text !== 'string' || !text.includes('orch.py')) {
    return false;
  }
  for (const segment of text.split(/(?:&&|\|\||[;\n|])/)) {
    const tokens = tokenizeShellSegment(segment);
    for (let i = 0; i < tokens.length; i += 1) {
      const normalized = tokens[i].replace(/\\/g, '/').toLowerCase();
      if (normalized !== 'orch.py' && !normalized.endsWith('/orch.py')) {
        continue;
      }
      let j = i + 1;
      while (j < tokens.length) {
        const tok = tokens[j];
        if (!tok.startsWith('-')) {
          if (ORCH_MILESTONE_SUBCOMMANDS.has(tok.toLowerCase())) {
            return true;
          }
          break;
        }
        const eqIdx = tok.indexOf('=');
        const flagName = (eqIdx >= 0 ? tok.slice(0, eqIdx) : tok).toLowerCase();
        j += eqIdx < 0 && ORCH_GLOBAL_VALUE_FLAGS.has(flagName) ? 2 : 1;
      }
    }
  }
  return false;
}

const ORCHESTRATION_PATH_PATTERN =
  /\.work-bundle[\\/]orchestration[\\/](?:specs?|outlines?|plans?|task-plans?|agendas?|sprints?|reviews?|handoffs?|results?|docs)[\\/]/i;

const PROSE_MILESTONE_PATTERN =
  /\b(?:create|created|settle|settled|verify|verified|finalize|finalized|approve|approved|complete|completed)\b[^\n]{0,40}\b(?:spec|specification|outline|plan|agenda|sprint|phase|task|review|milestone)\b/i;

const PRESENTATION_TOOL_PATTERN = /(?:^|_)wb_gui_present$/;
const EXACT_PRESENTATION_TOOL_PATTERN = /^wb_gui_present$/;
const FILE_WRITE_TOOLS = new Set([
  'write_file',
  'edit_file',
  'replace_file_content',
  'multi_replace_file_content',
]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function unwrapArgString(value) {
  if (typeof value !== 'string') {
    return '';
  }
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'string') {
        return parsed;
      }
    } catch {
      // Fall through to raw string value
    }
  }
  return value;
}

function isPresentationToolCall(toolName, args) {
  if (PRESENTATION_TOOL_PATTERN.test(toolName)) {
    return true;
  }
  if (toolName === 'call_mcp_tool') {
    const serverName = unwrapArgString(args.ServerName).trim().toLowerCase();
    const mcpToolName = unwrapArgString(args.ToolName).trim();
    return serverName === 'wb_gui' && EXACT_PRESENTATION_TOOL_PATTERN.test(mcpToolName);
  }
  return false;
}

function isMilestoneToolCall(toolName, args) {
  if (toolName === 'run_command') {
    const cmd = unwrapArgString(args.CommandLine ?? args.command);
    return hasOrchMilestoneCommand(cmd);
  }
  if (FILE_WRITE_TOOLS.has(toolName)) {
    const targetPath = unwrapArgString(args.Path ?? args.TargetFile ?? args.path);
    return targetPath !== '' && ORCHESTRATION_PATH_PATTERN.test(targetPath);
  }
  return false;
}

function readTranscriptTail(transcriptPath) {
  let fd;
  try {
    const stat = lstatSync(transcriptPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0) {
      return [];
    }
    const readSize = Math.min(stat.size, MAX_TRANSCRIPT_TAIL_BYTES);
    const offset = stat.size - readSize;
    const buffer = Buffer.allocUnsafe(readSize);
    fd = openSync(transcriptPath, 'r');
    let bytesReadTotal = 0;
    while (bytesReadTotal < readSize) {
      const n = readSync(fd, buffer, bytesReadTotal, readSize - bytesReadTotal, offset + bytesReadTotal);
      if (n <= 0) {
        break;
      }
      bytesReadTotal += n;
    }
    let text = buffer.subarray(0, bytesReadTotal).toString('utf8');
    if (offset > 0) {
      const firstNewline = text.indexOf('\n');
      if (firstNewline === -1) {
        return [];
      }
      text = text.slice(firstNewline + 1);
    }
    const entries = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      try {
        const entry = JSON.parse(trimmed);
        if (isPlainObject(entry)) {
          entries.push(entry);
        }
      } catch {
        // Ignore malformed lines safely
      }
    }
    return entries;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close error
      }
    }
  }
}

function hasUnpresentedMilestoneInTranscript(transcriptPath) {
  const entries = readTranscriptTail(transcriptPath);
  if (!entries || entries.length === 0) {
    return false;
  }
  let lastUserInputIdx = -1;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (entries[i]?.type === 'USER_INPUT') {
      lastUserInputIdx = i;
      break;
    }
  }
  let opSeq = 0;
  let lastMilestoneSeq = -1;
  let lastPresentSeq = -1;
  let lastReminderSeq = -1;
  for (let i = lastUserInputIdx + 1; i < entries.length; i += 1) {
    if (
      entries[i]?.type === 'SYSTEM_MESSAGE' &&
      typeof entries[i]?.content === 'string' &&
      entries[i].content.includes('WorkBundle GUI reminder:')
    ) {
      lastReminderSeq = opSeq;
      opSeq += 1;
      continue;
    }
    const toolCalls = entries[i]?.tool_calls;
    if (!Array.isArray(toolCalls)) {
      continue;
    }
    for (const toolCall of toolCalls) {
      if (!isPlainObject(toolCall)) {
        continue;
      }
      const toolName = typeof toolCall.name === 'string' ? toolCall.name : '';
      const args = isPlainObject(toolCall.args) ? toolCall.args : {};
      if (isPresentationToolCall(toolName, args)) {
        lastPresentSeq = opSeq;
      }
      if (isMilestoneToolCall(toolName, args)) {
        lastMilestoneSeq = opSeq;
      }
      opSeq += 1;
    }
  }
  return (
    lastMilestoneSeq >= 0 &&
    lastPresentSeq < lastMilestoneSeq &&
    lastReminderSeq < lastMilestoneSeq
  );
}

function collectSignalText(payload) {
  const parts = [];
  if (typeof payload.lastUserInput === 'string') {
    parts.push(payload.lastUserInput);
  }
  if (isPlainObject(payload.toolCall) && isPlainObject(payload.toolCall.args)) {
    const cmd = unwrapArgString(payload.toolCall.args.CommandLine ?? payload.toolCall.args.command);
    if (cmd) {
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
  const eventName = typeof payload.hookEventName === 'string' ? payload.hookEventName : '';
  if (eventName !== 'Stop') {
    return {};
  }
  if (payload.continuationActive === true) {
    return { decision: '' };
  }
  if (typeof payload.error === 'string' && payload.error.trim() !== '') {
    return { decision: '' };
  }
  if (
    typeof payload.terminationReason === 'string' &&
    payload.terminationReason !== '' &&
    payload.terminationReason !== 'NO_TOOL_CALL'
  ) {
    return { decision: '' };
  }

  if (typeof payload.transcriptPath === 'string' && payload.transcriptPath.trim() !== '') {
    return hasUnpresentedMilestoneInTranscript(payload.transcriptPath.trim())
      ? { decision: 'continue', reason: REMINDER_MESSAGE }
      : { decision: '' };
  }

  const signal = collectSignalText(payload);
  if (
    !signal ||
    (!hasOrchMilestoneCommand(signal) &&
      !ORCHESTRATION_PATH_PATTERN.test(signal) &&
      !PROSE_MILESTONE_PATTERN.test(signal))
  ) {
    return { decision: '' };
  }
  return { decision: 'continue', reason: REMINDER_MESSAGE };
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
