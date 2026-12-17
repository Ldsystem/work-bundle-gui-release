import {randomBytes,createHash} from 'node:crypto';
import {CHANNEL_ROUTE_PREFIX,channelIdSchema,decodePageReference,encodePageReference,interactionId,liveSkillHarnessSchema,type ChannelAttachMode,type InteractionPageSummary,type InteractionPrompt,type InteractionState} from '../shared/interaction.ts';
import type {LiveSkillHarnessId} from '../shared/contracts.ts';
import type {PresentationSelection} from '../shared/presentation.ts';

const id=()=>randomBytes(16).toString('hex');
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');

export const OWNER_LEASE_MS=30000;
export const PAGE_LIFETIME_MS=8*60*60*1000;
export const GRANT_MS=30*60*1000;
export const PENDING_MS=120000;
export const CHANNEL_IDLE_TTL_MS=2*60*60*1000;
export const CHANNEL_TTL_MS=CHANNEL_IDLE_TTL_MS;
export const FAST_RELOAD_GRACE_MS=1000;
const MAX_REVOKED_CHANNELS=2000;
const MAX_BOOT_PROOFS_PER_CHANNEL=32;

interface Owner {key:string;label:string;expiresAt:number;harness?:LiveSkillHarnessId}
interface Binding {owner:Owner;handle:string;workspaceId:string;connectedAt:number;expiresAt:number;cancel:AbortController;channelId?:string}
interface Document {
 clientId:string;
 ref:string;
 context:string;
 expiresAt:number;
 authenticated:()=>boolean;
 notify:(state:InteractionState)=>void;
 request:(requestRef:string)=>void;
 bridgeReady:boolean;
 summaryReady:boolean;
 requireSummary:boolean;
 promptRef?:string;
 binding?:Binding;
 channelStatusReason?:string;
 channelStatusId?:string;
}
interface Pending {doc:Document;owner:Owner;workspaceId:string;expiresAt:number;grantExpiresAt?:number;state:'awaiting-page'|'awaiting-approval'|'refused'|'active';challenge?:string;binding?:Binding}
interface Channel {
 channelId:string;
 owner:Owner;
 workspaceId:string;
 expiresAt:number;
 bootProofs:Set<string>;
 pendingSelection?:PresentationSelection;
 attachedClientId?:string;
 binding?:Binding;
}

export interface InteractionBrokerOptions {
 onChannelRevoked?:(channelId:string)=>void;
}

export interface AttachChannelOptions {
 bootProof?:string;
 takeover?:boolean;
}

export interface DocumentHarnessResolution {
 connected:boolean;
 harness?:LiveSkillHarnessId;
 clientId?:string;
}

export interface ChannelHarnessResolution {
 connected:boolean;
 harness?:LiveSkillHarnessId;
}

/** Product policy stays here; transport and canonical navigation stay with their owners. */
export class InteractionBroker {
 private owners=new Map<string,Owner>();
 private documents=new Map<string,Document>();
 private pending=new Map<string,Pending>();
 private channels=new Map<string,Channel>();
 private revokedChannels=new Set<string>();
 private readinessWaiters=new Map<string,Set<()=>void>>();
 private releaseWaiters=new Map<string,Set<()=>void>>();

 constructor(readonly runtimeRef:string,private now=()=>Date.now(),private options:InteractionBrokerOptions={}){}

 registerOwner(harness?:LiveSkillHarnessId){
  this.sweep();
  if(harness!==undefined&&!liveSkillHarnessSchema.safeParse(harness).success)throw Error('INTERACTION_UNAVAILABLE');
  if(this.owners.size>=100)throw Error('OWNER_CAPACITY');
  const credential=randomBytes(32).toString('hex'),key=digest(credential),owner:Owner={key,label:id(),expiresAt:this.now()+OWNER_LEASE_MS,...(harness?{harness}:{})};
  this.owners.set(key,owner);
  return {credential,expiresAt:owner.expiresAt};
 }

 private owner(credential:string){
  const owner=/^[a-f0-9]{64}$/.test(credential)?this.owners.get(digest(credential)):undefined;
  if(!owner||owner.expiresAt<=this.now())throw Error('OWNER_UNAVAILABLE');
  return owner;
 }

 renew(credential:string,harness?:LiveSkillHarnessId){
  if(harness!==undefined&&!liveSkillHarnessSchema.safeParse(harness).success)throw Error('INTERACTION_UNAVAILABLE');
  const owner=this.owner(credential);
  owner.expiresAt=this.now()+OWNER_LEASE_MS;
  if(harness!==undefined&&owner.harness!==harness){
   owner.harness=harness;
   for(const doc of this.documents.values()){
    if(doc.binding?.owner===owner&&this.bindingLive(doc,doc.binding))this.notify(doc);
   }
  }
  return {status:'renewed',expiresAt:owner.expiresAt};
 }

 closeOwner(credential:string){
  const owner=this.owner(credential);
  this.owners.delete(owner.key);
  this.sweep();
  return {status:'closed'};
 }

 createChannel(credential:string,workspaceId:string,pendingSelection?:PresentationSelection){
  this.sweep();
  const owner=this.owner(credential);
  if(typeof workspaceId!=='string'||workspaceId.trim().length===0)throw Error('WORKSPACE_UNAVAILABLE');
  if(this.channels.size>=200||[...this.channels.values()].filter(c=>c.owner===owner).length>=20)throw Error('CHANNEL_CAPACITY');
  const channelId=id(),expiresAt=this.now()+CHANNEL_IDLE_TTL_MS;
  const channel:Channel={channelId,owner,workspaceId,expiresAt,bootProofs:new Set(),...(pendingSelection?{pendingSelection}:{})};
  this.channels.set(channelId,channel);
  return {channelId,workspaceId,expiresAt,path:CHANNEL_ROUTE_PREFIX+channelId};
 }

 issueChannelBootProof(channelId:string):string|null {
  this.sweep();
  if(!channelIdSchema.safeParse(channelId).success||this.revokedChannels.has(channelId))return null;
  const channel=this.channels.get(channelId);
  if(!channel||!this.channelLive(channel))return null;
  const proof=randomBytes(32).toString('hex');
  channel.bootProofs.add(proof);
  while(channel.bootProofs.size>MAX_BOOT_PROOFS_PER_CHANNEL){
   const oldest=channel.bootProofs.values().next().value;
   if(oldest)channel.bootProofs.delete(oldest);else break;
  }
  return proof;
 }

 isChannelLive(channelId:string):boolean {
  if(!channelIdSchema.safeParse(channelId).success||this.revokedChannels.has(channelId))return false;
  const channel=this.channels.get(channelId);
  return !!channel&&this.channelLive(channel);
 }

 /** Resolves harness strictly from a live Document.binding and valid owner lease (never channels.get alone). */
 resolveDocumentHarness(documentRef:string):DocumentHarnessResolution {
  if(!interactionId.safeParse(documentRef).success)return {connected:false};
  for(const doc of this.documents.values()){
   if(doc.ref!==documentRef)continue;
   const binding=doc.binding;
   if(!binding||!this.bindingLive(doc,binding))return {connected:false};
   if(binding.channelId&&(!this.isChannelLive(binding.channelId)||this.channels.get(binding.channelId)?.attachedClientId!==doc.clientId))return {connected:false};
   return {connected:true,clientId:doc.clientId,...(binding.owner.harness?{harness:binding.owner.harness}:{})};
  }
  return {connected:false};
 }

 /** Resolves harness strictly when the channel is active/live and unrevoked. */
 resolveChannelHarness(channelId:string):ChannelHarnessResolution {
  if(!channelIdSchema.safeParse(channelId).success||this.revokedChannels.has(channelId))return {connected:false};
  const channel=this.channels.get(channelId);
  if(!channel||!this.channelLive(channel))return {connected:false};
  return {connected:true,...(channel.owner.harness?{harness:channel.owner.harness}:{})};
 }

 getChannelInfo(channelId:string){
  this.sweep();
  if(!channelIdSchema.safeParse(channelId).success||this.revokedChannels.has(channelId))return undefined;
  const channel=this.channels.get(channelId);
  if(!channel||!this.channelLive(channel))return undefined;
  return {
   channelId:channel.channelId,
   workspaceId:channel.workspaceId,
   expiresAt:channel.expiresAt,
   pendingSelection:channel.pendingSelection,
   attachedClientId:channel.attachedClientId,
  };
 }

 setPendingSelection(credential:string,channelId:string,selection:PresentationSelection):void {
  this.sweep();
  const owner=this.owner(credential);
  if(!channelIdSchema.safeParse(channelId).success)throw Error('CHANNEL_UNAVAILABLE');
  if(this.revokedChannels.has(channelId))throw Error('CHANNEL_REVOKED');
  const channel=this.channels.get(channelId);
  if(!channel||channel.owner!==owner||!this.channelLive(channel))throw Error('CHANNEL_UNAVAILABLE');
  channel.pendingSelection=selection;
  this.touchChannel(channel);
 }

 registerDocument(clientId:string,authenticated:()=>boolean,notify:Document['notify'],request:Document['request'],options:{requireSummary?:boolean}={}) {
  this.sweep();
  if(this.documents.size>=200||!authenticated())throw Error('PAGE_UNAVAILABLE');
  const requireSummary=options.requireSummary===true;
  const doc:Document={clientId,ref:id(),context:randomBytes(32).toString('hex'),expiresAt:this.now()+PAGE_LIFETIME_MS,authenticated,notify,request,bridgeReady:false,summaryReady:!requireSummary,requireSummary};
  this.documents.set(clientId,doc);
  return {context:doc.context,...this.publicState(doc)};
 }

 private isDocumentReady(doc:Document):boolean {
  return doc.bridgeReady&&(!doc.requireSummary||doc.summaryReady);
 }

 private flushWaiters(map:Map<string,Set<()=>void>>,key:string){
  const waiters=map.get(key);
  if(!waiters)return;
  map.delete(key);
  for(const resolve of waiters)resolve();
 }

 ready(clientId:string){
  const doc=this.documents.get(clientId);
  if(!doc)return;
  doc.bridgeReady=true;
  const channelId=doc.binding?.channelId;
  if(channelId&&this.isDocumentReady(doc))this.flushWaiters(this.readinessWaiters,channelId);
  // Preserve CHANNEL_REVOKED / CHANNEL_OCCUPIED / CHANNEL_UNAVAILABLE / CHANNEL_ROUTE_REQUIRED / CHANNEL_TAKEN_OVER status without clobbering it.
  if(!doc.binding&&doc.channelStatusReason)return;
  this.notify(doc);
 }

 setSummaryReady(clientId:string,ready:boolean){
  const doc=this.documents.get(clientId);
  if(!doc)return;
  const wasReady=this.isDocumentReady(doc);
  doc.summaryReady=ready;
  const nowReady=this.isDocumentReady(doc);
  const channelId=doc.binding?.channelId;
  if(channelId&&nowReady)this.flushWaiters(this.readinessWaiters,channelId);
  if(wasReady!==nowReady&&doc.binding&&this.bindingLive(doc,doc.binding))this.notify(doc);
 }

 heartbeat(clientId:string):boolean {
  this.sweep();
  const doc=this.documents.get(clientId);
  if(!doc||!this.live(doc)||!doc.binding?.channelId)return false;
  const channel=this.channels.get(doc.binding.channelId);
  if(!channel||!this.channelLive(channel)||channel.attachedClientId!==clientId)return false;
  this.touchChannel(channel);
  return true;
 }

 private touchChannel(channel:Channel){
  const nextExpiry=this.now()+CHANNEL_IDLE_TTL_MS;
  channel.expiresAt=nextExpiry;
  if(channel.attachedClientId&&channel.binding){
   const doc=this.documents.get(channel.attachedClientId);
   if(doc&&doc.authenticated()&&doc.binding===channel.binding){
    doc.expiresAt=Math.max(doc.expiresAt,nextExpiry);
    channel.binding.expiresAt=nextExpiry;
   }
  }
 }

 private live(doc:Document){return this.documents.get(doc.clientId)===doc&&doc.expiresAt>this.now()&&doc.authenticated();}
 private ownerLive(owner:Owner){return this.owners.get(owner.key)===owner&&owner.expiresAt>this.now();}
 private channelLive(channel:Channel){return this.channels.get(channel.channelId)===channel&&this.ownerLive(channel.owner)&&channel.expiresAt>this.now();}
 private bindingLive(doc:Document,binding:Binding){return this.live(doc)&&doc.binding===binding&&this.ownerLive(binding.owner)&&binding.expiresAt>this.now()&&!binding.cancel.signal.aborted;}
 private page(clientId:string,context:string){const doc=this.documents.get(clientId);if(!doc||!this.live(doc)||context!==doc.context)throw Error('PAGE_UNAVAILABLE');return doc;}
 private reference(doc:Document){return encodePageReference({kind:'interactive-page-reference',version:1,application:'work-bundle-gui',runtimeRef:this.runtimeRef,documentRef:doc.ref,expiresAt:doc.expiresAt,bootstrapMode:'reference-rendezvous-v1'});}

 private publicState(doc:Document):InteractionState {
  const binding=doc.binding,active=!!(binding&&this.bindingLive(doc,binding));
  const ready=active&&this.isDocumentReady(doc);
  return {
   status:ready?'controlled':'available',
   reference:this.reference(doc),
   documentRef:doc.ref,
   ...(active?{
    owner:binding!.owner.label,
    ...(ready&&binding!.owner.harness?{harness:binding!.owner.harness}:{}),
    workspaceId:binding!.workspaceId,
    expiresAt:binding!.expiresAt,
    ...(binding!.channelId?{mode:'channel' as const,channelId:binding!.channelId}:{}),
   }:{}),
   ...(!active&&doc.channelStatusReason?{
    ...(doc.channelStatusId?{mode:'channel' as const,channelId:doc.channelStatusId}:{}),
    reason:doc.channelStatusReason,
    ...(doc.channelStatusReason==='CHANNEL_TAKEN_OVER'?{movedToAnotherTab:true}:{}),
   }:{}),
  };
 }

 private notify(doc:Document){
  if(this.live(doc)){
   const p=doc.promptRef?this.pending.get(doc.promptRef):undefined;
   doc.notify(p&&this.pendingLive(p)&&p.state==='awaiting-approval'
    ?{...this.publicState(doc),status:'awaiting-approval',prompt:{requestRef:doc.promptRef!,owner:p.owner.label,workspaceId:p.workspaceId,expiresAt:p.grantExpiresAt!}}
    :this.publicState(doc));
  }
 }

 private rememberRevokedChannel(channelId:string){
  this.revokedChannels.add(channelId);
  while(this.revokedChannels.size>MAX_REVOKED_CHANNELS){
   const oldest=this.revokedChannels.values().next().value;
   if(oldest)this.revokedChannels.delete(oldest);else break;
  }
 }

 revokeChannel(channelId:string){
  const channel=this.channels.get(channelId);
  const alreadyRevoked=this.revokedChannels.has(channelId);
  if(channel){
   const doc=channel.attachedClientId?this.documents.get(channel.attachedClientId):undefined;
   // Capture live state BEFORE deleting the channel so scoped wb_present_session sockets
   // (whose authenticated() checks isChannelLive(channelId)) still receive their final CHANNEL_REVOKED state.
   const wasLive=!!(doc&&this.live(doc));
   this.channels.delete(channelId);
   channel.binding?.cancel.abort(new Error('OWNERSHIP_REVOKED'));
   channel.attachedClientId=undefined;channel.binding=undefined;
   if(doc&&doc.binding?.channelId===channelId){
    delete doc.binding;
    doc.channelStatusReason='CHANNEL_REVOKED';
    doc.channelStatusId=channelId;
    if(wasLive)doc.notify(this.publicState(doc));
   }
  }
  this.rememberRevokedChannel(channelId);
  this.flushWaiters(this.readinessWaiters,channelId);
  this.flushWaiters(this.releaseWaiters,channelId);
  if(channel||!alreadyRevoked)this.options.onChannelRevoked?.(channelId);
 }

 channelOccupant(channelId:string):string|undefined {
  this.sweep();
  const channel=this.channels.get(channelId);
  if(!channel||!channel.attachedClientId)return undefined;
  const doc=this.documents.get(channel.attachedClientId);
  return doc&&this.live(doc)?doc.clientId:undefined;
 }

 waitForChannelRelease(channelId:string,timeoutMs=FAST_RELOAD_GRACE_MS):Promise<boolean> {
  if(!this.channelOccupant(channelId))return Promise.resolve(true);
  if(timeoutMs<=0)return Promise.resolve(false);
  return new Promise<boolean>(resolve=>{
   let settled=false;
   const set=this.releaseWaiters.get(channelId)??new Set<()=>void>();
   this.releaseWaiters.set(channelId,set);
   const finish=(released:boolean)=>{
    if(settled)return;
    settled=true;
    clearTimeout(timer);
    set.delete(onRelease);
    if(set.size===0)this.releaseWaiters.delete(channelId);
    resolve(released);
   };
   const onRelease=()=>finish(!this.channelOccupant(channelId));
   set.add(onRelease);
   const timer=setTimeout(()=>finish(!this.channelOccupant(channelId)),timeoutMs);
   timer.unref?.();
  });
 }

 attachChannel(clientId:string,context:string,channelId:string,routePath:string,options:AttachChannelOptions={}):InteractionState {
  this.sweep();
  const doc=this.page(clientId,context);
  const fail=(reason:string):never=>{
   doc.channelStatusReason=reason;
   if(channelIdSchema.safeParse(channelId).success)doc.channelStatusId=channelId;
   throw Error(reason);
  };
  if(!channelIdSchema.safeParse(channelId).success)fail('CHANNEL_UNAVAILABLE');
  if(routePath!==CHANNEL_ROUTE_PREFIX+channelId)fail('CHANNEL_ROUTE_REQUIRED');
  if(this.revokedChannels.has(channelId))fail('CHANNEL_REVOKED');
  const channel=this.channels.get(channelId);
  if(!channel||!this.channelLive(channel))fail('CHANNEL_UNAVAILABLE');
  if(!options.bootProof||!channel!.bootProofs.has(options.bootProof))fail('CHANNEL_ROUTE_REQUIRED');
  if(channel!.attachedClientId===clientId&&doc.binding?.channelId===channelId&&this.bindingLive(doc,doc.binding)){
   this.touchChannel(channel!);
   return {...this.publicState(doc),...(channel!.pendingSelection?{pendingSelection:channel!.pendingSelection}:{})};
  }
  if(channel!.attachedClientId&&channel!.attachedClientId!==clientId){
   const existing=this.documents.get(channel!.attachedClientId);
   if(existing&&this.live(existing)){
    if(!options.takeover)fail('CHANNEL_OCCUPIED');
    // Explicit authenticated user-clicked takeover: detach Tab 1 with explicit "Moved to another tab" state.
    existing.binding?.cancel.abort(new Error('CHANNEL_TAKEN_OVER'));
    delete existing.binding;
    existing.channelStatusReason='CHANNEL_TAKEN_OVER';
    existing.channelStatusId=channelId;
    channel!.attachedClientId=undefined;
    channel!.binding=undefined;
    this.notify(existing);
   }
  }
  if(doc.binding&&this.bindingLive(doc,doc.binding))throw Error('PAGE_OWNED');
  this.touchChannel(channel!);
  doc.expiresAt=Math.max(doc.expiresAt,channel!.expiresAt);
  const binding:Binding={owner:channel!.owner,handle:id(),workspaceId:channel!.workspaceId,connectedAt:this.now(),expiresAt:channel!.expiresAt,cancel:new AbortController(),channelId};
  doc.binding=binding;
  delete doc.promptRef;
  delete doc.channelStatusReason;
  delete doc.channelStatusId;
  channel!.attachedClientId=clientId;
  channel!.binding=binding;
  for(const other of this.pending.values())if(other.doc===doc){other.state='refused';delete other.challenge;}
  if(this.isDocumentReady(doc))this.flushWaiters(this.readinessWaiters,channelId);
  this.notify(doc);
  return {...this.publicState(doc),...(channel!.pendingSelection?{pendingSelection:channel!.pendingSelection}:{})};
 }

 isChannelAttaching(credential:string,channelId:string,workspaceId?:string):boolean {
  this.sweep();
  let owner:Owner;
  try{owner=this.owner(credential);}catch{return false;}
  if(!channelIdSchema.safeParse(channelId).success||this.revokedChannels.has(channelId))return false;
  const channel=this.channels.get(channelId);
  if(!channel||channel.owner!==owner||!this.channelLive(channel))return false;
  if(workspaceId!==undefined&&channel.workspaceId!==workspaceId)return false;
  const doc=channel.attachedClientId?this.documents.get(channel.attachedClientId):undefined;
  const b=channel.binding;
  return !!(doc&&b&&doc.binding===b&&this.bindingLive(doc,b)&&!this.isDocumentReady(doc));
 }

 async waitForChannelReady(credential:string,channelId:string,workspaceId:string|undefined,timeoutMs:number,signal?:AbortSignal):Promise<void> {
  if(!this.isChannelAttaching(credential,channelId,workspaceId)||timeoutMs<=0||signal?.aborted)return;
  await new Promise<void>(resolve=>{
   let settled=false;
   const set=this.readinessWaiters.get(channelId)??new Set<()=>void>();
   this.readinessWaiters.set(channelId,set);
   const finish=()=>{
    if(settled)return;
    settled=true;
    clearTimeout(timer);
    signal?.removeEventListener('abort',finish);
    set.delete(finish);
    if(set.size===0)this.readinessWaiters.delete(channelId);
    resolve();
   };
   set.add(finish);
   signal?.addEventListener('abort',finish,{once:true});
   const timer=setTimeout(finish,timeoutMs);
   timer.unref?.();
  });
 }

 channelTarget(credential:string,channelId:string,workspaceId?:string){
  this.sweep();
  const owner=this.owner(credential);
  if(!channelIdSchema.safeParse(channelId).success)throw Error('CHANNEL_UNAVAILABLE');
  if(this.revokedChannels.has(channelId))throw Error('CHANNEL_REVOKED');
  const channel=this.channels.get(channelId);
  if(!channel||channel.owner!==owner||!this.channelLive(channel))throw Error('CHANNEL_UNAVAILABLE');
  if(workspaceId!==undefined&&channel.workspaceId!==workspaceId)throw Error('CHANNEL_UNAVAILABLE');
  const doc=channel.attachedClientId?this.documents.get(channel.attachedClientId):undefined;
  const b=channel.binding;
  if(!doc||!b||!this.isDocumentReady(doc)||doc.binding!==b||!this.bindingLive(doc,b))throw Error('CHANNEL_NOT_OPEN');
  this.touchChannel(channel);
  return {
   clientId:doc.clientId,
   workspaceId:channel.workspaceId,
   signal:b.cancel.signal,
   current:()=>this.channelLive(channel)&&channel.attachedClientId===doc.clientId&&this.bindingLive(doc,b)&&this.isDocumentReady(doc),
  };
 }

 prepare(credential:string,reference:string,workspaceId:string){
  this.sweep();
  const owner=this.owner(credential),value=decodePageReference(reference,this.now());
  const doc=[...this.documents.values()].find(d=>d.ref===value.documentRef);
  if(!doc||!this.live(doc)||value.runtimeRef!==this.runtimeRef||reference!==this.reference(doc))throw Error('PAGE_REFERENCE_UNAVAILABLE');
  if(doc.binding)throw Error('PAGE_OWNED');
  if([...this.documents.values()].filter(d=>d.binding?.owner===owner&&!d.binding.channelId).length>=50)throw Error('PAGE_CAPACITY');
  if([...this.pending.values()].filter(p=>p.owner===owner&&p.state!=='active'&&p.state!=='refused').length>=10)throw Error('ATTACHMENT_CAPACITY');
  const requestRef=id();
  // The owner's rolling lease is revalidated, but does not truncate the request window.
  const pending:Pending={doc,owner,workspaceId,expiresAt:Math.min(this.now()+PENDING_MS,doc.expiresAt),state:'awaiting-page'};
  this.pending.set(requestRef,pending);
  doc.request(requestRef);
  return {status:'awaiting-page',owner:owner.label,requestRef,expiresAt:pending.expiresAt,bootstrap:{delivery:'authenticated-page-connection',approval:'page-local',readiness:'wb_gui_get_attachment'}};
 }

 private pendingLive(p:Pending){return p.expiresAt>this.now()&&this.live(p.doc)&&this.ownerLive(p.owner);}

 preparePage(clientId:string,context:string,requestRef:string){
  this.sweep();
  const doc=this.page(clientId,context),p=this.pending.get(requestRef);
  if(!p||p.doc!==doc||!this.pendingLive(p)||doc.binding||!['awaiting-page','awaiting-approval'].includes(p.state))throw Error('ATTACHMENT_UNAVAILABLE');
  p.challenge??=randomBytes(32).toString('hex');p.state='awaiting-approval';
  doc.promptRef=requestRef;
  p.grantExpiresAt??=Math.min(this.now()+GRANT_MS,doc.expiresAt);
  const prompt:InteractionPrompt={requestRef,owner:p.owner.label,workspaceId:p.workspaceId,expiresAt:p.grantExpiresAt};
  doc.notify({...this.publicState(doc),status:'awaiting-approval',prompt});
  return {status:'awaiting-approval',challenge:p.challenge,prompt};
 }

 approve(clientId:string,context:string,requestRef:string,challenge:string,approved:boolean){
  const doc=this.page(clientId,context),p=this.pending.get(requestRef);
  if(!p||p.doc!==doc||!this.pendingLive(p)||p.state!=='awaiting-approval'||p.challenge!==challenge||doc.binding)throw Error('ATTACHMENT_UNAVAILABLE');
  if(!approved){p.state='refused';delete p.challenge;delete doc.promptRef;this.notify(doc);return;}
  if(!p.grantExpiresAt||p.grantExpiresAt<=this.now())throw Error('ATTACHMENT_UNAVAILABLE');
  const binding:Binding={owner:p.owner,handle:id(),workspaceId:p.workspaceId,connectedAt:this.now(),expiresAt:p.grantExpiresAt,cancel:new AbortController()};
  // One-use final check and exclusive claim have no intervening await.
  doc.binding=binding;p.binding=binding;p.state='active';p.expiresAt=binding.expiresAt;delete p.challenge;delete doc.promptRef;delete doc.channelStatusReason;delete doc.channelStatusId;
  for(const other of this.pending.values())if(other!==p&&other.doc===doc){other.state='refused';delete other.challenge;}
  this.notify(doc);
 }

 status(credential:string,requestRef:string){
  this.sweep();
  const owner=this.owner(credential),p=this.pending.get(requestRef);
  if(!p||p.owner!==owner||!this.pendingLive(p))return {status:'unavailable'};
  if(p.state==='active')return p.binding&&this.bindingLive(p.doc,p.binding)?{status:this.isDocumentReady(p.doc)?'ready':'connecting',...(this.isDocumentReady(p.doc)?{page:this.summary(p.doc,p.binding)}:{})}:{status:'unavailable'};
  return {status:p.state};
 }

 private summary(doc:Document,b:Binding):InteractionPageSummary {
  const mode:ChannelAttachMode=b.channelId?'channel':'pageHandle';
  return {
   pageHandle:b.handle,
   mode,
   ...(b.channelId?{channelId:b.channelId}:{}),
   documentRef:doc.ref,
   workspaceId:b.workspaceId,
   ready:this.isDocumentReady(doc),
   connectedAt:b.connectedAt,
   expiresAt:b.expiresAt,
   operations:['present'],
  };
 }

 pages(credential:string){
  this.sweep();
  const owner=this.owner(credential);
  return {
   status:'available',
   pages:[...this.documents.values()]
    .filter(d=>this.isDocumentReady(d)&&d.binding?.owner===owner&&this.bindingLive(d,d.binding))
    .map(d=>this.summary(d,d.binding!)),
  };
 }

 /** Manual pageHandle-only target resolution for wb_gui_present({ pageHandle }). */
 target(credential:string,handle:string,workspaceId?:string){
  this.sweep();
  const owner=this.owner(credential),doc=[...this.documents.values()].find(d=>d.binding?.handle===handle&&!d.binding.channelId&&d.binding.owner===owner);
  const b=doc?.binding;
  if(!doc||!b||!this.isDocumentReady(doc)||!this.bindingLive(doc,b)||workspaceId!==undefined&&workspaceId!==b.workspaceId)throw Error('PAGE_HANDLE_UNAVAILABLE');
  return {clientId:doc.clientId,workspaceId:b.workspaceId,signal:b.cancel.signal,current:()=>this.bindingLive(doc,b)&&this.isDocumentReady(doc)};
 }

 /** Accepts both manual pageHandle and active auto-channel handles for wb_gui_page_capabilities. */
 capabilitiesTarget(credential:string,handle:string){
  this.sweep();
  const owner=this.owner(credential);
  const doc=[...this.documents.values()].find(d=>d.binding?.owner===owner&&(d.binding.handle===handle||d.binding.channelId===handle));
  const b=doc?.binding;
  if(!doc||!b||!this.isDocumentReady(doc)||!this.bindingLive(doc,b))throw Error('PAGE_HANDLE_UNAVAILABLE');
  const mode:ChannelAttachMode=b.channelId?'channel':'pageHandle';
  return {
   clientId:doc.clientId,
   pageHandle:b.handle,
   mode,
   ...(b.channelId?{channelId:b.channelId}:{}),
   workspaceId:b.workspaceId,
   ready:true,
   connectedAt:b.connectedAt,
   current:()=>this.bindingLive(doc,b)&&this.isDocumentReady(doc),
  };
 }

 /** Detaches a manual binding OR permanently revokes a mode:'channel' handle via revokeChannel(). */
 detach(credential:string,handle:string){
  this.sweep();
  const owner=this.owner(credential);
  const doc=[...this.documents.values()].find(d=>d.binding?.owner===owner&&(d.binding.handle===handle||d.binding.channelId===handle));
  if(doc?.binding){
   const b=doc.binding;
   if(b.channelId){
    if(!this.bindingLive(doc,b))throw Error('PAGE_HANDLE_UNAVAILABLE');
    this.revokeChannel(b.channelId);
    return {status:'detached',mode:'channel' as const,channelId:b.channelId};
   }
   if(!this.isDocumentReady(doc)||!this.bindingLive(doc,b))throw Error('PAGE_HANDLE_UNAVAILABLE');
   this.revoke(doc);
   return {status:'detached',mode:'pageHandle' as const};
  }
  // Allow detaching an open-but-unattached channel owned by this owner by channelId
  const channel=this.channels.get(handle);
  if(channel&&channel.owner===owner&&this.channelLive(channel)){
   this.revokeChannel(channel.channelId);
   return {status:'detached',mode:'channel' as const,channelId:channel.channelId};
  }
  throw Error('PAGE_HANDLE_UNAVAILABLE');
 }

 detachPage(clientId:string,context:string){
  const doc=this.page(clientId,context);
  if(doc.binding?.channelId){
   this.revokeChannel(doc.binding.channelId);
   return {status:'detached'};
  }
  this.revoke(doc);
  return {status:'detached'};
 }

 private revoke(doc:Document){
  doc.binding?.cancel.abort(new Error('OWNERSHIP_REVOKED'));
  delete doc.binding;
  delete doc.promptRef;
  for(const p of this.pending.values())if(p.doc===doc){p.state='refused';delete p.challenge;}
  this.notify(doc);
 }

 logout(clientId:string){
  const doc=this.documents.get(clientId);
  if(!doc)return;
  if(doc.binding?.channelId)this.revokeChannel(doc.binding.channelId);
  this.revoke(doc);
  this.documents.delete(clientId);
 }

 disconnect(clientId:string){
  const doc=this.documents.get(clientId);
  if(!doc)return;
  const channelId=doc.binding?.channelId;
  if(channelId){
   if(!doc.authenticated()){
    this.revokeChannel(channelId);
   }else{
    const channel=this.channels.get(channelId);
    doc.binding?.cancel.abort(new Error('CHANNEL_DISCONNECTED'));
    delete doc.binding;
    if(channel&&channel.attachedClientId===clientId){
     channel.attachedClientId=undefined;
     channel.binding=undefined;
     this.flushWaiters(this.releaseWaiters,channelId);
     this.flushWaiters(this.readinessWaiters,channelId);
    }
   }
  }else{
   this.revoke(doc);
  }
  delete doc.promptRef;
  for(const p of this.pending.values())if(p.doc===doc){p.state='refused';delete p.challenge;}
  this.documents.delete(clientId);
 }

 sweep(){
  for(const [channelId,channel]of this.channels)if(!this.ownerLive(channel.owner)||channel.expiresAt<=this.now())this.revokeChannel(channelId);
  for(const doc of this.documents.values()){
   if(!this.live(doc)){if(doc.binding?.channelId)this.revokeChannel(doc.binding.channelId);this.disconnect(doc.clientId);continue;}
   if(doc.binding&&!this.bindingLive(doc,doc.binding)){if(doc.binding.channelId)this.revokeChannel(doc.binding.channelId);else this.revoke(doc);}
  }
  for(const [key,p]of this.pending)if(!this.pendingLive(p)){this.pending.delete(key);if(p.doc.promptRef===key){delete p.doc.promptRef;this.notify(p.doc);}}
  for(const [key,o]of this.owners)if(!this.ownerLive(o))this.owners.delete(key);
 }

 close(){
  for(const channelId of [...this.channels.keys()])this.revokeChannel(channelId);
  for(const clientId of [...this.documents.keys()])this.disconnect(clientId);
  this.owners.clear();
  this.pending.clear();
 }
}
