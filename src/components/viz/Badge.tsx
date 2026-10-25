import type {ReactNode} from 'react';

export type Tone='cyan'|'blue'|'green'|'amber'|'red'|'purple'|'muted';

/** Status pill: the label always carries the meaning; tone and dot only reinforce it. */
export function Badge({tone='muted',dot=false,pulse=false,children}:{tone?:Tone;dot?:boolean;pulse?:boolean;children:ReactNode}){
 return <span className={'badge tone-'+tone+(pulse?' pulse':'')}>{dot&&<i className="dot" aria-hidden="true"/>}{children}</span>;
}

export function Chip({children,mono=false}:{children:ReactNode;mono?:boolean}){
 return <span className={'chip'+(mono?' mono':'')}>{children}</span>;
}

/** Legend swatch + label; used beside every chart so colour is never the only carrier. */
export function LegendItem({tone,label,value}:{tone:Tone;label:string;value?:ReactNode}){
 return <span className="legend-item"><i className={'swatch tone-'+tone} aria-hidden="true"/>{label}{value!==undefined&&<b className="mono">{value}</b>}</span>;
}
