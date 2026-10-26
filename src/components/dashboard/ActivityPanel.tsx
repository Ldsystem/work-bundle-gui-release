import type {CSSProperties} from 'react';
import {CalendarDays} from 'lucide-react';
import type {Workspace} from '../../../shared/contracts.ts';
import {ACTIVITY_WEEKS, activityCalendar, activityContribution, calendarWeeks} from '../../dashboard.ts';
import {BarList} from '../viz/BarList.tsx';
import {Clip} from '../viz/Clip.tsx';
import {Heatmap, HeatmapLegend} from '../viz/Heatmap.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {formatCount, shortDate} from './display.ts';

const plural=(n:number,one:string,many=one+'s')=>formatCount(n)+' '+(n===1?one:many);

export function ActivityPanel({workspaces,endDay}:{workspaces:Workspace[];endDay:string}){
 const calendar=activityCalendar(workspaces.map(w=>w.activity),endDay,ACTIVITY_WEEKS,'window');
 const weeks=calendarWeeks(calendar),contribution=activityContribution(workspaces,calendar.start,calendar.end);
 const unavailable=workspaces.filter(w=>!w.available).length;
 const range=calendar.start&&calendar.end?`${shortDate(calendar.start)} – ${shortDate(calendar.end)}`:'';
 return <HudPanel id="activity" title="Specification activity" icon={CalendarDays} className="activity-panel" aside={calendar.weeks.length>0&&<HeatmapLegend max={calendar.max}/>}>
  <div className="activity-body" style={{'--weeks':calendar.weeks.length||26} as CSSProperties}>
   <div className="activity-heat">
    {calendar.weeks.length?<Heatmap weeks={calendar.weeks} max={calendar.max} label={`Specifications created per day, ${range}: ${plural(calendar.total,'specification')} on ${plural(calendar.activeDays,'active day')}${calendar.busiest?`, busiest ${shortDate(calendar.busiest.date)} with ${calendar.busiest.count}`:''}.`} cellLabel={d=>`${shortDate(d.date)}: ${plural(d.count,'specification')} created`}/>
     :<p className="empty">No recorded specification creation dates.</p>}
   </div>
   {calendar.weeks.length>0&&<>
    <dl className="stat-grid activity-stats">
     <div><dt>Created</dt><dd className="mono">{formatCount(calendar.total)}</dd></div>
     <div><dt>Active days</dt><dd className="mono">{formatCount(calendar.activeDays)}</dd></div>
     <div><dt>Busiest day</dt><dd>{calendar.busiest?<><b className="mono">{calendar.busiest.count}</b> <small>{shortDate(calendar.busiest.date)}</small></>:'None'}</dd></div>
     <div><dt>Busiest week</dt><dd>{weeks.busiest?<><b className="mono">{weeks.busiest.count}</b> <small>from {shortDate(weeks.busiest.from)}</small></>:'None'}</dd></div>
    </dl>
    <section className="activity-contribution" aria-labelledby="activity-by-workspace"><h3 id="activity-by-workspace">By workspace</h3>
     <div className="contribution-list" style={{'--rows':Math.max(1,Math.ceil(contribution.length/2))} as CSSProperties}><BarList label="Specifications created per workspace in this range" empty="No workspace recorded a creation in this range."
      items={contribution.map(c=>({key:c.id,value:c.count,display:formatCount(c.count),label:<Clip text={c.slug}/>}))}/></div>
    </section>
   </>}
  </div>
  <p className="panel-foot">Recorded <code className="mono">date_created</code> of specifications across available workspaces, {range||'no range'} ({ACTIVITY_WEEKS} ISO weeks, {weeks.activeWeeks} with activity).{calendar.earlier.days>0&&` ${plural(calendar.earlier.count,'specification')} on ${plural(calendar.earlier.days,'earlier day')} fall outside this range.`}{calendar.rejected>0&&` ${plural(calendar.rejected,'entry','entries')} with an unrecognised date ${calendar.rejected===1?'is':'are'} not shown.`}{unavailable>0&&` ${plural(unavailable,'unavailable workspace')} contribute${unavailable===1?'s':''} no dates.`}</p>
 </HudPanel>;
}
