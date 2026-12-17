import test from 'node:test';
import assert from 'node:assert/strict';
import {InteractionBroker,OWNER_LEASE_MS,CHANNEL_TTL_MS,CHANNEL_IDLE_TTL_MS} from '../server/interaction.ts';
import {encodePageReference,decodePageReference,REFERENCE_PREFIX,parseChannelPath} from '../shared/interaction.ts';

function fixture(){let now=1000,authenticated=true;const broker=new InteractionBroker('runtime-a',()=>now),states:any[]=[];const a=broker.registerDocument('socket-a',()=>authenticated,s=>states.push(s),()=>{}),b=broker.registerDocument('socket-b',()=>true,()=>{},()=>{});const owner=broker.registerOwner(),foreign=broker.registerOwner();const request=(credential=owner.credential,reference=a.reference!)=>broker.prepare(credential,reference,'wb-a');const approve=(r:any)=>{const prepared=broker.preparePage('socket-a',a.context,r.requestRef);broker.approve('socket-a',a.context,r.requestRef,prepared.challenge,true);return broker.status(owner.credential,r.requestRef) as any;};return {broker,a,b,owner,foreign,request,approve,states,expireSession:()=>{authenticated=false;broker.sweep();},advance:(ms:number)=>{now+=ms;broker.sweep();}};}

test('prepare delivers only the public request reference to its exact authenticated document without granting control',()=>{
 const broker=new InteractionBroker('runtime-a'),aRequests:string[]=[],bRequests:string[]=[];
 try{
  broker.registerDocument('a',()=>true,()=>{},ref=>aRequests.push(ref));
  const b=broker.registerDocument('b',()=>true,()=>{},ref=>bRequests.push(ref)),owner=broker.registerOwner();
  const request=broker.prepare(owner.credential,b.reference!,'wb-a');
  assert.deepEqual(aRequests,[]);assert.deepEqual(bRequests,[request.requestRef]);
  assert.equal(broker.status(owner.credential,request.requestRef).status,'awaiting-page');
  assert.deepEqual(broker.pages(owner.credential).pages,[]);
  assert.deepEqual(request.bootstrap,{delivery:'authenticated-page-connection',approval:'page-local',readiness:'wb_gui_get_attachment'});
  broker.disconnect('b');assert.throws(()=>broker.prepare(owner.credential,b.reference!,'wb-a'));
  assert.equal(bRequests.length,1);
 }finally{broker.close();}
});

test('SDK readiness cannot dismiss a delivered approval prompt while its private proof is pending',()=>{
 const f=fixture();try{const request=f.request();f.broker.preparePage('socket-a',f.a.context,request.requestRef);f.broker.ready('socket-a');assert.equal(f.states.at(-1).status,'awaiting-approval');assert.equal(f.states.at(-1).prompt.requestRef,request.requestRef);assert.equal(f.broker.status(f.owner.credential,request.requestRef).status,'awaiting-approval');assert.deepEqual(f.broker.pages(f.owner.credential).pages,[]);}finally{f.broker.close();}
});

test('public locator is bounded canonical UTF8/Base64url with a closed schema; encoded claims grant no rights',()=>{const f=fixture(),reference=f.a.reference!;const parsed=decodePageReference(reference,1000);assert.equal(encodePageReference(parsed),reference);const raw=JSON.stringify(parsed);const encode=(text:string)=>REFERENCE_PREFIX+Buffer.from(text).toString('base64url');for(const input of [reference+'=',reference+'A',raw,'x'.repeat(2049),encode(raw.replace('"version":1','"version":1,"version":1')),encode(raw.replace('"version":1','"version":2')),encode(raw.replace('"version":1','"version":1,"secret":"x"')),REFERENCE_PREFIX+Buffer.from([255]).toString('base64url'),encode(' '+raw)])assert.throws(()=>decodePageReference(input,1000),/PAGE_REFERENCE_INVALID/);assert.throws(()=>decodePageReference(reference,parsed.expiresAt),/PAGE_REFERENCE_INVALID/);const wrong=encodePageReference({...parsed,runtimeRef:'runtime-b'});assert.throws(()=>f.request(f.owner.credential,wrong),/PAGE_REFERENCE_UNAVAILABLE/);f.broker.close();});

test('same-account second document cannot prepare, consume or approve a copied target request',()=>{const f=fixture();try{const r=f.request();assert.throws(()=>f.broker.preparePage('socket-b',f.b.context,r.requestRef),/ATTACHMENT_UNAVAILABLE/);assert.throws(()=>f.broker.preparePage('socket-a',f.b.context,r.requestRef),/PAGE_UNAVAILABLE/);const p=f.broker.preparePage('socket-a',f.a.context,r.requestRef);assert.throws(()=>f.broker.approve('socket-b',f.b.context,r.requestRef,p.challenge,true));assert.equal(f.broker.status(f.owner.credential,r.requestRef).status,'awaiting-approval');assert.equal(f.broker.status(f.foreign.credential,r.requestRef).status,'unavailable');assert.deepEqual(f.broker.pages(f.owner.credential).pages,[]);f.broker.approve('socket-a',f.a.context,r.requestRef,p.challenge,true);assert.equal(f.broker.status(f.owner.credential,r.requestRef).status,'connecting');f.broker.ready('socket-a');const ready=f.broker.status(f.owner.credential,r.requestRef) as any;assert.equal(ready.status,'ready');assert.throws(()=>f.broker.target(f.foreign.credential,ready.page.pageHandle),/PAGE_HANDLE_UNAVAILABLE/);assert.throws(()=>f.broker.target(f.owner.credential,ready.page.pageHandle,'wb-other'));assert.equal(f.broker.pages(f.foreign.credential).pages.length,0);assert.equal(JSON.stringify(ready).includes(p.challenge),false);assert.equal(JSON.stringify(ready).includes(f.a.context),false);assert.equal(JSON.stringify(ready).includes(f.owner.credential),false);}finally{f.broker.close();}});

test('claim is atomic, readiness is authoritative, detach cancels generation but preserves document context',()=>{const f=fixture();try{const a=f.request(),b=f.request(f.foreign.credential);const pa=f.broker.preparePage('socket-a',f.a.context,a.requestRef),pb=f.broker.preparePage('socket-a',f.a.context,b.requestRef);f.broker.approve('socket-a',f.a.context,a.requestRef,pa.challenge,true);assert.throws(()=>f.broker.approve('socket-a',f.a.context,b.requestRef,pb.challenge,true));assert.equal(f.broker.status(f.foreign.credential,b.requestRef).status,'refused');f.broker.ready('socket-a');const ready=f.broker.status(f.owner.credential,a.requestRef) as any,target=f.broker.target(f.owner.credential,ready.page.pageHandle);f.broker.detach(f.owner.credential,ready.page.pageHandle);assert.equal(target.signal.aborted,true);assert.equal(target.current(),false);assert.throws(()=>f.broker.target(f.owner.credential,ready.page.pageHandle));const replacement=f.approve(f.request());assert.equal(replacement.status,'ready');assert.notEqual(replacement.page.pageHandle,ready.page.pageHandle);assert.equal(replacement.page.documentRef,ready.page.documentRef);}finally{f.broker.close();}});

test('document replacement, owner expiry and session loss revoke pending and active bindings',()=>{for(const mode of ['owner','document','session'] as const){const f=fixture();try{f.broker.ready('socket-a');const ready=f.approve(f.request()),target=f.broker.target(f.owner.credential,ready.page.pageHandle);if(mode==='owner')f.advance(OWNER_LEASE_MS+1);else if(mode==='session')f.expireSession();else f.broker.disconnect('socket-a');assert.equal(target.current(),false);assert.equal(target.signal.aborted,true);assert.throws(()=>f.broker.target(f.owner.credential,ready.page.pageHandle));}finally{f.broker.close();}}});

test('pending expiry and declined approvals cannot activate; private renewal never extends approved grant',()=>{const f=fixture();try{const r=f.request(),p=f.broker.preparePage('socket-a',f.a.context,r.requestRef);f.broker.approve('socket-a',f.a.context,r.requestRef,p.challenge,false);assert.equal(f.broker.status(f.owner.credential,r.requestRef).status,'refused');assert.throws(()=>f.broker.approve('socket-a',f.a.context,r.requestRef,p.challenge,true));f.broker.ready('socket-a');const active=f.approve(f.request()),expires=active.page.expiresAt;for(let i=0;i<180;i++){f.advance(10000);f.broker.renew(f.owner.credential);}assert.equal(expires,1801000);assert.throws(()=>f.broker.target(f.owner.credential,active.page.pageHandle));}finally{f.broker.close();}});

test('pending approval expires without blocking the document or consuming fresh requests',()=>{const f=fixture();try{const r=f.request();f.broker.preparePage('socket-a',f.a.context,r.requestRef);for(let i=0;i<12;i++){f.advance(10000);f.broker.renew(f.owner.credential);}assert.equal(f.broker.status(f.owner.credential,r.requestRef).status,'unavailable');assert.equal(f.states.at(-1).status,'available');assert.ok(f.request().requestRef);}finally{f.broker.close();}});

test('parseChannelPath admits only exact opaque 32-hex /p/:channelId routes',()=>{
 const valid='a1b2c3d4e5f60718293a4b5c6d7e8f90';
 assert.equal(parseChannelPath('/p/'+valid),valid);
 for(const bad of ['/','/p/','/p/short','/p/'+valid+'/extra','/p/'+valid.toUpperCase(),'/p/../../etc/passwd','/other/'+valid]){
  assert.equal(parseChannelPath(bad),null,bad);
 }
});

test('dedicated /p/:channelId enforces single-tab custody, route-boot custody proof, readiness ordering, reload resilience, MCP auto-channel listing/detach, and permanent revocation',()=>{
 const revokedIds:string[]=[];
 let now=1000,authenticated=true;
 const broker=new InteractionBroker('runtime-a',()=>now,{onChannelRevoked:id=>revokedIds.push(id)});
 const statesA:any[]=[];
 const a=broker.registerDocument('socket-a',()=>authenticated,s=>statesA.push(s),()=>{},{requireSummary:true});
 const b=broker.registerDocument('socket-b',()=>true,()=>{},()=>{},{requireSummary:true});
 const owner=broker.registerOwner(),foreign=broker.registerOwner();
 try{
  // Empty workspaceId is rejected on channel creation
  assert.throws(()=>broker.createChannel(owner.credential,''),/WORKSPACE_UNAVAILABLE/);
  const ch=broker.createChannel(owner.credential,'wb-a');
  assert.match(ch.channelId,/^[a-f0-9]{32}$/);
  assert.equal(ch.workspaceId,'wb-a');
  assert.equal(ch.path,'/p/'+ch.channelId);
  const bootProof=broker.issueChannelBootProof(ch.channelId)!;
  assert.match(bootProof,/^[a-f0-9]{64}$/);

  // Before any tab opens, channelTarget reports CHANNEL_NOT_OPEN and foreign owner is refused
  assert.throws(()=>broker.channelTarget(owner.credential,ch.channelId,'wb-a'),/CHANNEL_NOT_OPEN/);
  assert.throws(()=>broker.channelTarget(foreign.credential,ch.channelId,'wb-a'),/CHANNEL_UNAVAILABLE/);
  // Ordinary / tab or missing/invalid route-boot custody proof cannot attach
  assert.throws(()=>broker.attachChannel('socket-a',a.context,ch.channelId,'/',{bootProof}),/CHANNEL_ROUTE_REQUIRED/);
  assert.throws(()=>broker.attachChannel('socket-a',a.context,ch.channelId,ch.path,{}),/CHANNEL_ROUTE_REQUIRED/);
  assert.throws(()=>broker.attachChannel('socket-a',a.context,ch.channelId,ch.path,{bootProof:'0'.repeat(64)}),/CHANNEL_ROUTE_REQUIRED/);
  // Wrong context cannot attach
  assert.throws(()=>broker.attachChannel('socket-a',b.context,ch.channelId,ch.path,{bootProof}),/PAGE_UNAVAILABLE/);

  // Dedicated /p/:channelId tab attaches, but stays 'available' (NOT 'controlled') until BOTH doc.ready AND page.summary are established
  const attached=broker.attachChannel('socket-a',a.context,ch.channelId,ch.path,{bootProof});
  assert.equal(attached.status,'available','must not report controlled before doc.ready and page.summary');
  assert.equal(attached.mode,'channel');
  assert.equal(attached.channelId,ch.channelId);
  assert.equal(attached.workspaceId,'wb-a');
  assert.equal(broker.isChannelAttaching(owner.credential,ch.channelId,'wb-a'),true);
  assert.throws(()=>broker.channelTarget(owner.credential,ch.channelId,'wb-a'),/CHANNEL_NOT_OPEN/);
  broker.ready('socket-a');
  // Still waiting for page.summary -> not ready yet
  assert.equal(statesA.at(-1).status,'available');
  assert.throws(()=>broker.channelTarget(owner.credential,ch.channelId,'wb-a'),/CHANNEL_NOT_OPEN/);
  broker.setSummaryReady('socket-a',true);
  assert.equal(statesA.at(-1).status,'controlled');
  assert.equal(statesA.at(-1).workspaceId,'wb-a');
  const liveTarget=broker.channelTarget(owner.credential,ch.channelId,'wb-a');
  assert.equal(liveTarget.clientId,'socket-a');
  assert.equal(liveTarget.workspaceId,'wb-a');
  assert.equal(liveTarget.current(),true);

  // Active auto-channel IS exposed in pages() with mode:'channel' & channelId, accepted by capabilitiesTarget(),
  // while manual target() refuses channel handles!
  const listed=broker.pages(owner.credential).pages;
  assert.equal(listed.length,1);
  assert.equal(listed[0].mode,'channel');
  assert.equal(listed[0].channelId,ch.channelId);
  assert.equal(listed[0].workspaceId,'wb-a');
  assert.equal(listed[0].ready,true);
  assert.equal(typeof listed[0].connectedAt,'number');
  assert.throws(()=>broker.target(owner.credential,listed[0].pageHandle),/PAGE_HANDLE_UNAVAILABLE/);
  assert.equal(broker.capabilitiesTarget(owner.credential,listed[0].pageHandle).mode,'channel');
  assert.equal(broker.capabilitiesTarget(owner.credential,ch.channelId).channelId,ch.channelId);

  // Second tab without takeover:true is refused with CHANNEL_OCCUPIED, and ready() does NOT wipe CHANNEL_OCCUPIED!
  const statesB:any[]=[];
  const b2=broker.registerDocument('socket-b2',()=>true,s=>statesB.push(s),()=>{});
  assert.throws(()=>broker.attachChannel('socket-b2',b2.context,ch.channelId,ch.path,{bootProof}),/CHANNEL_OCCUPIED/);
  broker.ready('socket-b2');
  assert.equal(statesB.length,0,'ready() must not emit an overwrite wiping CHANNEL_OCCUPIED');

  // Explicit authenticated user-clicked takeover:true detaches Tab 1 with "Moved to another tab" (NOT CHANNEL_REVOKED)
  const taken=broker.attachChannel('socket-b2',b2.context,ch.channelId,ch.path,{bootProof,takeover:true});
  assert.equal(taken.status,'controlled');
  assert.equal(liveTarget.current(),false);
  assert.equal(liveTarget.signal.aborted,true);
  assert.equal(statesA.at(-1).status,'available');
  assert.equal(statesA.at(-1).reason,'CHANNEL_TAKEN_OVER');
  assert.equal(statesA.at(-1).movedToAnotherTab,true);
  assert.equal(revokedIds.length,0,'takeover must not revoke the channel');

  // Reload resilience: authenticated transport disconnect preserves channel & bootProof for re-attach
  broker.disconnect('socket-b2');
  assert.throws(()=>broker.channelTarget(owner.credential,ch.channelId,'wb-a'),/CHANNEL_NOT_OPEN/);
  const reloaded=broker.registerDocument('socket-a-reloaded',()=>true,()=>{},()=>{});
  broker.ready('socket-a-reloaded');
  const reattached=broker.attachChannel('socket-a-reloaded',reloaded.context,ch.channelId,ch.path,{bootProof});
  assert.equal(reattached.status,'controlled');
  assert.equal(reattached.channelId,ch.channelId);
  assert.equal(broker.channelTarget(owner.credential,ch.channelId,'wb-a').clientId,'socket-a-reloaded');

  // MCP detach() on mode:'channel' handle permanently invokes revokeChannel() and fires onChannelRevoked
  const currentListed=broker.pages(owner.credential).pages[0];
  const detachRes=broker.detach(owner.credential,currentListed.pageHandle);
  assert.equal(detachRes.status,'detached');
  assert.equal(detachRes.mode,'channel');
  assert.deepEqual(revokedIds,[ch.channelId]);
  assert.throws(()=>broker.channelTarget(owner.credential,ch.channelId,'wb-a'),/CHANNEL_REVOKED/);
  assert.throws(()=>broker.attachChannel('socket-a-reloaded',reloaded.context,ch.channelId,ch.path,{bootProof}),/CHANNEL_REVOKED/);
  assert.equal(broker.issueChannelBootProof(ch.channelId),null);
  const afterReload=broker.registerDocument('socket-after-disconnect',()=>true,()=>{},()=>{});
  assert.throws(()=>broker.attachChannel('socket-after-disconnect',afterReload.context,ch.channelId,ch.path,{bootProof}),/CHANNEL_REVOKED/);
 }finally{broker.close();}
});

test('sliding idle channel TTL extends on presentations and browser heartbeats past 2h, expires when idle, and stays bounded by browser session',()=>{
 let now=1000,authenticated=true;
 const broker2=new InteractionBroker('runtime-a',()=>now);
 try{
  const owner=broker2.registerOwner();
  const doc=broker2.registerDocument('socket-a',()=>authenticated,()=>{},()=>{});
  broker2.ready('socket-a');
  const ch=broker2.createChannel(owner.credential,'wb-a');
  const proof=broker2.issueChannelBootProof(ch.channelId)!;
  broker2.attachChannel('socket-a',doc.context,ch.channelId,ch.path,{bootProof:proof});

  // Advance 3 hours in 20s owner-renew increments, sending a heartbeat every hour (well under 2h idle TTL)
  const totalSteps=(3*60*60)/20;
  for(let i=1;i<=totalSteps;i++){
   now+=20_000;
   broker2.renew(owner.credential);
   if(i%180===0)assert.equal(broker2.heartbeat('socket-a'),true);
  }
  assert.equal(broker2.isChannelLive(ch.channelId),true,'active channel must survive past 2h idle TTL when receiving heartbeats');
  assert.equal(broker2.channelTarget(owner.credential,ch.channelId,'wb-a').clientId,'socket-a');

  // Session loss immediately revokes even though sliding TTL has plenty of time left
  authenticated=false;
  broker2.sweep();
  assert.equal(broker2.isChannelLive(ch.channelId),false);
  assert.throws(()=>broker2.channelTarget(owner.credential,ch.channelId,'wb-a'),/CHANNEL_REVOKED/);
 }finally{broker2.close();}
});

test('channel is permanently revoked on logout, session expiry, idle TTL expiry, and owner close',()=>{
 for(const mode of ['logout','session','ttl','owner'] as const){
  const f=fixture();
  try{
   const ch=f.broker.createChannel(f.owner.credential,'wb-a');
   const bootProof=f.broker.issueChannelBootProof(ch.channelId)!;
   f.broker.ready('socket-a');
   f.broker.attachChannel('socket-a',f.a.context,ch.channelId,ch.path,{bootProof});
   const target=f.broker.channelTarget(f.owner.credential,ch.channelId,'wb-a');
   assert.equal(target.current(),true);
   if(mode==='logout'){f.broker.logout('socket-a');}
   else if(mode==='session'){f.expireSession();}
   else if(mode==='ttl'){
    // Renewing owner lease alone (with no presentations or heartbeats) must never extend idle channel TTL
    const steps=Math.ceil(CHANNEL_IDLE_TTL_MS/10000)+1;
    for(let i=0;i<steps;i++){f.advance(10000);f.broker.renew(f.owner.credential);}
   }else{f.broker.closeOwner(f.owner.credential);}
   assert.equal(target.current(),false);
   assert.equal(target.signal.aborted,true);
   const nextDoc=f.broker.registerDocument('socket-next',()=>true,()=>{},()=>{});
   assert.throws(()=>f.broker.attachChannel('socket-next',nextDoc.context,ch.channelId,ch.path,{bootProof}),/CHANNEL_REVOKED/,mode);
  }finally{f.broker.close();}
 }
 assert.equal(CHANNEL_TTL_MS,CHANNEL_IDLE_TTL_MS);
});

test('owner harness propagates only when controlled, updates in place on renew with bound-document notify, and resolves strictly from live bindings',()=>{
 let now=1000,authA=true,authB=true;
 const broker=new InteractionBroker('runtime-a',()=>now);
 const statesA:any[]=[],statesB:any[]=[],statesManual:any[]=[],statesForeign:any[]=[],statesUnbound:any[]=[];
 try{
  assert.throws(()=>broker.registerOwner('general' as any),/INTERACTION_UNAVAILABLE/);
  const owner=broker.registerOwner();
  const foreign=broker.registerOwner('codex');
  assert.throws(()=>broker.renew(owner.credential,'general' as any),/INTERACTION_UNAVAILABLE/);

  const docA=broker.registerDocument('socket-a',()=>authA,s=>statesA.push(s),()=>{},{requireSummary:true});
  const docB=broker.registerDocument('socket-b',()=>authB,s=>statesB.push(s),()=>{});
  const docManual=broker.registerDocument('socket-manual',()=>true,s=>statesManual.push(s),()=>{});
  const docForeign=broker.registerDocument('socket-foreign',()=>true,s=>statesForeign.push(s),()=>{});
  const docUnbound=broker.registerDocument('socket-unbound',()=>true,s=>statesUnbound.push(s),()=>{});

  assert.deepEqual(broker.resolveDocumentHarness('not-hex'),{connected:false});
  assert.deepEqual(broker.resolveDocumentHarness(docA.documentRef!),{connected:false});
  assert.deepEqual(broker.resolveChannelHarness('not-hex'),{connected:false});
  assert.deepEqual(broker.resolveChannelHarness('0'.repeat(32)),{connected:false});

  const ch=broker.createChannel(owner.credential,'wb-a');
  const bootProof=broker.issueChannelBootProof(ch.channelId)!;
  assert.deepEqual(broker.resolveChannelHarness(ch.channelId),{connected:true});

  // Attaching before ready/summary keeps status 'available' and omits harness on publicState.
  const attaching=broker.attachChannel('socket-a',docA.context,ch.channelId,ch.path,{bootProof});
  assert.equal(attaching.status,'available');
  assert.equal(attaching.harness,undefined);
  // Live binding resolves connected with undefined harness when owner omitted harness.
  assert.deepEqual(broker.resolveDocumentHarness(docA.documentRef!),{connected:true,clientId:'socket-a'});

  broker.ready('socket-a');
  broker.setSummaryReady('socket-a',true);
  assert.equal(statesA.at(-1).status,'controlled');
  assert.equal(statesA.at(-1).harness,undefined);

  // Pending manual approval does not expose harness or resolve as connected.
  const req=broker.prepare(owner.credential,docManual.reference!,'wb-a');
  const prep=broker.preparePage('socket-manual',docManual.context,req.requestRef);
  assert.equal(statesManual.at(-1).status,'awaiting-approval');
  assert.equal(statesManual.at(-1).harness,undefined);
  assert.deepEqual(broker.resolveDocumentHarness(docManual.documentRef!),{connected:false});
  broker.approve('socket-manual',docManual.context,req.requestRef,prep.challenge,true);
  broker.ready('socket-manual');

  // Foreign-owned document with 'codex'.
  const fReq=broker.prepare(foreign.credential,docForeign.reference!,'wb-a');
  const fPrep=broker.preparePage('socket-foreign',docForeign.context,fReq.requestRef);
  broker.approve('socket-foreign',docForeign.context,fReq.requestRef,fPrep.challenge,true);
  assert.equal(statesForeign.at(-1).status,'available');
  assert.equal(statesForeign.at(-1).harness,undefined);
  broker.ready('socket-foreign');
  assert.equal(statesForeign.at(-1).status,'controlled');
  assert.equal(statesForeign.at(-1).harness,'codex');

  // renew() with new harness updates in place without revoking the channel and notifies every live bound doc of this owner only.
  const countABefore=statesA.length,countManualBefore=statesManual.length,countForeignBefore=statesForeign.length,countUnboundBefore=statesUnbound.length;
  broker.renew(owner.credential,'antigravity');
  assert.equal(broker.isChannelLive(ch.channelId),true);
  assert.equal(statesA.length,countABefore+1);
  assert.equal(statesA.at(-1).status,'controlled');
  assert.equal(statesA.at(-1).harness,'antigravity');
  assert.equal(statesManual.length,countManualBefore+1);
  assert.equal(statesManual.at(-1).harness,'antigravity');
  assert.equal(statesForeign.length,countForeignBefore);
  assert.equal(statesUnbound.length,countUnboundBefore);
  assert.deepEqual(broker.resolveDocumentHarness(docA.documentRef!),{connected:true,clientId:'socket-a',harness:'antigravity'});
  assert.deepEqual(broker.resolveDocumentHarness(docManual.documentRef!),{connected:true,clientId:'socket-manual',harness:'antigravity'});
  assert.deepEqual(broker.resolveChannelHarness(ch.channelId),{connected:true,harness:'antigravity'});

  // Same harness or omitted harness does not clear harness or emit redundant notifications.
  broker.renew(owner.credential,'antigravity');
  broker.renew(owner.credential);
  assert.equal(statesA.length,countABefore+1);
  assert.equal(broker.resolveChannelHarness(ch.channelId).harness,'antigravity');

  // Changing to another live harness notifies again and preserves channel.
  broker.renew(owner.credential,'claude');
  assert.equal(statesA.length,countABefore+2);
  assert.equal(statesA.at(-1).harness,'claude');
  assert.equal(broker.channelTarget(owner.credential,ch.channelId,'wb-a').clientId,'socket-a');

  // CHANNEL_OCCUPIED tab resolves disconnected even while channel is live.
  broker.ready('socket-b');
  assert.throws(()=>broker.attachChannel('socket-b',docB.context,ch.channelId,ch.path,{bootProof}),/CHANNEL_OCCUPIED/);
  assert.deepEqual(broker.resolveDocumentHarness(docB.documentRef!),{connected:false});

  // CHANNEL_TAKEN_OVER displaced Tab A loses harness and resolves disconnected; Tab B takes over.
  const taken=broker.attachChannel('socket-b',docB.context,ch.channelId,ch.path,{bootProof,takeover:true});
  assert.equal(taken.status,'controlled');
  assert.equal(taken.harness,'claude');
  assert.equal(statesA.at(-1).reason,'CHANNEL_TAKEN_OVER');
  assert.equal(statesA.at(-1).harness,undefined);
  assert.deepEqual(broker.resolveDocumentHarness(docA.documentRef!),{connected:false});
  assert.deepEqual(broker.resolveDocumentHarness(docB.documentRef!),{connected:true,clientId:'socket-b',harness:'claude'});

  // Unauthenticated session resolves disconnected even before sweep().
  authB=false;
  assert.deepEqual(broker.resolveDocumentHarness(docB.documentRef!),{connected:false});
  authB=true;

  // Expired owner lease resolves disconnected even before sweep().
  now+=OWNER_LEASE_MS+1;
  assert.deepEqual(broker.resolveDocumentHarness(docB.documentRef!),{connected:false});
  assert.deepEqual(broker.resolveDocumentHarness(docManual.documentRef!),{connected:false});
  assert.deepEqual(broker.resolveChannelHarness(ch.channelId),{connected:false});
  now-=OWNER_LEASE_MS+1;

  // Revoked channel resolves disconnected on both document and channel lookups and clears publicState harness.
  broker.revokeChannel(ch.channelId);
  assert.equal(statesB.at(-1).reason,'CHANNEL_REVOKED');
  assert.equal(statesB.at(-1).harness,undefined);
  assert.deepEqual(broker.resolveDocumentHarness(docB.documentRef!),{connected:false});
  assert.deepEqual(broker.resolveChannelHarness(ch.channelId),{connected:false});

  // Idle TTL expiry resolves channel disconnected before sweep().
  const ch2=broker.createChannel(owner.credential,'wb-a');
  const steps=Math.ceil(CHANNEL_IDLE_TTL_MS/20_000)+1;
  for(let i=0;i<steps;i++){now+=20_000;broker.renew(owner.credential);}
  assert.deepEqual(broker.resolveChannelHarness(ch2.channelId),{connected:false});

  // Disconnected socket resolves disconnected.
  broker.disconnect('socket-manual');
  assert.deepEqual(broker.resolveDocumentHarness(docManual.documentRef!),{connected:false});
 }finally{broker.close();}
});
