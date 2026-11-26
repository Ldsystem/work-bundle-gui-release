import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtemp,mkdir,writeFile,rm,readFile,stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseLaunchGrant,validateLaunchGrant,hasPresentationGrant,hasAutoPresentGrant,hasStartupGrant } from '../server/mcp-grant.ts';
import { registerMcpSession } from '../server/mcp-session.ts';

test('launch grants current local reads with no workspace flag; effect grants remain additive',()=>{
 for(const args of [[],['--grant-local-present'],['--grant-local-auto-present'],['--grant-local-start']])assert.throws(()=>parseLaunchGrant(args),/GRANT_REQUIRED/);
 for(const args of [['--workspace','wb-a'],['--grant-local-read','--workspace','wb-a'],['--grant-local-read','--workspace'],['--grant-local-read','--root','/tmp'],['--grant-local-read','--grant-local-read'],['--grant-local-read','--grant-local-present','--grant-local-present'],['--grant-local-read','--grant-local-start','--grant-local-start'],['--grant-local-read','--grant-local-auto-present'],['--grant-local-read','--grant-local-start','--grant-local-auto-present'],['--grant-local-read','--grant-local-present','--grant-local-auto-present','--grant-local-auto-present']])assert.throws(()=>parseLaunchGrant(args),/INVALID_GRANT/);
 assert.doesNotThrow(()=>parseLaunchGrant(['--grant-local-read']));
 assert.doesNotThrow(()=>parseLaunchGrant(['--grant-local-read','--grant-local-start','--grant-local-present']));
 assert.doesNotThrow(()=>parseLaunchGrant(['--grant-local-read','--grant-local-present','--grant-local-auto-present']));
 assert.doesNotThrow(()=>parseLaunchGrant(['--grant-local-read','--grant-local-start','--grant-local-present','--grant-local-auto-present']));
 assert.equal(hasPresentationGrant(['--grant-local-read']),false);
 assert.equal(hasPresentationGrant(['--grant-local-read','--grant-local-present']),true);
 assert.equal(hasAutoPresentGrant(['--grant-local-read']),false);
 assert.equal(hasAutoPresentGrant(['--grant-local-read','--grant-local-present']),false);
 assert.equal(hasAutoPresentGrant(['--grant-local-read','--grant-local-present','--grant-local-auto-present']),true);
 assert.throws(()=>hasAutoPresentGrant(['--grant-local-read','--grant-local-auto-present']),/INVALID_GRANT/);
 assert.equal(hasStartupGrant(['--grant-local-read','--grant-local-present']),false);
 assert.equal(hasStartupGrant(['--grant-local-read','--grant-local-start']),true);
 assert.equal(hasPresentationGrant(['--grant-local-read','--grant-local-start']),false);
});
test('launch checks trusted local configuration without freezing IDs or opening workspace files',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-mcp-grant-'));try{const config=join(root,'config'),source=join(root,'source');await mkdir(join(config,'registry'),{recursive:true});await writeFile(join(config,'bootstrap.yaml'),stringify({project_registry:'$work_bundle_config_root/registry/projects.yaml'}));await writeFile(join(config,'registry/projects.yaml'),stringify({device_bindings:{'wb-a':{workspace_root:source},'wb-unsupported':{workspace_root:'relative'}}}));
 const open=fs.openSync,stat=fs.lstatSync,real=fs.realpathSync;let sourceIO=0;const probe=(p:unknown)=>{if(String(p).startsWith(source))sourceIO++};fs.openSync=((...a:any[])=>{probe(a[0]);return (open as any)(...a)}) as typeof open;(fs as any).lstatSync=((...a:any[])=>{probe(a[0]);return (stat as any)(...a)}) as typeof stat;fs.realpathSync=((...a:any[])=>{probe(a[0]);return (real as any)(...a)}) as typeof real;syncBuiltinESMExports();try{
 assert.equal((await validateLaunchGrant(config)).configRoot,config);assert.equal(sourceIO,0);
 await writeFile(join(config,'registry/projects.yaml'),stringify({device_bindings:{}}));assert.equal((await validateLaunchGrant(config)).configRoot,config);assert.equal(sourceIO,0);
 }finally{fs.openSync=open;(fs as any).lstatSync=stat;fs.realpathSync=real;syncBuiltinESMExports()}
 await assert.rejects(()=>validateLaunchGrant(join(root,'missing')),/CONFIG_UNAVAILABLE/);
 await writeFile(join(config,'registry/projects.yaml'),'device_bindings: []\n');await assert.rejects(()=>validateLaunchGrant(config),/CONFIG_UNAVAILABLE/);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('stdio launch failures emit only literal stderr and no protocol stdout',()=>{
 const cwd=fileURLToPath(new URL('../',import.meta.url));
 for(const args of [[],['--grant-local-read','--root','/tmp'],['--grant-local-read','--workspace','wb-unknown'],['--grant-local-read','--grant-local-auto-present'],['--grant-local-read']]){
  const child=spawnSync(process.execPath,['--import','tsx','server/mcp.ts',...args],{cwd,env:{PATH:process.env.PATH,WB_GUI_CONFIG_ROOT:'/missing-synthetic-config'},encoding:'utf8',timeout:10000});
  assert.equal(child.status,1);assert.equal(child.stdout,'');assert.match(child.stderr,/^(GRANT_REQUIRED|INVALID_GRANT|CONFIG_UNAVAILABLE)\n$/);
 }
});

test('registerMcpSession writes host-bound grant leases, sweeps dead peers, and releases cleanly',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-mcp-session-unit-'));
 try{
  const dead=spawnSync(process.execPath,['-e',''],{encoding:'utf8'});
  assert.ok(dead.pid&&dead.pid>0);
  await writeFile(join(root,`${dead.pid}.json`),JSON.stringify({schema_version:1,pid:dead.pid,host_pid:process.pid,grants:{read:true,start:false,present:true,auto_present:true}}));
  const syntheticPid=dead.pid===999998?999997:999998;
  const release=registerMcpSession({
   sessionsRoot:root,
   pid:syntheticPid,
   hostPid:process.pid,
   grants:{read:true,start:true,present:true,autoPresent:false},
  });
  await assert.rejects(()=>stat(join(root,`${dead.pid}.json`)));
  const written=JSON.parse(await readFile(join(root,`${syntheticPid}.json`),'utf8'));
  assert.deepEqual(written,{schema_version:1,pid:syntheticPid,host_pid:process.pid,grants:{read:true,start:true,present:true,auto_present:false}});
  release();
  release();
  await assert.rejects(()=>stat(join(root,`${syntheticPid}.json`)));
 }finally{
  await rm(root,{recursive:true,force:true});
 }
});

test('live mcp.ts stdio process publishes host_pid lease on startup and removes it on stdin close',async()=>{
 const cwd=fileURLToPath(new URL('../',import.meta.url));
 const root=await mkdtemp(join(tmpdir(),'wb-mcp-session-live-'));
 try{
  const config=join(root,'config'),sessionsDir=join(root,'mcp-sessions');
  await mkdir(join(config,'registry'),{recursive:true});
  await writeFile(join(config,'bootstrap.yaml'),stringify({project_registry:'$work_bundle_config_root/registry/projects.yaml'}));
  await writeFile(join(config,'registry/projects.yaml'),stringify({device_bindings:{}}));
  const child=spawn(process.execPath,['--import','tsx','server/mcp.ts','--grant-local-read','--grant-local-start','--grant-local-present','--grant-local-auto-present'],{
   cwd,
   env:{...process.env,WB_GUI_CONFIG_ROOT:config,WB_GUI_MCP_SESSIONS_DIR:sessionsDir},
   stdio:['pipe','pipe','pipe'],
  });
  let stderr='';
  child.stderr.on('data',(chunk)=>{stderr+=String(chunk);});
  const initialized=new Promise<void>((resolveInit,rejectInit)=>{
   let stdout='';
   const timer=setTimeout(()=>rejectInit(new Error(`MCP initialize timed out; stderr=${stderr}`)),10000);
   child.stdout.on('data',(chunk)=>{
    stdout+=String(chunk);
    for(const line of stdout.split('\n')){
     if(!line.trim())continue;
     try{
      const msg=JSON.parse(line);
      if(msg.id===1&&msg.result){clearTimeout(timer);resolveInit();return;}
     }catch{}
    }
   });
   child.once('error',(err)=>{clearTimeout(timer);rejectInit(err);});
  });
  child.stdin.write(`${JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'test',version:'1'}}})}\n`);
  await initialized;
  const leasePath=join(sessionsDir,`${child.pid}.json`);
  const lease=JSON.parse(await readFile(leasePath,'utf8'));
  assert.deepEqual(lease,{schema_version:1,pid:child.pid,host_pid:process.pid,grants:{read:true,start:true,present:true,auto_present:true}});
  const exited=new Promise<number|null>((resolveExit)=>child.once('exit',resolveExit));
  child.stdin.end();
  assert.equal(await exited,0);
  assert.equal(stderr,'');
  await assert.rejects(()=>stat(leasePath));
 }finally{
  await rm(root,{recursive:true,force:true});
 }
});
