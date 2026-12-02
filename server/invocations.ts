import { stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import type { InvocationRange, Invocations } from '../shared/contracts.ts';
import { invocationRange } from '../shared/invocation-range.ts';
const run = promisify(execFile);
const aggregation = 'Global retained-row observation. Median of finite non-negative numeric duration_ms (middle value; mean of the two middle values for an even count); samples shown per surface and command in milliseconds. Only retained invocation rows.';
/** Shape-complete unavailable value for callers that must not or cannot read the store. */
export const emptyInvocations = (reason:string,text=aggregation):Invocations => ({state:'unavailable',reason,window:{from:null,to:null},range:null,activity:[],overall:{samples:0,medianMs:null},frequency:[],latency:[],failures:[],aggregation:text});
const hex = (value:string) => "X'"+Buffer.from(value,'utf8').toString('hex')+"'";
const finite = (value:unknown) => typeof value==='number'&&Number.isFinite(value)?value:null;
async function observation(path:string) {
 const inspect=async(p:string)=>{try{const s=await stat(p,{bigint:true});return {size:s.size.toString(),mtime:s.mtimeNs.toString(),ctime:s.ctimeNs.toString(),ino:s.ino.toString(),dev:s.dev.toString()}}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e}};
 return {db:await inspect(path),wal:await inspect(path+'-wal'),shm:await inspect(path+'-shm'),journal:await inspect(path+'-journal')};
}
/** `range` filters every section except `activity` to started_at_utc within [from,to] inclusive, compared as instants at millisecond precision; an invalid range throws INVALID_RANGE. */
export async function readInvocations(configRoot:string,workspaceRoot?:string,range?:InvocationRange,signal?:AbortSignal):Promise<Invocations> {
 const applied=range===undefined?null:invocationRange(range.from,range.to);
 const text=(workspaceRoot===undefined?aggregation:aggregation.replace('Global retained-row observation.','Selected-workspace retained-row observation.'))+(applied?` Frequency, latency, failures and window limited to started_at_utc from ${applied.from} to ${applied.to} inclusive; activity covers the full retained window.`:'');
 const missing=(reason:string):Invocations=>({...emptyInvocations(reason,text),range:applied});
 const path=join(configRoot,'usage/invocations.sqlite3');
 try {
  const before=await observation(path);
  if(!before.db||before.journal||before.wal&&BigInt(before.wal.size)>0n)return missing('Invocation store temporarily unavailable during write or absent');
  // Immutable read-only URI avoids sidecar creation. A single result document handles
  // SQLite's multi-line JSON output without modifying literal diagnostic messages.
  // Medians pick the middle row(s) of each ordered partition: ranks (n+1)/2 and (n+2)/2 coincide for odd n.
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
   ),
   scoped AS (SELECT * FROM safe${applied?' WHERE julianday(started_at_utc) BETWEEN julianday(CAST(@range_from AS TEXT)) AND julianday(CAST(@range_to AS TEXT))':''}),
   ranked AS (SELECT surface,command,numeric_duration AS d,row_number() OVER (PARTITION BY surface,command ORDER BY numeric_duration) AS rn,count(*) OVER (PARTITION BY surface,command) AS n FROM scoped WHERE numeric_duration IS NOT NULL),
   medians AS (SELECT surface,command,avg(d) AS median FROM ranked WHERE rn IN ((n+1)/2,(n+2)/2) GROUP BY surface,command),
   overall AS (SELECT numeric_duration AS d,row_number() OVER (ORDER BY numeric_duration) AS rn,count(*) OVER () AS n FROM scoped WHERE numeric_duration IS NOT NULL)
   SELECT json_object('section','schema','version',user_version) AS payload FROM pragma_user_version
   UNION ALL SELECT json_object('section','window','start',replace(strftime('%Y-%m-%dT%H:%M:%fZ',min(julianday(started_at_utc))),'.000Z','Z'),'end',replace(strftime('%Y-%m-%dT%H:%M:%fZ',max(julianday(started_at_utc))),'.000Z','Z')) FROM scoped
   UNION ALL SELECT json_object('section','activity','date',day,'count',count(*)) FROM (SELECT date(started_at_utc) AS day FROM safe) WHERE day IS NOT NULL GROUP BY day
   UNION ALL SELECT json_object('section','overall','samples',(SELECT count(*) FROM overall),'medianMs',(SELECT avg(d) FROM overall WHERE rn IN ((n+1)/2,(n+2)/2)))
   UNION ALL SELECT json_object('section','frequency','surface',surface,'command',command,'count',count(*)) FROM scoped GROUP BY surface,command
   UNION ALL SELECT json_object('section','latency','surface',l.surface,'command',l.command,'samples',l.samples,'medianMs',m.median) FROM (SELECT surface,command,count(numeric_duration) AS samples FROM scoped GROUP BY surface,command) l LEFT JOIN medians m ON m.surface IS l.surface AND m.command IS l.command
   UNION ALL SELECT json_object('section','failure','surface',surface,'command',command,'time',started_at_utc,
     'code',CASE WHEN diagnostic_safe=1 THEN nullif(json_extract(failure_diagnostic_json,'$.code'),'') END,
     'message',CASE WHEN diagnostic_safe=1 THEN nullif(json_extract(failure_diagnostic_json,'$.message'),'') END)
   FROM (SELECT * FROM scoped WHERE state='failed' ORDER BY started_at_utc DESC LIMIT 50);`;
  const parameters=[...(workspaceRoot===undefined?[]:[['@workspace',workspaceRoot]]),...(applied?[['@range_from',applied.from],['@range_to',applied.to]]:[])].flatMap(([name,value])=>['-cmd',`.parameter set ${name} ${hex(value)}`]);
  const {stdout}=await run('sqlite3',['-readonly','-json',...parameters,'file:'+path.split('/').map(encodeURIComponent).join('/')+'?immutable=1',sql],{timeout:5000,maxBuffer:1024*1024,signal});
  const after=await observation(path);
  if(JSON.stringify(before)!==JSON.stringify(after))return missing('Invocation store changed during read; awaiting a stable checkpoint');
  const rows=(JSON.parse(stdout) as {payload:string}[]).map(row=>JSON.parse(row.payload));
  if(rows.find(r=>r.section==='schema')?.version!==2)return missing('Unsupported invocation schema version');
  const window=rows.find(r=>r.section==='window'),overall=rows.find(r=>r.section==='overall');
  return {state:'available',window:{from:window?.start??null,to:window?.end??null},range:applied,
   activity:rows.filter(r=>r.section==='activity').map(({date,count})=>({date,count})).sort((a,b)=>a.date.localeCompare(b.date)),
   overall:{samples:overall?.samples??0,medianMs:finite(overall?.medianMs)},
   frequency:rows.filter(r=>r.section==='frequency').map(({surface,command,count})=>({surface,command,count})).sort((a,b)=>b.count-a.count||a.surface.localeCompare(b.surface)||a.command.localeCompare(b.command)),
   latency:rows.filter(r=>r.section==='latency').map(({surface,command,samples,medianMs})=>({surface,command,samples,medianMs:finite(medianMs)})).sort((a,b)=>a.surface.localeCompare(b.surface)||a.command.localeCompare(b.command)),
   failures:rows.filter(r=>r.section==='failure').map(({surface,command,time,code,message})=>({surface,command,time,code:typeof code==='string'?code:null,message:typeof message==='string'?message:null})).sort((a,b)=>b.time.localeCompare(a.time)),aggregation:text};
 }catch{return missing(signal?.aborted?'Invocation read cancelled':'Invocation store unavailable or unsupported')}
}
