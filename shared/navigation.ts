import * as z from 'zod/v4';
const error='SELECTION_UNAVAILABLE';
export const workspaceIdSchema=z.string({error}).min(1,{error}).max(128,{error}).regex(/^[^\u0000-\u001f\u007f/\\]+$/,{error});
export const recordKeySchema=z.string({error}).regex(/^[a-f0-9]{64}$/,{error});
export const contentRefSchema=z.string({error}).regex(/^[a-f0-9]{32}$/,{error});
export const workspaceViewSchema=z.enum(['overview','agenda','specifications','knowledge','rules','credentials','repository','flows','remote'],{error});
export type WorkspaceView=z.output<typeof workspaceViewSchema>;
export const PRESENTATION_SECTIONS=['overview','requirements','questions','flows','timeline','phase','task','raw'] as const;
export const sectionAnchorSchema=z.enum(PRESENTATION_SECTIONS,{error});
export type SectionAnchor=z.output<typeof sectionAnchorSchema>;
export const repositorySelectionFields={
 repositoryId:z.string({error}).min(1,{error}).max(256,{error}).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/,{error}).optional(),
 itemKey:recordKeySchema.optional(),commit:z.string({error}).regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/,{error}).optional(),
 path:z.string({error}).min(1,{error}).max(4096,{error}).refine(v=>!v.startsWith('/')&&!v.includes('\\')&&!/[\x00-\x1f\x7f]/.test(v)&&!v.replace(/\/$/,'').split('/').some(p=>!p||p==='.'||p==='..'),{error}).optional(),
};
export const flowSelectionFields={modelId:z.string({error}).regex(/^model-[a-z0-9][a-z0-9-]*$/,{error}).optional(),nodeId:z.string({error}).max(256).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/,{error}).optional(),flowView:z.enum(['business','implementation'],{error}).optional()};
interface TargetFields {repositoryId?:string;itemKey?:string;commit?:string;path?:string;recordKey?:string;contentRef?:string;specificationKey?:string;taskKey?:string;modelId?:string;nodeId?:string;flowView?:string;workspaceView?:string;section?:SectionAnchor}
export function validFlowTarget(v:TargetFields):boolean {
 const flow=!!(v.modelId||v.nodeId||v.flowView);if(!flow)return true;
 if(v.contentRef||v.repositoryId||v.itemKey||v.commit||v.path||v.taskKey)return false;
 return v.workspaceView==='flows'?!v.recordKey&&!v.specificationKey&&!v.flowView&&(!v.nodeId||!!v.modelId):v.workspaceView==='specifications'&&!v.modelId&&!!v.recordKey&&!!v.flowView;
}
export function validRepositoryTarget(v:TargetFields):boolean {
 const repository=!!v.repositoryId,fields=!!(v.itemKey||v.commit||v.path),artifact=!!(v.recordKey||v.contentRef||v.specificationKey||v.taskKey);
 return (!fields||repository)&&(!repository||!artifact)&&(!v.path||!!v.commit);
}
/** Existing issued artifact links retain their optional workspaceView. */
export const selectionSchema=z.strictObject({workspaceId:workspaceIdSchema,workspaceView:workspaceViewSchema.optional(),recordKey:recordKeySchema.optional(),contentRef:contentRefSchema.optional(),specificationKey:recordKeySchema.optional(),taskKey:recordKeySchema.optional(),section:sectionAnchorSchema.optional(),...repositorySelectionFields,...flowSelectionFields},{error})
 .refine(v=>validRepositoryTarget(v)&&validFlowTarget(v)&&(!v.repositoryId||v.workspaceView==='repository')&&(v.workspaceView!=='repository'||!v.recordKey&&!v.contentRef&&!v.specificationKey&&!v.taskKey)&&(v.workspaceView!=='flows'||!v.recordKey&&!v.contentRef&&!v.specificationKey&&!v.taskKey)&&(v.workspaceView!=='remote'||!v.recordKey&&!v.contentRef&&!v.specificationKey&&!v.taskKey),{error});
export type Selection=z.output<typeof selectionSchema>;
export function encodeSelection(selection:Selection):string {const result=selectionSchema.safeParse(selection);if(!result.success)throw new Error(error);return '#wb='+encodeURIComponent(JSON.stringify(result.data));}
export function decodeSelection(fragment:string):Selection|null {if(fragment.length>16384||!fragment.startsWith('#wb='))return null;try{const result=selectionSchema.safeParse(JSON.parse(decodeURIComponent(fragment.slice(4))));return result.success?result.data:null}catch{return null}}
