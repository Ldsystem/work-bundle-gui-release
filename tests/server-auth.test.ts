import {privateFixtureDirectory} from './windows-private-fixtures.ts';
import { test } from 'node:test';import assert from 'node:assert/strict';import {chmodSync,linkSync,lstatSync,mkdirSync,rmSync,readFileSync,symlinkSync,writeFileSync} from 'node:fs';import {join} from 'node:path';import { Auth } from '../server/auth.ts';
test('account hashes, session expiry, wrong password and per-account preferences',()=>{const root=privateFixtureDirectory('wb-auth-');let now=100;const auth=new Auth(join(root,'gui.sqlite'),()=>now);try{auth.create('alice','synthetic-long-password');assert.equal(auth.login('alice','wrong'),null);const token=auth.login('alice','synthetic-long-password')!;assert.equal(auth.username(token),'alice');assert.ok(!readFileSync(join(root,'gui.sqlite')).includes('synthetic-long-password'));assert.ok(!readFileSync(join(root,'gui.sqlite')).includes(token));auth.savePreferences('alice',{operation:'rules'});assert.deepEqual(auth.preferences('alice'),{operation:'rules'});now+=8*60*60*1000;assert.equal(auth.username(token),null)}finally{auth.close();rmSync(root,{recursive:true,force:true})}});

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
  app.auth.create('alice','synthetic-long-password');const token=app.auth.login('alice','synthetic-long-password')!;now+=8*60*60*1000;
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
 await denied({});await denied({Origin:origin});await denied({Origin:'http://other.invalid',Cookie:'wb_session='+token});await denied({Origin:origin,Host:'other.invalid',Cookie:'wb_session='+token});await denied({Cookie:'wb_session='+token});now+=8*60*60*1000;await denied({Origin:origin,Cookie:'wb_session='+token});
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
