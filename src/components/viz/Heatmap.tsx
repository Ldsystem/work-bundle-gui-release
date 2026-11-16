import {useLayoutEffect, useRef, type CSSProperties} from 'react';
import {monthLabels, type CalendarDay} from '../../dashboard.ts';

const weekdays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
/** Quantised intensity 0..4 relative to the busiest day. */
const level=(count:number,max:number)=>count<=0||max<=0?0:Math.min(4,Math.ceil(count/max*4));
const monthName=(month:string)=>new Date(month+'-01T00:00:00Z').toLocaleDateString(undefined,{month:'short',timeZone:'UTC'});

/**
 * Calendar heatmap: week columns × weekday rows in one grid (month labels in row 1, weekday labels in
 * column 1), so labels stay aligned to the fluid square cells. The grid is one image whose `label` must
 * summarise it (range, total, active days, busiest day); per-day detail is a pointer tooltip only.
 */
export function Heatmap({weeks,max,label,cellLabel,onSelectDay}:{weeks:(CalendarDay|null)[][];max:number;label:string;cellLabel:(day:CalendarDay)=>string;onSelectDay?:(date:string)=>void}){
 const scroller=useRef<HTMLDivElement>(null);
 const span=weeks.length;
 useLayoutEffect(()=>{const element=scroller.current;if(element)element.scrollLeft=element.scrollWidth;},[span]);
 const months=monthLabels(weeks);
 return <div className="heatmap-block">
  <div className="heatmap-scroll" ref={scroller}>
   <div className={'heatmap-grid'+(onSelectDay?' is-interactive':'')} role="img" aria-label={label} style={{'--weeks':span} as CSSProperties} onClick={onSelectDay?e=>{const date=(e.target as HTMLElement).dataset?.date;if(date)onSelectDay(date);}:undefined}>
    {months.map(m=><span key={m.month} className="heatmap-month" aria-hidden="true" style={{gridColumn:m.column+2}}>{monthName(m.month)}</span>)}
    {weekdays.map((d,i)=><span key={d} className="heatmap-day" aria-hidden="true" style={{gridRow:i+2}}>{i%2===0?d:''}</span>)}
    {weeks.map((week,w)=>week.map((day,d)=>day
     ?<span key={day.date} data-date={onSelectDay?day.date:undefined} className={'cell l'+level(day.count,max)} style={{gridColumn:w+2,gridRow:d+2}} title={cellLabel(day)}/>
     :<span key={'pad-'+w+'-'+d} className="cell pad" style={{gridColumn:w+2,gridRow:d+2}} aria-hidden="true"/>))}
   </div>
  </div>
 </div>;
}

/** Each step shows the exact count range that maps to its intensity. */
export function HeatmapLegend({max}:{max:number}){
 const steps=[0,1,2,3,4].map(l=>{if(l===0)return '0';let low=0,high=0;for(let c=1;c<=max;c++)if(level(c,max)===l){low||=c;high=c;}return !low?'—':low===high?String(low):low+'–'+high;});
 return <p className="legend heat-legend"><span>Fewer</span>{steps.map((s,l)=><span key={l} className="heat-step"><i className={'cell l'+l} aria-hidden="true"/><span className="mono">{s}</span></span>)}<span>More</span></p>;
}
