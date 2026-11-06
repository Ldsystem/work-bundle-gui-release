import {useRef, type CSSProperties, type KeyboardEvent, type PointerEvent} from 'react';
import {keyDelta, moveBand, moveHandle, ratioOf, type ActivityBar, type TimeExtent, type TimeRange} from '../../timeRange.ts';

type Part='from'|'to'|'band';
const pct=(ratio:number)=>(ratio*100).toFixed(3)+'%';

/**
 * Dual-handle time range over a daily activity histogram. Handles move one end; the band between them
 * moves the whole range with its duration kept. Pressing the bare track jumps the nearer handle there.
 */
export function RangeSlider({label,extent,value,bars,format,onChange,onDragging}:{label:string;extent:TimeExtent;value:TimeRange;bars:readonly ActivityBar[];format:(ms:number)=>string;onChange:(range:TimeRange)=>void;onDragging:(dragging:boolean)=>void}){
 const area=useRef<HTMLDivElement>(null),drag=useRef<{part:Part;x:number;range:TimeRange}|null>(null);
 const span=extent.end-extent.start,width=value.to-value.from;
 const msPerPx=()=>span/Math.max(area.current!.getBoundingClientRect().width,1);
 const shift=(part:Part,base:TimeRange,delta:number)=>part==='band'?moveBand(base,delta,extent):moveHandle(base,part,(part==='from'?base.from:base.to)+delta,extent);
 const down=(e:PointerEvent<HTMLDivElement>)=>{
  if(e.button!==0)return;
  let part=(e.target as HTMLElement).closest<HTMLElement>('[data-part]')?.dataset.part as Part|undefined,base=value;
  if(!part){const t=extent.start+(e.clientX-area.current!.getBoundingClientRect().left)*msPerPx();part=Math.abs(t-value.from)<=Math.abs(t-value.to)?'from':'to';base=moveHandle(value,part,t,extent);onChange(base);}
  e.preventDefault();area.current!.setPointerCapture(e.pointerId);
  area.current!.querySelector<HTMLElement>(`[data-part="${part}"]`)?.focus({preventScroll:true});
  drag.current={part,x:e.clientX,range:base};onDragging(true);
 };
 const move=(e:PointerEvent<HTMLDivElement>)=>{const d=drag.current;if(d)onChange(shift(d.part,d.range,(e.clientX-d.x)*msPerPx()));};
 const up=()=>{if(!drag.current)return;drag.current=null;onDragging(false);};
 const key=(part:Part)=>(e:KeyboardEvent<HTMLDivElement>)=>{
  const delta=keyDelta(e.key,extent);if(delta===null)return;e.preventDefault();
  onChange(shift(part,value,delta));
 };
 const style={'--range-from':pct(ratioOf(value.from,extent)),'--range-to':pct(ratioOf(value.to,extent))} as CSSProperties;
 return <div className="range-slider" style={style}>
  <div className="range-area" ref={area} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
   <div className="range-hist" aria-hidden="true">{bars.map(b=><span key={b.date} className={'range-bar'+(b.selected?' selected':'')} style={{left:pct(b.left),width:pct(b.width),height:pct(b.height)}}/>)}</div>
   <div className="range-rail" aria-hidden="true"/>
   <div className="range-band" data-part="band" role="slider" tabIndex={0} aria-label={label+': selected window'}
    aria-valuemin={extent.start} aria-valuemax={extent.end-width} aria-valuenow={value.from} aria-valuetext={format(value.from)+' to '+format(value.to)} onKeyDown={key('band')}/>
   <div className="range-handle from" data-part="from" role="slider" tabIndex={0} aria-label={label+': start'}
    aria-valuemin={extent.start} aria-valuemax={value.to-extent.step} aria-valuenow={value.from} aria-valuetext={format(value.from)} onKeyDown={key('from')}/>
   <div className="range-handle to" data-part="to" role="slider" tabIndex={0} aria-label={label+': end'}
    aria-valuemin={value.from+extent.step} aria-valuemax={extent.end} aria-valuenow={value.to} aria-valuetext={format(value.to)} onKeyDown={key('to')}/>
  </div>
 </div>;
}
