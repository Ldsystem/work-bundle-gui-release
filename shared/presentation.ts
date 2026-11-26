import * as z from 'zod/v4';
import {
  contentRefSchema,
  flowSelectionFields,
  recordKeySchema,
  repositorySelectionFields,
  sectionAnchorSchema,
  selectionSchema,
  validFlowTarget,
  validRepositoryTarget,
  workspaceIdSchema,
  workspaceViewSchema,
} from './navigation.ts';

const error = 'INVALID_ARGUMENTS';

export const presentationClientIdSchema = z
  .string({ error: 'INVALID_ARGUMENTS: clientId must be a non-empty ASCII identifier' })
  .min(1, { error: 'INVALID_ARGUMENTS: clientId must be non-empty' })
  .max(128, { error: 'INVALID_ARGUMENTS: clientId must be <= 128 characters' })
  .regex(/^[A-Za-z0-9_-]+$/, { error: 'INVALID_ARGUMENTS: clientId contains unsupported characters' });

export const channelModeSchema = z.enum(['auto', 'pageHandle', 'pane'], {
  error: 'INVALID_ARGUMENTS: channelMode must be "auto", "pageHandle", or "pane"',
});
export type ChannelMode = z.output<typeof channelModeSchema>;

export const artifactIdSelectorSchema = z
  .string({ error: 'INVALID_ARGUMENTS: artifact selector ID must be a string' })
  .min(1, { error: 'INVALID_ARGUMENTS: artifact selector ID must be non-empty' })
  .max(128, { error: 'INVALID_ARGUMENTS: artifact selector ID must be <= 128 characters' })
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/, {
    error: 'INVALID_ARGUMENTS: artifact selector ID contains invalid characters',
  });

export const presentationTargetSchema = z
  .strictObject(
    {
      recordKey: recordKeySchema.optional(),
      contentRef: contentRefSchema.optional(),
      section: sectionAnchorSchema.optional(),
      ...repositorySelectionFields,
      ...flowSelectionFields,
    },
    { error },
  )
  .superRefine((target, ctx) => {
    if (target.recordKey !== undefined && target.contentRef !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'INVALID_ARGUMENTS: pass either recordKey or contentRef, not both',
      });
    }
    if (!validRepositoryTarget(target)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'INVALID_ARGUMENTS: repository selectors (itemKey, commit, path) require repositoryId, path requires commit, and repository targets cannot be combined with recordKey/contentRef',
      });
    }
  });

export const presentationInputSchema = z
  .strictObject(
    {
      workspaceId: workspaceIdSchema,
      view: workspaceViewSchema,
      recordKey: recordKeySchema.optional(),
      contentRef: contentRefSchema.optional(),
      section: sectionAnchorSchema.optional(),
      ...repositorySelectionFields,
      ...flowSelectionFields,
      channelMode: channelModeSchema.optional(),
      pageHandle: z
        .string({ error: 'INVALID_ARGUMENTS: pageHandle must be a 32-hex string' })
        .regex(/^[a-f0-9]{32}$/, { error: 'INVALID_ARGUMENTS: pageHandle must be 32 lowercase hex characters' })
        .optional(),
    },
    { error: 'INVALID_ARGUMENTS: unrecognized or malformed presentation parameter' },
  )
  .superRefine((input, ctx) => {
    if (input.recordKey !== undefined && input.contentRef !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message:
          'INVALID_ARGUMENTS: pass either recordKey or contentRef, not both (use recordKey to present a record or contentRef to present raw content)',
      });
    }
    if ((input.channelMode === 'auto' || input.channelMode === 'pane') && input.pageHandle !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'INVALID_ARGUMENTS: pageHandle cannot be supplied when channelMode is "auto" or "pane"',
      });
    }
    if (
      !validRepositoryTarget(input) ||
      (input.repositoryId && input.view !== 'repository') ||
      (input.view === 'repository' && (input.recordKey || input.contentRef))
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'INVALID_ARGUMENTS: repository selectors require view "repository", path requires commit, and cannot be combined with recordKey/contentRef',
      });
    }
    if (
      !validFlowTarget({ ...input, workspaceView: input.view }) ||
      (input.view === 'flows' && (input.recordKey || input.contentRef))
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'INVALID_ARGUMENTS: flow selectors require view "flows" (with modelId, optional nodeId) or view "specifications" (with recordKey and flowView), and view "flows" cannot be combined with recordKey/contentRef',
      });
    }
  });

export type PresentationInput = z.output<typeof presentationInputSchema>;
export type PresentationTarget = z.output<typeof presentationTargetSchema>;

export const presentationSelectionSchema = selectionSchema.safeExtend({ workspaceView: workspaceViewSchema });
export type PresentationSelection = z.output<typeof presentationSelectionSchema>;

export const presentationDeliverySchema = z.strictObject({
  status: z.enum(['applied', 'not_delivered', 'rejected', 'unknown']),
  reason: z.string().min(1).max(256).optional(),
  clientId: presentationClientIdSchema.optional(),
});
export type PresentationDelivery = z.output<typeof presentationDeliverySchema>;

export const presentationClientSchema = z.strictObject({
  clientId: presentationClientIdSchema,
  workspaceId: workspaceIdSchema.or(z.literal('')),
  workspaceView: workspaceViewSchema,
});
export type PresentationClient = z.output<typeof presentationClientSchema>;

export const presentDestinationSchema = z.strictObject({
  url: z.string().url(),
  selection: presentationSelectionSchema,
});
export type PresentDestination = z.output<typeof presentDestinationSchema>;

export const presentationDataSchema = presentDestinationSchema.extend({
  delivery: presentationDeliverySchema,
  clients: z.array(presentationClientSchema).max(100).optional(),
});
export type PresentationData = z.output<typeof presentationDataSchema>;

/** Pane-only delivery (channelMode: "pane") may omit url when the HTTP GUI runtime is stopped. */
export const panePresentationDataSchema = z.strictObject({
  url: z.string().url().optional(),
  selection: presentationSelectionSchema,
  delivery: presentationDeliverySchema,
  clients: z.array(presentationClientSchema).max(100).optional(),
});
export type PanePresentationData = z.output<typeof panePresentationDataSchema>;
export type AnyPresentationData = PresentationData | PanePresentationData;
