import {boundedCommand} from './repository-git.ts';
import {pythonVersion} from './toolchain.ts';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import {safeDirectory} from './safe-read.ts';
import {STORAGE_CATEGORIES,type StorageUsage} from '../shared/storage.ts';
const integer=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const resultSchema=z.object({state:z.enum(['available','partial','unavailable']),totalBytes:integer.nullable(),categories:z.array(z.object({id:z.enum(['notes','orchestration','generated','git','other']),bytes:integer}).strict()).max(5),files:integer,skippedEntries:integer,limits:z.array(z.enum(['entry-limit','time-limit','depth-limit','excluded-entries','unreadable-or-changed','root-unavailable'])).max(6)}).strict();
/** Node owns admission, bounded process lifetime and the closed result. Python
 * stdlib supplies descriptor-relative APIs unavailable in Node's path APIs. */
export async function measureStorage(workspaceRoot:string,workspaceId:string,signal?:AbortSignal,options:{maxEntries?:number;maxMs?:number}={}):Promise<StorageUsage> {
 const unavailable=(reason:'root-unavailable'|'measurement-unavailable'):StorageUsage=>({workspaceId,state:'unavailable',totalBytes:null,categories:[],files:0,skippedEntries:0,limits:[reason],measuredAt:new Date().toISOString()});
 signal?.throwIfAborted();let root:string;
 try{root=safeDirectory(workspaceRoot,'.work-bundle')}catch{return unavailable('root-unavailable')}
 if(!['darwin','linux','win32'].includes(process.platform))return unavailable('measurement-unavailable');
 const maxEntries=Math.min(20000,Math.max(0,options.maxEntries??20000)),maxMs=Math.min(1500,Math.max(0,options.maxMs??1500));
 try{
  const output=(await boundedCommand('uv',['run','--offline','--no-project','--python',pythonVersion(),'--script',fileURLToPath(new URL('./storage-helper.py',import.meta.url)),root,String(maxEntries),String(maxMs)],{cwd:workspaceRoot,signal,env:process.env,windowsStorageJob:true,maxBytes:8192,timeoutMs:5000})).toString('utf8');
  signal?.throwIfAborted();const value=resultSchema.parse(JSON.parse(output));
  if(value.state!=='unavailable'&&(value.totalBytes===null||value.categories.length!==5||value.categories.some((c,i)=>c.id!==STORAGE_CATEGORIES[i].id)||value.categories.reduce((sum,c)=>sum+c.bytes,0)!==value.totalBytes))throw Error();
  return {...value,workspaceId,measuredAt:new Date().toISOString()};
 }catch{signal?.throwIfAborted();return unavailable('measurement-unavailable')}
}
