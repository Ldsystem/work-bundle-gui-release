import type {Workspace} from '../shared/contracts.ts';

const activityFields=['date_created','last_updated','created_at','updated_at','started_at','accepted_at'] as const;
function activityTime(value:unknown):number {
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value))return -Infinity;
 const day=new Date(value.slice(0,10)+'T00:00:00Z');
 if(!Number.isFinite(day.getTime())||day.toISOString().slice(0,10)!==value.slice(0,10))return -Infinity;
 const time=Date.parse(value.replace(/\.(\d+)(?=Z|[+-]\d{2}:\d{2}$)/,(_,digits:string)=>'.'+digits.slice(0,3)));
 return Number.isFinite(time)?time:-Infinity;
}
/** Derive activity from recorded events, without treating planned dates or observation time as work. */
export function workspacesByRecentActivity(workspaces:readonly Workspace[]):Workspace[]{
 return workspaces.map((workspace,index)=>{
  let latest=activityTime(workspace.latestCommit?.date);
  const records=[...workspace.artifacts,...(workspace.latestSpec?[workspace.latestSpec]:[])];
  for(const record of records)for(const field of activityFields)latest=Math.max(latest,activityTime(record.data[field]));
  for(const note of workspace.notes)for(const field of activityFields)latest=Math.max(latest,activityTime(note.metadata[field]));
  return {workspace,index,latest};
 }).sort((a,b)=>a.latest===b.latest?a.index-b.index:a.latest>b.latest?-1:1).map(row=>row.workspace);
}
