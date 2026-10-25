import {LegendItem, type Tone} from './Badge.tsx';

export interface Segment {key:string;label:string;value:number;tone:Tone}

/**
 * Proportional segments on one track. `scale` lets several bars share a common maximum;
 * without it the bar fills to its own total.
 */
export function StackedBar({segments,label,scale,legend=false,thin=false}:{segments:Segment[];label:string;scale?:number;legend?:boolean;thin?:boolean}){
 const total=segments.reduce((sum,s)=>sum+s.value,0),basis=Math.max(scale??total,total,1);
 const text=label+': '+(total?segments.map(s=>s.label+' '+s.value).join(', '):'none');
 return <div className="stacked">
  <div className={'track'+(thin?' thin':'')} role="img" aria-label={text}>
   {segments.map(s=>s.value>0&&<i key={s.key} className={'seg tone-'+s.tone} style={{width:s.value/basis*100+'%'}} title={s.label+': '+s.value}/>)}
  </div>
  {legend&&<p className="legend" aria-hidden="true">{segments.map(s=><LegendItem key={s.key} tone={s.tone} label={s.label} value={s.value}/>)}</p>}
 </div>;
}
