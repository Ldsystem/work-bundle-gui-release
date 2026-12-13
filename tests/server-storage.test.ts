import {privateFixtureDirectory} from './windows-private-fixtures.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile,rm,symlink,link} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {stringify} from 'yaml';
import {createApp} from '../server/index.ts';
import {measureStorage} from '../server/storage.ts';
import {execFileSync} from 'node:child_process';

test('selected storage is an authenticated explicit read, with disjoint byte categories',async()=>{
 const root=privateFixtureDirectory('wb-storage-'),workspace=join(root,'workspace'),config=join(root,'config');
 const write=async(path:string,text:string)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,text)};
 const yaml=async(path:string,data:unknown)=>write(path,stringify(data));
 const metadata=stringify({metadata_version:4,workspace:{id:'wb-storage',slug:'Storage',mode:'multi-repository'},source_repositories:[]});
 await write(join(workspace,'.work-bundle/project.yaml'),metadata);
 await yaml(join(config,'bootstrap.yaml'),{work_bundle_root:process.env.WB_GUI_TEST_TOOLKIT_ROOT??resolve('../work-bundle-main'),project_registry:'$work_bundle_config_root/registry/projects.yaml'});
 await yaml(join(config,'registry/projects.yaml'),{device_bindings:{'wb-storage':{workspace_root:workspace}}});
 const files={'knowledge/notes/n.md':11,'orchestration/spec/archived/spec.md':17,'runtime/log.txt':23,'knowledge/indexes/derived.db':29,'git/member.git/objects/pack/x':31,'rules/r.md':37};
 for(const [path,size] of Object.entries(files))await write(join(workspace,'.work-bundle',path),'x'.repeat(size));
 await write(join(workspace,'source/ignored.ts'),'x'.repeat(4000));
 const app=createApp({statePath:join(root,'account.sqlite'),configRoot:config});
 try{
  await new Promise<void>(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+(app.server.address() as {port:number}).port;
  assert.equal((await fetch(base+'/api/storage/wb-storage')).status,401);
  app.auth.create('test','synthetic-long-password');const headers={Cookie:'wb_session='+app.auth.login('test','synthetic-long-password')};
  const response=await fetch(base+'/api/storage/wb-storage',{headers});assert.equal(response.status,200);
  const usage=await response.json();assert.equal(usage.state,'available');assert.equal(usage.workspaceId,'wb-storage');
  assert.deepEqual(Object.fromEntries(usage.categories.map((c:any)=>[c.id,c.bytes])),{notes:11,orchestration:17,generated:52,git:31,other:37+Buffer.byteLength(metadata)});
  assert.equal(usage.totalBytes,usage.categories.reduce((sum:number,c:any)=>sum+c.bytes,0));
  assert.equal((await fetch(base+'/api/storage/wb-foreign',{headers})).status,404);
  assert.equal((await fetch(base+'/api/storage/wb-storage?root=/tmp',{headers})).status,400);
  assert.equal((await fetch(base+'/api/storage/wb-storage',{headers,method:'POST'})).status,404);
  await yaml(join(config,'registry/projects.yaml'),{device_bindings:{}});
  assert.equal((await fetch(base+'/api/storage/wb-storage',{headers})).status,404,'removed binding cannot reuse measurements');
 }finally{await app.close();await rm(root,{recursive:true,force:true})}
});

test('measurement never follows links, counts multiply-linked aliases or opens secret contents',async()=>{
 const root=privateFixtureDirectory('wb-storage-links-'),workspace=join(root,'workspace'),control=join(workspace,'.work-bundle'),outside=join(root,'outside');
 try{
  await mkdir(control,{recursive:true});await mkdir(outside);await writeFile(join(outside,'protected'),'synthetic-canary'.repeat(500));
  await writeFile(join(control,'own.txt'),'12345');await symlink(outside,join(control,'escape'));await symlink(join(outside,'protected'),join(control,'file-link'));
  await link(join(outside,'protected'),join(control,'hard-link'));
  await mkdir(join(control,'credentials'));await writeFile(join(control,'credentials/credentials.yaml'),'excluded synthetic secret');
  const value=await measureStorage(workspace,'wb-links');
  assert.equal(value.state,'partial');assert.equal(value.totalBytes,5);assert.equal(value.files,1);assert.equal(value.skippedEntries,4);
  assert.deepEqual(value.limits,['excluded-entries']);assert.ok(!JSON.stringify(value).includes('synthetic-canary'));assert.ok(!JSON.stringify(value).includes(outside));
  const bounded=await measureStorage(workspace,'wb-links',undefined,{maxEntries:1});assert.equal(bounded.state,'partial');assert.ok(bounded.limits.includes('entry-limit'));
  const timed=await measureStorage(workspace,'wb-links',undefined,{maxMs:0});assert.equal(timed.state,'partial');assert.deepEqual(timed.limits,['time-limit']);
  const controller=new AbortController();controller.abort();await assert.rejects(()=>measureStorage(workspace,'wb-links',controller.signal),{name:'AbortError'});
  await renameControl();
  async function renameControl(){const {rename}=await import('node:fs/promises');await rename(control,join(workspace,'retained'));await symlink(outside,control);}
  const linked=await measureStorage(workspace,'wb-links');assert.equal(linked.state,'unavailable');assert.equal(linked.totalBytes,null);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('measurement reports empty as known zero and absent root as unavailable',async()=>{
 const root=privateFixtureDirectory('wb-storage-empty-');
 try{const absent=await measureStorage(root,'wb-empty');assert.equal(absent.state,'unavailable');assert.equal(absent.totalBytes,null);await mkdir(join(root,'.work-bundle'));const empty=await measureStorage(root,'wb-empty');assert.equal(empty.state,'available');assert.equal(empty.totalBytes,0);assert.ok(empty.categories.every(c=>c.bytes===0));}
 finally{await rm(root,{recursive:true,force:true})}
});

test('pinned descriptors resist transient ancestor replacement between metadata operations',{skip:process.platform==='win32'},async()=>{
 const root=privateFixtureDirectory('wb-storage-race-');
 try{
  await mkdir(join(root,'control/dir'),{recursive:true});await mkdir(join(root,'outside'));await writeFile(join(root,'control/dir/owned'),'12345');await writeFile(join(root,'outside/owned'),'x'.repeat(5000));
  const code=`import importlib.util,json,os,sys
spec=importlib.util.spec_from_file_location('storage',sys.argv[1]);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
base=os.path.realpath(sys.argv[2]);parent=base+'/control/dir';saved=base+'/saved';outside=base+'/outside';original=os.stat;touched=False
def raced(path,*args,**kwargs):
 global touched
 if not touched and os.fspath(path).endswith('owned'):
  touched=True;os.rename(parent,saved);os.symlink(outside,parent)
  try:return original(path,*args,**kwargs)
  finally:os.unlink(parent);os.rename(saved,parent)
 return original(path,*args,**kwargs)
os.stat=raced
value=m.measure(base+'/control');assert touched;assert value['totalBytes']==5,value
os.stat=original
real_open=os.open;touched=False
def raced_open(path,*args,**kwargs):
 global touched
 if not touched and os.fspath(path)=='dir':
  touched=True;os.rename(parent,saved);os.symlink(outside,parent)
  try:return real_open(path,*args,**kwargs)
  finally:os.unlink(parent);os.rename(saved,parent)
 return real_open(path,*args,**kwargs)
os.open=raced_open
value=m.measure(base+'/control');assert touched;assert value['totalBytes']==0,value;assert value['state']=='partial',value
print(json.dumps({'ancestorReplacementContained':True,'directoryOpenRefusedLink':True}))`;
  const output=execFileSync('uv',['run','--offline','--no-project','--python','3.13','python','-I','-B','-c',code,resolve('server/storage-helper.py'),root],{encoding:'utf8',timeout:10000,maxBuffer:8192,stdio:['ignore','pipe','ignore']});
  assert.deepEqual(JSON.parse(output),{ancestorReplacementContained:true,directoryOpenRefusedLink:true});
 }finally{await rm(root,{recursive:true,force:true})}
});

test('storage has no startup/snapshot collector and disconnect cancels the owning read',async()=>{
 const root=privateFixtureDirectory('wb-storage-cancel-'),app=createApp({statePath:join(root,'account.sqlite'),configRoot:join(root,'absent')});
 try{
  let reads=0,observed!:()=>void,signal:AbortSignal|undefined;
  const started=new Promise<void>(r=>observed=r);
  app.facade.getStorage=async(_id,active)=>{reads++;signal=active;observed();await new Promise<void>(r=>active!.addEventListener('abort',()=>r(),{once:true}));active!.throwIfAborted();throw Error()};
  await new Promise<void>(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+(app.server.address() as {port:number}).port;
  app.auth.create('test','synthetic-long-password');const headers={Cookie:'wb_session='+app.auth.login('test','synthetic-long-password')};
  await fetch(base+'/api/snapshot?view=dashboard',{headers});await fetch(base+'/api/snapshot?view=workspace&workspaceId=wb-test&operation=rules',{headers});assert.equal(reads,0);
  const controller=new AbortController(),pending=fetch(base+'/api/storage/wb-test',{headers,signal:controller.signal}).catch(()=>undefined);
  await started;controller.abort();await pending;
  for(let i=0;i<100&&!signal?.aborted;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(signal?.aborted,true);assert.equal(reads,1);
 }finally{await app.close();await rm(root,{recursive:true,force:true})}
});

// Windows cannot rename a directory while our no-delete metadata handle owns it.
test('native Windows traversal pins ancestors against replacement',{skip:process.platform!=='win32'},async()=>{
 const root=privateFixtureDirectory('wb-storage-native-');
 try{
  await mkdir(join(root,'control/dir'),{recursive:true});await writeFile(join(root,'control/dir/owned'),'12345');
  const code=`import importlib.util,json,os,sys
sys.path.insert(0,os.path.dirname(sys.argv[1]))
spec=importlib.util.spec_from_file_location('storage',sys.argv[1]);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
import windows_storage_helper as w
from contextlib import contextmanager
base=os.path.abspath(sys.argv[2]);parent=os.path.join(base,'control','dir');real=w.pinned;touched=False
@contextmanager
def attempt(path):
 global touched
 with real(path) as info:
  if path.endswith('owned'):
   touched=True
   try:os.rename(parent,os.path.join(base,'replaced'))
   except PermissionError:pass
   else:raise AssertionError('ancestor was renameable')
  yield info
w.pinned=attempt
value=m.measure(os.path.join(base,'control'));assert touched;assert value['state']=='available' and value['totalBytes']==5,value
print(json.dumps({'ancestorReplacementRefused':True}))`;
  const output=execFileSync('uv',['run','--offline','--no-project','--python','3.13','python','-I','-B','-c',code,resolve('server/storage-helper.py'),root],{encoding:'utf8',timeout:10000,maxBuffer:8192,stdio:['ignore','pipe','ignore']});
  assert.deepEqual(JSON.parse(output),{ancestorReplacementRefused:true});
 }finally{await rm(root,{recursive:true,force:true})}
});

test('native Windows storage job timeout terminates uv and its Python descendants',{skip:process.platform!=='win32'},async()=>{
 const {boundedCommand,windowsTreeKillCommand}=await import('../server/repository-git.ts');
 const {readFile}=await import('node:fs/promises');
 const root=privateFixtureDirectory('wb-storage-job-'),record=join(root,'owned-pids.json');let owned:number[]=[];
 try{
  const code="import subprocess,sys,time,os,json; child=subprocess.Popen([sys.executable,'-I','-B','-c','import time; time.sleep(60)']); open(sys.argv[1],'w').write(json.dumps([os.getppid(),os.getpid(),child.pid])); time.sleep(60)";
  const started=Date.now();
  await assert.rejects(()=>boundedCommand('uv',['run','--offline','--no-project','--python','3.13','python','-I','-B','-c',code,record],{cwd:root,env:process.env,windowsStorageJob:true,timeoutMs:3000,maxBytes:8192}));
  owned=JSON.parse(await readFile(record,'utf8'));
  assert.equal(owned.length,3);assert.ok(Date.now()-started<5000,'job termination has no additional taskkill grace');
  for(const pid of owned){assert.ok(Number.isSafeInteger(pid)&&pid>0);assert.throws(()=>process.kill(pid,0),'owned descendant remains alive: '+pid)}
 }finally{
  // On a failed native assertion, stop only PIDs recorded by this fixture.
  if(!owned.length)try{owned=JSON.parse(await readFile(record,'utf8'))}catch{}
  for(const pid of owned)if(Number.isSafeInteger(pid)&&pid>0)try{process.kill(pid,0);const stop=windowsTreeKillCommand(pid,process.env.SystemRoot);execFileSync(stop.command,stop.args,{stdio:'ignore',timeout:1000})}catch{}
  await rm(root,{recursive:true,force:true});
 }
});
