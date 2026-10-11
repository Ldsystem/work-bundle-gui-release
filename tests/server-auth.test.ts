import { test } from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync,readFileSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import { Auth } from '../server/auth.ts';
test('account hashes, session expiry, wrong password and per-account preferences',()=>{const root=mkdtempSync(join(tmpdir(),'wb-auth-'));let now=100;const auth=new Auth(join(root,'gui.sqlite'),()=>now);try{auth.create('alice','synthetic-long-password');assert.equal(auth.login('alice','wrong'),null);const token=auth.login('alice','synthetic-long-password')!;assert.equal(auth.username(token),'alice');assert.ok(!readFileSync(join(root,'gui.sqlite')).includes('synthetic-long-password'));assert.ok(!readFileSync(join(root,'gui.sqlite')).includes(token));auth.savePreferences('alice',{operation:'rules'});assert.deepEqual(auth.preferences('alice'),{operation:'rules'});now+=8*60*60*1000;assert.equal(auth.username(token),null)}finally{auth.close();rmSync(root,{recursive:true,force:true})}});

import { createApp } from '../server/index.ts';
test('every HTTP data route denies absent and expired sessions before adapter access',async()=>{
 const root=mkdtempSync(join(tmpdir(),'wb-http-'));let now=100;const app=createApp({statePath:join(root,'gui.sqlite'),configRoot:join(root,'absent-config'),clock:()=>now});
 try{await new Promise<void>(resolve=>app.server.listen(0,'127.0.0.1',resolve));const address=app.server.address() as {port:number};const base='http://127.0.0.1:'+address.port;let reads=0;
  app.reader.snapshot=async()=>{reads++;throw new Error('should not read')};
  app.reader.store.get=async()=>{reads++;throw new Error('should not read')};
  app.reader.store.project=()=>{reads++;throw new Error('should not read')};
  const routes:[string,string][]=[['/api/snapshot','GET'],['/api/content/'+'a'.repeat(32),'GET'],['/api/git/'+'a'.repeat(32)+'/history','GET'],['/api/git/'+'a'.repeat(32)+'/revision?commit='+'a'.repeat(40),'GET'],['/api/git/'+'a'.repeat(32)+'/diff?from='+'a'.repeat(40)+'&to='+'b'.repeat(40),'GET'],['/api/preferences','GET'],['/api/preferences','PUT'],['/api/auth/logout','POST']];
  for(const [path,method] of routes){const response=await fetch(base+path,{method});assert.equal(response.status,401,path);assert.deepEqual(await response.json(),{error:'AUTH_REQUIRED'})}
  app.auth.create('alice','synthetic-long-password');const token=app.auth.login('alice','synthetic-long-password')!;now+=8*60*60*1000;
  for(const [path,method] of routes){const response=await fetch(base+path,{method,headers:{Cookie:'wb_session='+token}});assert.equal(response.status,401,path)}
  assert.equal(reads,0,'no data adapter invoked before current-session checks');
 }finally{await app.close();rmSync(root,{recursive:true,force:true})}
});
