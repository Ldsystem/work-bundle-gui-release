import {pythonVersion} from '../server/toolchain.ts';
import { constants } from 'node:fs';
import { lstat,open,mkdir,writeFile,symlink,realpath,readdir,readFile,mkdtemp,rm,rename }  from 'node:fs/promises';
import { homedir,tmpdir } from 'node:os';
import { dirname,join,resolve,isAbsolute,relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import childProcess from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
const source=join(resolve(dirname(fileURLToPath(import.meta.url)),'..'),'skills/work-bundle-gui');
async function rejectLinks(path:string){
 const ancestors:string[]=[];for(let current=resolve(path);;current=dirname(current)){ancestors.push(current);if(dirname(current)===current)break;}
 for(const current of ancestors.reverse()){try{if((await lstat(current)).isSymbolicLink())throw new Error('SKILL_PATH_UNAVAILABLE')}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')break;throw e}}
}
export async function installSkill(registry:string,mode:'copy'|'link'='copy',skillSource=source):Promise<string>{
 if(!isAbsolute(registry)||!['copy','link'].includes(mode))throw new Error('INVALID_SKILL_INSTALL');
 await rejectLinks(skillSource);await rejectLinks(registry);
 const dir=await lstat(skillSource);if(!dir.isDirectory())throw new Error('SKILL_SOURCE_UNAVAILABLE');
 const path=join(skillSource,'SKILL.md'),fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);let text:string;try{const stat=await fd.stat();if(!stat.isFile()||stat.size>65536)throw new Error('SKILL_SOURCE_UNAVAILABLE');text=await fd.readFile('utf8')}finally{await fd.close()}
 const match=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);const header=match?parse(match[1]):null;if(header?.name!=='work-bundle-gui'||typeof header.description!=='string'||!header.description.trim())throw new Error('SKILL_SOURCE_UNAVAILABLE');
 const target=join(registry,'work-bundle-gui');try{await lstat(target);throw new Error('SKILL_DESTINATION_EXISTS')}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
 await mkdir(registry,{recursive:true});await rejectLinks(registry);
 if(mode==='link')await symlink(await realpath(skillSource),target,'dir');else{await mkdir(target);await writeFile(join(target,'SKILL.md'),text,{flag:'wx'})}
 return target;
}

const ruleId='work-bundle-gui-presentation' as const;
const ruleName=`${ruleId}.md`;
// Compiled scripts live under lib/scripts; source scripts live under scripts.
const ruleSource=join(resolve(dirname(fileURLToPath(import.meta.url)),'..'),'rules');
type RuleEffect='unchanged'|'installed'|'replaced';
export type RuleInstallResult={ok:boolean;rule_effect:RuleEffect;index_effect:'unchanged'|'registered'|'failed';reason?:string;path?:string};
export type RuleInstallOptions={replace?:typeof ruleId;ruleSourceRoot?:string};
function refusal(reason:string):never{throw new Error(reason)}
async function safePath(path:string,kind:'file'|'directory',writable=false){
 await rejectLinks(path);
 for(let parent=dirname(resolve(path));;parent=dirname(parent)){
  const ancestor=await lstat(parent);
  if(!ancestor.isDirectory())refusal('RULE_PATH_UNSAFE');
  if(process.platform!=='win32'&&(![0,process.getuid?.()].includes(ancestor.uid)||((ancestor.mode&0o022)!==0&&(ancestor.mode&0o1000)===0)))refusal('RULE_PATH_UNSAFE');
  if(dirname(parent)===parent)break;
 }
 const stat=await lstat(path);
 if((kind==='file'?!stat.isFile():!stat.isDirectory())||(kind==='file'&&stat.nlink!==1))refusal('RULE_PATH_UNSAFE');
 // uid/group-mode ownership is a POSIX condition, not a Windows ACL model.
 // Windows operations retain native permission enforcement and the same path,
 // link, type and hardlink admission. No ACL is changed by this installer.
 if(process.platform!=='win32'&&(stat.uid!==process.getuid?.()||(stat.mode&0o022)!==0))refusal('RULE_PATH_UNSAFE');
 if(writable&&(stat.mode&0o200)===0)refusal('RULE_PATH_NOT_WRITABLE');
 if(relative(resolve(path),await realpath(path))!=='')refusal('RULE_PATH_UNSAFE');
}
async function safeRead(path:string){
 await safePath(path,'file');
 const expected=await lstat(path),fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const stat=await fd.stat();if(!expected.isFile()||!stat.isFile()||stat.nlink!==1||stat.dev!==expected.dev||stat.ino!==expected.ino||stat.size>1048576)refusal('RULE_PATH_UNSAFE');if(process.platform!=='win32'&&(stat.uid!==process.getuid?.()||(stat.mode&0o022)!==0))refusal('RULE_PATH_UNSAFE');return await fd.readFile('utf8')}finally{await fd.close()}
}
async function exists(path:string){try{await lstat(path);return true}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error}}
async function snapshot(root:string):Promise<Map<string,string>>{
 const files=new Map<string,string>();
 async function walk(dir:string){
  await safePath(dir,'directory');
  for(const entry of await readdir(dir,{withFileTypes:true})){
   const path=join(dir,entry.name);
   if(entry.isDirectory()){await walk(path);continue}
   if(!entry.name.endsWith('.md')&&path!==join(root,'index.yaml')){
    // Native creation migrates legacy YAML; refuse it before effects. Other files
    // are outside the native rule/index operation and stay unread and untouched.
    if(entry.name.endsWith('.yaml'))refusal('RULE_EXISTING_STORE_INVALID');
    continue;
   }
   files.set(path.slice(root.length+1),await safeRead(path));
  }
 }
 await walk(root);return files;
}
function indexEntries(text:string){const document=parse(text);if(!document||(document.rules!==null&&!Array.isArray(document.rules)))refusal('RULE_INDEX_INVALID');return (document.rules??[]) as Record<string,unknown>[]}
async function nativeRules(toolkit:string,command:'create-rules'|'validate-rules',root:string,global=false){
 try{const result=await new Promise<{stdout:string}>((resolveResult,reject)=>childProcess.execFile('uv',['run','--python',pythonVersion(),'--script',join(toolkit,'scripts/wb.py'),command,...(global?['--scope','global']:[root])],{cwd:toolkit,maxBuffer:1048576,timeout:30000,env:{...process.env,WB_WORK_BUNDLE_ROOT:toolkit}},(error,stdout)=>error?reject(error):resolveResult({stdout})));if(parse(result.stdout)?.status!=='passed')refusal('RULE_NATIVE_FAILED')}catch{refusal('RULE_NATIVE_FAILED')}
}
function sameFiles(left:Map<string,string>,right:Map<string,string>){return left.size===right.size&&[...left].every(([path,body])=>right.get(path)===body)}

export async function installRule(configRoot=join(homedir(),'.work-bundle'),options:RuleInstallOptions={}):Promise<RuleInstallResult>{
 let effect:RuleEffect='unchanged',stage:string|undefined,target:string|undefined;
 try{
  if(!isAbsolute(configRoot)||(options.replace!==undefined&&options.replace!==ruleId))refusal('INVALID_RULE_INSTALL');
  await safePath(configRoot,'directory');
  const bootstrap=parse(await safeRead(join(configRoot,'bootstrap.yaml')));
  if(bootstrap?.bootstrap_version!=='v1'||bootstrap.authority!=='canonical'||typeof bootstrap.work_bundle_root!=='string'||!isAbsolute(bootstrap.work_bundle_root))refusal('RULE_BOOTSTRAP_INVALID');
  const toolkit=bootstrap.work_bundle_root as string;
  await safePath(toolkit,'directory');await safeRead(join(toolkit,'scripts/wb.py'));await safeRead(join(toolkit,'references/wb-create-rule-validation.yaml'));
  if(indexEntries(await safeRead(join(toolkit,'rules/index.yaml'))).some(entry=>entry.id===ruleId))refusal('RULE_TOOLKIT_ID_CONFLICT');
  const sourceRoot=options.ruleSourceRoot??ruleSource;
  if(!isAbsolute(sourceRoot))refusal('INVALID_RULE_INSTALL');
  const sourceFiles=await snapshot(sourceRoot),text=sourceFiles.get(ruleName);
  if(sourceFiles.size!==2||!text||!sourceFiles.has('index.yaml'))refusal('RULE_SOURCE_INVALID');
  const match=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text),header=match?parse(match[1]):null;
  if(header?.id!==ruleId||header.load!=='conditional'||header.enforcement!=='must'||!Array.isArray(header.requires)||header.requires.length!==0)refusal('RULE_SOURCE_INVALID');
  await nativeRules(toolkit,'validate-rules',sourceRoot);
  const sourceEntries=indexEntries(sourceFiles.get('index.yaml')!);
  if(sourceEntries.length!==1||sourceEntries[0].id!==ruleId||sourceEntries[0].path!==ruleName)refusal('RULE_SOURCE_INVALID');
  const rulesRoot=join(configRoot,'rules');target=join(rulesRoot,ruleName);
  const present=await exists(rulesRoot);
  const original=present?await snapshot(rulesRoot):new Map<string,string>();
  if(present)await safePath(rulesRoot,'directory');
  const global=relative(resolve(configRoot),resolve(join(homedir(),'.work-bundle')))==='';
  if(original.size){
   if(!original.has('index.yaml'))refusal('RULE_EXISTING_STORE_INVALID');
   await safePath(join(rulesRoot,'index.yaml'),'file');
   try{await nativeRules(toolkit,'validate-rules',rulesRoot,global)}catch{refusal('RULE_EXISTING_STORE_INVALID')}
  }
  const existingEntries=original.has('index.yaml')?indexEntries(original.get('index.yaml')!):[];
  const existing=original.get(ruleName);
  if(existing!==undefined){
   await safePath(target,'file');
   if(existing===text)return {ok:true,rule_effect:'unchanged',index_effect:'unchanged',path:target};
   if(options.replace!==ruleId)refusal('RULE_DESTINATION_CONFLICT');
  }
  await safePath(configRoot,'directory',true);
  if(present)await safePath(rulesRoot,'directory',true);
  if(original.has('index.yaml'))await safePath(join(rulesRoot,'index.yaml'),'file',true);
  if(existing!==undefined)await safePath(target,'file',true);
  // Native commands own the index. A staged addition proves the same command can
  // register this body while preserving every unrelated entry and file.
  stage=await realpath(await mkdtemp(join(tmpdir(),'wb-rule-install-')));
  const stagedRules=join(stage,'rules');await mkdir(stagedRules);
  for(const [path,contents] of original){await mkdir(dirname(join(stagedRules,path)),{recursive:true});await writeFile(join(stagedRules,path),contents,{mode:0o644})}
  await writeFile(join(stagedRules,ruleName),text,{mode:0o644});
  await nativeRules(toolkit,'create-rules',stagedRules);await nativeRules(toolkit,'validate-rules',stagedRules);
  const staged=await snapshot(stagedRules),stagedEntries=indexEntries(staged.get('index.yaml')!);
  if(existingEntries.some(entry=>entry.id!==ruleId&&!stagedEntries.some(candidate=>isDeepStrictEqual(candidate,entry)))||[...original].some(([path,contents])=>path!=='index.yaml'&&path!==ruleName&&staged.get(path)!==contents))refusal('RULE_PRESERVATION_FAILED');
  if(!(sameFiles(original,present?await snapshot(rulesRoot):new Map()))||!sameFiles(sourceFiles,await snapshot(sourceRoot)))refusal('RULE_STORE_CHANGED');
  if(!present)await mkdir(rulesRoot,{mode:0o755});
  await safePath(rulesRoot,'directory',true);
  if(existing===undefined){await writeFile(target,text,{flag:'wx',mode:0o644});effect='installed'}else{
   const temporary=join(rulesRoot,`.${ruleId}-${randomUUID()}.tmp`);
   try{await writeFile(temporary,text,{flag:'wx',mode:0o644});await rename(temporary,target);effect='replaced'}finally{await rm(temporary,{force:true})}
  }
  await nativeRules(toolkit,'create-rules',rulesRoot,global);
  await nativeRules(toolkit,'validate-rules',rulesRoot,global);
  const final=await snapshot(rulesRoot);
  if(!sameFiles(staged,final))refusal('RULE_PRESERVATION_FAILED');
  return {ok:true,rule_effect:effect,index_effect:'registered',path:target};
 }catch(error){
  const message=error instanceof Error?error.message:'';
  return {ok:false,rule_effect:effect,index_effect:effect==='unchanged'?'unchanged':'failed',reason:message.startsWith('RULE_')||message==='INVALID_RULE_INSTALL'?message:'RULE_INSTALL_UNAVAILABLE',...(target?{path:target}:{})};
 }finally{if(stage)await rm(stage,{recursive:true,force:true})}
}

async function cli(){
 const args=process.argv.slice(2),seen=new Set<string>();
 let registry=join(homedir(),'.agents/skills'),mode:'copy'|'link'='copy',configRoot=join(homedir(),'.work-bundle'),replace:typeof ruleId|undefined;
 const rule=args.includes('--install-rule');
 try{
  for(let i=0;i<args.length;i++){
   const key=args[i];if(seen.has(key))refusal(rule?'INVALID_RULE_INSTALL':'INVALID_SKILL_INSTALL');seen.add(key);
   if(key==='--install-rule')continue;
   const allowed=rule?['--config-root','--replace-rule']:['--registry','--mode'];
   if(!allowed.includes(key)||!args[i+1]||args[i+1].startsWith('--'))refusal(rule?'INVALID_RULE_INSTALL':'INVALID_SKILL_INSTALL');
   const value=args[++i];
   if(key==='--registry')registry=value;else if(key==='--mode'){if(value!=='copy'&&value!=='link')refusal('INVALID_SKILL_INSTALL');mode=value}else if(key==='--config-root')configRoot=value;else{if(value!==ruleId)refusal('INVALID_RULE_INSTALL');replace=value}
  }
  if(rule){const result=await installRule(configRoot,{replace});console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1}else{await installSkill(registry,mode);console.log('SKILL_INSTALLED')}
 }catch(error){if(rule){console.log(JSON.stringify({ok:false,rule_effect:'unchanged',index_effect:'unchanged',reason:'INVALID_RULE_INSTALL'}));process.exitCode=1}else throw error}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))void cli().catch(e=>{console.error(e instanceof Error&&['INVALID_SKILL_INSTALL','SKILL_DESTINATION_EXISTS','SKILL_PATH_UNAVAILABLE','SKILL_SOURCE_UNAVAILABLE'].includes(e.message)?e.message:'SKILL_INSTALL_UNAVAILABLE');process.exitCode=1});
