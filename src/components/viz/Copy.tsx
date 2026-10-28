import {useEffect, useRef, useState, type SyntheticEvent} from 'react';
import {Check, Copy, TriangleAlert} from 'lucide-react';
import {Clip} from './Clip.tsx';

type ClipboardWriter=Pick<Clipboard,'writeText'>;

/** Copy the caller's exact value; unavailable or denied access remains a failure. */
export async function copyValue(value:string,clipboard:ClipboardWriter|undefined):Promise<void>{
 if(!clipboard)throw new Error('Clipboard unavailable');
 await clipboard.writeText(value);
}

export function CopyButton({value,label='Copy value'}:{value:string;label?:string}){
 const [state,setState]=useState<'idle'|'copied'|'failed'>('idle');
 const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),generation=useRef(0);
 useEffect(()=>{generation.current++;setState('idle');return ()=>{generation.current++;clearTimeout(timer.current);};},[value]);
 const stop=(event:SyntheticEvent)=>event.stopPropagation();
 const copy=async(event:SyntheticEvent)=>{
  event.preventDefault();event.stopPropagation();clearTimeout(timer.current);const request=++generation.current;
  try{await copyValue(value,typeof navigator==='undefined'?undefined:navigator.clipboard);if(request!==generation.current)return;setState('copied');}
  catch{if(request!==generation.current)return;setState('failed');}
  timer.current=setTimeout(()=>setState('idle'),2200);
 };
 const Icon=state==='copied'?Check:state==='failed'?TriangleAlert:Copy;
 return <span className="copy-control"><button type="button" className={'copy-button'+(state==='idle'?'':' is-'+state)} aria-label={label} data-copy-value={value} onClick={event=>void copy(event)} onPointerDown={stop} onDoubleClick={stop} onKeyDown={stop} onKeyUp={stop}><Icon size={13} aria-hidden="true"/></button><span className={'copy-feedback'+(state==='idle'?' sr-only':'')} role="status">{state==='copied'?'Copied':state==='failed'?'Copy failed. Try again.':''}</span></span>;
}

/** A text value and its sibling action; callers keep this outside other interactive controls. */
export function Copyable({value,text=value,className='',textClassName='',focusable=true,label}:{value:string;text?:string;className?:string;textClassName?:string;focusable?:boolean;label?:string}){
 return <span className={'copyable '+className}><Clip text={text} className={textClassName} focusable={focusable}/><CopyButton value={value} label={label}/></span>;
}
