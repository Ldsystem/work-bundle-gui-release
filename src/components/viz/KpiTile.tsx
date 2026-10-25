import type {ReactNode} from 'react';
import type {LucideIcon} from 'lucide-react';
import type {Tone} from './Badge.tsx';

/** A missing metric is stated in words, muted and at caption size, never as a headline number. */
const unavailable=(value:ReactNode)=>value===null||value===undefined||value==='Unavailable';

/** Metric tile: tone-tinted border and glow, mono value, one supporting line and an optional visual. */
export function KpiTile({label,value,detail,icon:Icon,tone,visual}:{label:string;value:ReactNode;detail?:ReactNode;icon:LucideIcon;tone:Tone;visual?:ReactNode}){
 const missing=unavailable(value);
 return <div className={'kpi tone-'+tone}>
  <dt className="kpi-head"><span>{label}</span><Icon size={18} aria-hidden="true"/></dt>
  <dd className="kpi-body">
   <div className="kpi-main">{missing?<b className="kpi-value is-unavailable">Unavailable</b>:<b className="kpi-value mono">{value}</b>}{detail&&<small className="kpi-detail">{detail}</small>}</div>
   {visual&&<div className="kpi-visual">{visual}</div>}
  </dd>
 </div>;
}
