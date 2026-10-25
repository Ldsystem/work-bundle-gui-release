import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';

const EDGE=8;

/**
 * Single-line text with an ellipsis. When the text is actually clipped it shows the full text in a
 * viewport-positioned overlay (portalled to `body`, so no ancestor can clip it) on hover, keyboard focus
 * and tap; the DOM text stays complete for assistive tech. Standalone clipped text is focusable and a tap
 * toggles it. Inside an interactive parent pass `focusable={false}`: the parent's hover, focus and press
 * open the overlay instead, so no nested tab stop is added.
 */
export function Clip({text,className,focusable=true}:{text:string;className?:string;focusable?:boolean}){
 const host=useRef<HTMLSpanElement>(null),ref=useRef<HTMLSpanElement>(null),overlay=useRef<HTMLSpanElement>(null);
 const [clipped,setClipped]=useState(false);const [box,setBox]=useState<{left:number;top:number;width:number;font:string}|null>(null);
 const clippedRef=useRef(clipped);clippedRef.current=clipped;
 useLayoutEffect(()=>{
  const element=ref.current;if(!element)return;
  const measure=()=>setClipped(element.scrollWidth>element.clientWidth+1);measure();
  if(typeof ResizeObserver==='undefined')return;
  const observer=new ResizeObserver(measure);observer.observe(element);return ()=>observer.disconnect();
 },[text]);
 useEffect(()=>{if(!clipped)setBox(null);},[clipped]);
 useEffect(()=>{
  const element=host.current;if(!element)return;
  const place=()=>{const r=element.getBoundingClientRect();return {left:r.left,top:r.top,width:r.width,font:getComputedStyle(element).font};};
  const show=()=>{if(clippedRef.current)setBox(place());};
  const hide=()=>setBox(null);
  const target:HTMLElement=focusable?element:element.closest<HTMLElement>('button,a,[tabindex]')??element;
  let timer:ReturnType<typeof setTimeout>|undefined;
  // Touch: a standalone clip toggles on tap; inside a control the overlay shows while pressed and briefly after.
  const press=(e:PointerEvent)=>{if(e.pointerType!=='mouse'){clearTimeout(timer);show();}};
  const release=(e:PointerEvent)=>{if(e.pointerType!=='mouse'){clearTimeout(timer);timer=setTimeout(hide,1500);}};
  const tap=(e:PointerEvent)=>{if(e.pointerType!=='mouse'&&clippedRef.current)setBox(old=>old?null:place());};
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape')hide();};
  element.addEventListener('mouseenter',show);element.addEventListener('mouseleave',hide);
  target.addEventListener('focusin',show);target.addEventListener('focusout',hide);target.addEventListener('keydown',key);
  if(focusable)element.addEventListener('pointerup',tap);else{target.addEventListener('pointerdown',press);target.addEventListener('pointerup',release);target.addEventListener('pointercancel',hide);}
  window.addEventListener('scroll',hide,true);window.addEventListener('resize',hide);
  return ()=>{
   clearTimeout(timer);
   element.removeEventListener('mouseenter',show);element.removeEventListener('mouseleave',hide);
   target.removeEventListener('focusin',show);target.removeEventListener('focusout',hide);target.removeEventListener('keydown',key);
   element.removeEventListener('pointerup',tap);target.removeEventListener('pointerdown',press);target.removeEventListener('pointerup',release);target.removeEventListener('pointercancel',hide);
   window.removeEventListener('scroll',hide,true);window.removeEventListener('resize',hide);
  };
 },[focusable]);
 useLayoutEffect(()=>{
  const element=overlay.current;if(!box||!element)return;
  const overflow=element.getBoundingClientRect().right-(window.innerWidth-EDGE);
  if(overflow>0)element.style.left=Math.max(EDGE,box.left-7-overflow)+'px';
 },[box]);
 return <span ref={host} className={'clip'+(className?' '+className:'')} data-clipped={clipped||undefined} tabIndex={clipped&&focusable?0:undefined}>
  <span ref={ref} className="clip-text">{text}</span>
  {box&&createPortal(<span ref={overlay} className="clip-overlay" aria-hidden="true" style={{left:Math.max(EDGE,box.left-7),top:box.top-5,minWidth:box.width+14,font:box.font}}>{text}</span>,document.body)}
 </span>;
}
