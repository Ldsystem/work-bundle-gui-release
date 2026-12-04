import { flowQuerySchema } from '../shared/semantic-flows.ts';
import { McpServer, type ToolCallback, type ServerContext } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { ObservationFacade } from './facade.ts';
import {
  presentationInputSchema,
  type PresentationInput,
  type PresentationData,
  type PresentationDelivery,
  type PresentDestination,
} from '../shared/presentation.ts';
import { admitPresentation } from './presentation.ts';
import type { Observation } from '../shared/contracts.ts';
import { INVOCATION_INSTANT, invocationInstant } from '../shared/invocation-range.ts';
import type { RuntimeHandle } from '../shared/runtime.ts';
import { repositoryQuerySchema, repositoryReasons } from '../shared/repository.ts';
import { interactionId, publicReferenceInput, type InteractionRequest } from '../shared/interaction.ts';

const workspaceId = z
  .string({ error: 'INVALID_ARGUMENTS: workspaceId must be a non-empty string' })
  .min(1, { error: 'INVALID_ARGUMENTS: workspaceId must be non-empty' })
  .max(128, { error: 'INVALID_ARGUMENTS: workspaceId must be <= 128 characters' })
  .regex(/^[^\u0000-\u001f\u007f/\\]+$/, {
    error: 'INVALID_ARGUMENTS: workspaceId cannot contain path separators or control characters',
  });

const recordKey = z
  .string({ error: 'INVALID_ARGUMENTS: recordKey must be a 64-character lowercase hex digest' })
  .regex(/^[a-f0-9]{64}$/, { error: 'INVALID_ARGUMENTS: recordKey must be 64 lowercase hex characters' });

const contentRef = z
  .string({ error: 'INVALID_ARGUMENTS: contentRef must be a 32-character lowercase hex digest' })
  .regex(/^[a-f0-9]{32}$/, { error: 'INVALID_ARGUMENTS: contentRef must be 32 lowercase hex characters' });

const commit = z
  .string({ error: 'INVALID_ARGUMENTS: commit must be a 40-character lowercase hex SHA' })
  .regex(/^[a-f0-9]{40}$/, { error: 'INVALID_ARGUMENTS: commit must be a 40-character lowercase hex SHA' });

const instant = z
  .string({ error: 'INVALID_ARGUMENTS: timestamp must be a UTC ISO-8601 string' })
  .regex(INVOCATION_INSTANT, { error: 'INVALID_ARGUMENTS: timestamp must match YYYY-MM-DDTHH:mm:ss[.sss]Z' })
  .refine(v => invocationInstant(v) !== null, {
    error: 'INVALID_ARGUMENTS: timestamp must represent a valid calendar date and time',
  });

const modelId = z
  .string({ error: 'INVALID_ARGUMENTS: modelId must be a string' })
  .regex(/^model-[a-z0-9][a-z0-9-]*$/, { error: 'INVALID_ARGUMENTS: modelId must match model-<id>' });

const nodeId = z
  .string({ error: 'INVALID_ARGUMENTS: nodeId must be a string' })
  .max(256, { error: 'INVALID_ARGUMENTS: nodeId must be <= 256 characters' })
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/, { error: 'INVALID_ARGUMENTS: nodeId contains invalid characters' });

const flowView = z.enum(['business', 'implementation'], {
  error: 'INVALID_ARGUMENTS: flowView must be "business" or "implementation"',
});

const integer = (max: number, min = 1, field = 'value') =>
  z
    .number({ error: `INVALID_ARGUMENTS: ${field} must be an integer` })
    .int({ error: `INVALID_ARGUMENTS: ${field} must be an integer` })
    .min(min, { error: `INVALID_ARGUMENTS: ${field} must be >= ${min}` })
    .max(max, { error: `INVALID_ARGUMENTS: ${field} must be <= ${max}` });

const page = {
  cursor: z
    .string({ error: 'INVALID_ARGUMENTS: cursor must be a string' })
    .max(512, { error: 'INVALID_ARGUMENTS: cursor must be <= 512 characters' })
    .optional(),
  limit: integer(100, 1, 'limit').optional(),
};

const text = {
  offset: integer(Number.MAX_SAFE_INTEGER, 0, 'offset').optional(),
  maxChars: integer(65536, 1, 'maxChars').optional(),
};

const families = [
  'agenda',
  'sprint',
  'outline-specification',
  'specification',
  'root-plan',
  'task-plan',
  'phase',
  'task',
  'executor-result',
  'implementation-review',
  'accepted-task-result',
  'final-workflow-review',
] as const;

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const safeCodes = new Set([
  'FLOW_UNAVAILABLE',
  'FLOW_READ_CANCELLED',
  'FLOW_REFERENCE_UNAVAILABLE',
  'WORKSPACE_UNAVAILABLE',
  'RECORD_UNAVAILABLE',
  'CONTENT_UNAVAILABLE',
  'CONTENT_EXCLUDED',
  'NOTE_EXCLUDED',
  'CURSOR_UNAVAILABLE',
  'COLLECTION_UNAVAILABLE',
  'FAMILY_UNAVAILABLE',
  'SECTION_UNAVAILABLE',
  'INVALID_BOUND',
  'INVALID_GIT_QUERY',
  'TARGET_UNAVAILABLE',
  'ORIGIN_UNAVAILABLE',
  'HISTORY_UNAVAILABLE',
  'VIEW_UNAVAILABLE',
  'PRESENTATION_GRANT_REQUIRED',
  'RUNTIME_START_GRANT_REQUIRED',
  'RUNTIME_UNAVAILABLE',
  'PRESENTATION_CANCELLED',
  'PRESENTATION_EXPIRED',
  'SPRINT_READ_UNAVAILABLE',
  'SPRINT_READ_CANCELLED',
  'INVALID_RANGE',
]);
for (const code of repositoryReasons) safeCodes.add(code);
safeCodes.add('PAGE_HANDLE_REQUIRED');
safeCodes.add('INTERACTION_UNAVAILABLE');
safeCodes.add('CHANNEL_NOT_OPEN');
safeCodes.add('CHANNEL_REVOKED');
safeCodes.add('CHANNEL_UNAVAILABLE');
safeCodes.add('PUBLISHER_UNAVAILABLE');
safeCodes.add('PUBLISHER_DENIED');
safeCodes.add('AUTH_REQUIRED');
safeCodes.add('AUTO_PRESENT_GRANT_REQUIRED');

export const PRESENTATION_HINTS: Record<string, string> = {
  AUTO_PRESENT_GRANT_REQUIRED:
    'Auto-present requires --grant-local-auto-present (paired with --grant-local-present), or pass a paired pageHandle.',
  PAGE_HANDLE_REQUIRED:
    'Pass channelMode: "auto" for the dedicated /p/:channelId channel, or pass an approved pageHandle from wb_gui_get_attachment.',
  PRESENTATION_GRANT_REQUIRED:
    'Presentation mutations require --grant-local-present.',
  PRESENTATION_EXPIRED:
    'The presentation admission or publish deadline expired before delivery completed; retry the request.',
  RUNTIME_UNAVAILABLE:
    'The local WorkBundle HTTP GUI runtime is not running. Start it with wb_gui_ensure_runtime and retry wb_gui_present.',
  PRESENTATION_CANCELLED:
    'The presentation request was cancelled before delivery completed.',
  WORKSPACE_UNAVAILABLE:
    'Verify the workspaceId with wb_gui_list_workspaces and ensure the device-bound workspace is available.',
  RECORD_UNAVAILABLE:
    'The requested recordKey was not found in the selected workspace; resolve a current recordKey with wb_gui_list_records.',
  CONTENT_UNAVAILABLE:
    'The requested contentRef is not admitted in the selected workspace.',
  TARGET_UNAVAILABLE:
    'The requested target selector could not be resolved in the selected workspace.',
  VIEW_UNAVAILABLE:
    'The requested view is not valid for the selected target.',
  CHANNEL_NOT_OPEN:
    'No browser tab is attached to this presentation channel yet. Open data.url (/p/:channelId?...) in the side-browser or system browser; once open, future wb_gui_present calls update it live.',
  CHANNEL_REVOKED:
    'The previous presentation channel was permanently revoked. Open the replacement data.url (/p/:newChannelId?...) in the browser to establish a fresh channel.',
  CHANNEL_UNAVAILABLE:
    'The presentation channel is unavailable or expired. Retry wb_gui_present to allocate a fresh channel, or check wb_gui_ensure_runtime.',
  PUBLISHER_UNAVAILABLE:
    'The local WorkBundle GUI publisher endpoint is unreachable. Run wb_gui_ensure_runtime and retry wb_gui_present.',
  PUBLISHER_DENIED:
    'The local WorkBundle GUI publisher capability did not match the running instance; rediscover or restart the runtime.',
  AUTH_REQUIRED:
    'This view requires full WorkBundle GUI sign-in (wb_session). Sign in to the full console in the browser tab and retry.',
};

export interface RuntimeToolClient {
  discover(options?: { deadline?: number; signal?: AbortSignal }): Promise<{ ok: true; handle: RuntimeHandle } | { ok: false; reason: string }>;
  ensure(): Promise<{ ok: true; handle: RuntimeHandle; status: 'started' | 'reused' } | { ok: false; reason: string }>;
}

export interface PresentationToolOptions {
  granted: boolean;
  autoPresentGranted?: boolean;
  publish?: (
    input: PresentationInput,
    destination: Observation<PresentDestination>,
    deadline: number,
    signal: AbortSignal | undefined,
    handle: RuntimeHandle,
  ) => Promise<Observation<PresentationData>>;
  interact?: (
    input: Exclude<InteractionRequest, { operation: 'register' | 'renew' | 'close' }>,
    signal: AbortSignal | undefined,
    handle: RuntimeHandle,
  ) => Promise<unknown>;
}

export interface StartupToolOptions {
  granted: boolean;
}

const failureCode = (error: unknown) =>
  error instanceof Error && safeCodes.has(error.message) ? error.message : 'OBSERVATION_UNAVAILABLE';

class PresentationFailure extends Error {
  constructor(
    readonly workspaceId: string,
    readonly delivery: PresentationDelivery,
    code: string,
  ) {
    super(code);
  }
}

/** SDK schema validation precedes handlers; facade enforces current bindings and exact refs again. */
export function registerMcpTools(
  server: McpServer,
  facade: ObservationFacade,
  runtime: RuntimeToolClient,
  presentation: PresentationToolOptions = { granted: false },
  startup: StartupToolOptions = { granted: false },
): void {
  function add<S extends z.ZodType>(
    name: string,
    description: string,
    inputSchema: S,
    read: (args: z.output<S>, context: ServerContext) => Promise<unknown>,
    hints = annotations,
  ) {
    const handler = async (args: z.output<S>, context: ServerContext) => {
      try {
        const output = await read(args as z.output<S>, context);
        return {
          structuredContent: output as Record<string, unknown>,
          content: [{ type: 'text' as const, text: JSON.stringify(output) }],
        };
      } catch (e) {
        const code = failureCode(e);
        if (e instanceof PresentationFailure) {
          const hint = PRESENTATION_HINTS[code];
          return {
            isError: true,
            structuredContent: {
              state: 'unavailable',
              provenance: { workspaceId: e.workspaceId, source: 'local-gui-presentation' },
              reason: code,
              ...(hint ? { hint } : {}),
              data: { delivery: e.delivery },
            },
            content: [{ type: 'text' as const, text: code }],
          };
        }
        return {
          isError: true,
          content: [{ type: 'text' as const, text: code }],
        };
      }
    };
    server.registerTool(
      name,
      { description, inputSchema, annotations: hints },
      handler as ToolCallback<S>,
    );
  }

  add(
    'wb_gui_list_workspaces',
    'Presentation helper: list current device-bound registered workspaces to resolve workspaceId for visual presentation; use WorkBundle CLI/files for workspace probing.',
    z.strictObject(page, { error: 'INVALID_ARGUMENTS: invalid list_workspaces pagination argument' }),
    args => facade.listWorkspaces(args),
  );

  add(
    'wb_gui_list_records',
    'Presentation helper: list scoped records to resolve recordKey/contentRef for visual presentation (not routine probing); family filter only for artifacts.',
    z
      .strictObject(
        {
          workspaceId,
          collection: z.enum(['specifications', 'artifacts', 'notes', 'rules', 'defects', 'credentials'], {
            error: 'INVALID_ARGUMENTS: collection must be specifications, artifacts, notes, rules, defects, or credentials',
          }),
          family: z
            .enum(families, { error: 'INVALID_ARGUMENTS: family must be a supported artifact family' })
            .optional(),
          ...page,
        },
        { error: 'INVALID_ARGUMENTS: invalid list_records parameter' },
      )
      .refine(a => a.family === undefined || a.collection === 'artifacts', {
        error: 'INVALID_ARGUMENTS: family filter is only allowed when collection is "artifacts"',
      }),
    ({ workspaceId, collection, ...page }) => facade.listRecords(workspaceId, collection, page),
  );

  add(
    'wb_gui_get_sprint_policy',
    'Presentation helper: read shared core optional sprint policy for GUI display without opening history.',
    z.strictObject({ workspaceId }, { error: 'INVALID_ARGUMENTS: invalid get_sprint_policy parameter' }),
    (args, context) => facade.getSprintPolicy(args.workspaceId, context.mcpReq.signal),
  );

  add(
    'wb_gui_list_sprint_entries',
    'Presentation helper: read explicitly authored retained annotations for GUI display; core owns pagination and policy.',
    z
      .strictObject(
        {
          workspaceId,
          recordKey: recordKey.optional(),
          stageId: z
            .string({ error: 'INVALID_ARGUMENTS: stageId must be a string' })
            .regex(/^stage-[a-z0-9][a-z0-9-]*$/, { error: 'INVALID_ARGUMENTS: stageId must match stage-<id>' })
            .optional(),
          activityKey: z
            .string({ error: 'INVALID_ARGUMENTS: activityKey must be a string' })
            .min(1, { error: 'INVALID_ARGUMENTS: activityKey must be non-empty' })
            .max(256, { error: 'INVALID_ARGUMENTS: activityKey must be <= 256 characters' })
            .regex(/\S/, { error: 'INVALID_ARGUMENTS: activityKey cannot be blank whitespace' })
            .optional(),
          sprintId: z
            .string({ error: 'INVALID_ARGUMENTS: sprintId must be a string' })
            .regex(/^sprint-[a-z0-9][a-z0-9._-]*$/, { error: 'INVALID_ARGUMENTS: sprintId must match sprint-<id>' })
            .optional(),
          limit: integer(500, 1, 'limit').optional(),
          cursor: page.cursor,
        },
        { error: 'INVALID_ARGUMENTS: invalid list_sprint_entries parameter' },
      )
      .refine(
        a =>
          (a.stageId === undefined || a.recordKey !== undefined) &&
          (a.activityKey === undefined || (a.recordKey === undefined && a.stageId === undefined)),
        {
          error:
            'INVALID_ARGUMENTS: stageId requires recordKey, and activityKey cannot be combined with recordKey or stageId',
        },
      ),
    ({ workspaceId, ...query }, context) => facade.getSprintHistory(workspaceId, query, context.mcpReq.signal),
  );

  add(
    'wb_gui_flow',
    'Presentation helper: read bounded semantic graph pages, lazy detail and selected task links for GUI flow presentation (agents should use orch.py directly for investigation). Follow returned cursors explicitly; node-view omits view.',
    flowQuerySchema,
    (args, context) => facade.getFlow(args, context.mcpReq.signal),
  );

  add(
    'wb_gui_get_record',
    'Presentation helper: read one admitted recordKey target for visual presentation; prefer orch.py/files for direct agent probing.',
    z.strictObject({ workspaceId, recordKey }, { error: 'INVALID_ARGUMENTS: invalid get_record parameter' }),
    args => facade.getRecord(args.workspaceId, args.recordKey),
  );

  add(
    'wb_gui_repository',
    'Presentation helper: read selected-workspace local repository selectors (itemKey/commit/path) for GUI presentation; use git/files/orch.py directly for agent probing. Full commit IDs required.',
    repositoryQuerySchema,
    (args, context) => facade.getRepository(args, context.mcpReq.signal),
  );

  add(
    'wb_gui_get_invocations',
    'Presentation helper: read selected-workspace retained rows for telemetry display. Optional from/to UTC timestamps filter started_at_utc.',
    z
      .strictObject(
        {
          workspaceId,
          section: z.enum(['frequency', 'latency', 'failures'], {
            error: 'INVALID_ARGUMENTS: section must be frequency, latency, or failures',
          }),
          from: instant.optional(),
          to: instant.optional(),
          ...page,
        },
        { error: 'INVALID_ARGUMENTS: invalid get_invocations parameter' },
      )
      .refine(
        a =>
          (a.from === undefined && a.to === undefined) ||
          (invocationInstant(a.from) !== null &&
            invocationInstant(a.to) !== null &&
            invocationInstant(a.from)! <= invocationInstant(a.to)!),
        { error: 'INVALID_ARGUMENTS: from and to must both be valid UTC timestamps with from <= to' },
      ),
    ({ workspaceId, section, from, to, ...page }) =>
      facade.getInvocations(workspaceId, section, page, from !== undefined && to !== undefined ? { from, to } : undefined),
  );

  add(
    'wb_gui_get_content',
    'Presentation helper: read an admitted contentRef slice (default 16384/max 65536 chars); prefer read_file for direct agent inspection.',
    z.strictObject(
      { workspaceId, contentRef, ...text },
      { error: 'INVALID_ARGUMENTS: invalid get_content parameter' },
    ),
    ({ workspaceId, contentRef, ...page }) => facade.getContent(workspaceId, contentRef, page),
  );

  const git = z
    .strictObject(
      {
        workspaceId,
        contentRef,
        operation: z.enum(['history', 'revision', 'diff'], {
          error: 'INVALID_ARGUMENTS: operation must be history, revision, or diff',
        }),
        commit: commit.optional(),
        from: commit.optional(),
        to: commit.optional(),
        cursor: page.cursor,
        limit: integer(50, 1, 'limit').optional(),
        ...text,
      },
      { error: 'INVALID_ARGUMENTS: invalid git parameter' },
    )
    .refine(
      a =>
        a.operation === 'history'
          ? a.commit === undefined &&
            a.from === undefined &&
            a.to === undefined &&
            a.offset === undefined &&
            a.maxChars === undefined
          : a.cursor === undefined &&
            a.limit === undefined &&
            (a.operation === 'revision'
              ? a.commit !== undefined && a.from === undefined && a.to === undefined
              : a.from !== undefined && a.to !== undefined && a.commit === undefined),
      {
        error:
          'INVALID_ARGUMENTS: history accepts cursor/limit only; revision requires commit; diff requires from and to',
      },
    );

  add(
    'wb_gui_git',
    'Exact admitted member file Git: history(default20/max50), revision(commit), diff(from/to); full commit IDs only.',
    git,
    ({ workspaceId, contentRef, ...query }) => facade.getGit(workspaceId, contentRef, query),
  );

  async function discover(options: { deadline?: number; signal?: AbortSignal }) {
    const read = () => runtime.discover(options);
    const result = options.deadline === undefined ? await read() : await admitPresentation(read, options.deadline, options.signal);
    if (!result.ok) throw new Error('RUNTIME_UNAVAILABLE');
    return result.handle;
  }

  add(
    'wb_gui_deep_link',
    'Link exactly one admitted record/content to the discovered local GUI; browser authentication remains required.',
    z
      .strictObject(
        { workspaceId, recordKey: recordKey.optional(), contentRef: contentRef.optional() },
        { error: 'INVALID_ARGUMENTS: invalid deep_link parameter' },
      )
      .refine(a => (a.recordKey !== undefined) !== (a.contentRef !== undefined), {
        error: 'INVALID_ARGUMENTS: pass exactly one of recordKey or contentRef',
      }),
    async ({ workspaceId, ...target }, context) => {
      const handle = await discover({ signal: context.mcpReq.signal });
      return facade.deepLink(workspaceId, target, handle.origin);
    },
  );

  add(
    'wb_gui_ensure_runtime',
    'Start or reuse the shared local GUI; requires the separate local-start launch grant and does not sign in or widen workspace access.',
    z.strictObject({}, { error: 'INVALID_ARGUMENTS: wb_gui_ensure_runtime accepts no arguments' }),
    async () => {
      if (!startup.granted) throw new Error('RUNTIME_START_GRANT_REQUIRED');
      const result = await runtime.ensure();
      return result.ok
        ? { status: result.status, origin: result.handle.origin, pid: result.handle.pid, instance_id: result.handle.instance_id }
        : { status: 'unavailable', reason: result.reason };
    },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  );

  add(
    'wb_gui_present',
    'Present an admitted workspace view (including overview, agenda, specifications, knowledge, rules, credentials, repository, flows, or remote) in an auto-connecting /p/:channelId channel (default when --grant-local-auto-present is active and pageHandle is omitted, or explicit channelMode:"auto") or an explicitly approved ordinary-tab pageHandle. Requires local-present (and local-auto-present for channelMode:"auto").',
    presentationInputSchema,
    async (input, context) => {
      let publicationAttempted = false;
      let admittedDestination: Observation<PresentDestination> | undefined;
      const signal = context.mcpReq.signal;

      try {
        if (!presentation.granted) throw new Error('PRESENTATION_GRANT_REQUIRED');

        const effectiveChannelMode =
          input.channelMode ??
          (input.pageHandle !== undefined
            ? 'pageHandle'
            : presentation.autoPresentGranted
              ? 'auto'
              : 'pageHandle');

        if (effectiveChannelMode === 'auto') {
          if (!presentation.autoPresentGranted) throw new Error('AUTO_PRESENT_GRANT_REQUIRED');
          if (input.pageHandle) throw new Error('INVALID_ARGUMENTS');
        } else {
          if (!input.pageHandle) throw new Error('PAGE_HANDLE_REQUIRED');
        }

        const effectiveInput: PresentationInput = { ...input, channelMode: effectiveChannelMode };

        const admissionDeadline = Date.now() + 15000;
        const handle = await discover({ deadline: admissionDeadline, signal });
        const destination = await admitPresentation(
          () =>
            facade.presentDestination(
              effectiveInput.workspaceId,
              effectiveInput.view,
              {
                recordKey: effectiveInput.recordKey,
                contentRef: effectiveInput.contentRef,
                modelId: effectiveInput.modelId,
                nodeId: effectiveInput.nodeId,
                flowView: effectiveInput.flowView,
                repositoryId: effectiveInput.repositoryId,
                itemKey: effectiveInput.itemKey,
                commit: effectiveInput.commit,
                path: effectiveInput.path,
                ...(effectiveInput.section !== undefined ? { section: effectiveInput.section } : {}),
              },
              handle.origin,
              signal,
            ),
          admissionDeadline,
          signal,
        );
        admittedDestination = destination;
        if (signal?.aborted) throw new Error('PRESENTATION_CANCELLED');
        if (Date.now() >= admissionDeadline) throw new Error('PRESENTATION_EXPIRED');
        if (!presentation.publish) {
          return {
            ...destination,
            hint: PRESENTATION_HINTS.PUBLISHER_UNAVAILABLE,
            data: { ...destination.data, delivery: { status: 'not_delivered', reason: 'PUBLISHER_UNAVAILABLE' } },
          };
        }
        publicationAttempted = true;
        const publishDeadline = Date.now() + 5000;
        const published = await presentation.publish(effectiveInput, destination, publishDeadline, signal, handle);
        if (published.data.delivery.status !== 'applied') {
          const hintKey = published.data.delivery.previousChannelRevoked
            ? 'CHANNEL_REVOKED'
            : published.data.delivery.reason;
          const hint = hintKey ? PRESENTATION_HINTS[hintKey] : undefined;
          if (hint) return { ...published, hint };
        }
        return published;
      } catch (error) {
        const code = failureCode(error);
        if (code === 'CHANNEL_NOT_OPEN' && admittedDestination) {
          return {
            ...admittedDestination,
            hint: PRESENTATION_HINTS.CHANNEL_NOT_OPEN,
            data: { ...admittedDestination.data, delivery: { status: 'not_delivered' as const, reason: 'CHANNEL_NOT_OPEN' } },
          };
        }
        throw new PresentationFailure(
          input.workspaceId,
          {
            status: publicationAttempted ? 'unknown' : 'not_delivered',
            reason: publicationAttempted ? 'APPLICATION_UNKNOWN' : code,
          },
          code,
        );
      }
    },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  );

  async function interact(
    input: Exclude<InteractionRequest, { operation: 'register' | 'renew' | 'close' }>,
    context: ServerContext,
  ) {
    if (!presentation.granted) throw new Error('PRESENTATION_GRANT_REQUIRED');
    const handle = await discover({ deadline: Date.now() + 5000, signal: context.mcpReq.signal });
    if (!presentation.interact) throw new Error('INTERACTION_UNAVAILABLE');
    return presentation.interact(input, context.mcpReq.signal, handle);
  }

  add(
    'wb_gui_prepare_attachment',
    'Prepare an exact copied wbgui1. page reference for this isolated adapter owner. The request automatically reaches that exact authenticated page; genuine page-local approval is required. Shared adapters share one owner. No private proof enters tool I/O.',
    z.strictObject(
      { workspaceId, reference: publicReferenceInput },
      { error: 'INVALID_ARGUMENTS: invalid prepare_attachment parameter' },
    ),
    async (args, context) => interact({ operation: 'prepare', ...args }, context),
    { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  );

  add(
    'wb_gui_get_attachment',
    'Read authoritative pairing status for this owner. Only ready returns an owned page handle; request delivery alone grants nothing.',
    z.strictObject({ requestRef: interactionId }, { error: 'INVALID_ARGUMENTS: invalid get_attachment parameter' }),
    async (args, context) => interact({ operation: 'status', ...args }, context),
  );

  add(
    'wb_gui_list_pages',
    'List ready pages owned by this isolated adapter owner, including active auto-channels (mode: "channel", with channelId) and explicitly approved manual tabs (mode: "pageHandle"). Unpaired and foreign pages are excluded.',
    z.strictObject({}, { error: 'INVALID_ARGUMENTS: wb_gui_list_pages accepts no arguments' }),
    async (_args, context) => interact({ operation: 'pages' }, context),
  );

  add(
    'wb_gui_page_capabilities',
    'Discover the existing registered presentation operation for an exact current owned pageHandle or auto-channel handle.',
    z.strictObject(
      { pageHandle: interactionId },
      { error: 'INVALID_ARGUMENTS: invalid page_capabilities parameter' },
    ),
    async (args, context) => interact({ operation: 'capabilities', ...args }, context),
  );

  add(
    'wb_gui_detach_page',
    'Revoke this owner’s exact manual page binding or permanently revoke an owned mode:"channel" auto-channel (and any bound wb_present_session) without closing the tab.',
    z.strictObject({ pageHandle: interactionId }, { error: 'INVALID_ARGUMENTS: invalid detach_page parameter' }),
    async (args, context) => interact({ operation: 'detach', ...args }, context),
    { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  );
}
