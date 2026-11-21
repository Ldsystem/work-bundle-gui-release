import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type LiveExecutionSnapshot,
  type LiveExecutionStep,
  type LiveExecutionToolCall,
  type LiveExecutionWorker,
  type LiveWorkerStatus,
  MAX_TEXT_FIELD_CHARS,
  MAX_TOOL_ARG_SUMMARY_CHARS,
  MAX_TOOL_CALLS_PER_STEP,
  MAX_WORKERS_PER_SNAPSHOT,
  clampMaxSteps,
  clampTailBytes,
} from '../../shared/live-execution.ts';
import {
  type LiveExecutionAdapter,
  type LiveExecutionAdapterContext,
  scrubSecrets,
  unavailableLiveExecutionSnapshot,
} from '../live-execution.ts';

export const AGY_LIVE_ADAPTER_ID = 'antigravity' as const;
export const AGY_LIVE_ADAPTER_LABEL = 'Antigravity Live Runtime' as const;

const MAX_METADATA_FILE_BYTES = 256 * 1024;
const MAX_JSONL_LINE_CHARS = 65_536;
const DEFAULT_MAX_CONVERSATIONS_SCANNED = 64;
const MAX_CONVERSATIONS_LIMIT = 128;
const MAX_SUBAGENT_FILES = 64;

export interface AgyLiveAdapterOptions {
  /** Direct override for the Antigravity `brain` root directory (useful for tests). */
  brainRoot?: string;
  /** Override for the Antigravity root directory (`<agyRoot>/brain`). */
  agyRoot?: string;
  /** Bounded tail read limit in bytes for JSONL files (clamped to <= 128 KiB). */
  maxTailBytes?: number;
  /** Bounded cap on conversation directories inspected per read. */
  maxConversationsScanned?: number;
  clock?: () => number;
}

export function defaultAntigravityBrainRoot(): string {
  return join(homedir(), '.gemini', 'antigravity', 'brain');
}

type ContainmentErrorCode =
  | 'NOT_FOUND'
  | 'SYMLINK_REJECTED'
  | 'HARDLINK_REJECTED'
  | 'PATH_ESCAPED'
  | 'NON_REGULAR_FILE'
  | 'NON_DIRECTORY'
  | 'INVALID_SEGMENT'
  | 'SIZE_LIMIT_EXCEEDED'
  | 'MALFORMED_JSON'
  | 'IO_ERROR';

type ReadResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: ContainmentErrorCode };

interface JsonlTailData {
  records: Record<string, unknown>[];
  truncated: boolean;
  malformedCount: number;
  bytesRead: number;
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === code;
}

function isValidSegment(segment: string): boolean {
  if (!segment || segment.length > 256) return false;
  if (segment === '.' || segment === '..') return false;
  if (segment.includes('/') || segment.includes('\\')) return false;
  if (/[\x00-\x1f\x7f]/.test(segment)) return false;
  return true;
}

function isContainedPath(canonicalBase: string, candidate: string): boolean {
  const rel = relative(canonicalBase, candidate);
  if (!rel) return true;
  if (isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${sep}`);
}

function resolveSafeBrainRoot(brainRoot: string): ReadResult<string> {
  let stat;
  try {
    stat = lstatSync(brainRoot);
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return { ok: false, code: 'NOT_FOUND' };
    return { ok: false, code: 'IO_ERROR' };
  }
  if (stat.isSymbolicLink()) return { ok: false, code: 'SYMLINK_REJECTED' };
  if (!stat.isDirectory()) return { ok: false, code: 'NON_DIRECTORY' };
  try {
    return { ok: true, value: realpathSync(brainRoot) };
  } catch {
    return { ok: false, code: 'IO_ERROR' };
  }
}

function walkContainedDirectory(
  canonicalBase: string,
  segments: readonly string[],
): ReadResult<string> {
  let current = canonicalBase;
  for (const segment of segments) {
    if (!isValidSegment(segment)) return { ok: false, code: 'INVALID_SEGMENT' };
    current = resolve(current, segment);
    if (!isContainedPath(canonicalBase, current)) return { ok: false, code: 'PATH_ESCAPED' };
    let stat;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return { ok: false, code: 'NOT_FOUND' };
      return { ok: false, code: 'IO_ERROR' };
    }
    if (stat.isSymbolicLink()) return { ok: false, code: 'SYMLINK_REJECTED' };
    if (!stat.isDirectory()) return { ok: false, code: 'NON_DIRECTORY' };
    let actual: string;
    try {
      actual = realpathSync(current);
    } catch {
      return { ok: false, code: 'IO_ERROR' };
    }
    if (actual !== current || !isContainedPath(canonicalBase, actual)) {
      return { ok: false, code: 'PATH_ESCAPED' };
    }
  }
  return { ok: true, value: current };
}

function openContainedRegularFile(
  canonicalBase: string,
  segments: readonly string[],
): ReadResult<{ fd: number; size: number }> {
  if (segments.length === 0) return { ok: false, code: 'INVALID_SEGMENT' };
  const fileName = segments[segments.length - 1];
  if (!isValidSegment(fileName)) return { ok: false, code: 'INVALID_SEGMENT' };

  const parent = walkContainedDirectory(canonicalBase, segments.slice(0, -1));
  if (!parent.ok) return parent;

  const target = resolve(parent.value, fileName);
  if (!isContainedPath(canonicalBase, target)) return { ok: false, code: 'PATH_ESCAPED' };

  let expected;
  try {
    expected = lstatSync(target);
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return { ok: false, code: 'NOT_FOUND' };
    return { ok: false, code: 'IO_ERROR' };
  }
  if (expected.isSymbolicLink()) return { ok: false, code: 'SYMLINK_REJECTED' };
  if (!expected.isFile()) return { ok: false, code: 'NON_REGULAR_FILE' };
  if (expected.nlink !== 1) return { ok: false, code: 'HARDLINK_REJECTED' };

  let actual: string;
  try {
    actual = realpathSync(target);
  } catch {
    return { ok: false, code: 'IO_ERROR' };
  }
  if (actual !== target || !isContainedPath(canonicalBase, actual)) {
    return { ok: false, code: 'PATH_ESCAPED' };
  }

  const openFlags =
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  let fd: number;
  try {
    fd = openSync(target, openFlags);
  } catch (error) {
    if (isErrno(error, 'ELOOP')) return { ok: false, code: 'SYMLINK_REJECTED' };
    if (isErrno(error, 'ENOENT')) return { ok: false, code: 'NOT_FOUND' };
    return { ok: false, code: 'IO_ERROR' };
  }

  try {
    const opened = fstatSync(fd);
    if (!opened.isFile()) {
      closeSync(fd);
      return { ok: false, code: 'NON_REGULAR_FILE' };
    }
    if (opened.nlink !== 1) {
      closeSync(fd);
      return { ok: false, code: 'HARDLINK_REJECTED' };
    }
    if (opened.dev !== expected.dev || opened.ino !== expected.ino) {
      closeSync(fd);
      return { ok: false, code: 'PATH_ESCAPED' };
    }
    return { ok: true, value: { fd, size: opened.size } };
  } catch {
    closeSync(fd);
    return { ok: false, code: 'IO_ERROR' };
  }
}

function readContainedJsonObject(
  canonicalBase: string,
  segments: readonly string[],
  maxBytes = MAX_METADATA_FILE_BYTES,
): ReadResult<Record<string, unknown>> {
  const opened = openContainedRegularFile(canonicalBase, segments);
  if (!opened.ok) return opened;
  const { fd, size } = opened.value;
  try {
    if (size > maxBytes) return { ok: false, code: 'SIZE_LIMIT_EXCEEDED' };
    if (size === 0) return { ok: false, code: 'MALFORMED_JSON' };
    const buffer = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      const n = readSync(fd, buffer, offset, size - offset, offset);
      if (n <= 0) break;
      offset += n;
    }
    const parsed: unknown = JSON.parse(buffer.subarray(0, offset).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, code: 'MALFORMED_JSON' };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, code: 'MALFORMED_JSON' };
  } finally {
    closeSync(fd);
  }
}

function readContainedJsonlTail(
  canonicalBase: string,
  segments: readonly string[],
  maxTailBytes: number,
): ReadResult<JsonlTailData> {
  const boundedLimit = clampTailBytes(maxTailBytes);
  const opened = openContainedRegularFile(canonicalBase, segments);
  if (!opened.ok) return opened;
  const { fd, size } = opened.value;
  try {
    if (size === 0) {
      return {
        ok: true,
        value: { records: [], truncated: false, malformedCount: 0, bytesRead: 0 },
      };
    }
    const truncated = size > boundedLimit;
    const startOffset = truncated ? size - boundedLimit : 0;
    const bytesToRead = size - startOffset;
    const buffer = Buffer.allocUnsafe(bytesToRead);
    let totalRead = 0;
    while (totalRead < bytesToRead) {
      const n = readSync(
        fd,
        buffer,
        totalRead,
        bytesToRead - totalRead,
        startOffset + totalRead,
      );
      if (n <= 0) break;
      totalRead += n;
    }

    let text = buffer.subarray(0, totalRead).toString('utf8');
    let malformedCount = 0;
    if (truncated) {
      const firstNewline = text.indexOf('\n');
      if (firstNewline === -1) {
        return {
          ok: true,
          value: {
            records: [],
            truncated: true,
            malformedCount: 1,
            bytesRead: totalRead,
          },
        };
      }
      text = text.slice(firstNewline + 1);
    }

    const records: Record<string, unknown>[] = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.length > MAX_JSONL_LINE_CHARS) {
        malformedCount += 1;
        continue;
      }
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          records.push(parsed as Record<string, unknown>);
        } else {
          malformedCount += 1;
        }
      } catch {
        malformedCount += 1;
      }
    }

    return {
      ok: true,
      value: {
        records,
        truncated,
        malformedCount,
        bytesRead: totalRead,
      },
    };
  } catch {
    return { ok: false, code: 'IO_ERROR' };
  } finally {
    closeSync(fd);
  }
}

interface DirEntryInfo {
  name: string;
  mtimeMs: number;
}

function listContainedEntries(
  canonicalBase: string,
  segments: readonly string[],
  kind: 'directory' | 'file',
  limit: number,
): { entries: DirEntryInfo[]; rejectedSymlinks: number } {
  const dir = walkContainedDirectory(canonicalBase, segments);
  if (!dir.ok) return { entries: [], rejectedSymlinks: dir.code === 'SYMLINK_REJECTED' ? 1 : 0 };

  let rawEntries;
  try {
    rawEntries = readdirSync(dir.value, { withFileTypes: true });
  } catch {
    return { entries: [], rejectedSymlinks: 0 };
  }

  const entries: DirEntryInfo[] = [];
  let rejectedSymlinks = 0;

  for (const dirent of rawEntries) {
    if (!isValidSegment(dirent.name)) continue;
    if (dirent.isSymbolicLink()) {
      rejectedSymlinks += 1;
      continue;
    }
    if (kind === 'directory' && !dirent.isDirectory()) continue;
    if (kind === 'file' && !dirent.isFile()) continue;

    const fullPath = resolve(dir.value, dirent.name);
    let stat;
    try {
      stat = lstatSync(fullPath);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) {
      rejectedSymlinks += 1;
      continue;
    }
    if (kind === 'directory' && !stat.isDirectory()) continue;
    if (kind === 'file' && (!stat.isFile() || stat.nlink !== 1)) continue;

    entries.push({ name: dirent.name, mtimeMs: stat.mtimeMs });
  }

  entries.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));
  return { entries: entries.slice(0, limit), rejectedSymlinks };
}

function normalizeFsPath(input: string): string {
  let normalized = resolve(input);
  while (normalized.length > 1 && normalized.endsWith(sep)) {
    normalized = normalized.slice(0, -1);
  }
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function buildWorkspacePathCandidates(workspaceRoot: string): string[] {
  const candidates = new Set<string>();
  if (!workspaceRoot) return [];
  candidates.add(normalizeFsPath(workspaceRoot));
  try {
    candidates.add(normalizeFsPath(realpathSync(workspaceRoot)));
  } catch {
    // Workspace root may be synthetic in tests or temporarily absent.
  }
  return [...candidates];
}

function parseFileUri(uri: string): string | null {
  if (!uri.startsWith('file://')) return null;
  try {
    return normalizeFsPath(fileURLToPath(uri));
  } catch {
    return null;
  }
}

function matchesWorkspaceUri(
  uri: string,
  workspacePaths: readonly string[],
  workspaceId: string,
): boolean {
  const uriPath = parseFileUri(uri);
  if (!uriPath) return false;
  for (const wsPath of workspacePaths) {
    if (uriPath === wsPath || uriPath.startsWith(`${wsPath}${sep}`)) {
      return true;
    }
  }
  if (workspaceId.length >= 6) {
    const idSegment = `${sep}${workspaceId}${sep}`;
    const normalizedId = process.platform === 'win32' ? idSegment.toLowerCase() : idSegment;
    if (uriPath.includes(normalizedId) || uriPath.endsWith(`${sep}${workspaceId}`)) {
      return true;
    }
  }
  return false;
}

function textMentionsWorkspace(
  text: string,
  workspacePaths: readonly string[],
  workspaceId: string,
): boolean {
  if (!text) return false;
  const haystack = process.platform === 'win32' ? text.toLowerCase() : text;
  for (const wsPath of workspacePaths) {
    if (wsPath.length >= 4 && haystack.includes(wsPath)) {
      return true;
    }
  }
  if (workspaceId.length >= 6 && text.includes(workspaceId)) {
    return true;
  }
  return false;
}

function normalizeSwarmMemberStatus(member: Record<string, unknown>): LiveWorkerStatus {
  if (member.killed === true) return 'killed';
  const phase = String(member.phase ?? member.desired_state ?? '').toUpperCase();
  const wakeMode = String(member.wake_mode ?? '').toLowerCase();
  if (phase === 'KILLED') return 'killed';
  if (phase === 'STOPPED') return 'stopped';
  if (phase === 'WAITING') return 'waiting';
  if (phase === 'DONE' || phase === 'COMPLETED') return 'done';
  if (phase === 'FAILED' || phase === 'ERROR') return 'failed';
  if (phase === 'RUNNING') {
    if (wakeMode === 'mentions' || wakeMode === 'anything' || wakeMode === 'waiting') {
      return 'waiting';
    }
    return 'running';
  }
  return 'unknown';
}

function normalizeSubagentStatus(state: unknown): LiveWorkerStatus {
  const raw = String(state ?? '').toUpperCase();
  if (raw.includes('ALIVE') || raw.includes('RUNNING')) return 'running';
  if (raw.includes('WAIT')) return 'waiting';
  if (raw.includes('DONE') || raw.includes('COMPLET')) return 'done';
  if (raw.includes('FAIL') || raw.includes('ERROR')) return 'failed';
  if (raw.includes('KILL') || raw.includes('CANCEL')) return 'killed';
  if (raw.includes('STOP')) return 'stopped';
  return 'unknown';
}

function truncateText(input: string, maxChars: number): { text: string; truncated: boolean } {
  if (input.length <= maxChars) return { text: input, truncated: false };
  return { text: `${input.slice(0, Math.max(0, maxChars - 1))}…`, truncated: true };
}

function summarizeToolArgs(args: unknown): { summary?: string; redactions: number } {
  if (args === undefined || args === null) return { redactions: 0 };
  let serialized: string;
  if (typeof args === 'string') {
    serialized = args;
  } else {
    try {
      serialized = JSON.stringify(args);
    } catch {
      return { redactions: 0 };
    }
  }
  if (!serialized || serialized === '{}') return { redactions: 0 };
  const scrubbed = scrubSecrets(serialized);
  const bounded = truncateText(scrubbed.text, MAX_TOOL_ARG_SUMMARY_CHARS);
  return { summary: bounded.text, redactions: scrubbed.redactions };
}

function extractStepsFromTranscript(
  records: readonly Record<string, unknown>[],
  maxSteps: number,
  taskId?: string,
): {
  steps: LiveExecutionStep[];
  latestOutput?: string;
  latestThinking?: string;
  latestActivityAt?: string;
  redactions: number;
  mentionsTaskId: boolean;
} {
  let redactions = 0;
  let mentionsTaskId = false;

  if (taskId) {
    for (const rec of records) {
      const content = typeof rec.content === 'string' ? rec.content : '';
      const thinking = typeof rec.thinking === 'string' ? rec.thinking : '';
      if (content.includes(taskId) || thinking.includes(taskId)) {
        mentionsTaskId = true;
        break;
      }
    }
  }

  const sliced = records.slice(-maxSteps);
  const steps: LiveExecutionStep[] = [];

  for (let i = 0; i < sliced.length; i += 1) {
    const rec = sliced[i];
    const stepIndex = typeof rec.step_index === 'number' ? rec.step_index : i;
    const source = typeof rec.source === 'string' ? rec.source : 'UNKNOWN';
    const type = typeof rec.type === 'string' ? rec.type : 'GENERIC';
    const status = typeof rec.status === 'string' ? rec.status : 'UNKNOWN';
    const createdAt = typeof rec.created_at === 'string' ? rec.created_at : undefined;
    const model = typeof rec.model === 'string' ? rec.model : undefined;

    let truncated = false;
    let output: string | undefined;
    if (typeof rec.content === 'string' && rec.content.trim().length > 0) {
      const scrubbed = scrubSecrets(rec.content.trim());
      redactions += scrubbed.redactions;
      const bounded = truncateText(scrubbed.text, MAX_TEXT_FIELD_CHARS);
      output = bounded.text;
      if (bounded.truncated) truncated = true;
    }

    let thinking: string | undefined;
    if (typeof rec.thinking === 'string' && rec.thinking.trim().length > 0) {
      const scrubbed = scrubSecrets(rec.thinking.trim());
      redactions += scrubbed.redactions;
      const bounded = truncateText(scrubbed.text, MAX_TEXT_FIELD_CHARS);
      thinking = bounded.text;
      if (bounded.truncated) truncated = true;
    }

    let toolCalls: LiveExecutionToolCall[] | undefined;
    if (Array.isArray(rec.tool_calls) && rec.tool_calls.length > 0) {
      const parsedCalls: LiveExecutionToolCall[] = [];
      for (const rawCall of rec.tool_calls.slice(0, MAX_TOOL_CALLS_PER_STEP)) {
        if (!rawCall || typeof rawCall !== 'object') continue;
        const name = typeof (rawCall as Record<string, unknown>).name === 'string'
          ? String((rawCall as Record<string, unknown>).name)
          : '';
        if (!name) continue;
        const summarized = summarizeToolArgs((rawCall as Record<string, unknown>).args);
        redactions += summarized.redactions;
        parsedCalls.push({
          name,
          ...(summarized.summary ? { argsSummary: summarized.summary } : {}),
        });
      }
      if (parsedCalls.length > 0) {
        toolCalls = parsedCalls;
      }
    }

    steps.push({
      stepIndex,
      source,
      type,
      status,
      ...(createdAt ? { createdAt } : {}),
      ...(model ? { model } : {}),
      ...(output !== undefined ? { output } : {}),
      ...(thinking !== undefined ? { thinking } : {}),
      ...(toolCalls ? { toolCalls } : {}),
      ...(truncated ? { truncated: true } : {}),
    });
  }

  let latestOutput: string | undefined;
  let latestThinking: string | undefined;
  let latestActivityAt: string | undefined;

  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (!latestActivityAt && step.createdAt) {
      latestActivityAt = step.createdAt;
    }
    if (!latestOutput && step.output && step.source !== 'SYSTEM') {
      latestOutput = step.output;
    }
    if (!latestThinking && step.thinking) {
      latestThinking = step.thinking;
    }
    if (latestActivityAt && latestOutput && latestThinking) break;
  }

  if (!latestOutput) {
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      if (steps[i].output) {
        latestOutput = steps[i].output;
        break;
      }
    }
  }

  return { steps, latestOutput, latestThinking, latestActivityAt, redactions, mentionsTaskId };
}

interface SubagentRecord {
  conversationId: string;
  role: string;
  typeName: string;
  rawState: string;
  status: LiveWorkerStatus;
  workspaceUris: string[];
}

interface CandidateSession {
  conversationId: string;
  mtimeMs: number;
  swarmId?: string;
  swarmTitle?: string;
  members?: Record<string, Record<string, unknown>>;
  planTasks?: Record<string, string>;
  boardRecords: Record<string, unknown>[];
  boardTruncated: boolean;
  subagents: SubagentRecord[];
  hasActiveWorker: boolean;
  matchedByMetadata: boolean;
  excludedByOtherWorkspace: boolean;
  cachedTranscript?: JsonlTailData;
  diagnostics: string[];
}

const WORKER_STATUS_RANK: Record<LiveWorkerStatus, number> = {
  running: 0,
  waiting: 1,
  failed: 2,
  done: 3,
  stopped: 4,
  killed: 5,
  unknown: 6,
};

export class AgyLiveExecutionAdapter implements LiveExecutionAdapter {
  readonly id = AGY_LIVE_ADAPTER_ID;
  readonly label = AGY_LIVE_ADAPTER_LABEL;

  private readonly brainRoot: string;
  private readonly maxTailBytes: number;
  private readonly maxConversationsScanned: number;
  private readonly clock: () => number;

  constructor(options: AgyLiveAdapterOptions = {}) {
    this.brainRoot =
      options.brainRoot ??
      (options.agyRoot ? join(options.agyRoot, 'brain') : defaultAntigravityBrainRoot());
    this.maxTailBytes = clampTailBytes(options.maxTailBytes);
    const requestedLimit = options.maxConversationsScanned ?? DEFAULT_MAX_CONVERSATIONS_SCANNED;
    this.maxConversationsScanned = Math.max(
      1,
      Math.min(MAX_CONVERSATIONS_LIMIT, Math.floor(requestedLimit)),
    );
    this.clock = options.clock ?? Date.now;
  }

  isAvailable(): boolean {
    return resolveSafeBrainRoot(this.brainRoot).ok;
  }

  async readSnapshot(context: LiveExecutionAdapterContext): Promise<LiveExecutionSnapshot> {
    const now = this.clock();
    const brain = resolveSafeBrainRoot(this.brainRoot);
    if (!brain.ok) {
      const reason =
        brain.code === 'SYMLINK_REJECTED'
          ? 'ANTIGRAVITY_BRAIN_UNSAFE'
          : 'ANTIGRAVITY_BRAIN_UNAVAILABLE';
      return unavailableLiveExecutionSnapshot('adapter-unavailable', reason, {
        workspaceId: context.workspaceId,
        taskId: context.taskId,
        adapterId: this.id,
        clock: () => now,
      });
    }

    if (context.signal?.aborted) {
      return unavailableLiveExecutionSnapshot('adapter-unavailable', 'REQUEST_ABORTED', {
        workspaceId: context.workspaceId,
        taskId: context.taskId,
        adapterId: this.id,
        clock: () => now,
      });
    }

    const canonicalBase = brain.value;
    const workspacePaths = buildWorkspacePathCandidates(context.workspaceRoot);
    const diagnostics: string[] = [];

    const convList = listContainedEntries(
      canonicalBase,
      [],
      'directory',
      this.maxConversationsScanned,
    );
    if (convList.rejectedSymlinks > 0) {
      diagnostics.push(`Ignored ${convList.rejectedSymlinks} symlinked brain entries.`);
    }

    const scannedCandidates: CandidateSession[] = [];
    const childConversationIds = new Set<string>();
    for (const entry of convList.entries) {
      if (context.signal?.aborted) break;
      const candidate = this.inspectConversationMetadata(
        canonicalBase,
        entry.name,
        entry.mtimeMs,
        workspacePaths,
        context.workspaceId,
      );
      if (!candidate) continue;
      scannedCandidates.push(candidate);
      if (candidate.members) {
        for (const member of Object.values(candidate.members)) {
          if (typeof member.conversation_id === 'string' && member.conversation_id !== entry.name) {
            childConversationIds.add(member.conversation_id);
          }
        }
      }
      for (const sub of candidate.subagents) {
        if (sub.conversationId && sub.conversationId !== entry.name) {
          childConversationIds.add(sub.conversationId);
        }
      }
    }

    // Pass 1: prefer sessions matched via subagent workspaceUris or swarm board metadata
    // without touching any worker transcript.jsonl during discovery.
    let matchedSessions = scannedCandidates.filter((c) => c.matchedByMetadata);

    // Pass 2: fallback to transcript tail inspection only when no metadata-matched session exists,
    // skipping child conversations owned by a swarm/parent and conversations bound to another workspace.
    if (matchedSessions.length === 0) {
      for (const candidate of scannedCandidates) {
        if (context.signal?.aborted) break;
        if (candidate.excludedByOtherWorkspace) continue;
        if (childConversationIds.has(candidate.conversationId)) continue;
        const transcriptTail = readContainedJsonlTail(
          canonicalBase,
          [candidate.conversationId, '.system_generated', 'logs', 'transcript.jsonl'],
          this.maxTailBytes,
        );
        if (!transcriptTail.ok) continue;
        for (const rec of transcriptTail.value.records) {
          const content = typeof rec.content === 'string' ? rec.content : '';
          const thinking = typeof rec.thinking === 'string' ? rec.thinking : '';
          if (
            textMentionsWorkspace(content, workspacePaths, context.workspaceId) ||
            textMentionsWorkspace(thinking, workspacePaths, context.workspaceId)
          ) {
            candidate.cachedTranscript = transcriptTail.value;
            matchedSessions.push(candidate);
            break;
          }
        }
      }
    }

    if (matchedSessions.length === 0) {
      return unavailableLiveExecutionSnapshot('not-found', 'NO_MATCHING_LIVE_SESSION', {
        workspaceId: context.workspaceId,
        taskId: context.taskId,
        adapterId: this.id,
        diagnostics,
        clock: () => now,
      });
    }

    matchedSessions.sort((a, b) => {
      if (a.hasActiveWorker !== b.hasActiveWorker) return a.hasActiveWorker ? -1 : 1;
      const aStructured = Boolean(a.members && Object.keys(a.members).length > 0) || a.subagents.length > 0;
      const bStructured = Boolean(b.members && Object.keys(b.members).length > 0) || b.subagents.length > 0;
      if (aStructured !== bStructured) return aStructured ? -1 : 1;
      return b.mtimeMs - a.mtimeMs;
    });
    const session = matchedSessions[0];
    diagnostics.push(...session.diagnostics);

    const maxSteps = clampMaxSteps(context.maxSteps);
    let redactedCount = 0;
    let truncated = session.boardTruncated;

    let swarmTitle = session.swarmTitle;
    if (swarmTitle) {
      const scrubbedTitle = scrubSecrets(swarmTitle);
      swarmTitle = scrubbedTitle.text;
      redactedCount += scrubbedTitle.redactions;
    }

    const subagentByConvId = new Map<string, SubagentRecord>();
    for (const sub of session.subagents) {
      subagentByConvId.set(sub.conversationId, sub);
    }

    const boardTextByAgent = new Map<string, string>();
    for (const msg of session.boardRecords) {
      const text = typeof msg.text === 'string' ? msg.text : '';
      const agent = typeof msg.agent === 'string' ? msg.agent : '';
      if (agent && text) {
        boardTextByAgent.set(agent, `${boardTextByAgent.get(agent) ?? ''}\n${text}`);
      }
      if (text) {
        const mentionMatch = text.match(/^@([a-z0-9][a-z0-9_-]{0,31})\b/i);
        if (mentionMatch) {
          const target = mentionMatch[1];
          boardTextByAgent.set(target, `${boardTextByAgent.get(target) ?? ''}\n${text}`);
        }
      }
    }

    const workers: LiveExecutionWorker[] = [];
    const seenConvIds = new Set<string>();

    if (session.members) {
      for (const [memberName, member] of Object.entries(session.members)) {
        const convId =
          typeof member.conversation_id === 'string' ? member.conversation_id.trim() : '';
        if (convId) seenConvIds.add(convId);
        const subagent = convId ? subagentByConvId.get(convId) : undefined;
        const status = normalizeSwarmMemberStatus(member);
        const kind = member.role === 'coordinator' ? 'coordinator' : 'swarm-worker';
        const rawRole = subagent?.role || (typeof member.role === 'string' ? member.role : 'worker');
        const scrubbedRole = scrubSecrets(rawRole);
        redactedCount += scrubbedRole.redactions;

        let taskSummary: string | undefined;
        const planSummary = session.planTasks?.[memberName];
        if (planSummary) {
          const scrubbedSummary = scrubSecrets(planSummary);
          taskSummary = truncateText(scrubbedSummary.text, 500).text;
          redactedCount += scrubbedSummary.redactions;
        }

        const worker = this.hydrateWorkerTranscript(canonicalBase, {
          id: memberName,
          name: memberName,
          kind,
          role: scrubbedRole.text,
          status,
          rawState:
            typeof member.phase === 'string'
              ? member.phase
              : typeof member.desired_state === 'string'
                ? member.desired_state
                : undefined,
          wakeMode: typeof member.wake_mode === 'string' ? member.wake_mode : undefined,
          model:
            typeof member.applied_model === 'string'
              ? member.applied_model
              : typeof member.model === 'string'
                ? member.model
                : typeof member.desired_model === 'string'
                  ? member.desired_model
                  : undefined,
          conversationId: convId,
          taskSummary,
          boardContext: boardTextByAgent.get(memberName),
          maxSteps,
          taskId: context.taskId,
        });
        redactedCount += worker.redactions;
        if (worker.worker.truncatedTranscript) truncated = true;
        workers.push(worker.worker);
      }
    }

    for (const sub of session.subagents) {
      if (seenConvIds.has(sub.conversationId)) continue;
      seenConvIds.add(sub.conversationId);
      const scrubbedRole = scrubSecrets(sub.role);
      redactedCount += scrubbedRole.redactions;

      const worker = this.hydrateWorkerTranscript(canonicalBase, {
        id: sub.conversationId,
        name: scrubbedRole.text || sub.conversationId,
        kind: 'subagent',
        role: scrubbedRole.text || sub.typeName || 'subagent',
        status: sub.status,
        rawState: sub.rawState,
        conversationId: sub.conversationId,
        maxSteps,
        taskId: context.taskId,
      });
      redactedCount += worker.redactions;
      if (worker.worker.truncatedTranscript) truncated = true;
      workers.push(worker.worker);
    }

    if (workers.length === 0) {
      const worker = this.hydrateWorkerTranscript(canonicalBase, {
        id: session.conversationId,
        name: 'coordinator',
        kind: 'coordinator',
        role: 'coordinator',
        status: 'running',
        conversationId: session.conversationId,
        cachedTranscript: session.cachedTranscript,
        maxSteps,
        taskId: context.taskId,
      });
      redactedCount += worker.redactions;
      if (worker.worker.truncatedTranscript) truncated = true;
      workers.push(worker.worker);
    }

    workers.sort((a, b) => {
      const aMatched = a.matchedTaskId ? 0 : 1;
      const bMatched = b.matchedTaskId ? 0 : 1;
      if (aMatched !== bMatched) return aMatched - bMatched;
      const rankDiff = WORKER_STATUS_RANK[a.status] - WORKER_STATUS_RANK[b.status];
      if (rankDiff !== 0) return rankDiff;
      return (b.latestActivityAt ?? '').localeCompare(a.latestActivityAt ?? '') || a.name.localeCompare(b.name);
    });

    const boundedWorkers = workers.slice(0, MAX_WORKERS_PER_SNAPSHOT);
    if (workers.length > MAX_WORKERS_PER_SNAPSHOT) {
      truncated = true;
      diagnostics.push(`Truncated worker list to ${MAX_WORKERS_PER_SNAPSHOT} entries.`);
    }

    return {
      state: 'available',
      reason: 'OK',
      adapterId: this.id,
      workspaceId: context.workspaceId,
      ...(context.taskId ? { taskId: context.taskId } : {}),
      capturedAt: new Date(now).toISOString(),
      ...(swarmTitle ? { swarmTitle } : {}),
      ...(session.swarmId ? { swarmId: session.swarmId } : {}),
      workers: boundedWorkers,
      redactedCount,
      truncated,
      diagnostics,
    };
  }

  private inspectConversationMetadata(
    canonicalBase: string,
    conversationId: string,
    mtimeMs: number,
    workspacePaths: readonly string[],
    workspaceId: string,
  ): CandidateSession | null {
    const sysGen = walkContainedDirectory(canonicalBase, [conversationId, '.system_generated']);
    if (!sysGen.ok) return null;

    const diagnostics: string[] = [];
    const subagents: SubagentRecord[] = [];
    let hasAnyWorkspaceUri = false;
    let matchedWorkspaceUri = false;

    const subagentListing = listContainedEntries(
      canonicalBase,
      [conversationId, '.system_generated', 'subagents'],
      'file',
      MAX_SUBAGENT_FILES,
    );
    if (subagentListing.rejectedSymlinks > 0) {
      diagnostics.push(
        `Ignored ${subagentListing.rejectedSymlinks} symlinked subagent metadata files.`,
      );
    }

    for (const file of subagentListing.entries) {
      if (!file.name.endsWith('.json')) continue;
      const parsed = readContainedJsonObject(canonicalBase, [
        conversationId,
        '.system_generated',
        'subagents',
        file.name,
      ]);
      if (!parsed.ok) {
        if (parsed.code === 'MALFORMED_JSON') {
          diagnostics.push(`Skipped malformed subagent metadata: ${file.name}`);
        } else if (parsed.code === 'SYMLINK_REJECTED' || parsed.code === 'HARDLINK_REJECTED') {
          diagnostics.push(`Rejected unsafe subagent metadata: ${file.name}`);
        }
        continue;
      }

      const data = parsed.value;
      const subConvId =
        typeof data.conversationId === 'string'
          ? data.conversationId.trim()
          : file.name.slice(0, -5);
      const descriptor =
        data.subagentDescriptor && typeof data.subagentDescriptor === 'object'
          ? (data.subagentDescriptor as Record<string, unknown>)
          : {};
      const typeName = typeof descriptor.typeName === 'string' ? descriptor.typeName : 'subagent';
      const role = typeof descriptor.role === 'string' ? descriptor.role : typeName;
      const rawState = typeof data.state === 'string' ? data.state : 'UNKNOWN';
      const workspaceUris = Array.isArray(data.workspaceUris)
        ? data.workspaceUris.filter((u): u is string => typeof u === 'string')
        : [];

      if (workspaceUris.length > 0) {
        hasAnyWorkspaceUri = true;
        if (workspaceUris.some((uri) => matchesWorkspaceUri(uri, workspacePaths, workspaceId))) {
          matchedWorkspaceUri = true;
        }
      }

      subagents.push({
        conversationId: subConvId,
        role,
        typeName,
        rawState,
        status: normalizeSubagentStatus(rawState),
        workspaceUris,
      });
    }

    const excludedByOtherWorkspace = hasAnyWorkspaceUri && !matchedWorkspaceUri;

    let swarmId: string | undefined;
    let swarmTitle: string | undefined;
    let members: Record<string, Record<string, unknown>> | undefined;
    let planTasks: Record<string, string> | undefined;
    let boardRecords: Record<string, unknown>[] = [];
    let boardTruncated = false;

    const swarmJson = readContainedJsonObject(canonicalBase, [
      conversationId,
      '.system_generated',
      'swarm',
      'swarm.json',
    ]);
    if (swarmJson.ok && typeof swarmJson.value.swarm_id === 'string') {
      swarmId = swarmJson.value.swarm_id;
    }

    const membersJson = readContainedJsonObject(canonicalBase, [
      conversationId,
      '.system_generated',
      'swarm',
      'members.json',
    ]);
    if (membersJson.ok) {
      if (typeof membersJson.value.title === 'string') {
        swarmTitle = membersJson.value.title;
      }
      if (
        membersJson.value.members &&
        typeof membersJson.value.members === 'object' &&
        !Array.isArray(membersJson.value.members)
      ) {
        const cleanMembers: Record<string, Record<string, unknown>> = {};
        for (const [key, val] of Object.entries(
          membersJson.value.members as Record<string, unknown>,
        )) {
          if (val && typeof val === 'object' && !Array.isArray(val)) {
            cleanMembers[key] = val as Record<string, unknown>;
          }
        }
        members = cleanMembers;
      }
    } else if (membersJson.code === 'MALFORMED_JSON') {
      diagnostics.push('Swarm members.json is malformed; degraded gracefully.');
    } else if (membersJson.code === 'SYMLINK_REJECTED' || membersJson.code === 'HARDLINK_REJECTED') {
      diagnostics.push('Swarm members.json rejected by containment policy.');
    }

    const planJson = readContainedJsonObject(canonicalBase, [
      conversationId,
      '.system_generated',
      'swarm',
      'plan.json',
    ]);
    if (
      planJson.ok &&
      planJson.value.tasks &&
      typeof planJson.value.tasks === 'object' &&
      !Array.isArray(planJson.value.tasks)
    ) {
      planTasks = {};
      for (const [k, v] of Object.entries(planJson.value.tasks as Record<string, unknown>)) {
        if (typeof v === 'string') planTasks[k] = v;
      }
    }

    const boardTail = readContainedJsonlTail(
      canonicalBase,
      [conversationId, '.system_generated', 'swarm', 'board.jsonl'],
      this.maxTailBytes,
    );
    if (boardTail.ok) {
      boardRecords = boardTail.value.records;
      boardTruncated = boardTail.value.truncated;
      if (boardTail.value.malformedCount > 0) {
        diagnostics.push(
          `Skipped ${boardTail.value.malformedCount} malformed swarm board lines.`,
        );
      }
    } else if (boardTail.code === 'SYMLINK_REJECTED' || boardTail.code === 'HARDLINK_REJECTED') {
      diagnostics.push('Swarm board.jsonl rejected by containment policy.');
    }

    let matchedByMetadata = matchedWorkspaceUri;
    if (!matchedByMetadata && !excludedByOtherWorkspace) {
      for (const rec of boardRecords) {
        if (
          typeof rec.text === 'string' &&
          textMentionsWorkspace(rec.text, workspacePaths, workspaceId)
        ) {
          matchedByMetadata = true;
          break;
        }
      }
    }

    let hasActiveWorker = subagents.some((s) => s.status === 'running' || s.status === 'waiting');
    if (!hasActiveWorker && members) {
      hasActiveWorker = Object.values(members).some((m) => {
        const status = normalizeSwarmMemberStatus(m);
        return status === 'running' || status === 'waiting';
      });
    }

    return {
      conversationId,
      mtimeMs,
      swarmId,
      swarmTitle,
      members,
      planTasks,
      boardRecords,
      boardTruncated,
      subagents,
      hasActiveWorker,
      matchedByMetadata,
      excludedByOtherWorkspace,
      diagnostics,
    };
  }

  private hydrateWorkerTranscript(
    canonicalBase: string,
    params: {
      id: string;
      name: string;
      kind: LiveExecutionWorker['kind'];
      role: string;
      status: LiveWorkerStatus;
      rawState?: string;
      wakeMode?: string;
      model?: string;
      conversationId: string;
      taskSummary?: string;
      boardContext?: string;
      cachedTranscript?: JsonlTailData;
      maxSteps: number;
      taskId?: string;
    },
  ): { worker: LiveExecutionWorker; redactions: number } {
    const workerDiagnostics: string[] = [];
    let steps: LiveExecutionStep[] = [];
    let latestOutput: string | undefined;
    let latestThinking: string | undefined;
    let latestActivityAt: string | undefined;
    let truncatedTranscript = false;
    let redactions = 0;
    let matchedTaskId: string | undefined;

    if (
      params.taskId &&
      ((params.taskSummary && params.taskSummary.includes(params.taskId)) ||
        (params.boardContext && params.boardContext.includes(params.taskId)))
    ) {
      matchedTaskId = params.taskId;
    }

    if (!params.conversationId || !isValidSegment(params.conversationId)) {
      workerDiagnostics.push('Worker conversation identifier is missing or unsafe.');
    } else {
      const tail: ReadResult<JsonlTailData> = params.cachedTranscript
        ? { ok: true, value: params.cachedTranscript }
        : readContainedJsonlTail(
            canonicalBase,
            [params.conversationId, '.system_generated', 'logs', 'transcript.jsonl'],
            this.maxTailBytes,
          );
      if (tail.ok) {
        truncatedTranscript = tail.value.truncated;
        if (tail.value.malformedCount > 0) {
          workerDiagnostics.push(
            `Skipped ${tail.value.malformedCount} malformed or oversized transcript lines.`,
          );
        }
        const extracted = extractStepsFromTranscript(
          tail.value.records,
          params.maxSteps,
          params.taskId,
        );
        steps = extracted.steps;
        latestOutput = extracted.latestOutput;
        latestThinking = extracted.latestThinking;
        latestActivityAt = extracted.latestActivityAt;
        redactions = extracted.redactions;
        if (params.taskId && extracted.mentionsTaskId) {
          matchedTaskId = params.taskId;
        }
      } else if (
        tail.code === 'SYMLINK_REJECTED' ||
        tail.code === 'HARDLINK_REJECTED' ||
        tail.code === 'PATH_ESCAPED' ||
        tail.code === 'NON_REGULAR_FILE'
      ) {
        workerDiagnostics.push(`Transcript rejected by containment policy (${tail.code}).`);
      } else if (tail.code !== 'NOT_FOUND') {
        workerDiagnostics.push(`Transcript unreadable (${tail.code}).`);
      }
    }

    const worker: LiveExecutionWorker = {
      id: params.id,
      name: params.name,
      kind: params.kind,
      role: params.role,
      status: params.status,
      ...(params.rawState ? { rawState: params.rawState } : {}),
      ...(params.wakeMode ? { wakeMode: params.wakeMode } : {}),
      ...(params.model ? { model: params.model } : {}),
      conversationId: params.conversationId,
      ...(params.taskSummary ? { taskSummary: params.taskSummary } : {}),
      ...(matchedTaskId ? { matchedTaskId } : {}),
      ...(latestOutput !== undefined ? { latestOutput } : {}),
      ...(latestThinking !== undefined ? { latestThinking } : {}),
      ...(latestActivityAt ? { latestActivityAt } : {}),
      steps,
      truncatedTranscript,
      diagnostics: workerDiagnostics,
    };

    return { worker, redactions };
  }
}
