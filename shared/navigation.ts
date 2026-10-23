import * as z from 'zod/v4';

const error='SELECTION_UNAVAILABLE';
export const workspaceIdSchema=z.string({error}).min(1,{error}).max(128,{error}).regex(/^[^\u0000-\u001f\u007f/\\]+$/,{error});
export const recordKeySchema=z.string({error}).regex(/^[a-f0-9]{64}$/,{error});
export const contentRefSchema=z.string({error}).regex(/^[a-f0-9]{32}$/,{error});
export const workspaceViewSchema=z.enum(['overview','agenda','specifications','knowledge','rules','credentials'],{error});
export type WorkspaceView=z.output<typeof workspaceViewSchema>;
/** The browser and destination producer share one closed, browser-safe contract.
 * workspaceView stays optional for previously issued artifact/content links. */
export const selectionSchema=z.strictObject({
 workspaceId:workspaceIdSchema,
 workspaceView:workspaceViewSchema.optional(),
 recordKey:recordKeySchema.optional(),
 contentRef:contentRefSchema.optional(),
 specificationKey:recordKeySchema.optional(),
 taskKey:recordKeySchema.optional(),
},{error});
export type Selection=z.output<typeof selectionSchema>;
export function encodeSelection(selection:Selection):string {
 const result=selectionSchema.safeParse(selection);if(!result.success)throw new Error(error);
 return '#wb='+encodeURIComponent(JSON.stringify(result.data));
}
export function decodeSelection(fragment:string):Selection|null {
 if(fragment.length>2048||!fragment.startsWith('#wb='))return null;
 try{const result=selectionSchema.safeParse(JSON.parse(decodeURIComponent(fragment.slice(4))));return result.success?result.data:null}catch{return null}
}
