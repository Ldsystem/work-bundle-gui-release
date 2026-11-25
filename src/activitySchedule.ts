import type {ActivityRoot,Artifact,Workspace} from '../shared/contracts.ts';
import {workspacesByRecentActivity} from './dashboard.ts';

export type ScheduleMode='month'|'week';
export type ScheduleItemState='pending'|'completed'|'stopped'|'superseded';
export const WORKSPACE_COLOR_SLOTS=10;
const DAY_MS=86_400_000;

export function classifyScheduleState(status:string|null|undefined,lifecycle:string|null|undefined):ScheduleItemState{
 const s=(status??'').trim().toLowerCase();
 if(lifecycle==='superseded'||/^(superseded|deprecated|retired|obsolete)$/.test(s))return 'superseded';
 if(/^(stopped|cancelled|canceled|abandoned|rejected)$/.test(s))return 'stopped';
 if(lifecycle==='archived'||/^(completed|complete|accepted|done|closed|resolved|merged)$/.test(s))return 'completed';
 return 'pending';
}

/** Parse an ISO calendar date (or ISO timestamp prefix) as UTC epoch day without local time-zone drift. */
export function parseIsoDay(value:unknown):number|null{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value))return null;
 const day=value.slice(0,10),ms=Date.parse(day+'T00:00:00Z');
 return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===day?Math.trunc(ms/DAY_MS):null;
}

export function formatIsoDay(day:number):string{
 return new Date(day*DAY_MS).toISOString().slice(0,10);
}

/** Monday of the ISO week containing `day` (1970-01-01 was Thursday). */
export function mondayOfIsoWeek(day:number):number{
 const offset=(((day+3)%7)+7)%7;
 return day-offset;
}

export function daysInUtcMonth(year:number,month1Based:number):number{
 return new Date(Date.UTC(year,month1Based,0)).getUTCDate();
}

/** Shift anchor date by -1/+1 month (clamping month-end days) or -7/+7 days in week mode. */
export function shiftScheduleAnchor(anchorDate:string,mode:ScheduleMode,delta:-1|1):string{
 const parsed=parseIsoDay(anchorDate);
 if(parsed===null)return anchorDate;
 if(mode==='week')return formatIsoDay(parsed+delta*7);
 const [y,m,d]=formatIsoDay(parsed).split('-').map(Number);
 const monthIndex=y*12+(m-1)+delta;
 const nextYear=Math.floor(monthIndex/12),nextMonth=(((monthIndex%12)+12)%12)+1;
 const nextDay=Math.min(d,daysInUtcMonth(nextYear,nextMonth));
 return `${String(nextYear).padStart(4,'0')}-${String(nextMonth).padStart(2,'0')}-${String(nextDay).padStart(2,'0')}`;
}

export function formatSchedulePeriod(periodStart:string,periodEnd:string,mode:ScheduleMode):string{
 if(parseIsoDay(periodStart)===null||parseIsoDay(periodEnd)===null)return 'Unavailable';
 const start=new Date(periodStart+'T00:00:00Z'),end=new Date(periodEnd+'T00:00:00Z');
 if(mode==='month')return start.toLocaleDateString(undefined,{year:'numeric',month:'long',timeZone:'UTC'});
 const sameYear=periodStart.slice(0,4)===periodEnd.slice(0,4);
 const left=start.toLocaleDateString(undefined,{month:'short',day:'numeric',...(sameYear?{}:{year:'numeric'}),timeZone:'UTC'});
 const right=end.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
 return `${left} – ${right}`;
}

function rootFromArtifact(a:Artifact):ActivityRoot|null{
 if(a.family!=='specification'&&a.family!=='outline-specification'&&a.family!=='task-plan')return null;
 const created=parseIsoDay(a.data.date_created),updated=parseIsoDay(a.data.last_updated);
 const days=classifyScheduleState(a.status,a.lifecycle)==='superseded'
  ?(created!==null?[created]:updated!==null?[updated]:[])
  :[created,updated].filter((d):d is number=>d!==null).sort((x,y)=>x-y);
 if(!days.length)return null;
 const sourceSpecId=typeof a.data.source_spec_id==='string'?a.data.source_spec_id:a.data.source_spec_id===null?null:undefined;
 return {id:a.id,title:a.title,family:a.family,status:a.status,lifecycle:a.lifecycle,path:a.path,startDate:formatIsoDay(days[0]),endDate:formatIsoDay(days[days.length-1]),...(sourceSpecId!==undefined?{sourceSpecId}:{})};
}

/** Normalized admitted specifications, outlines, and lightweight task-plans with validated calendar spans. */
export function workspaceActivityRoots(workspace:Workspace):ActivityRoot[]{
 if(!workspace.available)return [];
 if(workspace.activityRoots){
  return workspace.activityRoots.flatMap(r=>{
   const s=parseIsoDay(r.startDate),e=parseIsoDay(r.endDate);
   if(s===null||e===null)return [];
   const start=Math.min(s,e),end=Math.max(s,e);
   return [{...r,startDate:formatIsoDay(start),endDate:formatIsoDay(end)}];
  });
 }
 const seen=new Set<string>(),out:ActivityRoot[]=[];
 for(const a of [...workspace.specifications,...workspace.artifacts.filter(item=>item.family==='task-plan')]){
  const key=a.family+':'+a.path;if(seen.has(key))continue;seen.add(key);
  const root=rootFromArtifact(a);if(root)out.push(root);
 }
 return out.sort((a,b)=>a.startDate.localeCompare(b.startDate)||b.endDate.localeCompare(a.endDate)||a.id.localeCompare(b.id));
}

/** Per-day creation counts across both specifications and lightweight task-plans (falls back to `workspace.activity` when roots are absent). */
export function inclusiveActivitySeries(workspace:Workspace):{date:string;count:number}[]{
 if(!workspace.available)return [];
 const roots=workspaceActivityRoots(workspace);
 if(!roots.length&&workspace.activityRoots===undefined)return workspace.activity;
 const counts=new Map<string,number>();
 for(const root of roots)counts.set(root.startDate,(counts.get(root.startDate)??0)+1);
 return [...counts].sort(([a],[b])=>a.localeCompare(b)).map(([date,count])=>({date,count}));
}

export interface ScheduleItem {
 key:string;
 workspaceId:string;
 workspaceSlug:string;
 colorIndex:number;
 id:string;
 title:string;
 family:ActivityRoot['family'];
 status:string|null;
 lifecycle:string;
 state:ScheduleItemState;
 path:string;
 startDate:string;
 endDate:string;
 startDay:number;
 endDay:number;
 spanDays:number;
}

export interface ScheduleDayCell {
 date:string;
 dayOfMonth:number;
 monthShort:string;
 isMonthStart:boolean;
 inPeriod:boolean;
 isToday:boolean;
 itemCount:number;
}

export interface ScheduleBarSegment {
 key:string;
 item:ScheduleItem;
 startCol:number;
 endCol:number;
 lane:number;
 continuesBefore:boolean;
 continuesAfter:boolean;
 clippedDays:number;
}

export interface ScheduleWeek {
 weekKey:string;
 days:ScheduleDayCell[];
 segments:ScheduleBarSegment[];
 laneCount:number;
}

export interface WorkspaceColorEntry {
 id:string;
 slug:string;
 available:boolean;
 colorIndex:number;
 periodItems:number;
 periodActiveDays:number;
 totalItems:number;
}

export interface WorkspaceTimeRow {
 workspaceId:string;
 slug:string;
 colorIndex:number;
 activeDays:number;
 itemDays:number;
 shareOfPeriod:number;
}

export interface WorkspaceSpecRow {
 workspaceId:string;
 slug:string;
 colorIndex:number;
 total:number;
 specs:number;
 taskPlans:number;
}

export interface ScheduleView {
 mode:ScheduleMode;
 anchorDate:string;
 periodStart:string;
 periodEnd:string;
 periodDays:number;
 isCurrentPeriod:boolean;
 latestActivityDate:string|null;
 weeks:ScheduleWeek[];
 legend:WorkspaceColorEntry[];
 timeByWorkspace:WorkspaceTimeRow[];
 specsByWorkspace:WorkspaceSpecRow[];
 totals:{items:number;specs:number;taskPlans:number;activeDays:number;itemDays:number;superseded:number;unavailableWorkspaces:number};
}

export function buildScheduleView(workspaces:readonly Workspace[],anchorDate:string,mode:ScheduleMode,todayDate:string,filterWorkspaceId:string|null=null,options:{includeSuperseded?:boolean}={}):ScheduleView{
 const todayDay=parseIsoDay(todayDate)??Math.trunc(Date.now()/DAY_MS);
 const anchorDay=parseIsoDay(anchorDate)??todayDay;
 const anchorIso=formatIsoDay(anchorDay);
 let periodStartDay:number,periodEndDay:number,gridStartDay:number,gridEndDay:number;
 if(mode==='month'){
  const [y,m]=anchorIso.split('-').map(Number);
  periodStartDay=parseIsoDay(`${String(y).padStart(4,'0')}-${String(m).padStart(2,'0')}-01`)!;
  const len=daysInUtcMonth(y,m);
  periodEndDay=periodStartDay+len-1;
  gridStartDay=mondayOfIsoWeek(periodStartDay);
  gridEndDay=mondayOfIsoWeek(periodEndDay)+6;
 }else{
  periodStartDay=mondayOfIsoWeek(anchorDay);
  periodEndDay=periodStartDay+6;
  gridStartDay=periodStartDay;
  gridEndDay=periodEndDay;
 }
 const periodDays=periodEndDay-periodStartDay+1;
 const ordered=workspacesByRecentActivity(workspaces);
 const colorMap=new Map<string,{slug:string;available:boolean;colorIndex:number;order:number}>();
 ordered.forEach((w,index)=>colorMap.set(w.id,{slug:w.slug,available:w.available,colorIndex:index%WORKSPACE_COLOR_SLOTS,order:index}));

 const rawItems:ScheduleItem[]=[];
 for(const w of ordered){
  if(!w.available)continue;
  const meta=colorMap.get(w.id)!;
  for(const root of workspaceActivityRoots(w)){
   const s=parseIsoDay(root.startDate),e=parseIsoDay(root.endDate);
   if(s===null||e===null)continue;
   const startDay=Math.min(s,e),endDay=Math.max(s,e);
   const state=classifyScheduleState(root.status,root.lifecycle);
   rawItems.push({
    key:`${w.id}:${root.family}:${root.path}`,
    workspaceId:w.id,
    workspaceSlug:w.slug,
    colorIndex:meta.colorIndex,
    id:root.id,
    title:root.title,
    family:root.family,
    status:root.status,
    lifecycle:root.lifecycle,
    state,
    path:root.path,
    startDate:formatIsoDay(startDay),
    endDate:formatIsoDay(endDay),
    startDay,
    endDay,
    spanDays:endDay-startDay+1,
   });
  }
 }

 const supersededInPeriod=rawItems.filter(item=>item.state==='superseded'&&item.endDay>=periodStartDay&&item.startDay<=periodEndDay).length;
 const allItems=options.includeSuperseded?rawItems:rawItems.filter(item=>item.state!=='superseded');
 let latestDay:number|null=null;
 for(const item of allItems){
  if(latestDay===null||item.endDay>latestDay)latestDay=item.endDay;
 }

 // Period-scoped workspace analytics (always computed across all available workspaces so legend & charts stay informative).
 const totalByWorkspace=new Map<string,number>();
 for(const item of allItems)totalByWorkspace.set(item.workspaceId,(totalByWorkspace.get(item.workspaceId)??0)+1);

 const periodItemsAll=allItems.filter(item=>item.endDay>=periodStartDay&&item.startDay<=periodEndDay);
 const wsCoveredDays=new Map<string,Set<number>>();
 const wsItemDays=new Map<string,number>();
 const wsSpecs=new Map<string,{specs:number;taskPlans:number}>();
 const unionActiveDays=new Set<number>();
 let totalSpecs=0,totalTaskPlans=0,totalItemDays=0;

 for(const item of periodItemsAll){
  const clipStart=Math.max(item.startDay,periodStartDay),clipEnd=Math.min(item.endDay,periodEndDay);
  const days=clipEnd-clipStart+1;
  wsItemDays.set(item.workspaceId,(wsItemDays.get(item.workspaceId)??0)+days);
  totalItemDays+=days;
  let covered=wsCoveredDays.get(item.workspaceId);
  if(!covered){covered=new Set<number>();wsCoveredDays.set(item.workspaceId,covered);}
  for(let d=clipStart;d<=clipEnd;d++){covered.add(d);unionActiveDays.add(d);}
  const counts=wsSpecs.get(item.workspaceId)??{specs:0,taskPlans:0};
  if(item.family==='task-plan'){counts.taskPlans++;totalTaskPlans++;}else{counts.specs++;totalSpecs++;}
  wsSpecs.set(item.workspaceId,counts);
 }

 const legend:WorkspaceColorEntry[]=ordered.map(w=>{
  const meta=colorMap.get(w.id)!;
  const specCounts=wsSpecs.get(w.id);
  return {
   id:w.id,
   slug:w.slug,
   available:w.available,
   colorIndex:meta.colorIndex,
   periodItems:(specCounts?.specs??0)+(specCounts?.taskPlans??0),
   periodActiveDays:wsCoveredDays.get(w.id)?.size??0,
   totalItems:totalByWorkspace.get(w.id)??0,
  };
 });

 const timeByWorkspace:WorkspaceTimeRow[]=ordered.flatMap(w=>{
  const activeDays=wsCoveredDays.get(w.id)?.size??0;
  if(!activeDays)return [];
  const meta=colorMap.get(w.id)!,itemDays=wsItemDays.get(w.id)??activeDays;
  return [{workspaceId:w.id,slug:w.slug,colorIndex:meta.colorIndex,activeDays,itemDays,shareOfPeriod:activeDays/periodDays,order:meta.order}];
 }).sort((a,b)=>b.activeDays-a.activeDays||b.itemDays-a.itemDays||a.order-b.order)
  .map(({workspaceId,slug,colorIndex,activeDays,itemDays,shareOfPeriod})=>({workspaceId,slug,colorIndex,activeDays,itemDays,shareOfPeriod}));

 const specsByWorkspace:WorkspaceSpecRow[]=ordered.flatMap(w=>{
  const counts=wsSpecs.get(w.id);
  if(!counts||counts.specs+counts.taskPlans===0)return [];
  const meta=colorMap.get(w.id)!,total=counts.specs+counts.taskPlans;
  return [{workspaceId:w.id,slug:w.slug,colorIndex:meta.colorIndex,total,specs:counts.specs,taskPlans:counts.taskPlans,order:meta.order}];
 }).sort((a,b)=>b.total-a.total||b.specs-a.specs||a.order-b.order)
  .map(({workspaceId,slug,colorIndex,total,specs,taskPlans})=>({workspaceId,slug,colorIndex,total,specs,taskPlans}));

 const visibleItems=filterWorkspaceId?allItems.filter(item=>item.workspaceId===filterWorkspaceId):allItems;
 const weeks:ScheduleWeek[]=[];
 for(let weekMon=gridStartDay;weekMon<=gridEndDay;weekMon+=7){
  const weekSun=weekMon+6;
  const overlapping=visibleItems
   .filter(item=>item.endDay>=weekMon&&item.startDay<=weekSun)
   .sort((a,b)=>{
    const supDiff=Number(a.state==='superseded')-Number(b.state==='superseded');
    if(supDiff!==0)return supDiff;
    const aStart=Math.max(a.startDay,weekMon),bStart=Math.max(b.startDay,weekMon);
    if(aStart!==bStart)return aStart-bStart;
    const aLen=Math.min(a.endDay,weekSun)-aStart,bLen=Math.min(b.endDay,weekSun)-bStart;
    if(aLen!==bLen)return bLen-aLen;
    if(a.spanDays!==b.spanDays)return b.spanDays-a.spanDays;
    if(a.family!==b.family)return a.family==='task-plan'?1:-1;
    return a.title.localeCompare(b.title)||a.key.localeCompare(b.key);
   });

  const laneEnds:number[]=[];
  const segments:ScheduleBarSegment[]=[];
  for(const item of overlapping){
   const segStart=Math.max(item.startDay,weekMon),segEnd=Math.min(item.endDay,weekSun);
   const startCol=segStart-weekMon,endCol=segEnd-weekMon;
   let lane=laneEnds.findIndex(endColPrev=>endColPrev<startCol);
   if(lane===-1){lane=laneEnds.length;laneEnds.push(endCol);}else laneEnds[lane]=endCol;
   segments.push({
    key:`${item.key}@${formatIsoDay(weekMon)}`,
    item,
    startCol,
    endCol,
    lane,
    continuesBefore:item.startDay<weekMon,
    continuesAfter:item.endDay>weekSun,
    clippedDays:segEnd-segStart+1,
   });
  }

  const days:ScheduleDayCell[]=[];
  for(let offset=0;offset<7;offset++){
   const d=weekMon+offset,iso=formatIsoDay(d);
   const dayOfMonth=Number(iso.slice(8,10));
   const monthShort=new Date(iso+'T00:00:00Z').toLocaleDateString(undefined,{month:'short',timeZone:'UTC'});
   const itemCount=overlapping.filter(item=>item.startDay<=d&&item.endDay>=d).length;
   days.push({
    date:iso,
    dayOfMonth,
    monthShort,
    isMonthStart:dayOfMonth===1,
    inPeriod:d>=periodStartDay&&d<=periodEndDay,
    isToday:d===todayDay,
    itemCount,
   });
  }
  weeks.push({weekKey:formatIsoDay(weekMon),days,segments,laneCount:laneEnds.length});
 }

 return {
  mode,
  anchorDate:anchorIso,
  periodStart:formatIsoDay(periodStartDay),
  periodEnd:formatIsoDay(periodEndDay),
  periodDays,
  isCurrentPeriod:todayDay>=periodStartDay&&todayDay<=periodEndDay,
  latestActivityDate:latestDay===null?null:formatIsoDay(latestDay),
  weeks,
  legend,
  timeByWorkspace,
  specsByWorkspace,
  totals:{
   items:periodItemsAll.length,
   specs:totalSpecs,
   taskPlans:totalTaskPlans,
   activeDays:unionActiveDays.size,
   itemDays:totalItemDays,
   superseded:supersededInPeriod,
   unavailableWorkspaces:workspaces.filter(w=>!w.available).length,
  },
 };
}
