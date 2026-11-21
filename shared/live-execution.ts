import * as z from 'zod/v4';

export const LIVE_TRACE_GRANT_FLAG = '--grant-live-trace' as const;

export const LIVE_EXECUTION_STATES = [
  'available',
  'grant-disabled',
  'adapter-unavailable',
  'not-found',
] as const;
export type LiveExecutionState = (typeof LIVE_EXECUTION_STATES)[number];

export const LIVE_WORKER_STATUSES = [
  'running',
  'waiting',
  'done',
  'failed',
  'killed',
  'stopped',
  'unknown',
] as const;
export type LiveWorkerStatus = (typeof LIVE_WORKER_STATUSES)[number];

export const LIVE_WORKER_KINDS = [
  'coordinator',
  'swarm-worker',
  'subagent',
] as const;
export type LiveWorkerKind = (typeof LIVE_WORKER_KINDS)[number];

export const DEFAULT_TRANSCRIPT_TAIL_BYTES = 128 * 1024;
export const MAX_TRANSCRIPT_TAIL_BYTES = 128 * 1024;
export const DEFAULT_MAX_STEPS_PER_WORKER = 20;
export const MAX_STEPS_PER_WORKER = 50;
export const MAX_WORKERS_PER_SNAPSHOT = 32;
export const MAX_TEXT_FIELD_CHARS = 4000;
export const MAX_TOOL_ARG_SUMMARY_CHARS = 240;
export const MAX_TOOL_CALLS_PER_STEP = 12;

export interface LiveExecutionToolCall {
  name: string;
  argsSummary?: string;
}

export interface LiveExecutionStep {
  stepIndex: number;
  source: string;
  type: string;
  status: string;
  createdAt?: string;
  model?: string;
  output?: string;
  thinking?: string;
  toolCalls?: LiveExecutionToolCall[];
  truncated?: boolean;
}

export interface LiveExecutionWorker {
  id: string;
  name: string;
  kind: LiveWorkerKind;
  role: string;
  status: LiveWorkerStatus;
  rawState?: string;
  wakeMode?: string;
  model?: string;
  conversationId: string;
  taskSummary?: string;
  matchedTaskId?: string;
  latestOutput?: string;
  latestThinking?: string;
  latestActivityAt?: string;
  steps: LiveExecutionStep[];
  truncatedTranscript: boolean;
  diagnostics: string[];
}

export interface LiveExecutionQuery {
  workspaceId: string;
  workspaceRoot?: string;
  workspaceSlug?: string;
  taskId?: string;
  planId?: string;
  maxSteps?: number;
  adapterId?: string;
}

export interface LiveExecutionSnapshot {
  state: LiveExecutionState;
  reason: string;
  adapterId: string | null;
  workspaceId: string;
  taskId?: string;
  capturedAt: string;
  swarmTitle?: string;
  swarmId?: string;
  workers: LiveExecutionWorker[];
  redactedCount: number;
  truncated: boolean;
  diagnostics: string[];
}

const INVALID_ARGUMENTS = 'INVALID_ARGUMENTS';

export const liveExecutionQueryParamsSchema = z.strictObject(
  {
    taskId: z
      .string({ error: INVALID_ARGUMENTS })
      .min(1, { error: INVALID_ARGUMENTS })
      .max(128, { error: INVALID_ARGUMENTS })
      .regex(/^[A-Za-z0-9._-]+$/, { error: INVALID_ARGUMENTS })
      .optional(),
    planId: z
      .string({ error: INVALID_ARGUMENTS })
      .min(1, { error: INVALID_ARGUMENTS })
      .max(128, { error: INVALID_ARGUMENTS })
      .regex(/^[A-Za-z0-9._-]+$/, { error: INVALID_ARGUMENTS })
      .optional(),
    maxSteps: z
      .number({ error: INVALID_ARGUMENTS })
      .int({ error: INVALID_ARGUMENTS })
      .min(1, { error: INVALID_ARGUMENTS })
      .max(MAX_STEPS_PER_WORKER, { error: INVALID_ARGUMENTS })
      .optional(),
  },
  { error: INVALID_ARGUMENTS },
);

export type LiveExecutionQueryParams = z.output<typeof liveExecutionQueryParamsSchema>;

export function clampMaxSteps(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_MAX_STEPS_PER_WORKER;
  }
  const whole = Math.floor(value);
  if (whole < 1) return 1;
  if (whole > MAX_STEPS_PER_WORKER) return MAX_STEPS_PER_WORKER;
  return whole;
}

export function clampTailBytes(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TRANSCRIPT_TAIL_BYTES;
  }
  const whole = Math.floor(value);
  if (whole < 1024) return 1024;
  if (whole > MAX_TRANSCRIPT_TAIL_BYTES) return MAX_TRANSCRIPT_TAIL_BYTES;
  return whole;
}
