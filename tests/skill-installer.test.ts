import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,symlink,lstat,realpath,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
import {installSkill,installMcp,DEFAULT_MCP_GRANTS} from '../scripts/install-skill.ts';
import {parseLaunchGrant} from '../server/mcp-grant.ts';
const valid='---\nname: work-bundle-gui\ndescription: Inspect local registered observations.\n---\nRead only.';
const updated='---\nname: work-bundle-gui\ndescription: Inspect local registered observations.\n---\nUpdated companion.';
test('explicit copy/link preserves unrelated skills and refuses existing destination unless replace is enabled in copy mode',async()=>{const root=await realpath(await mkdtemp(join(tmpdir(),'wb-skill-')));try{const source=join(root,'source'),copy=join(root,'copy'),links=join(root,'links');await mkdir(source);await writeFile(join(source,'SKILL.md'),valid);await mkdir(join(copy,'unrelated'),{recursive:true});await writeFile(join(copy,'unrelated/keep.txt'),'keep');await installSkill(copy,'copy',source);assert.equal(await readFile(join(copy,'work-bundle-gui/SKILL.md'),'utf8'),valid);assert.equal(await readFile(join(copy,'unrelated/keep.txt'),'utf8'),'keep');await assert.rejects(()=>installSkill(copy,'copy',source),/SKILL_DESTINATION_EXISTS/);await writeFile(join(source,'SKILL.md'),updated);await installSkill(copy,'copy',source,true);assert.equal(await readFile(join(copy,'work-bundle-gui/SKILL.md'),'utf8'),updated);await assert.rejects(()=>installSkill(links,'link',source,true),/INVALID_SKILL_INSTALL/);await installSkill(links,'link',source);assert.equal((await lstat(join(links,'work-bundle-gui'))).isSymbolicLink(),true);assert.equal(await realpath(join(links,'work-bundle-gui')),source);await assert.rejects(()=>installSkill(links,'copy',source,true),/SKILL_PATH_UNAVAILABLE/)}finally{await rm(root,{recursive:true,force:true})}});
test('unsafe source/registry/conflict fail before any installation effect',async()=>{const root=await realpath(await mkdtemp(join(tmpdir(),'wb-skill-denial-')));try{const source=join(root,'source'),registry=join(root,'registry'),outside=join(root,'outside');await mkdir(source);await mkdir(outside);await writeFile(join(source,'SKILL.md'),'---\nname: wrong\ndescription: Wrong identity\n---\n');await assert.rejects(()=>installSkill(registry,'copy',source),/SKILL_SOURCE_UNAVAILABLE/);await assert.rejects(()=>lstat(registry),{code:'ENOENT'});await writeFile(join(source,'SKILL.md'),valid);await symlink(outside,registry);await assert.rejects(()=>installSkill(registry,'copy',source),/SKILL_PATH_UNAVAILABLE/);assert.deepEqual(await readdir(outside),[]);await symlink(source,join(root,'linked-source'));await assert.rejects(()=>installSkill(join(root,'new-registry'),'copy',join(root,'linked-source')),/SKILL_PATH_UNAVAILABLE/);await assert.rejects(()=>installSkill('relative','copy',source),/INVALID_SKILL_INSTALL/);await assert.rejects(()=>installSkill(join(root,'new-registry'),'unsafe' as any,source),/INVALID_SKILL_INSTALL/);assert.deepEqual(await readdir(outside),[])}finally{await rm(root,{recursive:true,force:true})}});
test('copy and replace modes safely install, update, and prune skill references while refusing symlinked references',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'wb-skill-refs-')));
 try{
  const source=join(root,'source'),registry=join(root,'registry'),outside=join(root,'outside');
  await mkdir(join(source,'references'),{recursive:true});
  await mkdir(outside,{recursive:true});
  await writeFile(join(source,'SKILL.md'),valid);
  await writeFile(join(source,'references','one.md'),'# One\n');
  await writeFile(join(source,'references','stale.md'),'# Stale\n');
  await installSkill(registry,'copy',source);
  assert.equal(await readFile(join(registry,'work-bundle-gui/references/one.md'),'utf8'),'# One\n');
  assert.equal(await readFile(join(registry,'work-bundle-gui/references/stale.md'),'utf8'),'# Stale\n');

  await writeFile(join(source,'references','one.md'),'# One Updated\n');
  await rm(join(source,'references','stale.md'));
  await writeFile(join(source,'references','two.md'),'# Two\n');
  await installSkill(registry,'copy',source,true);
  assert.equal(await readFile(join(registry,'work-bundle-gui/references/one.md'),'utf8'),'# One Updated\n');
  assert.equal(await readFile(join(registry,'work-bundle-gui/references/two.md'),'utf8'),'# Two\n');
  await assert.rejects(()=>lstat(join(registry,'work-bundle-gui/references/stale.md')),{code:'ENOENT'});

  await writeFile(join(outside,'secret.md'),'secret');
  await symlink(join(outside,'secret.md'),join(source,'references','linked.md'));
  await assert.rejects(()=>installSkill(join(root,'fresh-registry'),'copy',source),/SKILL_SOURCE_UNAVAILABLE/);
  await assert.rejects(()=>lstat(join(root,'fresh-registry')),{code:'ENOENT'});
 }finally{await rm(root,{recursive:true,force:true});}
});

test('Antigravity MCP installer initializes empty config, preserves peers, and enforces explicit replacement',async()=>{const root=await realpath(await mkdtemp(join(tmpdir(),'wb-mcp-install-')));try{const pkg=join(root,'pkg'),cfgDir=join(root,'gemini'),mcpPath=join(cfgDir,'mcp_config.json'),wbConfig=join(root,'wb-config');await mkdir(join(pkg,'lib','server'),{recursive:true});await writeFile(join(pkg,'lib','server','mcp.js'),'export {};\n',{mode:0o644});await mkdir(cfgDir,{recursive:true});await writeFile(mcpPath,'',{mode:0o600});await mkdir(wbConfig,{recursive:true});const planned=await installMcp({host:'antigravity',packageRoot:pkg,nodeExecutable:process.execPath,mcpConfigPath:mcpPath,configRoot:wbConfig,grants:['--grant-local-read','--grant-local-present'],dryRun:true});assert.equal(planned.ok,true);assert.equal(planned.status,'planned');assert.equal(await readFile(mcpPath,'utf8'),'');const first=await installMcp({host:'antigravity',packageRoot:pkg,nodeExecutable:process.execPath,mcpConfigPath:mcpPath,configRoot:wbConfig,grants:['--grant-local-present','--grant-local-read']});assert.equal(first.ok,true);assert.equal(first.status,'changed');const repeat=await installMcp({host:'antigravity',packageRoot:pkg,nodeExecutable:process.execPath,mcpConfigPath:mcpPath,configRoot:wbConfig,grants:['--grant-local-read','--grant-local-present']});assert.equal(repeat.ok,true);assert.equal(repeat.status,'unchanged');const withPeer=JSON.parse(await readFile(mcpPath,'utf8'));withPeer.mcpServers['execution-flow']={command:process.execPath,args:['/abs/mcp.js','--host','antigravity']};await writeFile(mcpPath,`${JSON.stringify(withPeer,null,2)}\n`,{mode:0o600});const conflict=await installMcp({host:'antigravity',packageRoot:pkg,nodeExecutable:process.execPath,mcpConfigPath:mcpPath,configRoot:wbConfig,grants:['--grant-local-read','--grant-local-start','--grant-local-present']});assert.equal(conflict.ok,false);assert.equal(conflict.reason,'MCP_DESTINATION_CONFLICT');const replaced=await installMcp({host:'antigravity',packageRoot:pkg,nodeExecutable:process.execPath,mcpConfigPath:mcpPath,configRoot:wbConfig,grants:['--grant-local-read','--grant-local-start','--grant-local-present'],replace:'wb_gui'});assert.equal(replaced.ok,true);assert.equal(replaced.status,'changed');const parsed=JSON.parse(await readFile(mcpPath,'utf8'));assert.deepEqual(parsed.mcpServers['execution-flow'],{command:process.execPath,args:['/abs/mcp.js','--host','antigravity']});assert.deepEqual(parsed.mcpServers.wb_gui,{command:process.execPath,args:[join(pkg,'lib','server','mcp.js'),'--host','antigravity','--grant-local-read','--grant-local-start','--grant-local-present'],env:{WB_GUI_CONFIG_ROOT:wbConfig}})}finally{await rm(root,{recursive:true,force:true})}});
test('Antigravity MCP installer and CLI require --grant-local-present whenever --grant-local-auto-present is requested',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'wb-mcp-auto-grant-')));
 try{
  const pkg=join(root,'pkg'),cfgDir=join(root,'gemini'),mcpPath=join(cfgDir,'mcp_config.json'),wbConfig=join(root,'wb-config');
  await mkdir(join(pkg,'lib','server'),{recursive:true});
  await writeFile(join(pkg,'lib','server','mcp.js'),'export {};\n',{mode:0o644});
  await mkdir(cfgDir,{recursive:true});
  await mkdir(wbConfig,{recursive:true});
  const deniedApi=await installMcp({host:'antigravity',packageRoot:pkg,nodeExecutable:process.execPath,mcpConfigPath:mcpPath,configRoot:wbConfig,grants:['--grant-local-read','--grant-local-auto-present']});
  assert.equal(deniedApi.ok,false);
  assert.equal(deniedApi.status,'failed');
  assert.equal(deniedApi.reason,'INVALID_MCP_INSTALL');
  await assert.rejects(()=>lstat(mcpPath),{code:'ENOENT'});

  const cwd=fileURLToPath(new URL('../',import.meta.url));
  const deniedCli=spawnSync(process.execPath,['--import','tsx','scripts/install-skill.ts','--install-mcp','--host','antigravity','--package-root',pkg,'--mcp-config',mcpPath,'--config-root',wbConfig,'--grant-local-read','--grant-local-auto-present'],{cwd,encoding:'utf8',timeout:10000});
  assert.equal(deniedCli.status,1);
  assert.equal(JSON.parse(deniedCli.stdout).reason,'INVALID_MCP_INSTALL');
  await assert.rejects(()=>lstat(mcpPath),{code:'ENOENT'});

  const allowedCli=spawnSync(process.execPath,['--import','tsx','scripts/install-skill.ts','--install-mcp','--host','antigravity','--package-root',pkg,'--mcp-config',mcpPath,'--config-root',wbConfig,'--grant-local-auto-present','--grant-local-present','--grant-local-read'],{cwd,encoding:'utf8',timeout:10000});
  assert.equal(allowedCli.status,0,allowedCli.stderr||allowedCli.stdout);
  const cliOut=JSON.parse(allowedCli.stdout);
  assert.equal(cliOut.ok,true);
  assert.equal(cliOut.status,'changed');
  const saved=JSON.parse(await readFile(mcpPath,'utf8'));
  assert.deepEqual(saved.mcpServers.wb_gui.args,[join(pkg,'lib','server','mcp.js'),'--host','antigravity','--grant-local-read','--grant-local-present','--grant-local-auto-present']);
  assert.deepEqual(parseLaunchGrant(saved.mcpServers.wb_gui.args.slice(1)),{host:'antigravity'});
 }finally{await rm(root,{recursive:true,force:true});}
});

test('Antigravity MCP installer defaults to all 4 local grants (read, start, present, auto-present)',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'wb-mcp-default-grants-')));
 try{
  const pkg=join(root,'pkg'),cfgDir=join(root,'gemini'),mcpPath=join(cfgDir,'mcp_config.json'),wbConfig=join(root,'wb-config');
  await mkdir(join(pkg,'lib','server'),{recursive:true});
  await writeFile(join(pkg,'lib','server','mcp.js'),'export {};\n',{mode:0o644});
  await mkdir(cfgDir,{recursive:true});
  await mkdir(wbConfig,{recursive:true});

  const apiRes=await installMcp({host:'antigravity',packageRoot:pkg,nodeExecutable:process.execPath,mcpConfigPath:mcpPath,configRoot:wbConfig});
  assert.equal(apiRes.ok,true);
  assert.equal(apiRes.status,'changed');
  assert.deepEqual(DEFAULT_MCP_GRANTS,['--grant-local-read','--grant-local-start','--grant-local-present','--grant-local-auto-present']);
  assert.deepEqual(apiRes.server?.args,[join(pkg,'lib','server','mcp.js'),'--host','antigravity',...DEFAULT_MCP_GRANTS]);

  const cwd=fileURLToPath(new URL('../',import.meta.url));
  const cliReplace=spawnSync(process.execPath,['--import','tsx','scripts/install-skill.ts','--install-mcp','--host','antigravity','--package-root',pkg,'--node',process.execPath,'--mcp-config',mcpPath,'--config-root',wbConfig,'--replace-mcp','wb_gui'],{cwd,encoding:'utf8',timeout:10000});
  assert.equal(cliReplace.status,0,cliReplace.stderr||cliReplace.stdout);
  const cliOut=JSON.parse(cliReplace.stdout);
  assert.equal(cliOut.ok,true);
  assert.equal(cliOut.status,'unchanged');
  const saved=JSON.parse(await readFile(mcpPath,'utf8'));
  assert.deepEqual(saved.mcpServers.wb_gui.args,[join(pkg,'lib','server','mcp.js'),'--host','antigravity','--grant-local-read','--grant-local-start','--grant-local-present','--grant-local-auto-present']);
 }finally{await rm(root,{recursive:true,force:true});}
});
