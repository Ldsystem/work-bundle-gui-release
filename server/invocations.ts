import { stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import type { Invocations } from '../shared/contracts.ts';
const run = promisify(execFile);
const aggregation = 'Global retained-row observation. Arithmetic mean of finite non-negative numeric duration_ms; samples shown per command in milliseconds. Only retained invocation rows.';
const missingInvocation = (reason:string):Invocations => ({state:'unavailable',reason,window:{from:null,to:null},frequency:[],latency:[],failures:[],aggregation});
async function observation(path:string) {
 const inspect=async(p:string)=>{try{const s=await stat(p,{bigint:true});return {size:s.size.toString(),mtime:s.mtimeNs.toString(),ctime:s.ctimeNs.toString(),ino:s.ino.toString(),dev:s.dev.toString()}}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e}};
 return {db:await inspect(path),wal:await inspect(path+'-wal'),shm:await inspect(path+'-shm'),journal:await inspect(path+'-journal')};
}
export async function readInvocations(configRoot:string,workspaceRoot?:string):Promise<Invocations> {
 const missing=(reason:string):Invocations=>({...missingInvocation(reason),aggregation:workspaceRoot===undefined?aggregation:aggregation.replace('Global retained-row observation.','Selected-workspace retained-row observation.')});
 const path=join(configRoot,'usage/invocations.sqlite3');
 try {
  const before=await observation(path);
  if(!before.db||before.journal||before.wal&&BigInt(before.wal.size)>0n)return missing('Invocation store temporarily unavailable during write or absent');
  // Immutable read-only URI avoids sidecar creation. A single result document handles
  // SQLite's multi-line JSON output without modifying literal diagnostic messages.
  const sql=`WITH safe AS (
    SELECT *, CASE WHEN json_valid(failure_diagnostic_json) AND length(CAST(failure_diagnostic_json AS BLOB))<=2048
      THEN CASE WHEN json_type(failure_diagnostic_json)='object'
       AND json_type(failure_diagnostic_json,'$.version')='integer' AND json_extract(failure_diagnostic_json,'$.version')=1
       AND json_type(failure_diagnostic_json,'$.code') IN ('text','null')
       AND json_type(failure_diagnostic_json,'$.message') IN ('text','null')
       AND (SELECT count(*) FROM json_each(failure_diagnostic_json))=3
       THEN 1 ELSE 0 END ELSE 0 END AS diagnostic_safe,
      CASE WHEN typeof(duration_ms) IN ('integer','real') AND duration_ms>=0 AND duration_ms<1.7976931348623157e308 THEN duration_ms END AS numeric_duration
    FROM invocation${workspaceRoot===undefined?'':' WHERE workspace_root=CAST(@workspace AS TEXT)'}
   )
   SELECT json_object('section','schema','version',user_version) AS payload FROM pragma_user_version
   UNION ALL SELECT json_object('section','window','start',min(started_at_utc),'end',max(started_at_utc)) FROM safe
   UNION ALL SELECT json_object('section','frequency','surface',surface,'command',command,'count',count(*)) FROM safe GROUP BY surface,command
   UNION ALL SELECT json_object('section','latency','command',command,'samples',count(numeric_duration),'meanMs',avg(numeric_duration)) FROM safe GROUP BY command
   UNION ALL SELECT json_object('section','failure','surface',surface,'command',command,'time',started_at_utc,
     'code',CASE WHEN diagnostic_safe=1 THEN nullif(json_extract(failure_diagnostic_json,'$.code'),'') END,
     'message',CASE WHEN diagnostic_safe=1 THEN nullif(json_extract(failure_diagnostic_json,'$.message'),'') END)
   FROM (SELECT * FROM safe WHERE state='failed' ORDER BY started_at_utc DESC LIMIT 50);`;
  const {stdout}=await run('sqlite3',['-readonly','-json',...(workspaceRoot===undefined?[]:['-cmd',".parameter set @workspace X'"+Buffer.from(workspaceRoot,'utf8').toString('hex')+"'"]),'file:'+path.split('/').map(encodeURIComponent).join('/')+'?immutable=1',sql],{timeout:5000,maxBuffer:1024*1024});
  const after=await observation(path);
  if(JSON.stringify(before)!==JSON.stringify(after))return missing('Invocation store changed during read; awaiting a stable checkpoint');
  const rows=(JSON.parse(stdout) as {payload:string}[]).map(row=>JSON.parse(row.payload));
  if(rows.find(r=>r.section==='schema')?.version!==2)return missing('Unsupported invocation schema version');
  const window=rows.find(r=>r.section==='window');
  return {state:'available',window:{from:window?.start??null,to:window?.end??null},
   frequency:rows.filter(r=>r.section==='frequency').map(({surface,command,count})=>({surface,command,count})).sort((a,b)=>b.count-a.count||a.surface.localeCompare(b.surface)||a.command.localeCompare(b.command)),
   latency:rows.filter(r=>r.section==='latency').map(({command,samples,meanMs})=>({command,samples,meanMs:Number.isFinite(meanMs)?meanMs:null})).sort((a,b)=>a.command.localeCompare(b.command)),
   failures:rows.filter(r=>r.section==='failure').map(({surface,command,time,code,message})=>({surface,command,time,code:typeof code==='string'?code:null,message:typeof message==='string'?message:null})).sort((a,b)=>b.time.localeCompare(a.time)),aggregation:workspaceRoot===undefined?aggregation:aggregation.replace('Global retained-row observation.','Selected-workspace retained-row observation.')};
 }catch{return missing('Invocation store unavailable or unsupported')}
}
