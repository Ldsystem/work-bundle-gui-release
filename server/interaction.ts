import {randomBytes,createHash} from 'node:crypto';
import {CHANNEL_ROUTE_PREFIX,channelIdSchema,decodePageReference,encodePageReference,type InteractionState,type InteractionPrompt} from '../shared/interaction.ts';
const id=()=>randomBytes(16).toString('hex');
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
export const OWNER_LEASE_MS=30000, PAGE_LIFETIME_MS=8*60*60*1000, GRANT_MS=30*60*1000, PENDING_MS=120000, CHANNEL_TTL_MS=GRANT_MS;
const MAX_REVOKED_CHANNELS=2000;
interface Owner {key:string;label:string;expiresAt:number}
interface Binding {owner:Owner;handle:string;workspaceId:string;expiresAt:number;cancel:AbortController;channelId?:string}
interface Document {clientId:string;ref:string;context:string;expiresAt:number;authenticated:()=>boolean;notify:(state:InteractionState)=>void;request:(requestRef:string)=>void;ready:boolean;promptRef?:string;binding?:Binding;revokedChannelReason?:string}
interface Pending {doc:Document;owner:Owner;workspaceId:string;expiresAt:number;grantExpiresAt?:number;state:'awaiting-page'|'awaiting-approval'|'refused'|'active';challenge?:string;binding?:Binding}
interface Channel {channelId:string;owner:Owner;workspaceId?:string;expiresAt:number;attachedClientId?:string;binding?:Binding}
/** Product policy stays here; transport and canonical navigation stay with their owners. */
export class InteractionBroker {
 private owners=new Map<string,Owner>();private documents=new Map<string,Document>();private pending=new Map<string,Pending>();private channels=new Map<string,Channel>();private revokedChannels=new Set<string>();
 constructor(readonly runtimeRef:string,private now=()=>Date.now()){}
 registerOwner(){this.sweep();if(this.owners.size>=100)throw Error('OWNER_CAPACITY');const credential=randomBytes(32).toString('hex'),key=digest(credential),owner={key,label:id(),expiresAt:this.now()+OWNER_LEASE_MS};this.owners.set(key,owner);return {credential,expiresAt:owner.expiresAt};}
 private owner(credential:string){const owner=/^[a-f0-9]{64}$/.test(credential)?this.owners.get(digest(credential)):undefined;if(!owner||owner.expiresAt<=this.now())throw Error('OWNER_UNAVAILABLE');return owner;}
 renew(credential:string){const owner=this.owner(credential);owner.expiresAt=this.now()+OWNER_LEASE_MS;return {status:'renewed'};}
 closeOwner(credential:string){const owner=this.owner(credential);this.owners.delete(owner.key);this.sweep();return {status:'closed'};}
 createChannel(credential:string,workspaceId?:string){
  this.sweep();const owner=this.owner(credential);
  if(this.channels.size>=200||[...this.channels.values()].filter(c=>c.owner===owner).length>=20)throw Error('CHANNEL_CAPACITY');
  const channelId=id(),expiresAt=this.now()+CHANNEL_TTL_MS;
  const channel:Channel={channelId,owner,...(workspaceId?{workspaceId}:{}),expiresAt};
  this.channels.set(channelId,channel);
  return {channelId,expiresAt,path:CHANNEL_ROUTE_PREFIX+channelId};
 }
 registerDocument(clientId:string,authenticated:()=>boolean,notify:Document['notify'],request:Document['request']) {
  this.sweep();if(this.documents.size>=200||!authenticated())throw Error('PAGE_UNAVAILABLE');
  const doc:Document={clientId,ref:id(),context:randomBytes(32).toString('hex'),expiresAt:this.now()+PAGE_LIFETIME_MS,authenticated,notify,request,ready:false};this.documents.set(clientId,doc);
  return {context:doc.context,...this.publicState(doc)};
 }
 ready(clientId:string){const doc=this.documents.get(clientId);if(doc){doc.ready=true;this.notify(doc);}}
 private live(doc:Document){return this.documents.get(doc.clientId)===doc&&doc.expiresAt>this.now()&&doc.authenticated();}
 private ownerLive(owner:Owner){return this.owners.get(owner.key)===owner&&owner.expiresAt>this.now();}
 private channelLive(channel:Channel){return this.channels.get(channel.channelId)===channel&&this.ownerLive(channel.owner)&&channel.expiresAt>this.now();}
 private bindingLive(doc:Document,binding:Binding){return this.live(doc)&&doc.binding===binding&&this.ownerLive(binding.owner)&&binding.expiresAt>this.now()&&!binding.cancel.signal.aborted;}
 private page(clientId:string,context:string){const doc=this.documents.get(clientId);if(!doc||!this.live(doc)||context!==doc.context)throw Error('PAGE_UNAVAILABLE');return doc;}
 private reference(doc:Document){return encodePageReference({kind:'interactive-page-reference',version:1,application:'work-bundle-gui',runtimeRef:this.runtimeRef,documentRef:doc.ref,expiresAt:doc.expiresAt,bootstrapMode:'reference-rendezvous-v1'});}
 private publicState(doc:Document):InteractionState {
  const binding=doc.binding,active=!!(binding&&this.bindingLive(doc,binding));
  return {
   status:active?'controlled':'available',
   reference:this.reference(doc),
   documentRef:doc.ref,
   ...(active?{owner:binding!.owner.label,workspaceId:binding!.workspaceId,expiresAt:binding!.expiresAt,...(binding!.channelId?{mode:'channel' as const,channelId:binding!.channelId}:{})}:{}),
   ...(!active&&doc.revokedChannelReason?{reason:doc.revokedChannelReason}:{}),
  };
 }
 private notify(doc:Document){if(this.live(doc)){const p=doc.promptRef?this.pending.get(doc.promptRef):undefined;doc.notify(p&&this.pendingLive(p)&&p.state==='awaiting-approval'?{...this.publicState(doc),status:'awaiting-approval',prompt:{requestRef:doc.promptRef!,owner:p.owner.label,workspaceId:p.workspaceId,expiresAt:p.grantExpiresAt!}}:this.publicState(doc));}}
 private rememberRevokedChannel(channelId:string){
  this.revokedChannels.add(channelId);
  while(this.revokedChannels.size>MAX_REVOKED_CHANNELS){const oldest=this.revokedChannels.values().next().value;if(oldest)this.revokedChannels.delete(oldest);else break;}
 }
 private revokeChannel(channelId:string){
  const channel=this.channels.get(channelId);
  if(channel){
   this.channels.delete(channelId);
   const doc=channel.attachedClientId?this.documents.get(channel.attachedClientId):undefined;
   channel.binding?.cancel.abort(new Error('OWNERSHIP_REVOKED'));
   channel.attachedClientId=undefined;channel.binding=undefined;
   if(doc&&doc.binding?.channelId===channelId){
    delete doc.binding;doc.revokedChannelReason='CHANNEL_REVOKED';this.notify(doc);
   }
  }
  this.rememberRevokedChannel(channelId);
 }
 attachChannel(clientId:string,context:string,channelId:string,routePath:string):InteractionState {
  this.sweep();const doc=this.page(clientId,context);
  if(!channelIdSchema.safeParse(channelId).success)throw Error('CHANNEL_UNAVAILABLE');
  if(routePath!==CHANNEL_ROUTE_PREFIX+channelId)throw Error('CHANNEL_ROUTE_REQUIRED');
  if(this.revokedChannels.has(channelId))throw Error('CHANNEL_REVOKED');
  const channel=this.channels.get(channelId);
  if(!channel||!this.channelLive(channel))throw Error('CHANNEL_UNAVAILABLE');
  if(channel.attachedClientId===clientId&&doc.binding?.channelId===channelId&&this.bindingLive(doc,doc.binding))return this.publicState(doc);
  if(channel.attachedClientId&&channel.attachedClientId!==clientId){
   const existing=this.documents.get(channel.attachedClientId);
   if(existing&&this.live(existing))throw Error('CHANNEL_OCCUPIED');
  }
  if(doc.binding&&this.bindingLive(doc,doc.binding))throw Error('PAGE_OWNED');
  const binding:Binding={owner:channel.owner,handle:id(),workspaceId:channel.workspaceId??'',expiresAt:Math.min(channel.expiresAt,doc.expiresAt),cancel:new AbortController(),channelId};
  doc.binding=binding;delete doc.promptRef;delete doc.revokedChannelReason;
  channel.attachedClientId=clientId;channel.binding=binding;
  for(const other of this.pending.values())if(other.doc===doc){other.state='refused';delete other.challenge;}
  this.notify(doc);
  return this.publicState(doc);
 }
 channelTarget(credential:string,channelId:string,workspaceId?:string){
  this.sweep();const owner=this.owner(credential);
  if(!channelIdSchema.safeParse(channelId).success)throw Error('CHANNEL_UNAVAILABLE');
  if(this.revokedChannels.has(channelId))throw Error('CHANNEL_REVOKED');
  const channel=this.channels.get(channelId);
  if(!channel||channel.owner!==owner||!this.channelLive(channel))throw Error('CHANNEL_UNAVAILABLE');
  if(channel.workspaceId!==undefined&&workspaceId!==undefined&&channel.workspaceId!==workspaceId)throw Error('CHANNEL_UNAVAILABLE');
  const doc=channel.attachedClientId?this.documents.get(channel.attachedClientId):undefined;
  const b=channel.binding;
  if(!doc||!b||!doc.ready||doc.binding!==b||!this.bindingLive(doc,b))throw Error('CHANNEL_NOT_OPEN');
  return {clientId:doc.clientId,workspaceId:workspaceId??b.workspaceId,signal:b.cancel.signal,current:()=>this.channelLive(channel)&&channel.attachedClientId===doc.clientId&&this.bindingLive(doc,b)};
 }
 prepare(credential:string,reference:string,workspaceId:string){
  this.sweep();const owner=this.owner(credential),value=decodePageReference(reference,this.now());
  const doc=[...this.documents.values()].find(d=>d.ref===value.documentRef);
  if(!doc||!this.live(doc)||value.runtimeRef!==this.runtimeRef||reference!==this.reference(doc))throw Error('PAGE_REFERENCE_UNAVAILABLE');
  if(doc.binding)throw Error('PAGE_OWNED');
  if([...this.documents.values()].filter(d=>d.binding?.owner===owner&&!d.binding.channelId).length>=50)throw Error('PAGE_CAPACITY');
  if([...this.pending.values()].filter(p=>p.owner===owner&&p.state!=='active'&&p.state!=='refused').length>=10)throw Error('ATTACHMENT_CAPACITY');
  const requestRef=id();
  // The owner's rolling lease is revalidated, but does not truncate the request window.
  const pending:Pending={doc,owner,workspaceId,expiresAt:Math.min(this.now()+PENDING_MS,doc.expiresAt),state:'awaiting-page'};this.pending.set(requestRef,pending);
  doc.request(requestRef);
  return {status:'awaiting-page',owner:owner.label,requestRef,expiresAt:pending.expiresAt,bootstrap:{delivery:'authenticated-page-connection',approval:'page-local',readiness:'wb_gui_get_attachment'}};
 }
 private pendingLive(p:Pending){return p.expiresAt>this.now()&&this.live(p.doc)&&this.ownerLive(p.owner);}
 preparePage(clientId:string,context:string,requestRef:string){
  this.sweep();const doc=this.page(clientId,context),p=this.pending.get(requestRef);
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
  const binding:Binding={owner:p.owner,handle:id(),workspaceId:p.workspaceId,expiresAt:p.grantExpiresAt,cancel:new AbortController()};
  // One-use final check and exclusive claim have no intervening await.
  doc.binding=binding;p.binding=binding;p.state='active';p.expiresAt=binding.expiresAt;delete p.challenge;delete doc.promptRef;delete doc.revokedChannelReason;
  for(const other of this.pending.values())if(other!==p&&other.doc===doc){other.state='refused';delete other.challenge;}
  this.notify(doc);
 }
 status(credential:string,requestRef:string){this.sweep();const owner=this.owner(credential),p=this.pending.get(requestRef);if(!p||p.owner!==owner||!this.pendingLive(p))return {status:'unavailable'};if(p.state==='active')return p.binding&&this.bindingLive(p.doc,p.binding)?{status:p.doc.ready?'ready':'connecting',...(p.doc.ready?{page:this.summary(p.doc,p.binding)}:{})}:{status:'unavailable'};return {status:p.state};}
 private summary(doc:Document,b:Binding){return {pageHandle:b.handle,documentRef:doc.ref,workspaceId:b.workspaceId,expiresAt:b.expiresAt,operations:['present']};}
 pages(credential:string){this.sweep();const owner=this.owner(credential);return {status:'available',pages:[...this.documents.values()].filter(d=>d.ready&&d.binding?.owner===owner&&!d.binding.channelId&&this.bindingLive(d,d.binding)).map(d=>this.summary(d,d.binding!))};}
 target(credential:string,handle:string,workspaceId?:string){this.sweep();const owner=this.owner(credential),doc=[...this.documents.values()].find(d=>d.binding?.handle===handle&&!d.binding.channelId&&d.binding.owner===owner);const b=doc?.binding;if(!doc||!b||!doc.ready||!this.bindingLive(doc,b)||workspaceId!==undefined&&workspaceId!==b.workspaceId)throw Error('PAGE_HANDLE_UNAVAILABLE');return {clientId:doc.clientId,workspaceId:b.workspaceId,signal:b.cancel.signal,current:()=>this.bindingLive(doc,b)};}
 detach(credential:string,handle:string){const target=this.target(credential,handle),doc=this.documents.get(target.clientId)!;this.revoke(doc);return {status:'detached'};}
 detachPage(clientId:string,context:string){const doc=this.page(clientId,context);if(doc.binding?.channelId){this.revokeChannel(doc.binding.channelId);return {status:'detached'};}this.revoke(doc);return {status:'detached'};}
 private revoke(doc:Document){doc.binding?.cancel.abort(new Error('OWNERSHIP_REVOKED'));delete doc.binding;delete doc.promptRef;for(const p of this.pending.values())if(p.doc===doc){p.state='refused';delete p.challenge;}this.notify(doc);}
 logout(clientId:string){const doc=this.documents.get(clientId);if(!doc)return;if(doc.binding?.channelId)this.revokeChannel(doc.binding.channelId);this.revoke(doc);this.documents.delete(clientId);}
 disconnect(clientId:string){
  const doc=this.documents.get(clientId);if(!doc)return;
  const channelId=doc.binding?.channelId;
  if(channelId){
   if(!doc.authenticated()){this.revokeChannel(channelId);}
   else {
    const channel=this.channels.get(channelId);
    doc.binding?.cancel.abort(new Error('CHANNEL_DISCONNECTED'));
    delete doc.binding;
    if(channel&&channel.attachedClientId===clientId){channel.attachedClientId=undefined;channel.binding=undefined;}
   }
  }else{this.revoke(doc);}
  delete doc.promptRef;for(const p of this.pending.values())if(p.doc===doc){p.state='refused';delete p.challenge;}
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
 close(){for(const channelId of [...this.channels.keys()])this.revokeChannel(channelId);for(const id of [...this.documents.keys()])this.disconnect(id);this.owners.clear();this.pending.clear();}
}
