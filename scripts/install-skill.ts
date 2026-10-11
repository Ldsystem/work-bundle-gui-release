import { constants } from 'node:fs';
import { lstat,open,mkdir,writeFile,symlink,realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname,join,resolve,isAbsolute,parse as parsePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
const source=join(resolve(dirname(fileURLToPath(import.meta.url)),'..'),'skills/work-bundle-gui');
async function rejectLinks(path:string){const absolute=resolve(path),root=parsePath(absolute).root;let current=root;for(const part of absolute.slice(root.length).split('/').filter(Boolean)){current=join(current,part);try{if((await lstat(current)).isSymbolicLink())throw new Error('SKILL_PATH_UNAVAILABLE')}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')break;throw e}}}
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
async function cli(){let registry=join(homedir(),'.agents/skills'),mode:'copy'|'link'='copy';const seen=new Set<string>();const args=process.argv.slice(2);for(let i=0;i<args.length;i++){const key=args[i];if(seen.has(key)||!['--registry','--mode'].includes(key)||!args[i+1])throw new Error('INVALID_SKILL_INSTALL');seen.add(key);const value=args[++i];if(key==='--registry')registry=value;else if(value==='copy'||value==='link')mode=value;else throw new Error('INVALID_SKILL_INSTALL')}await installSkill(registry,mode);console.log('SKILL_INSTALLED')}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))void cli().catch(e=>{console.error(e instanceof Error&&['INVALID_SKILL_INSTALL','SKILL_DESTINATION_EXISTS','SKILL_PATH_UNAVAILABLE','SKILL_SOURCE_UNAVAILABLE'].includes(e.message)?e.message:'SKILL_INSTALL_UNAVAILABLE');process.exitCode=1});
