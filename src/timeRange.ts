export const HOUR=3_600_000,DAY=86_400_000;
/** Retained windows up to this span snap to whole UTC hours; longer windows snap to whole UTC days. */
export const HOURLY_SPAN_LIMIT=60*DAY;
/** `[start,end)` on the `step` grid; `page` is the PageUp/PageDown jump. */
export interface TimeExtent {start:number;end:number;step:number;page:number}
/** Half-open `[from,to)` in epoch milliseconds, both on the extent grid. */
export interface TimeRange {from:number;to:number}
/** A user selection; `pinEnd` keeps the end on the latest window end as the window grows. `recent` is a rolling window of that duration ending at the latest window end. */
export type RangeSelection={range:TimeRange;pinEnd:boolean}|{recent:number};
export const DEFAULT_RANGE:RangeSelection={recent:DAY};

/** Grid that covers every retained instant: start floors and end lies strictly after the last instant. */
export function timeExtent(from:string|null,to:string|null):TimeExtent|null{
 const a=from?Date.parse(from):NaN,b=to?Date.parse(to):NaN;if(!Number.isFinite(a)||!Number.isFinite(b)||a>b)return null;
 const step=b-a>HOURLY_SPAN_LIMIT?DAY:HOUR;
 return {start:Math.floor(a/step)*step,end:Math.floor(b/step)*step+step,step,page:step===HOUR?DAY:7*DAY};
}
const clamp=(value:number,min:number,max:number)=>Math.min(Math.max(value,min),max);
export const snap=(value:number,e:TimeExtent)=>{const v=clamp(value,e.start,e.end);return e.start+Math.round((v-e.start)/e.step)*e.step;};
export const fullRange=(e:TimeExtent):TimeRange=>({from:e.start,to:e.end});
export const isFullRange=(r:TimeRange,e:TimeExtent)=>r.from<=e.start&&r.to>=e.end;
/** Snaps both ends into the extent with at least one step between them. */
export function clampRange(r:TimeRange,e:TimeExtent):TimeRange{
 const from=clamp(snap(r.from,e),e.start,e.end-e.step);return {from,to:clamp(snap(r.to,e),from+e.step,e.end)};
}
/** Moves one end to `value`; it stops one step before the other end. */
export function moveHandle(r:TimeRange,handle:'from'|'to',value:number,e:TimeExtent):TimeRange{
 const v=snap(value,e);return handle==='from'?{from:clamp(v,e.start,r.to-e.step),to:r.to}:{from:r.from,to:clamp(v,r.from+e.step,e.end)};
}
/** Shifts the whole range by `delta` (snapped to whole steps), preserving its duration and stopping at either end. */
export function moveBand(r:TimeRange,delta:number,e:TimeExtent):TimeRange{
 const width=r.to-r.from,d=Number.isFinite(delta)?Math.round(delta/e.step)*e.step:delta,from=clamp(r.from+d,e.start,e.end-width);return {from,to:from+width};
}
/** Arrow keys move one step, PageUp/PageDown one page, Home/End to the limit; null for other keys. */
export function keyDelta(key:string,e:TimeExtent):number|null{
 switch(key){
  case 'ArrowLeft':case 'ArrowDown':return -e.step;
  case 'ArrowRight':case 'ArrowUp':return e.step;
  case 'PageDown':return -e.page;
  case 'PageUp':return e.page;
  case 'Home':return -Infinity;
  case 'End':return Infinity;
  default:return null;
 }
}
/** Effective range for the current extent; null means the full window. */
export function reconcileRange(selection:RangeSelection|null,e:TimeExtent):TimeRange|null{
 if(!selection)return null;
 const r=clampRange('recent' in selection?{from:e.end-selection.recent,to:e.end}:selection.pinEnd?{from:selection.range.from,to:e.end}:selection.range,e);
 return isFullRange(r,e)?null:r;
}
export const selectionFor=(r:TimeRange,e:TimeExtent):RangeSelection|null=>isFullRange(r,e)?null:{range:r,pinEnd:r.to>=e.end};
/** Inclusive producer bounds for a half-open range: the last included instant is one millisecond before `to`. */
export const apiRange=(r:TimeRange)=>({from:new Date(r.from).toISOString(),to:new Date(r.to-1).toISOString()});
export const ratioOf=(value:number,e:TimeExtent)=>(value-e.start)/(e.end-e.start);
export function formatDuration(ms:number):string{
 const days=Math.floor(ms/DAY),hours=Math.round((ms-days*DAY)/HOUR);
 return [days?days+' d':'',hours||!days?hours+' h':''].filter(Boolean).join(' ');
}
export interface ActivityBar {date:string;count:number;left:number;width:number;height:number;selected:boolean}
/** UTC-day bars positioned as fractions of the extent; heights are relative to the busiest visible day. */
export function activityBars(activity:readonly {date:string;count:number}[],e:TimeExtent,r:TimeRange|null):ActivityBar[]{
 const days=activity.flatMap(({date,count})=>{const start=Date.parse(date+'T00:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(start)||!Number.isFinite(count)||count<=0)return [];const a=Math.max(start,e.start),b=Math.min(start+DAY,e.end);return b>a?[{date,count,start,a,b}]:[];});
 const max=Math.max(0,...days.map(d=>d.count));
 return days.map(d=>({date:d.date,count:d.count,left:ratioOf(d.a,e),width:ratioOf(d.b,e)-ratioOf(d.a,e),height:d.count/max,selected:!r||d.start<r.to&&d.start+DAY>r.from}));
}
