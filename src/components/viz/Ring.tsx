import type {Tone} from './Badge.tsx';

/** Progress ring for a part of a whole; renders an empty track when the whole is unknown or zero. */
export function Ring({value,total,label,tone='cyan',size=44}:{value:number|null;total:number|null;label:string;tone?:Tone;size?:number}){
 const r=15.5,c=2*Math.PI*r,ratio=value!==null&&total?Math.min(1,Math.max(0,value/total)):0;
 return <svg className={'ring tone-'+tone} width={size} height={size} viewBox="0 0 36 36" role="img" aria-label={label}>
  <circle className="ring-track" cx="18" cy="18" r={r}/>
  {ratio>0&&<circle className="ring-value" cx="18" cy="18" r={r} strokeDasharray={`${ratio*c} ${c}`} transform="rotate(-90 18 18)"/>}
 </svg>;
}
