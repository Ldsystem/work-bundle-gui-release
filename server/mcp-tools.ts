import { flowQuerySchema } from '../shared/semantic-flows.ts';
import { McpServer, type ToolCallback, type ServerContext } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { ObservationFacade } from './facade.ts';
import {
  artifactIdSelectorSchema,
  presentationInputSchema,
  type AnyPresentationData,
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
import { encodeSelection, sectionAnchorSchema, workspaceViewSchema } from '../shared/navigation.ts';
import {
  buildPresentationCardFromResult,
  PRESENTATION_APP_URI,
  PRESENTATION_PANE_META,
  PRESENTATION_TOOL_META,
  registerPresentationAppResource,
} from './mcp-app.ts';
import { buildPanePayload, handleAppQuery } from './mcp-app-data.ts';
import type { AppQueryRequest } from '../src/mcp-app/types.ts';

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
safeCodes.add('AUTO_PRESENT_GRANT_REQUIRED');

const PRESENTATION_HINTS: Record<string, string> = {
  AUTO_PRESENT_GRANT_REQUIRED:
    'Auto-present requires --grant-local-auto-present. Use channelMode: "pane" to render inside the MCP App pane, or pass a paired pageHandle.',
  PAGE_HANDLE_REQUIRED:
    'Pass an approved pageHandle from wb_gui_get_attachment, or use channelMode: "pane" (or channelMode: "auto" when granted).',
  PRESENTATION_GRANT_REQUIRED:
    'Presentation mutations require --grant-local-present. Use wb_gui_open_presentation_pane for read-only pane presentation.',
  PRESENTATION_EXPIRED:
    'The presentation admission or publish deadline expired before delivery completed; retry the request.',
  RUNTIME_UNAVAILABLE:
    'The local WorkBundle HTTP GUI runtime is not running. Use channelMode: "pane" for runtime-free pane rendering, or start it with wb_gui_ensure_runtime.',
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

const openPaneSchema = z
  .strictObject(
    {
      workspaceId: workspaceId.optional(),
      view: workspaceViewSchema.optional(),
      section: sectionAnchorSchema.optional(),
      recordKey: recordKey.optional(),
      specificationId: artifactIdSelectorSchema.optional(),
      planId: artifactIdSelectorSchema.optional(),
      taskId: artifactIdSelectorSchema.optional(),
      modelId: modelId.optional(),
      nodeId: nodeId.optional(),
      flowView: flowView.optional(),
    },
    { error: 'INVALID_ARGUMENTS: unrecognized or malformed presentation pane parameter' },
  )
  .superRefine((args, ctx) => {
    const primaryKeys = [args.recordKey, args.specificationId, args.planId, args.taskId].filter(
      v => v !== undefined,
    );
    if (primaryKeys.length > 1) {
      ctx.addIssue({
        code: 'custom',
        message:
          'INVALID_ARGUMENTS: pass at most one primary artifact selector (recordKey, specificationId, planId, or taskId)',
      });
    }
    const hasArtifact = primaryKeys.length > 0;
    if (args.modelId !== undefined) {
      if (hasArtifact || args.flowView !== undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'INVALID_ARGUMENTS: modelId cannot be combined with artifact selectors or flowView',
        });
      }
      if (args.view !== undefined && args.view !== 'flows') {
        ctx.addIssue({
          code: 'custom',
          message: 'INVALID_ARGUMENTS: modelId requires view "flows" when view is specified',
        });
      }
    }
    if (args.flowView !== undefined) {
      if (!hasArtifact) {
        ctx.addIssue({
          code: 'custom',
          message: 'INVALID_ARGUMENTS: flowView requires a primary artifact selector (recordKey, specificationId, planId, or taskId)',
        });
      }
      if (args.view !== undefined && args.view !== 'specifications') {
        ctx.addIssue({
          code: 'custom',
          message: 'INVALID_ARGUMENTS: flowView requires view "specifications" when view is specified',
        });
      }
    }
    if (args.nodeId !== undefined && args.modelId === undefined && !hasArtifact) {
      ctx.addIssue({
        code: 'custom',
        message: 'INVALID_ARGUMENTS: nodeId requires modelId or a primary artifact selector',
      });
    }
    if (hasArtifact && (args.view === 'repository' || args.view === 'flows')) {
      ctx.addIssue({
        code: 'custom',
        message: 'INVALID_ARGUMENTS: primary artifact selectors cannot be combined with view "repository" or "flows"',
      });
    }
  });

const appQuerySchema = z.discriminatedUnion('operation', [
  z.strictObject(
    {
      operation: z.literal('workspace_overview'),
      workspaceId: workspaceId.optional(),
    },
    { error: 'INVALID_ARGUMENTS: invalid workspace_overview query parameter' },
  ),
  z
    .strictObject(
      {
        operation: z.literal('artifact_detail'),
        workspaceId,
        recordKey: recordKey.optional(),
        specificationId: artifactIdSelectorSchema.optional(),
        planId: artifactIdSelectorSchema.optional(),
        taskId: artifactIdSelectorSchema.optional(),
        section: sectionAnchorSchema.optional(),
      },
      { error: 'INVALID_ARGUMENTS: invalid artifact_detail query parameter' },
    )
    .refine(
      a => [a.recordKey, a.specificationId, a.planId, a.taskId].filter(v => v !== undefined).length <= 1,
      {
        error:
          'INVALID_ARGUMENTS: pass at most one primary artifact selector (recordKey, specificationId, planId, or taskId)',
      },
    ),
  z.strictObject(
    {
      operation: z.literal('semantic_flow'),
      workspaceId,
      modelId: modelId.optional(),
      nodeId: nodeId.optional(),
      scope: z
        .enum(['roots', 'children', 'detail'], {
          error: 'INVALID_ARGUMENTS: scope must be "roots", "children", or "detail"',
        })
        .optional(),
      parentId: nodeId.optional(),
    },
    { error: 'INVALID_ARGUMENTS: invalid semantic_flow query parameter' },
  ),
  z.strictObject(
    {
      operation: z.literal('workspace_context'),
      workspaceId,
      category: z
        .enum(['all', 'agenda', 'knowledge', 'repositories'], {
          error: 'INVALID_ARGUMENTS: category must be "all", "agenda", "knowledge", or "repositories"',
        })
        .optional(),
    },
    { error: 'INVALID_ARGUMENTS: invalid workspace_context query parameter' },
  ),
]);

/** SDK schema validation precedes handlers; facade enforces current bindings and exact refs again. */
export function registerMcpTools(
  server: McpServer,
  facade: ObservationFacade,
  runtime: RuntimeToolClient,
  presentation: PresentationToolOptions = { granted: false },
  startup: StartupToolOptions = { granted: false },
): void {
  registerPresentationAppResource(server);

  function add<S extends z.ZodType>(
    name: string,
    description: string,
    inputSchema: S,
    read: (args: z.output<S>, context: ServerContext) => Promise<unknown>,
    hints = annotations,
    meta?: Record<string, unknown>,
    title?: string,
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
      { ...(title ? { title } : {}), description, inputSchema, annotations: hints, ...(meta ? { _meta: meta } : {}) },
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

  async function safeHydrateCard(
    input: PresentationInput,
    obs: Observation<AnyPresentationData>,
    signal?: AbortSignal,
  ) {
    let hydrated: Partial<Parameters<typeof buildPresentationCardFromResult>[2]> | undefined;
    try {
      const pane = await buildPanePayload(
        facade,
        runtime,
        {
          workspaceId: input.workspaceId,
          view: input.view,
          section: input.section,
          recordKey: input.recordKey ?? obs.data.selection.recordKey,
          contentRef: input.contentRef,
          modelId: input.modelId,
          nodeId: input.nodeId,
          flowView: input.flowView,
          repositoryId: input.repositoryId,
          itemKey: input.itemKey,
          commit: input.commit,
          path: input.path,
          url: obs.data.url,
          delivery: obs.data.delivery,
          skipDiscover: true,
          suppressMissingWorkspaceError: true,
        },
        signal,
      );
      const hasRichWorkspace = Boolean(pane.card.artifact || pane.card.workspaceLabel || pane.card.semanticFlow);
      hydrated = {
        ...pane.cardInput,
        title: pane.card.artifact ? pane.card.title : undefined,
        summary: hasRichWorkspace && obs.data.delivery.status === 'applied' ? pane.cardInput.summary : undefined,
      };
    } catch {
      hydrated = undefined;
    }
    return buildPresentationCardFromResult(input, obs, hydrated);
  }

  add(
    'wb_gui_present',
    'Present an admitted workspace view in the MCP App pane (channelMode:"pane"), an auto-connecting /p/:channelId channel (channelMode:"auto"), or an explicitly approved pageHandle. Requires local-present (and local-auto-present for channelMode:"auto").',
    presentationInputSchema,
    async (input, context) => {
      let publicationAttempted = false;
      let admittedDestination: Observation<PresentDestination> | undefined;
      const signal = context.mcpReq.signal;

      const withCard = async (obs: Observation<AnyPresentationData>) => ({
        ...obs,
        presentationCard: await safeHydrateCard(input, obs, signal),
      });

      try {
        if (!presentation.granted) throw new Error('PRESENTATION_GRANT_REQUIRED');

        if (input.channelMode === 'pane') {
          if (input.pageHandle) throw new Error('INVALID_ARGUMENTS');
          const admissionDeadline = Date.now() + 15000;
          let liveOrigin: string | undefined;
          try {
            const discovered = await admitPresentation(
              () => runtime.discover({ deadline: admissionDeadline, signal }),
              admissionDeadline,
              signal,
            );
            if (discovered.ok) liveOrigin = discovered.handle.origin;
          } catch (error) {
            if (error instanceof Error && (error.message === 'PRESENTATION_CANCELLED' || error.message === 'PRESENTATION_EXPIRED')) {
              throw error;
            }
            liveOrigin = undefined;
          }

          const target = {
            recordKey: input.recordKey,
            contentRef: input.contentRef,
            modelId: input.modelId,
            nodeId: input.nodeId,
            flowView: input.flowView,
            repositoryId: input.repositoryId,
            itemKey: input.itemKey,
            commit: input.commit,
            path: input.path,
            ...(input.section !== undefined ? { section: input.section } : {}),
          };

          let selection: PresentDestination['selection'];
          let liveUrl: string | undefined;

          if (typeof facade.presentDestination === 'function') {
            const destination = await admitPresentation(
              () => facade.presentDestination(input.workspaceId, input.view, target, liveOrigin, signal),
              admissionDeadline,
              signal,
            );
            selection = destination.data.selection;
            if (liveOrigin) {
              liveUrl = destination.data.url;
            }
          } else {
            const cleanTarget = Object.fromEntries(
              Object.entries(target).filter(([, v]) => v !== undefined),
            );
            selection = { workspaceId: input.workspaceId, workspaceView: input.view, ...cleanTarget };
            if (liveOrigin) {
              try {
                liveUrl = `${liveOrigin}/${encodeSelection(selection)}`;
              } catch {
                liveUrl = `${liveOrigin}/`;
              }
            }
          }

          if (signal?.aborted) throw new Error('PRESENTATION_CANCELLED');
          if (Date.now() >= admissionDeadline) throw new Error('PRESENTATION_EXPIRED');

          const delivery: PresentationDelivery = { status: 'applied', reason: 'MCP_APP_PANE' };
          const paneObs: Observation<AnyPresentationData> = {
            state: 'available',
            provenance: { workspaceId: input.workspaceId, source: 'mcp-app-pane' },
            data: {
              selection,
              ...(liveUrl ? { url: liveUrl } : {}),
              delivery,
            },
          };
          return await withCard(paneObs);
        }

        if (input.channelMode === 'auto') {
          if (!presentation.autoPresentGranted) throw new Error('AUTO_PRESENT_GRANT_REQUIRED');
          if (input.pageHandle) throw new Error('INVALID_ARGUMENTS');
        } else {
          if (!input.pageHandle) throw new Error('PAGE_HANDLE_REQUIRED');
        }

        const admissionDeadline = Date.now() + 15000;
        const handle = await discover({ deadline: admissionDeadline, signal });
        const destination = await admitPresentation(
          () =>
            facade.presentDestination(
              input.workspaceId,
              input.view,
              {
                recordKey: input.recordKey,
                contentRef: input.contentRef,
                modelId: input.modelId,
                nodeId: input.nodeId,
                flowView: input.flowView,
                repositoryId: input.repositoryId,
                itemKey: input.itemKey,
                commit: input.commit,
                path: input.path,
                ...(input.section !== undefined ? { section: input.section } : {}),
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
          return await withCard({
            ...destination,
            data: { ...destination.data, delivery: { status: 'not_delivered', reason: 'PUBLISHER_UNAVAILABLE' } },
          });
        }
        publicationAttempted = true;
        const publishDeadline = Date.now() + 5000;
        return await withCard(await presentation.publish(input, destination, publishDeadline, signal, handle));
      } catch (error) {
        const code = failureCode(error);
        if (code === 'CHANNEL_NOT_OPEN' && admittedDestination) {
          return await withCard({
            ...admittedDestination,
            data: { ...admittedDestination.data, delivery: { status: 'not_delivered' as const, reason: 'CHANNEL_NOT_OPEN' } },
          });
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
    PRESENTATION_TOOL_META,
  );

  add(
    'wb_gui_open_presentation_pane',
    'Open the read-only WorkBundle presentation side pane or sidebar view. Accepts empty {} input or optional workspace/artifact/flow selectors and returns a rich non-secret workspace presentation card.',
    openPaneSchema,
    async (args, context) => {
      const pane = await buildPanePayload(facade, runtime, args, context.mcpReq.signal);
      return {
        state: pane.state,
        provenance: {
          source: 'local-gui-presentation-pane',
          ...(pane.effectiveWorkspaceId ? { workspaceId: pane.effectiveWorkspaceId } : {}),
        },
        data: {
          workspaces: pane.workspaces,
          ...(pane.url ? { url: pane.url } : {}),
        },
        presentationCard: pane.card,
      };
    },
    annotations,
    PRESENTATION_PANE_META,
    'WorkBundle',
  );

  add(
    'wb_gui_app_query',
    'App-only read-only interactive query endpoint for the WorkBundle MCP App pane (workspace_overview, artifact_detail, semantic_flow, workspace_context).',
    appQuerySchema,
    (args, context) => handleAppQuery(facade, runtime, args as AppQueryRequest, context.mcpReq.signal),
    annotations,
    { ui: { resourceUri: PRESENTATION_APP_URI, visibility: ['app'] } },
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
    'List only ready pages explicitly approved for this isolated adapter owner. Unpaired and foreign pages are excluded.',
    z.strictObject({}, { error: 'INVALID_ARGUMENTS: wb_gui_list_pages accepts no arguments' }),
    async (_args, context) => interact({ operation: 'pages' }, context),
  );

  add(
    'wb_gui_page_capabilities',
    'Discover the existing registered presentation operation for an exact current owned page handle.',
    z.strictObject(
      { pageHandle: interactionId },
      { error: 'INVALID_ARGUMENTS: invalid page_capabilities parameter' },
    ),
    async (args, context) => interact({ operation: 'capabilities', ...args }, context),
  );

  add(
    'wb_gui_detach_page',
    'Revoke this owner’s exact page binding without closing the tab or stopping ordinary page reads. Fresh approval is required to attach again.',
    z.strictObject({ pageHandle: interactionId }, { error: 'INVALID_ARGUMENTS: invalid detach_page parameter' }),
    async (args, context) => interact({ operation: 'detach', ...args }, context),
    { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  );
}
