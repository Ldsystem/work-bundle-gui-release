import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {readInvocations} from '../server/invocations.ts';

test('aborting an obsolete invocation range terminates its SQLite child',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-invocation-cancel-')),pidFile=join(root,'child.pid');
 const priorPath=process.env.PATH,priorMarker=process.env.WB_GUI_TEST_CHILD_PID;
 let pid:number|undefined;
 try{
  await mkdir(join(root,'usage'));await mkdir(join(root,'bin'));await writeFile(join(root,'usage/invocations.sqlite3'),'synthetic');
  await writeFile(join(root,'bin/sqlite3'),'#!'+process.execPath+'\nrequire("node:fs").writeFileSync(process.env.WB_GUI_TEST_CHILD_PID,String(process.pid));setInterval(()=>{},1000);\n',{mode:0o700});
  process.env.PATH=join(root,'bin')+':'+priorPath;process.env.WB_GUI_TEST_CHILD_PID=pidFile;
  const controller=new AbortController();
  // Calling through the public reader checks that cancellation reaches the real spawn.
  const pending=readInvocations(root,undefined,{from:'2026-10-01T00:00:00Z',to:'2026-10-02T00:00:00Z'},controller.signal);
  for(let i=0;i<100;i++){try{pid=Number(await readFile(pidFile,'utf8'));break;}catch{await new Promise(r=>setTimeout(r,10));}}
  assert.ok(pid,'synthetic SQLite child started');
  controller.abort();
  const cancelled=await Promise.race([pending.then(()=>true),new Promise<boolean>(r=>setTimeout(()=>r(false),1000))]);
  assert.equal(cancelled,true,'abort must finish the read before the five-second timeout');
  for(let i=0;i<100;i++){try{process.kill(pid,0);}catch{pid=undefined;break;}await new Promise(r=>setTimeout(r,10));}
  assert.equal(pid,undefined,'SQLite child must be gone');
 }finally{
  if(pid){try{process.kill(pid,'SIGTERM');}catch{}}
  if(priorPath===undefined)delete process.env.PATH;else process.env.PATH=priorPath;
  if(priorMarker===undefined)delete process.env.WB_GUI_TEST_CHILD_PID;else process.env.WB_GUI_TEST_CHILD_PID=priorMarker;
  await rm(root,{recursive:true,force:true});
 }
});
