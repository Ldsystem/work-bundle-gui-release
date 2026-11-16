import type {CSSProperties} from 'react';
import {CalendarDays} from 'lucide-react';
import type {Workspace} from '../../../shared/contracts.ts';
import {inclusiveActivitySeries, workspaceActivityRoots} from '../../activitySchedule.ts';
import {ACTIVITY_WEEKS, activityCalendar, calendarWeeks} from '../../dashboard.ts';
import {Heatmap, HeatmapLegend} from '../viz/Heatmap.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {formatCount, shortDate} from './display.ts';

const plural=(n:number,one:string,many=one+'s')=>formatCount(n)+' '+(n===1?one:many);

export function ActivityPanel({workspaces,endDay,onSelectDate}:{workspaces:Workspace[];endDay:string;onSelectDate?:(date:string)=>void}){
 const calendar=activityCalendar(workspaces.map(inclusiveActivitySeries),endDay,ACTIVITY_WEEKS,'window');
 const weeks=calendarWeeks(calendar);
 const unavailable=workspaces.filter(w=>!w.available).length;
 const range=calendar.start&&calendar.end?`${shortDate(calendar.start)} – ${shortDate(calendar.end)}`:'';
 let inRangeSpecs=0,inRangePlans=0;
 if(calendar.start&&calendar.end){
  for(const w of workspaces){
   for(const root of workspaceActivityRoots(w)){
    if(root.startDate<calendar.start||root.startDate>calendar.end)continue;
    if(root.family==='task-plan')inRangePlans++;else inRangeSpecs++;
   }
  }
 }
 return <HudPanel id="activity" title="Specification & plan pulse" icon={CalendarDays} className="activity-panel" aside={calendar.weeks.length>0&&<HeatmapLegend max={calendar.max}/>}>
  <div className="activity-body" style={{'--weeks':calendar.weeks.length||26} as CSSProperties}>
   <div className="activity-heat">
    {calendar.weeks.length?<Heatmap weeks={calendar.weeks} max={calendar.max} onSelectDay={onSelectDate} label={`Specifications and lightweight task-plans created per day, ${range}: ${plural(calendar.total,'item')} on ${plural(calendar.activeDays,'active day')}${calendar.busiest?`, busiest ${shortDate(calendar.busiest.date)} with ${calendar.busiest.count}`:''}.`} cellLabel={d=>`${shortDate(d.date)}: ${plural(d.count,'spec or task-plan')} created${onSelectDate?' (click to view in calendar)':''}`}/>
     :<p className="empty">No recorded specification or task-plan creation dates.</p>}
   </div>
   {calendar.weeks.length>0&&<dl className="stat-grid activity-stats">
    <div>
     <dt>Created (26w)</dt>
     <dd>
      <b className="mono">{formatCount(calendar.total)}</b>
      {(inRangeSpecs>0||inRangePlans>0)&&<small>{inRangeSpecs} specs · {inRangePlans} plans</small>}
     </dd>
    </div>
    <div>
     <dt>Active days</dt>
     <dd>
      <b className="mono">{formatCount(calendar.activeDays)}</b>
      <small>{weeks.activeWeeks} of {ACTIVITY_WEEKS} weeks</small>
     </dd>
    </div>
    <div><dt>Busiest day</dt><dd>{calendar.busiest?<><b className="mono">{calendar.busiest.count}</b> <small>{shortDate(calendar.busiest.date)}</small></>:'None'}</dd></div>
    <div><dt>Busiest week</dt><dd>{weeks.busiest?<><b className="mono">{weeks.busiest.count}</b> <small>from {shortDate(weeks.busiest.from)}</small></>:'None'}</dd></div>
   </dl>}
  </div>
  <p className="panel-foot">Recorded <code className="mono">date_created</code> of specifications, outlines, and lightweight <code className="mono">task-plan</code> records across available workspaces, {range||'no range'}.{onSelectDate&&calendar.weeks.length>0?' Click any day cell to inspect that period in the calendar below.':''}{calendar.earlier.days>0&&` ${plural(calendar.earlier.count,'item')} on ${plural(calendar.earlier.days,'earlier day')} fall outside this window.`}{calendar.rejected>0&&` ${plural(calendar.rejected,'entry','entries')} with an unrecognised date ${calendar.rejected===1?'is':'are'} not shown.`}{unavailable>0&&` ${plural(unavailable,'unavailable workspace')} contribute${unavailable===1?'s':''} no dates.`}</p>
 </HudPanel>;
}
