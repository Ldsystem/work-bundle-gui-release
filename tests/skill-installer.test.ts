import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,symlink,lstat,realpath,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
import {installSkill,installMcp,exportAntigravityPlugin} from '../scripts/install-skill.ts';
const valid='---\nname: work-bundle-gui\ndescription: Inspect local registered observations.\n---\nRead only.';
const updated='---\nname: work-bundle-gui\ndescription: Inspect local registered observations.\n---\nUpdated companion.';
test('explicit copy/link preserves unrelated skills and refuses existing destination unless replace is enabled in copy mode',async()=>{const root=await realpath(await mkdtemp(join(tmpdir(),'wb-skill-')));try{const source=join(root,'source'),copy=join(root,'copy'),links=join(root,'links');await mkdir(source);await writeFile(join(source,'SKILL.md'),valid);await mkdir(join(copy,'unrelated'),{recursive:true});await writeFile(join(copy,'unrelated/keep.txt'),'keep');await installSkill(copy,'copy',source);assert.equal(await readFile(join(copy,'work-bundle-gui/SKILL.md'),'utf8'),valid);assert.equal(await readFile(join(copy,'unrelated/keep.txt'),'utf8'),'keep');await assert.rejects(()=>installSkill(copy,'copy',source),/SKILL_DESTINATION_EXISTS/);await writeFile(join(source,'SKILL.md'),updated);await installSkill(copy,'copy',source,true);assert.equal(await readFile(join(copy,'work-bundle-gui/SKILL.md'),'utf8'),updated);await assert.rejects(()=>installSkill(links,'link',source,true),/INVALID_SKILL_INSTALL/);await installSkill(links,'link',source);assert.equal((await lstat(join(links,'work-bundle-gui'))).isSymbolicLink(),true);assert.equal(await realpath(join(links,'work-bundle-gui')),source);await assert.rejects(()=>installSkill(links,'copy',source,true),/SKILL_PATH_UNAVAILABLE/)}finally{await rm(root,{recursive:true,force:true})}});
test('unsafe source/registry/conflict fail before any installation effect',async()=>{const root=await realpath(await mkdtemp(join(tmpdir(),'wb-skill-denial-')));try{const source=join(root,'source'),registry=join(root,'registry'),outside=join(root,'outside');await mkdir(source);await mkdir(outside);await writeFile(join(source,'SKILL.md'),'---\nname: wrong\ndescription: Wrong identity\n---\n');await assert.rejects(()=>installSkill(registry,'copy',source),/SKILL_SOURCE_UNAVAILABLE/);await assert.rejects(()=>lstat(registry),{code:'ENOENT'});await writeFile(join(source,'SKILL.md'),valid);await symlink(outside,registry);await assert.rejects(()=>installSkill(registry,'copy',source),/SKILL_PATH_UNAVAILABLE/);assert.deepEqual(await readdir(outside),[]);await symlink(source,join(root,'linked-source'));await assert.rejects(()=>installSkill(join(root,'new-registry'),'copy',join(root,'linked-source')),/SKILL_PATH_UNAVAILABLE/);await assert.rejects(()=>installSkill('relative','copy',source),/INVALID_SKILL_INSTALL/);await assert.rejects(()=>installSkill(join(root,'new-registry'),'unsafe' as any,source),/INVALID_SKILL_INSTALL/);assert.deepEqual(await readdir(outside),[])}finally{await rm(root,{recursive:true,force:true})}});
test('Antigravity MCP installer initializes empty config, preserves peers, and enforces explicit replacement',async()=>{const root=await realpath(await mkdtemp(join(tmpdir(),'wb-mcp-install-')));try{const pkg=join(root,'pkg'),cfgDir=join(root,'gemini'),mcpPath=join(cfgDir,'mcp_config.json'),wbConfig=join(root,'wb-config');await mkdir(join(pkg,'lib','server'),{recursive:true});await writeFile(join(pkg,'lib','server','mcp.js'),'export {};\n',{mode:0o644});await mkdir(cfgDir,{recursive:true});await writeFile(mcpPath,'',{mode:0o600});await mkdir(wbConfig,{recursive:true});const planned=await installMcp({host:'antigravity',packageRoot:pkg,nodeExecutable:process.execPath,mcpConfigPath:mcpPath,configRoot:wbConfig,grants:['--grant-local-read','--grant-local-present'],dryRun:true});assert.equal(planned.ok,true);assert.equal(planned.status,'planned');assert.equal(await readFile(mcpPath,'utf8'),'');const first=await installMcp({host:'antigravity',packageRoot:pkg,nodeExecutable:process.execPath,mcpConfigPath:mcpPath,configRoot:wbConfig,grants:['--grant-local-present','--grant-local-read']});assert.equal(first.ok,true);assert.equal(first.status,'changed');const repeat=await installMcp({host:'antigravity',packageRoot:pkg,nodeExecutable:process.execPath,mcpConfigPath:mcpPath,configRoot:wbConfig,grants:['--grant-local-read','--grant-local-present']});assert.equal(repeat.ok,true);assert.equal(repeat.status,'unchanged');const withPeer=JSON.parse(await readFile(mcpPath,'utf8'));withPeer.mcpServers['execution-flow']={command:process.execPath,args:['/abs/mcp.js','--host','antigravity']};await writeFile(mcpPath,`${JSON.stringify(withPeer,null,2)}\n`,{mode:0o600});const conflict=await installMcp({host:'antigravity',packageRoot:pkg,nodeExecutable:process.execPath,mcpConfigPath:mcpPath,configRoot:wbConfig,grants:['--grant-local-read','--grant-local-start','--grant-local-present']});assert.equal(conflict.ok,false);assert.equal(conflict.reason,'MCP_DESTINATION_CONFLICT');const replaced=await installMcp({host:'antigravity',packageRoot:pkg,nodeExecutable:process.execPath,mcpConfigPath:mcpPath,configRoot:wbConfig,grants:['--grant-local-read','--grant-local-start','--grant-local-present'],replace:'wb_gui'});assert.equal(replaced.ok,true);assert.equal(replaced.status,'changed');const parsed=JSON.parse(await readFile(mcpPath,'utf8'));assert.deepEqual(parsed.mcpServers['execution-flow'],{command:process.execPath,args:['/abs/mcp.js','--host','antigravity']});assert.deepEqual(parsed.mcpServers.wb_gui,{command:process.execPath,args:[join(pkg,'lib','server','mcp.js'),'--grant-local-read','--grant-local-start','--grant-local-present'],env:{WB_GUI_CONFIG_ROOT:wbConfig}})}finally{await rm(root,{recursive:true,force:true})}});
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
  assert.deepEqual(saved.mcpServers.wb_gui.args,[join(pkg,'lib','server','mcp.js'),'--grant-local-read','--grant-local-present','--grant-local-auto-present']);
 }finally{await rm(root,{recursive:true,force:true});}
});

async function createPluginPackageFixture(root:string){
 const pkg=join(root,'pkg');
 await mkdir(join(pkg,'lib','server'),{recursive:true});
 await mkdir(join(pkg,'skills','work-bundle-gui'),{recursive:true});
 await mkdir(join(pkg,'hooks','antigravity'),{recursive:true});
 await writeFile(join(pkg,'lib','server','mcp.js'),'export {};\n',{mode:0o644});
 await writeFile(join(pkg,'skills','work-bundle-gui','SKILL.md'),valid,{mode:0o644});
 const hookSrc=await readFile(fileURLToPath(new URL('../hooks/antigravity/remind-presentation.mjs',import.meta.url)),'utf8');
 await writeFile(join(pkg,'hooks','antigravity','remind-presentation.mjs'),hookSrc,{mode:0o755});
 return {pkg,hookSrc};
}

test('exportAntigravityPlugin emits valid self-contained plugin with strict AUTH-3 default grants and runnable hook',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'wb-plugin-export-')));
 try{
  const {pkg,hookSrc}=await createPluginPackageFixture(root);
  const wbConfig=join(root,'wb-config');
  const unrelated=join(root,'unrelated');
  const target=join(root,'plugins','work-bundle-gui');
  await mkdir(wbConfig,{recursive:true});
  await mkdir(unrelated,{recursive:true});
  await writeFile(join(unrelated,'keep.txt'),'untouched');

  const exported=await exportAntigravityPlugin({targetDir:target,packageRoot:pkg,nodeExecutable:process.execPath,configRoot:wbConfig});
  assert.equal(exported.ok,true);
  assert.equal(exported.status,'exported');
  assert.equal(exported.path,target);
  assert.deepEqual(exported.grants,['--grant-local-read','--grant-local-present']);

  const manifest=JSON.parse(await readFile(join(target,'plugin.json'),'utf8'));
  assert.equal(manifest.name,'work-bundle-gui');
  assert.equal(manifest.displayName,'WorkBundle GUI');
  assert.equal(manifest.version,'0.1.0');
  assert.equal(manifest.logo,'assets/logo.svg');
  assert.equal(manifest.category,'Developer Tools');
  assert.equal(manifest.mcpServers,'./mcp_config.json');
  assert.equal(manifest.hooks,'./hooks.json');
  assert.equal(manifest.skills,'./skills');
  assert.ok(Array.isArray(manifest.keywords)&&manifest.keywords.includes('work-bundle-gui'));
  assert.ok(Array.isArray(manifest.suggestedPrompts)&&manifest.suggestedPrompts.length>=1);

  const mcpCfg=JSON.parse(await readFile(join(target,'mcp_config.json'),'utf8'));
  assert.deepEqual(mcpCfg.mcpServers.wb_gui,{
   command:process.execPath,
   args:[join(pkg,'lib','server','mcp.js'),'--grant-local-read','--grant-local-present'],
   env:{WB_GUI_CONFIG_ROOT:wbConfig},
  });
  assert.ok(!mcpCfg.mcpServers.wb_gui.args.includes('--grant-local-start'));
  assert.ok(!mcpCfg.mcpServers.wb_gui.args.includes('--grant-local-auto-present'));

  const hooksCfg=JSON.parse(await readFile(join(target,'hooks.json'),'utf8'));
  const entry=hooksCfg['work-bundle-gui-presentation'];
  assert.equal(entry.enabled,true);
  assert.equal(entry.Stop.length,1);
  assert.equal(entry.Stop[0].type,'command');
  assert.match(entry.Stop[0].command,/\.\/remind-presentation\.mjs$/);
  assert.equal(entry.Stop[0].timeout,5);

  assert.equal(await readFile(join(target,'remind-presentation.mjs'),'utf8'),hookSrc);
  const hookRun=spawnSync(process.execPath,[join(target,'remind-presentation.mjs')],{cwd:target,input:'{}',encoding:'utf8',timeout:5000});
  assert.equal(hookRun.status,0);
  assert.deepEqual(JSON.parse(hookRun.stdout),{});

  assert.equal(await readFile(join(target,'skills/work-bundle-gui/SKILL.md'),'utf8'),valid);
  const svg=await readFile(join(target,'assets/logo.svg'),'utf8');
  assert.match(svg,/<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg,/#06B6D4/i);
  assert.match(svg,/#3B82F6/i);
  const readme=await readFile(join(target,'README.md'),'utf8');
  assert.match(readme,/WorkBundle GUI/i);
  assert.match(readme,/wb_gui_open_presentation_pane/);

  assert.equal(await readFile(join(unrelated,'keep.txt'),'utf8'),'untouched');
 }finally{await rm(root,{recursive:true,force:true});}
});

test('exportAntigravityPlugin API & CLI enforce grant ordering, --grant-local-auto-present pairing, symlink refusal, and replace guard',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'wb-plugin-guards-')));
 const cwd=fileURLToPath(new URL('../',import.meta.url));
 try{
  const {pkg}=await createPluginPackageFixture(root);
  const outside=join(root,'outside');
  await mkdir(outside,{recursive:true});

  // Relative target-dir or package-root refused
  const relTarget=await exportAntigravityPlugin({targetDir:'relative/plugin',packageRoot:pkg});
  assert.equal(relTarget.ok,false);
  assert.equal(relTarget.reason,'INVALID_PLUGIN_EXPORT');

  // --grant-local-auto-present without --grant-local-present refused (API + CLI)
  const target=join(root,'plugin-out');
  const badGrantApi=await exportAntigravityPlugin({targetDir:target,packageRoot:pkg,grants:['--grant-local-read','--grant-local-auto-present']});
  assert.equal(badGrantApi.ok,false);
  assert.equal(badGrantApi.reason,'INVALID_PLUGIN_EXPORT');
  await assert.rejects(()=>lstat(target),{code:'ENOENT'});

  const badGrantCli=spawnSync(process.execPath,['--import','tsx','scripts/install-skill.ts','--export-antigravity-plugin','--target-dir',target,'--package-root',pkg,'--grant-local-read','--grant-local-auto-present'],{cwd,encoding:'utf8',timeout:10000});
  assert.equal(badGrantCli.status,1);
  assert.equal(JSON.parse(badGrantCli.stdout).reason,'INVALID_PLUGIN_EXPORT');
  await assert.rejects(()=>lstat(target),{code:'ENOENT'});

  // Symlinked targetDir and symlinked ancestor refused without touching outside dir
  const linkTarget=join(root,'link-target');
  await symlink(outside,linkTarget);
  const symRes=await exportAntigravityPlugin({targetDir:linkTarget,packageRoot:pkg});
  assert.equal(symRes.ok,false);
  assert.equal(symRes.reason,'PLUGIN_PATH_UNSAFE');
  assert.deepEqual(await readdir(outside),[]);

  const nestedUnderLink=join(linkTarget,'nested','work-bundle-gui');
  const symAncRes=await exportAntigravityPlugin({targetDir:nestedUnderLink,packageRoot:pkg});
  assert.equal(symAncRes.ok,false);
  assert.equal(symAncRes.reason,'PLUGIN_PATH_UNSAFE');
  assert.deepEqual(await readdir(outside),[]);

  // Symlinked packageRoot refused
  const linkedPkg=join(root,'linked-pkg');
  await symlink(pkg,linkedPkg);
  const symPkgRes=await exportAntigravityPlugin({targetDir:target,packageRoot:linkedPkg});
  assert.equal(symPkgRes.ok,false);
  assert.equal(symPkgRes.reason,'PLUGIN_PATH_UNSAFE');
  await assert.rejects(()=>lstat(target),{code:'ENOENT'});

  // CLI default export (omitting configRoot omits env; strict default grants)
  const cliOk=spawnSync(process.execPath,['--import','tsx','scripts/install-skill.ts','--export-antigravity-plugin','--target-dir',target,'--package-root',pkg],{cwd,encoding:'utf8',timeout:10000});
  assert.equal(cliOk.status,0,cliOk.stderr||cliOk.stdout);
  const cliOut=JSON.parse(cliOk.stdout);
  assert.equal(cliOut.ok,true);
  assert.equal(cliOut.status,'exported');
  assert.deepEqual(cliOut.grants,['--grant-local-read','--grant-local-present']);
  const firstMcp=JSON.parse(await readFile(join(target,'mcp_config.json'),'utf8'));
  assert.equal(firstMcp.mcpServers.wb_gui.env,undefined);

  // Add unrelated file inside target, verify existing destination refuses without --replace-plugin
  await writeFile(join(target,'custom.txt'),'keep-me');
  const conflict=await exportAntigravityPlugin({targetDir:target,packageRoot:pkg});
  assert.equal(conflict.ok,false);
  assert.equal(conflict.reason,'PLUGIN_DESTINATION_EXISTS');

  // Symlinked file inside target refuses even with replace: true
  const evilLink=join(outside,'pwn.json');
  await writeFile(evilLink,'{}');
  await rm(join(target,'plugin.json'));
  await symlink(evilLink,join(target,'plugin.json'));
  const symFileReplace=await exportAntigravityPlugin({targetDir:target,packageRoot:pkg,replace:true});
  assert.equal(symFileReplace.ok,false);
  assert.equal(symFileReplace.reason,'PLUGIN_PATH_UNSAFE');
  assert.equal(await readFile(evilLink,'utf8'),'{}');
  await rm(join(target,'plugin.json'));

  // Replace via CLI with out-of-order grants sorts canonically and preserves custom.txt
  const cliReplace=spawnSync(process.execPath,['--import','tsx','scripts/install-skill.ts','--export-antigravity-plugin','--target-dir',target,'--package-root',pkg,'--replace-plugin','--grant-local-auto-present','--grant-local-present','--grant-local-start','--grant-local-read'],{cwd,encoding:'utf8',timeout:10000});
  assert.equal(cliReplace.status,0,cliReplace.stderr||cliReplace.stdout);
  const replacedOut=JSON.parse(cliReplace.stdout);
  assert.equal(replacedOut.ok,true);
  assert.equal(replacedOut.status,'replaced');
  assert.deepEqual(replacedOut.grants,['--grant-local-read','--grant-local-start','--grant-local-present','--grant-local-auto-present']);
  const replacedMcp=JSON.parse(await readFile(join(target,'mcp_config.json'),'utf8'));
  assert.deepEqual(replacedMcp.mcpServers.wb_gui.args,[join(pkg,'lib','server','mcp.js'),'--grant-local-read','--grant-local-start','--grant-local-present','--grant-local-auto-present']);
  assert.equal(await readFile(join(target,'custom.txt'),'utf8'),'keep-me');

  // Repeat identical replace reports unchanged
  const repeat=await exportAntigravityPlugin({targetDir:target,packageRoot:pkg,replace:true,grants:['--grant-local-read','--grant-local-start','--grant-local-present','--grant-local-auto-present']});
  assert.equal(repeat.ok,true);
  assert.equal(repeat.status,'unchanged');

  // Mixed CLI flags refused
  for(const badArgs of [
   ['--export-antigravity-plugin','--install-mcp','--target-dir',target,'--package-root',pkg],
   ['--export-antigravity-plugin','--registry',join(root,'skills'),'--target-dir',target,'--package-root',pkg],
   ['--export-antigravity-plugin','--target-dir',target],
  ]){
   const mixed=spawnSync(process.execPath,['--import','tsx','scripts/install-skill.ts',...badArgs],{cwd,encoding:'utf8',timeout:10000});
   assert.equal(mixed.status,1);
   assert.equal(JSON.parse(mixed.stdout).ok,false);
  }
 }finally{await rm(root,{recursive:true,force:true});}
});
