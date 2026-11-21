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
import { parseLaunchGrant,validateLaunchGrant,hasPresentationGrant,hasAutoPresentGrant,hasStartupGrant } from '../server/mcp-grant.ts';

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
  const child=spawnSync(process.execPath,['--import','tsx','server/mcp.ts',...args],{cwd,env:{PATH:process.env.PATH,WB_GUI_CONFIG_ROOT:'/missing-synthetic-config'},encoding:'utf8',timeout:5000});
  assert.equal(child.status,1);assert.equal(child.stdout,'');assert.match(child.stderr,/^(GRANT_REQUIRED|INVALID_GRANT|CONFIG_UNAVAILABLE)\n$/);
 }
});
