import type {ReactNode} from 'react';
import type {Tone} from './Badge.tsx';

export interface BarItem {key:string;label:ReactNode;value:number|null;display:ReactNode;tone?:Tone}

/** Ranked horizontal bars; label and value are visible text, the bar is a decorative magnitude cue. */
export function BarList({items,label,empty}:{items:BarItem[];label:string;empty:string}){
 if(!items.length)return <p className="empty">{empty}</p>;
 const max=Math.max(1,...items.map(i=>i.value??0));
 return <ul className="bar-list" aria-label={label}>
  {items.map(i=><li key={i.key}>
   <div className="bar-top"><span className="bar-label">{i.label}</span><span className="bar-value mono">{i.display}</span></div>
   <div className="track thin" aria-hidden="true">{i.value!==null&&i.value>0&&<i className={'seg tone-'+(i.tone??'cyan')+' grad'} style={{width:i.value/max*100+'%'}}/>}</div>
  </li>)}
 </ul>;
}
