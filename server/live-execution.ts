import {
  type LiveExecutionSnapshot,
  type LiveExecutionState,
  type LiveExecutionStep,
  type LiveExecutionWorker,
  clampMaxSteps,
} from '../shared/live-execution.ts';

export interface LiveExecutionAdapterContext {
  workspaceId: string;
  workspaceRoot: string;
  workspaceSlug?: string;
  taskId?: string;
  planId?: string;
  maxSteps: number;
  signal?: AbortSignal;
}

export interface LiveExecutionAdapter {
  readonly id: string;
  readonly label: string;
  /**
   * Read-only host capability check. Only invoked when the explicit live-trace
   * grant is active.
   */
  isAvailable(): boolean;
  /**
   * Read bounded, secret-scrubbed live worker state and recent transcript steps.
   * Must never mutate host state and must degrade cleanly on missing/malformed files.
   */
  readSnapshot(context: LiveExecutionAdapterContext): Promise<LiveExecutionSnapshot>;
}

export interface LiveExecutionObserveRequest {
  workspaceId: string;
  workspaceRoot: string;
  workspaceSlug?: string;
  taskId?: string;
  planId?: string;
  maxSteps?: number;
  adapterId?: string;
  signal?: AbortSignal;
}

export interface LiveExecutionRegistryOptions {
  /**
   * Explicit opt-in gate controlled exclusively by the HTTP server's
   * `--grant-live-trace` flag. Defaults strictly to `false`.
   */
  liveTraceEnabled?: boolean;
  adapters?: readonly LiveExecutionAdapter[];
  clock?: () => number;
}

export interface ScrubResult {
  text: string;
  redactions: number;
}

const NON_SECRET_LITERALS = new Set([
  'null',
  'undefined',
  'true',
  'false',
  'string',
  'number',
  'boolean',
  'unknown',
  'any',
  'void',
  'never',
  'object',
  'none',
]);

interface SecretPattern {
  regex: RegExp;
  replace: (...args: string[]) => string;
}

const SECRET_PATTERNS: readonly SecretPattern[] = [
  // Complete PEM private key blocks (RSA, EC, OPENSSH, DSA, encrypted, generic)
  {
    regex:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: () => '[REDACTED_PEM_KEY]',
  },
  // Truncated PEM private key headers (e.g. cut off at tail/excerpt boundary)
  {
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*$/g,
    replace: () => '[REDACTED_PEM_KEY]',
  },
  // HTTP Authorization / Proxy-Authorization headers (Bearer, Basic, Token, Digest, NTLM, or raw token)
  {
    regex:
      /((?:proxy-)?authorization\s*[:=]\s*["']?)(?:(?:bearer|basic|token|digest|ntlm|apikey)\s+)?([^\s"',;}\])]+)/gi,
    replace: (_m, prefix, value) =>
      value.startsWith('[REDACTED') || NON_SECRET_LITERALS.has(value.toLowerCase())
        ? _m
        : `${prefix}[REDACTED_AUTH]`,
  },
  // Standalone Bearer tokens
  {
    regex: /\b(Bearer)\s+([A-Za-z0-9._~+/=-]{8,})/gi,
    replace: (_m, scheme, value) =>
      value.startsWith('[REDACTED') ? _m : `${scheme} [REDACTED_TOKEN]`,
  },
  // URL embedded credentials: scheme://user:pass@host
  {
    regex: /\b([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/gi,
    replace: (_m, scheme) => `${scheme}[REDACTED_CREDENTIALS]@`,
  },
  // WorkBundle session cookies / tokens
  {
    regex: /(\bwb_session\b\s*[:=]\s*["']?)([^\s"',;}\])]+)/gi,
    replace: (_m, prefix, value) =>
      value.startsWith('[REDACTED') ? _m : `${prefix}[REDACTED_SESSION]`,
  },
  // WorkBundle GUI manual pairing / proof tokens
  {
    regex: /\bwbgui1\.[A-Za-z0-9._-]{8,}\b/g,
    replace: () => '[REDACTED_WBGUI_TOKEN]',
  },
  // WorkBundle private proof headers
  {
    regex: /(\bx-wb-[a-z-]*proof\b\s*[:=]\s*["']?)([^\s"',;}\])]+)/gi,
    replace: (_m, prefix, value) =>
      value.startsWith('[REDACTED') ? _m : `${prefix}[REDACTED_SECRET]`,
  },
  // OpenAI / Anthropic / Stripe sk-* keys
  {
    regex: /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}\b/g,
    replace: () => '[REDACTED_API_KEY]',
  },
  // GitHub classic & fine-grained PATs
  {
    regex: /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})\b/g,
    replace: () => '[REDACTED_GITHUB_TOKEN]',
  },
  // Google API keys (AIza...)
  {
    regex: /\bAIza[0-9A-Za-z_-]{20,}\b/g,
    replace: () => '[REDACTED_GOOGLE_KEY]',
  },
  // AWS access key IDs
  {
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replace: () => '[REDACTED_AWS_KEY]',
  },
  // Slack tokens
  {
    regex: /\bxox[bpas]-[0-9A-Za-z-]{10,}\b/g,
    replace: () => '[REDACTED_SLACK_TOKEN]',
  },
  // JWT tokens
  {
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replace: () => '[REDACTED_JWT]',
  },
  // Generic quoted key=value / "key": "value" secrets
  {
    regex:
      /(["']?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|secret[_-]?key|client[_-]?secret|private[_-]?key|password|passwd|pwd|session[_-]?token|session[_-]?id|x-api-key|token[_-]?secret|signing[_-]?secret|encryption[_-]?key|credential(?:_value)?|database[_-]?url|db[_-]?password|master[_-]?key|secret)["']?\s*[:=]\s*)(["'])([^"'\r\n]{1,512})\2/gi,
    replace: (_m, prefix, quote, value) => {
      const trimmed = value.trim();
      if (!trimmed || trimmed.startsWith('[REDACTED') || NON_SECRET_LITERALS.has(trimmed.toLowerCase())) {
        return _m;
      }
      return `${prefix}${quote}[REDACTED_SECRET]${quote}`;
    },
  },
  // Generic unquoted key=value / key: value secrets
  {
    regex:
      /(\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|secret[_-]?key|client[_-]?secret|private[_-]?key|password|passwd|pwd|session[_-]?token|session[_-]?id|x-api-key|token[_-]?secret|signing[_-]?secret|encryption[_-]?key|credential(?:_value)?|db[_-]?password|master[_-]?key|secret)\b\s*[:=]\s*)([^\s"'`,;}\])]+)/gi,
    replace: (_m, prefix, value) => {
      if (value.startsWith('[REDACTED') || NON_SECRET_LITERALS.has(value.toLowerCase())) {
        return _m;
      }
      return `${prefix}[REDACTED_SECRET]`;
    },
  },
];

export function scrubSecrets(input: string): ScrubResult {
  if (!input) {
    return { text: '', redactions: 0 };
  }
  let text = input;
  let redactions = 0;

  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern.regex, (...args: unknown[]) => {
      const match = String(args[0]);
      const captures = args
        .slice(1, -2)
        .map((capture) => (typeof capture === 'string' ? capture : ''));
      const replacement = pattern.replace(match, ...captures);
      if (replacement !== match) {
        redactions += 1;
      }
      return replacement;
    });
  }

  return { text, redactions };
}

function scrubOptionalField(
  value: string | undefined,
  addRedactions: (count: number) => void,
): string | undefined {
  if (value === undefined) return undefined;
  const result = scrubSecrets(value);
  addRedactions(result.redactions);
  return result.text;
}

function scrubStep(step: LiveExecutionStep, addRedactions: (count: number) => void): LiveExecutionStep {
  return {
    ...step,
    output: scrubOptionalField(step.output, addRedactions),
    thinking: scrubOptionalField(step.thinking, addRedactions),
    toolCalls: step.toolCalls?.map((call) => ({
      name: call.name,
      argsSummary: scrubOptionalField(call.argsSummary, addRedactions),
    })),
  };
}

function scrubWorker(
  worker: LiveExecutionWorker,
  addRedactions: (count: number) => void,
): LiveExecutionWorker {
  const name = scrubSecrets(worker.name);
  addRedactions(name.redactions);
  const role = scrubSecrets(worker.role);
  addRedactions(role.redactions);
  return {
    ...worker,
    name: name.text,
    role: role.text,
    taskSummary: scrubOptionalField(worker.taskSummary, addRedactions),
    latestOutput: scrubOptionalField(worker.latestOutput, addRedactions),
    latestThinking: scrubOptionalField(worker.latestThinking, addRedactions),
    steps: worker.steps.map((step) => scrubStep(step, addRedactions)),
  };
}

/**
 * Defense-in-depth scrub pass across any adapter-produced snapshot so custom
 * third-party adapters cannot bypass secret exclusion.
 */
export function scrubLiveExecutionSnapshot(snapshot: LiveExecutionSnapshot): LiveExecutionSnapshot {
  let extraRedactions = 0;
  const addRedactions = (count: number): void => {
    extraRedactions += count;
  };

  const swarmTitle = scrubOptionalField(snapshot.swarmTitle, addRedactions);
  const workers = snapshot.workers.map((worker) => scrubWorker(worker, addRedactions));

  return {
    ...snapshot,
    ...(swarmTitle !== undefined ? { swarmTitle } : {}),
    workers,
    redactedCount: snapshot.redactedCount + extraRedactions,
  };
}

export function unavailableLiveExecutionSnapshot(
  state: Exclude<LiveExecutionState, 'available'>,
  reason: string,
  params: {
    workspaceId: string;
    taskId?: string;
    adapterId?: string | null;
    diagnostics?: string[];
    clock?: () => number;
  },
): LiveExecutionSnapshot {
  const now = params.clock ? params.clock() : Date.now();
  return {
    state,
    reason,
    adapterId: params.adapterId ?? null,
    workspaceId: params.workspaceId,
    ...(params.taskId ? { taskId: params.taskId } : {}),
    capturedAt: new Date(now).toISOString(),
    workers: [],
    redactedCount: 0,
    truncated: false,
    diagnostics: params.diagnostics ? [...params.diagnostics] : [],
  };
}

export class LiveExecutionRegistry {
  private readonly liveTraceEnabled: boolean;
  private readonly adapters = new Map<string, LiveExecutionAdapter>();
  private readonly clock: () => number;

  constructor(options: LiveExecutionRegistryOptions = {}) {
    this.liveTraceEnabled = options.liveTraceEnabled === true;
    this.clock = options.clock ?? Date.now;
    if (options.adapters) {
      for (const adapter of options.adapters) {
        this.register(adapter);
      }
    }
  }

  isGrantEnabled(): boolean {
    return this.liveTraceEnabled;
  }

  register(adapter: LiveExecutionAdapter): void {
    if (!adapter.id || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(adapter.id)) {
      throw new Error('INVALID_ADAPTER_ID');
    }
    this.adapters.set(adapter.id, adapter);
  }

  unregister(adapterId: string): boolean {
    return this.adapters.delete(adapterId);
  }

  adapterIds(): string[] {
    return [...this.adapters.keys()];
  }

  /**
   * Resolve and read live execution telemetry on demand.
   * When `liveTraceEnabled` is false, this returns `grant-disabled` immediately
   * without calling `isAvailable()` or `readSnapshot()` on any adapter.
   */
  async observe(request: LiveExecutionObserveRequest): Promise<LiveExecutionSnapshot> {
    if (!this.liveTraceEnabled) {
      return unavailableLiveExecutionSnapshot('grant-disabled', 'LIVE_TRACE_GRANT_REQUIRED', {
        workspaceId: request.workspaceId,
        taskId: request.taskId,
        adapterId: null,
        clock: this.clock,
      });
    }

    if (request.signal?.aborted) {
      return unavailableLiveExecutionSnapshot('adapter-unavailable', 'REQUEST_ABORTED', {
        workspaceId: request.workspaceId,
        taskId: request.taskId,
        adapterId: request.adapterId ?? null,
        clock: this.clock,
      });
    }

    const adapter = this.selectAdapter(request.adapterId);
    if (!adapter) {
      return unavailableLiveExecutionSnapshot(
        'adapter-unavailable',
        'NO_LIVE_EXECUTION_ADAPTER_AVAILABLE',
        {
          workspaceId: request.workspaceId,
          taskId: request.taskId,
          adapterId: request.adapterId ?? null,
          clock: this.clock,
        },
      );
    }

    const context: LiveExecutionAdapterContext = {
      workspaceId: request.workspaceId,
      workspaceRoot: request.workspaceRoot,
      ...(request.workspaceSlug ? { workspaceSlug: request.workspaceSlug } : {}),
      ...(request.taskId ? { taskId: request.taskId } : {}),
      ...(request.planId ? { planId: request.planId } : {}),
      maxSteps: clampMaxSteps(request.maxSteps),
      ...(request.signal ? { signal: request.signal } : {}),
    };

    try {
      const snapshot = await adapter.readSnapshot(context);
      return scrubLiveExecutionSnapshot(snapshot);
    } catch {
      return unavailableLiveExecutionSnapshot('adapter-unavailable', 'ADAPTER_READ_FAILED', {
        workspaceId: request.workspaceId,
        taskId: request.taskId,
        adapterId: adapter.id,
        diagnostics: ['Adapter read failed safely; live trace unavailable.'],
        clock: this.clock,
      });
    }
  }

  private selectAdapter(preferredAdapterId?: string): LiveExecutionAdapter | undefined {
    if (preferredAdapterId) {
      const chosen = this.adapters.get(preferredAdapterId);
      if (!chosen) return undefined;
      try {
        return chosen.isAvailable() ? chosen : undefined;
      } catch {
        return undefined;
      }
    }

    for (const adapter of this.adapters.values()) {
      try {
        if (adapter.isAvailable()) {
          return adapter;
        }
      } catch {
        // Ignore failing probe and continue to next registered adapter.
      }
    }
    return undefined;
  }
}
