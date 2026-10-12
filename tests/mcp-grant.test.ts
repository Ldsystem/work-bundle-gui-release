import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtemp,mkdir,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseLaunchGrant,validateLaunchGrant,hasPresentationGrant,hasStartupGrant } from '../server/mcp-grant.ts';

test('launch requires explicit bounded exact workspace grant; flags never admit paths',()=>{
 for(const args of [[],['--workspace','wb-a'],['--grant-local-read'],['--grant-local-read','--workspace'],['--grant-local-read','--root','/tmp'],['--grant-local-read','--workspace','../a'],['--grant-local-read','--workspace','a'.repeat(129)],['--grant-local-read','--grant-local-read','--workspace','wb-a'],['--grant-local-read',...Array.from({length:65},(_,i)=>['--workspace','wb-'+i]).flat()]])assert.throws(()=>parseLaunchGrant(args),/GRANT_REQUIRED|INVALID_GRANT/);
 assert.deepEqual(parseLaunchGrant(['--grant-local-read','--workspace','wb-a','--workspace','wb-b']),['wb-a','wb-b']);
 assert.deepEqual(parseLaunchGrant(['--grant-local-read','--grant-local-present','--workspace','wb-a']),['wb-a']);
 assert.equal(hasPresentationGrant(['--grant-local-read','--workspace','wb-a']),false);
 assert.equal(hasPresentationGrant(['--grant-local-read','--workspace','wb-a','--grant-local-present']),true);
 assert.throws(()=>parseLaunchGrant(['--grant-local-present','--workspace','wb-a']),/GRANT_REQUIRED/);
 assert.throws(()=>parseLaunchGrant(['--grant-local-read','--grant-local-present','--grant-local-present','--workspace','wb-a']),/INVALID_GRANT/);
 assert.deepEqual(parseLaunchGrant(['--grant-local-read','--workspace','wb-a','--grant-local-start']),['wb-a']);
 assert.equal(hasStartupGrant(['--grant-local-read','--grant-local-present','--workspace','wb-a']),false);
 assert.equal(hasStartupGrant(['--grant-local-read','--grant-local-start','--workspace','wb-a']),true);
 assert.equal(hasPresentationGrant(['--grant-local-read','--grant-local-start','--workspace','wb-a']),false);
 assert.throws(()=>parseLaunchGrant(['--grant-local-start','--workspace','wb-a']),/GRANT_REQUIRED/);
 assert.throws(()=>parseLaunchGrant(['--grant-local-read','--grant-local-start','--grant-local-start','--workspace','wb-a']),/INVALID_GRANT/);
});
test('registry identity checks reject unknown/unsupported bindings before any workspace IO',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-mcp-grant-'));try{const config=join(root,'config'),source=join(root,'source');await mkdir(join(config,'registry'),{recursive:true});await writeFile(join(config,'bootstrap.yaml'),stringify({project_registry:'$work_bundle_config_root/registry/projects.yaml'}));await writeFile(join(config,'registry/projects.yaml'),stringify({device_bindings:{'wb-a':{workspace_root:source},'wb-unsupported':{workspace_root:'relative'}}}));
 const open=fs.openSync,stat=fs.lstatSync,real=fs.realpathSync;let sourceIO=0;const probe=(p:unknown)=>{if(String(p).startsWith(source))sourceIO++};fs.openSync=((...a:any[])=>{probe(a[0]);return (open as any)(...a)}) as typeof open;(fs as any).lstatSync=((...a:any[])=>{probe(a[0]);return (stat as any)(...a)}) as typeof stat;fs.realpathSync=((...a:any[])=>{probe(a[0]);return (real as any)(...a)}) as typeof real;syncBuiltinESMExports();try{
 await assert.rejects(()=>validateLaunchGrant(['wb-unknown'],config),/WORKSPACE_UNAVAILABLE/);await assert.rejects(()=>validateLaunchGrant(['wb-unsupported'],config),/WORKSPACE_UNAVAILABLE/);assert.deepEqual((await validateLaunchGrant(['wb-a'],config)).workspaceIds,['wb-a']);assert.equal(sourceIO,0);
 }finally{fs.openSync=open;(fs as any).lstatSync=stat;fs.realpathSync=real;syncBuiltinESMExports()}
 await assert.rejects(()=>validateLaunchGrant(['wb-a'],join(root,'missing')),/CONFIG_UNAVAILABLE/);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('stdio launch failures emit only literal stderr and no protocol stdout',()=>{
 const cwd=fileURLToPath(new URL('../',import.meta.url));
 for(const args of [[],['--grant-local-read','--root','/tmp'],['--grant-local-read','--workspace','wb-unknown']]){
  const child=spawnSync(process.execPath,['--import','tsx','server/mcp.ts',...args],{cwd,env:{PATH:process.env.PATH,WB_GUI_CONFIG_ROOT:'/missing-synthetic-config'},encoding:'utf8',timeout:5000});
  assert.equal(child.status,1);assert.equal(child.stdout,'');assert.match(child.stderr,/^(GRANT_REQUIRED|INVALID_GRANT|CONFIG_UNAVAILABLE)\n$/);
 }
});
