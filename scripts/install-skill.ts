import {pythonVersion} from '../server/toolchain.ts';
import { constants } from 'node:fs';
import { lstat,open,mkdir,writeFile,symlink,realpath,readdir,mkdtemp,rm,rename }  from 'node:fs/promises';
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
async function readSkillFile(path:string):Promise<string>{
 const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const stat=await fd.stat();if(!stat.isFile()||stat.size>65536)throw new Error('SKILL_SOURCE_UNAVAILABLE');return await fd.readFile('utf8')}finally{await fd.close()}
}
async function readSkillReferences(skillSource:string):Promise<Map<string,string>>{
 const references=new Map<string,string>(),refDir=join(skillSource,'references');
 let refStat;
 try{refStat=await lstat(refDir)}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return references;throw e}
 if(refStat.isSymbolicLink()||!refStat.isDirectory())throw new Error('SKILL_SOURCE_UNAVAILABLE');
 for(const entry of await readdir(refDir,{withFileTypes:true})){
  if(!entry.name.endsWith('.md')||entry.isSymbolicLink()||!entry.isFile())throw new Error('SKILL_SOURCE_UNAVAILABLE');
  references.set(entry.name,await readSkillFile(join(refDir,entry.name)));
 }
 return references;
}
async function atomicReplaceSkillFile(dir:string,name:string,content:string):Promise<void>{
 const temporary=join(dir,`.${name}-${randomUUID()}.tmp`);
 try{await writeFile(temporary,content,{flag:'wx',mode:0o644});await rename(temporary,join(dir,name))}finally{await rm(temporary,{force:true})}
}
export async function installSkill(registry:string,mode:'copy'|'link'='copy',skillSource=source,replace=false):Promise<string>{
 if(!isAbsolute(registry)||!['copy','link'].includes(mode)||(replace&&mode!=='copy'))throw new Error('INVALID_SKILL_INSTALL');
 await rejectLinks(skillSource);await rejectLinks(registry);
 const dir=await lstat(skillSource);if(!dir.isDirectory())throw new Error('SKILL_SOURCE_UNAVAILABLE');
 const text=await readSkillFile(join(skillSource,'SKILL.md'));
 const match=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);const header=match?parse(match[1]):null;if(header?.name!=='work-bundle-gui'||typeof header.description!=='string'||!header.description.trim())throw new Error('SKILL_SOURCE_UNAVAILABLE');
 const references=await readSkillReferences(skillSource);
 const target=join(registry,'work-bundle-gui');
 let targetExists=false;
 try{
  const existing=await lstat(target);
  if(existing.isSymbolicLink()||!existing.isDirectory())throw new Error(replace?'SKILL_PATH_UNAVAILABLE':'SKILL_DESTINATION_EXISTS');
  if(!replace)throw new Error('SKILL_DESTINATION_EXISTS');
  targetExists=true;
 }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
 await mkdir(registry,{recursive:true});await rejectLinks(registry);
 if(mode==='link')await symlink(await realpath(skillSource),target,'dir');
 else if(targetExists){
  await safePath(target,'directory',true);
  await atomicReplaceSkillFile(target,'SKILL.md',text);
  const targetRefDir=join(target,'references');
  let targetRefExists=false;
  try{
   const refExisting=await lstat(targetRefDir);
   if(refExisting.isSymbolicLink()||!refExisting.isDirectory())throw new Error('SKILL_PATH_UNAVAILABLE');
   await safePath(targetRefDir,'directory',true);
   targetRefExists=true;
  }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
  if(references.size>0){
   if(!targetRefExists)await mkdir(targetRefDir);
   else{
    for(const existingName of await readdir(targetRefDir)){
     if(existingName.endsWith('.md')&&!references.has(existingName))await rm(join(targetRefDir,existingName));
    }
   }
   for(const [name,content] of references)await atomicReplaceSkillFile(targetRefDir,name,content);
  }else if(targetRefExists){
   await rm(targetRefDir,{recursive:true});
  }
 }else{
  await mkdir(target);
  await writeFile(join(target,'SKILL.md'),text,{flag:'wx',mode:0o644});
  if(references.size>0){
   const targetRefDir=join(target,'references');
   await mkdir(targetRefDir);
   for(const [name,content] of references)await writeFile(join(targetRefDir,name),content,{flag:'wx',mode:0o644});
  }
 }
 return target;
}

const ruleId='work-bundle-gui-presentation' as const;
const ruleName=`${ruleId}.md`;
// Compiled scripts live under lib/scripts; source scripts live under scripts.
const ruleSource=join(resolve(dirname(fileURLToPath(import.meta.url)),'..'),'rules');
type RuleEffect='unchanged'|'installed'|'replaced';
export type RuleInstallResult={ok:boolean;rule_effect:RuleEffect;index_effect:'unchanged'|'registered'|'failed';reason?:string;message?:string;migration_command?:string;path?:string};
export type RuleInstallOptions={replace?:typeof ruleId;ruleSourceRoot?:string};
class RuleRefusalError extends Error{
 readonly code:string;
 readonly detail?:string;
 readonly migrationCommand?:string;
 constructor(code:string,detail?:string,migrationCommand?:string){super(code);this.code=code;this.detail=detail;this.migrationCommand=migrationCommand;}
}
function refusal(reason:string,detail?:string,migrationCommand?:string):never{throw new RuleRefusalError(reason,detail,migrationCommand)}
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
function parseNativePayload(stdout:string,stderr:string):Record<string,unknown>|null{
 for(const raw of [stdout,stderr]){
  const trimmed=raw.trim();
  if(!trimmed)continue;
  try{const parsed=JSON.parse(trimmed);if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))return parsed as Record<string,unknown>}catch{/* fallback to yaml */}
  try{const parsed=parse(trimmed);if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))return parsed as Record<string,unknown>}catch{/* ignore */}
 }
 return null;
}
async function nativeRules(toolkit:string,command:'create-rules'|'validate-rules',root:string,global=false,migrationCommandHint?:string){
 let stdout='',stderr='',failed=false;
 try{
  const result=await new Promise<{stdout:string;stderr:string}>((resolveResult,reject)=>childProcess.execFile('uv',['run','--python',pythonVersion(),'--script',join(toolkit,'scripts/wb.py'),command,...(global?['--scope','global']:[root])],{cwd:toolkit,maxBuffer:1048576,timeout:30000,env:{...process.env,WB_WORK_BUNDLE_ROOT:toolkit}},(error,out,err)=>error?reject({error,stdout:typeof out==='string'?out:String(out??''),stderr:typeof err==='string'?err:String(err??'')}):resolveResult({stdout:typeof out==='string'?out:String(out??''),stderr:typeof err==='string'?err:String(err??'')})));
  stdout=result.stdout;stderr=result.stderr;
 }catch(caught){
  failed=true;
  if(caught&&typeof caught==='object'){
   stdout=typeof (caught as {stdout?:unknown}).stdout==='string'?(caught as {stdout:string}).stdout:'';
   stderr=typeof (caught as {stderr?:unknown}).stderr==='string'?(caught as {stderr:string}).stderr:'';
  }
 }
 const payload=parseNativePayload(stdout,stderr);
 if(payload?.failure_code==='WB_RULES_LEGACY_MIGRATION_REQUIRED'){
  const cmd=migrationCommandHint||(typeof payload.migration_command==='string'&&payload.migration_command.trim()?payload.migration_command.trim():'wb.py migrate-rules --scope global --apply');
  refusal('RULE_LEGACY_MIGRATION_REQUIRED',`Existing rules store contains unmigrated legacy enforcement values (must/should). Migrate the store before installing by running: ${cmd}`,cmd);
 }
 if(failed||payload?.status!=='passed')refusal('RULE_NATIVE_FAILED');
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
  if(header?.id!==ruleId||header.load!=='conditional'||header.enforcement!=='mandatory'||!Array.isArray(header.requires)||header.requires.length!==0)refusal('RULE_SOURCE_INVALID');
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
  const migrationCmd=global?'wb.py migrate-rules --scope global --apply':`wb.py migrate-rules --scope global --config-root ${configRoot} --apply`;
  await nativeRules(toolkit,'create-rules',stagedRules,false,migrationCmd);await nativeRules(toolkit,'validate-rules',stagedRules);
  const staged=await snapshot(stagedRules),stagedEntries=indexEntries(staged.get('index.yaml')!);
  if(existingEntries.some(entry=>entry.id!==ruleId&&!stagedEntries.some(candidate=>isDeepStrictEqual(candidate,entry)))||[...original].some(([path,contents])=>path!=='index.yaml'&&path!==ruleName&&staged.get(path)!==contents))refusal('RULE_PRESERVATION_FAILED');
  if(!(sameFiles(original,present?await snapshot(rulesRoot):new Map()))||!sameFiles(sourceFiles,await snapshot(sourceRoot)))refusal('RULE_STORE_CHANGED');
  if(!present)await mkdir(rulesRoot,{mode:0o755});
  await safePath(rulesRoot,'directory',true);
  if(existing===undefined){await writeFile(target,text,{flag:'wx',mode:0o644});effect='installed'}else{
   const temporary=join(rulesRoot,`.${ruleId}-${randomUUID()}.tmp`);
   try{await writeFile(temporary,text,{flag:'wx',mode:0o644});await rename(temporary,target);effect='replaced'}finally{await rm(temporary,{force:true})}
  }
  await nativeRules(toolkit,'create-rules',rulesRoot,global,migrationCmd);
  await nativeRules(toolkit,'validate-rules',rulesRoot,global);
  const final=await snapshot(rulesRoot);
  if(!sameFiles(staged,final))refusal('RULE_PRESERVATION_FAILED');
  return {ok:true,rule_effect:effect,index_effect:'registered',path:target};
 }catch(error){
  const code=error instanceof RuleRefusalError?error.code:error instanceof Error?error.message:'';
  const reason=code.startsWith('RULE_')||code==='INVALID_RULE_INSTALL'?code:'RULE_INSTALL_UNAVAILABLE';
  return {ok:false,rule_effect:effect,index_effect:effect==='unchanged'?'unchanged':'failed',reason,...(error instanceof RuleRefusalError&&error.detail?{message:error.detail}:{}),...(error instanceof RuleRefusalError&&error.migrationCommand?{migration_command:error.migrationCommand}:{}),...(target?{path:target}:{})};
 }finally{if(stage)await rm(stage,{recursive:true,force:true})}
}

export type McpGrant='--grant-local-read'|'--grant-local-start'|'--grant-local-present'|'--grant-local-auto-present';
export const DEFAULT_MCP_GRANTS:readonly McpGrant[]=['--grant-local-read','--grant-local-start','--grant-local-present','--grant-local-auto-present'];
export type McpServerConfig={command:string;args:string[];env?:Record<string,string>};
export type McpInstallOptions={
 host:'antigravity';
 packageRoot:string;
 nodeExecutable?:string;
 mcpConfigPath?:string;
 configRoot?:string;
 grants?:readonly McpGrant[];
 replace?:'wb_gui';
 dryRun?:boolean;
};
export type McpInstallResult={ok:boolean;status:'planned'|'changed'|'unchanged'|'failed';path?:string;server?:McpServerConfig;reason?:string};
function isPlainRecord(value:unknown):value is Record<string,unknown>{return value!==null&&typeof value==='object'&&!Array.isArray(value)}
export async function installMcp(options:McpInstallOptions):Promise<McpInstallResult>{
 const configPath=options.mcpConfigPath??join(homedir(),'.gemini','config','mcp_config.json');
 const nodeExecutable=options.nodeExecutable??process.execPath;
 try{
  if(options.host!=='antigravity'||!isAbsolute(options.packageRoot)||!isAbsolute(nodeExecutable)||!isAbsolute(configPath)||(options.configRoot!==undefined&&!isAbsolute(options.configRoot))||(options.replace!==undefined&&options.replace!=='wb_gui'))refusal('INVALID_MCP_INSTALL');
  const grantSet=new Set(options.grants??DEFAULT_MCP_GRANTS);
  if(!grantSet.has('--grant-local-read'))refusal('INVALID_MCP_INSTALL');
  if(grantSet.has('--grant-local-auto-present')&&!grantSet.has('--grant-local-present'))refusal('INVALID_MCP_INSTALL');
  const orderedGrants=(['--grant-local-read','--grant-local-start','--grant-local-present','--grant-local-auto-present'] as const).filter(grant=>grantSet.has(grant));
  if(orderedGrants.length!==grantSet.size)refusal('INVALID_MCP_INSTALL');
  const packageRoot=resolve(options.packageRoot);
  await safePath(packageRoot,'directory');
  const mcpEntry=join(packageRoot,'lib','server','mcp.js');
  await safePath(mcpEntry,'file');
  await rejectLinks(configPath);
  if(options.configRoot!==undefined)await safePath(options.configRoot,'directory');
  const server:McpServerConfig={
   command:nodeExecutable,
   args:[mcpEntry,'--host',options.host,...orderedGrants],
   ...(options.configRoot!==undefined?{env:{WB_GUI_CONFIG_ROOT:options.configRoot}}:{}),
  };
  let rootConfig:Record<string,unknown>={};
  let mode:number|undefined;
  if(await exists(configPath)){
   const raw=await safeRead(configPath);
   mode=(await lstat(configPath)).mode&0o777;
   if(raw.trim()!==''){
    let parsed:unknown;
    try{parsed=JSON.parse(raw)}catch{refusal('MCP_CONFIG_INVALID')}
    if(!isPlainRecord(parsed))refusal('MCP_CONFIG_INVALID');
    rootConfig=parsed;
   }
  }
  const existingServers=rootConfig.mcpServers;
  if(existingServers!==undefined&&!isPlainRecord(existingServers))refusal('MCP_CONFIG_INVALID');
  const servers=isPlainRecord(existingServers)?existingServers:{};
  const current=servers.wb_gui;
  if(current!==undefined){
   if(isPlainRecord(current)&&current.disabled!==true&&current.command===server.command&&isDeepStrictEqual(current.args,server.args)&&isDeepStrictEqual(current.env,server.env)){
    return {ok:true,status:'unchanged',path:configPath,server};
   }
   if(options.replace!=='wb_gui')refusal('MCP_DESTINATION_CONFLICT');
  }
  if(options.dryRun)return {ok:true,status:'planned',path:configPath,server};
  await mkdir(dirname(configPath),{recursive:true});
  await safePath(dirname(configPath),'directory',true);
  if(await exists(configPath))await safePath(configPath,'file',true);
  const nextConfig={...rootConfig,mcpServers:{...servers,wb_gui:server}};
  const temporary=join(dirname(configPath),`.mcp_config-${randomUUID()}.tmp`);
  try{
   await writeFile(temporary,`${JSON.stringify(nextConfig,null,2)}\n`,{flag:'wx',mode:mode??0o600});
   await rename(temporary,configPath);
  }finally{await rm(temporary,{force:true})}
  return {ok:true,status:'changed',path:configPath,server};
 }catch(error){
  const message=error instanceof Error?error.message:'';
  return {ok:false,status:'failed',reason:message.startsWith('MCP_')||message.startsWith('RULE_')||message==='INVALID_MCP_INSTALL'?message:'MCP_INSTALL_UNAVAILABLE',path:configPath};
 }
}

async function cli(){
 const args=process.argv.slice(2),seen=new Set<string>();
 let registry=join(homedir(),'.agents/skills'),mode:'copy'|'link'='copy',configRoot=join(homedir(),'.work-bundle'),replace:typeof ruleId|undefined,replaceSkill=false;
 const rule=args.includes('--install-rule'),mcp=args.includes('--install-mcp');
 if(rule&&mcp){console.log(JSON.stringify({ok:false,status:'failed',reason:'INVALID_MCP_INSTALL'}));process.exitCode=1;return}
 try{
  if(mcp){
   let host:'antigravity'|undefined,packageRoot:string|undefined,nodeExecutable:string|undefined,mcpConfigPath:string|undefined,mcpConfigRoot:string|undefined,replaceMcp:'wb_gui'|undefined,dryRun=false;
   const grants:McpGrant[]=[];
   for(let i=0;i<args.length;i++){
    const key=args[i];if(seen.has(key))refusal('INVALID_MCP_INSTALL');seen.add(key);
    if(key==='--install-mcp')continue;
    if(key==='--dry-run'){dryRun=true;continue}
    if(key==='--grant-local-read'||key==='--grant-local-start'||key==='--grant-local-present'||key==='--grant-local-auto-present'){grants.push(key);continue}
    const allowed=['--host','--package-root','--node','--mcp-config','--config-root','--replace-mcp'];
    if(!allowed.includes(key)||!args[i+1]||args[i+1].startsWith('--'))refusal('INVALID_MCP_INSTALL');
    const value=args[++i];
    if(key==='--host'){if(value!=='antigravity')refusal('INVALID_MCP_INSTALL');host=value}
    else if(key==='--package-root')packageRoot=value;
    else if(key==='--node')nodeExecutable=value;
    else if(key==='--mcp-config')mcpConfigPath=value;
    else if(key==='--config-root')mcpConfigRoot=value;
    else{if(value!=='wb_gui')refusal('INVALID_MCP_INSTALL');replaceMcp=value}
   }
   if(!host||!packageRoot)refusal('INVALID_MCP_INSTALL');
   const result=await installMcp({host,packageRoot,nodeExecutable,mcpConfigPath,configRoot:mcpConfigRoot,grants:grants.length>0?grants:DEFAULT_MCP_GRANTS,replace:replaceMcp,dryRun});
   console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1;
   return;
  }
  for(let i=0;i<args.length;i++){
   const key=args[i];if(seen.has(key))refusal(rule?'INVALID_RULE_INSTALL':'INVALID_SKILL_INSTALL');seen.add(key);
   if(key==='--install-rule')continue;
   const allowed=rule?['--config-root','--replace-rule']:['--registry','--mode','--replace-skill'];
   if(!allowed.includes(key)||!args[i+1]||args[i+1].startsWith('--'))refusal(rule?'INVALID_RULE_INSTALL':'INVALID_SKILL_INSTALL');
   const value=args[++i];
   if(key==='--registry')registry=value;else if(key==='--mode'){if(value!=='copy'&&value!=='link')refusal('INVALID_SKILL_INSTALL');mode=value}else if(key==='--replace-skill'){if(value!=='work-bundle-gui')refusal('INVALID_SKILL_INSTALL');replaceSkill=true}else if(key==='--config-root')configRoot=value;else{if(value!==ruleId)refusal('INVALID_RULE_INSTALL');replace=value}
  }
  if(rule){const result=await installRule(configRoot,{replace});console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1}else{await installSkill(registry,mode,source,replaceSkill);console.log('SKILL_INSTALLED')}
 }catch(error){if(rule){console.log(JSON.stringify({ok:false,rule_effect:'unchanged',index_effect:'unchanged',reason:'INVALID_RULE_INSTALL'}));process.exitCode=1}else if(mcp){console.log(JSON.stringify({ok:false,status:'failed',reason:'INVALID_MCP_INSTALL'}));process.exitCode=1}else throw error}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))void cli().catch(e=>{console.error(e instanceof Error&&['INVALID_SKILL_INSTALL','SKILL_DESTINATION_EXISTS','SKILL_PATH_UNAVAILABLE','SKILL_SOURCE_UNAVAILABLE'].includes(e.message)?e.message:'SKILL_INSTALL_UNAVAILABLE');process.exitCode=1});
