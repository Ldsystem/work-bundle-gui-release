import { TextDecoder } from 'node:util';
import { realpathSync } from 'node:fs';
import { assertSafeFile, validateRelative, historicalNoteMetadata, currentHistoricalNoteMetadata, type ProjectFile } from './safe-read.ts';
import { runRepositoryGit, observeGit, repositoryEnvironment } from './repository-git.ts';
import { readHistoricalNoteMetadata } from './repository-history.ts';
import type { GitHistory, GitRevision, GitDiff } from '../shared/contracts.ts';
const sha=/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const LIMIT=2*1024*1024;
export const gitEnvironment=repositoryEnvironment;
async function run(file:ProjectFile,args:string[]):Promise<string> {
 return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await runRepositoryGit(file.root,args,{maxBytes:LIMIT+65536}));
}
async function admit(file:ProjectFile):Promise<void> {
 // No Git process runs for excluded current or historical paths.
 validateRelative(file.path);assertSafeFile(file.root,file.path);
 currentHistoricalNoteMetadata(file.root,file.path);
 if(!file.repositoryId||realpathSync((await run(file,['rev-parse','--show-toplevel'])).trim())!==realpathSync(file.root))throw new Error('HISTORY_UNAVAILABLE');
}
async function resolveCommit(file:ProjectFile,input:string):Promise<string> {
 if(!sha.test(input))throw new Error('HISTORY_UNAVAILABLE');
 const resolved=(await run(file,['rev-parse','--verify',input+'^{commit}'])).trim();
 if(resolved!==input)throw new Error('HISTORY_UNAVAILABLE');
 const refs=(await run(file,['for-each-ref','--contains='+resolved,'--format=%(objectname)','refs/heads/','refs/tags/','refs/remotes/'])).trim();
 if(!refs){
  const observed=await observeGit(file.root,{includeStatus:false});let allowed=false;
  for(const checkout of observed.checkouts)if(checkout.identity&&checkout.presence.state==='known'&&checkout.presence.value==='present'&&checkout.tip.state==='known'&&checkout.tip.value){try{await run(file,['merge-base','--is-ancestor',resolved,checkout.tip.value]);allowed=true;break}catch{}}
  if(!allowed)throw new Error('HISTORY_UNAVAILABLE');
 }
 return resolved;
}
async function blob(file:ProjectFile,commit:string):Promise<string> {
 validateRelative(file.path);
 let tree=(await run(file,['rev-parse','--verify',commit+'^{tree}'])).trim(),oid='';const parts=file.path.split('/');
 for(let i=0;i<parts.length;i++){
  const rows=(await run(file,['ls-tree','-z',tree,'--',parts[i]])).split('\0').filter(Boolean),entry=rows.length===1?/^(\d{6}) (blob|tree|commit) ([a-f0-9]+)\t([\s\S]+)$/.exec(rows[0]):null;
  if(!entry||entry[4]!==parts[i]||!sha.test(entry[3]))throw new Error('HISTORY_UNAVAILABLE');
  if(i<parts.length-1){if(entry[1]!=='040000'||entry[2]!=='tree')throw new Error('HISTORY_UNAVAILABLE');tree=entry[3]}
  else{if(!['100644','100755'].includes(entry[1])||entry[2]!=='blob')throw new Error('HISTORY_UNAVAILABLE');oid=entry[3]}
 }
 const size=Number((await run(file,['cat-file','-s',oid])).trim());
 if(!Number.isSafeInteger(size)||size<0||size>LIMIT)throw new Error('HISTORY_UNAVAILABLE');
 await readHistoricalNoteMetadata(file.root,oid,file.path);
 const text=await run(file,['cat-file','blob',oid]);
 if(text.includes('\0')||Buffer.byteLength(text)>LIMIT)throw new Error('HISTORY_UNAVAILABLE');
 historicalNoteMetadata(text,file.path);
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
