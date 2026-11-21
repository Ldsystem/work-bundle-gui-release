import * as z from 'zod/v4';
import { contentRefSchema,recordKeySchema,selectionSchema,sectionAnchorSchema,workspaceIdSchema,workspaceViewSchema,repositorySelectionFields,validRepositoryTarget,flowSelectionFields,validFlowTarget } from './navigation.ts';

const error='INVALID_ARGUMENTS';
export const presentationClientIdSchema=z.string({error}).min(1,{error}).max(128,{error}).regex(/^[A-Za-z0-9_-]+$/,{error});
export const channelModeSchema=z.enum(['auto','pageHandle'],{error});
export type ChannelMode=z.output<typeof channelModeSchema>;
export const presentationTargetSchema=z.strictObject({recordKey:recordKeySchema.optional(),contentRef:contentRefSchema.optional(),section:sectionAnchorSchema.optional(),...repositorySelectionFields,...flowSelectionFields},{error})
 .refine(target=>(target.recordKey===undefined||target.contentRef===undefined)&&validRepositoryTarget(target),{error});
export const presentationInputSchema=z.strictObject({
 workspaceId:workspaceIdSchema,
 view:workspaceViewSchema,
 recordKey:recordKeySchema.optional(),
 contentRef:contentRefSchema.optional(),
 section:sectionAnchorSchema.optional(),
 ...repositorySelectionFields,
 ...flowSelectionFields,
 channelMode:channelModeSchema.optional(),
 pageHandle:z.string({error}).regex(/^[a-f0-9]{32}$/,{error}).optional(),
},{error}).refine(input=>(input.recordKey===undefined||input.contentRef===undefined)&&!(input.channelMode==='auto'&&input.pageHandle!==undefined)&&validRepositoryTarget(input)&&validFlowTarget({...input,workspaceView:input.view})&&(!input.repositoryId||input.view==='repository')&&(input.view!=='repository'||!input.recordKey&&!input.contentRef)&&(input.view!=='flows'||!input.recordKey&&!input.contentRef),{error});
export type PresentationInput=z.output<typeof presentationInputSchema>;
export type PresentationTarget=z.output<typeof presentationTargetSchema>;
export const presentationSelectionSchema=selectionSchema.safeExtend({workspaceView:workspaceViewSchema});
export type PresentationSelection=z.output<typeof presentationSelectionSchema>;
export const presentationDeliverySchema=z.strictObject({
 status:z.enum(['applied','not_delivered','rejected','unknown']),
 reason:z.string().min(1).max(256).optional(),
 clientId:presentationClientIdSchema.optional(),
});
export type PresentationDelivery=z.output<typeof presentationDeliverySchema>;
export const presentationClientSchema=z.strictObject({clientId:presentationClientIdSchema,workspaceId:workspaceIdSchema.or(z.literal('')),workspaceView:workspaceViewSchema});
export type PresentationClient=z.output<typeof presentationClientSchema>;
export const presentDestinationSchema=z.strictObject({url:z.string().url(),selection:presentationSelectionSchema});
export type PresentDestination=z.output<typeof presentDestinationSchema>;
export const presentationDataSchema=presentDestinationSchema.extend({delivery:presentationDeliverySchema,clients:z.array(presentationClientSchema).max(100).optional()});
export type PresentationData=z.output<typeof presentationDataSchema>;
