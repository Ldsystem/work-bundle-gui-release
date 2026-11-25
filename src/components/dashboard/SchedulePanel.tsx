import {useState, type CSSProperties} from 'react';
import {CalendarRange, ChevronLeft, ChevronRight, X} from 'lucide-react';
import type {Workspace} from '../../../shared/contracts.ts';
import {
 buildScheduleView,
 formatSchedulePeriod,
 shiftScheduleAnchor,
 type ScheduleItem,
 type ScheduleMode,
} from '../../activitySchedule.ts';
import {Clip} from '../viz/Clip.tsx';
import {Badge} from '../viz/Badge.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {formatCount, shortDate, statusTone} from './display.ts';

const WEEKDAYS=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'] as const;
const MONTH_DEFAULT_LANES=4;
const WEEK_DEFAULT_LANES=14;

const familyLabel=(family:ScheduleItem['family'])=>
 family==='task-plan'?'Task plan':family==='outline-specification'?'Outline spec':'Specification';

const plural=(n:number,one:string,many=one+'s')=>`${formatCount(n)} ${n===1?one:many}`;

export interface SchedulePanelProps {
 workspaces:Workspace[];
 endDay:string;
 anchorDate:string;
 onAnchorChange:(next:string)=>void;
 onOpenItem:(item:ScheduleItem)=>void;
}

export function SchedulePanel({workspaces,endDay,anchorDate,onAnchorChange,onOpenItem}:SchedulePanelProps){
 const [mode,setMode]=useState<ScheduleMode>('month');
 const [filterWorkspaceId,setFilterWorkspaceId]=useState<string|null>(null);
 const [showSuperseded,setShowSuperseded]=useState(false);
 const [expandedWeeks,setExpandedWeeks]=useState<Record<string,boolean>>({});
 const [focusedItem,setFocusedItem]=useState<ScheduleItem|null>(null);

 const activeFilter=filterWorkspaceId&&workspaces.some(w=>w.id===filterWorkspaceId&&w.available)?filterWorkspaceId:null;
 const view=buildScheduleView(workspaces,anchorDate,mode,endDay,activeFilter,{includeSuperseded:showSuperseded});
 const periodLabel=formatSchedulePeriod(view.periodStart,view.periodEnd,mode);
 const defaultLaneCap=mode==='month'?MONTH_DEFAULT_LANES:WEEK_DEFAULT_LANES;
 const filteredSlug=activeFilter?view.legend.find(w=>w.id===activeFilter)?.slug:undefined;
 const maxTimeDays=Math.max(1,...view.timeByWorkspace.map(r=>r.activeDays));
 const maxSpecCount=Math.max(1,...view.specsByWorkspace.map(r=>r.total));
 const totalTimeSum=view.timeByWorkspace.reduce((s,r)=>s+r.activeDays,0);
 const totalSpecSum=view.specsByWorkspace.reduce((s,r)=>s+r.total,0);

 const toggleWeek=(weekKey:string)=>setExpandedWeeks(prev=>({...prev,[weekKey]:!prev[weekKey]}));

 const controls=<div className="schedule-toolbar" role="toolbar" aria-label="Calendar controls">
  <div className="segmented" role="group" aria-label="Calendar span">
   <button type="button" aria-pressed={mode==='month'} onClick={()=>setMode('month')}>Month</button>
   <button type="button" aria-pressed={mode==='week'} onClick={()=>setMode('week')}>Week</button>
  </div>
  <div className="schedule-nav" role="group" aria-label="Period navigation">
   <button type="button" className="icon-button" aria-label={mode==='month'?'Previous month':'Previous week'} title={mode==='month'?'Previous month':'Previous week'} onClick={()=>onAnchorChange(shiftScheduleAnchor(view.anchorDate,mode,-1))}><ChevronLeft size={15} aria-hidden="true"/></button>
   <span className="schedule-period-label mono">{periodLabel}</span>
   <button type="button" className="schedule-today" disabled={view.isCurrentPeriod} onClick={()=>onAnchorChange(endDay)}>Today</button>
   <button type="button" className="icon-button" aria-label={mode==='month'?'Next month':'Next week'} title={mode==='month'?'Next month':'Next week'} onClick={()=>onAnchorChange(shiftScheduleAnchor(view.anchorDate,mode,1))}><ChevronRight size={15} aria-hidden="true"/></button>
  </div>
 </div>;

 return <HudPanel id="activity-schedule" title="Workspace activity calendar" icon={CalendarRange} className="schedule-panel" aside={controls}>
  <div className="schedule-layout">
   <div className="schedule-calendar-col">
    <div className="schedule-summary-bar">
     <span className="muted">
      <b className="mono">{formatCount(view.totals.items)}</b> {view.totals.items===1?'item':'items'}
      {(view.totals.specs>0||view.totals.taskPlans>0)&&<> ({view.totals.specs} {view.totals.specs===1?'spec':'specs'} · {view.totals.taskPlans} {view.totals.taskPlans===1?'task plan':'task plans'})</>}
      {' · '}
      <b className="mono">{view.totals.activeDays}</b>/{view.periodDays} active days
     </span>
     {filteredSlug&&<button type="button" className="schedule-filter-chip" onClick={()=>setFilterWorkspaceId(null)} aria-label={`Clear workspace filter ${filteredSlug}`}>
      <span>Workspace: <b>{filteredSlug}</b></span><X size={12} aria-hidden="true"/>
     </button>}
     {(view.totals.superseded>0||showSuperseded)&&<button type="button" className="schedule-superseded-toggle" aria-pressed={showSuperseded} onClick={()=>setShowSuperseded(v=>!v)}>
      {showSuperseded?`Hide superseded (${formatCount(view.totals.superseded)})`:`Show ${formatCount(view.totals.superseded)} superseded`}
     </button>}
     {view.totals.items===0&&view.latestActivityDate&&view.latestActivityDate<view.periodStart&&<button type="button" className="link-button schedule-jump" onClick={()=>onAnchorChange(view.latestActivityDate!)}>
      Jump to latest ({shortDate(view.latestActivityDate)})
     </button>}
    </div>

    <div className={'schedule-calendar is-'+mode} role="region" aria-label={`${periodLabel} specification and task-plan calendar`}>
     <div className="schedule-weekdays" aria-hidden="true">
      {WEEKDAYS.map(day=><span key={day}>{day}</span>)}
     </div>
     <div className="schedule-weeks">
      {view.weeks.map(week=>{
       const expanded=!!expandedWeeks[week.weekKey];
       const visibleSegments=expanded?week.segments:week.segments.filter(s=>s.lane<defaultLaneCap);
       const hiddenCount=week.segments.length-visibleSegments.length;
       const visibleLanes=Math.min(week.laneCount,expanded?week.laneCount:defaultLaneCap);
       return <div className={'schedule-week'+(week.segments.length===0?' is-idle':'')} key={week.weekKey}>
        <div className="schedule-day-grid" aria-hidden="true">
         {week.days.map(d=><div key={d.date} className={'schedule-day-cell'+(!d.inPeriod?' is-outside':'')+(d.isToday?' is-today':'')}/>)}
        </div>
        <div className="schedule-day-headers">
         {week.days.map((d,idx)=><div key={d.date} className={'schedule-day-num'+(!d.inPeriod?' is-outside':'')+(d.isToday?' is-today':'')}>
          <span className="day-badge mono">{d.isMonthStart||(mode==='week'&&idx===0)?`${d.monthShort} ${d.dayOfMonth}`:d.dayOfMonth}</span>
         </div>)}
        </div>
        {visibleSegments.length>0&&<div className="schedule-bars" style={{'--lanes':Math.max(1,visibleLanes)} as CSSProperties}>
         {visibleSegments.map(seg=>{
          const item=seg.item;
          const spanText=item.startDate===item.endDate?shortDate(item.startDate):`${shortDate(item.startDate)} – ${shortDate(item.endDate)}`;
          const stateText=item.status??item.state;
          const lifecycleText=item.lifecycle==='archived'?', archived':'';
          const tip=`${item.workspaceSlug} · ${familyLabel(item.family)} (${stateText}${lifecycleText}): ${item.title} (${spanText}, ${plural(item.spanDays,'day')})`;
          const showSpanBadge=item.spanDays>1||mode==='week'||seg.endCol>seg.startCol;
          return <button
           key={seg.key}
           type="button"
           className={'cal-bar ws-c'+item.colorIndex+' is-'+item.state+(item.lifecycle==='archived'?' is-archived':'')+(item.family==='task-plan'?' is-task-plan':item.family==='outline-specification'?' is-outline':'')+(seg.continuesBefore?' is-cont-start':'')+(seg.continuesAfter?' is-cont-end':'')}
           style={{gridColumn:`${seg.startCol+1} / ${seg.endCol+2}`,gridRow:seg.lane+1}}
           title={tip}
           aria-label={tip}
           onMouseEnter={()=>setFocusedItem(item)}
           onMouseLeave={()=>setFocusedItem(cur=>cur?.key===item.key?null:cur)}
           onFocus={()=>setFocusedItem(item)}
           onBlur={()=>setFocusedItem(cur=>cur?.key===item.key?null:cur)}
           onClick={()=>onOpenItem(item)}
          >
           {seg.continuesBefore&&<span className="cal-bar-cont" aria-hidden="true">‹</span>}
           {item.family==='task-plan'&&<span className="cal-bar-kind">Plan</span>}
           {item.family==='outline-specification'&&<span className="cal-bar-kind">Outline</span>}
           <span className="cal-bar-title">{item.title}</span>
           {item.state==='superseded'&&<span className="cal-bar-state">Superseded</span>}
           {item.state==='stopped'&&<span className="cal-bar-state">Stopped</span>}
           {showSpanBadge&&<span className="cal-bar-span mono">{item.spanDays}d</span>}
           {seg.continuesAfter&&<span className="cal-bar-cont" aria-hidden="true">›</span>}
          </button>;
         })}
        </div>}
        {(hiddenCount>0||(expanded&&week.laneCount>defaultLaneCap))&&<div className="schedule-week-more">
         <button type="button" className="schedule-more-btn mono" aria-expanded={expanded} onClick={()=>toggleWeek(week.weekKey)}>
          {expanded?'Show fewer':`+${hiddenCount} more in week`}
         </button>
        </div>}
       </div>;
      })}
     </div>
    </div>

    <div className="schedule-inspect" aria-live="polite">
     {focusedItem?<>
      <span className={'ws-pill ws-c'+focusedItem.colorIndex}><i className="ws-swatch" aria-hidden="true"/>{focusedItem.workspaceSlug}</span>
      <span className="chip">{familyLabel(focusedItem.family)}</span>
      <Badge tone={statusTone(focusedItem.status??focusedItem.state)} dot>{focusedItem.status??focusedItem.state}</Badge>
      <span className="chip">{focusedItem.lifecycle}</span>
      <strong className="schedule-inspect-title">{focusedItem.title}</strong>
      <span className="schedule-inspect-span mono">
       {focusedItem.startDate===focusedItem.endDate?focusedItem.startDate:`${focusedItem.startDate} → ${focusedItem.endDate}`} · {plural(focusedItem.spanDays,'day')}
      </span>
     </>:<span className="muted">Hover or focus any colored bar to inspect its full title and date span, or click to open it in Workspace → Specifications.</span>}
    </div>
   </div>

   <aside className="schedule-side-col" aria-label="Workspace color legend and period breakdowns">
    <section className="schedule-card" aria-labelledby="schedule-legend-title">
     <div className="schedule-card-head">
      <h3 id="schedule-legend-title">Workspace color table</h3>
      {activeFilter&&<button type="button" className="link-button" onClick={()=>setFilterWorkspaceId(null)}>All</button>}
     </div>
     {view.legend.length?<div className="ws-legend-grid" role="group" aria-label="Filter calendar by workspace">
      {view.legend.map(entry=>{
       const selected=activeFilter===entry.id;
       const dimmed=activeFilter!==null&&!selected;
       return <button
        key={entry.id}
        type="button"
        disabled={!entry.available}
        aria-pressed={selected}
        className={'ws-legend-item ws-c'+entry.colorIndex+(!entry.available?' is-unavailable':'')+(selected?' is-selected':'')+(dimmed?' is-dimmed':'')}
        title={entry.available?`${entry.slug}: ${plural(entry.periodItems,'item')} in this ${mode} (${plural(entry.totalItems,'total root')}) — click to ${selected?'clear filter':'filter calendar'}`:`${entry.slug}: unavailable`}
        onClick={()=>setFilterWorkspaceId(cur=>cur===entry.id?null:entry.id)}
       >
        <i className="ws-swatch" aria-hidden="true"/>
        <Clip text={entry.slug} focusable={false} className="ws-legend-name"/>
        <span className="ws-legend-count mono">{entry.available?entry.periodItems:'—'}</span>
       </button>;
      })}
     </div>:<p className="muted schedule-card-empty">No registered workspaces.</p>}
    </section>

    <section className="schedule-card" aria-labelledby="schedule-time-title">
     <div className="schedule-card-head">
      <h3 id="schedule-time-title">Workspace time-consumption <span className="muted">· {mode}</span></h3>
      <span className="mono muted schedule-card-total">{view.totals.activeDays}/{view.periodDays}d</span>
     </div>
     {view.timeByWorkspace.length?<>
      <div className="ws-share-track" role="img" aria-label={`Active day share across workspaces in ${periodLabel}`}>
       {view.timeByWorkspace.map(row=><span key={row.workspaceId} className={'ws-share-seg ws-c'+row.colorIndex} style={{width:`${row.activeDays/Math.max(1,totalTimeSum)*100}%`}} title={`${row.slug}: ${plural(row.activeDays,'active day')} (${plural(row.itemDays,'item-day')})`}/>)}
      </div>
      <ul className="ws-metric-list" aria-label={`Active days per workspace in ${periodLabel}`}>
       {view.timeByWorkspace.map(row=><li key={row.workspaceId} className={'ws-metric-row ws-c'+row.colorIndex}>
        <div className="ws-metric-top">
         <span className="ws-metric-label"><i className="ws-swatch" aria-hidden="true"/><Clip text={row.slug}/></span>
         <span className="ws-metric-val mono">{row.activeDays}d{row.itemDays>row.activeDays&&<small> · {row.itemDays} item-d</small>}</span>
        </div>
        <div className="ws-bar-track" aria-hidden="true"><span className="ws-bar-fill" style={{width:`${row.activeDays/maxTimeDays*100}%`}}/></div>
       </li>)}
      </ul>
     </>:<p className="muted schedule-card-empty">No recorded workspace time span in this {mode}.</p>}
    </section>

    <section className="schedule-card" aria-labelledby="schedule-specs-title">
     <div className="schedule-card-head">
      <h3 id="schedule-specs-title">Workspace specs &amp; plans <span className="muted">· {mode}</span></h3>
      <span className="mono muted schedule-card-total">{formatCount(view.totals.items)}</span>
     </div>
     {view.specsByWorkspace.length?<>
      <div className="ws-share-track" role="img" aria-label={`Specifications and task-plans share across workspaces in ${periodLabel}`}>
       {view.specsByWorkspace.map(row=><span key={row.workspaceId} className={'ws-share-seg ws-c'+row.colorIndex} style={{width:`${row.total/Math.max(1,totalSpecSum)*100}%`}} title={`${row.slug}: ${plural(row.specs,'spec')}, ${plural(row.taskPlans,'task plan')}`}/>)}
      </div>
      <ul className="ws-metric-list" aria-label={`Specifications and lightweight task-plans per workspace in ${periodLabel}`}>
       {view.specsByWorkspace.map(row=><li key={row.workspaceId} className={'ws-metric-row ws-c'+row.colorIndex}>
        <div className="ws-metric-top">
         <span className="ws-metric-label"><i className="ws-swatch" aria-hidden="true"/><Clip text={row.slug}/></span>
         <span className="ws-metric-val mono">
          {formatCount(row.total)}
          {row.specs>0&&row.taskPlans>0?<small> ({row.specs}s·{row.taskPlans}p)</small>:row.taskPlans>0?<small> plan{row.taskPlans===1?'':'s'}</small>:null}
         </span>
        </div>
        <div className="ws-bar-track" aria-hidden="true"><span className="ws-bar-fill" style={{width:`${row.total/maxSpecCount*100}%`}}/></div>
       </li>)}
      </ul>
     </>:<p className="muted schedule-card-empty">No specifications or lightweight plans in this {mode}.</p>}
    </section>
   </aside>
  </div>
  <p className="panel-foot">
   Observed timespans from <code className="mono">date_created</code> through <code className="mono">last_updated</code> (and non-superseded bound plan/result index dates for specifications) across admitted specifications, outlines, and lightweight <code className="mono">task-plan</code> records in {shortDate(view.periodStart)} – {shortDate(view.periodEnd)}. Superseded records are excluded by default and anchored to <code className="mono">date_created</code> when shown.
   {view.totals.unavailableWorkspaces>0&&` ${plural(view.totals.unavailableWorkspaces,'unavailable workspace')} omitted.`}
  </p>
 </HudPanel>;
}
