import type {Fact} from '../../repository/derive.ts';

/** Repository fact pill: the label carries the meaning; `outline` is the untinted border treatment. */
export function FactBadge({fact,dot=false,prefix}:{fact:Fact;dot?:boolean;prefix?:string}){
 return <span className={'badge '+(fact.tone==='outline'?'badge-outline':'tone-'+fact.tone)}>
  {dot&&<i className="dot" aria-hidden="true"/>}{prefix&&<span className="sr-only">{prefix}: </span>}{fact.label}
 </span>;
}
