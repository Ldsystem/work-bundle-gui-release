import {privateFixtureDirectory} from './windows-private-fixtures.ts';
import { test } from 'node:test';import assert from 'node:assert/strict';import {chmodSync,linkSync,lstatSync,mkdirSync,rmSync,readFileSync,symlinkSync,writeFileSync} from 'node:fs';import {join} from 'node:path';import { Auth, SESSION_SLIDING_TTL_MS, SESSION_HARD_CAP_MS, SESSION_COOKIE_MAX_AGE_SECONDS, PRESENT_TICKET_TTL_MS } from '../server/auth.ts';
test('account hashes, sliding 14d session TTL with 30d hard cap, wrong password and per-account preferences',()=>{
 const root=privateFixtureDirectory('wb-auth-');let now=100;const auth=new Auth(join(root,'gui.sqlite'),()=>now);
 try{
  auth.create('alice','synthetic-long-password');
  assert.equal(auth.login('alice','wrong'),null);
  const token=auth.login('alice','synthetic-long-password')!;
  assert.equal(auth.username(token),'alice');
  assert.ok(!readFileSync(join(root,'gui.sqlite')).includes('synthetic-long-password'));
  assert.ok(!readFileSync(join(root,'gui.sqlite')).includes(token));
  auth.savePreferences('alice',{operation:'rules'});
  assert.deepEqual(auth.preferences('alice'),{operation:'rules'});
  // Still valid past old 8h window and after 13 days idle
  now+=13*24*60*60*1000;
  assert.equal(auth.username(token),'alice');
  // Touching slides expiry by 14d (to day 27)
  const touched=auth.touchSession(token);
  assert.ok(touched&&touched.username==='alice'&&touched.extended===true);
  // Advance another 10 days (day 23) — still alive thanks to sliding window
  now+=10*24*60*60*1000;
  assert.equal(auth.username(token),'alice');
  auth.touchSession(token);
  // Advance past 30d hard cap (day 30) — MUST expire even with activity!
  now=100+SESSION_HARD_CAP_MS;
  assert.equal(auth.username(token),null);

  // Separate idle token with NO touchSession expires cleanly at 14d
  const idleToken=auth.login('alice','synthetic-long-password')!;
  now+=SESSION_SLIDING_TTL_MS-1;
  assert.equal(auth.username(idleToken),'alice');
  now+=1;
  assert.equal(auth.username(idleToken),null);
 }finally{auth.close();rmSync(root,{recursive:true,force:true})}
});

import { createApp } from '../server/index.ts';
test('every HTTP data route denies absent and expired sessions before adapter access',async()=>{
 const root=privateFixtureDirectory('wb-http-');let now=100;const app=createApp({statePath:join(root,'gui.sqlite'),configRoot:join(root,'absent-config'),clock:()=>now});
 try{await new Promise<void>(resolve=>app.server.listen(0,'127.0.0.1',resolve));const address=app.server.address() as {port:number};const base='http://127.0.0.1:'+address.port;let reads=0;
  app.reader.snapshot=async()=>{reads++;throw new Error('should not read')};
  app.reader.store.get=async()=>{reads++;throw new Error('should not read')};
  app.reader.store.project=()=>{reads++;throw new Error('should not read')};
  app.facade.browserInvocations=async()=>{reads++;throw new Error('should not read')};
  const routes:[string,string][]=[['/api/repository?operation=summary&workspaceId=wb-selected','GET'],['/api/snapshot','GET'],['/api/invocations?from=2026-10-01T00:00:00Z&to=2026-10-02T00:00:00Z','GET'],['/api/record/wb-selected/'+'a'.repeat(64),'GET'],['/api/content/'+'a'.repeat(32)+'?workspaceId=wb-selected','GET'],['/api/content/'+'a'.repeat(32),'GET'],['/api/git/'+'a'.repeat(32)+'/history','GET'],['/api/git/'+'a'.repeat(32)+'/revision?commit='+'a'.repeat(40),'GET'],['/api/git/'+'a'.repeat(32)+'/diff?from='+'a'.repeat(40)+'&to='+'b'.repeat(40),'GET'],['/api/preferences','GET'],['/api/preferences','PUT'],['/api/auth/logout','POST']];
  for(const [path,method] of routes){const response=await fetch(base+path,{method});assert.equal(response.status,401,path);assert.deepEqual(await response.json(),{error:'AUTH_REQUIRED'})}
  app.auth.create('alice','synthetic-long-password');const token=app.auth.login('alice','synthetic-long-password')!;now+=SESSION_SLIDING_TTL_MS;
  for(const [path,method] of routes){const response=await fetch(base+path,{method,headers:{Cookie:'wb_session='+token}});assert.equal(response.status,401,path)}
  assert.equal(reads,0,'no data adapter invoked before current-session checks');
 }finally{await app.close();rmSync(root,{recursive:true,force:true})}
});

test('authenticated record route resolves opaque identity through facade and content selector passes current workspace',async()=>{const root=privateFixtureDirectory('wb-http-record-');const app=createApp({statePath:join(root,'gui.sqlite'),configRoot:join(root,'absent-config')});try{await new Promise<void>(resolve=>app.server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+(app.server.address() as {port:number}).port;app.auth.create('alice','synthetic-long-password');const token=app.auth.login('alice','synthetic-long-password')!;let records=0,contents=0;const key='a'.repeat(64),ref='b'.repeat(32);app.facade.getRecord=async(workspaceId,recordKey)=>{records++;assert.equal(workspaceId,'wb-selected');assert.equal(recordKey,key);return {state:'available',provenance:{workspaceId},data:{record:{recordKey,workspaceId}}} as any};app.facade.browserContent=async(contentRef,workspaceId)=>{contents++;assert.equal(contentRef,ref);assert.equal(workspaceId,'wb-selected');return {title:'Synthetic',kind:'rule',text:'Selected'};};const headers={Cookie:'wb_session='+token};const response=await fetch(base+'/api/record/wb-selected/'+key,{headers});assert.equal(response.status,200);assert.equal((await response.json()).data.record.recordKey,key);const content=await fetch(base+'/api/content/'+ref+'?workspaceId=wb-selected',{headers});assert.equal(content.status,200);assert.equal(records,1);assert.equal(contents,1);}finally{await app.close();rmSync(root,{recursive:true,force:true})}});

import { io } from 'socket.io-client';
test('socket upgrade independently requires loopback host, exact Origin and current session',async()=>{
 const root=privateFixtureDirectory('wb-socket-auth-');let now=100;const app=createApp({statePath:join(root,'gui.sqlite'),configRoot:join(root,'absent-config'),presentationStateRoot:join(root,'private'),clock:()=>now});
 try{await new Promise<void>(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+(app.server.address() as {port:number}).port;app.auth.create('test','synthetic-long-password');const token=app.auth.login('test','synthetic-long-password')!;
 const denied=async(extraHeaders:Record<string,string>)=>{const socket=io(origin,{transports:['websocket'],reconnection:false,timeout:1000,extraHeaders});try{await new Promise<void>((resolve,reject)=>{socket.once('connect',()=>reject(new Error('unexpected authenticated connection')));socket.once('connect_error',()=>resolve())});assert.equal(socket.connected,false)}finally{socket.disconnect()}};
 await denied({});await denied({Origin:origin});await denied({Origin:'http://other.invalid',Cookie:'wb_session='+token});await denied({Origin:origin,Host:'other.invalid',Cookie:'wb_session='+token});await denied({Cookie:'wb_session='+token});now+=SESSION_SLIDING_TTL_MS;await denied({Origin:origin,Cookie:'wb_session='+token});
 }finally{await app.close();rmSync(root,{recursive:true,force:true})}
});

test('authenticated invocation range route accepts exactly one valid from/to pair before any read',async()=>{
 const root=privateFixtureDirectory('wb-invocations-http-');const app=createApp({statePath:join(root,'gui.sqlite'),configRoot:join(root,'absent-config')});
 try{await new Promise<void>(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+(app.server.address() as {port:number}).port;app.auth.create('test','synthetic-long-password');const headers={Cookie:'wb_session='+app.auth.login('test','synthetic-long-password')};let reads=0;
  app.facade.browserInvocations=async range=>{reads++;assert.deepEqual(range,{from:'2026-10-01T00:00:00Z',to:'2026-10-02T00:00:00.999Z'});return {state:'available',range} as any};
  const valid='from=2026-10-01T00:00:00Z&to=2026-10-02T00:00:00.999Z';
  for(const query of ['','from=2026-10-01T00:00:00Z',valid+'&from=2026-10-01T00:00:00Z',valid+'&workspaceId=wb-a','from=2026-10-02T00:00:00Z&to=2026-10-01T00:00:00Z','from=2026-10-01&to=2026-10-02','from=2026-10-01T00:00:00%2B00:00&to=2026-10-02T00:00:00Z'])assert.equal((await fetch(base+'/api/invocations?'+query,{headers})).status,400,query);
  assert.equal(reads,0);const response=await fetch(base+'/api/invocations?'+valid,{headers});assert.equal(response.status,200);assert.equal(reads,1);assert.deepEqual((await response.json()).range,{from:'2026-10-01T00:00:00Z',to:'2026-10-02T00:00:00.999Z'});
  assert.equal((await fetch(base+'/api/invocations?'+valid,{method:'POST',headers})).status,404);
 }finally{await app.close();rmSync(root,{recursive:true,force:true})}
});

test('disconnecting an invocation range request aborts its facade read',async()=>{
 const root=privateFixtureDirectory('wb-invocation-disconnect-');
 const app=createApp({statePath:join(root,'gui.sqlite'),configRoot:join(root,'absent-config')});
 try{
  await new Promise<void>(r=>app.server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+(app.server.address() as {port:number}).port;
  app.auth.create('test','synthetic-long-password');const cookie='wb_session='+app.auth.login('test','synthetic-long-password');
  let signal:AbortSignal|undefined,started!:()=>void;
  const observed=new Promise<void>(r=>started=r);
  app.facade.browserInvocations=async(...args:any[])=>{signal=args[1];started();await new Promise(r=>setTimeout(r,250));return {state:'unavailable'} as any;};
  const controller=new AbortController();
  const pending=fetch(base+'/api/invocations?from=2026-10-01T00:00:00Z&to=2026-10-02T00:00:00Z',{headers:{Cookie:cookie},signal:controller.signal}).catch(()=>undefined);
  await observed;controller.abort();await pending;
  for(let i=0;i<100&&!signal?.aborted;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(signal?.aborted,true,'HTTP disconnect must reach the facade signal');
 }finally{await app.close();rmSync(root,{recursive:true,force:true});}
});

test('authenticated observation selectors are closed and invalid queries never traverse',async()=>{
 const root=privateFixtureDirectory('wb-observe-http-');const app=createApp({statePath:join(root,'gui.sqlite'),configRoot:join(root,'absent-config')});
 try{await new Promise<void>(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+(app.server.address() as {port:number}).port;app.auth.create('test','synthetic-long-password');const headers={Cookie:'wb_session='+app.auth.login('test','synthetic-long-password')};let reads=0;
  app.facade.observe=async query=>{reads++;assert.deepEqual(query,{view:'dashboard'});return {revision:'test'} as any};app.facade.snapshot=async()=>{reads++;return {revision:'legacy'} as any};
  for(const query of ['view=dashboard&view=dashboard','view=dashboard&path=anything','view=workspace&workspaceId=wb-a&operation=rules&detail=1'])assert.equal((await fetch(base+'/api/snapshot?'+query,{headers})).status,400);
  assert.equal(reads,0);assert.equal((await fetch(base+'/api/snapshot?view=dashboard',{headers})).status,200);assert.equal(reads,1);assert.equal((await fetch(base+'/api/snapshot',{headers})).status,200);assert.equal(reads,2);
 }finally{await app.close();rmSync(root,{recursive:true,force:true})}
});

test('repository HTTP shares closed bounds, origin and cancellation with the facade', async () => {
 const root = privateFixtureDirectory('wb-repository-http-');
 const app = createApp({ statePath: join(root, 'gui.sqlite'), configRoot: join(root, 'absent-config') });
 try {
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (app.server.address() as {port: number}).port;
  app.auth.create('test', 'synthetic-long-password');
  const headers = { Cookie: 'wb_session=' + app.auth.login('test', 'synthetic-long-password') };
  let reads = 0;
  app.facade.getRepository = async query => { reads++; return { state: 'available', provenance: {workspaceId: query.workspaceId}, data: {schemaVersion: 1, items: [], coverage: {state: 'complete', reason: null}, nextCursor: null} }; };
  const valid = 'operation=summary&workspaceId=wb-selected&limit=100';
  for (const query of [valid + '&detail=owners', valid + '&limit=1', valid + '&offset=0', valid + '&root=/tmp', 'operation=inventory&workspaceId=wb-selected', 'operation=blob&workspaceId=wb-selected&repositoryId=member&commit=' + 'a'.repeat(40) + '&path=x.ts&maxChars=65537']) assert.equal((await fetch(base + '/api/repository?' + query, {headers})).status, 400);
  assert.equal((await fetch(base + '/api/repository?' + valid, {headers: {...headers, Origin: 'http://other.invalid'}})).status, 403);
  assert.equal(reads, 0);
  assert.equal((await fetch(base + '/api/repository?' + valid, {headers})).status, 200); assert.equal(reads, 1);
  assert.equal((await fetch(base + '/api/repository?' + valid, {method: 'POST', headers})).status, 404);
  let signal: AbortSignal | undefined, started!: () => void;
  const observed = new Promise<void>(resolve => started = resolve);
  app.facade.getRepository = async (_query, cancellation) => { signal = cancellation; started(); await new Promise(resolve => setTimeout(resolve, 100)); return {state: 'unavailable', provenance: {}, reason: 'REPOSITORY_READ_CANCELLED', data: {schemaVersion: 1, operation: 'summary', coverage: {state: 'unavailable', reason: 'REPOSITORY_READ_CANCELLED'}}}; };
  const controller = new AbortController();
  const pending = fetch(base + '/api/repository?' + valid, {headers, signal: controller.signal}).catch(() => undefined);
  await observed; controller.abort(); await pending;
  for (let i = 0; i < 100 && !signal?.aborted; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(signal?.aborted, true);
 } finally { await app.close(); rmSync(root, {recursive: true, force: true}); }
});

test('POSIX Auth enforces owner-only 0700/0600 permissions and rejects symlink or hardlinked state files', { skip: process.platform === 'win32' }, () => {
 const root = privateFixtureDirectory('wb-auth-perms-');
 try {
  const stateDir = join(root, 'nested', 'state');
  const dbPath = join(stateDir, 'gui.sqlite3');
  const auth = new Auth(dbPath);
  try {
   auth.create('alice', 'synthetic-long-password');
   assert.equal(lstatSync(stateDir).mode & 0o777, 0o700, 'state directory must be owner-only 0700');
   assert.equal(lstatSync(dbPath).mode & 0o777, 0o600, 'account SQLite database must be owner-only 0600');
  } finally {
   auth.close();
  }

  // Symlinked state directory is rejected
  const realDir = join(root, 'real-dir');
  mkdirSync(realDir, { mode: 0o700 });
  const linkDir = join(root, 'link-dir');
  symlinkSync(realDir, linkDir);
  assert.throws(() => new Auth(join(linkDir, 'gui.sqlite3')), /UNSAFE_ACCOUNT_STATE/);

  // Symlinked SQLite file (including dangling symlink) is rejected
  const symDir = join(root, 'sym-file-dir');
  mkdirSync(symDir, { mode: 0o700 });
  symlinkSync(join(root, 'does-not-exist.sqlite3'), join(symDir, 'gui.sqlite3'));
  assert.throws(() => new Auth(join(symDir, 'gui.sqlite3')), /UNSAFE_ACCOUNT_STATE/);

  // Hardlinked SQLite file is rejected
  const hardDir = join(root, 'hard-file-dir');
  mkdirSync(hardDir, { mode: 0o700 });
  const outside = join(root, 'outside.sqlite3');
  writeFileSync(outside, '');
  chmodSync(outside, 0o600);
  linkSync(outside, join(hardDir, 'gui.sqlite3'));
  assert.throws(() => new Auth(join(hardDir, 'gui.sqlite3')), /UNSAFE_ACCOUNT_STATE/);
 } finally {
  rmSync(root, { recursive: true, force: true });
 }
});

test('Layer 1 login Max-Age matches sliding 14d TTL and Layer 2 wb_present_session strictly scopes HTTP routes with scopeRequired:"full"', async () => {
 const root = privateFixtureDirectory('wb-scoped-http-');
 let now = 1_700_000_000_000;
 const stateRoot = join(root, 'private');
 const app = createApp({ statePath: join(root, 'gui.sqlite'), configRoot: join(root, 'absent-config'), presentationStateRoot: stateRoot, runtimeInstanceId: 'inst-scoped', clock: () => now });
 try {
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (app.server.address() as { port: number }).port;
  app.auth.create('alice', 'synthetic-long-password');
  const loginRes = await fetch(base + '/api/auth/login', {
   method: 'POST',
   headers: { 'Content-Type': 'application/json' },
   body: JSON.stringify({ username: 'alice', password: 'synthetic-long-password' }),
  });
  assert.equal(loginRes.status, 200);
  const setCookieHeader = loginRes.headers.getSetCookie().join('; ');
  assert.match(setCookieHeader, new RegExp(`Max-Age=${SESSION_COOKIE_MAX_AGE_SECONDS}`));
  const loginBody = await loginRes.json();
  assert.equal(loginBody.authScope, 'full');

  // Create a live channel via interaction client so wb_present_session has a live bound channel
  app.facade.presentDestination = async (workspaceId, view) => ({
   state: 'available',
   provenance: { workspaceId, source: 'authenticated-local-gui' },
   data: { url: `${base}/?workspaceId=${workspaceId}&view=${view}`, selection: { workspaceId, workspaceView: view } },
  });
  const { createInteractionClient } = await import('../server/presentation.ts');
  const owner = createInteractionClient(stateRoot, base, 'inst-scoped');
  try {
   const ch0 = await owner.createChannel('wb-scoped');
   // Mint a ~60s single-use ticket and test expiry before creating the live channel
   const expiredTicket = app.auth.mintPresentationTicket({ channelId: ch0.channelId, workspaceId: 'wb-scoped', instanceId: 'inst-scoped' });
   now += PRESENT_TICKET_TTL_MS + 1;
   const expiredRedeem = await fetch(`${base}/p/${ch0.channelId}?workspaceId=wb-scoped&view=specifications&ticket=${expiredTicket}`, { redirect: 'manual' });
   assert.equal(expiredRedeem.status, 302);
   assert.equal(expiredRedeem.headers.get('set-cookie'), null, 'expired ticket must never set wb_present_session');

   // Allocate a fresh live channel (owner automatically re-registers after the 60s jump)
   const ch = await owner.createChannel('wb-scoped');
   const ticket = app.auth.mintPresentationTicket({ channelId: ch.channelId, workspaceId: 'wb-scoped', instanceId: 'inst-scoped' });
   const firstRedeem = await fetch(`${base}/p/${ch.channelId}?workspaceId=wb-scoped&view=specifications&section=requirements&ticket=${ticket}&evil=1`, { redirect: 'manual' });
   assert.equal(firstRedeem.status, 302);
   assert.equal(firstRedeem.headers.get('cache-control'), 'no-store');
   assert.equal(firstRedeem.headers.get('referrer-policy'), 'no-referrer');
   assert.equal(firstRedeem.headers.get('location'), `/p/${ch.channelId}`); // invalid unknown key 'evil' dropped, falls back cleanly
   const presentCookie = firstRedeem.headers.getSetCookie().find(c => c.startsWith('wb_present_session='));
   assert.ok(presentCookie, 'first valid redemption sets wb_present_session');
   assert.match(presentCookie!, /HttpOnly/);
   assert.match(presentCookie!, /SameSite=Strict/);
   const presentToken = presentCookie!.split(';')[0]!;

   // Atomic replay attempt of the same ticket fails to issue a cookie
   const replayRedeem = await fetch(`${base}/p/${ch.channelId}?workspaceId=wb-scoped&view=specifications&ticket=${ticket}`, { redirect: 'manual' });
   assert.equal(replayRedeem.status, 302);
   assert.equal(replayRedeem.headers.get('location'), `/p/${ch.channelId}?workspaceId=wb-scoped&view=specifications`);
   assert.equal(replayRedeem.headers.getSetCookie().length, 0, 'replayed ticket must never mint a second session');

   // GET /api/session reports authScope:'presentation' + scopedWorkspaceId + scopedChannelId
   const sessionRes = await fetch(base + '/api/session', { headers: { Cookie: presentToken } });
   assert.equal(sessionRes.status, 200);
   assert.deepEqual(await sessionRes.json(), {
    authenticated: true,
    authScope: 'presentation',
    scopedWorkspaceId: 'wb-scoped',
    scopedChannelId: ch.channelId,
    setupRequired: false,
   });

   // Stub facade readers for allowed routes and assert restricted routes NEVER invoke them
   let restrictedCalls = 0;
   app.facade.getRepository = async () => { restrictedCalls++; throw new Error('forbidden'); };
   app.facade.browserGit = async () => { restrictedCalls++; throw new Error('forbidden'); };
   app.facade.getRemoteStatus = async () => { restrictedCalls++; throw new Error('forbidden'); };
   app.facade.browserInvocations = async () => { restrictedCalls++; throw new Error('forbidden'); };
   app.facade.getStorage = async () => { restrictedCalls++; throw new Error('forbidden'); };
   app.facade.observe = async (query, opts) => {
    assert.equal(opts?.scopedWorkspaceId, 'wb-scoped');
    return { revision: 'r1', capturedAt: 'now', request: query, workspaces: [{ id: 'wb-scoped' }], rules: [], defects: [], invocations: { state: 'unavailable' }, contracts: { catalog: 'c', families: [] }, diagnostics: [] } as any;
   };
   app.facade.getRecord = async (ws, key) => ({
    state: 'available',
    provenance: { workspaceId: ws },
    data: { record: { recordKey: key, workspaceId: ws, collection: key.startsWith('c') ? 'credentials' : key.startsWith('d') ? 'defects' : 'artifacts' } },
   } as any);
   app.facade.browserContent = async (_ref, ws, opts) => {
    assert.equal(ws, 'wb-scoped');
    assert.equal(opts?.excludeSensitive, true);
    return { title: 'Spec', kind: 'artifact', text: 'ok' };
   };
   app.facade.getFlow = async (q) => ({ state: 'available', provenance: { workspaceId: q.workspaceId }, data: {} } as any);
   app.facade.getSprintPolicy = async (ws) => ({ state: 'available', provenance: { workspaceId: ws }, data: { enabled: true, valid: true, global: { present: false, enabled: false, valid: true, diagnostics: [] }, workspace: { present: false, enabled: false, valid: true, diagnostics: [] }, diagnostics: [] } } as any);
   app.facade.getSprintHistory = async (ws) => ({ state: 'empty', provenance: { workspaceId: ws }, data: { entries: [], count: 0, total: 0, next_cursor: null, range: { first_recorded_at: null, last_recorded_at: null }, retention: {}, partial_history: false, limitations: [], effective_policy: {} as any, diagnostics: [] } } as any);

   const headers = { Cookie: presentToken };
   // Allowed single-workspace non-sensitive endpoints succeed
   for (const allowedPath of [
    '/api/snapshot?view=workspace&workspaceId=wb-scoped&operation=overview',
    '/api/snapshot?view=workspace&workspaceId=wb-scoped&operation=agenda',
    '/api/snapshot?view=workspace&workspaceId=wb-scoped&operation=specifications&detail=true',
    '/api/snapshot?view=workspace&workspaceId=wb-scoped&operation=knowledge',
    '/api/snapshot?view=workspace&workspaceId=wb-scoped&operation=rules',
    '/api/snapshot?view=workspace&workspaceId=wb-scoped&operation=flows',
    '/api/record/wb-scoped/' + 'a'.repeat(64),
    '/api/content/' + 'b'.repeat(32) + '?workspaceId=wb-scoped',
    '/api/flow?workspaceId=wb-scoped&sourceKind=semantic-model&view=model&operation=list',
    '/api/sprint-policy/wb-scoped',
    '/api/sprint-history/wb-scoped',
   ]) {
    const r = await fetch(base + allowedPath, { headers });
    assert.equal(r.status, 200, `expected 200 for ${allowedPath}`);
   }

   // Every restricted/foreign/sensitive route returns 401 { error: 'AUTH_REQUIRED', scopeRequired: 'full' }
   for (const [deniedPath, method] of [
    ['/api/snapshot', 'GET'],
    ['/api/snapshot?view=dashboard', 'GET'],
    ['/api/snapshot?view=workspace&workspaceId=wb-foreign&operation=overview', 'GET'],
    ['/api/snapshot?view=workspace&workspaceId=wb-scoped&operation=repository', 'GET'],
    ['/api/snapshot?view=workspace&workspaceId=wb-scoped&operation=credentials', 'GET'],
    ['/api/snapshot?view=workspace&workspaceId=wb-scoped&operation=remote', 'GET'],
    ['/api/record/wb-foreign/' + 'a'.repeat(64), 'GET'],
    ['/api/record/wb-scoped/' + 'c'.repeat(64), 'GET'], // credentials record denied
    ['/api/record/wb-scoped/' + 'd'.repeat(64), 'GET'], // defects record denied
    ['/api/content/' + 'b'.repeat(32), 'GET'], // omitted workspaceId denied
    ['/api/content/' + 'b'.repeat(32) + '?workspaceId=wb-foreign', 'GET'],
    ['/api/flow?workspaceId=wb-foreign&sourceKind=semantic-model&view=model&operation=list', 'GET'],
    ['/api/sprint-policy/wb-foreign', 'GET'],
    ['/api/sprint-history/wb-foreign', 'GET'],
    ['/api/repository?operation=summary&workspaceId=wb-scoped', 'GET'],
    ['/api/git/' + 'b'.repeat(32) + '/history?workspaceId=wb-scoped', 'GET'],
    ['/api/remote/wb-scoped', 'GET'],
    ['/api/invocations?from=2026-10-01T00:00:00Z&to=2026-10-02T00:00:00Z', 'GET'],
    ['/api/storage/wb-scoped', 'GET'],
    ['/api/preferences', 'GET'],
    ['/api/preferences', 'PUT'],
    ['/api/execution-live/wb-scoped', 'GET'],
   ] as const) {
    const r = await fetch(base + deniedPath, {
     method,
     headers: method === 'PUT' ? { ...headers, 'Content-Type': 'application/json' } : headers,
     ...(method === 'PUT' ? { body: '{}' } : {}),
    });
    assert.equal(r.status, 401, `expected 401 for ${method} ${deniedPath}`);
    assert.deepEqual(await r.json(), { error: 'AUTH_REQUIRED', scopeRequired: 'full' }, `${method} ${deniedPath}`);
   }
   assert.equal(restrictedCalls, 0, 'restricted handlers must never be called under wb_present_session');

   // POST /api/auth/logout revokes and clears wb_present_session
   const logoutRes = await fetch(base + '/api/auth/logout', { method: 'POST', headers });
   assert.equal(logoutRes.status, 200);
   assert.match(logoutRes.headers.getSetCookie().join('; '), /wb_present_session=;.*Max-Age=0/);
   const afterLogout = await fetch(base + '/api/session', { headers });
   assert.equal((await afterLogout.json()).authenticated, false);
  } finally {
   await owner.close();
  }
 } finally {
  await app.close();
  rmSync(root, { recursive: true, force: true });
 }
});
