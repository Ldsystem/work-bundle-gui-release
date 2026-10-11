import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { realpathSync } from 'node:fs';
import { assertSafeFile, validateRelative, type ProjectFile } from './safe-read.ts';
import type { GitHistory, GitRevision, GitDiff } from '../shared/contracts.ts';
const exec=promisify(execFile);
const sha=/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const LIMIT=2*1024*1024;
export function gitEnvironment():NodeJS.ProcessEnv {
 // Repository/config/trace overrides from the launching shell must not redirect
 // a bound member. Git still discovers the member's own .git/worktree metadata.
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_')));
 return {...env,GIT_OPTIONAL_LOCKS:'0',GIT_CONFIG_NOSYSTEM:'1'};
}
async function run(file:ProjectFile,args:string[]):Promise<string> {
 const env=gitEnvironment();
 return (await exec('git',['--no-optional-locks','--literal-pathspecs','-c','core.fsmonitor=false','-C',file.root,...args],{env,timeout:5000,maxBuffer:LIMIT+65536})).stdout;
}
async function admit(file:ProjectFile):Promise<void> {
 // No Git process runs for excluded current or historical paths.
 validateRelative(file.path);assertSafeFile(file.root,file.path);
 if(!file.repositoryId||realpathSync((await run(file,['rev-parse','--show-toplevel'])).trim())!==realpathSync(file.root))throw new Error('HISTORY_UNAVAILABLE');
}
async function resolveCommit(file:ProjectFile,input:string):Promise<string> {
 if(!sha.test(input))throw new Error('HISTORY_UNAVAILABLE');
 const resolved=(await run(file,['rev-parse','--verify',input+'^{commit}'])).trim();
 if(resolved!==input)throw new Error('HISTORY_UNAVAILABLE');
 // Detached exact identities are admitted only when reachable from a repository ref.
 const refs=(await run(file,['for-each-ref','--contains='+resolved,'--format=%(refname)'])).trim();
 const head=(await run(file,['rev-parse','HEAD'])).trim();
 if(!refs&&head!==resolved)throw new Error('HISTORY_UNAVAILABLE');
 return resolved;
}
async function blob(file:ProjectFile,commit:string):Promise<string> {
 validateRelative(file.path);
 const entry=(await run(file,['ls-tree','-z',commit,'--',file.path])).split('\0').filter(Boolean);
 if(entry.length!==1)throw new Error('HISTORY_UNAVAILABLE');
 const match=/^(100644|100755) blob ([a-f0-9]+)\t([\s\S]+)$/.exec(entry[0]);
 if(!match||match[3]!==file.path)throw new Error('HISTORY_UNAVAILABLE');
 const size=Number((await run(file,['cat-file','-s',match[2]])).trim());
 if(!Number.isSafeInteger(size)||size<0||size>LIMIT)throw new Error('HISTORY_UNAVAILABLE');
 const text=await run(file,['cat-file','blob',match[2]]);
 if(text.includes('\0')||Buffer.byteLength(text)>LIMIT)throw new Error('HISTORY_UNAVAILABLE');
 return text;
}
export async function readHistory(file:ProjectFile):Promise<GitHistory> {
 const base={repositoryId:file.repositoryId,path:file.path};
 try {await admit(file);const out=await run(file,['log','-30','--format=%H%x00%cI%x00%s','--',file.path]);
 const commits=out.trim().split('\n').filter(Boolean).flatMap(line=>{const [id,date,subject]=line.split('\0');return sha.test(id)&&Number.isFinite(Date.parse(date))&&typeof subject==='string'?[{id,date,subject}]:[]});
 return commits.length?{...base,state:'available',commits}:{...base,state:'unavailable',reason:'No retained history for this admitted file',commits:[]};
 }catch{return {...base,state:'unavailable',reason:'File history unavailable or excluded',commits:[]}}
}
export async function readRevision(file:ProjectFile,input:string):Promise<GitRevision> {
 const base={repositoryId:file.repositoryId,path:file.path};
 try {await admit(file);const commit=await resolveCommit(file,input);return {...base,state:'available',commit,text:await blob(file,commit)}}
 catch{return {...base,state:'unavailable',reason:'Revision unavailable or excluded',commit:null,text:null}}
}
export async function readDiff(file:ProjectFile,from:string,to:string):Promise<GitDiff> {
 const base={repositoryId:file.repositoryId,path:file.path};
 try {await admit(file);const originalCommit=await resolveCommit(file,from),modifiedCommit=await resolveCommit(file,to);
 // Read only this exact path at both identities. Never follow a rename into a
 // protected filename or invoke Git external diff/textconv/filter programs.
 const [original,modified]=await Promise.all([blob(file,originalCommit),blob(file,modifiedCommit)]);
 return {...base,state:'available',from:originalCommit,to:modifiedCommit,original,modified};
 }catch{return {...base,state:'unavailable',reason:'Diff unavailable or excluded',from:null,to:null,original:null,modified:null}}
}
