import test,{after} from 'node:test';
import {privateFixtureDirectory} from './windows-private-fixtures.ts';
import assert from 'node:assert/strict';
import { constants, closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync, chmodSync,copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { build } from 'esbuild';
import { createApp, parseServerCliArgs } from '../server/index.ts';
import { createRuntimeClient, DEFAULT_PREFERRED_PORT, runtimeContextFromLaunch, RUNTIME_HANDLE_FILENAME, RUNTIME_LOCK_FILENAME, type RuntimeContext, type RuntimeHandle } from '../server/runtime.ts';
import { windowsPrivateState } from '../server/windows-private-state.ts';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { installationStateRoot,stateRootFromModule,userDataRoot,windowsDataRoot } from '../server/state-paths.ts';
import { runtimeHandleSchema, runtimeIdentitySchema } from '../shared/runtime.ts';
import { runRuntimeCli } from '../server/runtime-cli.ts';

const source=resolve('.');const scratch=process.platform==='win32'?privateFixtureDirectory('runtime-'):resolve(source,'../.work-bundle/runtime/gui-on-demand-runtime/runtime-tests');if(process.platform==='win32')after(()=>rmSync(scratch,{recursive:true,force:true}));mkdirSync(scratch,{recursive:true,mode:0o700});writeFileSync(join(scratch,'package.json'),JSON.stringify({type:'module'}));
const compiled=mkdtempSync(join(scratch,'compiled-'));symlinkSync(join(source,'node_modules'),join(compiled,'node_modules'),process.platform==='win32'?'junction':'dir');const entry=join(compiled,'lib/server/index.js');const cli=join(compiled,'lib/server/runtime-cli.js');
await build({entryPoints:[resolve('server/index.ts'),resolve('server/runtime-cli.ts')],outdir:join(compiled,'lib/server'),bundle:true,packages:'external',platform:'node',format:'esm',target:'node24',logLevel:'silent'});
copyFileSync(resolve('server/windows-private-state.ps1'),join(compiled,'lib/server/windows-private-state.ps1'));
const runner=join(scratch,'ensure-runner.ts');writeFileSync(runner,`import { createRuntimeClient } from ${JSON.stringify(pathToFileURL(resolve('server/runtime.ts')).href)}; const result=await createRuntimeClient(JSON.parse(process.argv[2])).ensure({deadline:Date.now()+10000}); console.log(JSON.stringify(result)); if(!result.ok)process.exitCode=1;`);
const holder=join(scratch,'holder.cjs');writeFileSync(holder,`const fs=require('node:fs');const {tryLock}=require(${JSON.stringify(join(source,'node_modules/fs-native-extensions'))});const fd=process.env.WB_GUI_RUNTIME_INHERITED==='3'?3:fs.openSync(process.env.WB_GUI_RUNTIME_INHERITED==='claim'?require('node:path').join(JSON.parse(process.env.WB_GUI_RUNTIME_CONTEXT).runtimeRoot,'owner.lock'):process.argv[2],fs.constants.O_RDWR|fs.constants.O_CREAT|fs.constants.O_NOFOLLOW,0o600);if(!tryLock(fd))throw Error('lock denied');if(process.env.FIXTURE_PID_FILE)fs.writeFileSync(process.env.FIXTURE_PID_FILE,String(process.pid));process.stdout.write(String(process.pid)+'\\n');setInterval(()=>{},1000);`);
function fixture():{root:string;context:RuntimeContext} {const root=mkdtempSync(join(scratch,'case-'));mkdirSync(join(root,'config'),{mode:0o700});return {root,context:{installationRoot:compiled,configRoot:join(root,'config'),runtimeRoot:join(root,'runtime'),presentationStateRoot:join(root,'private'),entryPath:entry}}}
function handle(context:RuntimeContext):RuntimeHandle{return {schema_version:1,pid:process.pid,instance_id:'synthetic-instance',origin:'http://127.0.0.1:1',installation_root:context.installationRoot,config_root:context.configRoot}}
function writeState(context:RuntimeContext,data:unknown){mkdirSync(context.runtimeRoot!,{recursive:true,mode:0o700});writeFileSync(join(context.runtimeRoot!,RUNTIME_LOCK_FILENAME),'',{mode:0o600});writeFileSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME),JSON.stringify(data),{mode:0o600})}
async function until(predicate:()=>boolean|Promise<boolean>,limit=2000){const end=Date.now()+limit;while(Date.now()<end){if(await predicate())return;await new Promise(done=>setTimeout(done,10))}throw new Error('fixture condition timeout')}
async function stopOwned(context:RuntimeContext,owned:RuntimeHandle,signal:NodeJS.Signals='SIGTERM'){const path=join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME);if(existsSync(path)){const current=runtimeHandleSchema.safeParse(JSON.parse(readFileSync(path,'utf8')));assert.ok(current.success&&current.data.instance_id===owned.instance_id&&current.data.pid===owned.pid,'cleanup only exact fixture process')}try{process.kill(owned.pid,signal)}catch(error){if((error as NodeJS.ErrnoException).code!=='ESRCH')throw error}await until(async()=>!(await createRuntimeClient(context).discover({deadline:Date.now()+100})).ok);if(signal==='SIGTERM'&&process.platform!=='win32')await until(()=>!existsSync(path))}
async function runProcess(path:string,args:string[]=[],env:NodeJS.ProcessEnv={}):Promise<{status:number|null;output:string;error:string}>{const child=spawn(process.execPath,[...(path.endsWith('.ts')?['--import','tsx']:[]),path,...args],{cwd:source,env:{...process.env,...env},stdio:['ignore','pipe','pipe']});let output='',error='';child.stdout!.on('data',chunk=>output+=chunk);child.stderr!.on('data',chunk=>error+=chunk);const [status]=await once(child,'exit');return {status:status as number|null,output,error}}
async function holding(context:RuntimeContext):Promise<ChildProcess>{mkdirSync(context.runtimeRoot!,{recursive:true,mode:0o700});const child=spawn(process.execPath,[holder,join(context.runtimeRoot!,RUNTIME_LOCK_FILENAME)],{stdio:['ignore','pipe','pipe']});await once(child.stdout!,'data');return child}
async function killChild(child:ChildProcess){if(child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGKILL');await exited}}

test('closed runtime schemas reject credentials, redirects and noncanonical bindings',()=>{
 const {root,context}=fixture();try{const good=handle(context);assert.ok(runtimeHandleSchema.safeParse(good).success);assert.ok(runtimeIdentitySchema.safeParse({schema_version:1,pid:123,instance_id:'fixture-instance'}).success);for(const bad of [{...good,capability:'secret'},{...good,pid:0},{...good,origin:'http://localhost:4311'},{...good,origin:'https://127.0.0.1:4311'},{...good,origin:'http://127.0.0.1:4311/'},{...good,origin:'http://127.0.0.1:65536'},{...good,config_root:'/tmp/../config'},{...good,instance_id:'bad\nvalue'}])assert.equal(runtimeHandleSchema.safeParse(bad).success,false);assert.equal(runtimeIdentitySchema.safeParse({...good}).success,false)}finally{rmSync(root,{recursive:true,force:true})}
});
test('runtime handle admits canonical Windows bindings without accepting drive-relative or device paths',()=>{
 const identity={schema_version:1 as const,pid:123,instance_id:'windows-fixture',origin:'http://127.0.0.1:4311'};
 for(const installation_root of ['C:\\Tools\\GUI','D:\\','\\\\server\\share\\GUI','\\\\server\\share\\'])assert.equal(runtimeHandleSchema.safeParse({...identity,installation_root,config_root:'C:\\Users\\fixture\\.work-bundle'}).success,true,installation_root);
 for(const installation_root of ['C:GUI','C:/Tools/GUI','C:\\Tools\\..\\GUI','C:\\Tools\\\\GUI','\\\\?\\C:\\Tools\\GUI','\\\\.\\pipe\\GUI','\\\\server\\share\\..\\GUI'])assert.equal(runtimeHandleSchema.safeParse({...identity,installation_root,config_root:'C:\\Config'}).success,false,installation_root);
});
test('identity probe is closed, non-secret and available without an account session',async()=>{
 const {root,context}=fixture();const app=createApp({configRoot:context.configRoot,statePath:join(root,'account.sqlite3'),presentationStateRoot:join(root,'private'),runtimeInstanceId:'fixture-instance'});
 try{await new Promise<void>(done=>app.server.listen(0,'127.0.0.1',done));const address=app.server.address();assert.ok(address&&typeof address!=='string');const response=await fetch('http://127.0.0.1:'+address.port+'/api/runtime/identity');assert.equal(response.status,200);assert.deepEqual(await response.json(),{schema_version:1,pid:process.pid,instance_id:'fixture-instance'});}finally{await app.close();rmSync(root,{recursive:true,force:true})}
});
test('compiled CLI and direct entry refuse missing startup grants before writes',async()=>{
 const {root,context}=fixture();try{assert.deepEqual(await runRuntimeCli([],context),{ok:false,reason:'STARTUP_GRANT_REQUIRED'});assert.equal(existsSync(context.runtimeRoot!),false);for(const path of [cli,entry]){const result=await runProcess(path,[],{WB_GUI_ISOLATED_TEST:'1',WB_GUI_TEST_RUNTIME_ROOT:context.runtimeRoot,WB_GUI_CONFIG_ROOT:context.configRoot});assert.equal(result.status,1,result.error);assert.deepEqual(JSON.parse(result.output),{ok:false,reason:'STARTUP_GRANT_REQUIRED'});assert.equal(existsSync(context.runtimeRoot!),false)}assert.deepEqual(await runRuntimeCli(['--grant-local-start','--origin=http://127.0.0.1:1'],context),{ok:false,reason:'INVALID_ARGUMENTS'});assert.equal(existsSync(context.runtimeRoot!),false)}finally{rmSync(root,{recursive:true,force:true})}
});
test('discovery alone never creates state and cancelled ensure has no effects',async()=>{
 const {root,context}=fixture();try{const runtime=createRuntimeClient(context);assert.deepEqual(await runtime.discover(),{ok:false,reason:'RUNTIME_UNAVAILABLE'});assert.equal(existsSync(context.runtimeRoot!),false);const cancellation=new AbortController();cancellation.abort();assert.deepEqual(await runtime.ensure({signal:cancellation.signal}),{ok:false,reason:'RUNTIME_CANCELLED'});assert.equal(existsSync(context.runtimeRoot!),false)}finally{rmSync(root,{recursive:true,force:true})}
});
test('real concurrent callers converge, parents exit, restart rediscovery ignores stale environment',async()=>{
 const {root,context}=fixture();const runtime=createRuntimeClient(context);let current:RuntimeHandle|undefined;const oldOrigin=process.env.WB_GUI_ORIGIN;
 try{process.env.WB_GUI_ORIGIN='http://127.0.0.1:1';const calls=await Promise.all(Array.from({length:6},()=>runProcess(runner,[JSON.stringify(context)])));const results=calls.map(call=>{assert.equal(call.status,0,call.error);return JSON.parse(call.output)});assert.equal(new Set(results.map(result=>result.handle.pid)).size,1);assert.equal(new Set(results.map(result=>result.handle.instance_id)).size,1);assert.equal(results.filter(result=>result.status==='started').length,1);current=results[0].handle;const first=current!;assert.ok((await runtime.discover()).ok);if(process.platform==='win32')windowsPrivateState(context.runtimeRoot!,false,[RUNTIME_HANDLE_FILENAME,RUNTIME_LOCK_FILENAME]);else{assert.equal(lstatSync(context.runtimeRoot!).mode&0o777,0o700);for(const name of [RUNTIME_HANDLE_FILENAME,RUNTIME_LOCK_FILENAME])assert.equal(lstatSync(join(context.runtimeRoot!,name)).mode&0o777,0o600);}const later=await runtime.ensure();assert.ok(later.ok);assert.equal(later.status,'reused');assert.deepEqual(later.handle,first);
  await stopOwned(context,first,'SIGKILL');const restarted=await runtime.ensure();assert.ok(restarted.ok,JSON.stringify(restarted));current=restarted.handle;assert.notEqual(current.instance_id,first.instance_id);assert.notEqual(current.origin,first.origin);const observed=await runtime.discover();assert.ok(observed.ok);assert.equal(observed.handle.origin,current.origin);assert.equal(readFileSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME),'utf8').includes('capability'),false);
 }finally{if(oldOrigin===undefined)delete process.env.WB_GUI_ORIGIN;else process.env.WB_GUI_ORIGIN=oldOrigin;if(current)await stopOwned(context,current);rmSync(root,{recursive:true,force:true})}
});
test('direct compiled startup shares claim and cannot bypass a running owner',async()=>{
 const {root,context}=fixture();const env={...process.env,WB_GUI_ISOLATED_TEST:'1',WB_GUI_TEST_RUNTIME_ROOT:context.runtimeRoot,WB_GUI_CONFIG_ROOT:context.configRoot};const directContext={...context,presentationStateRoot:join(context.runtimeRoot!,'private')};const child=spawn(process.execPath,[entry,'--grant-local-start'],{env,stdio:['ignore','pipe','pipe']});let current:RuntimeHandle|undefined;
 try{const [data]=await once(child.stdout!,'data');const started=JSON.parse(String(data));assert.ok(started.ok,JSON.stringify(started));current=started.handle;const reused=await createRuntimeClient(directContext).ensure();assert.ok(reused.ok);assert.equal(reused.status,'reused');assert.deepEqual(reused.handle,current);const second=await runProcess(entry,['--grant-local-start'],env);assert.equal(second.status,0,second.error);assert.deepEqual(JSON.parse(second.output),{ok:true,status:'reused',handle:current});await stopOwned(directContext,current!);current=undefined;if(child.exitCode===null&&child.signalCode===null)await once(child,'exit');assert.equal(existsSync(join(context.runtimeRoot!,RUNTIME_LOCK_FILENAME)),true)}finally{if(current)await stopOwned(directContext,current);await killChild(child);rmSync(root,{recursive:true,force:true})}
});
test('normal exit removes own handle and exact cleanup preserves a replacement handle',{skip:process.platform==='win32'},async()=>{
 const {root,context}=fixture();let current:RuntimeHandle|undefined;
 try{const started=await createRuntimeClient(context).ensure();assert.ok(started.ok);current=started.handle;const replacement={...current,instance_id:'replacement-instance'};writeFileSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME),JSON.stringify(replacement),{mode:0o600});process.kill(current.pid,'SIGTERM');await until(async()=>{const observed=await createRuntimeClient(context).discover();return !observed.ok&&observed.reason==='STALE_RUNTIME'});assert.deepEqual(JSON.parse(readFileSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME),'utf8')),replacement);current=undefined;assert.equal(existsSync(join(context.runtimeRoot!,RUNTIME_LOCK_FILENAME)),true)}finally{if(current){try{process.kill(current.pid,'SIGKILL')}catch{}}rmSync(root,{recursive:true,force:true})}
});
test('live unresponsive native owner remains unavailable and is never displaced',async()=>{
 const {root,context}=fixture();const child=await holding(context);const lock=join(context.runtimeRoot!,RUNTIME_LOCK_FILENAME);const inode=lstatSync(lock).ino;writeFileSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME),JSON.stringify({...handle(context),pid:child.pid}),{mode:0o600});
 try{const result=await createRuntimeClient(context).ensure({deadline:Date.now()+200});assert.deepEqual(result,{ok:false,reason:'STARTUP_TIMEOUT'});assert.equal(child.exitCode,null);assert.equal(lstatSync(lock).ino,inode);assert.equal(JSON.parse(readFileSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME),'utf8')).pid,child.pid)}finally{await killChild(child);rmSync(root,{recursive:true,force:true})}
});
test('busy lock with reused PID or nonmatching identity refuses instead of spawning',async()=>{
 const {root,context}=fixture();const child=await holding(context);const server=createServer((_req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({schema_version:1,pid:process.pid,instance_id:'unrelated-instance'}))});await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));const address=server.address();assert.ok(address&&typeof address!=='string');const original={...handle(context),origin:'http://127.0.0.1:'+address.port};writeFileSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME),JSON.stringify(original),{mode:0o600});
 try{assert.deepEqual(await createRuntimeClient(context).ensure(),{ok:false,reason:'LIVE_OWNER_AMBIGUOUS'});assert.equal(child.exitCode,null);assert.deepEqual(JSON.parse(readFileSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME),'utf8')),original)}finally{await new Promise<void>(done=>server.close(()=>done()));await killChild(child);rmSync(root,{recursive:true,force:true})}
});
test('unsafe handle, claim and directory states refuse without replacement',async()=>{
 for(const unsafe of ['malformed','extra-key',...(process.platform==='win32'?[]:['public-mode']),'handle-symlink','handle-hardlink','lock-symlink','directory-symlink',...(process.platform==='win32'?[]:['directory-mode']),'missing-lock']){const {root,context}=fixture();const outside=join(root,'outside');writeFileSync(outside,'preserve',{mode:0o600});writeState(context,handle(context));const path=join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME);const lock=join(context.runtimeRoot!,RUNTIME_LOCK_FILENAME);
  try{if(unsafe==='malformed')writeFileSync(path,'{');if(unsafe==='extra-key')writeFileSync(path,JSON.stringify({...handle(context),token:'synthetic'}));if(unsafe==='public-mode')chmodSync(path,0o644);if(unsafe==='handle-symlink'){rmSync(path);symlinkSync(outside,path)}if(unsafe==='handle-hardlink'){const {linkSync}=await import('node:fs');linkSync(path,join(root,'linked-handle'))}if(unsafe==='lock-symlink'){rmSync(lock);symlinkSync(outside,lock)}if(unsafe==='directory-symlink'){rmSync(context.runtimeRoot!,{recursive:true});mkdirSync(join(root,'actual'),{mode:0o700});symlinkSync(join(root,'actual'),context.runtimeRoot!)}if(unsafe==='directory-mode')chmodSync(context.runtimeRoot!,0o755);if(unsafe==='missing-lock')rmSync(lock);
   const result=await createRuntimeClient(context).ensure();assert.deepEqual(result,{ok:false,reason:unsafe==='missing-lock'?'LIVE_OWNER_AMBIGUOUS':'UNSAFE_RUNTIME_STATE'},unsafe);assert.equal(readFileSync(outside,'utf8'),'preserve');assert.equal(existsSync(context.presentationStateRoot!),false);
  }finally{rmSync(root,{recursive:true,force:true})}
 }
});
test('foreign installation/config bindings remain untouched even with a free lock',async()=>{
 const {root,context}=fixture();const original={...handle(context),config_root:join(root,'another-config')};writeState(context,original);try{assert.deepEqual(await createRuntimeClient(context).ensure(),{ok:false,reason:'CONTEXT_MISMATCH'});assert.deepEqual(await createRuntimeClient(context).discover(),{ok:false,reason:'CONTEXT_MISMATCH'});assert.deepEqual(JSON.parse(readFileSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME),'utf8')),original);assert.equal(existsSync(context.presentationStateRoot!),false)}finally{rmSync(root,{recursive:true,force:true})}
});
test('explicit occupied port reports bind failure and preserves its unrelated listener',async()=>{
 const {root,context}=fixture();const server=createServer((_req,res)=>res.end('unrelated'));await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));const address=server.address();assert.ok(address&&typeof address!=='string');
 try{const result=await createRuntimeClient({...context,port:address.port}).ensure();assert.deepEqual(result,{ok:false,reason:'BIND_FAILED'});assert.equal(existsSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME)),false);assert.equal(await (await fetch('http://127.0.0.1:'+address.port)).text(),'unrelated')}finally{await new Promise<void>(done=>server.close(()=>done()));rmSync(root,{recursive:true,force:true})}
});
test('killed startup holding inherited fd 3 recovers without age or PID heuristics',async()=>{
 const {root,context}=fixture();const pidPath=join(root,'startup.pid');const prior=process.env.FIXTURE_PID_FILE;process.env.FIXTURE_PID_FILE=pidPath;let pending:Promise<Awaited<ReturnType<ReturnType<typeof createRuntimeClient>['ensure']>>>|undefined;let recovered:RuntimeHandle|undefined;
 try{pending=createRuntimeClient({...context,entryPath:holder}).ensure({deadline:Date.now()+3000});await until(()=>existsSync(pidPath));const ownedPid=Number(readFileSync(pidPath,'utf8'));assert.ok(ownedPid>0);assert.equal(existsSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME)),false);process.kill(ownedPid,'SIGKILL');assert.deepEqual(await pending,{ok:false,reason:'STARTUP_FAILED'});const started=await createRuntimeClient(context).ensure();assert.ok(started.ok,JSON.stringify(started));recovered=started.handle;}finally{if(prior===undefined)delete process.env.FIXTURE_PID_FILE;else process.env.FIXTURE_PID_FILE=prior;if(recovered)await stopOwned(context,recovered);rmSync(root,{recursive:true,force:true})}
});
test('launch context uses fixed normal roots, preferred port 43127 (0 in isolated tests), and explicit strict WB_GUI_PORT',()=>{
 const previous={isolated:process.env.WB_GUI_ISOLATED_TEST,testRoot:process.env.WB_GUI_TEST_RUNTIME_ROOT,port:process.env.WB_GUI_PORT};const {root,context}=fixture();try{delete process.env.WB_GUI_ISOLATED_TEST;process.env.WB_GUI_TEST_RUNTIME_ROOT=context.runtimeRoot;delete process.env.WB_GUI_PORT;const normal=runtimeContextFromLaunch(new URL('../server/runtime-cli.ts',import.meta.url).href);assert.notEqual(normal.runtimeRoot,context.runtimeRoot);assert.equal(normal.port,0);assert.equal(normal.preferredPort,DEFAULT_PREFERRED_PORT);assert.equal(normal.presentationStateRoot,installationStateRoot(source));assert.ok(!normal.presentationStateRoot!.startsWith(source),'private account/presentation state must live outside the installation directory');process.env.WB_GUI_ISOLATED_TEST='1';const isolated=runtimeContextFromLaunch(pathToFileURL(cli).href);assert.equal(isolated.runtimeRoot,context.runtimeRoot);assert.equal(isolated.port,0);assert.equal(isolated.preferredPort,0);assert.equal(isolated.installationRoot,compiled);assert.equal(isolated.presentationStateRoot,join(context.runtimeRoot!,'private'));process.env.WB_GUI_PORT='43999';const explicit=runtimeContextFromLaunch(pathToFileURL(cli).href);assert.equal(explicit.port,43999);assert.equal(explicit.preferredPort,0);}finally{for(const [key,value] of Object.entries({WB_GUI_ISOLATED_TEST:previous.isolated,WB_GUI_TEST_RUNTIME_ROOT:previous.testRoot,WB_GUI_PORT:previous.port})){if(value===undefined)delete process.env[key];else process.env[key]=value}rmSync(root,{recursive:true,force:true})}
});

test('non-strict preferredPort binds when free, falls back to OS port 0 on EADDRINUSE, and discoverBound accepts fallback without PORT_CONFLICT',async()=>{
 // Case 1: preferredPort is free -> binds that exact port
 {
  const {root,context}=fixture();
  const probe=createServer();
  await new Promise<void>(done=>probe.listen(0,'127.0.0.1',done));
  const freePort=(probe.address() as {port:number}).port;
  await new Promise<void>(done=>probe.close(()=>done()));
  let owned:RuntimeHandle|undefined;
  try{
   const started=await createRuntimeClient({...context,preferredPort:freePort}).ensure();
   assert.ok(started.ok,JSON.stringify(started));
   owned=started.handle;
   assert.equal(Number(new URL(started.handle.origin).port),freePort);
   const discovered=await createRuntimeClient({...context,preferredPort:freePort}).discover();
   assert.ok(discovered.ok);
   assert.equal(discovered.handle.origin,started.handle.origin);
  }finally{
   if(owned)await stopOwned(context,owned);
   rmSync(root,{recursive:true,force:true});
  }
 }
 // Case 2: preferredPort is occupied -> falls back cleanly to OS port 0 and discoverBound/ensure reuse it without PORT_CONFLICT
 {
  const {root,context}=fixture();
  const blocker=createServer((_req,res)=>res.end('occupied'));
  await new Promise<void>(done=>blocker.listen(0,'127.0.0.1',done));
  const occupiedPort=(blocker.address() as {port:number}).port;
  let owned:RuntimeHandle|undefined;
  try{
   const started=await createRuntimeClient({...context,preferredPort:occupiedPort}).ensure();
   assert.ok(started.ok,JSON.stringify(started));
   owned=started.handle;
   const actualPort=Number(new URL(started.handle.origin).port);
   assert.notEqual(actualPort,occupiedPort,'must fall back to a free OS ephemeral port');
   assert.ok(actualPort>0);
   const discovered=await createRuntimeClient({...context,preferredPort:occupiedPort}).discover();
   assert.ok(discovered.ok,'discoverBound must accept fallback port without PORT_CONFLICT');
   assert.equal(discovered.handle.origin,started.handle.origin);
   const reused=await createRuntimeClient({...context,preferredPort:occupiedPort}).ensure();
   assert.ok(reused.ok);
   assert.equal(reused.status,'reused');
   // Explicit strict port mismatch STILL produces PORT_CONFLICT
   assert.deepEqual(await createRuntimeClient({...context,port:occupiedPort}).discover(),{ok:false,reason:'PORT_CONFLICT'});
  }finally{
   if(owned)await stopOwned(context,owned);
   await new Promise<void>(done=>blocker.close(()=>done()));
   rmSync(root,{recursive:true,force:true});
  }
 }
});
test('unsupported platform refuses before runtime filesystem effects',async()=>{
 const descriptor=Object.getOwnPropertyDescriptor(process,'platform')!;const {root,context}=fixture();try{Object.defineProperty(process,'platform',{value:'aix'});assert.deepEqual(await createRuntimeClient(context).ensure(),{ok:false,reason:'PLATFORM_UNSUPPORTED'});assert.equal(existsSync(context.runtimeRoot!),false)}finally{Object.defineProperty(process,'platform',descriptor);rmSync(root,{recursive:true,force:true})}
});
test('explicit different port cannot reuse or rebind an existing shared owner',async()=>{
 const {root,context}=fixture();let current:RuntimeHandle|undefined;try{const result=await createRuntimeClient(context).ensure();assert.ok(result.ok);current=result.handle;const selected=Number(new URL(current.origin).port);const other=selected===65535?65534:selected+1;assert.deepEqual(await createRuntimeClient({...context,port:other}).ensure(),{ok:false,reason:'PORT_CONFLICT'});assert.deepEqual(await createRuntimeClient({...context,port:other}).discover(),{ok:false,reason:'PORT_CONFLICT'});const same=await createRuntimeClient({...context,port:selected}).ensure();assert.ok(same.ok);assert.equal(same.status,'reused');assert.deepEqual(same.handle,current)}finally{if(current)await stopOwned(context,current);rmSync(root,{recursive:true,force:true})}
});
test('free lock plus an invalid live identity is ambiguous, not permission to replace',async()=>{
 const {root,context}=fixture();const server=createServer((_req,res)=>res.end('{invalid identity'));await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));const address=server.address();assert.ok(address&&typeof address!=='string');const original={...handle(context),origin:'http://127.0.0.1:'+address.port};writeState(context,original);try{assert.deepEqual(await createRuntimeClient(context).ensure(),{ok:false,reason:'LIVE_OWNER_AMBIGUOUS'});assert.deepEqual(JSON.parse(readFileSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME),'utf8')),original);assert.equal(existsSync(context.presentationStateRoot!),false)}finally{await new Promise<void>(done=>server.close(()=>done()));rmSync(root,{recursive:true,force:true})}
});
test('startup deadline leaves no ready handle and releases its inherited claim',async()=>{
 const {root,context}=fixture();const delayed=join(root,'delayed.ts');writeFileSync(delayed,`import { startRuntime, inheritedLaunchContext } from ${JSON.stringify(pathToFileURL(resolve('server/runtime.ts')).href)}; await new Promise(done=>setTimeout(done,200)); const launch=inheritedLaunchContext(JSON.parse(process.env.WB_GUI_RUNTIME_CONTEXT!)); const result=await startRuntime(launch.context,launch.options); if(!result.ok)process.exitCode=1;`);try{assert.deepEqual(await createRuntimeClient({...context,entryPath:delayed}).ensure({deadline:Date.now()+80}),{ok:false,reason:'STARTUP_TIMEOUT'});await until(async()=>{const result=await createRuntimeClient(context).discover();return !result.ok&&result.reason==='RUNTIME_UNAVAILABLE'});assert.equal(existsSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME)),false);assert.equal(existsSync(context.presentationStateRoot!),false)}finally{rmSync(root,{recursive:true,force:true})}
});
test('detached child rejects inherited descriptor for a different safe inode before Auth',{skip:process.platform==='win32'},async()=>{
 const {root,context}=fixture();writeState(context,handle(context));rmSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME));const wrong=join(root,'wrong.lock');const fd=openSync(wrong,constants.O_RDWR|constants.O_CREAT|constants.O_NOFOLLOW,0o600);const child=spawn(process.execPath,[entry,'--grant-local-start'],{stdio:['ignore','pipe','pipe',fd,'pipe'],env:{...process.env,WB_GUI_RUNTIME_INHERITED:'3',WB_GUI_RUNTIME_INSTANCE:'synthetic-child',WB_GUI_RUNTIME_CONTEXT:JSON.stringify({...context,port:0}),WB_GUI_RUNTIME_DEADLINE:String(Date.now()+1000)}});closeSync(fd);let output='';child.stdio[4]!.on('data',(chunk:Buffer)=>output+=chunk.toString());try{const [status]=await once(child,'exit');assert.equal(status,1);assert.deepEqual(JSON.parse(output),{ok:false,reason:'UNSAFE_RUNTIME_STATE'});assert.equal(existsSync(context.presentationStateRoot!),false);assert.equal(existsSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME)),false)}finally{await killChild(child);rmSync(root,{recursive:true,force:true})}
});
test('non-sticky writable runtime ancestry refuses before claim or Auth initialization',{skip:process.platform==='win32'},async()=>{
 for(const mode of [0o770,0o777]){
  const {root,context}=fixture();const parent=join(root,'unsafe-parent');mkdirSync(parent,{mode});chmodSync(parent,mode);const selected={...context,runtimeRoot:join(parent,'runtime')};let owned:RuntimeHandle|undefined;
  try{const result=await createRuntimeClient(selected).ensure();if(result.ok)owned=result.handle;assert.deepEqual(result,{ok:false,reason:'UNSAFE_RUNTIME_STATE'},'ancestor mode '+mode.toString(8));assert.equal(existsSync(selected.runtimeRoot),false);assert.equal(existsSync(join(selected.runtimeRoot,RUNTIME_LOCK_FILENAME)),false);assert.equal(existsSync(selected.presentationStateRoot!),false)}finally{if(owned)await stopOwned(selected,owned);rmSync(root,{recursive:true,force:true})}
 }
});
for(const behavior of ['timeout','reset'] as const)test('free native lock plus identity '+behavior+' preserves handle without startup',async()=>{
 const {root,context}=fixture();const startedPath=join(root,'spawned.pid');const instrumentedEntry=join(root,'entry.ts');writeFileSync(instrumentedEntry,`import { writeFileSync } from 'node:fs'; import { startRuntime, inheritedLaunchContext, reportInheritedFailure } from ${JSON.stringify(pathToFileURL(resolve('server/runtime.ts')).href)}; import { createApp } from ${JSON.stringify(pathToFileURL(resolve('server/index.ts')).href)}; writeFileSync(${JSON.stringify(startedPath)},String(process.pid)); const launch=inheritedLaunchContext(JSON.parse(process.env.WB_GUI_RUNTIME_CONTEXT!)); const result=await startRuntime(launch.context,launch.options,createApp); reportInheritedFailure(result); if(!result.ok)process.exitCode=1;`);
 const selected={...context,entryPath:instrumentedEntry};let connections=0,requests=0;const server=createServer((req)=>{requests++;if(behavior==='reset')req.socket.destroy()});server.on('connection',()=>connections++);await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));const address=server.address();assert.ok(address&&typeof address!=='string');const original={...handle(context),origin:'http://127.0.0.1:'+address.port};writeState(context,original);const saved=readFileSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME),'utf8');const inode=lstatSync(join(context.runtimeRoot!,RUNTIME_LOCK_FILENAME)).ino;let owned:RuntimeHandle|undefined;
 try{const result=await createRuntimeClient(selected).ensure({deadline:Date.now()+3000});if(result.ok)owned=result.handle;assert.deepEqual(result,{ok:false,reason:'LIVE_OWNER_AMBIGUOUS'});assert.ok(requests>0,'actual listener received the probe');assert.equal(connections,1,'one fresh bounded probe without replay');assert.equal(readFileSync(join(context.runtimeRoot!,RUNTIME_HANDLE_FILENAME),'utf8'),saved);assert.equal(lstatSync(join(context.runtimeRoot!,RUNTIME_LOCK_FILENAME)).ino,inode);assert.equal(existsSync(startedPath),false);assert.equal(existsSync(context.presentationStateRoot!),false)}finally{if(owned)await stopOwned(selected,owned);server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));rmSync(root,{recursive:true,force:true})}
});

test('macOS, Linux, and Windows ordinary entries store private state outside the installation directory under OS-user data roots',()=>{
 const descriptor=Object.getOwnPropertyDescriptor(process,'platform')!,previous=process.env.LOCALAPPDATA;
 try{
  for(const [platform,expectedBase] of [
   ['darwin',join(homedir(),'Library','Application Support','work-bundle-gui')],
   ['linux',join(homedir(),'.local','state','work-bundle-gui')],
   ['win32',join(homedir(),'.work-bundle-gui')],
  ] as const){
   Object.defineProperty(process,'platform',{value:platform});
   if(platform==='win32')process.env.LOCALAPPDATA=join(source,'synthetic-shared-appdata');
   assert.equal(userDataRoot(),expectedBase,platform);
   if(platform==='win32')assert.equal(windowsDataRoot(),expectedBase);
   const sourceRoots=['account.ts','runtime-cli.ts','mcp.ts','index.ts'].map(name=>stateRootFromModule(pathToFileURL(join(source,'server',name)).href));
   const libRoots=['account.js','runtime-cli.js','mcp.js','index.js'].map(name=>stateRootFromModule(pathToFileURL(join(source,'lib/server',name)).href));
   assert.equal(new Set([...sourceRoots,...libRoots]).size,1,platform+' source and compiled entries share one realm');
   assert.ok(sourceRoots[0].startsWith(join(expectedBase,'installations')),platform+' lives under OS-user installations root');
   assert.ok(!sourceRoots[0].startsWith(source),platform+' never lives inside installation directory');
   assert.equal(runtimeContextFromLaunch(pathToFileURL(join(source,'server/runtime-cli.ts')).href).presentationStateRoot,sourceRoots[0],platform);
   if(platform==='win32')assert.equal(process.env.LOCALAPPDATA,join(source,'synthetic-shared-appdata'),'GUI path resolution does not change helper cache roots');
  }
 }finally{Object.defineProperty(process,'platform',descriptor);if(previous===undefined)delete process.env.LOCALAPPDATA;else process.env.LOCALAPPDATA=previous}
});

test('runtime-cli strictly rejects --grant-live-trace and runtime.ts spawn never propagates it',async()=>{
 const {root,context}=fixture();
 const capturedArgsPath=join(root,'spawn-argv.json');
 const probeEntry=join(root,'probe-entry.ts');
 writeFileSync(probeEntry,`import { writeFileSync } from 'node:fs'; import { startRuntime, inheritedLaunchContext, reportInheritedFailure } from ${JSON.stringify(pathToFileURL(resolve('server/runtime.ts')).href)}; import { createApp } from ${JSON.stringify(pathToFileURL(resolve('server/index.ts')).href)}; writeFileSync(${JSON.stringify(capturedArgsPath)},JSON.stringify(process.argv.slice(2))); const launch=inheritedLaunchContext(JSON.parse(process.env.WB_GUI_RUNTIME_CONTEXT!)); const result=await startRuntime(launch.context,launch.options,createApp); reportInheritedFailure(result); if(!result.ok)process.exitCode=1;`);
 let owned:RuntimeHandle|undefined;
 try{
  // 1. runtime-cli.ts rejects --grant-live-trace both in-process and as compiled CLI
  assert.deepEqual(await runRuntimeCli(['--grant-local-start','--grant-live-trace'],context),{ok:false,reason:'INVALID_ARGUMENTS'});
  assert.deepEqual(await runRuntimeCli(['--grant-live-trace'],context),{ok:false,reason:'STARTUP_GRANT_REQUIRED'});
  const cliResult=await runProcess(cli,['--grant-local-start','--grant-live-trace'],{WB_GUI_ISOLATED_TEST:'1',WB_GUI_TEST_RUNTIME_ROOT:context.runtimeRoot,WB_GUI_CONFIG_ROOT:context.configRoot});
  assert.equal(cliResult.status,1);
  assert.deepEqual(JSON.parse(cliResult.output),{ok:false,reason:'INVALID_ARGUMENTS'});
  assert.equal(existsSync(context.runtimeRoot!),false);

  // 2. server/index.ts CLI parser accepts --grant-live-trace ONLY alongside --grant-local-start
  assert.deepEqual(parseServerCliArgs(['--grant-local-start']),{ok:true,liveTrace:false});
  assert.deepEqual(parseServerCliArgs(['--grant-local-start','--grant-live-trace']),{ok:true,liveTrace:true});
  assert.deepEqual(parseServerCliArgs(['--grant-live-trace']),{ok:false,reason:'STARTUP_GRANT_REQUIRED'});
  assert.deepEqual(parseServerCliArgs(['--grant-local-start','--grant-live-trace','--grant-live-trace']),{ok:false,reason:'INVALID_ARGUMENTS'});
  assert.deepEqual(parseServerCliArgs(['--grant-local-start','--unknown']),{ok:false,reason:'INVALID_ARGUMENTS'});

  // 3. runtime.ts ensure() spawns server with ONLY --grant-local-start and NEVER --grant-live-trace
  const started=await createRuntimeClient({...context,entryPath:probeEntry}).ensure({deadline:Date.now()+8000});
  assert.ok(started.ok,JSON.stringify(started));
  owned=started.handle;
  const spawnedArgs=JSON.parse(readFileSync(capturedArgsPath,'utf8')) as string[];
  assert.deepEqual(spawnedArgs,['--grant-local-start']);
  assert.equal(spawnedArgs.includes('--grant-live-trace'),false);
 }finally{
  if(owned)await stopOwned(context,owned);
  rmSync(root,{recursive:true,force:true});
 }
});
