import * as z from 'zod/v4';
import {LIVE_SKILL_HARNESS_IDS,type LiveSkillHarnessId} from './contracts.ts';

export const REFERENCE_PREFIX='wbgui1.';
export const REFERENCE_LIMIT=2048;
export const REFERENCE_BYTES=1536;
export const CHANNEL_ROUTE_PREFIX='/p/';
export const CHANNEL_BOOT_PROOF_META='wb-channel-proof';
export const interactionId=z.string().regex(/^[a-f0-9]{32}$/);
export const channelIdSchema=interactionId;
export const channelBootProofSchema=z.string().regex(/^[a-f0-9]{64}$/);
export type ChannelAttachMode='channel'|'pageHandle';
export interface InteractionPageSummary {
 pageHandle:string;
 mode:ChannelAttachMode;
 channelId?:string;
 documentRef:string;
 workspaceId:string;
 ready:boolean;
 connectedAt:number;
 expiresAt:number;
 operations:string[];
}
export function parseChannelPath(pathname:string):string|null {
 const match=/^\/p\/([a-f0-9]{32})$/.exec(pathname);
 return match?match[1]:null;
}
export const pageReferenceSchema=z.strictObject({
 kind:z.literal('interactive-page-reference'),version:z.literal(1),application:z.literal('work-bundle-gui'),
 runtimeRef:z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/),documentRef:interactionId,
 expiresAt:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),bootstrapMode:z.literal('reference-rendezvous-v1'),
});
export type PageReference=z.output<typeof pageReferenceSchema>;
const invalid=()=>new Error('PAGE_REFERENCE_INVALID');
/** Canonical field order/JSON is part of v1; this also rejects duplicate keys. */
export function encodePageReference(input:PageReference):string {
 const data=pageReferenceSchema.parse(input),bytes=new TextEncoder().encode(JSON.stringify(data));
 if(bytes.length>REFERENCE_BYTES)throw invalid();
 return REFERENCE_PREFIX+btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
export function decodePageReference(value:unknown,now=Date.now()):PageReference {
 try{
  if(typeof value!=='string'||value.length>REFERENCE_LIMIT||!value.startsWith(REFERENCE_PREFIX))throw invalid();
  const encoded=value.slice(REFERENCE_PREFIX.length);
  if(!/^[A-Za-z0-9_-]+$/.test(encoded)||encoded.length%4===1)throw invalid();
  const binary=atob(encoded.replaceAll('-','+').replaceAll('_','/'));
  if(binary.length>REFERENCE_BYTES)throw invalid();
  const text=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(binary,c=>c.charCodeAt(0)));
  const data=pageReferenceSchema.parse(JSON.parse(text));
  if(encodePageReference(data)!==value||data.expiresAt<=now)throw invalid();
  return data;
 }catch{throw invalid();}
}
export const publicReferenceInput=z.string().min(1).max(REFERENCE_LIMIT);
export const liveSkillHarnessSchema=z.enum(LIVE_SKILL_HARNESS_IDS);
export interface InteractionPrompt {requestRef:string;owner:string;workspaceId:string;expiresAt:number}
export interface InteractionState {
 status:'unavailable'|'disconnected'|'available'|'awaiting-approval'|'controlled';
 mode?:'manual'|'channel';channelId?:string;
 reference?:string;documentRef?:string;prompt?:InteractionPrompt;owner?:string;harness?:LiveSkillHarnessId;workspaceId?:string;expiresAt?:number;reason?:string;
 movedToAnotherTab?:boolean;
 pendingSelection?:import('./presentation.ts').PresentationSelection;
}
export const channelAttachRequestSchema=z.strictObject({
 context:z.string().min(1).max(256),
 channelId:channelIdSchema,
 routePath:z.string().min(1).max(256),
 bootProof:channelBootProofSchema,
 takeover:z.boolean().optional(),
});
export type ChannelAttachRequest=z.output<typeof channelAttachRequestSchema>;
export const interactionRequestSchema=z.discriminatedUnion('operation',[
 z.strictObject({operation:z.literal('register'),harness:liveSkillHarnessSchema.optional()}),z.strictObject({operation:z.literal('renew'),harness:liveSkillHarnessSchema.optional()}),z.strictObject({operation:z.literal('close')}),
 z.strictObject({operation:z.literal('prepare'),reference:publicReferenceInput,workspaceId:z.string().min(1).max(128)}),
 z.strictObject({operation:z.literal('status'),requestRef:interactionId}),z.strictObject({operation:z.literal('pages')}),
 z.strictObject({operation:z.literal('capabilities'),pageHandle:interactionId}),z.strictObject({operation:z.literal('detach'),pageHandle:interactionId}),
]);
export type InteractionRequest=z.output<typeof interactionRequestSchema>;
