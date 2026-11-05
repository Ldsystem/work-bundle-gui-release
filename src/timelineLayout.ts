import type {TimelinePlan, TimelineTask} from '../shared/contracts.ts';
import {formatTimestamp} from './format.ts';
import {elapsedLabel} from './state.ts';

/** SVG user-space geometry of the task timeline; the drawing scales to its container width. */
export const TIMELINE={width:1000,top:12,spine:34,cardX:56,cardWidth:924,phaseHead:44,rowGap:12,phaseGap:10} as const;

/** Approximate characters per wrapped line inside a card, per text style (kept slightly conservative). */
const PER_LINE={title:88,id:112,purpose:112,facts:120,note:126};
/** Line heights in user units matching `.task-card` typography. */
const LINE={title:30,id:22,purpose:20,facts:24,note:17};
const CARD_CHROME=26,CARD_GAP=5,SLACK=6;
const lines=(text:string,perLine:number)=>Math.max(1,Math.ceil(text.length/perLine));

/** Text lines a task card renders, in order, mirroring TaskTimeline's markup. */
export function taskCardText(task:TimelineTask):{kind:keyof typeof LINE;text:string}[]{
 const estimate=task.elapsedEstimate;
 return [
  {kind:'title',text:task.title},
  {kind:'id',text:task.id+' · '+task.path},
  {kind:'facts',text:task.repositoryIds===undefined?'Repositories not declared':task.repositoryIds.length?task.repositoryIds.join(' · '):'No repositories'},
  {kind:'purpose',text:task.purpose||'Purpose not declared.'},
  {kind:'facts',text:'Declared status: '+(task.status??'not declared')+' Start estimate → acceptance: '+elapsedLabel(estimate)},
  {kind:'note',text:'Wall-clock estimate including waiting and review. Basis: '+(estimate?.basis??'Endpoints unavailable.')},
  ...(estimate?.endpoints?[{kind:'note' as const,text:'Recorded endpoints: '+formatTimestamp(estimate.endpoints.startedAt)+' → '+formatTimestamp(estimate.endpoints.acceptedAt)}]:[]),
  ...task.timing.timestamps.map(stamp=>({kind:'note' as const,text:`Metadata date · ${stamp.field} (${stamp.meaning}): ${formatTimestamp(stamp.value)} · ${stamp.precision} precision · source timezone: ${stamp.timezone??'unavailable'}`})),
 ];
}

/** Content-estimated card height: padding and border, wrapped lines per style, and the gaps between blocks. */
export function estimateTaskCardHeight(task:TimelineTask):number{
 const blocks=taskCardText(task);
 return CARD_CHROME+SLACK+blocks.reduce((sum,{kind,text})=>sum+lines(text,PER_LINE[kind])*LINE[kind],0)+CARD_GAP*(blocks.length-1);
}

export interface TimelineRow {task:TimelineTask;y:number;height:number}
export interface TimelinePhaseBand {id:string;path:string;label:string;y:number;end:number;status:string|null}
/** Stable, data-driven positions: plan order top to bottom, each card as tall as its estimated content. */
export function layoutTimeline(plan:TimelinePlan):{rows:TimelineRow[];phases:TimelinePhaseBand[];height:number}{
 let y:number=TIMELINE.top;const rows:TimelineRow[]=[],phases:TimelinePhaseBand[]=[];
 for(const phase of plan.phases){
  const start=y;y+=TIMELINE.phaseHead;
  for(const task of phase.tasks){const height=estimateTaskCardHeight(task);rows.push({task,y,height});y+=height+TIMELINE.rowGap;}
  phases.push({id:phase.id,path:phase.path,label:phase.title,y:start,end:Math.max(start+TIMELINE.phaseHead,y-TIMELINE.rowGap+8),status:phase.status});
  y=Math.max(start+TIMELINE.phaseHead,y-TIMELINE.rowGap+8)+TIMELINE.phaseGap;
 }
 return {rows,phases,height:Math.max(rows.length?0:110,y)};
}
