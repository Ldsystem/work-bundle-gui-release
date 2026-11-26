import {pythonVersion} from '../server/toolchain.ts';
import { constants } from 'node:fs';
import { lstat,open,mkdir,writeFile,symlink,realpath,readdir,readFile,mkdtemp,rm,rename }  from 'node:fs/promises';
import { homedir,tmpdir } from 'node:os';
import { dirname,join,resolve,isAbsolute,relative,basename } from 'node:path';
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
export async function installSkill(registry:string,mode:'copy'|'link'='copy',skillSource=source,replace=false):Promise<string>{
 if(!isAbsolute(registry)||!['copy','link'].includes(mode)||(replace&&mode!=='copy'))throw new Error('INVALID_SKILL_INSTALL');
 await rejectLinks(skillSource);await rejectLinks(registry);
 const dir=await lstat(skillSource);if(!dir.isDirectory())throw new Error('SKILL_SOURCE_UNAVAILABLE');
 const path=join(skillSource,'SKILL.md'),fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);let text:string;try{const stat=await fd.stat();if(!stat.isFile()||stat.size>65536)throw new Error('SKILL_SOURCE_UNAVAILABLE');text=await fd.readFile('utf8')}finally{await fd.close()}
 const match=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);const header=match?parse(match[1]):null;if(header?.name!=='work-bundle-gui'||typeof header.description!=='string'||!header.description.trim())throw new Error('SKILL_SOURCE_UNAVAILABLE');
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
  const temporary=join(target,`.SKILL-${randomUUID()}.tmp`);
  try{await writeFile(temporary,text,{flag:'wx',mode:0o644});await rename(temporary,join(target,'SKILL.md'))}finally{await rm(temporary,{force:true})}
 }else{await mkdir(target);await writeFile(join(target,'SKILL.md'),text,{flag:'wx'})}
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

export type McpGrant='--grant-local-read'|'--grant-local-start'|'--grant-local-present'|'--grant-local-auto-present';
export type McpServerConfig={command:string;args:string[];env?:Record<string,string>};
export type McpInstallOptions={
 host:'antigravity';
 packageRoot:string;
 nodeExecutable?:string;
 mcpConfigPath?:string;
 configRoot?:string;
 grants:readonly McpGrant[];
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
  const grantSet=new Set(options.grants);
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
   args:[mcpEntry,...orderedGrants],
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

export type AntigravityPluginExportOptions={
 targetDir:string;
 packageRoot:string;
 nodeExecutable?:string;
 configRoot?:string;
 grants?:readonly McpGrant[];
 replace?:boolean;
};
export type AntigravityPluginExportResult={
 ok:boolean;
 status:'exported'|'replaced'|'unchanged'|'failed';
 path:string;
 files?:string[];
 grants?:McpGrant[];
 reason?:string;
};

const WORKBUNDLE_PLUGIN_SVG=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="WorkBundle GUI">
  <defs>
    <linearGradient id="wb-atlas-grad" x1="8" y1="8" x2="56" y2="56" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#06B6D4"/>
      <stop offset="100%" stop-color="#3B82F6"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="56" height="56" rx="14" fill="#0F172A" stroke="url(#wb-atlas-grad)" stroke-width="2.5"/>
  <path d="M18 22L32 14L46 22V42L32 50L18 42V22Z" fill="none" stroke="url(#wb-atlas-grad)" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M18 22L32 30L46 22M32 30V50" fill="none" stroke="#06B6D4" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="32" cy="14" r="3" fill="#06B6D4"/>
  <circle cx="18" cy="22" r="2.75" fill="#3B82F6"/>
  <circle cx="46" cy="22" r="2.75" fill="#3B82F6"/>
  <circle cx="32" cy="30" r="3" fill="#E0F2FE"/>
  <circle cx="32" cy="50" r="2.75" fill="#06B6D4"/>
</svg>
`;

function orderGrants(grants:readonly McpGrant[],invalidCode:string):McpGrant[]{
 const grantSet=new Set(grants);
 if(!grantSet.has('--grant-local-read'))refusal(invalidCode);
 if(grantSet.has('--grant-local-auto-present')&&!grantSet.has('--grant-local-present'))refusal(invalidCode);
 const ordered=(['--grant-local-read','--grant-local-start','--grant-local-present','--grant-local-auto-present'] as const).filter(grant=>grantSet.has(grant));
 if(ordered.length!==grantSet.size)refusal(invalidCode);
 return ordered;
}

async function assertSafeAncestors(targetPath:string,unsafeCode:string,requireWritableDeepest=false){
 const ancestors:string[]=[];
 for(let current=resolve(targetPath);;current=dirname(current)){
  ancestors.push(current);
  if(dirname(current)===current)break;
 }
 let deepestExisting:string|undefined;
 for(const current of ancestors.reverse()){
  try{
   const st=await lstat(current);
   if(st.isSymbolicLink()||!st.isDirectory())refusal(unsafeCode);
   if(process.platform!=='win32'&&(![0,process.getuid?.()].includes(st.uid)||((st.mode&0o022)!==0&&(st.mode&0o1000)===0)))refusal(unsafeCode);
   if(relative(resolve(current),await realpath(current))!=='')refusal(unsafeCode);
   deepestExisting=current;
  }catch(error){
   if((error as NodeJS.ErrnoException).code==='ENOENT')break;
   throw error;
  }
 }
 if(requireWritableDeepest&&deepestExisting){
  const st=await lstat(deepestExisting);
  if(process.platform!=='win32'&&st.uid!==process.getuid?.())refusal(unsafeCode);
  if((st.mode&0o200)===0)refusal(unsafeCode);
 }
}

async function safePluginPath(path:string,kind:'file'|'directory',writable=false){
 try{
  await safePath(path,kind,writable);
 }catch(error){
  const code=error instanceof Error?error.message:'';
  if(code==='SKILL_PATH_UNAVAILABLE'||code==='RULE_PATH_UNSAFE')refusal('PLUGIN_PATH_UNSAFE');
  if(code==='RULE_PATH_NOT_WRITABLE')refusal('PLUGIN_PATH_UNSAFE');
  throw error;
 }
}

async function safePluginRead(path:string,missingCode='PLUGIN_SOURCE_UNAVAILABLE'){
 if(!await exists(path))refusal(missingCode);
 try{
  return await safeRead(path);
 }catch(error){
  const code=error instanceof Error?error.message:'';
  if(code==='SKILL_PATH_UNAVAILABLE'||code==='RULE_PATH_UNSAFE')refusal('PLUGIN_PATH_UNSAFE');
  throw error;
 }
}

async function writeAtomicFile(destPath:string,content:string,mode:number){
 const temporary=join(dirname(destPath),`.${basename(destPath)}-${randomUUID()}.tmp`);
 try{
  await writeFile(temporary,content,{flag:'wx',mode});
  await rename(temporary,destPath);
 }finally{
  await rm(temporary,{force:true});
 }
}

function buildPluginReadme(orderedGrants:readonly McpGrant[],configRoot?:string):string{
 return `# WorkBundle GUI Antigravity Plugin

Local authenticated WorkBundle GUI plugin bundle containing:
- \`plugin.json\`: Antigravity plugin manifest
- \`mcp_config.json\`: stdio MCP server (\`wb_gui\`) with grants: \`${orderedGrants.join(' ')}\`${configRoot?`\n- \`WB_GUI_CONFIG_ROOT\`: \`${configRoot}\``:''}
- \`hooks.json\` + \`remind-presentation.mjs\`: single-shot \`Stop\` hook recommending \`wb_gui_open_presentation_pane\` (or \`wb_gui_present\` with \`channelMode: "pane"\`)
- \`skills/work-bundle-gui/SKILL.md\`: companion usage & safety guidance
- \`assets/logo.svg\`: WorkBundle GUI emblem

## Manual Install / Enable

1. Copy or export this directory to \`~/.gemini/config/plugins/work-bundle-gui\` (or workspace \`.agents/plugins/work-bundle-gui\`).
2. Enable **WorkBundle GUI** in Antigravity Plugins Manager and reconnect MCP servers.
3. Optional opt-in grants (\`--grant-local-start\`, \`--grant-local-auto-present\`) are disabled by default; re-export with explicit flags and \`--replace-plugin\` only if desired.
`;
}

export async function exportAntigravityPlugin(options:AntigravityPluginExportOptions):Promise<AntigravityPluginExportResult>{
 const nodeExecutable=options.nodeExecutable??process.execPath;
 const targetPath=options.targetDir;
 try{
  if(!isAbsolute(targetPath)||!isAbsolute(options.packageRoot)||!isAbsolute(nodeExecutable)||(options.configRoot!==undefined&&!isAbsolute(options.configRoot))||(options.replace!==undefined&&typeof options.replace!=='boolean'))refusal('INVALID_PLUGIN_EXPORT');
  const requestedGrants=options.grants??(['--grant-local-read','--grant-local-present'] as const);
  const orderedGrants=orderGrants(requestedGrants,'INVALID_PLUGIN_EXPORT');
  const packageRoot=resolve(options.packageRoot);
  await safePluginPath(packageRoot,'directory');
  const mcpEntry=join(packageRoot,'lib','server','mcp.js');
  await safePluginPath(mcpEntry,'file');
  if(options.configRoot!==undefined)await safePluginPath(options.configRoot,'directory');

  const skillCandidate=join(packageRoot,'skills','work-bundle-gui','SKILL.md');
  const builtSkillCandidate=join(packageRoot,'lib','skills','work-bundle-gui','SKILL.md');
  const skillPath=await exists(skillCandidate)?skillCandidate:builtSkillCandidate;
  const skillText=await safePluginRead(skillPath,'PLUGIN_SOURCE_UNAVAILABLE');
  const skillMatch=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(skillText);
  const skillHeader=skillMatch?parse(skillMatch[1]):null;
  if(Buffer.byteLength(skillText,'utf8')>65536||skillHeader?.name!=='work-bundle-gui'||typeof skillHeader.description!=='string'||!skillHeader.description.trim())refusal('PLUGIN_SOURCE_UNAVAILABLE');

  const hookSourcePath=join(packageRoot,'hooks','antigravity','remind-presentation.mjs');
  const hookScriptText=await safePluginRead(hookSourcePath,'PLUGIN_SOURCE_UNAVAILABLE');

  const targetDir=resolve(targetPath);
  await assertSafeAncestors(targetDir,'PLUGIN_PATH_UNSAFE',true);

  const targetExisted=await exists(targetDir);
  if(targetExisted){
   const st=await lstat(targetDir);
   if(st.isSymbolicLink()||!st.isDirectory())refusal('PLUGIN_PATH_UNSAFE');
   await safePluginPath(targetDir,'directory',true);
   if(!options.replace)refusal('PLUGIN_DESTINATION_EXISTS');
   for(const subdir of ['assets','skills',join('skills','work-bundle-gui')]){
    const subPath=join(targetDir,subdir);
    if(await exists(subPath))await safePluginPath(subPath,'directory',true);
   }
  }

  const hookNode=/\s/.test(nodeExecutable)?JSON.stringify(nodeExecutable):nodeExecutable;
  const pluginManifest={
   name:'work-bundle-gui',
   displayName:'WorkBundle GUI',
   version:'0.1.0',
   description:'Local authenticated WorkBundle GUI console, MCP tools, SEP-1865 presentation pane, and milestone presentation hook.',
   logo:'assets/logo.svg',
   category:'Developer Tools',
   keywords:['work-bundle','work-bundle-gui','mcp','mcp-app','orchestration','specifications','plans','flows'],
   mcpServers:'./mcp_config.json',
   hooks:'./hooks.json',
   skills:'./skills',
   suggestedPrompts:[
    'Open the WorkBundle presentation pane for my active workspace.',
    'Show the current specification lifecycle and open questions in WorkBundle GUI.',
    'Present the active plan timeline and semantic flow in WorkBundle GUI.',
   ],
  };
  const mcpServer:McpServerConfig={
   command:nodeExecutable,
   args:[mcpEntry,...orderedGrants],
   ...(options.configRoot!==undefined?{env:{WB_GUI_CONFIG_ROOT:options.configRoot}}:{}),
  };
  const mcpConfig={mcpServers:{wb_gui:mcpServer}};
  const hooksConfig={
   'work-bundle-gui-presentation':{
    enabled:true,
    Stop:[{type:'command',command:`${hookNode} ./remind-presentation.mjs`,timeout:5}],
   },
  };

  const outputs:Array<{relPath:string;content:string;mode:number}>=[
   {relPath:'plugin.json',content:`${JSON.stringify(pluginManifest,null,2)}\n`,mode:0o644},
   {relPath:'mcp_config.json',content:`${JSON.stringify(mcpConfig,null,2)}\n`,mode:0o600},
   {relPath:'hooks.json',content:`${JSON.stringify(hooksConfig,null,2)}\n`,mode:0o644},
   {relPath:'remind-presentation.mjs',content:hookScriptText,mode:0o755},
   {relPath:'skills/work-bundle-gui/SKILL.md',content:skillText,mode:0o644},
   {relPath:'assets/logo.svg',content:WORKBUNDLE_PLUGIN_SVG,mode:0o644},
   {relPath:'README.md',content:buildPluginReadme(orderedGrants,options.configRoot),mode:0o644},
  ];

  const existingContents=new Map<string,string>();
  if(targetExisted){
   for(const item of outputs){
    const destPath=join(targetDir,item.relPath);
    if(await exists(destPath)){
     await safePluginPath(destPath,'file',true);
     existingContents.set(item.relPath,await safePluginRead(destPath,'PLUGIN_PATH_UNSAFE'));
    }
   }
  }

  if(!targetExisted){
   await mkdir(targetDir,{recursive:true,mode:0o755});
   await safePluginPath(targetDir,'directory',true);
  }
  await mkdir(join(targetDir,'assets'),{recursive:true,mode:0o755});
  await safePluginPath(join(targetDir,'assets'),'directory',true);
  await mkdir(join(targetDir,'skills','work-bundle-gui'),{recursive:true,mode:0o755});
  await safePluginPath(join(targetDir,'skills'),'directory',true);
  await safePluginPath(join(targetDir,'skills','work-bundle-gui'),'directory',true);

  let anyChanged=false;
  for(const item of outputs){
   const destPath=join(targetDir,item.relPath);
   if(existingContents.get(item.relPath)===item.content)continue;
   anyChanged=true;
   await writeAtomicFile(destPath,item.content,item.mode);
  }

  return {
   ok:true,
   status:targetExisted?(anyChanged?'replaced':'unchanged'):'exported',
   path:targetDir,
   files:outputs.map(item=>item.relPath),
   grants:orderedGrants,
  };
 }catch(error){
  const message=error instanceof Error?error.message:'';
  return {
   ok:false,
   status:'failed',
   path:targetPath,
   reason:message.startsWith('PLUGIN_')||message==='INVALID_PLUGIN_EXPORT'?message:'PLUGIN_EXPORT_UNAVAILABLE',
  };
 }
}

async function cli(){
 const args=process.argv.slice(2),seen=new Set<string>();
 let registry=join(homedir(),'.agents/skills'),mode:'copy'|'link'='copy',configRoot=join(homedir(),'.work-bundle'),replace:typeof ruleId|undefined,replaceSkill=false;
 const rule=args.includes('--install-rule'),mcp=args.includes('--install-mcp'),plugin=args.includes('--export-antigravity-plugin');
 if([rule,mcp,plugin].filter(Boolean).length>1){console.log(JSON.stringify({ok:false,status:'failed',reason:plugin?'INVALID_PLUGIN_EXPORT':'INVALID_MCP_INSTALL'}));process.exitCode=1;return}
 try{
  if(plugin){
   let targetDir:string|undefined,packageRoot:string|undefined,nodeExecutable:string|undefined,pluginConfigRoot:string|undefined,replacePlugin=false;
   const grants:McpGrant[]=[];
   for(let i=0;i<args.length;i++){
    const key=args[i];if(seen.has(key))refusal('INVALID_PLUGIN_EXPORT');seen.add(key);
    if(key==='--export-antigravity-plugin')continue;
    if(key==='--replace-plugin'){replacePlugin=true;continue}
    if(key==='--grant-local-read'||key==='--grant-local-start'||key==='--grant-local-present'||key==='--grant-local-auto-present'){grants.push(key);continue}
    const allowed=['--target-dir','--package-root','--node','--config-root'];
    if(!allowed.includes(key)||!args[i+1]||args[i+1].startsWith('--'))refusal('INVALID_PLUGIN_EXPORT');
    const value=args[++i];
    if(key==='--target-dir')targetDir=value;
    else if(key==='--package-root')packageRoot=value;
    else if(key==='--node')nodeExecutable=value;
    else pluginConfigRoot=value;
   }
   if(!targetDir||!packageRoot)refusal('INVALID_PLUGIN_EXPORT');
   const result=await exportAntigravityPlugin({
    targetDir,
    packageRoot,
    nodeExecutable,
    configRoot:pluginConfigRoot,
    ...(grants.length>0?{grants}:{}),
    ...(replacePlugin?{replace:true}:{}),
   });
   console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1;
   return;
  }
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
   const result=await installMcp({host,packageRoot,nodeExecutable,mcpConfigPath,configRoot:mcpConfigRoot,grants,replace:replaceMcp,dryRun});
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
 }catch(error){if(rule){console.log(JSON.stringify({ok:false,rule_effect:'unchanged',index_effect:'unchanged',reason:'INVALID_RULE_INSTALL'}));process.exitCode=1}else if(mcp){console.log(JSON.stringify({ok:false,status:'failed',reason:'INVALID_MCP_INSTALL'}));process.exitCode=1}else if(plugin){console.log(JSON.stringify({ok:false,status:'failed',path:'',reason:'INVALID_PLUGIN_EXPORT'}));process.exitCode=1}else throw error}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))void cli().catch(e=>{console.error(e instanceof Error&&['INVALID_SKILL_INSTALL','SKILL_DESTINATION_EXISTS','SKILL_PATH_UNAVAILABLE','SKILL_SOURCE_UNAVAILABLE'].includes(e.message)?e.message:'SKILL_INSTALL_UNAVAILABLE');process.exitCode=1});
