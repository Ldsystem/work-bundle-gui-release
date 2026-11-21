import test from 'node:test';
import assert from 'node:assert/strict';
import {InteractionBroker,OWNER_LEASE_MS,CHANNEL_TTL_MS} from '../server/interaction.ts';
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

test('dedicated /p/:channelId enforces single-tab custody, route binding, reload resilience, and permanent revocation on Disconnect/logout/expiry',()=>{
 const f=fixture();
 try{
  const ch=f.broker.createChannel(f.owner.credential);
  assert.match(ch.channelId,/^[a-f0-9]{32}$/);
  assert.equal(ch.path,'/p/'+ch.channelId);
  // Before any tab opens, channelTarget reports CHANNEL_NOT_OPEN and foreign owner is refused
  assert.throws(()=>f.broker.channelTarget(f.owner.credential,ch.channelId,'wb-a'),/CHANNEL_NOT_OPEN/);
  assert.throws(()=>f.broker.channelTarget(f.foreign.credential,ch.channelId,'wb-a'),/CHANNEL_UNAVAILABLE/);
  // Ordinary / tab cannot attach to channel
  assert.throws(()=>f.broker.attachChannel('socket-a',f.a.context,ch.channelId,'/'),/CHANNEL_ROUTE_REQUIRED/);
  // Wrong context cannot attach
  assert.throws(()=>f.broker.attachChannel('socket-a',f.b.context,ch.channelId,ch.path),/PAGE_UNAVAILABLE/);
  // Dedicated /p/:channelId tab attaches cleanly
  const attached=f.broker.attachChannel('socket-a',f.a.context,ch.channelId,ch.path);
  assert.equal(attached.status,'controlled');
  assert.equal(attached.mode,'channel');
  assert.equal(attached.channelId,ch.channelId);
  // Not ready yet -> still CHANNEL_NOT_OPEN until bridge readiness
  assert.throws(()=>f.broker.channelTarget(f.owner.credential,ch.channelId,'wb-a'),/CHANNEL_NOT_OPEN/);
  f.broker.ready('socket-a');
  const liveTarget=f.broker.channelTarget(f.owner.credential,ch.channelId,'wb-a');
  assert.equal(liveTarget.clientId,'socket-a');
  assert.equal(liveTarget.current(),true);
  // Channel binding does not leak into manual pages() list
  assert.deepEqual(f.broker.pages(f.owner.credential).pages,[]);
  // Second tab cannot hijack an occupied channel
  assert.throws(()=>f.broker.attachChannel('socket-b',f.b.context,ch.channelId,ch.path),/CHANNEL_OCCUPIED/);
  // Reload resilience: authenticated transport disconnect preserves channel registration for re-attach
  f.broker.disconnect('socket-a');
  assert.equal(liveTarget.current(),false);
  assert.equal(liveTarget.signal.aborted,true);
  assert.throws(()=>f.broker.channelTarget(f.owner.credential,ch.channelId,'wb-a'),/CHANNEL_NOT_OPEN/);
  const reloaded=f.broker.registerDocument('socket-a-reloaded',()=>true,()=>{},()=>{});
  const reattached=f.broker.attachChannel('socket-a-reloaded',reloaded.context,ch.channelId,ch.path);
  assert.equal(reattached.status,'controlled');
  assert.equal(reattached.channelId,ch.channelId);
  f.broker.ready('socket-a-reloaded');
  assert.equal(f.broker.channelTarget(f.owner.credential,ch.channelId,'wb-a').clientId,'socket-a-reloaded');
  // 1-click Disconnect permanently revokes and blocks silent reload reconnect
  f.broker.detachPage('socket-a-reloaded',reloaded.context);
  assert.throws(()=>f.broker.channelTarget(f.owner.credential,ch.channelId,'wb-a'),/CHANNEL_REVOKED/);
  assert.throws(()=>f.broker.attachChannel('socket-a-reloaded',reloaded.context,ch.channelId,ch.path),/CHANNEL_REVOKED/);
  const afterReload=f.broker.registerDocument('socket-after-disconnect',()=>true,()=>{},()=>{});
  assert.throws(()=>f.broker.attachChannel('socket-after-disconnect',afterReload.context,ch.channelId,ch.path),/CHANNEL_REVOKED/);
 }finally{f.broker.close();}
});

test('channel is permanently revoked on logout, session expiry, TTL expiry, and owner close',()=>{
 for(const mode of ['logout','session','ttl','owner'] as const){
  const f=fixture();
  try{
   const ch=f.broker.createChannel(f.owner.credential);
   f.broker.ready('socket-a');
   f.broker.attachChannel('socket-a',f.a.context,ch.channelId,ch.path);
   const target=f.broker.channelTarget(f.owner.credential,ch.channelId,'wb-a');
   assert.equal(target.current(),true);
   if(mode==='logout'){f.broker.logout('socket-a');}
   else if(mode==='session'){f.expireSession();}
   else if(mode==='ttl'){
    // Renewing owner lease must never extend channel TTL
    const steps=Math.ceil(CHANNEL_TTL_MS/10000)+1;
    for(let i=0;i<steps;i++){f.advance(10000);f.broker.renew(f.owner.credential);}
   }else{f.broker.closeOwner(f.owner.credential);}
   assert.equal(target.current(),false);
   assert.equal(target.signal.aborted,true);
   const nextDoc=f.broker.registerDocument('socket-next',()=>true,()=>{},()=>{});
   assert.throws(()=>f.broker.attachChannel('socket-next',nextDoc.context,ch.channelId,ch.path),/CHANNEL_REVOKED/,mode);
  }finally{f.broker.close();}
 }
});
