import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, copyFile, realpath, symlink, rm, rename } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parse, stringify } from 'yaml';
import { ObservationFacade } from '../server/facade.ts';
import { loadCatalog, type Catalog } from '../server/orchestration.ts';
import { RepositoryService, type RepositoryServiceOptions } from '../server/repository.ts';
import { parseRepositoryQuery, repositoryQuerySchema, known, unknown, complete, unloaded, type ExecutionInventoryV1, type ExecutionRecord, type OwnerChain, type OwnerReference } from '../shared/repository.ts';
import { parsePorcelain, boundedCommand, remoteAuthorityHost, repositoryEnvironment, windowsTreeKillCommand, type RepositorySpawner, type SpawnOptions } from '../server/repository-git.ts';
import { readExecutionInventoryWith, validateExecutionInventory, type ExecutionInventoryContext } from '../server/execution-inventory.ts';
import { spawn } from 'node:child_process';

const toolkit = process.env.WB_GUI_TEST_TOOLKIT_ROOT ?? resolve('../work-bundle-main');
const git = (root: string, ...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();
async function fixture(repository?: RepositoryServiceOptions, installedSchema=false) {
 const root = await realpath(await mkdtemp(join(tmpdir(), 'wb-repository-')));
 const workspace = join(root, 'workspace'), member = join(workspace, 'member'), config = join(root, 'config');
 const yaml = async (path: string, value: unknown) => { await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, stringify(value)); };
 await mkdir(member, { recursive: true }); git(member, 'init', '-q', '-b', 'main'); git(member, 'config', 'user.name', 'Synthetic'); git(member, 'config', 'user.email', 'synthetic@example.invalid');
 await writeFile(join(member, 'tracked.txt'), 'base\n'); git(member, 'add', '.'); git(member, 'commit', '-qm', 'Base');
 await yaml(join(workspace, '.work-bundle/project.yaml'), { metadata_version: 4, workspace: { id: 'wb-a', slug: 'A', mode: 'multi-repository' }, source_repositories: [{ id: 'member', default_branch: 'main', remote: {canonical: 'https://USER_CANARY:PASS_CANARY@example.invalid/PATH_CANARY?QUERY_CANARY#FRAGMENT_CANARY', aliases: []}, remote_execution: { schema_version: 1, mode: 'required', default_environment: 'linux', environments: { linux: { os_family: 'linux', arch: 'amd64', purpose: 'Linux build & pytest', preferred_sync: 'auto', sync_excludes: ['dist/**'] } } }, workspace_binding: { type: 'member', name: 'member' } }], control_plane: { remote: 'git@control.invalid:SECRET_PATH' } });
 let selectedToolkit = toolkit;
 if(installedSchema){
  selectedToolkit=join(root,'toolkit');const loaded=await loadCatalog(toolkit);
  await mkdir(join(selectedToolkit,'references/assets/orchestration/contract'),{recursive:true});
  await writeFile(join(selectedToolkit,'references/assets/orchestration/contract/active-catalog.json'),JSON.stringify({schema_version:1,catalog_id:loaded.catalog.catalog_id,active_catalog_path:loaded.path}));
  await yaml(join(selectedToolkit,loaded.path),loaded.catalog);
  await mkdir(join(selectedToolkit,'references'),{recursive:true});await copyFile(new URL('./fixtures/execution-inventory-v1.schema.json',import.meta.url),join(selectedToolkit,'references/execution-inventory-v1.schema.json'));
 }
 await yaml(join(config, 'bootstrap.yaml'), { work_bundle_root: selectedToolkit, project_registry: '$work_bundle_config_root/registry/projects.yaml' });
 await yaml(join(config, 'registry/projects.yaml'), { projects: [], device_bindings: { 'wb-a': { workspace_root: workspace, repositories: { member: { project_root: member, git_common_dir: git(member,'rev-parse','--path-format=absolute','--git-common-dir') } } } } });
 const facade = new ObservationFacade({ configRoot: config, allowedWorkspaceIds: ['wb-a'], repository });
 return { root, workspace, member, config, facade, clean: () => rm(root, { recursive: true, force: true }) };
}

test('public registry metadata screens remote authority hosts before any outward projection', async () => {
 const f = await fixture();
 try {
  const snapshot = await f.facade.reader.snapshot('wb-a', 'registry');
  const serialized = JSON.stringify(snapshot);
  for (const secret of ['USER_CANARY', 'PASS_CANARY', 'PATH_CANARY', 'QUERY_CANARY', 'FRAGMENT_CANARY', 'SECRET_PATH']) assert.ok(!serialized.includes(secret), secret);
  assert.ok(serialized.includes('example.invalid')); assert.ok(serialized.includes('control.invalid'));
  const summary:any=await f.facade.getRepository({operation:'summary',workspaceId:'wb-a'});
  assert.deepEqual(summary.data.items[0].remoteHost,{state:'known',value:'example.invalid'});
  assert.deepEqual(summary.data.items[0].remoteExecution,{schemaVersion:1,mode:'required',defaultEnvironment:'linux',environments:{linux:{osFamily:'linux',arch:'amd64',purpose:'Linux build & pytest',preferredSync:'auto',syncExcludes:['dist/**']}}});
  const inv:any=await f.facade.getRepository({operation:'inventory',workspaceId:'wb-a',repositoryId:'member'});
  assert.deepEqual(inv.data.remoteExecution,summary.data.items[0].remoteExecution);
  for (const secret of ['USER_CANARY', 'PASS_CANARY', 'PATH_CANARY', 'QUERY_CANARY', 'FRAGMENT_CANARY']) assert.ok(!JSON.stringify(summary).includes(secret),secret);
 } finally { await f.clean(); }
});

test('all six query forms reject incompatible fields, duplicates and bounds before reads', () => {
 const workspaceId='wb-a',repositoryId='member',commit='a'.repeat(40),itemKey='b'.repeat(64);
 for(const query of [
  {operation:'summary',workspaceId}, {operation:'inventory',workspaceId,repositoryId},
  {operation:'log',workspaceId,repositoryId,itemKey}, {operation:'commit',workspaceId,repositoryId,commit},
  {operation:'tree',workspaceId,repositoryId,commit}, {operation:'blob',workspaceId,repositoryId,commit,path:'dir/file.ts'},
 ]) assert.ok(repositoryQuerySchema.safeParse(query).success,JSON.stringify(query));
 for(const query of [
  {operation:'summary',workspaceId,detail:'owners'}, {operation:'summary',workspaceId,repositoryId},
  {operation:'inventory',workspaceId,repositoryId,offset:0}, {operation:'inventory',workspaceId,repositoryId,detail:'deep'},
  {operation:'log',workspaceId,repositoryId,itemKey,commit}, {operation:'commit',workspaceId,repositoryId,commit:'HEAD'},
  {operation:'tree',workspaceId,repositoryId,commit,directory:'../credentials'}, {operation:'tree',workspaceId,repositoryId,commit,detail:'owners'},
  {operation:'blob',workspaceId,repositoryId,commit,path:'x.ts',cursor:'x'}, {operation:'blob',workspaceId,repositoryId,commit,path:'x.ts',maxChars:65537},
  {operation:'summary',workspaceId,limit:101}, {operation:'summary',workspaceId,workspace_root:'/tmp'},
 ]) assert.equal(repositoryQuerySchema.safeParse(query).success,false,JSON.stringify(query));
 for(const params of ['operation=summary&workspaceId=wb-a&limit=1&limit=1','operation=summary&workspaceId=wb-a&limit=1e2'])assert.throws(()=>parseRepositoryQuery(new URLSearchParams(params)),/INVALID_REPOSITORY_QUERY/);
});

test('NUL porcelain preserves path counts, rename pairs and conflict units', () => {
 assert.deepEqual(parsePorcelain(Buffer.from('MM tracked\0R  renamed\nfile\0old\nname\0?? new\nfile\0UU conflict\0')), {staged:2,unstaged:1,untracked:1,conflicted:1});
 for(const value of [' M missing-terminator','R  renamed\0','XX bad\0'])assert.throws(()=>parsePorcelain(Buffer.from(value)));
});

test('inventory retains duplicate, detached, missing and branch-only checkouts with independent status', async()=>{
 const f=await fixture();try{
  git(f.member,'branch','branch-only');git(f.member,'branch','release/one');
  const duplicate=join(f.root,'duplicate'),detached=join(f.root,'detached'),missing=join(f.root,'missing');
  git(f.member,'worktree','add','--force','-q',duplicate,'main');git(f.member,'worktree','add','--detach','-q',detached,'HEAD');git(f.member,'worktree','add','-q','-b','missing',missing);await rm(missing,{recursive:true,force:true});
  await writeFile(join(f.member,'tracked.txt'),'staged\n');git(f.member,'add','tracked.txt');await writeFile(join(f.member,'tracked.txt'),'unstaged\n');await writeFile(join(f.member,'untracked\nname.txt'),'unknown');
  const result:any=await f.facade.getRepository({operation:'inventory',workspaceId:'wb-a',repositoryId:'member'});
  assert.deepEqual(result.data.counts.branches,{state:'known',value:4});assert.deepEqual(result.data.counts.checkouts,{state:'known',value:4});
  const main=result.data.items.find((item:any)=>item.branch.value==='refs/heads/main');assert.equal(main.checkouts.items.length,2);
  const member=main.checkouts.items.find((checkout:any)=>checkout.path===f.member);assert.equal(member.type.value,'member-checkout');assert.deepEqual(member.status.value,{staged:1,unstaged:1,untracked:1,conflicted:0});
  assert.equal(main.checkouts.items.find((checkout:any)=>checkout.path===duplicate).status.value.staged,0);
  assert.equal(main.checkouts.items.find((checkout:any)=>checkout.path===duplicate).type.state,'unknown','unavailable producer does not establish linked type');
  assert.equal(result.data.items.find((item:any)=>item.rowKind==='detached').checkouts.items[0].path,detached);
  const missingRow=result.data.items.find((item:any)=>item.branch.value==='refs/heads/missing');assert.equal(missingRow.checkouts.items[0].presence.value,'missing');assert.equal(missingRow.checkouts.items[0].status.state,'unknown');assert.equal(missingRow.rowKind,'branch');
  assert.equal(result.data.items.find((item:any)=>item.branch.value==='refs/heads/branch-only').rowKind,'branch-only');
  assert.deepEqual(result.data.mandatoryBranches.items.map((item:any)=>item.ref),['refs/heads/main','refs/heads/release/one']);
  assert.equal(result.data.producerCoverage.owner_chains.state,'unavailable');
 }finally{await f.clean()}
});

test('proven branch-only rows have no checkout status and do not make changed totals unknown',async()=>{
 const f=await fixture({producer:async()=>undefined});try{
  git(f.member,'branch','branch-only');const query={operation:'inventory' as const,workspaceId:'wb-a',repositoryId:'member'};
  const clean:any=await f.facade.getRepository(query),branch=clean.data.items.find((item:any)=>item.branch.value==='refs/heads/branch-only');
  assert.equal(branch.rowKind,'branch-only');assert.deepEqual(branch.checkouts,{items:[],coverage:complete});assert.deepEqual(branch.status,{state:'not-applicable'});assert.deepEqual(clean.data.counts.changed,{state:'known',value:0});
  await writeFile(join(f.member,'tracked.txt'),'Changed synthetic source');const changed:any=await f.facade.getRepository(query);
  assert.deepEqual(changed.data.counts.changed,{state:'known',value:1});assert.deepEqual(changed.data.items.find((item:any)=>item.branch.value==='refs/heads/branch-only').status,{state:'not-applicable'});
 }finally{await f.clean()}
});

test('integrated totals exclude the default row while preserving its own ancestry and status',async()=>{
 const f=await fixture({producer:async()=>undefined});try{
  const query={operation:'inventory' as const,workspaceId:'wb-a',repositoryId:'member'},mainOnly:any=await f.facade.getRepository(query);
  assert.deepEqual(mainOnly.data.counts.integrated,{state:'known',value:0});
  git(f.member,'branch','branch-only');const result:any=await f.facade.getRepository(query),main=result.data.items.find((item:any)=>item.branch.value==='refs/heads/main');
  assert.deepEqual(result.data.counts.integrated,{state:'known',value:1});assert.ok(main.mandatoryRoles.includes('default'));assert.deepEqual(main.ancestry,{state:'known',value:{ahead:0,behind:0,contained:true}});assert.deepEqual(main.status,{state:'known',value:{staged:0,unstaged:0,untracked:0,conflicted:0}});
 }finally{await f.clean()}
});

test('incomplete checkout coverage leaves branch status and changed totals unknown rather than not applicable',async()=>{
 const f=await fixture({producer:async()=>undefined,git:{spawn:(command,args,options)=>args.includes('worktree')&&args.includes('list')?spawn(process.execPath,['-e','process.exit(1)'],options):spawn(command,args,options)}});
 try{
  git(f.member,'branch','branch-only');const result:any=await f.facade.getRepository({operation:'inventory',workspaceId:'wb-a',repositoryId:'member'}),branch=result.data.items.find((item:any)=>item.branch.value==='refs/heads/branch-only');
  assert.notEqual(branch.checkouts.coverage.state,'complete');assert.notEqual(branch.rowKind,'branch-only');assert.equal(branch.status.state,'unknown');assert.equal(result.data.counts.changed.state,'partial');assert.equal(result.data.counts.changed.minimum,0);assert.ok(result.data.counts.changed.unknownItems>0);
 }finally{await f.clean()}
});

test('repeated exact ancestry pairs share one command per inventory operation and are refreshed next request',async()=>{
 let ancestryCalls=0;const f=await fixture({producer:async()=>undefined,git:{spawn:(command,args,options)=>{if(args.includes('rev-list')&&args.includes('--left-right')&&args.includes('--count'))ancestryCalls++;return spawn(command,args,options)}}});
 try{
  for(let i=0;i<59;i++)git(f.member,'branch','same-tip-'+i);const query={operation:'inventory' as const,workspaceId:'wb-a',repositoryId:'member'};
  const result:any=await f.facade.getRepository(query);assert.equal(result.data.items.length,50);assert.deepEqual(result.data.counts.branches,{state:'known',value:60});assert.equal(ancestryCalls,1,'sixty identical exact tip/default pairs need one Git traversal');
  await f.facade.getRepository(query);assert.equal(ancestryCalls,2,'no persistent ancestry or admission cache');
 }finally{await f.clean()}
});

test('empty repositories remain available and explicitly unborn',async()=>{
 const f=await fixture();try{
  const empty=join(f.workspace,'empty');await mkdir(empty);git(empty,'init','-q','-b','main');
  const snapshot=await f.facade.reader.snapshot('wb-a','registry'),context=f.facade.reader.repositoryContext('wb-a',snapshot)!;
  context.members=[{id:'empty',root:empty,expectedCommonDir:git(empty,'rev-parse','--path-format=absolute','--git-common-dir'),defaultBranch:'main'}];const result:any=await new RepositoryService().read({operation:'inventory',workspaceId:'wb-a',repositoryId:'empty'},context);
  assert.equal(result.state,'available');assert.deepEqual(result.data.counts.branches,{state:'known',value:0});assert.equal(result.data.items[0].rowKind,'unborn');assert.deepEqual(result.data.items[0].tip,{state:'known',value:null});assert.equal(result.data.mandatoryBranches.items[0].present.value,false);
 }finally{await f.clean()}
});

test('inventory cursors bind exact sets, roots, detail mode and limit',async()=>{
 const f=await fixture();try{
  git(f.member,'branch','one');git(f.member,'branch','two');const query={operation:'inventory' as const,workspaceId:'wb-a',repositoryId:'member',limit:1};
  const first:any=await f.facade.getRepository(query);assert.ok(first.data.nextCursor);const cursor=first.data.nextCursor;
  assert.notEqual((await f.facade.getRepository({...query,cursor}) as any).data.items[0].itemKey,first.data.items[0].itemKey);
  await assert.rejects(()=>f.facade.getRepository({...query,cursor,detail:'owners'}),/CURSOR_UNAVAILABLE/);
  await assert.rejects(()=>f.facade.getRepository({...query,cursor,limit:2}),/CURSOR_UNAVAILABLE/);
  git(f.member,'branch','three');await assert.rejects(()=>f.facade.getRepository({...query,cursor}),/CURSOR_UNAVAILABLE/);
  await assert.rejects(()=>f.facade.getRepository({...query,workspaceId:'wb-other'}),/WORKSPACE_UNAVAILABLE/);
 }finally{await f.clean()}
});

test('inventory cursors bind fresh registered checkout identity and presence without binding status churn',async()=>{
 const f=await fixture({producer:async()=>undefined});try{
  const linked=join(f.root,'linked'),held=join(f.root,'held'),foreign=join(f.root,'foreign');git(f.member,'worktree','add','-q','-b','linked',linked);await mkdir(foreign);git(foreign,'init','-q','-b','main');
  const query={operation:'inventory' as const,workspaceId:'wb-a',repositoryId:'member',limit:1},first:any=await f.facade.getRepository(query),cursor=first.data.nextCursor;assert.ok(cursor);
  await f.facade.getRepository({...query,cursor});await writeFile(join(linked,'tracked.txt'),'Changed checkout status');await f.facade.getRepository({...query,cursor});
  const registration=git(f.member,'worktree','list','--porcelain','-z'),gitFile=await readFile(join(linked,'.git'));
  await writeFile(join(linked,'.git'),'gitdir: '+join(foreign,'.git')+'\n');assert.equal(git(f.member,'worktree','list','--porcelain','-z'),registration,'administrative registration did not change');
  await assert.rejects(()=>f.facade.getRepository({...query,cursor}),/CURSOR_UNAVAILABLE/,'same path with foreign live Git identity invalidates cursor');
  await writeFile(join(linked,'.git'),gitFile);await f.facade.getRepository({...query,cursor});
  await rename(linked,held);await assert.rejects(()=>f.facade.getRepository({...query,cursor}),/CURSOR_UNAVAILABLE/,'registered path disappearance invalidates cursor');
  await rename(held,linked);await f.facade.getRepository({...query,cursor});
 }finally{await f.clean()}
});

const ownedPidAlive=(pid:number)=>{try{process.kill(pid,0);return true}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return false;throw error}};
for(const mode of ['cancel','timeout','prefix'] as const)test('actual warmed uv '+mode+' terminates its owned Python and Git descendants and releases pipes/pool',{skip:process.platform==='win32'},async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'wb-owned-uv-'))),script=join(root,'reader.py'),ready=join(root,'ready.json');
 let uvPid:number|undefined,info:{python:number;git:number;pythonGroup:number;gitGroup:number}|undefined;
 const validPid=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>1&&value!==process.pid;
 const cleanup=()=>{for(const pid of [info?.git,info?.python,uvPid])if(validPid(pid))try{process.kill(pid,'SIGKILL')}catch{}};
 const delay=(ms:number)=>new Promise<void>(done=>setTimeout(done,ms));
 const controller=new AbortController();let emergency=false;
 await writeFile(script,'# /// script\n# requires-python = ">=3.13"\n# dependencies = []\n# ///\nimport json, os, subprocess, time\nchild = subprocess.Popen(["git", "hash-object", "--stdin"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)\nwith open('+JSON.stringify(ready)+', "w") as stream:\n json.dump({"python": os.getpid(), "git": child.pid, "pythonGroup": os.getpgrp(), "gitGroup": os.getpgid(child.pid)}, stream)\ntry:\n time.sleep(0.05)\n'+(mode==='prefix'?' print("PREFIX_END", flush=True)\n':'')+' time.sleep(4)\nfinally:\n child.kill()\n child.wait()\n');
 const observed=boundedCommand('uv',['--cache-dir',join(homedir(),'.cache/uv'),'run','--python','3.13','--script',script],{cwd:root,env:{...repositoryEnvironment(),UV_OFFLINE:'1'},signal:controller.signal,timeoutMs:mode==='timeout'?500:3000,spawn:(command,args,options)=>{const child=spawn(command,args,options);uvPid=child.pid;return child},...(mode==='prefix'?{prefix:{maxBytes:64,end:(buffer:Buffer)=>{const index=buffer.indexOf('PREFIX_END\n');return index<0?undefined:index+11}}}:{})}).then(bytes=>({state:'resolved' as const,prefix:bytes.equals(Buffer.from('PREFIX_END\n'))}),error=>({state:'rejected' as const,code:error instanceof Error?error.message:'UNAVAILABLE'}));
 const watchdog=setTimeout(()=>{emergency=true;cleanup()},5000);
 try{
  for(let i=0;i<200&&!info;i++){try{info=JSON.parse(await readFile(ready,'utf8'))}catch{}if(!info)await delay(10)}
  assert.ok(info&&validPid(info.python)&&validPid(info.git)&&validPid(uvPid),'actual warmed uv reader became ready');
  const separatePython=info.python!==uvPid,ownedGroup=info.pythonGroup===uvPid&&info.gitGroup===uvPid;
  if(mode==='cancel')controller.abort();
  const outcome=await Promise.race([observed,delay(900).then(()=>({state:'watchdog' as const}))]);
  let allGone=false;for(let i=0;i<100;i++){allGone=![uvPid,info.python,info.git].some(pid=>ownedPidAlive(pid));if(allGone)break;await delay(5)}
  assert.notEqual(outcome.state,'watchdog','teardown must close descendant-held stdout pipes promptly');assert.equal(emergency,false);assert.ok(separatePython,'fixture exercises uv retaining a distinct Python child');assert.ok(ownedGroup,'uv, Python and normal Git child share the owned group');assert.ok(allGone,'all owned descendants exit before test cleanup');
  assert.deepEqual(outcome,mode==='prefix'?{state:'resolved',prefix:true}:{state:'rejected',code:mode==='cancel'?'REPOSITORY_READ_CANCELLED':'REPOSITORY_READ_LIMIT'});
  const slots=await Promise.all(Array.from({length:4},()=>boundedCommand(process.execPath,['-e','process.stdout.write("ok")'],{cwd:root,timeoutMs:1000})));assert.ok(slots.every(bytes=>bytes.equals(Buffer.from('ok'))));
 }finally{clearTimeout(watchdog);cleanup();await observed;await rm(root,{recursive:true,force:true})}
});

test('Windows native tree-control selectors are fixed, bounded and fail closed without raw errors',async()=>{
 assert.deepEqual(windowsTreeKillCommand(42,'C:\\Windows'),{command:'C:\\Windows\\System32\\taskkill.exe',args:['/PID','42','/T','/F']});
 for(const pid of [0,-1,1.5,NaN,Infinity])assert.throws(()=>windowsTreeKillCommand(pid,'C:\\Windows'),/REPOSITORY_UNAVAILABLE/);
 for(const root of [undefined,'relative','\\\\remote\\share','C:\\Windows\\..\\elsewhere','C:\\Windows\0'])assert.throws(()=>windowsTreeKillCommand(42,root),/REPOSITORY_UNAVAILABLE/);
 // Execute the Windows control branch with an emulated native helper on this
 // host. Actual Windows taskkill behavior is intentionally not claimed here.
 const platform=Object.getOwnPropertyDescriptor(process,'platform')!,previousRoot=process.env.SystemRoot,root=await mkdtemp(join(tmpdir(),'wb-tree-control-'));
 try{
  Object.defineProperty(process,'platform',{...platform,value:'win32'});process.env.SystemRoot='C:\\Windows';
  for(const outcome of ['success','error','timeout'] as const){
   const controller=new AbortController();let reader:ReturnType<typeof spawn>|undefined,control:ReturnType<typeof spawn>|undefined,captured:{args:readonly string[];options:SpawnOptions}|undefined;
   try{
    const pending=boundedCommand(process.execPath,['-e','setInterval(()=>{},1000)'],{cwd:root,signal:controller.signal,timeoutMs:3000,spawn:(command,args,options)=>{
     if(command==='C:\\Windows\\System32\\taskkill.exe'){
      captured={args,options};assert.ok(reader?.pid);assert.equal(args[1],String(reader!.pid));
      if(outcome==='error')throw new Error('SYNTHETIC_WINDOWS_CONTROL_ERROR');
      if(outcome==='success')reader!.kill('SIGKILL');
      control=spawn(process.execPath,['-e',outcome==='success'?'process.exit(0)':'setInterval(()=>{},1000)'],options);return control;
     }
     reader=spawn(command,args,options);return reader;
    }});
    const observed=pending.then(()=>({code:'UNEXPECTED_SUCCESS'}),error=>({code:error instanceof Error?error.message:'UNAVAILABLE'}));setTimeout(()=>controller.abort(),10);
    assert.deepEqual(await observed,{code:outcome==='success'?'REPOSITORY_READ_CANCELLED':'REPOSITORY_UNAVAILABLE'});assert.ok(captured);assert.deepEqual(captured.args,['/PID',String(reader!.pid),'/T','/F']);assert.equal(captured.options.shell,false);assert.equal(captured.options.windowsHide,true);assert.deepEqual(captured.options.stdio,['ignore','ignore','ignore']);assert.equal(reader!.exitCode!==null||reader!.signalCode!==null,true);
   }finally{reader?.kill('SIGKILL');control?.kill('SIGKILL')}
  }
 }finally{Object.defineProperty(process,'platform',platform);if(previousRoot===undefined)delete process.env.SystemRoot;else process.env.SystemRoot=previousRoot;await rm(root,{recursive:true,force:true})}
});

test('an exact off-page inventory item seeks its canonical bounded page with whole counts and ordinary continuation',async()=>{
 let producerReads=0;const childArgs:string[][]=[];
 const f=await fixture({producer:async()=>{producerReads++;return undefined},git:{spawn:(command,args,options)=>{childArgs.push([...args]);return spawn(command,args,options)}}});
 try{
  for(let i=0;i<8;i++)git(f.member,'branch','seek-'+i);
  const query={operation:'inventory' as const,workspaceId:'wb-a',repositoryId:'member',detail:'owners' as const};
  const whole:any=await f.facade.getRepository({...query,limit:100});const ordered=whole.data.items.map((item:any)=>item.itemKey),selected=ordered[5];
  producerReads=0;childArgs.length=0;
  const sought:any=await f.facade.getRepository({...query,limit:2,itemKey:selected});
  assert.deepEqual(sought.data.items.map((item:any)=>item.itemKey),ordered.slice(4,6),'seek returns the existing canonical page, not a singleton or a selected-first reorder');
  assert.equal(sought.data.items.length,2);assert.deepEqual(sought.data.counts,whole.data.counts);assert.deepEqual(sought.data.coverage,whole.data.coverage);assert.deepEqual(sought.data.producerCoverage,whole.data.producerCoverage);assert.ok(sought.data.nextCursor);
  assert.equal(producerReads,1,'one normal producer read for the one requested inventory');assert.ok(childArgs.every(args=>!args.some(arg=>['log','ls-tree','cat-file','diff-tree'].includes(arg))),'selection performs no history/content reads');
  const continuation:any=await f.facade.getRepository({...query,limit:2,cursor:sought.data.nextCursor});assert.deepEqual(continuation.data.items.map((item:any)=>item.itemKey),ordered.slice(6,8));assert.deepEqual(continuation.data.counts,whole.data.counts);
 }finally{await f.clean()}
});

test('inventory exact selectors reject incompatible forms, cross-scope keys, missing keys and fresh stale keys',async()=>{
 let producerReads=0;const f=await fixture({producer:async()=>{producerReads++;return undefined}});
 try{
  git(f.member,'branch','to-delete');const query={operation:'inventory' as const,workspaceId:'wb-a',repositoryId:'member',limit:1};
  const all:any=await f.facade.getRepository({...query,limit:100});const removed=all.data.items.find((item:any)=>item.branch.value==='refs/heads/to-delete').itemKey;
  const first:any=await f.facade.getRepository(query);producerReads=0;
  await assert.rejects(()=>f.facade.getRepository({...query,itemKey:removed,cursor:first.data.nextCursor}),/INVALID_REPOSITORY_QUERY/);assert.equal(producerReads,0,'incompatible selector rejected before inventory');
  await assert.rejects(()=>f.facade.getRepository({...query,itemKey:'f'.repeat(64)}),/SELECTION_UNAVAILABLE/);
  const snapshot=await f.facade.reader.snapshot('wb-a','registry'),context=f.facade.reader.repositoryContext('wb-a',snapshot)!;
  await assert.rejects(()=>new RepositoryService({producer:async()=>undefined}).read({...query,workspaceId:'wb-other',itemKey:removed},{...context,workspaceId:'wb-other'}),/SELECTION_UNAVAILABLE/,'same branch/path cannot substitute a foreign workspace item key');
  git(f.member,'branch','-D','to-delete');await assert.rejects(()=>f.facade.getRepository({...query,itemKey:removed}),/SELECTION_UNAVAILABLE/);
  const opaque='a'.repeat(64);
  assert.ok(repositoryQuerySchema.safeParse({...query,itemKey:opaque}).success);
  assert.equal(repositoryQuerySchema.options.length,6,'the transport retains its six existing operations');
  for(const input of [{...query,itemKey:opaque,cursor:'cursor'},{...query,itemKey:'refs/heads/main'},{operation:'summary',workspaceId:'wb-a',itemKey:opaque},{operation:'commit',workspaceId:'wb-a',repositoryId:'member',commit:'b'.repeat(40),itemKey:opaque}])assert.equal(repositoryQuerySchema.safeParse(input).success,false,JSON.stringify(input));
  assert.deepEqual(parseRepositoryQuery(new URLSearchParams({...query,limit:'1',itemKey:opaque})),{...query,itemKey:opaque});
 }finally{await f.clean()}
});

function ownerReference(catalog:Catalog,type:OwnerReference['type'],id:string,taskId='task-one'):OwnerReference{
 const family=catalog.families.find(family=>family.name===type)!;
 const values:Record<string,string>={id,state:'active',plan:'plan-one',phase:'phase-one',task:taskId};
 return {type,id,state:'active',plan_id:family.locator.variables.includes('plan')?'plan-one':null,phase_id:family.locator.variables.includes('phase')?'phase-one':null,path:family.locator.template.replace(/\{([a-z_]+)\}/g,(_,key:string)=>values[key])};
}
function ownerChain(catalog:Catalog,commit:string,taskId='task-one'):OwnerChain{
 const ref=(type:OwnerReference['type'],id:string)=>ownerReference(catalog,type,id,taskId);
 return {outline:known(null),specification:known(ref('specification','spec-one')),plan:known(ref('root-plan','plan-one')),phase:known(ref('phase','phase-one')),task:known(ref('task',taskId)),ownership:unknown('WB_EXECUTION_INVENTORY_OWNERSHIP_UNAVAILABLE'),executor_results:{items:[ref('executor-result','result-one')],coverage:complete},accepted_results:{items:[{reference:ref('accepted-task-result','accepted-one'),accepted_at:known('2026-10-25T00:00:00Z'),recorded_date:'2026-10-25',acceptance_commit:known({id:commit,provenance:'implementation-review-commit',review:ref('implementation-review','review-one')})}],coverage:complete},activity_at:known({at:'2026-10-25T00:00:00Z',source:'accepted-result',reference:ref('accepted-task-result','accepted-one')})};
}
function producerEnvelope(context:ExecutionInventoryContext,detail:'summary'|'owners',records:ExecutionRecord[]):ExecutionInventoryV1{
 return {schema_version:1,workspace_id:context.workspaceId,repository_id:context.repositoryId,observed_at:'2026-10-26T00:00:00Z',detail,repository_git_common_dir:known(git(context.workspaceRoot+'/member','rev-parse','--path-format=absolute','--git-common-dir')),coverage:{runtime_records:complete,bindings:complete,owner_chains:detail==='owners'?complete:unloaded,accepted_results:detail==='owners'?complete:unloaded},records,counts:{observed_records:records.length,observed_missing:records.filter(record=>record.checkout_presence.state==='known'&&record.checkout_presence.value==='missing').length,observed_retired:records.filter(record=>record.lifecycle_status.state==='known'&&record.lifecycle_status.value==='retired').length,invalid_candidates:0,coverage:complete},diagnostics:[]};
}
function executionRecord(member:string,path:string,executionId:string,branch:string|null,chains:OwnerChain[]=[]):ExecutionRecord{
 return {execution_id:executionId,repository_id:'member',record_sources:['sidecar','binding'],kind:known('worktree'),owner:known('work-bundle'),lifecycle_status:known('active'),checkout_path:path,checkout_presence:known('present'),recorded_identity:{source_repository:known(member),git_common_dir:known(git(member,'rev-parse','--path-format=absolute','--git-common-dir')),git_dir:known(git(path,'rev-parse','--absolute-git-dir')),branch_ref:known(branch),creation_head:known(git(path,'rev-parse','HEAD'))},observed_binding_count:chains.length,binding_coverage:complete,owner_chains:{items:chains,coverage:complete}};
}

test('owners joins exact checkouts, preserves historical multiplicity/acceptance, and never infers HEAD freshness for branch-only associations',async()=>{
 let reads=0;const f=await fixture({producer:async(context,detail)=>{
  reads++;const member=context.workspaceRoot+'/member',tip=git(member,'rev-parse','HEAD');
  const active=executionRecord(member,join(context.workspaceRoot,'..','execution'),'execution-one','refs/heads/topic',[ownerChain(context.catalog,tip)]);
  const historic={...active,execution_id:'historic-one',checkout_path:join(context.workspaceRoot,'..','removed'),checkout_presence:known('missing' as const),lifecycle_status:known('retired' as const),recorded_identity:{...active.recorded_identity,git_dir:unknown('WB_EXECUTION_INVENTORY_RECORD_INVALID'),branch_ref:known('refs/heads/historical')},owner_chains:{items:[ownerChain(context.catalog,tip),ownerChain(context.catalog,tip,'task-two')],coverage:complete}};
  const records=[active,historic];if(detail==='summary')for(const record of records)record.owner_chains={items:[],coverage:unloaded};
  return producerEnvelope(context,detail,records);
 }},true);
 try{
  git(f.member,'branch','historical');const execution=join(f.root,'execution'),linked=join(f.root,'linked');git(f.member,'worktree','add','-q','-b','topic',execution);git(f.member,'worktree','add','-q','-b','other',linked);
  await f.facade.getRepository({operation:'summary',workspaceId:'wb-a'});assert.equal(reads,0);
  const summary:any=await f.facade.getRepository({operation:'inventory',workspaceId:'wb-a',repositoryId:'member'});assert.equal(summary.data.detail,'summary');assert.equal(summary.data.counts.attributed.state,'not-loaded');assert.equal(summary.data.producerCoverage.owner_chains.state,'not-loaded');
  const result:any=await f.facade.getRepository({operation:'inventory',workspaceId:'wb-a',repositoryId:'member',detail:'owners'});
  const topic=result.data.items.find((item:any)=>item.branch.value==='refs/heads/topic'),historical=result.data.items.find((item:any)=>item.branch.value==='refs/heads/historical'),other=result.data.items.find((item:any)=>item.branch.value==='refs/heads/other');
  assert.equal(topic.checkouts.items[0].type.value,'execution-worktree');assert.equal(topic.checkouts.items[0].acceptanceFreshness.value,'at-accepted-commit');
  assert.equal(other.checkouts.items[0].type.value,'linked-worktree');assert.equal(other.checkouts.items[0].associations.items.length,0);
  assert.equal(historical.rowKind,'branch-only');assert.equal(historical.associations.items[0].relation,'historical-branch');assert.equal(historical.associations.items[0].chains.items.length,2);assert.equal(historical.checkouts.items.length,0);assert.equal(historical.acceptance.value,true);assert.equal(historical.additionalTaskCount.value,1);
  assert.deepEqual(result.data.counts.accepted,{state:'known',value:2},'accepted task rows, not accepted refs or current HEADs');assert.deepEqual(result.data.counts.retiredOrMissing,{state:'known',value:1},'overlapping missing/retired record counted once');
  const link=historical.associations.items[0].chains.items[0].task.value;assert.match(link.recordKey,/^[a-f0-9]{64}$/);await assert.rejects(()=>f.facade.getRecord('wb-a',link.recordKey),/RECORD_UNAVAILABLE/,'reference-only link grants no artifact admission');
  git(f.member,'branch','-D','historical');git(f.member,'branch','historical');const reused:any=await f.facade.getRepository({operation:'inventory',workspaceId:'wb-a',repositoryId:'member',detail:'owners'});assert.equal(reused.data.items.find((item:any)=>item.branch.value==='refs/heads/historical').associations.items.length,1);
 }finally{await f.clean()}
});

test('producer schema rejects unknown fields/codes, summary eager chains and scope mismatch',async()=>{
 const f=await fixture(undefined,true);try{
  const snapshot=await f.facade.reader.snapshot('wb-a','registry'),base=f.facade.reader.repositoryContext('wb-a',snapshot)!;const context={...base,repositoryId:'member'};
  const valid=producerEnvelope(context,'owners',[]);await validateExecutionInventory(valid,context,'owners');
  for(const invalid of [{...valid,extra:'bad'},{...valid,workspace_id:'wb-other'},{...valid,diagnostics:[{code:'RAW_CANARY',execution_id:null}]},{...valid,detail:'summary'}])await assert.rejects(()=>validateExecutionInventory(invalid,context,invalid.detail==='summary'?'summary':'owners'));
  const summary=producerEnvelope(context,'summary',[]);await validateExecutionInventory(summary,context,'summary');
 }finally{await f.clean()}
});

test('screened process boundary caps concurrency, cancellation, bytes and inherited credentials',async()=>{
 const secret='SYNTHETIC_ENV_CANARY';process.env.WB_SYNTHETIC_SECRET=secret;process.env.GIT_TRACE=secret;
 let active=0,peak=0;const observed:{args:readonly string[];env:NodeJS.ProcessEnv}[]=[];
 const instrument:RepositorySpawner=(command,args,options)=>{observed.push({args,env:options.env});const child=spawn(command,args,options);active++;peak=Math.max(active,peak);child.once('close',()=>active--);return child};
 try{
  await Promise.all(Array.from({length:9},()=>boundedCommand(process.execPath,['-e','setTimeout(()=>process.stdout.write("ok"),35)'],{cwd:tmpdir(),spawn:instrument})));assert.equal(peak,4);
  assert.ok(!JSON.stringify(observed).includes(secret));assert.ok(!('GIT_TRACE' in repositoryEnvironment()));
  const cancel=new AbortController();const pending=boundedCommand(process.execPath,['-e','setTimeout(()=>{},10000)'],{cwd:tmpdir(),spawn:instrument,signal:cancel.signal});setTimeout(()=>cancel.abort(),25);await assert.rejects(()=>pending,/REPOSITORY_READ_CANCELLED/);assert.equal(active,0);
  await assert.rejects(()=>boundedCommand(process.execPath,['-e','process.stderr.write("RAW_ERROR_CANARY");process.exit(1)'],{cwd:tmpdir(),spawn:instrument}),error=>error instanceof Error&&error.message==='REPOSITORY_UNAVAILABLE'&&!JSON.stringify(error).includes('RAW_ERROR_CANARY'));
  await assert.rejects(()=>boundedCommand(process.execPath,['-e','process.stdout.write("x".repeat(1000))'],{cwd:tmpdir(),maxBytes:50}),/REPOSITORY_READ_LIMIT/);
  await assert.rejects(()=>boundedCommand(process.execPath,['-e','setTimeout(()=>{},10000)'],{cwd:tmpdir(),timeoutMs:20}),/REPOSITORY_READ_LIMIT/);
 }finally{delete process.env.WB_SYNTHETIC_SECRET;delete process.env.GIT_TRACE}
});

test('remote display only returns supported authority hosts',()=>{
 assert.equal(remoteAuthorityHost('https://user:secret@Example.invalid/token?token#token'),'example.invalid');assert.equal(remoteAuthorityHost('git@example.invalid:path-token'),'example.invalid');
 for(const value of ['file:///secret','/local/path','ext::helper token','example.invalid:path?token','https://example.invalid/space token','host:/path'])assert.equal(remoteAuthorityHost(value),undefined,value);
});

test('local ancestry/upstream uses captured tips and ordinary commits do not become creation-HEAD drift',async()=>{
 const f=await fixture(undefined,true);
 try{
  const execution=join(f.root,'execution');git(f.member,'worktree','add','-q','-b','topic',execution);
  const accepted=git(execution,'rev-parse','HEAD');await writeFile(join(execution,'topic.txt'),'topic');git(execution,'add','.');git(execution,'commit','-qm','Topic');
  await writeFile(join(f.member,'main.txt'),'main');git(f.member,'add','.');git(f.member,'commit','-qm','Main');
  git(f.member,'config','remote.origin.url','https://user:CANARY@example.invalid/TOKEN');git(f.member,'config','remote.origin.fetch','+refs/heads/*:refs/remotes/origin/*');git(f.member,'update-ref','refs/remotes/origin/topic',accepted);git(f.member,'config','branch.topic.remote','origin');git(f.member,'config','branch.topic.merge','refs/heads/topic');
  const snapshot=await f.facade.reader.snapshot('wb-a','registry'),context=f.facade.reader.repositoryContext('wb-a',snapshot)!;
  const reader=new RepositoryService({producer:async(context,detail)=>{
   const record=executionRecord(f.member,execution,'execution-one','refs/heads/recorded-old',[ownerChain(context.catalog,accepted)]);record.recorded_identity.creation_head=known(accepted);return producerEnvelope(context,detail,[record]);
  }});
  const result:any=await reader.read({operation:'inventory',workspaceId:'wb-a',repositoryId:'member',detail:'owners'},context);
  const topic=result.data.items.find((item:any)=>item.branch.value==='refs/heads/topic');
  assert.deepEqual(topic.ancestry.value,{ahead:Number(git(f.member,'rev-list','--count','main..topic')),behind:Number(git(f.member,'rev-list','--count','topic..main')),contained:false});
  assert.deepEqual(topic.upstream.value,{ref:'refs/remotes/origin/topic',ahead:1,behind:0,basis:'as of last fetch'});
  const checkout=topic.checkouts.items[0];assert.equal(checkout.acceptance.value,true);assert.equal(checkout.acceptanceFreshness.value,'head-moved');assert.equal(checkout.drift.find((drift:any)=>drift.field==='branch').state,'differs');assert.ok(checkout.drift.every((drift:any)=>!String(drift.field).includes('head')));
  const invalidCommon=new RepositoryService({producer:async(context,detail)=>{const record=executionRecord(f.member,execution,'execution-one','refs/heads/topic');record.recorded_identity.git_common_dir=known('/unadmitted/recorded/common');return producerEnvelope(context,detail,[record])}});
  const mismatch:any=await invalidCommon.read({operation:'inventory',workspaceId:'wb-a',repositoryId:'member',detail:'owners'},context);
  const mismatched=mismatch.data.items.find((item:any)=>item.branch.value==='refs/heads/topic').checkouts.items[0];assert.equal(mismatched.type.state,'unknown');assert.equal(mismatched.associations.items.length,0);assert.equal(mismatched.drift.find((drift:any)=>drift.field==='git-common-directory').state,'differs');assert.ok(!JSON.stringify(mismatch).includes('/unadmitted/recorded/common'));
 }finally{await f.clean()}
});

test('optional adapter loads maintained schema only and uses the shared screened process boundary',async()=>{
 const f=await fixture(undefined,true);try{
  const snapshot=await f.facade.reader.snapshot('wb-a','registry'),context={...f.facade.reader.repositoryContext('wb-a',snapshot)!,repositoryId:'member'};
  let launches=0;const payload=producerEnvelope(context,'summary',[]);const observed:unknown[]=[];
  const instrument:RepositorySpawner=(command,args,options)=>{launches++;observed.push({command,args,env:options.env});return spawn(process.execPath,['-e','process.stdout.write('+JSON.stringify(JSON.stringify(payload))+')'],options)};
  const result=await readExecutionInventoryWith(context,'summary',undefined,instrument);assert.equal(result?.schema_version,1);assert.equal(launches,1);
  const invocation=observed[0] as any;assert.equal(invocation.command,'uv');assert.ok(invocation.args.includes('execution-inventory'));assert.ok(!JSON.stringify(invocation).includes('CANARY'));assert.equal(invocation.env.WB_CONFIG_ROOT,f.config);
  assert.ok(!invocation.args.includes('--response-version'),'v1-only toolkits keep their existing CLI arguments');
  const configIndex=invocation.args.indexOf('--config-root');assert.ok(configIndex>=0,'producer requires the explicit supported configuration selector');assert.equal(invocation.args[configIndex+1],f.config);
  const absent=await readExecutionInventoryWith({...context,toolkit:join(f.root,'not-installed')},'summary',undefined,instrument);assert.equal(absent,undefined);assert.equal(launches,1,'absent maintained interface never launches a private fallback');
 }finally{await f.clean()}
});

test('inventory adapter preserves v1 and admits versioned diagnostic context without loading owners',async()=>{
 const f=await fixture(undefined,true);try{
  const snapshot=await f.facade.reader.snapshot('wb-a','registry'),context={...f.facade.reader.repositoryContext('wb-a',snapshot)!,repositoryId:'member'};
  await copyFile(new URL('./fixtures/execution-inventory-v2.schema.json',import.meta.url),join(context.toolkit,'references/execution-inventory-v2.schema.json'));
  const legacy=producerEnvelope(context,'summary',[]);
  const diagnostic={code:'WB_EXECUTION_INVENTORY_RECORD_INVALID' as const,execution_id:null,source:{root:'workspace' as const,path:'.work-bundle/execution-bindings/bad.json'},field:'workspace_id'};
  const current={...legacy,schema_version:2,coverage:{...legacy.coverage,runtime_records:{state:'partial',reason:diagnostic.code}},counts:{...legacy.counts,invalid_candidates:1,coverage:{state:'partial',reason:diagnostic.code}},diagnostics:[diagnostic]};
  assert.deepEqual(await validateExecutionInventory(legacy,context,'summary'),legacy);
  assert.deepEqual(await validateExecutionInventory({...current,diagnostics:[]},context,'summary'),{...current,diagnostics:[]},'v2 context remains optional');
  let launches=0;
  const instrument:RepositorySpawner=(_command,args,options)=>{launches++;assert.equal(args[args.indexOf('--detail')+1],'summary');assert.equal(args[args.indexOf('--response-version')+1],'2');return spawn(process.execPath,['-e','process.stdout.write('+JSON.stringify(JSON.stringify(current))+')'],options);};
  const result=await readExecutionInventoryWith(context,'summary',undefined,instrument);
  assert.deepEqual(result,current);assert.equal(launches,1);
  assert.deepEqual(result?.coverage.owner_chains,unloaded);assert.deepEqual(result?.coverage.accepted_results,unloaded);
  let mismatchedCalls=0;
  const mismatched:RepositorySpawner=(_command,_args,options)=>{mismatchedCalls++;return spawn(process.execPath,['-e','process.stdout.write('+JSON.stringify(JSON.stringify(legacy))+')'],options);};
  assert.equal(await readExecutionInventoryWith(context,'summary',undefined,mismatched),undefined,'response must match requested version');
  assert.equal(mismatchedCalls,1,'wrong response version never triggers a retry or downgrade');
  for(const bad of [
   {...legacy,diagnostics:[diagnostic]},
   {...current,schema_version:3},
   {...current,diagnostics:[{...diagnostic,field:'RAW_CANARY'}]},
   ...[{root:'elsewhere',path:'bad.json'},{root:'workspace',path:'../bad.json'},{root:'runtime',path:'/tmp/bad.json'}].map(source=>({...current,diagnostics:[{...diagnostic,source}]})),
  ])await assert.rejects(()=>validateExecutionInventory(bad,context,'summary'));
  await rm(join(context.toolkit,'references/execution-inventory-v2.schema.json'));
  await assert.rejects(()=>validateExecutionInventory(current,context,'summary'),'no fallback from unavailable v2 to v1');
  await symlink(join(context.toolkit,'references/execution-inventory-v1.schema.json'),join(context.toolkit,'references/execution-inventory-v2.schema.json'));
  assert.equal(await readExecutionInventoryWith(context,'summary',undefined,instrument),undefined,'unsafe v2 interface cannot silently downgrade');
  assert.equal(launches,1,'unsafe interface refuses before spawning');
  await rm(join(context.toolkit,'references/execution-inventory-v2.schema.json'));
  assert.deepEqual(await validateExecutionInventory(legacy,context,'summary'),legacy,'v1-only toolkit remains supported');
 }finally{await f.clean();}
});

test('repository admission rejects same-workspace member substitution and changed recorded common identity before inventory reads',async()=>{
 const commands:string[][]=[];
 const instrument:RepositorySpawner=(command,args,options)=>{commands.push([...args]);return spawn(command,args,options)};
 const f=await fixture({git:{spawn:instrument}});try{
  const other=join(f.workspace,'other');await mkdir(other);git(other,'init','-q','-b','main');git(other,'config','user.name','Synthetic');git(other,'config','user.email','synthetic@example.invalid');await writeFile(join(other,'other.txt'),'other');git(other,'add','.');git(other,'commit','-qm','Other');git(other,'branch','other-only');
  const metadataPath=join(f.workspace,'.work-bundle/project.yaml'),registryPath=join(f.config,'registry/projects.yaml');
  const metadata=parse(await readFile(metadataPath,'utf8'));metadata.source_repositories.push({id:'other',default_branch:'main',remote:{canonical:'https://other.invalid/repository.git',aliases:[]},workspace_binding:{type:'member',name:'other'}});await writeFile(metadataPath,stringify(metadata));
  const original=parse(await readFile(registryPath,'utf8')),otherCommon=git(other,'rev-parse','--path-format=absolute','--git-common-dir');original.device_bindings['wb-a'].repositories.other={project_root:other,git_common_dir:otherCommon};await writeFile(registryPath,stringify(original));
  const valid:any=await f.facade.getRepository({operation:'inventory',workspaceId:'wb-a',repositoryId:'member'});assert.equal(valid.state,'available');assert.deepEqual(valid.data.counts.branches,{state:'known',value:1});
  for(const replacement of [{project_root:other,git_common_dir:otherCommon},{...original.device_bindings['wb-a'].repositories.member,git_common_dir:otherCommon}]){
   const modified=structuredClone(original);modified.device_bindings['wb-a'].repositories.member=replacement;await writeFile(registryPath,stringify(modified));const bytes=await readFile(registryPath);commands.length=0;
   const result:any=await f.facade.getRepository({operation:'inventory',workspaceId:'wb-a',repositoryId:'member'});assert.equal(result.state,'unavailable');assert.equal(result.data.coverage.reason,'REPOSITORY_IDENTITY_MISMATCH');assert.equal(result.data.items.length,0);assert.deepEqual(await readFile(registryPath),bytes,'observation does not repair device binding');
   assert.ok(commands.every(args=>args.includes('rev-parse')),'identity mismatch must stop before refs/worktrees/status');assert.ok(commands.every(args=>!args.includes(other)),'member substitution never follows the other binding path');
  }
 }finally{await f.clean()}
});

test('excluded registered checkout paths stay unknown rather than becoming missing',async()=>{
 const commands:string[][]=[];
 const instrument:RepositorySpawner=(command,args,options)=>{commands.push([...args]);return spawn(command,args,options)};
 const f=await fixture({git:{spawn:instrument}});try{
  const linked=join(f.root,'linked'),target=join(f.root,'synthetic-target');git(f.member,'worktree','add','-q','-b','linked',linked);await mkdir(target);await writeFile(join(target,'canary.txt'),'SYNTHETIC_LINK_TARGET_CANARY');await rm(linked,{recursive:true,force:true});await symlink(target,linked);
  const result:any=await f.facade.getRepository({operation:'inventory',workspaceId:'wb-a',repositoryId:'member'});
  const checkout=result.data.items.find((item:any)=>item.branch.value==='refs/heads/linked').checkouts.items[0];
  assert.deepEqual(checkout.presence,{state:'unknown',reason:'CONTENT_EXCLUDED'});assert.equal(checkout.status.state,'unknown');assert.equal(checkout.type.state,'unknown');assert.ok(!commands.some(args=>args.includes(linked)||args.includes(target)),'excluded registration never becomes a Git execution root');assert.ok(!JSON.stringify(result).includes('SYNTHETIC_LINK_TARGET_CANARY'));
 }finally{await f.clean()}
});

test('owned checkout totals use current native provenance over the whole inventory, independently of pagination and task chains',async()=>{
 let mode:'complete'|'missing-owner'|'conflicting-owner'|'binding-only'|'partial'='complete',producerCalls=0;
 const f=await fixture({producer:async(context,detail)=>{
  producerCalls++;const member=join(context.workspaceRoot,'member'),duplicate=join(context.workspaceRoot,'..','duplicate'),detached=join(context.workspaceRoot,'..','detached');
  const memberRecord=executionRecord(member,member,'member-native','refs/heads/main');memberRecord.kind=known('existing');
  const duplicateRecord=executionRecord(member,duplicate,'duplicate-native','refs/heads/main');
  const detachedRecord=executionRecord(member,detached,'detached-native',null);detachedRecord.owner=known('harness');
  const historical={...duplicateRecord,execution_id:'historical-native',checkout_path:join(context.workspaceRoot,'..','removed'),checkout_presence:known('missing' as const),lifecycle_status:known('retired' as const),recorded_identity:{...duplicateRecord.recorded_identity,git_dir:unknown('WB_EXECUTION_INVENTORY_RECORD_INVALID'),branch_ref:known('refs/heads/historical')}};
  const records=[memberRecord,duplicateRecord,detachedRecord,historical];
  if(mode==='missing-owner')memberRecord.owner=unknown('WB_EXECUTION_INVENTORY_RECORD_INVALID');
  if(mode==='conflicting-owner')records.push({...duplicateRecord,execution_id:'conflicting-native',owner:known('user')});
  if(mode==='binding-only'){memberRecord.record_sources=['binding'];memberRecord.kind=unknown('WB_EXECUTION_INVENTORY_RECORD_INVALID');memberRecord.owner=unknown('WB_EXECUTION_INVENTORY_RECORD_INVALID');memberRecord.lifecycle_status=unknown('WB_EXECUTION_INVENTORY_RECORD_INVALID');memberRecord.observed_binding_count=5;}
  if(detail==='summary')for(const record of records)record.owner_chains={items:[],coverage:unloaded};
  const result=producerEnvelope(context,detail,records);if(mode==='partial')result.coverage.runtime_records={state:'partial',reason:'WB_EXECUTION_INVENTORY_LIMIT_EXCEEDED'};return result;
 }},true);
 try{
  const duplicate=join(f.root,'duplicate'),detached=join(f.root,'detached');git(f.member,'worktree','add','--force','-q',duplicate,'main');git(f.member,'worktree','add','--detach','-q',detached,'HEAD');git(f.member,'branch','historical');
  const overview:any=await f.facade.getRepository({operation:'summary',workspaceId:'wb-a'});assert.deepEqual(overview.data.items[0].counts.ownedCheckouts,{state:'not-loaded'});assert.equal(producerCalls,0);
  const query={operation:'inventory' as const,workspaceId:'wb-a',repositoryId:'member',limit:1};
  const first:any=await f.facade.getRepository(query);assert.equal(first.data.items.length,1);assert.ok(first.data.nextCursor);assert.deepEqual(first.data.counts.checkouts,{state:'known',value:3});assert.deepEqual(first.data.counts.ownedCheckouts,{state:'known',value:2},'two exact native WorkBundle checkout identities, not historical or harness records');assert.equal(first.data.producerCoverage.owner_chains.state,'not-loaded');
  const second:any=await f.facade.getRepository({...query,cursor:first.data.nextCursor});assert.deepEqual(second.data.counts.ownedCheckouts,{state:'known',value:2});
  mode='missing-owner';const missing:any=await f.facade.getRepository(query);assert.deepEqual(missing.data.counts.ownedCheckouts,{state:'partial',minimum:1,unknownItems:1});
  mode='conflicting-owner';const conflict:any=await f.facade.getRepository(query);assert.deepEqual(conflict.data.counts.ownedCheckouts,{state:'partial',minimum:1,unknownItems:1});
  mode='binding-only';const bindingOnly:any=await f.facade.getRepository(query);assert.deepEqual(bindingOnly.data.counts.ownedCheckouts,{state:'partial',minimum:1,unknownItems:1},'positive task binding counts do not establish native ownership');
  mode='partial';const partial:any=await f.facade.getRepository(query);assert.deepEqual(partial.data.counts.ownedCheckouts,{state:'partial',minimum:2,unknownItems:1});
 }finally{await f.clean()}
});

test('unrelated views never invoke repository inventory and summary never resolves owner bodies',async()=>{
 let producerCalls=0;const f=await fixture({producer:async(context,detail)=>{producerCalls++;return producerEnvelope(context,detail,[])}},true);
 try{
  let inventoryCalls=0;const original=f.facade.repositories.read.bind(f.facade.repositories);f.facade.repositories.read=async(...args)=>{inventoryCalls++;return original(...args)};
  await f.facade.observe({view:'dashboard'});await f.facade.observe({view:'workspace',workspaceId:'wb-a',operation:'rules'});assert.equal(inventoryCalls,0);assert.equal(producerCalls,0);
  await f.facade.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'});assert.equal(inventoryCalls,0);assert.equal(producerCalls,0);
  assert.ok((await f.facade.observe({view:'workspace',workspaceId:'wb-a',operation:'overview'})).workspaces[0].latestCommit,'Overview retains one current HEAD metadata fact');
  await f.facade.getRepository({operation:'summary',workspaceId:'wb-a'});assert.equal(producerCalls,0);
  await f.facade.getRepository({operation:'inventory',workspaceId:'wb-a',repositoryId:'member'});assert.equal(producerCalls,1);
 }finally{await f.clean()}
});

test('hostile repository helpers remain dormant and child diagnostics stay screened',async()=>{
 const captured:{args:readonly string[];env:NodeJS.ProcessEnv}[]=[];
 const instrument:RepositorySpawner=(command,args,options)=>{captured.push({args,env:options.env});return spawn(command,args,options)};
 const f=await fixture({git:{spawn:instrument}});
 try{
  const marker=join(f.root,'helper-ran'),helper=join(f.root,'helper.sh');await writeFile(helper,'#!/bin/sh\ntouch '+marker+'\n',{mode:0o755});
  git(f.member,'config','core.fsmonitor',helper);git(f.member,'config','credential.helper',helper);git(f.member,'config','core.sshCommand',helper);git(f.member,'config','core.pager',helper);git(f.member,'config','log.showSignature','true');
  const beforeIndex=await readFile(join(f.member,'.git/index')),beforeConfig=await readFile(join(f.member,'.git/config'));
  const result=await f.facade.getRepository({operation:'summary',workspaceId:'wb-a'});assert.equal(result.state,'available');await assert.rejects(()=>readFile(marker));
  assert.deepEqual(await readFile(join(f.member,'.git/index')),beforeIndex);assert.deepEqual(await readFile(join(f.member,'.git/config')),beforeConfig);
  assert.ok(!JSON.stringify(captured).includes('USER_CANARY'));assert.ok(!JSON.stringify(captured).includes('PATH_CANARY'));
  const canceled=new AbortController();canceled.abort();await assert.rejects(()=>f.facade.getRepository({operation:'summary',workspaceId:'wb-a'},canceled.signal),/REPOSITORY_READ_CANCELLED/);
 }finally{await f.clean()}
});

test('partial or failed observations never turn unknown inventory into complete zeros',async()=>{
 const f=await fixture(undefined,true);try{
  const snapshot=await f.facade.reader.snapshot('wb-a','registry'),context=f.facade.reader.repositoryContext('wb-a',snapshot)!;
  const failedSpawner:RepositorySpawner=(_command,_args,options)=>spawn(process.execPath,['-e','process.stderr.write("CHILD_ERROR_CANARY");process.exit(1)'],options);
  const failed:any=await new RepositoryService({git:{spawn:failedSpawner}}).read({operation:'inventory',workspaceId:'wb-a',repositoryId:'member',detail:'owners'},context);
  assert.equal(failed.state,'unavailable');assert.equal(failed.data.counts.branches.state,'unavailable');assert.equal(failed.data.counts.accepted.state,'unavailable');assert.ok(!JSON.stringify(failed).includes('CHILD_ERROR_CANARY'));
  const partial=new RepositoryService({producer:async(context,detail)=>{const result=producerEnvelope(context,detail,[]);result.coverage.runtime_records={state:'partial',reason:'WB_EXECUTION_INVENTORY_LIMIT_EXCEEDED'};result.coverage.owner_chains={state:'partial',reason:'WB_EXECUTION_INVENTORY_REFERENCE_MISSING'};return result}});
  const result:any=await partial.read({operation:'inventory',workspaceId:'wb-a',repositoryId:'member',detail:'owners'},context);
  assert.deepEqual(result.data.counts.attributed,{state:'partial',minimum:0,unknownItems:1});assert.deepEqual(result.data.counts.unattributed,{state:'partial',minimum:0,unknownItems:1});
 }finally{await f.clean()}
});

test('selected repository summary observes all branches/checkouts and leaves attribution unloaded', async () => {
 const f = await fixture();
 try {
  git(f.member, 'branch', 'release/one'); git(f.member, 'branch', 'branch-only');
  const linked = join(f.root, 'linked'); git(f.member, 'worktree', 'add', '-q', '-b', 'topic', linked);
  const read = (f.facade as any).getRepository;
  assert.equal(typeof read, 'function', 'facade must expose the selected-workspace repository API');
  const result = await read.call(f.facade, { operation: 'summary', workspaceId: 'wb-a' });
  assert.equal(result.state, 'available'); assert.equal(result.data.items.length, 1);
  const summary = result.data.items[0];
  assert.deepEqual(summary.counts.branches, { state: 'known', value: 4 });
  assert.deepEqual(summary.counts.checkouts, { state: 'known', value: 2 });
  assert.deepEqual(summary.counts.attributed, { state: 'not-loaded' });
  assert.deepEqual(summary.counts.unattributed, { state: 'not-loaded' });
 } finally { await f.clean(); }
});
