import {pythonVersion} from './toolchain.ts';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {SprintHistoryTarget,SprintHistoryPage,SprintPolicy} from '../shared/contracts.ts';
const exec=promisify(execFile);
export interface CoreReadContext {toolkit:string;workspaceRoot:string;configRoot:string}
export interface CoreHistoryQuery {target?:SprintHistoryTarget;sprintId?:string;limit?:number;cursor?:string}
/** This adapter owns process bounds only. Core owns settings, storage, cursors,
 * compression, retention and chronology. No caller supplies paths or commands. */
export async function readSprintCore(context:CoreReadContext,operation:'policy'|'history',query:CoreHistoryQuery={},signal?:AbortSignal):Promise<SprintPolicy|SprintHistoryPage> {
 if(signal?.aborted)throw new Error('SPRINT_READ_CANCELLED');
 let temporary:string|undefined;
 try{
  const args=['run','--python',pythonVersion(),'--script',join(context.toolkit,'scripts/orch.py'),operation==='policy'?'sprint-policy':'list-sprint-entries','--workspace-root',context.workspaceRoot,'--config-root',context.configRoot];
  if(operation==='history'){
   args.push('--limit',String(query.limit??100));
   if(query.sprintId)args.push('--sprint-id',query.sprintId);
   if(query.cursor)args.push('--cursor',query.cursor);
   if(query.target){temporary=await mkdtemp(join(tmpdir(),'wb-gui-history-'));const targetFile=join(temporary,'target.json');await writeFile(targetFile,JSON.stringify(query.target),{mode:0o600});args.push('--target-file',targetFile)}
  }
  const {stdout}=await exec('uv',args,{cwd:context.workspaceRoot,timeout:10000,maxBuffer:20*1024*1024,signal,killSignal:'SIGKILL',env:{...process.env,WB_CONFIG_ROOT:context.configRoot,WORK_BUNDLE_INVOCATION_LOG:'0'}});
  const value=JSON.parse(stdout);
  if(!value||typeof value!=='object'||operation==='policy'&&(typeof value.enabled!=='boolean'||typeof value.valid!=='boolean')||operation==='history'&&(!Array.isArray(value.entries)||value.entries.length>(query.limit??100)||!Number.isSafeInteger(value.total)))throw new Error('SPRINT_READ_UNAVAILABLE');
  return value;
 }catch{
  throw new Error(signal?.aborted?'SPRINT_READ_CANCELLED':'SPRINT_READ_UNAVAILABLE');
 }finally{if(temporary)await rm(temporary,{recursive:true,force:true})}
}
