import {useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject} from 'react';
export interface Offset{x:number;y:number}
export interface Box{left:number;top:number;width:number;height:number}
/** Keeps the header reachable horizontally and reserves the viewer's 200px minimum plus its 20px bottom margin vertically. `base` is the viewer box at zero offset. */
export function clampOffset(offset:Offset,base:Box,viewport:{width:number;height:number},keep=64):Offset{
 const x=Math.min(Math.max(offset.x,keep-base.left-base.width),viewport.width-keep-base.left);
 const minHeight=Math.min(200,base.height,Math.max(0,viewport.height-20));
 const y=Math.min(Math.max(offset.y,-base.top),viewport.height-20-minHeight-base.top);
 return {x:Math.round(x),y:Math.round(y)};
}
let remembered:Offset={x:0,y:0};
/** Header drag for floating viewers; the last position is kept for the session so reopened viewers return to it. */
export function useViewerDrag(shell:RefObject<HTMLElement|null>,enabled:boolean){
 const [offset,setOffset]=useState<Offset>(enabled?remembered:{x:0,y:0});const [dragging,setDragging]=useState(false);
 const current=useRef(offset);current.current=offset;
 const fit=useCallback((next:Offset)=>{const el=shell.current;if(!el)return next;const r=el.getBoundingClientRect();return clampOffset(next,{left:r.left-current.current.x,top:r.top-current.current.y,width:r.width,height:r.height},{width:window.innerWidth,height:window.innerHeight});},[shell]);
 useEffect(()=>{if(!enabled)return;const refit=()=>{const next=fit(current.current);if(next.x!==current.current.x||next.y!==current.current.y){remembered=next;setOffset(next);}};refit();window.addEventListener('resize',refit);return ()=>window.removeEventListener('resize',refit);},[enabled,fit]);
 const onPointerDown=(e:ReactPointerEvent<HTMLElement>)=>{
  if(!enabled||e.button!==0||(e.target as HTMLElement).closest('button,a,select,input'))return;
  e.preventDefault();const handle=e.currentTarget;handle.setPointerCapture(e.pointerId);const start={x:e.clientX,y:e.clientY,offset:current.current};setDragging(true);
  let last=start.offset;
  const move=(ev:PointerEvent)=>{last=fit({x:start.offset.x+ev.clientX-start.x,y:start.offset.y+ev.clientY-start.y});setOffset(last);};
  const end=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',end);handle.removeEventListener('pointercancel',end);setDragging(false);remembered=last;};
  handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end);
 };
 const onDoubleClick=(e:ReactMouseEvent<HTMLElement>)=>{if(!enabled||(e.target as HTMLElement).closest('button,a,select,input'))return;remembered={x:0,y:0};setOffset(remembered);};
 return {style:enabled&&(offset.x||offset.y)?{translate:`${offset.x}px ${offset.y}px`,'--drag-y':Math.max(0,offset.y)+'px'} as CSSProperties:undefined,dragging,handle:enabled?{onPointerDown,onDoubleClick,title:'Drag to move · double-click to reset position'}:{}};
}
