import type {StageCounts,TimelinePhase,TimelinePlan,TimelineTask} from '../../shared/contracts.ts';
import type {Selection} from '../state.ts';
import type {Segment} from './viz/StackedBar.tsx';

export type TaskStatusBucket='blocked'|'in_progress'|'completed'|'accepted'|'planned';
export type TaskStatusFilter='all'|TaskStatusBucket;
export type TaskDrawerTab='overview'|'validation'|'reviews'|'live';

export const TASK_STATUS_FILTERS:ReadonlyArray<{id:TaskStatusFilter;label:string}>=[
 {id:'all',label:'All'},
 {id:'blocked',label:'Blocked'},
 {id:'in_progress',label:'In Progress'},
 {id:'completed',label:'Completed'},
 {id:'accepted',label:'Accepted'},
 {id:'planned',label:'Planned'},
];

export const TASK_DRAWER_TABS:ReadonlyArray<{id:TaskDrawerTab;label:string}>=[
 {id:'overview',label:'Overview & Steps'},
 {id:'validation',label:'Validation & Files'},
 {id:'reviews',label:'Reviews & Acceptance'},
 {id:'live',label:'Live Workers'},
];

export function defaultDrawerTab(selection:Pick<Selection,'category'|'itemRef'>):TaskDrawerTab {
 return selection.category||selection.itemRef?'validation':'overview';
}

export function classifyTaskBucket(task:TimelineTask):TaskStatusBucket {
 if(task.acceptanceStatus==='accepted')return 'accepted';
 if(task.acceptanceStatus==='blocked')return 'blocked';
 if(task.acceptanceStatus==='in-progress')return 'in_progress';
 if(task.acceptanceStatus==='completed')return 'completed';
 const status=(task.status??'').trim().toLowerCase().replaceAll('-','_');
 if(status==='accepted'||status==='verified'||status==='closed')return 'accepted';
 if(status==='blocked'||status==='failed'||status==='rejected')return 'blocked';
 if(status==='in_progress'||status==='active'||status==='executing'||status==='reviewing'||status==='in_review')return 'in_progress';
 if(status==='completed'||status==='done'||status==='implemented')return 'completed';
 return 'planned';
}

export function computeStageCounts(tasks:readonly TimelineTask[],declared?:StageCounts):StageCounts {
 if(declared&&typeof declared.total==='number')return declared;
 const counts:StageCounts={total:tasks.length,planned:0,inProgress:0,completed:0,blocked:0,accepted:0};
 for(const task of tasks){
  const bucket=classifyTaskBucket(task);
  if(bucket==='accepted')counts.accepted++;
  else if(bucket==='blocked')counts.blocked++;
  else if(bucket==='in_progress')counts.inProgress++;
  else if(bucket==='completed')counts.completed++;
  else counts.planned++;
 }
 return counts;
}

export function stageCountForFilter(counts:StageCounts,filter:TaskStatusFilter):number {
 switch(filter){
  case 'all':return counts.total;
  case 'blocked':return counts.blocked;
  case 'in_progress':return counts.inProgress;
  case 'completed':return counts.completed;
  case 'accepted':return counts.accepted;
  case 'planned':return counts.planned;
 }
}

export function stageProgressSegments(counts:StageCounts):Segment[] {
 return [
  {key:'accepted',label:'Accepted',value:counts.accepted,tone:'green'},
  {key:'completed',label:'Completed',value:counts.completed,tone:'blue'},
  {key:'inProgress',label:'In progress',value:counts.inProgress,tone:'cyan'},
  {key:'blocked',label:'Blocked',value:counts.blocked,tone:'red'},
  {key:'planned',label:'Planned',value:counts.planned,tone:'muted'},
 ];
}

export function progressSummary(counts:StageCounts):{done:number;total:number;percent:number} {
 const done=Math.min(counts.total,counts.accepted+counts.completed);
 const percent=counts.total>0?Math.round((done/counts.total)*100):0;
 return {done,total:counts.total,percent};
}

export function taskMatchesFilter(task:TimelineTask,statusFilter:TaskStatusFilter,searchQuery:string):boolean {
 if(statusFilter!=='all'&&classifyTaskBucket(task)!==statusFilter)return false;
 const needle=searchQuery.trim().toLowerCase();
 if(!needle)return true;
 const haystack=[
  task.id,
  task.title,
  task.purpose,
  task.objective??'',
  task.status??'',
  task.bindingSummary??'',
  task.runtimeProgress?.owner??'',
  task.runtimeProgress?.note??'',
  task.reviewStatus??'',
  task.acceptanceStatus??'',
  ...(task.repositoryIds??[]),
  ...(task.targetFiles??[]),
  ...(task.sourceFiles??[]),
 ].join(' ').toLowerCase();
 return haystack.includes(needle);
}

export interface FilteredTimelinePhase {
 phase:TimelinePhase;
 counts:StageCounts;
 tasks:TimelineTask[];
}

export interface FilteredTimelinePlan {
 plan:TimelinePlan;
 counts:StageCounts;
 phases:FilteredTimelinePhase[];
 matchedTasks:number;
}

export function filterPlanTasks(plan:TimelinePlan,statusFilter:TaskStatusFilter,searchQuery:string,selectedTaskPath=''):FilteredTimelinePlan {
 const allTasks=plan.phases.flatMap(ph=>ph.tasks);
 const counts=computeStageCounts(allTasks,plan.stageCounts);
 let matchedTasks=0;
 const phases:FilteredTimelinePhase[]=plan.phases.map(phase=>{
  const phaseCounts=computeStageCounts(phase.tasks,phase.stageCounts);
  const tasks=phase.tasks.filter(task=>task.path===selectedTaskPath||taskMatchesFilter(task,statusFilter,searchQuery));
  matchedTasks+=tasks.length;
  return {phase,counts:phaseCounts,tasks};
 });
 return {plan,counts,phases,matchedTasks};
}
