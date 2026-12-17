import {activityTimestamp} from '../shared/observation.ts';
import {SKILL_HARNESS_IDS,type Defect,type Invocations,type RemoteExecutionMarker,type RemoteMachineCapabilities,type Rule,type Skill,type SkillHarnessId,type SkillHarnessScope,type SkillOrigin,type SkillsCollection,type Snapshot,type Workspace} from '../shared/contracts.ts';

/** Returned records do not establish a complete total when an input index or workspace was unreadable. */
export const ruleIndexIncomplete=(snapshot:Pick<Snapshot,'diagnostics'|'workspaces'>):boolean=>
 snapshot.diagnostics.some(d=>d.code==='BOOTSTRAP_UNAVAILABLE'||d.code==='RULE_INDEX_UNAVAILABLE')||snapshot.workspaces.some(w=>!w.available||w.counts.rules===null);
export const defectIndexIncomplete=(snapshot:Pick<Snapshot,'diagnostics'>):boolean=>
 snapshot.diagnostics.some(d=>d.code==='BOOTSTRAP_UNAVAILABLE'||d.code==='DEFECT_INDEX_UNAVAILABLE');
export const skillsIncomplete=(collection:Pick<SkillsCollection,'available'|'diagnostics'>|undefined):boolean=>
 !collection||!collection.available||collection.diagnostics.some(d=>d.code==='BOOTSTRAP_UNAVAILABLE'||d.code==='SKILL_ROOT_UNAVAILABLE');

const activityFields=['date_created','last_updated','created_at','updated_at','started_at','accepted_at'] as const;
const activityTime=activityTimestamp;
/** Derive activity from recorded events, without treating planned dates or observation time as work. */
export function workspacesByRecentActivity(workspaces:readonly Workspace[]):Workspace[]{
 return workspaces.map((workspace,index)=>{
  let latest=Math.max(activityTime(workspace.latestCommit?.date),activityTime(workspace.indexedActivityAt));
  const records=[...workspace.artifacts,...(workspace.latestSpec?[workspace.latestSpec]:[])];
  for(const record of records)for(const field of activityFields)latest=Math.max(latest,activityTime(record.data[field]));
  for(const note of workspace.notes)for(const field of activityFields)latest=Math.max(latest,activityTime(note.metadata[field]));
  return {workspace,index,latest};
 }).sort((a,b)=>a.latest===b.latest?a.index-b.index:a.latest>b.latest?-1:1).map(row=>row.workspace);
}

/** Stable React keys from record identity; repeated identities get an occurrence suffix instead of a list index. */
export function keyed<T>(items:readonly T[],identity:(item:T)=>string):{key:string;item:T}[]{
 const seen=new Map<string,number>();
 return items.map(item=>{const id=identity(item);const n=seen.get(id)??0;seen.set(id,n+1);return {key:n?id+'#'+n:id,item};});
}

/** `value` is null when no input is known; `missing` counts inputs that were unavailable. */
export interface Tally {value:number|null;missing:number}
export interface FleetSummary {
 workspaces:{total:number;available:number};
 specifications:{active:number;archived:number;superseded:number;total:number;missing:number}|null;
 notes:Tally;
}
export function fleetSummary(workspaces:readonly Workspace[]):FleetSummary{
 let specs:FleetSummary['specifications']=null,specMissing=0,notes:number|null=null,notesMissing=0;
 for(const w of workspaces){
  const c=w.specificationCounts;
  if(c){specs??={active:0,archived:0,superseded:0,total:0,missing:0};specs.active+=c.active;specs.archived+=c.archived;specs.superseded+=c.superseded;specs.total+=c.total;}else specMissing++;
  if(w.counts.notes===null)notesMissing++;else notes=(notes??0)+w.counts.notes;
 }
 if(specs)specs.missing=specMissing;
 return {workspaces:{total:workspaces.length,available:workspaces.filter(w=>w.available).length},specifications:specs,notes:{value:notes,missing:notesMissing}};
}

export const ruleScopes=['toolkit','global','workspace'] as const;
export type Enforcement='mandatory'|'advisory'|'other';
export const isLegacyEnforcement=(rule:Rule):boolean=>rule.metadata.enforcement==='must'||rule.metadata.enforcement==='should';
export const enforcementOf=(rule:Rule):Enforcement=>
 rule.metadata.enforcement==='mandatory'||rule.metadata.enforcement==='must'
  ?'mandatory'
  :rule.metadata.enforcement==='advisory'||rule.metadata.enforcement==='should'
   ?'advisory'
   :'other';
export interface EnforcementCounts {mandatory:number;advisory:number;other:number;legacy:number;total:number}
export function ruleDistribution(rules:readonly Rule[]):{total:number;enforcement:EnforcementCounts;scopes:{scope:Rule['scope'];counts:EnforcementCounts}[]}{
 const empty=():EnforcementCounts=>({mandatory:0,advisory:0,other:0,legacy:0,total:0});
 const enforcement=empty(),byScope=new Map<Rule['scope'],EnforcementCounts>(ruleScopes.map(s=>[s,empty()]));
 for(const rule of rules){const e=enforcementOf(rule),legacy=isLegacyEnforcement(rule)?1:0;const scope=byScope.get(rule.scope)??empty();byScope.set(rule.scope,scope);for(const c of [enforcement,scope]){c[e]++;c.legacy+=legacy;c.total++;}}
 return {total:rules.length,enforcement,scopes:[...byScope].map(([scope,counts])=>({scope,counts}))};
}

export const skillScopes=['global','workspace'] as const satisfies readonly SkillHarnessScope[];
export const skillOrigins=['user','built-in'] as const satisfies readonly SkillOrigin[];
export interface SkillOriginCounts {user:number;'built-in':number;shadowed:number;total:number}
export function skillDistribution(skills:readonly Skill[]):{total:number;origins:SkillOriginCounts;scopes:{scope:SkillHarnessScope;counts:SkillOriginCounts}[];harnesses:{harness:SkillHarnessId;count:number}[]}{
 const empty=():SkillOriginCounts=>({user:0,'built-in':0,shadowed:0,total:0});
 const origins=empty(),byScope=new Map<SkillHarnessScope,SkillOriginCounts>(skillScopes.map(s=>[s,empty()])),byHarness=new Map<SkillHarnessId,number>();
 for(const skill of skills){
  const scope=byScope.get(skill.scope)??empty();byScope.set(skill.scope,scope);
  const shadowed=skill.shadowed?1:0;
  for(const c of [origins,scope]){c[skill.origin]++;c.shadowed+=shadowed;c.total++;}
  byHarness.set(skill.harness,(byHarness.get(skill.harness)??0)+1);
 }
 return {total:skills.length,origins,scopes:[...byScope].map(([scope,counts])=>({scope,counts})),harnesses:SKILL_HARNESS_IDS.filter(h=>(byHarness.get(h)??0)>0).map(harness=>({harness,count:byHarness.get(harness)!}))};
}

export interface SeverityRow {severity:string|null;active:number;archived:number;other:number;total:number}
/** Severities sort numerically aware (p2 before p10); undeclared severity sorts last. */
export function defectDistribution(defects:readonly Defect[]):{total:number;lifecycle:{active:number;archived:number;other:number};severities:SeverityRow[];statuses:{status:string|null;count:number}[]}{
 const lifecycle={active:0,archived:0,other:0},rows=new Map<string|null,SeverityRow>(),statuses=new Map<string|null,number>();
 for(const d of defects){
  const section=d.lifecycle==='active'||d.lifecycle==='archived'?d.lifecycle:'other';lifecycle[section]++;
  const row=rows.get(d.severity)??{severity:d.severity,active:0,archived:0,other:0,total:0};row[section]++;row.total++;rows.set(d.severity,row);
  statuses.set(d.status,(statuses.get(d.status)??0)+1);
 }
 const order=(a:string|null,b:string|null)=>a===b?0:a===null?1:b===null?-1:a.localeCompare(b,undefined,{numeric:true,sensitivity:'base'});
 return {total:defects.length,lifecycle,severities:[...rows.values()].sort((a,b)=>order(a.severity,b.severity)),statuses:[...statuses].map(([status,count])=>({status,count})).sort((a,b)=>b.count-a.count||order(a.status,b.status))};
}

const DAY=86_400_000;
const dayNumber=(date:string):number|null=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;const t=Date.parse(date+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===date?t/DAY:null;};
const dayString=(day:number)=>new Date(day*DAY).toISOString().slice(0,10);
/** Monday of the ISO week containing `day` (1970-01-01 was a Thursday). */
const weekStart=(day:number)=>day-((day+3)%7);

export interface CalendarDay {date:string;count:number}
export interface ActivityCalendar {
 /** Week columns, Monday first; null cells pad weeks outside the observed range. */
 weeks:(CalendarDay|null)[][];
 start:string|null;end:string|null;
 total:number;activeDays:number;max:number;busiest:CalendarDay|null;
 earlier:{days:number;count:number};
 rejected:number;
}
/**
 * Merges recorded per-day counts, bounded to `maxWeeks` ending with `endDay` (or the last observed date if later);
 * older dates are reported in `earlier`. `span: 'observed'` zero-fills only from the first observed date;
 * `span: 'window'` zero-fills the whole bounded window.
 */
export function activityCalendar(series:readonly (readonly {date:string;count:number}[])[],endDay:string,maxWeeks=53,span:'observed'|'window'='observed'):ActivityCalendar{
 const counts=new Map<number,number>();let rejected=0;
 for(const list of series)for(const {date,count} of list){const day=dayNumber(date);if(day===null||!Number.isFinite(count)||count<0){rejected++;continue;}counts.set(day,(counts.get(day)??0)+count);}
 const empty:ActivityCalendar={weeks:[],start:null,end:null,total:0,activeDays:0,max:0,busiest:null,earlier:{days:0,count:0},rejected};
 if(!counts.size)return empty;
 const days=[...counts.keys()].sort((a,b)=>a-b);
 const end=Math.max(dayNumber(endDay)??-Infinity,days[days.length-1]);
 const first=weekStart(end)-(maxWeeks-1)*7,start=span==='window'?first:Math.max(days[0],first);
 const result:ActivityCalendar={...empty,start:dayString(start),end:dayString(end)};
 for(const day of days)if(day<start){result.earlier.days++;result.earlier.count+=counts.get(day)!;}
 for(let week=weekStart(start);week<=end;week+=7){
  const column:(CalendarDay|null)[]=[];
  for(let day=week;day<week+7;day++){
   if(day<start||day>end){column.push(null);continue;}
   const cell={date:dayString(day),count:counts.get(day)??0};column.push(cell);
   if(cell.count>0){result.activeDays++;result.total+=cell.count;if(cell.count>result.max){result.max=cell.count;result.busiest=cell;}}
  }
  result.weeks.push(column);
 }
 return result;
}

/** Totals per calendar week column; `busiest` is the earliest week with the highest total, null when all are zero. */
export const MONTH_LABEL_GAP=3;
/**
 * Month labels for heatmap columns: a label marks the first week of each month and needs `gap` columns
 * of room. A label too close to the previous one is skipped, except that a crowded label in column 0
 * (a partial leading month) yields to the next month.
 */
export function monthLabels(weeks:readonly (readonly (CalendarDay|null)[])[],gap=MONTH_LABEL_GAP):{column:number;month:string}[]{
 const labels:{column:number;month:string}[]=[];let previous:string|undefined;
 weeks.forEach((week,column)=>{
  const month=week.find(Boolean)?.date.slice(0,7);if(!month||month===previous)return;previous=month;
  const last=labels.at(-1);
  if(last&&column-last.column<gap){if(last.column===0)labels[labels.length-1]={column,month};return;}
  labels.push({column,month});
 });
 return labels;
}
export function calendarWeeks(calendar:ActivityCalendar):{totals:number[];activeWeeks:number;busiest:{from:string;count:number}|null}{
 const totals=calendar.weeks.map(week=>week.reduce((sum,day)=>sum+(day?.count??0),0));
 let busiest:{from:string;count:number}|null=null;
 calendar.weeks.forEach((week,i)=>{const from=week.find(Boolean)?.date;if(from&&totals[i]>0&&totals[i]>(busiest?.count??0))busiest={from,count:totals[i]};});
 return {totals,activeWeeks:totals.filter(t=>t>0).length,busiest};
}

/** Per-workspace totals inside the calendar range, largest first; workspaces with nothing recorded there are omitted. */
export function activityContribution(workspaces:readonly Workspace[],start:string|null,end:string|null):{id:string;slug:string;count:number}[]{
 const from=start===null?null:dayNumber(start),to=end===null?null:dayNumber(end);
 if(from===null||to===null)return [];
 return workspaces.map((w,index)=>{let count=0;for(const {date,count:n} of w.activity){const day=dayNumber(date);if(day!==null&&day>=from&&day<=to&&Number.isFinite(n)&&n>0)count+=n;}return {id:w.id,slug:w.slug,count,index};})
  .filter(r=>r.count>0).sort((a,b)=>b.count-a.count||a.index-b.index).map(({id,slug,count})=>({id,slug,count}));
}

/** Shared recent-activity window for fleet sparklines and the activity calendar. */
export const ACTIVITY_WEEKS=26;

/** Weekly totals for the `weeks` ISO weeks ending with the week of `endDay`; null when `endDay` is not a calendar date. */
export function weeklyActivity(activity:readonly {date:string;count:number}[],endDay:string,weeks=26):{counts:number[];total:number;max:number;from:string;to:string}|null{
 const end=dayNumber(endDay);if(end===null)return null;
 const first=weekStart(end)-(weeks-1)*7,counts=Array<number>(weeks).fill(0);
 for(const {date,count} of activity){const day=dayNumber(date);if(day===null||day<first||day>=first+weeks*7||!Number.isFinite(count)||count<0)continue;counts[Math.floor((day-first)/7)]+=count;}
 return {counts,total:counts.reduce((a,b)=>a+b,0),max:Math.max(0,...counts),from:dayString(first),to:dayString(first+weeks*7-1)};
}

/** Mirrors the producer's most-recent failure row limit; a full page means older failures were not listed. */
export const FAILURE_LIST_LIMIT=50;
export interface InvocationSummary {samples:number;timedSamples:number;medianMs:number|null;failures:{listed:number;capped:boolean};surfaces:{surface:string;count:number}[]}
/** The overall median comes from the producer: medians of commands cannot be combined into one. */
export function invocationSummary(inv:Invocations):InvocationSummary|null{
 if(inv.state==='unavailable')return null;
 const surfaces=new Map<string,number>();let samples=0;
 for(const f of inv.frequency){samples+=f.count;surfaces.set(f.surface,(surfaces.get(f.surface)??0)+f.count);}
 return {samples,timedSamples:inv.overall.samples,medianMs:inv.overall.samples>0&&inv.overall.medianMs!==null&&Number.isFinite(inv.overall.medianMs)?inv.overall.medianMs:null,failures:{listed:inv.failures.length,capped:inv.failures.length>=FAILURE_LIST_LIMIT},surfaces:[...surfaces].map(([surface,count])=>({surface,count})).sort((a,b)=>b.count-a.count||a.surface.localeCompare(b.surface))};
}

/** Latency bands, upper bounds exclusive: fast < 500 ms ≤ moderate < 2 s ≤ slow < 10 s ≤ very slow. */
export const LATENCY_BANDS=[{band:'fast',below:500},{band:'moderate',below:2000},{band:'slow',below:10000},{band:'very-slow',below:Infinity}] as const;
export type LatencyBand=typeof LATENCY_BANDS[number]['band'];
export const latencyBand=(ms:number|null):LatencyBand|null=>ms===null||!Number.isFinite(ms)?null:LATENCY_BANDS.find(b=>ms<b.below)!.band;
/** Slowest median first; unknown medians last; ties keep producer order. */
export function latencyBySlowest<T extends {medianMs:number|null}>(rows:readonly T[]):T[]{
 return rows.map((row,index)=>({row,index})).sort((a,b)=>a.row.medianMs===b.row.medianMs?a.index-b.index:a.row.medianMs===null?1:b.row.medianMs===null?-1:b.row.medianMs-a.row.medianMs).map(r=>r.row);
}

/** A fact identical on every record is stated once for the list; null when the list is empty or values differ. */
export function sharedValue<T,V>(items:readonly T[],value:(item:T)=>V):{value:V}|null{
 if(!items.length)return null;const first=value(items[0]);
 return items.every(item=>Object.is(value(item),first))?{value:first}:null;
}

/** Union of entry keys in first-seen order, so every row renders the same columns. */
export function recordColumns(entries:readonly Record<string,unknown>[]):string[]{
 const columns=new Set<string>();for(const entry of entries)for(const key of Object.keys(entry))columns.add(key);
 return [...columns];
}

/** Counts per declared value, largest first; undeclared (null) counts last; ties keep first-seen order. */
export function countBy<T>(items:readonly T[],value:(item:T)=>string|null|undefined):{value:string|null;count:number}[]{
 const counts=new Map<string|null,number>();for(const item of items){const v=value(item)??null;counts.set(v,(counts.get(v)??0)+1);}
 return [...counts].map(([value,count])=>({value,count})).sort((a,b)=>a.value===null?1:b.value===null?-1:b.count-a.count);
}

export type MemberProgress='closed'|'accepted'|'pending'|'unavailable';
/**
 * One state per ordered sprint member from retained evidence only: an unavailable link stays unavailable,
 * then a closure record outranks a retained accepted result; members with neither are pending.
 */
export const memberProgress=(link:{state:string;progress:{acceptedResults:readonly unknown[];closures:readonly unknown[]}}):MemberProgress=>
 link.state==='unavailable'?'unavailable':link.progress.closures.length?'closed':link.progress.acceptedResults.length?'accepted':'pending';
export function memberProgressCounts(links:readonly Parameters<typeof memberProgress>[0][]):Record<MemberProgress,number>{
 const counts:Record<MemberProgress,number>={closed:0,accepted:0,pending:0,unavailable:0};for(const link of links)counts[memberProgress(link)]++;return counts;
}

export type RepositoryState='clean'|'changes'|'unknown'|'unavailable';
export const repositoryState=(r:Workspace['repositories'][number]):RepositoryState=>!r.available?'unavailable':r.dirty===true?'changes':r.dirty===false?'clean':'unknown';

export function formatBytes(bytes:number|null|undefined):string{
 if(bytes===null||bytes===undefined||!Number.isFinite(bytes)||bytes<0)return 'Unavailable';
 if(bytes<1024)return `${Math.round(bytes)} B`;
 const units=['KiB','MiB','GiB','TiB'];
 let value=bytes/1024,unit=0;
 while(value>=1024&&unit<units.length-1){value/=1024;unit++;}
 return `${value>=100?Math.round(value):value.toFixed(1)} ${units[unit]}`;
}

export function remoteCapabilitiesList(capabilities:RemoteMachineCapabilities):string[]{
 const entries:[keyof RemoteMachineCapabilities,string][]=[['hasTar','tar'],['hasRsync','rsync'],['hasGit','git'],['hasPython3','python3'],['hasPwsh','pwsh'],['hasPowerShell','powershell']];
 return entries.filter(([k])=>capabilities[k]===true).map(([,label])=>label);
}

export interface RemoteEnvironmentDescriptor{name:string;osFamily:'linux'|'windows';arch?:string;purpose?:string;preferredSync?:'auto'|'tar'|'rsync';isDefault:boolean}
export function remoteMarkerSummary(marker:RemoteExecutionMarker):{modeLabel:string;environments:RemoteEnvironmentDescriptor[]}{
 const environments=Object.entries(marker.environments)
  .map(([name,env])=>({name,osFamily:env.osFamily,arch:env.arch,purpose:env.purpose,preferredSync:env.preferredSync,isDefault:name===marker.defaultEnvironment}))
  .sort((a,b)=>Number(b.isDefault)-Number(a.isDefault)||a.name.localeCompare(b.name));
 return {modeLabel:marker.mode==='required'?'Remote required':'Remote preferred',environments};
}
