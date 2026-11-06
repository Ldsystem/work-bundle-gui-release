import { createHash, randomBytes } from 'node:crypto';
import { TextDecoder } from 'node:util';
import { commitSchema, branchRefSchema, complete, type RepositoryQuery, type RepositoryLog, type CommitDetail, type RepositoryTree, type RepositoryBlob } from '../shared/repository.ts';
import { observeGit, runRepositoryGit, RepositoryReadError, type GitObservation, type RepositoryGitReadOptions } from './repository-git.ts';
import { validateComponents, validateRelative, historicalCounterpart, historicalNoteMetadata, historicalNotePath, currentHistoricalNoteMetadata } from './safe-read.ts';
import type { RepositoryContext, RepositoryMember } from './repository.ts';

const BLOB_LIMIT=2*1024*1024;
const hash=(parts:unknown[])=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const text=(buffer:Buffer)=>decoder.decode(buffer);
export class HistoryReadError extends Error {constructor(readonly code:'HISTORY_UNAVAILABLE'|'CONTENT_EXCLUDED'|'CONTENT_UNAVAILABLE'|'CURSOR_UNAVAILABLE'='HISTORY_UNAVAILABLE'){super(code)}}
type HistoryQuery=Exclude<RepositoryQuery,{operation:'summary'|'inventory'}>;
type Cursor={scope:string;offset:number;tips?:string[]};
interface Entry {mode:string;type:string;oid:string;name:string}
function entries(buffer:Buffer):Entry[]{
 const output=text(buffer);if(output&&!output.endsWith('\0'))throw new HistoryReadError();
 return output.split('\0').filter(Boolean).map(line=>{const m=/^(\d{6}) (blob|tree|commit) ([a-f0-9]+)\t([\s\S]+)$/.exec(line);if(!m||!commitSchema.safeParse(m[3]).success)throw new HistoryReadError();return {mode:m[1],type:m[2],oid:m[3],name:m[4]}});
}
function itemRoots(context:RepositoryContext,member:RepositoryMember,git:GitObservation,itemKey?:string):{tips:string[];tip:string|null}{
 const key=(value:unknown)=>hash([context.workspaceId,context.workspaceRoot,member.id,value]);
 const branch=itemKey?git.branches.find(branch=>key(branch.ref)===itemKey):undefined;
 const checkout=itemKey?git.checkouts.find(checkout=>key(checkout.registeredBranch??[key([checkout.path,checkout.identity?.gitDir??null])])===itemKey):undefined;
 if(itemKey&&!branch&&!checkout)throw new HistoryReadError();
 if(!branch&&checkout&&(!checkout.identity||checkout.tip.state!=='known'))throw new HistoryReadError();
 const tip=branch?.tip??(checkout?.identity&&checkout.tip.state==='known'?checkout.tip.value:null);
 const defaultRef='refs/heads/'+(member.defaultBranch??'').replace(/^refs\/heads\//,'');
 const defaultTip=branchRefSchema.safeParse(defaultRef).success?git.branches.find(branch=>branch.ref===defaultRef)?.tip:undefined;
 return {tip,tips:[...new Set([tip,defaultTip].filter((value):value is string=>!!value))]};
}
/** Internal selection admission shared with presentation. Observes only bound
 * identity, local branch refs, registered checkouts and their live HEADs. Never
 * reads status, toolkit attribution, commit logs, trees or content. */
export async function admitRepositoryHistorySelection(context:RepositoryContext,member:RepositoryMember,itemKey?:string,options:RepositoryGitReadOptions={}):Promise<{observation:GitObservation;tip:string|null;tips:string[]}>{
 if(member.admissionReason||!member.root||!member.expectedCommonDir)throw new RepositoryReadError(member.admissionReason??'REPOSITORY_UNAVAILABLE');
 const observation=await observeGit(member.root,{...options,expectedCommonDir:member.expectedCommonDir,includeStatus:false});
 if(observation.branchCoverage.state!=='complete'||observation.checkoutCoverage.state!=='complete')throw new HistoryReadError();
 return {observation,...itemRoots(context,member,observation,itemKey)};
}
export async function readHistoricalNoteMetadata(root:string,oid:string,path:string,options:RepositoryGitReadOptions={}):Promise<void>{
 if(!historicalNotePath(path))return;
 const prefix=await runRepositoryGit(root,['cat-file','blob',oid],{...options,maxBytes:BLOB_LIMIT,prefix:{maxBytes:32768,end(buffer){
  const value=buffer.toString('latin1');if(buffer.length>=5&&!/^---\r?\n/.test(value))return 5;
  const header=/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(value);return header?Buffer.byteLength(header[0],'latin1'):undefined;
 }}});
 historicalNoteMetadata(text(prefix),path);
}
/** Cursor records retain query positions, never admission decisions. Every call
 * re-resolves current Git identity/roots and content guards before opening. */
export class RepositoryHistory {
 private cursors=new Map<string,Cursor>();
 private next(scope:string,offset:number,tips?:string[]):string {const token=randomBytes(24).toString('hex');if(this.cursors.size>=1000)this.cursors.delete(this.cursors.keys().next().value!);this.cursors.set(token,{scope,offset,...(tips?{tips:[...tips]}:{})});return token}
 private cursor(query:HistoryQuery,scope:string):Cursor|undefined {if(!('cursor'in query)||query.cursor===undefined)return;const bound=this.cursors.get(query.cursor);if(!bound||bound.scope!==scope)throw new HistoryReadError('CURSOR_UNAVAILABLE');return bound}
 private async reachable(git:GitObservation,commit:string,options:RepositoryGitReadOptions):Promise<void>{
  if(!commitSchema.safeParse(commit).success)throw new HistoryReadError();
  // A 40-digit value is a full SHA-1, but can be an abbreviation in a SHA-256
  // repository. Resolve the commit type and require the exact full identity.
  if(text(await runRepositoryGit(git.identity.root,['rev-parse','--verify',commit+'^{commit}'],options)).trim()!==commit)throw new HistoryReadError();
  // Refs are read locally. No remote locator or config-derived command is used.
  const refs=text(await runRepositoryGit(git.identity.root,['for-each-ref','--contains='+commit,'--format=%(objectname)','refs/heads/','refs/tags/','refs/remotes/'],options)).trim();
  if(refs){if(refs.split('\n').every(id=>commitSchema.safeParse(id).success))return;throw new HistoryReadError()}
  for(const checkout of git.checkouts){
   if(!checkout.identity||checkout.presence.state!=='known'||checkout.presence.value!=='present'||checkout.tip.state!=='known'||!checkout.tip.value)continue;
   try{await runRepositoryGit(git.identity.root,['merge-base','--is-ancestor',commit,checkout.tip.value],options);return}catch(error){if(options.signal?.aborted)throw error}
  }
  throw new HistoryReadError();
 }
 private async treeRoot(root:string,commit:string,options:RepositoryGitReadOptions):Promise<string>{const oid=text(await runRepositoryGit(root,['rev-parse','--verify',commit+'^{tree}'],options)).trim();if(!commitSchema.safeParse(oid).success)throw new HistoryReadError();return oid}
 private async walk(root:string,commit:string,path:string,directory:boolean,options:RepositoryGitReadOptions):Promise<Entry>{
  let tree=await this.treeRoot(root,commit,options),entry:Entry={oid:tree,name:'',mode:'040000',type:'tree'};
  const parts=path.split('/').filter(Boolean);
  for(let index=0;index<parts.length;index++){
   const found=entries(await runRepositoryGit(root,['ls-tree','-z',tree,'--',parts[index]],options));
   if(found.length!==1||found[0].name!==parts[index])throw new HistoryReadError('CONTENT_UNAVAILABLE');entry=found[0];
   if(index<parts.length-1||directory){if(entry.mode!=='040000'||entry.type!=='tree')throw new HistoryReadError('CONTENT_EXCLUDED');tree=entry.oid}
  }
  if(!directory&&(!['100644','100755'].includes(entry.mode)||entry.type!=='blob'))throw new HistoryReadError('CONTENT_EXCLUDED');
  return entry;
 }
 async read(query:HistoryQuery,context:RepositoryContext,member:RepositoryMember,options:RepositoryGitReadOptions):Promise<RepositoryLog|CommitDetail|RepositoryTree|RepositoryBlob>{
  // Protected selectors fail before even repository identity commands run.
  if(query.operation==='blob')validateRelative(query.path);
  if(query.operation==='tree')validateComponents(query.directory??'',true);
  const {observation:git}=await admitRepositoryHistorySelection(context,member,undefined,options);
  const identity=git.identity,root=identity.root,limit='limit'in query?query.limit??50:50;
  const scope=hash([context.workspaceId,context.workspaceRoot,member.id,identity,query.operation,query.operation==='log'?query.itemKey:query.commit,query.operation==='tree'?query.directory??'':null,limit]);
  const bound=this.cursor(query,scope),offset=bound?.offset??0;
  if(query.operation==='log'){
   let tips=bound?.tips;
   if(!tips)tips=itemRoots(context,member,git,query.itemKey).tips;
   for(const tip of tips)await this.reachable(git,tip,options);
   if(!tips.length)return {schemaVersion:1,repositoryId:member.id,tips:[],commits:[],coverage:complete,nextCursor:null};
   const output=text(await runRepositoryGit(root,['log','--topo-order','--no-show-signature','--format=%H%x00%P%x00%cI%x00%s%x00','--max-count='+String(limit+1),'--skip='+String(offset),...tips,'--'],options));
   const fields=output.split('\0');if(fields.pop()?.trim())throw new HistoryReadError();
   if(fields.length%4)throw new HistoryReadError();
   const commits:RepositoryLog['commits']=[];
   for(let i=0;i<fields.length;i+=4){const id=fields[i].trim(),parents=fields[i+1]?fields[i+1].split(' '):[],date=fields[i+2],subject=fields[i+3];if(!commitSchema.safeParse(id).success||parents.some(id=>!commitSchema.safeParse(id).success)||!Number.isFinite(Date.parse(date)))throw new HistoryReadError();commits.push({id,parents,committedAt:new Date(date).toISOString(),subject,refs:git.branches.filter(branch=>branch.tip===id).map(branch=>branch.ref)})}
   return {schemaVersion:1,repositoryId:member.id,tips,commits:commits.slice(0,limit),coverage:complete,nextCursor:commits.length>limit?this.next(scope,offset+limit,tips):null};
  }
  await this.reachable(git,query.commit,options);
  if(query.operation==='commit'){
   const line=text(await runRepositoryGit(root,['rev-list','--parents','-n','1',query.commit,'--'],options)).trim().split(' '),parents=line.slice(1);
   if(line[0]!==query.commit||parents.some(id=>!commitSchema.safeParse(id).success))throw new HistoryReadError();
   const output=text(await runRepositoryGit(root,['diff-tree','--root','--no-commit-id','--name-status','-r','-z','--no-renames','--no-ext-diff','--no-textconv',...(parents[0]?[parents[0]]:[]),query.commit,'--'],options));
   const fields=output.split('\0');if(fields.pop()!==''||fields.length%2)throw new HistoryReadError();
   const changes:CommitDetail['changes']['items']=[];
   for(let i=0;i<fields.length;i+=2){if(!/^[AMDTUXB]$/.test(fields[i]))throw new HistoryReadError();try{validateRelative(fields[i+1]);changes.push({path:fields[i+1],status:fields[i]})}catch{}}
   return {schemaVersion:1,repositoryId:member.id,commit:query.commit,parents,changes:{items:changes.slice(offset,offset+limit),coverage:complete},nextCursor:offset+limit<changes.length?this.next(scope,offset+limit):null};
  }
  if(query.operation==='tree'){
   const directory=query.directory??'';historicalCounterpart(root,directory,true);
   const selected=await this.walk(root,query.commit,directory,true,options);
   const children:RepositoryTree['entries']['items']=[];
   for(const entry of entries(await runRepositoryGit(root,['ls-tree','-z',selected.oid],options))){
    const path=directory?directory+'/'+entry.name:entry.name;
    try{validateComponents(path);if(entry.mode==='040000'&&entry.type==='tree')children.push({path,kind:'tree'});else{validateRelative(path);children.push({path,kind:['100644','100755'].includes(entry.mode)&&entry.type==='blob'?'regular-file':'unavailable'})}}catch{}
   }
   return {schemaVersion:1,repositoryId:member.id,commit:query.commit,directory,entries:{items:children.slice(offset,offset+limit),coverage:complete},nextCursor:offset+limit<children.length?this.next(scope,offset+limit):null};
  }
  const current=historicalCounterpart(root,query.path);
  if(current)currentHistoricalNoteMetadata(root,query.path);
  const selected=await this.walk(root,query.commit,query.path,false,options);
  const size=Number(text(await runRepositoryGit(root,['cat-file','-s',selected.oid],options)).trim());
  if(!Number.isSafeInteger(size)||size<0||size>BLOB_LIMIT)throw new HistoryReadError('CONTENT_EXCLUDED');
  await readHistoricalNoteMetadata(root,selected.oid,query.path,options);
  const buffer=await runRepositoryGit(root,['cat-file','blob',selected.oid],{...options,maxBytes:BLOB_LIMIT});
  if(buffer.length!==size||buffer.includes(0))throw new HistoryReadError('CONTENT_EXCLUDED');
  let value:string;try{value=text(buffer)}catch{throw new HistoryReadError('CONTENT_EXCLUDED')}
  historicalNoteMetadata(value,query.path);
  const start=query.offset??0,max=query.maxChars??16384;
  return {schemaVersion:1,repositoryId:member.id,commit:query.commit,path:query.path,text:value.slice(start,start+max),totalChars:value.length,nextOffset:start+max<value.length?start+max:null};
 }
}
