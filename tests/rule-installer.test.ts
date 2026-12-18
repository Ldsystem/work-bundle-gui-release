import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,realpath,rm,lstat,readdir,symlink,chmod,link} from 'node:fs/promises';
import {homedir,tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import childProcess from 'node:child_process';
import {promisify} from 'node:util';
import {parse} from 'yaml';
import * as installer from '../scripts/install-skill.ts';
process.env.WORK_BUNDLE_INVOCATION_LOG ??= '0';
const toolkit=process.env.WB_GUI_TEST_TOOLKIT_ROOT||(parse(readFileSync(join(homedir(),'.work-bundle/bootstrap.yaml'),'utf8')).work_bundle_root as string);
const id='work-bundle-gui-presentation';
const body=(ruleId=id,extra='')=>`---\nid: ${ruleId}\napplies_when:\n  - user asks to present registered workspace artifacts\nenforcement: mandatory\nload: conditional\nrequires: []\n---\n# Presentation\n\n## Purpose\nPresent workspace observations.\n\n## Must\nUse registered destinations.${extra}\n\n## Must Not\nInvent observations.\n\n## Validation\nVerify the destination.\n\n## On Violation\nReport the missing destination.\n`;
async function native(command:string,root:string){await promisify(childProcess.execFile)('uv',['run','--python','3.13','--script',join(toolkit,'scripts/wb.py'),command,root],{cwd:toolkit});}
async function fixture(run:(root:string,config:string,source:string)=>Promise<void>){const root=await realpath(await mkdtemp(join(tmpdir(),'wb-rule-install-')));try{const config=join(root,'config'),source=join(root,'source/rules');await mkdir(config);await mkdir(source,{recursive:true});await writeFile(join(config,'bootstrap.yaml'),`bootstrap_version: v1\nauthority: canonical\nwork_bundle_root: ${JSON.stringify(toolkit)}\nproject_registry: "$work_bundle_config_root/registry/projects.yaml"\nskill_registry: "$work_bundle_config_root/registry/skill-registry.yaml"\n`);await writeFile(join(source,`${id}.md`),body());await native('create-rules',source);await run(root,config,source);}finally{await rm(root,{recursive:true,force:true});}}
const install=(config:string,source:string,replace?:typeof id)=>(installer as any).installRule(config,{ruleSourceRoot:source,replace});
test('native empty index permits initial registration',async()=>fixture(async(_root,config,source)=>{const rules=join(config,'rules');await mkdir(rules);await native('create-rules',rules);await native('validate-rules',rules);const result=await install(config,source);assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.rule_effect,'installed');await native('validate-rules',rules);}));
test('Windows rule installation does not require a POSIX process uid',async()=>fixture(async(_root,config,source)=>{
 const platform=Object.getOwnPropertyDescriptor(process,'platform')!,uid=Object.getOwnPropertyDescriptor(process,'getuid');
 try{
  Object.defineProperty(process,'platform',{value:'win32'});Object.defineProperty(process,'getuid',{value:undefined,configurable:true});
  const result=await install(config,source);
  assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.rule_effect,'installed');assert.equal(result.index_effect,'registered');
  assert.equal(await readFile(join(config,'rules',`${id}.md`),'utf8'),body());
  assert.equal((await install(config,source)).rule_effect,'unchanged');
 }finally{Object.defineProperty(process,'platform',platform);if(uid)Object.defineProperty(process,'getuid',uid);else Reflect.deleteProperty(process,'getuid');}
}));
test('native Windows drive paths accept mixed separators and casing', {skip:process.platform!=='win32'},async()=>fixture(async(_root,config,source)=>{
 const bootstrap=await readFile(join(config,'bootstrap.yaml'),'utf8');
 const selected=config.replaceAll('\\','/').replace(/^[a-z]:/i,drive=>drive.toLowerCase());
 const result=await install(selected,source);assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.index_effect,'registered');
 assert.equal(await readFile(join(config,'bootstrap.yaml'),'utf8'),bootstrap);await native('validate-rules',join(config,'rules'));
 assert.equal((await install(config,source)).rule_effect,'unchanged');
}));
test('native Windows ancestor junctions and hardlinked inputs refuse without destination effects', {skip:process.platform!=='win32'},async()=>fixture(async(root,config,source)=>{
 const alias=join(root,'junction');await symlink(root,alias,'junction');
 try{assert.equal((await install(join(alias,'config'),source)).ok,false);assert.equal(await exists(join(config,'rules')),false);}finally{await rm(alias);}
 const rules=join(config,'rules');await symlink(source,rules,'junction');
 try{assert.equal((await install(config,source)).ok,false);assert.equal(await readFile(join(source,`${id}.md`),'utf8'),body());}finally{await rm(rules);}
 const hardlink=join(root,'hardlink.md');await link(join(source,`${id}.md`),hardlink);
 try{assert.equal((await install(config,source)).ok,false);assert.equal(await exists(rules),false);}finally{await rm(hardlink);}
}));
test('non-sticky writable ancestry refuses before destination effects',{skip:process.platform==='win32'},async()=>fixture(async(root,config,source)=>{await chmod(root,0o777);try{const result=await install(config,source);assert.equal(result.ok,false);assert.equal(result.rule_effect,'unchanged');assert.equal(await exists(join(config,'rules')),false);}finally{await chmod(root,0o700);}}));
test('unmanaged index backup is preserved without being read or copied',async()=>fixture(async(_root,config,source)=>{const rules=join(config,'rules');await mkdir(rules);await native('create-rules',rules);const backup=join(rules,'index.yaml.before-custom-change');await writeFile(backup,'opaque unrelated backup',{mode:0o000});const before=await lstat(backup);try{await native('validate-rules',rules);const result=await install(config,source);assert.equal(result.ok,true,JSON.stringify(result));const after=await lstat(backup);assert.equal(after.ino,before.ino);assert.equal(after.mtimeMs,before.mtimeMs);assert.equal(after.mode&0o777,0o000);}finally{await chmod(backup,0o600);}assert.equal(await readFile(backup,'utf8'),'opaque unrelated backup');}));
test('first install is a native valid copy and completed repeat leaves bytes unchanged',async()=>fixture(async(_root,config,source)=>{const bootstrap=await readFile(join(config,'bootstrap.yaml'),'utf8');const first=await install(config,source);assert.deepEqual(first,{ok:true,rule_effect:'installed',index_effect:'registered',path:join(config,'rules',`${id}.md`)});assert.equal((await lstat(first.path)).isSymbolicLink(),false);assert.equal(await readFile(first.path,'utf8'),body());await native('validate-rules',join(config,'rules'));const index=await readFile(join(config,'rules/index.yaml'),'utf8');await chmod(join(config,'rules/index.yaml'),0o444);await chmod(first.path,0o444);assert.deepEqual(await install(config,source),{ok:true,rule_effect:'unchanged',index_effect:'unchanged',path:first.path});assert.equal(await readFile(join(config,'rules/index.yaml'),'utf8'),index);assert.equal(await readFile(join(config,'bootstrap.yaml'),'utf8'),bootstrap);}));

test('customized rule refuses overwrite and exact replacement preserves unrelated rules and settings',async()=>fixture(async(_root,config,source)=>{const rules=join(config,'rules');await mkdir(rules);const customized=body(id,' Customized by user.');await writeFile(join(rules,`${id}.md`),customized);await writeFile(join(rules,'unrelated.md'),body('unrelated'));await native('create-rules',rules);await writeFile(join(config,'settings.json'),'preserve settings');const before=parse(await readFile(join(rules,'index.yaml'),'utf8')).rules.find((entry:any)=>entry.id==='unrelated');const originalIndex=await readFile(join(rules,'index.yaml'),'utf8');const refused=await install(config,source);assert.equal(refused.ok,false);assert.equal(refused.reason,'RULE_DESTINATION_CONFLICT');assert.equal(refused.rule_effect,'unchanged');assert.equal(await readFile(join(rules,`${id}.md`),'utf8'),customized);assert.equal(await readFile(join(rules,'index.yaml'),'utf8'),originalIndex);const replaced=await install(config,source,id);assert.equal(replaced.ok,true);assert.equal(replaced.rule_effect,'replaced');assert.equal(replaced.index_effect,'registered');assert.equal(await readFile(join(rules,'unrelated.md'),'utf8'),body('unrelated'));assert.deepEqual(parse(await readFile(join(rules,'index.yaml'),'utf8')).rules.find((entry:any)=>entry.id==='unrelated'),before);assert.equal(await readFile(join(config,'settings.json'),'utf8'),'preserve settings');await native('validate-rules',rules);}));

test('invalid source or source index mismatch has no destination effects',async()=>fixture(async(_root,config,source)=>{await writeFile(join(source,`${id}.md`),body('wrong-id'));assert.equal((await install(config,source)).ok,false);assert.deepEqual(await readdir(config),['bootstrap.yaml']);await writeFile(join(source,`${id}.md`),body().replace('## Must Not','## Missing'));assert.equal((await install(config,source)).ok,false);assert.deepEqual(await readdir(config),['bootstrap.yaml']);await writeFile(join(source,`${id}.md`),body().replace('enforcement: mandatory','enforcement: advisory'));assert.equal((await install(config,source)).ok,false);assert.deepEqual(await readdir(config),['bootstrap.yaml']);await writeFile(join(source,`${id}.md`),body().replace('enforcement: mandatory','enforcement: must'));assert.equal((await install(config,source)).ok,false);assert.deepEqual(await readdir(config),['bootstrap.yaml']);await writeFile(join(source,`${id}.md`),body().replace('user asks to present registered workspace artifacts','user asks to open registered workspace views'));assert.equal((await install(config,source)).ok,false);assert.deepEqual(await readdir(config),['bootstrap.yaml']);}));

test('existing unindexed, legacy, malformed, or unknown stores refuse before adding the rule',async()=>fixture(async(_root,config,source)=>{const rules=join(config,'rules');await mkdir(rules);await writeFile(join(rules,'unrelated.md'),body('unrelated'));assert.equal((await install(config,source)).reason,'RULE_EXISTING_STORE_INVALID');await native('create-rules',rules);const index=await readFile(join(rules,'index.yaml'),'utf8');await writeFile(join(rules,'legacy.yaml'),'id: legacy\n');assert.equal((await install(config,source)).reason,'RULE_EXISTING_STORE_INVALID');assert.equal(await readFile(join(rules,'legacy.yaml'),'utf8'),'id: legacy\n');await rm(join(rules,'legacy.yaml'));await writeFile(join(rules,'index.yaml'),'rules: [');assert.equal((await install(config,source)).ok,false);await writeFile(join(rules,'index.yaml'),index.replace('id: unrelated','id: unknown'));assert.equal((await install(config,source)).reason,'RULE_EXISTING_STORE_INVALID');assert.equal(await readFile(join(rules,'unrelated.md'),'utf8'),body('unrelated'));assert.equal(await exists(join(rules,`${id}.md`)),false);}));
async function exists(path:string){try{await lstat(path);return true}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error}}

test('symlink, hardlink and nonwritable index paths refuse, with POSIX writable-by-others protection',async()=>fixture(async(root,config,source)=>{const alias=join(root,'alias');await symlink(config,alias,'junction');assert.equal((await install(alias,source)).ok,false);if(process.platform!=='win32'){await chmod(config,0o777);assert.equal((await install(config,source)).ok,false);await chmod(config,0o755);}const hardlink=join(root,'hardlink.md');await link(join(source,`${id}.md`),hardlink);assert.equal((await install(config,source)).ok,false);await rm(hardlink);const rules=join(config,'rules');await mkdir(rules);await native('create-rules',rules);await chmod(join(rules,'index.yaml'),0o444);assert.equal((await install(config,source)).ok,false);await chmod(join(rules,'index.yaml'),0o644);await rm(rules,{recursive:true});await symlink(source,rules,'junction');assert.equal((await install(config,source)).ok,false);assert.equal(await exists(join(config,`${id}.md`)),false);assert.equal(await readFile(join(source,`${id}.md`),'utf8'),body());}));

test('same rule identity at another location refuses additive registration',async()=>fixture(async(_root,config,source)=>{const rules=join(config,'rules');await mkdir(rules);await writeFile(join(rules,'custom-name.md'),body());await native('create-rules',rules);const index=await readFile(join(rules,'index.yaml'),'utf8');assert.equal((await install(config,source)).ok,false);assert.equal(await exists(join(rules,`${id}.md`)),false);assert.equal(await readFile(join(rules,'index.yaml'),'utf8'),index);}));

test('actual body copy plus failing native index subprocess reports partial effects',async t=>fixture(async(_root,config,source)=>{const original=childProcess.execFile;const rules=join(config,'rules');t.mock.method(childProcess,'execFile',(...args:any[])=>{const argv=args[1] as string[];if(argv.includes('create-rules')&&argv.at(-1)===rules){const callback=args.at(-1);queueMicrotask(()=>callback(Object.assign(new Error('index command failed'),{code:1}),'',''));return {};}return (original as any)(...args);});const result=await install(config,source);assert.deepEqual(result,{ok:false,rule_effect:'installed',index_effect:'failed',reason:'RULE_NATIVE_FAILED',path:join(rules,`${id}.md`)});assert.equal(await readFile(join(rules,`${id}.md`),'utf8'),body());assert.equal(await exists(join(rules,'index.yaml')),false);t.mock.restoreAll();}));

test('CLI rule mode rejects mixed or duplicate arguments as factual JSON and keeps skill copy behavior',async()=>fixture(async(root,config,_source)=>{const script=resolve('scripts/install-skill.ts');for(const args of [['--install-rule','--registry',join(root,'skills')],['--install-rule','--mode','copy'],['--install-rule','--replace-rule','wrong-id'],['--install-rule','--install-rule'],['--config-root',config]]){try{await promisify(childProcess.execFile)(process.execPath,['--import','tsx',script,...args]);assert.fail('CLI unexpectedly passed');}catch(error:any){assert.equal(error.code,1);if(args.includes('--install-rule'))assert.deepEqual(JSON.parse(error.stdout),{ok:false,rule_effect:'unchanged',index_effect:'unchanged',reason:'INVALID_RULE_INSTALL'});}}const skillSource=join(root,'skill-source');await mkdir(skillSource);await writeFile(join(skillSource,'SKILL.md'),'---\nname: work-bundle-gui\ndescription: Inspect registered observations.\n---\nRead only.');const path=await installer.installSkill(join(root,'skills'),'copy',skillSource);assert.equal(await readFile(join(path,'SKILL.md'),'utf8'),await readFile(join(skillSource,'SKILL.md'),'utf8'));await assert.rejects(()=>installer.installSkill(join(root,'skills'),'copy',skillSource),/SKILL_DESTINATION_EXISTS/);const linked=await installer.installSkill(join(root,'links'),'link',skillSource);assert.equal((await lstat(linked)).isSymbolicLink(),true);assert.equal(await realpath(linked),skillSource);assert.deepEqual(await readdir(config),['bootstrap.yaml']);}));

test('shipped presentation rule stays within 450 words, mirrors index.yaml, and installs cleanly',async()=>fixture(async(_root,config,_source)=>{
 const shippedRoot=resolve('rules');
 const rawRule=await readFile(join(shippedRoot,`${id}.md`),'utf8');
 const rawIndex=await readFile(join(shippedRoot,'index.yaml'),'utf8');
 const words=rawRule.trim().split(/\s+/).filter(Boolean).length;
 assert.ok(words<=450,`expected <=450 words, got ${words}`);
 const frontMatter=rawRule.match(/^---\r?\n([\s\S]+?)\r?\n---\r?\n/)?.[1];
 assert.ok(frontMatter,'shipped rule front matter');
 const metadata=parse(frontMatter);
 assert.equal(metadata.id,id);
 assert.equal(metadata.enforcement,'mandatory');
 assert.equal(metadata.load,'conditional');
 assert.deepEqual(metadata.requires,[]);
 assert.ok(Array.isArray(metadata.applies_when)&&metadata.applies_when.some((entry:string)=>/milestone/i.test(entry)),'applies_when includes milestone trigger');
 const expectedChecksum=createHash('sha256').update(rawRule.replace(/\r\n/g,'\n').replace(/\r/g,'\n'),'utf8').digest('hex').slice(0,12);
 assert.deepEqual(parse(rawIndex),{rules:[{...metadata,path:`${id}.md`,checksum:expectedChecksum}]},'rules/index.yaml mirrors front matter and checksum');
 await native('validate-rules',shippedRoot);
 const result=await install(config,shippedRoot);
 assert.equal(result.ok,true,JSON.stringify(result));
 assert.equal(result.rule_effect,'installed');
 assert.equal(result.index_effect,'registered');
 await native('validate-rules',join(config,'rules'));
}));

test('unmigrated legacy store refuses cleanly with RULE_LEGACY_MIGRATION_REQUIRED and installs after wb.py migrate-rules',async()=>fixture(async(_root,config,source)=>{
 const rules=join(config,'rules');
 await mkdir(rules);
 const legacyRule=body('legacy-custom').replace('enforcement: mandatory','enforcement: must');
 const legacyIndex=`rules:\n  - id: legacy-custom\n    path: legacy-custom.md\n    applies_when:\n      - user asks to present registered workspace artifacts\n    enforcement: must\n    load: conditional\n    requires: []\n`;
 await writeFile(join(rules,'legacy-custom.md'),legacyRule);
 await writeFile(join(rules,'index.yaml'),legacyIndex);
 await native('validate-rules',rules);

 const refused=await install(config,source);
 assert.equal(refused.ok,false,JSON.stringify(refused));
 assert.equal(refused.reason,'RULE_LEGACY_MIGRATION_REQUIRED');
 assert.equal(refused.rule_effect,'unchanged');
 assert.equal(refused.index_effect,'unchanged');
 assert.match(refused.message??'',/wb\.py migrate-rules/);
 assert.match(refused.migration_command??'',/wb\.py migrate-rules --scope global.*--apply/);
 assert.equal(await exists(join(rules,`${id}.md`)),false,'unmigrated store must not receive partial rule writes');
 assert.equal(await readFile(join(rules,'legacy-custom.md'),'utf8'),legacyRule);
 assert.equal(await readFile(join(rules,'index.yaml'),'utf8'),legacyIndex);

 await promisify(childProcess.execFile)('uv',['run','--python','3.13','--script',join(toolkit,'scripts/wb.py'),'migrate-rules','--scope','global','--config-root',config,'--apply'],{cwd:toolkit});
 const installed=await install(config,source);
 assert.equal(installed.ok,true,JSON.stringify(installed));
 assert.equal(installed.rule_effect,'installed');
 assert.equal(installed.index_effect,'registered');
 await native('validate-rules',rules);
}));
